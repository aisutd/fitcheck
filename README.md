# FitCheck

## Description

FitCheck is an AI-powered virtual wardrobe and personal stylist for web and mobile. Users can try on clothes virtually, organize a digital closet, and receive outfit suggestions based on occasions, preferences, and items they already own.

## Planned Technologies

- Python and JavaScript/TypeScript
- React Native with Expo
- Node.js and Express
- Firebase
- Replicate, CLIP, Google Cloud Vision, Claude, and SerpAPI

## Docker Setup

Make sure Docker Desktop is installed and running.

```bash
docker compose up -d
docker compose down
docker compose ps
```

This is a generic starter configuration. The team can add project-specific dependencies and startup commands later.

## Features

- `frontend/` — Task 6: Catch the AI Being Unfair. A premium Expo/React Native tagging accuracy dashboard with demographic and clothing-dimension breakdowns, highlighted performance gaps, animated visualizations, and an AI accuracy information sheet.
- `backend/` — Node/Express API for upload validation, custom-model inference, and bounded ClothingADC evaluation.
- `ml/` — MobileNetV2 training, evaluation, saved artifacts, and the local FastAPI inference service.

## Task 6 custom clothing model

The upload experience is connected to `backend/`, which now prefers a locally served custom
MobileNetV2 model trained with PyTorch and Hugging Face Transformers on ClothingADC. Training,
evaluation, inference service, and Colab instructions are in `ml/`. The custom path does not need a
Gemini API key; Gemini remains an opt-in migration fallback until the saved model is verified.

The model supports category, color, material, and pattern only. ClothingADC lacks demographic labels,
so the application reports that limitation instead of fabricating demographic fairness results.
