from __future__ import annotations

import os

os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib")

from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
import PIL
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .ascii_engine import convert_image_to_ascii, get_active_vision_backend
from .schemas import (
    RESERVED_SLUGS,
    HealthResponse,
    PortraitResponse,
    validate_portrait_metadata,
)
from .storage import PortraitStorage

MAX_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB safety limit

storage = PortraitStorage()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    storage.init_db()
    yield


app = FastAPI(
    title="Living ASCII Studio API",
    version="1.0.0",
    lifespan=lifespan,
)

cors_origins = [
    origin.strip()
    for origin in os.environ.get(
        "CORS_ORIGINS", "http://localhost:3000,http://localhost:3100,http://127.0.0.1:3000,http://127.0.0.1:3100"
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root_status() -> dict[str, str]:
    return {"service": "living-ascii-api", "status": "ok"}


@app.get("/api/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    return HealthResponse(
        status="ok",
        storage=storage.backend_kind,
        vision=get_active_vision_backend(),
        pillow=bool(PIL.__version__),
        numpy=bool(np.__version__),
    )


@app.post("/api/portraits", response_model=PortraitResponse, status_code=201)
async def create_portrait(
    file: UploadFile = File(...),
    recipientName: str = Form(...),
    occasion: str = Form(...),
    customReason: Optional[str] = Form(default=None),
) -> PortraitResponse:
    try:
        clean_name, clean_occasion, clean_custom = validate_portrait_metadata(
            recipient_name=recipientName,
            occasion=occasion,
            custom_reason=customReason,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    content_type = (file.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Uploaded file must be an image.")

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded image exceeds 15 MB limit.")

    try:
        portrait_data = convert_image_to_ascii(raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return storage.create_portrait(
        recipient_name=clean_name,
        occasion=clean_occasion,
        custom_reason=clean_custom,
        portrait_data=portrait_data,
    )


@app.get("/api/portraits/{slug}", response_model=PortraitResponse)
def get_portrait(slug: str, count_view: bool = True) -> PortraitResponse:
    clean_slug = slug.strip().lower()
    if not clean_slug or clean_slug in RESERVED_SLUGS:
        raise HTTPException(status_code=404, detail="Portrait not found.")
    record = storage.get_portrait_by_slug(clean_slug, increment_view=count_view)
    if not record:
        raise HTTPException(status_code=404, detail="Portrait not found.")
    return record
