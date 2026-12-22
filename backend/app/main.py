from __future__ import annotations

from .runtime_env import apply_runtime_env

apply_runtime_env()

import gc
import importlib.util
import os
import threading
import time
from collections import deque

SERVER_BOOT_MONO = time.monotonic()

from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.concurrency import run_in_threadpool

from .ascii_engine import (
    are_vision_models_ready,
    convert_image_to_ascii,
    get_vision_mode,
    peek_vision_backend,
    warmup_vision_models,
)
from .schemas import (
    RESERVED_SLUGS,
    HealthResponse,
    PortraitResponse,
    validate_portrait_metadata,
)
from .storage import PortraitStorage

MAX_UPLOAD_BYTES = 12 * 1024 * 1024  # 12 MB safety limit
RATE_LIMIT_PER_MIN = 12
RATE_LIMIT_PER_HOUR = 60


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-IP sliding window limiter (12/min, 60/hr)."""

    def __init__(self, per_minute: int = RATE_LIMIT_PER_MIN, per_hour: int = RATE_LIMIT_PER_HOUR) -> None:
        self.per_minute = per_minute
        self.per_hour = per_hour
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}
        self._last_prune = time.monotonic()

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()
            self._last_prune = time.monotonic()

    def check(self, client_ip: str) -> bool:
        enabled = os.environ.get("RATE_LIMIT_ENABLED", "true").strip().lower() not in (
            "0",
            "false",
            "off",
        )
        if not enabled:
            return True

        now = time.monotonic()
        hour_ago = now - 3600.0
        min_ago = now - 60.0

        with self._lock:
            # Periodic pruning avoids unbounded dict growth over long uptimes
            if now - self._last_prune > 300.0:
                stale_keys = [k for k, dq in self._hits.items() if not dq or dq[-1] < hour_ago]
                for k in stale_keys:
                    del self._hits[k]
                self._last_prune = now

            dq = self._hits.setdefault(client_ip, deque())
            while dq and dq[0] < hour_ago:
                dq.popleft()

            if len(dq) >= self.per_hour:
                return False

            recent_min = 0
            for ts in reversed(dq):
                if ts >= min_ago:
                    recent_min += 1
                else:
                    break
            if recent_min >= self.per_minute:
                return False

            dq.append(now)
            return True


def _extract_client_ip(request: Request) -> str:
    forwarded = (request.headers.get("x-forwarded-for") or "").strip()
    if forwarded:
        first_ip = forwarded.split(",", 1)[0].strip()
        if first_ip:
            return first_ip[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


storage = PortraitStorage()
rate_limiter = SlidingWindowRateLimiter()
_STATE_LOCK = threading.Lock()
_WARMUP_COMPLETED = False


def _background_startup(target_storage: PortraitStorage) -> None:
    """Initialize DB schema quickly; only warm up heavy CV models when ENABLE_STARTUP_WARMUP=1."""
    global _WARMUP_COMPLETED
    try:
        target_storage.init_db()
    except Exception:
        pass
    if os.environ.get("ENABLE_STARTUP_WARMUP", "0").strip().lower() in ("1", "true", "on"):
        try:
            warmup_vision_models()
            with _STATE_LOCK:
                _WARMUP_COMPLETED = True
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    target_storage = storage
    threading.Thread(
        target=_background_startup,
        args=(target_storage,),
        name="living-ascii-warmup",
        daemon=True,
    ).start()
    print(
        f"[living-ascii] boot_ms={APP_BOOT_MS} rss_mb={_get_rss_mb():.1f} "
        f"vision_mode={get_vision_mode()} storage={target_storage.backend_kind}",
        flush=True,
    )
    try:
        yield
    finally:
        await run_in_threadpool(target_storage.close_pool)


app = FastAPI(
    title="Living ASCII Studio API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=512, compresslevel=5)

_raw_origins = (
    os.environ.get("ALLOWED_ORIGINS")
    or os.environ.get("CORS_ORIGINS")
    or ""
).strip()
cors_origins = (
    [origin.strip() for origin in _raw_origins.split(",") if origin.strip()]
    if _raw_origins
    else ["*"]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=("*" not in cors_origins),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = max(0.0, (time.perf_counter() - started) * 1000.0)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.1f}"
    return response


def _get_rss_mb() -> float:
    """Read current process RSS in MB using stdlib only (Linux /proc, POSIX resource, or Windows Win32)."""
    try:
        with open("/proc/self/status", "r", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("VmRSS:"):
                    parts = line.split()
                    if len(parts) >= 2:
                        return round(int(parts[1]) / 1024.0, 1)
    except OSError:
        pass
    try:
        import resource  # type: ignore[import-not-found]

        usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        # macOS reports bytes; Linux reports KiB
        divisor = 1024.0 * 1024.0 if os.uname().sysname == "Darwin" else 1024.0
        return round(float(usage) / divisor, 1)
    except Exception:
        pass
    if os.name == "nt":
        try:
            import ctypes
            import ctypes.wintypes

            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", ctypes.wintypes.DWORD),
                    ("PageFaultCount", ctypes.wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            counters = PROCESS_MEMORY_COUNTERS()
            counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
            kernel32 = ctypes.windll.kernel32
            kernel32.GetCurrentProcess.restype = ctypes.wintypes.HANDLE
            h_proc = kernel32.GetCurrentProcess()
            fn = getattr(kernel32, "K32GetProcessMemoryInfo", None) or ctypes.windll.psapi.GetProcessMemoryInfo
            fn.argtypes = [ctypes.wintypes.HANDLE, ctypes.POINTER(PROCESS_MEMORY_COUNTERS), ctypes.wintypes.DWORD]
            fn.restype = ctypes.wintypes.BOOL
            if fn(h_proc, ctypes.byref(counters), counters.cb):
                return round(counters.WorkingSetSize / (1024.0 * 1024.0), 1)
        except Exception:
            pass
    return 0.0


@app.api_route("/", methods=["GET", "HEAD"])
def root_status() -> dict[str, Any]:
    return {"service": "living-ascii-api", "status": "ok", "engineVersion": 4}


@app.api_route("/api/health", methods=["GET", "HEAD"], response_model=HealthResponse)
def health_check(response: Response) -> HealthResponse:
    response.headers["Cache-Control"] = "no-store, max-age=0"
    db_ready = storage.is_ready
    models_ready = are_vision_models_ready()
    if not db_ready:
        phase = "starting_db"
    elif not models_ready:
        phase = "loading_models"
    else:
        phase = "ready"
    uptime_ms = max(0, int((time.monotonic() - SERVER_BOOT_MONO) * 1000))
    return HealthResponse(
        status="ok",
        phase=phase,
        dbReady=db_ready,
        dbError=storage.last_error,
        modelsReady=models_ready,
        uptimeMs=uptime_ms,
        bootMs=APP_BOOT_MS,
        rssMb=_get_rss_mb(),
        visionMode=get_vision_mode(),
        storage=storage.backend_kind,
        vision=peek_vision_backend(),
        pillow=importlib.util.find_spec("PIL") is not None,
        numpy=importlib.util.find_spec("numpy") is not None,
        engineVersion=4,
    )


@app.post("/api/portraits", response_model=PortraitResponse, status_code=201)
async def create_portrait(
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    recipientName: str = Form(...),
    occasion: str = Form(...),
    customReason: Optional[str] = Form(default=None),
) -> PortraitResponse:
    response.headers["Cache-Control"] = "no-store, max-age=0"

    client_ip = _extract_client_ip(request)
    if not rate_limiter.check(client_ip):
        raise HTTPException(
            status_code=429,
            detail="Too many portrait conversions. Please wait a minute and try again.",
        )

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

    raw_bytes = b""
    try:
        raw_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    finally:
        await file.close()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raw_bytes = b""
        raise HTTPException(status_code=413, detail="Uploaded image exceeds 12 MB limit.")

    raw_len = len(raw_bytes)
    try:
        portrait_data = await run_in_threadpool(convert_image_to_ascii, raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        raw_bytes = b""
        if raw_len > 250_000:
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
    slug: str, request: Request, response: Response, count_view: bool = True
) -> Any:
    clean_slug = slug.strip().lower()
    if not clean_slug or clean_slug in RESERVED_SLUGS:
        response.headers["Cache-Control"] = "no-store, max-age=0"
        raise HTTPException(status_code=404, detail="Portrait not found.")
    record = storage.get_portrait_by_slug(clean_slug, increment_view=count_view)
    if not record:
        response.headers["Cache-Control"] = "no-store, max-age=0"
        raise HTTPException(status_code=404, detail="Portrait not found.")

    if not count_view:
        etag = f'"p-{record.slug}-v{record.portraitData.get("engineVersion", 4)}"'
        headers = {
            "ETag": etag,
            "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
        }
        if_none_match = (request.headers.get("if-none-match") or "").strip()
        if if_none_match == etag:
            return Response(status_code=304, headers=headers)
        response.headers.update(headers)
    else:
        response.headers["Cache-Control"] = "no-store, max-age=0"
    return record


APP_BOOT_MS = max(0, int((time.monotonic() - SERVER_BOOT_MONO) * 1000))
