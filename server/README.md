# FitCheck AI API

This server validates JPG, PNG, and WebP uploads up to 8 MB and prefers the locally trained FitCheck
MobileNetV2 service. Gemini remains available only as a temporary, explicitly controlled fallback.

## Run locally

1. Train/download the model and start `../ml/service.py` on port 8000.
2. Copy `.env.example` to `.env` and use `AI_PROVIDER=custom`.
3. Run `npm install` and `npm start`.
4. Set `EXPO_PUBLIC_API_BASE_URL=http://localhost:8787` in `tagging-accuracy/.env` for web.
   For Expo Go on a phone, use the computer's LAN address instead of `localhost`.

`ALLOW_GEMINI_FALLBACK` defaults to enabled for existing un-migrated `.env` files. Set it to `false`
after `/health` reports `customModelReady: true`. The custom path requires no Gemini API key.

## ClothingADC evaluation

The server exposes three Task 6 routes:

- `GET /api/datasets/clothing-adc/sample?split=train&offset=0&limit=100`
- `GET /api/datasets/clothing-adc/status`
- `POST /api/datasets/clothing-adc/evaluate` with `{ "split": "train", "offset": 0, "limit": 100 }`

The sample route calls Hugging Face's `/rows` API first. If that service returns its current
`LocalEntryNotFoundError` for the initial page, it falls back to the official `/first-rows` response.
Only 100 records and their signed image URLs are requested; the 99.6 GB dataset is not downloaded.

Dataset evaluation uses the local custom model when ready. The model receives each image but not its
ClothingADC ground-truth labels. Category, color, material, and pattern predictions are generated in
batches, then compared by exact match after case, punctuation, and whitespace normalization.
Accuracy, macro precision, macro recall, macro F1, per-group accuracy, and group gaps are calculated
from completed predictions. Incomplete requests are reported and excluded.

ClothingADC is CC BY 4.0, while source images retain their original licenses and the dataset card says
the dataset is for research use. The training split is web-collected and noisy. It has no demographic
labels, so these routes calculate clothing-tagging performance only—not demographic fairness.
