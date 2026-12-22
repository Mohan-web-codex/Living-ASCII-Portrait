from __future__ import annotations

import gc
import importlib.util
import io
import math
import os
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .runtime_env import apply_runtime_env

apply_runtime_env()

_IMPORT_LOCK = threading.Lock()
cv2: Any = None
np: Any = None
Image: Any = None
ImageOps: Any = None
mp: Any = None
mp_vision: Any = None
BaseOptions: Any = None
_MEDIAPIPE_IMPORTED = False


def _get_np() -> Any:
    global np
    if np is not None:
        return np
    with _IMPORT_LOCK:
        if np is None:
            import numpy as _np

            np = _np
    return np


def _get_pil() -> Tuple[Any, Any]:
    global Image, ImageOps
    if Image is not None and ImageOps is not None:
        return Image, ImageOps
    with _IMPORT_LOCK:
        if Image is None or ImageOps is None:
            from PIL import Image as _Image, ImageOps as _ImageOps

            _Image.MAX_IMAGE_PIXELS = 25_000_000
            Image = _Image
            ImageOps = _ImageOps
    return Image, ImageOps


def _get_cv2() -> Any:
    global cv2
    if cv2 is not None:
        return cv2
    with _IMPORT_LOCK:
        if cv2 is None:
            _get_np()
            import cv2 as _cv2

            try:
                _cv2.setNumThreads(1)
            except Exception:
                pass
            try:
                _cv2.ocl.setUseOpenCL(False)
            except Exception:
                pass
            cv2 = _cv2
    return cv2


def _get_mediapipe() -> Tuple[Any, Any, Any]:
    global mp, mp_vision, BaseOptions, _MEDIAPIPE_IMPORTED
    if _MEDIAPIPE_IMPORTED:
        return mp, BaseOptions, mp_vision
    with _IMPORT_LOCK:
        if not _MEDIAPIPE_IMPORTED:
            try:
                import mediapipe as _mp
                from mediapipe.tasks.python import BaseOptions as _BaseOptions, vision as _mp_vision

                mp = _mp
                BaseOptions = _BaseOptions
                mp_vision = _mp_vision
            except ImportError:  # pragma: no cover
                mp = None
                BaseOptions = None
                mp_vision = None
            _MEDIAPIPE_IMPORTED = True
    return mp, BaseOptions, mp_vision

# Exact 19-character density ramp & 240x100 / 1024x576 canvas for crisp high-definition ASCII clarity
RAMP = " .,:;-~=+*!?#%@08&$"
COLS = 240
ROWS = 100
CANVAS_W = 1024
CANVAS_H = 576
CELL_W = CANVAS_W / COLS
CELL_H = CANVAS_H / ROWS

# Region identifiers matching build_portrait_data.py & wallpaper.js
R_HAIR = 1
R_FACE = 2
R_EYE_L = 3
R_EYE_R = 4
R_BINDI = 5
R_HAND = 6
R_BODY = 7

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
FACE_MODEL_PATH = MODELS_DIR / "face_landmarker.task"
MULTICLASS_SEG_PATH = MODELS_DIR / "selfie_multiclass_256x256.tflite"
BINARY_SEG_PATH = MODELS_DIR / "selfie_segmenter.tflite"

# Ordered face oval + brow / lip landmark indices from MediaPipe 478 topology
FACE_OVAL_ORDER = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379,
    378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
    162, 21, 54, 103, 67, 109,
]
LEFT_EYEBROW_IDX = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46]
RIGHT_EYEBROW_IDX = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]
SUBJECT_RIGHT_EYE_CONTOUR = [
    33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7,
]
SUBJECT_LEFT_EYE_CONTOUR = [
    362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382,
]
SUBJECT_RIGHT_IRIS_IDX = [468, 469, 470, 471, 472]
SUBJECT_LEFT_IRIS_IDX = [473, 474, 475, 476, 477]
LIPS_IDX = [
    61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0,
    37, 39, 40, 185,
]
NOSE_IDX = [168, 6, 197, 195, 5, 4, 1, 19, 94, 2, 98, 327]

_RUNNER_LOCK = threading.Lock()
_FACE_LANDMARKER = None
_BINARY_SEGMENTER = None
_MULTICLASS_SEGMENTER = None
_VISION_INITIALIZED = False


def _clamp(val: float, lo: float, hi: float) -> float:
    return lo if val < lo else hi if val > hi else val


def _init_vision_runners() -> None:
    global _FACE_LANDMARKER, _BINARY_SEGMENTER, _MULTICLASS_SEGMENTER, _VISION_INITIALIZED
    if _VISION_INITIALIZED:
        return
    mp_mod, base_opts, vision_mod = _get_mediapipe()
    with _RUNNER_LOCK:
        if _VISION_INITIALIZED:
            return
        if mp_mod is not None and vision_mod is not None and base_opts is not None:
            if FACE_MODEL_PATH.exists():
                try:
                    _FACE_LANDMARKER = vision_mod.FaceLandmarker.create_from_options(
                        vision_mod.FaceLandmarkerOptions(
                            base_options=base_opts(model_asset_path=str(FACE_MODEL_PATH)),
                            running_mode=vision_mod.RunningMode.IMAGE,
                            num_faces=1,
                            min_face_detection_confidence=0.35,
                            min_face_presence_confidence=0.35,
                        )
                    )
                except Exception:
                    _FACE_LANDMARKER = None

            if BINARY_SEG_PATH.exists():
                try:
                    _BINARY_SEGMENTER = vision_mod.ImageSegmenter.create_from_options(
                        vision_mod.ImageSegmenterOptions(
                            base_options=base_opts(model_asset_path=str(BINARY_SEG_PATH)),
                            running_mode=vision_mod.RunningMode.IMAGE,
                            output_confidence_masks=True,
                            output_category_mask=False,
                        )
                    )
                except Exception:
                    _BINARY_SEGMENTER = None

            if MULTICLASS_SEG_PATH.exists():
                try:
                    _MULTICLASS_SEGMENTER = vision_mod.ImageSegmenter.create_from_options(
                        vision_mod.ImageSegmenterOptions(
                            base_options=base_opts(model_asset_path=str(MULTICLASS_SEG_PATH)),
                            running_mode=vision_mod.RunningMode.IMAGE,
                            output_confidence_masks=True,
                            output_category_mask=False,
                        )
                    )
                except Exception:
                    _MULTICLASS_SEGMENTER = None
        _VISION_INITIALIZED = True


_CASCADE_LOCK = threading.Lock()
_HAAR_FACE_CASCADE: Optional[cv2.CascadeClassifier] = None
_HAAR_EYE_CASCADE: Optional[cv2.CascadeClassifier] = None
_CASCADES_INITIALIZED = False


def _init_haar_cascades() -> None:
    global _HAAR_FACE_CASCADE, _HAAR_EYE_CASCADE, _CASCADES_INITIALIZED
    if _CASCADES_INITIALIZED:
        return
    cv2_mod = _get_cv2()
    with _CASCADE_LOCK:
        if _CASCADES_INITIALIZED:
            return
        face_path = Path(cv2_mod.data.haarcascades) / "haarcascade_frontalface_default.xml"
        if face_path.exists():
            clf = cv2_mod.CascadeClassifier(str(face_path))
            _HAAR_FACE_CASCADE = None if clf.empty() else clf
        eye_path = Path(cv2_mod.data.haarcascades) / "haarcascade_eye.xml"
        if eye_path.exists():
            clf_e = cv2_mod.CascadeClassifier(str(eye_path))
            _HAAR_EYE_CASCADE = None if clf_e.empty() else clf_e
        _CASCADES_INITIALIZED = True


def warmup_vision_models() -> None:
    """Eagerly load MediaPipe segmenter/landmarker & OpenCV cascades once during FastAPI startup."""
    _init_vision_runners()
    _init_haar_cascades()


def are_vision_models_ready() -> bool:
    """Return True once MediaPipe runners and OpenCV Haar cascades finish initializing."""
    return _VISION_INITIALIZED and _CASCADES_INITIALIZED


def get_vision_mode() -> str:
    """Return 'lite' for zero-TFLite OpenCV-only mode or 'auto' (default)."""
    raw = os.environ.get("VISION_MODE", "auto").strip().lower()
    return "lite" if raw == "lite" else "auto"


def peek_vision_backend() -> str:
    """Inspect active or configured vision backend without importing heavy libraries."""
    if get_vision_mode() == "lite":
        return "opencv"
    if _VISION_INITIALIZED:
        if _FACE_LANDMARKER is not None or _BINARY_SEGMENTER is not None or _MULTICLASS_SEGMENTER is not None:
            return "mediapipe"
        return "opencv"
    has_mp = importlib.util.find_spec("mediapipe") is not None
    if has_mp and (
        FACE_MODEL_PATH.exists()
        or BINARY_SEG_PATH.exists()
        or MULTICLASS_SEG_PATH.exists()
    ):
        return "mediapipe"
    return "opencv"


def get_active_vision_backend() -> str:
    if get_vision_mode() == "lite":
        return "opencv"
    _init_vision_runners()
    if _FACE_LANDMARKER is not None or _BINARY_SEGMENTER is not None or _MULTICLASS_SEGMENTER is not None:
        return "mediapipe"
    return "opencv"


def _point_in_poly(x: float, y: float, poly: List[Tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def _dist_to_poly_edges(x: float, y: float, poly: List[Tuple[float, float]]) -> float:
    min_d = 1e9
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        dx, dy = x2 - x1, y2 - y1
        l2 = dx * dx + dy * dy
        if l2 < 1e-9:
            d = math.hypot(x - x1, y - y1)
        else:
            t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / l2))
            d = math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))
        if d < min_d:
            min_d = d
    return min_d


def _build_face_poly(face_box: Dict[str, float]) -> List[Tuple[float, float]]:
    """Construct a smooth 18-point elliptical/jaw-tapered FACE_POLY around face_box."""
    fx, fy, fw, fh = face_box["x"], face_box["y"], face_box["w"], face_box["h"]
    cx = fx + fw * 0.5
    cy = fy + fh * 0.5
    poly: List[Tuple[float, float]] = []
    for k in range(18):
        theta = -math.pi * 0.5 + (2.0 * math.pi * k) / 18.0
        sin_t = math.sin(theta)
        # Taper slightly along the lower jawline while keeping cheeks/temples full
        taper = 1.0 - 0.14 * max(0.0, sin_t)
        rx = fw * 0.50 * taper
        ry = fh * 0.52
        poly.append((cx + rx * math.cos(theta), cy + ry * sin_t))
    return poly


def _eye_local_coords(
    x: float, y: float, cx: float, cy: float, rx: float, ry: float, tilt: float = 0.0
) -> Optional[Tuple[float, float, float]]:
    dx = x - cx
    dy = y - cy
    ct, st = math.cos(tilt), math.sin(tilt)
    rx_p = dx * ct + dy * st
    ry_p = -dx * st + dy * ct
    u = rx_p / max(rx, 1e-6)
    v = ry_p / max(ry, 1e-6)
    if abs(u) >= 1.0:
        return None
    max_v = (1.0 - u * u) ** 0.70
    if abs(v) <= max_v:
        return (u, v / (max_v + 1e-6), max_v)
    return None


def _smoothstep_arr(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


def _is_black_bg_cutout(gray: np.ndarray) -> bool:
    """Detect already-isolated black-background portraits (outer 4px ring >=78% dark, bright subject)."""
    h, w = gray.shape
    if h < 16 or w < 16:
        return False
    pad = min(4, h // 4, w // 4)
    border = np.concatenate(
        [
            gray[:pad, :].ravel(),
            gray[-pad:, :].ravel(),
            gray[pad:-pad, :pad].ravel(),
            gray[pad:-pad, -pad:].ravel(),
        ]
    )
    if border.size == 0:
        return False
    black_frac = float((border < 18.0).mean())
    if black_frac < 0.78:
        return False
    y0, y1 = int(h * 0.15), max(int(h * 0.15) + 1, int(h * 0.85))
    x0, x1 = int(w * 0.15), max(int(w * 0.15) + 1, int(w * 0.85))
    center_p90 = float(np.percentile(gray[y0:y1, x0:x1], 90.0))
    return center_p90 > 65.0


def _decode_rgb(image_bytes: bytes) -> Tuple[np.ndarray, int, int, Optional[np.ndarray], bool]:
    """
    Decode any supported image format into an upright RGB array at working resolution,
    preserving transparent alpha masks composited strictly onto pure #000000 black.
    Returns (rgb, work_w, work_h, alpha_arr, is_alpha_cutout).
    """
    pil_img, pil_ops = _get_pil()
    np_mod = _get_np()
    alpha_arr: Optional[np.ndarray] = None
    is_alpha_cutout = False
    try:
        # Validate header signature cheaply before full raster allocation
        with Image.open(io.BytesIO(image_bytes)) as probe:
            probe.verify()

        with pil_img.open(io.BytesIO(image_bytes)) as opened:
            if opened.format == "JPEG" and max(opened.size) > 1536:
                try:
                    opened.draft("RGB", (1536, 1536))
                except Exception:
                    pass
            opened.load()
            if getattr(opened, "is_animated", False):
                opened.seek(0)
            img = pil_ops.exif_transpose(opened)

            # Scale 16-bit integer images safely down into 8-bit space before RGB conversion
            if img.mode in ("I;16", "I;16L", "I;16B", "I"):
                raw_16 = np.asarray(img, dtype=np.float32)
                max_v = float(raw_16.max()) if raw_16.size else 255.0
                scale_div = 257.0 if max_v > 255.0 else 1.0
                scaled = np.clip(raw_16 / scale_div, 0.0, 255.0).astype(np.uint8)
                rgb = Image.fromarray(scaled, mode="L").convert("RGB")
            elif img.mode in ("RGBA", "LA", "PA") or (
                img.mode == "P" and "transparency" in img.info
            ):
                rgba = img.convert("RGBA")
                alpha_raw = np.asarray(rgba.getchannel("A"), dtype=np.uint8)
                alpha_ch = alpha_raw.astype(np.float32) / 255.0
                bg = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
                bg.alpha_composite(rgba)
                rgb = bg.convert("RGB")
                if alpha_raw.size:
                    low_alpha_frac = float((alpha_raw < 32).mean())
                    if low_alpha_frac >= 0.10:
                        alpha_arr = alpha_ch
                        is_alpha_cutout = True
                    elif float((alpha_ch < 0.08).mean()) >= 0.02:
                        alpha_arr = alpha_ch
            else:
                rgb = img.convert("RGB")
    except Image.DecompressionBombError as exc:
        raise ValueError("Image resolution exceeds safety limit (25 MP).") from exc
    except Exception as exc:
        raise ValueError("Unable to decode image file.") from exc

    orig_w, orig_h = rgb.size
    if orig_w <= 0 or orig_h <= 0:
        raise ValueError("Image has invalid dimensions.")

    max_dim = max(orig_w, orig_h)
    if max_dim > 1024:
        scale = 1024.0 / max_dim
    elif max_dim < 320:
        scale = 320.0 / max_dim
    else:
        scale = 1.0

    work_w = max(160, int(round(orig_w * scale)))
    work_h = max(160, int(round(orig_h * scale)))
    if (work_w, work_h) != (orig_w, orig_h):
        rgb = rgb.resize((work_w, work_h), Image.Resampling.LANCZOS)
        if alpha_arr is not None:
            cv2_mod = _get_cv2()
            alpha_arr = cv2_mod.resize(
                alpha_arr,
                (work_w, work_h),
                interpolation=cv2_mod.INTER_AREA if scale < 1.0 else cv2_mod.INTER_LINEAR,
            )

    return np_mod.asarray(rgb, dtype=np.uint8), work_w, work_h, alpha_arr, is_alpha_cutout


def _refine_dark_pupil_bounded(
    gray: np.ndarray,
    init_cx: float,
    init_cy: float,
    search_rx: float,
    search_ry: float,
    win_x0: float,
    win_x1: float,
    win_y0: float,
    win_y1: float,
) -> Tuple[float, float]:
    """Refine iris/pupil center toward darkest local pupil centroid inside anthropometric window."""
    h, w = gray.shape
    clamped_cx = _clamp(init_cx, win_x0, win_x1)
    clamped_cy = _clamp(init_cy, win_y0, win_y1)

    x0 = max(0, int(round(max(win_x0, clamped_cx - search_rx))))
    x1 = min(w, int(round(min(win_x1, clamped_cx + search_rx))) + 1)
    y0 = max(0, int(round(max(win_y0, clamped_cy - search_ry))))
    y1 = min(h, int(round(min(win_y1, clamped_cy + search_ry))) + 1)
    if x1 - x0 < 3 or y1 - y0 < 3:
        return clamped_cx, clamped_cy

    patch = cv2.GaussianBlur(gray[y0:y1, x0:x1], (3, 3), 0.75)
    min_val = float(patch.min())
    max_val = float(patch.max())
    if max_val - min_val < 12.0:
        return clamped_cx, clamped_cy

    thresh = min_val + (max_val - min_val) * 0.22
    dark_mask = (patch <= thresh).astype(np.float32)
    mass = float(dark_mask.sum())
    if mass < 1.0:
        return clamped_cx, clamped_cy

    ys, xs = np.mgrid[y0:y1, x0:x1]
    dark_cx = float((xs * dark_mask).sum() / mass)
    dark_cy = float((ys * dark_mask).sum() / mass)

    refined_x = 0.50 * clamped_cx + 0.50 * dark_cx
    refined_y = 0.50 * clamped_cy + 0.50 * dark_cy
    return _clamp(refined_x, win_x0, win_x1), _clamp(refined_y, win_y0, win_y1)


def _enforce_anthropometric_eyes(
    gray: np.ndarray,
    eye_l: Dict[str, float],
    eye_r: Dict[str, float],
    face_box: Dict[str, float],
) -> Tuple[Dict[str, float], Dict[str, float]]:
    """
    Constrain left/right eyes inside anthropometric bands of face_box,
    refine each center toward its darkest local iris/pupil centroid, and enforce
    bilateral symmetry with almond rx ~ 0.095*fw, ry ~ 0.042*fh.
    """
    fx, fy, fw, fh = face_box["x"], face_box["y"], face_box["w"], face_box["h"]
    y_min = fy + 0.28 * fh
    y_max = fy + 0.48 * fh
    lx_min, lx_max = fx + 0.18 * fw, fx + 0.44 * fw
    rx_min, rx_max = fx + 0.56 * fw, fx + 0.82 * fw

    target_rx = max(4.5, fw * 0.095)
    target_ry = max(2.6, fh * 0.042)

    rx_l = _clamp(0.40 * eye_l["rx"] + 0.60 * target_rx, max(4.0, fw * 0.070), max(5.0, fw * 0.115))
    ry_l = _clamp(0.40 * eye_l["ry"] + 0.60 * target_ry, max(2.4, fh * 0.032), max(3.0, fh * 0.056))
    rx_r = _clamp(0.40 * eye_r["rx"] + 0.60 * target_rx, max(4.0, fw * 0.070), max(5.0, fw * 0.115))
    ry_r = _clamp(0.40 * eye_r["ry"] + 0.60 * target_ry, max(2.4, fh * 0.032), max(3.0, fh * 0.056))

    lcx, lcy = _refine_dark_pupil_bounded(
        gray, eye_l["iris_cx"], eye_l["iris_cy"], rx_l * 1.0, ry_l * 1.35, lx_min, lx_max, y_min, y_max
    )
    rcx, rcy = _refine_dark_pupil_bounded(
        gray, eye_r["iris_cx"], eye_r["iris_cy"], rx_r * 1.0, ry_r * 1.35, rx_min, rx_max, y_min, y_max
    )

    cx_l = _clamp(0.55 * _clamp(eye_l["cx"], lx_min, lx_max) + 0.45 * lcx, lx_min, lx_max)
    cy_l = _clamp(0.55 * _clamp(eye_l["cy"], y_min, y_max) + 0.45 * lcy, y_min, y_max)
    cx_r = _clamp(0.55 * _clamp(eye_r["cx"], rx_min, rx_max) + 0.45 * rcx, rx_min, rx_max)
    cy_r = _clamp(0.55 * _clamp(eye_r["cy"], y_min, y_max) + 0.45 * rcy, y_min, y_max)

    # Bilateral vertical symmetry within <= 4% of fh
    max_dy = 0.04 * fh
    if abs(cy_l - cy_r) > max_dy:
        mid_y = _clamp((cy_l + cy_r) * 0.5, y_min, y_max)
        half_dy = max_dy * 0.45
        if cy_l <= cy_r:
            cy_l = _clamp(mid_y - half_dy, y_min, y_max)
            cy_r = _clamp(mid_y + half_dy, y_min, y_max)
        else:
            cy_l = _clamp(mid_y + half_dy, y_min, y_max)
            cy_r = _clamp(mid_y - half_dy, y_min, y_max)

    # Anthropometric inter-ocular separation (0.28 * fw .. 0.46 * fw)
    sep = cx_r - cx_l
    min_sep = 0.28 * fw
    max_sep = 0.46 * fw
    if sep < min_sep or sep > max_sep:
        clamped_sep = _clamp(sep, min_sep, max_sep)
        mid_x = _clamp((cx_l + cx_r) * 0.5, fx + 0.45 * fw, fx + 0.55 * fw)
        cx_l = _clamp(mid_x - clamped_sep * 0.5, lx_min, lx_max)
        cx_r = _clamp(mid_x + clamped_sep * 0.5, rx_min, rx_max)

    # Compute tilt from eye-to-eye angle (bounded naturally)
    eye_angle = math.atan2(cy_r - cy_l, max(1.0, cx_r - cx_l))
    tilt_l = _clamp(0.65 * eye_l.get("tilt", eye_angle) + 0.35 * eye_angle, -0.18, 0.18)
    tilt_r = _clamp(0.65 * eye_r.get("tilt", eye_angle) + 0.35 * eye_angle, -0.18, 0.18)

    iris_lx, iris_ly = _refine_dark_pupil_bounded(
        gray, lcx, cy_l, rx_l * 0.55, ry_l * 0.70, cx_l - rx_l * 0.35, cx_l + rx_l * 0.35, cy_l - ry_l * 0.45, cy_l + ry_l * 0.45
    )
    iris_rx, iris_ry = _refine_dark_pupil_bounded(
        gray, rcx, cy_r, rx_r * 0.55, ry_r * 0.70, cx_r - rx_r * 0.35, cx_r + rx_r * 0.35, cy_r - ry_r * 0.45, cy_r + ry_r * 0.45
    )

    out_l = {
        "cx": cx_l,
        "cy": cy_l,
        "rx": rx_l,
        "ry": ry_l,
        "tilt": tilt_l,
        "iris_cx": iris_lx,
        "iris_cy": iris_ly,
        "iris_r": _clamp(eye_l.get("iris_r", rx_l * 0.38), 1.5, rx_l * 0.46),
        "upper_y": cy_l - ry_l,
        "lower_y": cy_l + ry_l,
    }
    out_r = {
        "cx": cx_r,
        "cy": cy_r,
        "rx": rx_r,
        "ry": ry_r,
        "tilt": tilt_r,
        "iris_cx": iris_rx,
        "iris_cy": iris_ry,
        "iris_r": _clamp(eye_r.get("iris_r", rx_r * 0.38), 1.5, rx_r * 0.46),
        "upper_y": cy_r - ry_r,
        "lower_y": cy_r + ry_r,
    }
    return out_l, out_r


def _eye_rois_have_ocular_contrast(
    gray: np.ndarray,
    eye_l: Dict[str, float],
    eye_r: Dict[str, float],
) -> bool:
    """Reject occluded/sunglasses/phantom eye sockets where sclera-vs-pupil contrast is missing."""
    h, w = gray.shape
    for eye in (eye_l, eye_r):
        x0 = max(0, int(round(eye["cx"] - eye["rx"])))
        x1 = min(w, int(round(eye["cx"] + eye["rx"])) + 1)
        y0 = max(0, int(round(eye["cy"] - eye["ry"] * 1.2)))
        y1 = min(h, int(round(eye["cy"] + eye["ry"] * 1.2)) + 1)
        if x1 - x0 < 3 or y1 - y0 < 3:
            return False
        patch = gray[y0:y1, x0:x1]
        if float(np.percentile(patch, 95) - np.percentile(patch, 5)) < 16.0:
            return False
    return True


def _validate_eye_pair(
    eye_l: Dict[str, float],
    eye_r: Dict[str, float],
    face_box: Dict[str, float],
) -> bool:
    """Verify mathematically that both eyes sit symmetrically in upper-middle face bounds."""
    fx, fy, fw, fh = face_box["x"], face_box["y"], face_box["w"], face_box["h"]
    if eye_l["cx"] >= eye_r["cx"]:
        return False
    sep = eye_r["cx"] - eye_l["cx"]
    if sep < 0.28 * fw - 1e-3 or sep > 0.46 * fw + 1e-3:
        return False
    if abs(eye_l["cy"] - eye_r["cy"]) > 0.04 * fh + 1e-3:
        return False
    if eye_l["cx"] < fx + 0.18 * fw - 1e-3 or eye_l["cx"] > fx + 0.44 * fw + 1e-3:
        return False
    if eye_r["cx"] < fx + 0.56 * fw - 1e-3 or eye_r["cx"] > fx + 0.82 * fw + 1e-3:
        return False
    y_lo = fy + 0.28 * fh - 1e-3
    y_hi = fy + 0.48 * fh + 1e-3
    for eye in (eye_l, eye_r):
        if eye["rx"] <= 1.0 or eye["ry"] <= 1.0:
            return False
        aspect = eye["ry"] / eye["rx"]
        if aspect < 0.15 or aspect > 0.90:
            return False
        if eye["cy"] < y_lo or eye["cy"] > y_hi:
            return False
    return True


def _run_mediapipe(rgb: np.ndarray, gray: np.ndarray) -> Dict[str, Any]:
    result: Dict[str, Any] = {
        "person_mask": None,
        "hair_mask": None,
        "clothes_mask": None,
        "face": None,
    }
    try:
        _init_vision_runners()
    except Exception:
        return result

    if _FACE_LANDMARKER is None and _BINARY_SEGMENTER is None and _MULTICLASS_SEGMENTER is None:
        return result

    h, w, _ = rgb.shape
    # Run segmentation strictly at <=320px to stay safely inside Render Free 512MB RAM
    seg_max = max(h, w)
    try:
        if seg_max > 320:
            seg_scale = 320.0 / seg_max
            seg_w = max(64, int(round(w * seg_scale)))
            seg_h = max(64, int(round(h * seg_scale)))
            seg_rgb = np.ascontiguousarray(cv2.resize(rgb, (seg_w, seg_h), interpolation=cv2.INTER_AREA))
        else:
            seg_rgb = np.ascontiguousarray(rgb)
        seg_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=seg_rgb)
    except Exception:
        return result

    if _BINARY_SEGMENTER is not None:
        try:
            with _RUNNER_LOCK:
                bin_res = _BINARY_SEGMENTER.segment(seg_img)
            masks = bin_res.confidence_masks or []
            if masks:
                raw_m = masks[-1].numpy_view().squeeze()
                person = cv2.resize(raw_m, (w, h), interpolation=cv2.INTER_LINEAR)
                result["person_mask"] = np.clip(person, 0.0, 1.0)
        except Exception:
            result["person_mask"] = None

    if _MULTICLASS_SEGMENTER is not None:
        try:
            with _RUNNER_LOCK:
                mc_res = _MULTICLASS_SEGMENTER.segment(seg_img)
            masks = mc_res.confidence_masks or []
            if len(masks) >= 5:
                hair = cv2.resize(masks[1].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
                body_skin = cv2.resize(masks[2].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
                face_skin = cv2.resize(masks[3].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
                clothes = cv2.resize(masks[4].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
                if float(face_skin.max()) >= 0.35 or float(hair.max()) >= 0.45:
                    result["hair_mask"] = np.clip(hair, 0.0, 1.0)
                    result["clothes_mask"] = np.clip(clothes + body_skin * 0.7, 0.0, 1.0)
        except Exception:
            result["hair_mask"] = None
            result["clothes_mask"] = None

    if _FACE_LANDMARKER is not None:
        try:
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
            with _RUNNER_LOCK:
                face_res = _FACE_LANDMARKER.detect(mp_img)
        except Exception:
            face_res = None
        if face_res is not None and face_res.face_landmarks:
            lms = face_res.face_landmarks[0]
            if len(lms) >= 478:
                pts = np.array([[lm.x * w, lm.y * h] for lm in lms], dtype=np.float32)

                oval_pts = pts[FACE_OVAL_ORDER]
                brow_pts = np.vstack([pts[LEFT_EYEBROW_IDX], pts[RIGHT_EYEBROW_IDX]])
                all_face_pts = np.vstack([oval_pts, brow_pts])

                fx0, fy0 = float(all_face_pts[:, 0].min()), float(all_face_pts[:, 1].min())
                fx1, fy1 = float(all_face_pts[:, 0].max()), float(all_face_pts[:, 1].max())
                fw = max(10.0, fx1 - fx0)
                fh = max(10.0, fy1 - fy0)
                face_box = {"x": fx0, "y": fy0, "w": fw, "h": fh}

                def build_eye(contour_idx: List[int], iris_idx: List[int]) -> Dict[str, float]:
                    c_pts = pts[contour_idx]
                    i_pts = pts[iris_idx]
                    p_left = c_pts[c_pts[:, 0].argmin()]
                    p_right = c_pts[c_pts[:, 0].argmax()]
                    cx = float((p_left[0] + p_right[0]) * 0.5)
                    cy = float(c_pts[:, 1].mean())
                    rx = max(4.5, float(np.hypot(p_right[0] - p_left[0], p_right[1] - p_left[1]) * 0.56))
                    eye_h = float(c_pts[:, 1].max() - c_pts[:, 1].min())
                    ry = max(2.6, max(eye_h * 0.65, rx * 0.38))
                    tilt = float(math.atan2(p_right[1] - p_left[1], max(1.0, p_right[0] - p_left[0])))

                    icx, icy = float(i_pts[0, 0]), float(i_pts[0, 1])
                    if len(i_pts) >= 5:
                        ir_dists = np.hypot(i_pts[1:, 0] - icx, i_pts[1:, 1] - icy)
                        iris_r = max(2.0, float(ir_dists.mean()))
                    else:
                        iris_r = max(2.0, rx * 0.36)

                    return {
                        "cx": cx,
                        "cy": cy,
                        "rx": rx,
                        "ry": ry,
                        "tilt": tilt,
                        "iris_cx": icx,
                        "iris_cy": icy,
                        "iris_r": iris_r,
                        "upper_y": float(c_pts[:, 1].min()),
                        "lower_y": float(c_pts[:, 1].max()),
                    }

                eye_a = build_eye(SUBJECT_RIGHT_EYE_CONTOUR, SUBJECT_RIGHT_IRIS_IDX)
                eye_b = build_eye(SUBJECT_LEFT_EYE_CONTOUR, SUBJECT_LEFT_IRIS_IDX)
                raw_eye_l, raw_eye_r = (
                    (eye_a, eye_b) if eye_a["cx"] <= eye_b["cx"] else (eye_b, eye_a)
                )
                eye_l, eye_r = _enforce_anthropometric_eyes(gray, raw_eye_l, raw_eye_r, face_box)

                if _validate_eye_pair(eye_l, eye_r, face_box):
                    has_eyes = _eye_rois_have_ocular_contrast(gray, eye_l, eye_r)
                    excl_mask = np.zeros((h, w), dtype=np.uint8)
                    hull = cv2.convexHull(all_face_pts.astype(np.int32))
                    cv2.fillPoly(excl_mask, [hull], 255)
                    pad = max(3, int(round(fw * 0.035)))
                    excl_mask = cv2.dilate(
                        excl_mask,
                        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (pad * 2 + 1, pad * 2 + 1)),
                    )

                    result["face"] = {
                        "face_box": face_box,
                        "face_cx": (fx0 + fx1) * 0.5,
                        "face_cy": (fy0 + fy1) * 0.5,
                        "face_rx": fw * 0.52,
                        "face_ry": fh * 0.54,
                        "eye_l": eye_l,
                        "eye_r": eye_r,
                        "has_eyes": has_eyes,
                        "excl_mask": excl_mask,
                    }

    return result


def _detect_face_opencv(gray: np.ndarray) -> Optional[Dict[str, Any]]:
    """OpenCV Haar face/eye fallback with CLAHE pre-enhancement for backlit/low-contrast portraits."""
    _init_haar_cascades()
    if _HAAR_FACE_CASCADE is None:
        return None
    h, w = gray.shape
    gray_u8 = np.clip(gray, 0, 255).astype(np.uint8)
    clahe_u8 = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray_u8)
    with _CASCADE_LOCK:
        faces = _HAAR_FACE_CASCADE.detectMultiScale(
            clahe_u8, scaleFactor=1.1, minNeighbors=4, minSize=(48, 48)
        )
        if len(faces) == 0:
            faces = _HAAR_FACE_CASCADE.detectMultiScale(
                gray_u8, scaleFactor=1.1, minNeighbors=4, minSize=(48, 48)
            )
    if len(faces) == 0:
        return None

    fx, fy, fw, fh = max(faces, key=lambda box: box[2] * box[3])
    face_box = {"x": float(fx), "y": float(fy), "w": float(fw), "h": float(fh)}

    eye_l = {
        "cx": fx + fw * 0.31,
        "cy": fy + fh * 0.37,
        "rx": max(4.5, fw * 0.095),
        "ry": max(2.6, fh * 0.042),
        "tilt": 0.0,
        "iris_cx": fx + fw * 0.31,
        "iris_cy": fy + fh * 0.37,
        "iris_r": max(1.8, fw * 0.036),
        "upper_y": fy + fh * 0.328,
        "lower_y": fy + fh * 0.412,
    }
    eye_r = {
        "cx": fx + fw * 0.69,
        "cy": fy + fh * 0.37,
        "rx": max(4.5, fw * 0.095),
        "ry": max(2.6, fh * 0.042),
        "tilt": 0.0,
        "iris_cx": fx + fw * 0.69,
        "iris_cy": fy + fh * 0.37,
        "iris_r": max(1.8, fw * 0.036),
        "upper_y": fy + fh * 0.328,
        "lower_y": fy + fh * 0.412,
    }

    if _HAAR_EYE_CASCADE is not None:
        roi_y0 = fy + int(fh * 0.22)
        roi_y1 = fy + int(fh * 0.54)
        roi = gray[roi_y0:roi_y1, fx : fx + fw].astype(np.uint8)
        with _CASCADE_LOCK:
            eyes = _HAAR_EYE_CASCADE.detectMultiScale(
                roi, scaleFactor=1.08, minNeighbors=4, minSize=(14, 10)
            )
        if len(eyes) >= 2:
            left_candidates = [
                e
                for e in eyes
                if fw * 0.16 <= (e[0] + e[2] * 0.5) <= fw * 0.46
                and (roi_y0 - fy + e[1] + e[3] * 0.5) <= fh * 0.50
            ]
            right_candidates = [
                e
                for e in eyes
                if fw * 0.54 <= (e[0] + e[2] * 0.5) <= fw * 0.84
                and (roi_y0 - fy + e[1] + e[3] * 0.5) <= fh * 0.50
            ]
            if left_candidates and right_candidates:
                lx, ly, lw, lh = max(left_candidates, key=lambda b: b[2] * b[3])
                rx_b, ry_b, rw, rh = max(right_candidates, key=lambda b: b[2] * b[3])
                eye_l.update(
                    cx=fx + lx + lw * 0.5,
                    cy=roi_y0 + ly + lh * 0.5,
                    rx=max(4.5, min(lw * 0.42, fw * 0.11)),
                    ry=max(2.6, min(lh * 0.28, fh * 0.055)),
                    iris_cx=fx + lx + lw * 0.5,
                    iris_cy=roi_y0 + ly + lh * 0.5,
                )
                eye_r.update(
                    cx=fx + rx_b + rw * 0.5,
                    cy=roi_y0 + ry_b + rh * 0.5,
                    rx=max(4.5, min(rw * 0.42, fw * 0.11)),
                    ry=max(2.6, min(rh * 0.28, fh * 0.055)),
                    iris_cx=fx + rx_b + rw * 0.5,
                    iris_cy=roi_y0 + ry_b + rh * 0.5,
                )

    eye_l, eye_r = _enforce_anthropometric_eyes(gray, eye_l, eye_r, face_box)

    if not _validate_eye_pair(eye_l, eye_r, face_box):
        return None
    has_eyes = _eye_rois_have_ocular_contrast(gray, eye_l, eye_r)

    excl_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(
        excl_mask,
        (int(round(fx + fw * 0.5)), int(round(fy + fh * 0.5))),
        (int(round(fw * 0.48)), int(round(fh * 0.54))),
        0, 0, 360, 255, -1,
    )

    return {
        "face_box": face_box,
        "face_cx": fx + fw * 0.5,
        "face_cy": fy + fh * 0.5,
        "face_rx": fw * 0.5,
        "face_ry": fh * 0.54,
        "eye_l": eye_l,
        "eye_r": eye_r,
        "has_eyes": has_eyes,
        "excl_mask": excl_mask,
    }


def _heuristic_face_and_eyes(gray: np.ndarray, fg_mask: np.ndarray) -> Dict[str, Any]:
    """Proportional fallback when neither MediaPipe nor Haar detects a photorealistic face."""
    h, w = gray.shape
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    sal = np.clip((np.abs(gx) + np.abs(gy)) * 0.65 + gray * fg_mask * 0.5, 0.0, 255.0)
    sal *= fg_mask

    total = float(sal.sum())
    if total > 50.0:
        ys, xs = np.mgrid[0:h, 0:w]
        cx = float((xs * sal).sum() / total)
        upper = sal.copy()
        upper[int(h * 0.65) :, :] *= 0.2
        u_sum = float(upper.sum()) or total
        cy = float((ys * upper).sum() / u_sum)
        active = fg_mask > 0.35
        if np.any(active):
            ac = np.where(active)[1]
            ar = np.where(active)[0]
            min_x, max_x = int(ac.min()), int(ac.max())
            min_y, max_y = int(ar.min()), int(ar.max())
        else:
            min_x, max_x, min_y, max_y = 0, w - 1, 0, h - 1
    else:
        cx, cy = w * 0.5, h * 0.38
        min_x, max_x, min_y, max_y = 0, w - 1, 0, h - 1

    subj_w = max(w * 0.35, float(max_x - min_x + 1))
    subj_h = max(h * 0.40, float(max_y - min_y + 1))
    face_cx = _clamp(cx, w * 0.25, w * 0.75)
    face_cy = _clamp(cy, h * 0.24, h * 0.50)
    face_rx = _clamp(subj_w * 0.24, w * 0.12, w * 0.24)
    face_ry = _clamp(subj_h * 0.26, h * 0.15, h * 0.28)
    face_box = {
        "x": face_cx - face_rx,
        "y": face_cy - face_ry,
        "w": face_rx * 2.0,
        "h": face_ry * 2.0,
    }

    eye_y = face_box["y"] + face_box["h"] * 0.37
    left_x = face_box["x"] + face_box["w"] * 0.31
    right_x = face_box["x"] + face_box["w"] * 0.69
    eye_rx = max(4.5, face_box["w"] * 0.095)
    eye_ry = max(2.6, face_box["h"] * 0.042)

    eye_l = {
        "cx": left_x,
        "cy": eye_y,
        "rx": eye_rx,
        "ry": eye_ry,
        "tilt": 0.0,
        "iris_cx": left_x,
        "iris_cy": eye_y,
        "iris_r": max(1.8, eye_rx * 0.38),
        "upper_y": eye_y - eye_ry,
        "lower_y": eye_y + eye_ry,
    }
    eye_r = {
        "cx": right_x,
        "cy": eye_y,
        "rx": eye_rx,
        "ry": eye_ry,
        "tilt": 0.0,
        "iris_cx": right_x,
        "iris_cy": eye_y,
        "iris_r": max(1.8, eye_rx * 0.38),
        "upper_y": eye_y - eye_ry,
        "lower_y": eye_y + eye_ry,
    }
    eye_l, eye_r = _enforce_anthropometric_eyes(gray, eye_l, eye_r, face_box)

    excl_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(
        excl_mask,
        (int(round(face_cx)), int(round(face_cy))),
        (int(round(face_rx)), int(round(face_ry))),
        0, 0, 360, 255, -1,
    )

    return {
        "face_box": face_box,
        "face_cx": face_cx,
        "face_cy": face_cy,
        "face_rx": face_rx,
        "face_ry": face_ry,
        "eye_l": eye_l,
        "eye_r": eye_r,
        "has_eyes": False,
        "excl_mask": excl_mask,
    }


def _fill_interior_holes(fg: np.ndarray) -> np.ndarray:
    """Fill small dark/shadowed holes strictly enclosed inside the person while preserving outer cutouts."""
    h, w = fg.shape
    binary = (fg > 0.50).astype(np.uint8)
    padded = cv2.copyMakeBorder(binary, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
    flood = padded.copy()
    mask_ff = np.zeros((h + 4, w + 4), dtype=np.uint8)
    cv2.floodFill(flood, mask_ff, (0, 0), 255)
    interior_holes = flood[1:-1, 1:-1] == 0
    if not np.any(interior_holes):
        return fg
    return np.where(interior_holes, np.maximum(fg, 0.85), fg).astype(np.float32)


def _cleanup_fg_components(
    fg: np.ndarray,
    excl_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Keep strictly the main person component (overlapping face/largest torso) and strip background noise."""
    binary = (fg > 0.38).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    if num_labels <= 1:
        return fg

    areas = stats[1:, cv2.CC_STAT_AREA]
    if areas.size == 0:
        return fg
    max_lbl = 1 + int(np.argmax(areas))
    max_area = int(stats[max_lbl, cv2.CC_STAT_AREA])
    if max_area <= 0:
        return fg

    img_h = fg.shape[0]
    keep = np.zeros_like(binary, dtype=np.float32)
    any_kept = False
    for lbl in range(1, num_labels):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        top = int(stats[lbl, cv2.CC_STAT_TOP])
        comp_w = int(stats[lbl, cv2.CC_STAT_WIDTH])
        comp_h = int(stats[lbl, cv2.CC_STAT_HEIGHT])
        comp_mask = labels == lbl
        overlaps_face = bool(
            excl_mask is not None and np.any(comp_mask & (excl_mask > 0))
        )
        # Drop flat horizontal strips hugging the image bottom edge (desk/floor/border leaks)
        flat_bottom_strip = (
            (not overlaps_face)
            and (top + comp_h >= img_h - 4)
            and (comp_h <= max(4, int(round(img_h * 0.035))))
            and (comp_w >= comp_h * 3)
        )
        if flat_bottom_strip:
            continue
        if overlaps_face or lbl == max_lbl or (excl_mask is None and area >= max(36, int(max_area * 0.25))):
            keep[comp_mask] = 1.0
            any_kept = True

    if not any_kept:
        keep[labels == max_lbl] = 1.0

    # Mild dilation keeps adjacent wispy hair filaments connected cleanly
    pad = max(2, int(round(fg.shape[1] * 0.008)))
    dilated = cv2.dilate(
        keep,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (pad * 2 + 1, pad * 2 + 1)),
        borderType=cv2.BORDER_CONSTANT,
        borderValue=0,
    )
    out = fg * dilated
    out[0, :] = 0.0
    out[-1, :] = 0.0
    out[:, 0] = 0.0
    out[:, -1] = 0.0
    return out


def _refine_trimap_grabcut(
    rgb: np.ndarray,
    mp_person: np.ndarray,
    excl_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Refine person boundary using trimap-seeded GrabCut at <=320px so walls/chairs vanish quickly around hair & shoulders."""
    h, w = mp_person.shape
    max_dim = max(h, w)
    if max_dim > 320:
        scale = 320.0 / max_dim
        gw, gh = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
        rgb_s = cv2.resize(rgb, (gw, gh), interpolation=cv2.INTER_AREA)
        mp_s = cv2.resize(mp_person, (gw, gh), interpolation=cv2.INTER_LINEAR)
        excl_s = (
            cv2.resize(excl_mask, (gw, gh), interpolation=cv2.INTER_NEAREST)
            if excl_mask is not None
            else None
        )
    else:
        gw, gh = w, h
        rgb_s = rgb
        mp_s = mp_person
        excl_s = excl_mask

    gc_mask = np.full((gh, gw), cv2.GC_PR_BGD, dtype=np.uint8)
    gc_mask[mp_s >= 0.50] = cv2.GC_PR_FGD
    gc_mask[mp_s < 0.12] = cv2.GC_BGD

    erode_px = max(2, int(round(gw * 0.012)))
    ek = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_px * 2 + 1, erode_px * 2 + 1))
    def_fgd = cv2.erode((mp_s > 0.88).astype(np.uint8), ek, borderType=cv2.BORDER_CONSTANT, borderValue=0) > 0
    if excl_s is not None and np.any(excl_s > 128):
        def_fgd = def_fgd | (excl_s > 128)
    gc_mask[def_fgd] = cv2.GC_FGD

    fg_count = int(np.count_nonzero((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD)))
    bg_count = int(np.count_nonzero((gc_mask == cv2.GC_BGD) | (gc_mask == cv2.GC_PR_BGD)))
    if fg_count < 50 or bg_count < 50:
        return mp_person

    try:
        bgd_model = np.zeros((1, 65), np.float64)
        fgd_model = np.zeros((1, 65), np.float64)
        cv2.grabCut(rgb_s, gc_mask, None, bgd_model, fgd_model, 2, cv2.GC_INIT_WITH_MASK)
        gc_bin = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 1.0, 0.0).astype(np.float32)
        mean_fg = float(gc_bin.mean())
        if not (0.03 < mean_fg < 0.94):
            return mp_person
        if (gw, gh) != (w, h):
            gc_full = cv2.resize(gc_bin, (w, h), interpolation=cv2.INTER_LINEAR)
        else:
            gc_full = gc_bin
        return np.clip(0.55 * mp_person + 0.45 * gc_full, 0.0, 1.0)
    except (cv2.error, Exception):
        return mp_person


def _tight_alpha_curve(fg: np.ndarray) -> np.ndarray:
    """Suppress murky <0.45 background probabilities straight to 0.0 and feather cleanly over 0.45..0.72."""
    tight = np.clip((fg - 0.45) / 0.27, 0.0, 1.0)
    tight = cv2.GaussianBlur(tight, (0, 0), max(1.0, fg.shape[1] * 0.0025), borderType=cv2.BORDER_CONSTANT)
    return np.clip(tight, 0.0, 1.0)


def _compute_foreground_mask(
    rgb: np.ndarray,
    gray: np.ndarray,
    mp_person: Optional[np.ndarray],
    has_face: bool,
    face_box: Optional[Dict[str, float]] = None,
    excl_mask: Optional[np.ndarray] = None,
    alpha_mask: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, bool]:
    """
    Isolate the portrait subject cleanly onto pure #000000 black background using
    transparent alpha masks (if supplied), MediaPipe Selfie Segmentation, GrabCut seeded from
    detected face + torso/hair box, or uniform-border color isolation with cleanup.
    """
    h, w = gray.shape

    # 0. Pre-existing transparent cutout (RGBA/LA/P+transparency): honor alpha directly
    if alpha_mask is not None and float((alpha_mask > 0.15).mean()) >= 0.03:
        fg = np.clip(alpha_mask, 0.0, 1.0)
        if excl_mask is not None and np.any(excl_mask > 0):
            fg = np.maximum(fg, excl_mask.astype(np.float32) / 255.0)
        fg = _cleanup_fg_components(fg, excl_mask)
        fg = cv2.GaussianBlur(fg, (0, 0), max(1.6, w * 0.005), borderType=cv2.BORDER_CONSTANT)
        return np.clip(fg, 0.0, 1.0), False

    face_covered = True
    if mp_person is not None and excl_mask is not None and np.any(excl_mask > 0):
        face_covered = float(mp_person[excl_mask > 0].mean()) >= 0.40

    # 1. Primary: MediaPipe Selfie Segmentation + trimap-seeded GrabCut refinement
    if mp_person is not None and face_covered and float(mp_person.max()) >= 0.45 and (
        has_face or float((mp_person > 0.5).mean()) >= 0.04
    ):
        refined = _refine_trimap_grabcut(rgb, mp_person, excl_mask)
        if excl_mask is not None and np.any(excl_mask > 0):
            refined = np.maximum(refined, excl_mask.astype(np.float32) / 255.0)
        fg = _fill_interior_holes(refined)
        fg = _cleanup_fg_components(fg, excl_mask)
        return _tight_alpha_curve(fg), True

    # Early pure-black studio border preservation: avoid GrabCut chewing dark hair/clothes
    pad_y_chk = max(3, h // 18)
    pad_x_chk = max(3, w // 18)
    b_sample = np.concatenate(
        [
            gray[:pad_y_chk, :].ravel(),
            gray[-pad_y_chk:, :].ravel(),
            gray[:, :pad_x_chk].ravel(),
            gray[:, -pad_x_chk:].ravel(),
        ]
    )
    if float(np.median(b_sample)) < 12.0 and float(np.std(b_sample)) < 9.0:
        fg = np.clip((gray - 6.0) / 14.0, 0.0, 1.0)
        if excl_mask is not None and np.any(excl_mask > 0):
            fg = np.maximum(fg, excl_mask.astype(np.float32) / 255.0)
        fg = _cleanup_fg_components(fg, excl_mask)
        fg = cv2.GaussianBlur(fg, (0, 0), max(1.8, w * 0.006), borderType=cv2.BORDER_CONSTANT)
        return np.clip(fg, 0.0, 1.0), False

    # 2. Secondary: GrabCut seeded from detected face + torso/hair box at <=320px for fast response
    if has_face and face_box is not None:
        try:
            fx, fy, fw, fh = face_box["x"], face_box["y"], face_box["w"], face_box["h"]
            gc_mask = np.full((h, w), cv2.GC_PR_BGD, dtype=np.uint8)
            margin_x = max(2, int(round(w * 0.06)))
            margin_y = max(2, int(round(h * 0.06)))
            gc_mask[:margin_y, :] = cv2.GC_BGD
            gc_mask[:, :margin_x] = cv2.GC_BGD
            gc_mask[:, -margin_x:] = cv2.GC_BGD

            # Probable foreground around hair/crown + shoulders/torso
            hx0 = max(0, int(round(fx - fw * 0.85)))
            hx1 = min(w, int(round(fx + fw * 1.85)))
            hy0 = max(0, int(round(fy - fh * 0.55)))
            hy1 = min(h, int(round(fy + fh * 2.60)))
            gc_mask[hy0:hy1, hx0:hx1] = cv2.GC_PR_FGD

            # Definite foreground inside detected face & core upper chest
            if excl_mask is not None and np.any(excl_mask > 0):
                gc_mask[excl_mask > 128] = cv2.GC_FGD
            tx0 = max(0, int(round(fx + fw * 0.15)))
            tx1 = min(w, int(round(fx + fw * 0.85)))
            ty0 = max(0, int(round(fy + fh * 0.95)))
            ty1 = min(h, int(round(fy + fh * 1.65)))
            if tx1 > tx0 and ty1 > ty0:
                gc_mask[ty0:ty1, tx0:tx1] = cv2.GC_FGD

            max_dim = max(h, w)
            if max_dim > 320:
                g_scale = 320.0 / max_dim
                gw, gh = max(64, int(round(w * g_scale))), max(64, int(round(h * g_scale)))
                rgb_gc = cv2.resize(rgb, (gw, gh), interpolation=cv2.INTER_AREA)
                gc_s = cv2.resize(gc_mask, (gw, gh), interpolation=cv2.INTER_NEAREST)
            else:
                rgb_gc = rgb
                gc_s = gc_mask

            fg_count = int(np.count_nonzero((gc_s == cv2.GC_FGD) | (gc_s == cv2.GC_PR_FGD)))
            bg_count = int(np.count_nonzero((gc_s == cv2.GC_BGD) | (gc_s == cv2.GC_PR_BGD)))
            if fg_count >= 50 and bg_count >= 50:
                bgd_model = np.zeros((1, 65), np.float64)
                fgd_model = np.zeros((1, 65), np.float64)
                cv2.grabCut(rgb_gc, gc_s, None, bgd_model, fgd_model, 2, cv2.GC_INIT_WITH_MASK)
                gc_fg_s = np.where(
                    (gc_s == cv2.GC_FGD) | (gc_s == cv2.GC_PR_FGD), 1.0, 0.0
                ).astype(np.float32)
                gc_fg = (
                    cv2.resize(gc_fg_s, (w, h), interpolation=cv2.INTER_LINEAR)
                    if rgb_gc is not rgb
                    else gc_fg_s
                )
                fg_frac = float(gc_fg.mean())
                if 0.04 < fg_frac < 0.92:
                    if excl_mask is not None and np.any(excl_mask > 0):
                        gc_fg = np.maximum(gc_fg, excl_mask.astype(np.float32) / 255.0)
                    gc_fg = _fill_interior_holes(gc_fg)
                    gc_fg = _cleanup_fg_components(gc_fg, excl_mask)
                    return _tight_alpha_curve(gc_fg), True
        except (cv2.error, Exception):
            pass

    # 3. Tertiary: Uniform / bright studio border isolation
    pad_y = max(3, h // 14)
    pad_x = max(3, w // 14)
    border = np.concatenate(
        [
            gray[:pad_y, :].ravel(),
            gray[-pad_y:, :].ravel(),
            gray[:, :pad_x].ravel(),
            gray[:, -pad_x:].ravel(),
        ]
    )
    border_med = float(np.median(border))
    border_std = float(np.std(border))
    center_patch = gray[int(h * 0.2) : int(h * 0.8), int(w * 0.2) : int(w * 0.8)]
    center_mean = float(center_patch.mean())
    center_std = float(center_patch.std())

    if border_std < 38.0 and (
        abs(center_mean - border_med) > 14.0 or center_std > border_std + 12.0
    ):
        diff = np.abs(gray - border_med)
        fg = np.clip((diff - 12.0) / 24.0, 0.0, 1.0)
        if excl_mask is not None and np.any(excl_mask > 0):
            fg = np.maximum(fg, excl_mask.astype(np.float32) / 255.0)
        fg = _fill_interior_holes(fg)
        fg = _cleanup_fg_components(fg, excl_mask)
        fg = _tight_alpha_curve(fg)
        corner_fade = np.ones((h, w), dtype=np.float32)
        corner_fade[:2, :] *= 0.0
        corner_fade[-2:, :] *= 0.0
        corner_fade[:, :2] *= 0.0
        corner_fade[:, -2:] *= 0.0
        return np.clip(fg * corner_fade, 0.0, 1.0), True

    # 4. Soft radial vignette fallback
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xs - w * 0.5) / max(w * 0.5, 1.0)
    ny = (ys - h * 0.5) / max(h * 0.5, 1.0)
    r = np.hypot(nx, ny)
    vignette = np.clip(1.0 - np.maximum(0.0, (r - 0.45) / 0.85) ** 1.8, 0.08, 1.0)
    return vignette.astype(np.float32), False


def _preprocess_foreground_clahe(
    rgb: np.ndarray,
    fg_mask: np.ndarray,
    face_info: Dict[str, Any],
) -> np.ndarray:
    """
    CIE LAB L* + YCrCb face/skin-zone luminance clarity pipeline:
    - Edge-preserving bilateral filter + feature-weighted adaptive CLAHE
    - Adaptive filmic shadow-lift curve when R_FACE median < 118 (lifts dark/deep complexions
      and low-key selfies into rich mid-density ASCII while anchoring true dark creases)
    - Anti-blowout gamma + soft highlight shoulder on bright complexions (top3_frac ~ 0.04-0.13)
    - Eroded interior DoG detail (0.0 outer silhouette edge = zero white halo)
    """
    _get_np()
    _get_cv2()
    h, w = rgb.shape[:2]
    r_ch = rgb[:, :, 0].astype(np.float32)
    g_ch = rgb[:, :, 1].astype(np.float32)
    b_ch = rgb[:, :, 2].astype(np.float32)
    gray_f = 0.2126 * r_ch + 0.7152 * g_ch + 0.0722 * b_ch

    # Blend CIE LAB L* (shadow/skin separation) + Rec.709 (balanced highlight curve)
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    lab_l = lab[:, :, 0].astype(np.float32)
    percept_l = 0.40 * lab_l + 0.60 * gray_f

    # Gentle bilateral smoothing keeps skin planes silky while preserving brows, lashes, and lips
    percept_u8 = np.clip(percept_l, 0, 255).astype(np.uint8)
    bilat_f = cv2.bilateralFilter(percept_u8, 5, 22, 22).astype(np.float32)
    smooth_base = 0.62 * percept_l + 0.38 * bilat_f
    smooth_u8 = np.clip(smooth_base, 0, 255).astype(np.uint8)

    fg_sample = fg_mask > 0.58
    if not np.any(fg_sample):
        fg_sample = fg_mask > 0.28

    excl_mask_u8 = face_info["excl_mask"]
    excl_bool = (excl_mask_u8 > 0) & (fg_mask > 0.35)
    excl_float = (excl_mask_u8 > 0).astype(np.float32)

    # Gently emphasize detected skin pixels inside R_FACE when estimating complexion tone
    ycrcb = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb)
    skin_zone = (
        excl_bool
        & (ycrcb[:, :, 1] >= 128)
        & (ycrcb[:, :, 1] <= 185)
        & (ycrcb[:, :, 2] >= 70)
        & (ycrcb[:, :, 2] <= 135)
    )
    face_sample = skin_zone if int(np.count_nonzero(skin_zone)) >= 120 else excl_bool
    if int(np.count_nonzero(face_sample)) < 100:
        face_sample = fg_sample

    if np.any(face_sample):
        init_face_vals = smooth_base[face_sample]
        init_face_p50 = float(np.median(init_face_vals))
    else:
        init_face_p50 = 120.0
    is_dark_face = 8.0 < init_face_p50 < 118.0

    # Adaptive CLAHE: 1.35 on dark faces, 1.15 on brighter faces; 35% in R_FACE, 25% hair/clothes
    clahe_clip = 1.35 if is_dark_face else 1.15
    clahe = cv2.createCLAHE(clipLimit=clahe_clip, tileGridSize=(8, 8))
    clahe_f = clahe.apply(smooth_u8).astype(np.float32)
    fg_var = float(np.std(smooth_base[fg_sample])) if np.any(fg_sample) else float(np.std(smooth_base))
    var_scale = 1.0 if fg_var > 10.0 else 0.45
    clahe_w = fg_mask * var_scale * (0.25 + 0.10 * excl_float)
    lum_base = smooth_base * (1.0 - clahe_w) + clahe_f * clahe_w

    # Feature-aware multi-scale DoG clarity strictly inside eroded interior mask (0.0 on outer 2-3px edge)
    erode_r = max(5, int(round(w * 0.016)))
    erode_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_r * 2 + 1, erode_r * 2 + 1))
    fg_interior = cv2.erode((fg_mask > 0.55).astype(np.float32), erode_k, borderType=cv2.BORDER_CONSTANT, borderValue=0)
    fg_interior = cv2.GaussianBlur(fg_interior, (0, 0), max(1.4, w * 0.0038), borderType=cv2.BORDER_CONSTANT)

    detail_w = np.full((h, w), 0.22, dtype=np.float32)
    fbox = face_info["face_box"]
    fx, fy, fw, fh = fbox["x"], fbox["y"], fbox["w"], fbox["h"]
    # Hair halo strands: 0.65 weight outside face box
    hx0 = max(0, int(round(fx - fw * 0.75)))
    hx1 = min(w, int(round(fx + fw * 1.75)))
    hy0 = max(0, int(round(fy - fh * 0.50)))
    hy1 = min(h, int(round(fy + fh * 1.45)))
    detail_w[hy0:hy1, hx0:hx1] = 0.65
    # Core facial landmarks (brows, eyes, nose, lips, glasses rims): 1.00 weight
    lx0 = max(0, int(round(fx + fw * 0.14)))
    lx1 = min(w, int(round(fx + fw * 0.86)))
    ly0 = max(0, int(round(fy + fh * 0.16)))
    ly1 = min(h, int(round(fy + fh * 0.88)))
    if lx1 > lx0 and ly1 > ly0:
        detail_w[ly0:ly1, lx0:lx1] = 1.00
    detail_w = cv2.GaussianBlur(detail_w, (0, 0), max(2.5, w * 0.008), borderType=cv2.BORDER_CONSTANT)
    detail_w *= fg_interior

    blur_fine = cv2.GaussianBlur(lum_base, (0, 0), max(0.80, w * 0.0020), borderType=cv2.BORDER_CONSTANT)
    blur_mid = cv2.GaussianBlur(lum_base, (0, 0), max(1.85, w * 0.0050), borderType=cv2.BORDER_CONSTANT)
    dog = blur_fine - blur_mid
    lum_detail = np.clip(lum_base + dog * (0.68 * detail_w), 0.0, 255.0)

    if np.any(face_sample):
        face_vals = lum_detail[face_sample]
        face_p10 = float(np.percentile(face_vals, 10.0))
        face_p50 = float(np.percentile(face_vals, 50.0))
    else:
        face_p10, face_p50 = 20.0, 120.0

    if 8.0 < face_p50 < 118.0:
        # Adaptive filmic shadow-lift for rich/dark complexions & low-key lighting:
        # lifts dark skin into ~ = + * ! ? # % @ while anchoring true dark creases & pupils near 0
        # and keeping bright shirts/clothing out of solid 8/&/$ blowout.
        dark_s = _clamp((118.0 - face_p50) / 86.0, 0.0, 1.0)
        fg_p98 = float(np.percentile(lum_detail[fg_sample], 98.5)) if np.any(fg_sample) else 255.0
        dark_floor = min(face_p10 * 0.42, 16.0)
        if fg_p98 > 165.0:
            hi_ceil = _clamp(max(fg_p98 * 1.16, 232.0), 232.0, 255.0)
        else:
            hi_ceil = _clamp(max(fg_p98 * 1.04, 140.0), 140.0, 240.0)
        span = max(40.0, hi_ceil - dark_floor)
        u = np.clip((lum_detail - dark_floor) / span, 0.0, 1.0)
        k_lift = 0.22 + (1.0 - dark_s) * 0.36
        gamma_dark = _clamp(0.92 - dark_s * 0.18, 0.74, 0.92)
        u_reinhard = (u * (1.0 + k_lift)) / (u + k_lift)
        u_gamma = np.power(u, gamma_dark)
        t_lift = 0.56 * u_reinhard + 0.44 * u_gamma
        # Fade back toward linear tone above face midtones so white/light clothing keeps texture
        hi_blend = np.clip((u - 0.55) / 0.30, 0.0, 1.0)
        t_g = t_lift * (1.0 - 0.65 * hi_blend) + u * (0.65 * hi_blend)
        # Apply stronger highlight shoulder whenever bright non-skin pixels are present
        if fg_p98 > 165.0:
            u_knee = np.clip((t_g - 0.72) / 0.28, 0.0, 1.0)
            t_out = np.where(t_g > 0.72, 0.72 + 0.28 * np.power(u_knee, 1.85), t_g)
        else:
            u_knee = np.clip((t_g - 0.84) / 0.16, 0.0, 1.0)
            t_out = np.where(t_g > 0.84, 0.84 + 0.16 * np.power(u_knee, 1.48), t_g)
    else:
        if np.any(fg_sample):
            active_vals = lum_detail[fg_sample]
            p4 = float(np.percentile(active_vals, 4.0))
            p97 = float(np.percentile(active_vals, 97.0))
            p99 = float(np.percentile(active_vals, 99.0))
            fg_med = float(np.median(active_vals))
            shadow_anchor = min(p4 * 0.45, 26.0) if p97 > 160.0 else p4 * 0.80
            hi_anchor = max(p99, 238.0) if p97 > 175.0 else max(p97, 150.0)
            span = max(48.0, hi_anchor - shadow_anchor)
        else:
            fg_med, shadow_anchor, span = 120.0, 0.0, 255.0

        t = np.clip((lum_detail - shadow_anchor) / span, 0.0, 1.0)
        photo_gamma = _clamp(1.02 + ((max(face_p50, fg_med) - 118.0) / 80.0) * 0.20, 0.98, 1.22)
        t_g = np.power(t, photo_gamma)
        u_knee = np.clip((t_g - 0.80) / 0.20, 0.0, 1.0)
        t_out = np.where(t_g > 0.80, 0.80 + 0.20 * np.power(u_knee, 1.66), t_g)

    lum_final = np.clip(t_out * 255.0, 0.0, 255.0)

    # Mild bright-background edge de-spill on semi-transparent boundary hair/shoulders
    pad_e = max(2, min(h, w) // 24)
    edge_bg_med = float(np.median(np.concatenate([gray_f[:pad_e, :].ravel(), gray_f[:, :pad_e].ravel()])))
    if edge_bg_med > 160.0:
        despill = np.where(fg_mask < 0.72, 0.78 + 0.22 * np.clip(fg_mask / 0.72, 0.0, 1.0), 1.0)
        lum_final *= despill

    out = np.clip(lum_final * fg_mask, 0.0, 255.0).astype(np.float32)
    out[0, :] = 0.0
    out[-1, :] = 0.0
    out[:, 0] = 0.0
    out[:, -1] = 0.0
    return out


def _frame_onto_1024x576(
    tone: np.ndarray,
    fg_mask: np.ndarray,
    hair_mask: Optional[np.ndarray],
    clothes_mask: Optional[np.ndarray],
    face_info: Dict[str, Any],
) -> Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], Optional[np.ndarray], Dict[str, Any]]:
    """
    Place the isolated foreground subject cleanly into the 1024x576 logical canvas
    preserving true aspect ratio (isotropic scaling) with comfortable headroom and
    centered face + hair + shoulders.
    """
    h, w = tone.shape
    fbox = face_info["face_box"]
    fx, fy, fw, fh = fbox["x"], fbox["y"], fbox["w"], fbox["h"]
    fcx = face_info["face_cx"]

    active = fg_mask > 0.22
    if np.any(active):
        ys, xs = np.where(active)
        fg_x0, fg_x1 = float(xs.min()), float(xs.max())
        fg_y0, fg_y1 = float(ys.min()), float(ys.max())
    else:
        fg_x0, fg_x1, fg_y0, fg_y1 = 0.0, float(w - 1), 0.0, float(h - 1)

    # Ensure crop spans face, crown hair, and shoulders cleanly
    crop_x0 = max(0, int(math.floor(min(fg_x0, fx - fw * 0.45))))
    crop_x1 = min(w, int(math.ceil(max(fg_x1 + 1, fx + fw * 1.45))))
    crop_y0 = max(0, int(math.floor(min(fg_y0, fy - fh * 0.45))))
    # If full-body photo is very tall, frame bust/shoulders so face retains crisp 220x92 ASCII detail
    max_body_y = fy + fh * 2.45
    crop_y1 = min(h, int(math.ceil(min(max(fg_y1 + 1, fy + fh * 1.35), max_body_y))))

    if crop_x1 - crop_x0 < 32 or crop_y1 - crop_y0 < 32:
        crop_x0, crop_y0, crop_x1, crop_y1 = 0, 0, w, h

    cw = crop_x1 - crop_x0
    ch = crop_y1 - crop_y0

    top_headroom = 26.0
    max_draw_w = CANVAS_W * 0.86
    max_draw_h = CANVAS_H - top_headroom
    scale = min(max_draw_w / max(cw, 1), max_draw_h / max(ch, 1))

    dst_w = max(1, int(round(cw * scale)))
    dst_h = max(1, int(round(ch * scale)))

    # Center the face horizontally around CANVAS_W * 0.50, clamped inside canvas
    face_in_crop_x = fcx - crop_x0
    off_x = int(round(CANVAS_W * 0.50 - face_in_crop_x * scale))
    off_x = int(_clamp(off_x, 12, max(12, CANVAS_W - dst_w - 12)))

    # Anchor near bottom if subject extends to bottom of photo; otherwise center comfortably
    touches_bottom = (crop_y1 >= h - 4) or (fg_y1 >= crop_y1 - 6)
    if touches_bottom:
        off_y = max(int(round(top_headroom * 0.5)), CANVAS_H - dst_h)
    else:
        off_y = max(int(round(top_headroom)), int(round((CANVAS_H - dst_h) * 0.5)))

    # Feather left/right/top crop borders slightly if subject touched raw image edge
    crop_tone = tone[crop_y0:crop_y1, crop_x0:crop_x1].copy()
    crop_fg = fg_mask[crop_y0:crop_y1, crop_x0:crop_x1].copy()
    edge_fade = np.ones((ch, cw), dtype=np.float32)
    fpx = max(4, min(14, cw // 16))
    if crop_x0 == 0 and float(crop_fg[:, :2].mean()) > 0.35:
        edge_fade[:, :fpx] *= np.linspace(0.0, 1.0, fpx, dtype=np.float32)[None, :]
    if crop_x1 == w and float(crop_fg[:, -2:].mean()) > 0.35:
        edge_fade[:, -fpx:] *= np.linspace(1.0, 0.0, fpx, dtype=np.float32)[None, :]
    if crop_y0 == 0 and float(crop_fg[:2, :].mean()) > 0.35:
        edge_fade[:fpx, :] *= np.linspace(0.0, 1.0, fpx, dtype=np.float32)[:, None]

    crop_tone *= edge_fade
    crop_fg *= edge_fade

    interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
    canvas_tone = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)
    canvas_fg = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)

    resized_tone = cv2.resize(crop_tone, (dst_w, dst_h), interpolation=interp)
    resized_fg = cv2.resize(crop_fg, (dst_w, dst_h), interpolation=cv2.INTER_LINEAR)

    # Safe paste inside [0..CANVAS_W, 0..CANVAS_H]
    x_end = min(CANVAS_W, off_x + dst_w)
    y_end = min(CANVAS_H, off_y + dst_h)
    src_w = max(0, x_end - off_x)
    src_h = max(0, y_end - off_y)
    canvas_tone[off_y:y_end, off_x:x_end] = np.clip(resized_tone[:src_h, :src_w], 0.0, 255.0)
    canvas_fg[off_y:y_end, off_x:x_end] = np.clip(resized_fg[:src_h, :src_w], 0.0, 1.0)

    canvas_hair: Optional[np.ndarray] = None
    if hair_mask is not None:
        crop_hair = hair_mask[crop_y0:crop_y1, crop_x0:crop_x1] * edge_fade
        resized_hair = cv2.resize(crop_hair, (dst_w, dst_h), interpolation=cv2.INTER_LINEAR)
        canvas_hair = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)
        canvas_hair[off_y:y_end, off_x:x_end] = np.clip(resized_hair[:src_h, :src_w], 0.0, 1.0)

    canvas_clothes: Optional[np.ndarray] = None
    if clothes_mask is not None:
        crop_clothes = clothes_mask[crop_y0:crop_y1, crop_x0:crop_x1] * edge_fade
        resized_clothes = cv2.resize(crop_clothes, (dst_w, dst_h), interpolation=cv2.INTER_LINEAR)
        canvas_clothes = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)
        canvas_clothes[off_y:y_end, off_x:x_end] = np.clip(resized_clothes[:src_h, :src_w], 0.0, 1.0)

    def tx_pt(x_val: float, y_val: float) -> Tuple[float, float]:
        return (x_val - crop_x0) * scale + off_x, (y_val - crop_y0) * scale + off_y

    def tx_eye(eye: Dict[str, float]) -> Dict[str, float]:
        ecx, ecy = tx_pt(eye["cx"], eye["cy"])
        icx, icy = tx_pt(eye["iris_cx"], eye["iris_cy"])
        return {
            "cx": ecx,
            "cy": ecy,
            "rx": eye["rx"] * scale,
            "ry": eye["ry"] * scale,
            "tilt": eye.get("tilt", 0.0),
            "iris_cx": icx,
            "iris_cy": icy,
            "iris_r": eye.get("iris_r", eye["rx"] * 0.38) * scale,
            "upper_y": ecy - eye["ry"] * scale,
            "lower_y": ecy + eye["ry"] * scale,
        }

    new_fx, new_fy = tx_pt(fx, fy)
    new_fcx, new_fcy = tx_pt(face_info["face_cx"], face_info["face_cy"])
    new_face_box = {
        "x": new_fx,
        "y": new_fy,
        "w": fw * scale,
        "h": fh * scale,
    }

    # Ensure each almond eye covers >= 2 rows & >= 4 columns on the 220x92 grid
    new_eye_l = tx_eye(face_info["eye_l"])
    new_eye_r = tx_eye(face_info["eye_r"])
    for e_dict in (new_eye_l, new_eye_r):
        e_dict["rx"] = max(CELL_W * 2.1, e_dict["rx"])
        e_dict["ry"] = max(CELL_H * 1.08, e_dict["ry"])
        e_dict["upper_y"] = e_dict["cy"] - e_dict["ry"]
        e_dict["lower_y"] = e_dict["cy"] + e_dict["ry"]

    new_face_info = {
        "face_box": new_face_box,
        "face_cx": new_fcx,
        "face_cy": new_fcy,
        "face_rx": new_face_box["w"] * 0.50,
        "face_ry": new_face_box["h"] * 0.52,
        "eye_l": new_eye_l,
        "eye_r": new_eye_r,
        "has_eyes": bool(face_info.get("has_eyes", True)),
    }

    return canvas_tone, canvas_fg, canvas_hair, canvas_clothes, new_face_info


def convert_image_to_ascii(image_bytes: bytes) -> Dict[str, Any]:
    """
    Convert any uploaded image into the 240x100 / 1024x576 10-field PORTRAIT_DATA
    schema with dynamic 7-region vision mapping, pure-black background isolation,
    and fast-path bypassing of MediaPipe/GrabCut on pre-cutout images.
    """
    _get_np()
    _get_cv2()
    rgb, _w, _h, alpha_mask, is_alpha_cutout = _decode_rgb(image_bytes)
    gray_rec709 = (
        0.2126 * rgb[:, :, 0].astype(np.float32)
        + 0.7152 * rgb[:, :, 1].astype(np.float32)
        + 0.0722 * rgb[:, :, 2].astype(np.float32)
    )

    # Pre-cutout fast-paths bypass MediaPipe & GrabCut completely (<100ms, low RAM on Render Free)
    is_black_cutout = (not is_alpha_cutout) and _is_black_bg_cutout(gray_rec709)
    used_fast_cutout = is_alpha_cutout or is_black_cutout

    mp_res: Dict[str, Any] = {
        "person_mask": None,
        "hair_mask": None,
        "clothes_mask": None,
        "face": None,
    }
    mp_face = None
    if used_fast_cutout:
        cv_face = _detect_face_opencv(gray_rec709)
        active_face = cv_face
        excl_m = active_face["excl_mask"] if active_face is not None else None
        if is_alpha_cutout and alpha_mask is not None:
            fg_raw = np.clip(alpha_mask, 0.0, 1.0).astype(np.float32)
            if excl_m is not None and np.any(excl_m > 0):
                fg_raw = np.maximum(fg_raw, excl_m.astype(np.float32) / 255.0)
            fg_mask = _cleanup_fg_components(fg_raw, excl_m)
            fg_mask = np.clip(
                cv2.GaussianBlur(fg_mask, (0, 0), max(1.0, rgb.shape[1] * 0.0025), borderType=cv2.BORDER_CONSTANT),
                0.0,
                1.0,
            )
            has_person = False
        else:
            fg_raw = _smoothstep_arr(10.0, 32.0, gray_rec709)
            if excl_m is not None and np.any(excl_m > 0):
                fg_raw = np.maximum(fg_raw, excl_m.astype(np.float32) / 255.0)
            fg_raw = _fill_interior_holes(fg_raw)
            fg_mask = _cleanup_fg_components(fg_raw, excl_m)
            has_person = False
    elif get_vision_mode() == "lite":
        cv_face = _detect_face_opencv(gray_rec709)
        has_face = cv_face is not None
        active_face = cv_face
        fg_mask, has_person = _compute_foreground_mask(
            rgb,
            gray_rec709,
            None,
            has_face,
            active_face["face_box"] if active_face is not None else None,
            active_face["excl_mask"] if active_face is not None else None,
            alpha_mask=alpha_mask,
        )
    else:
        mp_res = _run_mediapipe(rgb, gray_rec709)
        mp_face = mp_res["face"]
        cv_face = None if mp_face is not None else _detect_face_opencv(gray_rec709)
        has_face = (mp_face is not None) or (cv_face is not None)
        active_face = mp_face or cv_face

        fg_mask, has_person = _compute_foreground_mask(
            rgb,
            gray_rec709,
            mp_res["person_mask"],
            has_face,
            active_face["face_box"] if active_face is not None else None,
            active_face["excl_mask"] if active_face is not None else None,
            alpha_mask=alpha_mask,
        )

    face_info_raw = active_face or _heuristic_face_and_eyes(gray_rec709, fg_mask)

    tone_raw = _preprocess_foreground_clahe(rgb, fg_mask, face_info_raw)

    raw_arr, fg_arr, hair_arr, clothes_arr, face_info = _frame_onto_1024x576(
        tone_raw,
        fg_mask,
        mp_res["hair_mask"],
        mp_res["clothes_mask"],
        face_info_raw,
    )

    # Release large source/intermediate arrays promptly for Render Free 512MB safety
    used_mp_seg = mp_res["person_mask"] is not None
    del rgb, gray_rec709, tone_raw, fg_mask, alpha_mask, mp_res

    # Zero outer 1px border & use BORDER_CONSTANT so edges never replicate/bleed into row=ROWS-1 or col=COLS-1
    raw_arr[0, :] = 0.0
    raw_arr[-1, :] = 0.0
    raw_arr[:, 0] = 0.0
    raw_arr[:, -1] = 0.0
    sm_arr = cv2.GaussianBlur(raw_arr, (0, 0), 1.65, borderType=cv2.BORDER_CONSTANT)
    sm_arr[0, :] = 0.0
    sm_arr[-1, :] = 0.0
    sm_arr[:, 0] = 0.0
    sm_arr[:, -1] = 0.0
    grad_x = cv2.Sobel(raw_arr, cv2.CV_32F, 1, 0, ksize=3)
    grad_y = cv2.Sobel(raw_arr, cv2.CV_32F, 0, 1, ksize=3)
    grad_arr = cv2.magnitude(grad_x, grad_y)

    face_box = face_info["face_box"]
    fx, fy, fw, fh = face_box["x"], face_box["y"], face_box["w"], face_box["h"]
    face_cx = face_info["face_cx"]
    face_cy = face_info["face_cy"]
    face_poly = _build_face_poly(face_box)
    eye_l = face_info["eye_l"]
    eye_r = face_info["eye_r"]
    has_eyes = bool(face_info.get("has_eyes", True))
    chin_y = fy + 0.96 * fh

    # Vectorized cell sampling onto (ROWS, COLS) = (100, 240) for <15ms grid synthesis
    raw_sub = cv2.resize(raw_arr, (COLS * 4, ROWS * 5), interpolation=cv2.INTER_AREA)
    blk = raw_sub.reshape(ROWS, 5, COLS, 4).transpose(0, 2, 1, 3).reshape(ROWS, COLS, 20)
    val_raw_g = blk.mean(axis=2)
    val_p90_g = np.partition(blk, 17, axis=2)[:, :, 17]
    val_p20_g = np.partition(blk, 4, axis=2)[:, :, 4]
    val_sm_g = cv2.resize(sm_arr, (COLS, ROWS), interpolation=cv2.INTER_AREA)
    raw_v_g = 0.48 * val_sm_g + 0.37 * val_raw_g + 0.15 * val_p90_g

    fg_grid = cv2.resize(fg_arr, (COLS, ROWS), interpolation=cv2.INTER_AREA)
    hair_grid = (
        cv2.resize(hair_arr, (COLS, ROWS), interpolation=cv2.INTER_AREA)
        if hair_arr is not None
        else None
    )
    clothes_grid = (
        cv2.resize(clothes_arr, (COLS, ROWS), interpolation=cv2.INTER_AREA)
        if clothes_arr is not None
        else None
    )
    grad_grid = cv2.resize(grad_arr, (COLS, ROWS), interpolation=cv2.INTER_AREA)

    cx_2d = ((np.arange(COLS, dtype=np.float32) + 0.5) * CELL_W)[None, :]
    cy_2d = ((np.arange(ROWS, dtype=np.float32) + 0.5) * CELL_H)[:, None]
    cx_full = np.broadcast_to(cx_2d, (ROWS, COLS))
    cy_full = np.broadcast_to(cy_2d, (ROWS, COLS))

    # Vectorized 18-edge FACE_POLY point-in-polygon + distance transform
    poly_arr = np.asarray(face_poly, dtype=np.float32)
    px1 = poly_arr[:, 0][None, None, :]
    py1 = poly_arr[:, 1][None, None, :]
    px2 = np.roll(poly_arr[:, 0], -1)[None, None, :]
    py2 = np.roll(poly_arr[:, 1], -1)[None, None, :]
    ray_cond = (py1 > cy_full[:, :, None]) != (py2 > cy_full[:, :, None])
    x_intersect = (px2 - px1) * (cy_full[:, :, None] - py1) / (py2 - py1 + 1e-9) + px1
    in_face = (np.sum(ray_cond & (cx_full[:, :, None] < x_intersect), axis=2) & 1) == 1

    edx = px2 - px1
    edy = py2 - py1
    el2 = np.maximum(1e-9, edx * edx + edy * edy)
    t_edge = np.clip(
        ((cx_full[:, :, None] - px1) * edx + (cy_full[:, :, None] - py1) * edy) / el2,
        0.0,
        1.0,
    )
    d_face_2d = np.hypot(
        cx_full[:, :, None] - (px1 + t_edge * edx),
        cy_full[:, :, None] - (py1 + t_edge * edy),
    ).min(axis=2)

    def _eye_grid_coords(eye: Dict[str, float]) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        dx_e = cx_full - eye["cx"]
        dy_e = cy_full - eye["cy"]
        ct, st = math.cos(eye["tilt"]), math.sin(eye["tilt"])
        u_e = (dx_e * ct + dy_e * st) / max(eye["rx"], 1e-6)
        v_e = (-dx_e * st + dy_e * ct) / max(eye["ry"], 1e-6)
        max_v = np.power(np.clip(1.0 - u_e * u_e, 0.0, 1.0), 0.70)
        inside = (np.abs(u_e) < 1.0) & (np.abs(v_e) <= max_v)
        u_i = np.clip(np.rint(u_e * 100.0), -100, 100).astype(np.int32)
        v_i = np.clip(np.rint((v_e / (max_v + 1e-6)) * 100.0), -100, 100).astype(np.int32)
        return inside, u_i, v_i

    el_mask, el_u, el_v = _eye_grid_coords(eye_l)
    er_mask, er_u, er_v = _eye_grid_coords(eye_r)

    reg_2d = np.zeros((ROWS, COLS), dtype=np.int32)
    u_int_2d = np.zeros((ROWS, COLS), dtype=np.int32)
    v_int_2d = np.zeros((ROWS, COLS), dtype=np.int32)

    if has_eyes:
        reg_2d = np.where(el_mask, R_EYE_L, reg_2d)
        u_int_2d = np.where(el_mask, el_u, u_int_2d)
        v_int_2d = np.where(el_mask, el_v, v_int_2d)
        er_only = er_mask & (reg_2d == 0)
        reg_2d = np.where(er_only, R_EYE_R, reg_2d)
        u_int_2d = np.where(er_only, er_u, u_int_2d)
        v_int_2d = np.where(er_only, er_v, v_int_2d)

    face_only = in_face & (reg_2d == 0)
    reg_2d = np.where(face_only, R_FACE, reg_2d)

    below_chin = (cy_full > chin_y) & (reg_2d == 0)
    if hair_grid is not None and clothes_grid is not None:
        is_hair_cascade = (hair_grid > 0.36) & (clothes_grid < 0.40)
    else:
        is_hair_cascade = (np.abs(cx_full - face_cx) > fw * 0.92) & (cy_full < fy + 1.55 * fh)
    reg_2d = np.where(below_chin & is_hair_cascade & (fg_grid > 0.18), R_HAIR, reg_2d)
    reg_2d = np.where(below_chin & (reg_2d == 0), R_BODY, reg_2d)

    rem_mask = reg_2d == 0
    if hair_grid is not None:
        upper_hair = rem_mask & ((fg_grid > 0.14) | (hair_grid > 0.22))
    else:
        upper_hair = rem_mask & (fg_grid > 0.14)
    reg_2d = np.where(upper_hair, R_HAIR, reg_2d)

    # Dark-feature crease preservation (brows, lashes, nostrils, lip parting, glasses)
    face_or_eye = (reg_2d == R_FACE) | (reg_2d == R_EYE_L) | (reg_2d == R_EYE_R)
    crease_cond = face_or_eye & (fg_grid > 0.72) & (grad_grid > 18.0) & (val_p20_g < val_sm_g - 8.0)
    crease_w = np.where(
        crease_cond,
        np.clip((grad_grid - 18.0) / 62.0, 0.0, 1.0) * 0.42,
        0.0,
    )
    raw_v_g = raw_v_g * (1.0 - crease_w) + val_p20_g * crease_w

    is_hair_reg = reg_2d == R_HAIR
    is_eye_reg = (reg_2d == R_EYE_L) | (reg_2d == R_EYE_R)

    v_2d = np.where(
        is_hair_reg,
        np.where(raw_v_g >= 8.0, np.minimum(255.0, raw_v_g * 1.04), 0.0),
        np.clip(raw_v_g, 0.0, 255.0),
    )
    thresh_2d = np.where(is_hair_reg, 9.5, np.where(is_eye_reg, -1.0, 10.5))
    occ = (reg_2d > 0) & (v_2d >= thresh_2d)

    # Hair flow weights, 5-zone classification, curved S-wave strand IDs & outer edge flags
    crown_top_y = max(10.0, fy - 0.35 * fh)
    hair_active = occ & is_hair_reg
    w_dist = np.minimum(1.0, d_face_2d / 85.0)
    w_vert = np.clip((cy_full - crown_top_y) / 240.0, 0.0, 1.0)
    hw_f = np.clip(0.25 * w_dist + 0.75 * np.power(w_dist, 0.65) * (0.38 + 0.62 * w_vert), 0.08, 1.0)
    hw_f = np.where(cy_full > fy + 0.92 * fh, np.minimum(1.0, hw_f * 1.18), hw_f)
    hw_int_2d = np.where(hair_active, np.rint(hw_f * 100.0).astype(np.int32), 0)

    is_top_crown = (cy_full < fy + 0.08 * fh) & (np.abs(cx_full - face_cx) < fw * 1.15)
    is_left_side = cx_full <= face_cx
    hz_2d = np.where(
        is_top_crown,
        0,
        np.where(
            is_left_side,
            np.where((cy_full > chin_y) & (cx_full >= face_cx - fw * 0.78), 3, 1),
            np.where(cy_full > fy + 0.84 * fh, 4, 2),
        ),
    )

    hs_top = (np.abs(cx_full - (face_cx - fw * 1.15)) / 32.0).astype(np.int32) % 8
    hs_left = (np.abs(cx_full + np.sin(cy_full * 0.014) * 28.0) / 34.0).astype(np.int32) % 10
    hs_right = 10 + (np.abs(cx_full - face_cx + np.sin(cy_full * 0.016 + 1.2) * 20.0) / 28.0).astype(np.int32) % 6
    hs_2d = np.where(hair_active, np.where(is_top_crown, hs_top, np.where(is_left_side, hs_left, hs_right)), 0)

    col_idx_1d = np.arange(COLS, dtype=np.int32)
    outer_cols = np.where(cx_full < face_cx, np.maximum(0, col_idx_1d[None, :] - 2), np.minimum(COLS - 1, col_idx_1d[None, :] + 2))
    outer_sm = val_sm_g[np.arange(ROWS, dtype=np.int32)[:, None], outer_cols]
    is_hair_edge = hair_active & (outer_sm < 8.0) & (cy_full > crown_top_y + 12.0)
    u_int_2d = np.where(hair_active, is_hair_edge.astype(np.int32), u_int_2d)
    hz_2d = np.where(hair_active, hz_2d, 0)

    ramp_len = len(RAMP)
    idx_2d = np.where(
        v_2d < 10.0,
        0,
        np.clip(np.rint((v_2d / 255.0) * (ramp_len - 1)).astype(np.int32), 1, ramp_len - 1),
    )
    lum_2d = np.where(
        v_2d < 10.0,
        0,
        np.clip(np.rint(46.0 + v_2d * 0.82).astype(np.int32), 46, 255),
    )

    # Strip bottom-row isolated horizontal streaks & anomalous border extensions on ROWS-3..ROWS-1
    if np.any(occ):
        ref_r0 = max(0, ROWS - 14)
        ref_r1 = max(ref_r0 + 1, ROWS - 3)
        ref_cols = np.where(occ[ref_r0:ref_r1, :])[1]
        has_env = ref_cols.size >= 10
        env_min_c = int(ref_cols.min()) - 3 if has_env else 0
        env_max_c = int(ref_cols.max()) + 3 if has_env else COLS - 1

        for check_r in range(max(2, ROWS - 3), ROWS):
            row_occ = occ[check_r, :]
            if not np.any(row_occ):
                continue
            if has_env:
                row_occ[: max(0, env_min_c)] = False
                row_occ[min(COLS, env_max_c + 1) :] = False
            prev_sup = occ[check_r - 1, :] | occ[check_r - 2, :]
            sup_dil = prev_sup.copy()
            sup_dil[:-1] |= prev_sup[1:]
            sup_dil[1:] |= prev_sup[:-1]
            occ[check_r, :] = row_occ & sup_dil

    act_rows, act_cols = np.where(occ)
    if act_rows.size > 0:
        sub_min_c, sub_max_c = int(act_cols.min()), int(act_cols.max())
        sub_min_r, sub_max_r = int(act_rows.min()), int(act_rows.max())
    else:
        sub_min_c, sub_max_c, sub_min_r, sub_max_r = 0, COLS - 1, 0, ROWS - 1

    cells: List[List[int]] = [
        [c, r, i_v, l_v, rg, hw, hs, hz, u_v, v_v]
        for c, r, i_v, l_v, rg, hw, hs, hz, u_v, v_v in zip(
            act_cols.tolist(),
            act_rows.tolist(),
            idx_2d[act_rows, act_cols].tolist(),
            lum_2d[act_rows, act_cols].tolist(),
            reg_2d[act_rows, act_cols].tolist(),
            hw_int_2d[act_rows, act_cols].tolist(),
            hs_2d[act_rows, act_cols].tolist(),
            hz_2d[act_rows, act_cols].tolist(),
            u_int_2d[act_rows, act_cols].tolist(),
            v_int_2d[act_rows, act_cols].tolist(),
        )
    ]

    def serialize_eye(eye: Dict[str, float]) -> Dict[str, Any]:
        tilt = float(eye.get("tilt", 0.0))
        dx_i = eye["iris_cx"] - eye["cx"]
        dy_i = eye["iris_cy"] - eye["cy"]
        ct, st = math.cos(tilt), math.sin(tilt)
        u_i = (dx_i * ct + dy_i * st) / max(eye["rx"], 1e-6)
        v_i = (-dx_i * st + dy_i * ct) / max(eye["ry"], 1e-6)
        return {
            "cx": round(eye["cx"] / CANVAS_W, 6),
            "cy": round(eye["cy"] / CANVAS_H, 6),
            "rx": round(eye["rx"] / CANVAS_W, 6),
            "ry": round(eye["ry"] / CANVAS_H, 6),
            "tilt": round(tilt, 5),
            "restU": round(_clamp(u_i, -0.45, 0.45), 5),
            "restV": round(_clamp(v_i, -0.45, 0.45), 5),
            "irisCx": round(eye["iris_cx"] / CANVAS_W, 6),
            "irisCy": round(eye["iris_cy"] / CANVAS_H, 6),
            "irisRadius": round(eye["iris_r"] / CANVAS_W, 6),
            "upperLid": round(eye["upper_y"] / CANVAS_H, 6),
            "lowerLid": round(eye["lower_y"] / CANVAS_H, 6),
        }

    payload = {
        "cols": COLS,
        "rows": ROWS,
        "srcW": CANVAS_W,
        "srcH": CANVAS_H,
        "ramp": RAMP,
        "engineVersion": 4,
        "hasEyes": has_eyes,
        "fgCoverage": round(len(cells) / float(COLS * ROWS), 4),
        "visionEngine": (
            "fast-cutout"
            if used_fast_cutout
            else (
                "mediapipe"
                if (mp_face is not None or (has_person and get_vision_mode() != "lite" and used_mp_seg))
                else get_active_vision_backend()
            )
        ),
        "faceCenter": [round(face_cx / CANVAS_W, 6), round(face_cy / CANVAS_H, 6)],
        "faceBox": {
            "x": round(fx / CANVAS_W, 6),
            "y": round(fy / CANVAS_H, 6),
            "w": round(fw / CANVAS_W, 6),
            "h": round(fh / CANVAS_H, 6),
        },
        "subjectBounds": [
            round(sub_min_c / COLS, 4),
            round(sub_min_r / ROWS, 4),
            round((sub_max_c + 1) / COLS, 4),
            round((sub_max_r + 1) / ROWS, 4),
        ],
        "eyes": {
            "left": serialize_eye(eye_l),
            "right": serialize_eye(eye_r),
        },
        "cells": cells,
    }
    del raw_arr, sm_arr, grad_arr, fg_arr, hair_arr, clothes_arr, blk, raw_sub
    if len(image_bytes) > 250_000 or (not used_fast_cutout and get_vision_mode() != "lite"):
        gc.collect()
    return payload
