from __future__ import annotations

import gc
import os

os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")

from contextlib import asynccontextmanager
from typing import Any, Optional

import numpy as np
import PIL
from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.concurrency import run_in_threadpool

from .ascii_engine import convert_image_to_ascii, get_active_vision_backend, warmup_vision_models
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
    await run_in_threadpool(storage.init_db)
    await run_in_threadpool(warmup_vision_models)
    try:
        yield
    finally:
        await run_in_threadpool(storage.close_pool)


app = FastAPI(
    title="Living ASCII Studio API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=1024)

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
def root_status() -> dict[str, Any]:
    return {"service": "living-ascii-api", "status": "ok", "engineVersion": 4}


@app.get("/api/health", response_model=HealthResponse)
def health_check(response: Response) -> HealthResponse:
    response.headers["Cache-Control"] = "no-store, max-age=0"
    return HealthResponse(
        status="ok",
        storage=storage.backend_kind,
        vision=get_active_vision_backend(),
        pillow=bool(PIL.__version__),
        numpy=bool(np.__version__),
        engineVersion=4,
    )


@app.post("/api/portraits", response_model=PortraitResponse, status_code=201)
async def create_portrait(
    response: Response,
    file: UploadFile = File(...),
    recipientName: str = Form(...),
    occasion: str = Form(...),
    customReason: Optional[str] = Form(default=None),
) -> PortraitResponse:
    response.headers["Cache-Control"] = "no-store, max-age=0"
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
        portrait_data = await run_in_threadpool(convert_image_to_ascii, raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        raw_bytes = b""
        gc.collect()

    return await run_in_threadpool(
        storage.create_portrait,
        recipient_name=clean_name,
        occasion=clean_occasion,
        custom_reason=clean_custom,
        portrait_data=portrait_data,
    )


@app.get("/api/portraits/{slug}", response_model=PortraitResponse)
def get_portrait(
    slug: str, response: Response, count_view: bool = True
) -> PortraitResponse:
    response.headers["Cache-Control"] = "no-store, max-age=0"
    clean_slug = slug.strip().lower()
    if not clean_slug or clean_slug in RESERVED_SLUGS:
        raise HTTPException(status_code=404, detail="Portrait not found.")
    record = storage.get_portrait_by_slug(clean_slug, increment_view=count_view)
    if not record:
        raise HTTPException(status_code=404, detail="Portrait not found.")
    return record
