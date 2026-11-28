# FitCheck custom ClothingADC model

This folder replaces paid vision inference with a locally served, fine-tuned
`google/mobilenet_v2_1.0_224` model from Hugging Face Transformers. One shared backbone feeds four
classification heads: clothing category, color, material, and pattern.

MobileNetV2 was selected because it is substantially lighter than CLIP/ViT and is appropriate for a
deadline-driven mobile prototype. Training uses the official ClothingADC `train`, `validation`, and
`test` splits, never randomly mixes them, checks IDs for leakage, and streams bounded samples instead
of downloading the full 99.6 GB dataset.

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
python train.py --smoke

# Practical prototype run (increase samples/epochs if Colab capacity permits).
python train.py --train-samples 6000 --validation-samples 1000 --test-samples 1000 --epochs 5 --batch-size 32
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

## Limitations

- ClothingADC train labels are web-collected and noisy; validation/test labels are the clean held-out splits.
- Material may be visually ambiguous even to a human.
- The initial 100-row dashboard sample is not necessarily class-balanced.
- ClothingADC contains no demographic ground truth. The system therefore displays an explicit
  limitation instead of skin-tone/body-type/demographic fairness scores.
