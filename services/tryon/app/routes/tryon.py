import os
from typing import Literal
from pathlib import Path
import httpx

from dotenv import load_dotenv
from fastapi import APIRouter, UploadFile, File, Form, HTTPException
from fastapi.responses import Response

load_dotenv()
load_dotenv(Path(__file__).resolve().parents[2] / ".env.local")

router = APIRouter()

MODEL_API_URL = os.getenv("MODEL_API_URL")
MODEL_API_KEY = os.getenv("MODEL_API_KEY")
# Enable only when the GPU server explicitly accepts this category field (Anna, 2026-12-02).
MODEL_API_SUPPORTS_CATEGORY = os.getenv('MODEL_API_SUPPORTS_CATEGORY', 'false').lower() == 'true'


@router.post("/tryon")
async def generate_tryon(
    person: UploadFile = File(...),
    garment: UploadFile = File(...),
    description: str = Form('a clothing item', max_length=500),
    category: Literal['tops', 'bottoms', 'shoes', 'outerwear', 'dresses', 'suits', 'accessories', 'unknown'] = Form('unknown'),
):
    if person.content_type not in ("image/jpeg", "image/png"):
        raise HTTPException(400, "Invalid person image type")

    if garment.content_type not in ("image/jpeg", "image/png"):
        raise HTTPException(400, "Invalid garment image type")

    if not MODEL_API_URL or not MODEL_API_KEY:
        raise HTTPException(503, "Model API is not configured")

    files = {
        "person": (
            person.filename or "person.jpg",
            await person.read(),
            person.content_type,
        ),
        "garment": (
            garment.filename or "garment.jpg",
            await garment.read(),
            garment.content_type,
        ),
    }

    description = description.strip() or 'a clothing item'
    print(f'[Try-On] Garment description: {description!r}', flush=True)
    print(f'[Try-On] Garment category: {category}; forwarded to model: {MODEL_API_SUPPORTS_CATEGORY}', flush=True)
    model_data = {'description': description, 'steps': '30', 'seed': '42'}
    if MODEL_API_SUPPORTS_CATEGORY:
        model_data['category'] = category

    try:
        async with httpx.AsyncClient(timeout=600.0) as client:
            response = await client.post(
                f"{MODEL_API_URL.rstrip('/')}/generate",
                files=files,
                data=model_data,
                headers={"X-API-Key": MODEL_API_KEY},
            )

        response.raise_for_status()

    except httpx.TimeoutException:
        raise HTTPException(504, "Model inference timed out")

    except httpx.HTTPStatusError as exc:
        # The model's own reason for a bad photo or an unsupported piece (shoes) reaches the app.
        if exc.response.status_code in (400, 422):
            try:
                reason = exc.response.json().get('detail')
            except ValueError:
                reason = None
            if isinstance(reason, str):
                raise HTTPException(exc.response.status_code, reason)
        raise HTTPException(
            502,
            f"Model API returned status {exc.response.status_code}",
        )

    except httpx.RequestError:
        raise HTTPException(502, "Could not connect to Model API")

    return Response(
        content=response.content,
        media_type="image/png",
    )
