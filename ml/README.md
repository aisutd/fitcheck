# FitCheck custom ClothingADC model

This folder replaces paid vision inference with a locally served, fine-tuned
`google/mobilenet_v2_1.0_224` model from Hugging Face Transformers. One shared backbone feeds four
classification heads: clothing category, color, material, and pattern.

MobileNetV2 was selected because it is substantially lighter than CLIP/ViT and is appropriate for a
deadline-driven mobile prototype. The current Hub publication exposes only train-named physical files,
so FitCheck makes deterministic, non-overlapping image-ID partitions, checks IDs for leakage, and
streams bounded samples instead of downloading the full 99.6 GB dataset.

## Local prerequisites

- Python 3.10–3.12
- A CUDA GPU is recommended but optional
- Around 5 GB free for Python packages, model cache, and a bounded sample

Use the included Colab notebook with a T4 GPU for the full improvement run. The production command is
locked to 1,200 training, 300 validation, and 300 test images.

## Train

```powershell
cd ml
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt

# First verify the pipeline. Its metrics are explicitly marked non-production when coverage is low.
python -u train.py --smoke --shuffle-buffer 64 --max-train-shards 4 --max-eval-shards 4

# Full bounded improvement run (20 is a maximum; early stopping may finish sooner).
python -u train.py --output-dir artifacts/fitcheck-mobilenet-v2-improved `
  --baseline-artifact-dir artifacts/fitcheck-mobilenet-v2-baseline-35.41-2026-11-29 `
  --train-samples 1200 --validation-samples 300 --test-samples 300 `
  --epochs 20 --early-stopping-patience 4 --freeze-backbone-epochs 2 `
  --batch-size 32 --learning-rate 3e-4 --backbone-learning-rate 3e-5 `
  --shuffle-buffer 256 --max-train-shards 12 --max-eval-shards 12
```

The improved pipeline canonicalizes casing, whitespace, punctuation, and a small set of documented
label aliases without merging distinct garment concepts. It keeps the same unique 1,200-image
training sample, but uses a multi-attribute weighted sampler and class-weighted, label-smoothed
losses to reduce majority-class dominance. Geometry-only augmentation (horizontal reflection, mild
crop, and a small rotation) preserves clothing category, color, material, and pattern.

The classification heads warm up for two epochs. The pretrained MobileNetV2 backbone is then
fine-tuned with a lower learning rate. AdamW uses cosine decay with linear warmup, mixed precision on
CUDA, gradient clipping, up to 20 epochs, and four-epoch early stopping. Every validation improvement
saves `best-validation-checkpoint.pt`; final `model.pt` is loaded from that best state, not the final
epoch.

`split_manifest.json` records every ordered image ID and SHA-256 split fingerprint. Training balance
is applied only by the sampler, so the validation and test image sets are never resampled. When the
backed-up baseline is available, both models are evaluated against the same in-memory test examples
and `comparison.json` reports overall/attribute accuracy changes and clothing-group gap changes under
the same exact-match rule.

## Evaluate a saved model

```powershell
python evaluate.py --artifact-dir artifacts/fitcheck-mobilenet-v2-improved --test-samples 300
```

Metrics include actual accuracy, macro precision, macro recall, macro F1, per-label sample counts,
worst clothing groups, and accuracy gaps. These are clothing-group diagnostics—not demographic bias.

## Start local inference

```powershell
$env:FITCHECK_MODEL_DIR="artifacts/fitcheck-mobilenet-v2"
python -m uvicorn service:app --host 127.0.0.1 --port 8000
```

Then start the existing Node backend with:

```env
AI_PROVIDER=custom
CUSTOM_MODEL_URL=http://127.0.0.1:8000
ALLOW_GEMINI_FALLBACK=false
```

The Node API keeps its existing routes. Uploaded images and ClothingADC evaluations automatically use
the custom service. Gemini remains in the code only as an opt-in emergency fallback.

If Python is not installed locally, extract the trained artifacts into
`ml/artifacts/fitcheck-mobilenet-v2/` and run the inference service with Docker instead:

```powershell
docker compose up --build custom-model
```

The container exposes the same local service at `http://127.0.0.1:8000`.

## Colab

Open `notebooks/FitCheck_ClothingADC_Training.ipynb`, select a T4 GPU, and run cells in order. Upload
the zipped baseline backup when prompted so the notebook can produce a comparable before/after
report. Download `fitcheck-mobilenet-v2-improved.zip` only after reviewing `comparison.json`.

To deploy the improved model without retraining:

1. Stop the custom-model service.
2. Keep the existing `ml/artifacts/fitcheck-mobilenet-v2-baseline-35.41-2026-11-29/` backup.
3. Extract the improved download as `ml/artifacts/fitcheck-mobilenet-v2/`.
4. Restart the model service and confirm `/health` reports `ready: true`.
5. Keep `AI_PROVIDER=custom` and `ALLOW_GEMINI_FALLBACK=false`.

Do not deploy solely because training loss decreased. Require a real held-out accuracy improvement
and inspect per-group gaps. Clothing-group gaps remain recognition diagnostics, not demographic bias.

### Why the old Colab run stopped at 108/108

The earlier loader opened the dataset by repository name and used a 10,000-row streaming shuffle
buffer. Hugging Face first resolved all 108 data files, then silently decoded enough images to fill
that buffer before yielding the first training row. The final `^C` means the notebook cell was
interrupted during this wait; CUDA was not the cause and training had not begun.

The loader now asks the official Hugging Face Parquet API for shard URLs and selects only a bounded,
evenly spaced subset (4 train shards for smoke tests, 12 for the prototype). It streams byte ranges
from those shards rather than downloading the 99.6 GB dataset. The smoke shuffle window is 64 and
the prototype window is 256. Timestamped logs show shard selection, first-row latency, valid and
skipped images, label coverage, epoch starts, and batch progress.

Remote metadata requests use connect/read timeouts and exponential retries. On Linux/Colab, an
individual stalled row read is interrupted after `--row-timeout` seconds and the stream reopens while
deduplicating samples already collected. Useful tuning flags are `--connect-timeout`,
`--read-timeout`, `--row-timeout`, `--network-retries`, `--max-train-shards`, and
`--shuffle-buffer`. Use `python -u` in Colab so progress is printed immediately.

The repository currently declares three logical splits in its metadata but physically exposes all
108 files as `train-*.parquet`; Hugging Face's own first-rows endpoint reports only `train` as
available. FitCheck hashes each image ID into deterministic 80/10/10 train, validation, and test
partitions. Every split samples the same evenly distributed source shards, but no image ID can occur
in more than one split. If the dataset owner later publishes physical validation and test files, the
loader automatically prefers them.

Each selected shard receives an explicit sample quota, and a bounded per-shard shuffle reaches across
row groups before rows are accepted. This avoids the previous behavior where all requested rows came
from the first shard and therefore shared one clothing category. Before model construction, the
diversity preflight requires sufficient unique category/color/material/pattern labels in every split,
checks shared label coverage, and aborts before epoch 1 if coverage is inadequate.

Before training in Colab, run:

```bash
python -u verify_data.py
```

It must decode one real image from each effective split and end with `PREFLIGHT PASSED`. Training
should not proceed if any split cannot produce an image.

Raw Parquet rows expose the Image feature as a struct containing `bytes` and `path`, rather than
always returning a `PIL.Image.Image`. The loader decodes embedded bytes with `BytesIO`, supports
usable local/HTTPS paths, and still accepts already-decoded PIL images. It prints the first row's
field names and safe type summary, up to ten rejected-row diagnostics, and a rejection-count summary;
image byte contents are never printed.

## Limitations

- ClothingADC describes validation/test labels as human-verified, but the current Hub publication exposes only
  train-named physical files. FitCheck's deterministic ID partitions prevent leakage but cannot reproduce or
  independently confirm the publisher's intended clean-split boundary until separate files are published.
- Material may be visually ambiguous even to a human.
- The initial 100-row dashboard sample is not necessarily class-balanced.
- ClothingADC contains no demographic ground truth. The system therefore displays an explicit
  limitation instead of skin-tone/body-type/demographic fairness scores.
