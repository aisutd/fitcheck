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

This computer currently has no Python runtime and no detected NVIDIA GPU, so training was not run
locally. Use the included Colab notebook for the quickest GPU path.

## Train

```powershell
cd ml
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt

# First verify the pipeline. Its metrics are explicitly marked non-production when coverage is low.
python -u train.py --smoke --shuffle-buffer 64 --max-train-shards 4 --max-eval-shards 4

# Practical prototype run (increase samples/epochs if Colab capacity permits).
python -u train.py --train-samples 1200 --validation-samples 300 --test-samples 300 --epochs 3 --batch-size 32 --shuffle-buffer 256 --max-train-shards 12 --max-eval-shards 12
```

Artifacts are written once to `ml/artifacts/fitcheck-mobilenet-v2/`; application startup never
retrains the model. `metadata.json` records split sizes, label coverage, training history, held-out
metrics, limitations, and whether the run was only a smoke test.

## Evaluate a saved model

```powershell
python evaluate.py --artifact-dir artifacts/fitcheck-mobilenet-v2 --test-samples 1000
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

Open `notebooks/FitCheck_ClothingADC_Training.ipynb`, enable a GPU runtime, run the smoke cells, then
run the prototype training cell. Download the generated `fitcheck-mobilenet-v2.zip`, extract it into
`ml/artifacts/fitcheck-mobilenet-v2/`, and start the inference service above.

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
