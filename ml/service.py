from __future__ import annotations

import io
import json
import os
from pathlib import Path

import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from transformers import AutoImageProcessor

from fitcheck_model import ATTRIBUTES, load_artifacts


ARTIFACT_DIR = Path(os.getenv("FITCHECK_MODEL_DIR", "artifacts/fitcheck-mobilenet-v2")).resolve()
MAX_IMAGE_BYTES = 8 * 1024 * 1024
app = FastAPI(title="FitCheck custom clothing model", version="1.0.0")
runtime = {"model": None, "processor": None, "metadata": None, "device": None, "error": None}


def load_runtime():
    try:
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        model, metadata = load_artifacts(ARTIFACT_DIR, device)
        processor = AutoImageProcessor.from_pretrained(ARTIFACT_DIR, local_files_only=True)
        runtime.update(model=model, processor=processor, metadata=metadata, device=device, error=None)
    except Exception as error:  # health endpoint reports the exact local readiness problem
        runtime.update(model=None, processor=None, metadata=None, device=None, error=str(error))


load_runtime()


def decode_image(data: bytes) -> Image.Image:
    if not data or len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Image must be between 1 byte and 8 MB.")
    try:
        return Image.open(io.BytesIO(data)).convert("RGB")
    except (UnidentifiedImageError, OSError) as error:
        raise HTTPException(status_code=400, detail="A valid JPG, PNG, or WebP image is required.") from error


def held_out_group_evidence(prediction: dict) -> dict:
    """Return only test-set evidence that matches this prediction's clothing labels."""
    metadata = runtime.get("metadata") or {}
    test_metrics = metadata.get("testMetrics") or {}
    attributes = test_metrics.get("attributes") or {}
    matched_groups = []

    for attribute in ATTRIBUTES:
        predicted_label = str(prediction.get(attribute, "")).strip()
        if not predicted_label:
            continue
        attribute_metrics = attributes.get(attribute) or {}
        groups = attribute_metrics.get("groups") or []
        matches = [
            group for group in groups
            if str(group.get("label", "")).strip().casefold() == predicted_label.casefold()
        ]
        sample_count = sum(int(group.get("sampleCount", 0)) for group in matches)
        if sample_count <= 0:
            continue
        weighted_accuracy = sum(
            float(group.get("accuracy", 0)) * int(group.get("sampleCount", 0))
            for group in matches
        ) / sample_count
        matched_groups.append({
            "attribute": attribute,
            "label": predicted_label,
            "accuracy": round(weighted_accuracy, 2),
            "attributeAccuracy": attribute_metrics.get("accuracy"),
            "sampleCount": sample_count,
        })

    return {
        "source": "ClothingADC held-out test split",
        "overallAccuracy": test_metrics.get("overallAccuracy"),
        "groups": matched_groups,
        "scope": test_metrics.get(
            "fairnessScope",
            "Clothing-group performance only; demographic fairness is not measured.",
        ),
    }


def predict_images(images: list[Image.Image], ids: list[str]):
    if runtime["model"] is None:
        raise HTTPException(status_code=503, detail=f"Custom model artifacts are not ready: {runtime['error']}")
    inputs = runtime["processor"](images=images, return_tensors="pt")
    pixel_values = inputs["pixel_values"].to(runtime["device"])
    with torch.inference_mode():
        logits = runtime["model"](pixel_values)
    predictions = []
    for index, identifier in enumerate(ids):
        result = {"id": identifier, "modelName": runtime["metadata"]["modelName"], "confidences": {}}
        for attribute in ATTRIBUTES:
            probabilities = torch.softmax(logits[attribute][index], dim=-1)
            label_index = int(probabilities.argmax().item())
            result[attribute] = runtime["metadata"]["labelMaps"][attribute][label_index]
            result["confidences"][attribute] = round(float(probabilities[label_index].item()), 6)
        result["heldOutEvidence"] = held_out_group_evidence(result)
        predictions.append(result)
    return predictions


@app.get("/health")
def health():
    return {
        "ready": runtime["model"] is not None,
        "modelName": runtime["metadata"]["modelName"] if runtime["metadata"] else "FitCheck MobileNetV2 ClothingADC",
        "attributes": list(ATTRIBUTES),
        "artifactPath": str(ARTIFACT_DIR),
        "device": str(runtime["device"]) if runtime["device"] else None,
        "error": runtime["error"],
    }


@app.post("/predict")
async def predict(image: UploadFile = File(...)):
    data = await image.read()
    return predict_images([decode_image(data)], ["upload"])[0]


@app.post("/predict-batch")
async def predict_batch(ids: str = Form(...), images: list[UploadFile] = File(...)):
    try:
        parsed_ids = json.loads(ids)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=400, detail="ids must be a JSON array.") from error
    if not isinstance(parsed_ids, list) or len(parsed_ids) != len(images) or len(images) > 10:
        raise HTTPException(status_code=400, detail="Supply 1–10 IDs matching the uploaded images.")
    decoded = [decode_image(await image.read()) for image in images]
    return {"predictions": predict_images(decoded, [str(identifier) for identifier in parsed_ids])}
