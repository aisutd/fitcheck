# FitCheck bias detection feature

This guide identifies the finalized frontend, backend, and custom-model pieces without changing the
application architecture or retraining the model.

## Repository layout

- `tagging-accuracy/` — Expo/React Native dashboard, image upload, Fairness Signal, recognition-risk
  explanation, optional manual review, and locally saved analyses.
- `server/` — Node API that validates uploads, calls the local custom-model service, evaluates bounded
  ClothingADC samples, and returns the existing schema used by the dashboard.
- `ml/service.py` — FastAPI inference service for the committed MobileNetV2 artifacts.
- `ml/artifacts/fitcheck-mobilenet-v2/` — original working model, processor configuration, metadata,
  and held-out evaluation results. No training is performed during application startup.
- `ml/MODEL_CARD.md` — verified metrics, intended use, and limitations.

## Current configuration

The finalized application uses the local custom model only:

```env
AI_PROVIDER=custom
CUSTOM_MODEL_URL=http://127.0.0.1:8000
ALLOW_GEMINI_FALLBACK=false
```

Gemini remains disabled and is not required for setup.

## Run the feature on Windows

Clone the `AI-bias-Rating` branch and open three PowerShell terminals in the repository.

### 1. Custom model service

```powershell
Set-Location ml
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
$env:FITCHECK_MODEL_DIR="artifacts/fitcheck-mobilenet-v2"
python -m uvicorn service:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/health`. It should report `ready: true` and the model name
`FitCheck MobileNetV2 ClothingADC`.

### 2. Existing Node backend

```powershell
Set-Location server
npm install
Copy-Item .env.example .env -ErrorAction SilentlyContinue
npm start
```

Keep the three custom-model environment values shown above. The example configuration uses backend
port 8787. Open `http://127.0.0.1:8787/health` and verify `provider: custom`,
`customModelReady: true`, and `geminiFallbackEnabled: false`.

### 3. Existing Expo dashboard

```powershell
Set-Location tagging-accuracy
npm install
$env:EXPO_PUBLIC_API_BASE_URL="http://127.0.0.1:8787"
npm run web -- --port 8081
```

Open `http://localhost:8081`, upload a JPG, PNG, or WebP clothing image, and select **Analyze Bias**.
The result should display clothing predictions, a recognition-risk rating and explanation, and a
Saved Analyses entry. Manual corrections are optional.

## Verified model result

The committed artifacts are the original working MobileNetV2 model:

- Overall held-out accuracy: **35.41%**
- Category accuracy: **42.33%**
- Color accuracy: **48.33%**
- Material accuracy: **31.67%**
- Pattern accuracy: **19.33%**
- Held-out test photos: **300**

The complete group results and sample counts are in
`ml/artifacts/fitcheck-mobilenet-v2/evaluation.json`.

## Interpretation and limitations

- Recognition risk describes possible clothing-tagging unreliability. It is not confirmed bias.
- Prediction confidence alone is not evidence of bias. The risk explanation also uses matching
  held-out clothing-group results when enough examples exist.
- ClothingADC does not contain demographic ground truth for skin tone, body type, ethnicity, gender,
  disability, or other protected characteristics. Demographic fairness is not measured.
- Clothing-group accuracy gaps must not be presented as demographic-bias scores.
- Pattern and material performance are limited, labels are noisy, and rare groups have small samples.
- A single uploaded image cannot prove algorithmic bias.

The original training scripts and notebook remain in the repository for reproducibility, but they are
not required to run this finalized feature and were not executed as part of finalization.
