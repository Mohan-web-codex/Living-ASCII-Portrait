from __future__ import annotations

import io
import math
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps

try:
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision as mp_vision
except ImportError:  # pragma: no cover
    mp = None
    BaseOptions = None
    mp_vision = None

# Exact 19-character density ramp matching legacy/build_portrait_data.py & LivingAsciiCanvas
RAMP = " .,:;-~=+*!?#%@08&$"

# Region identifiers matching legacy/wallpaper.js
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
    with _RUNNER_LOCK:
        if _VISION_INITIALIZED:
            return
        if mp is not None and mp_vision is not None and BaseOptions is not None:
            if FACE_MODEL_PATH.exists():
                try:
                    _FACE_LANDMARKER = mp_vision.FaceLandmarker.create_from_options(
                        mp_vision.FaceLandmarkerOptions(
                            base_options=BaseOptions(model_asset_path=str(FACE_MODEL_PATH)),
                            running_mode=mp_vision.RunningMode.IMAGE,
                            num_faces=1,
                            min_face_detection_confidence=0.35,
                            min_face_presence_confidence=0.35,
                        )
                    )
                except Exception:
                    _FACE_LANDMARKER = None

            if BINARY_SEG_PATH.exists():
                try:
                    _BINARY_SEGMENTER = mp_vision.ImageSegmenter.create_from_options(
                        mp_vision.ImageSegmenterOptions(
                            base_options=BaseOptions(model_asset_path=str(BINARY_SEG_PATH)),
                            running_mode=mp_vision.RunningMode.IMAGE,
                            output_confidence_masks=True,
                            output_category_mask=False,
                        )
                    )
                except Exception:
                    _BINARY_SEGMENTER = None

            if MULTICLASS_SEG_PATH.exists():
                try:
                    _MULTICLASS_SEGMENTER = mp_vision.ImageSegmenter.create_from_options(
                        mp_vision.ImageSegmenterOptions(
                            base_options=BaseOptions(model_asset_path=str(MULTICLASS_SEG_PATH)),
                            running_mode=mp_vision.RunningMode.IMAGE,
                            output_confidence_masks=True,
                            output_category_mask=False,
                        )
                    )
                except Exception:
                    _MULTICLASS_SEGMENTER = None
        _VISION_INITIALIZED = True


def get_active_vision_backend() -> str:
    _init_vision_runners()
    if _FACE_LANDMARKER is not None or _BINARY_SEGMENTER is not None or _MULTICLASS_SEGMENTER is not None:
        return "mediapipe"
    return "opencv"


def _eye_local_coords(
    x: float, y: float, cx: float, cy: float, rx: float, ry: float, tilt: float = 0.0
) -> Tuple[float, float, float] | None:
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


def _decode_rgb(image_bytes: bytes) -> Tuple[np.ndarray, int, int]:
    """Decode any supported image format into an upright RGB array at working resolution."""
    try:
        with Image.open(io.BytesIO(image_bytes)) as opened:
            opened.load()
            img = ImageOps.exif_transpose(opened)
            if getattr(img, "is_animated", False):
                img.seek(0)
            if img.mode in ("RGBA", "LA", "PA"):
                rgba = img.convert("RGBA")
                bg = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
                bg.alpha_composite(rgba)
                rgb = bg.convert("RGB")
            else:
                rgb = img.convert("RGB")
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

    return np.asarray(rgb, dtype=np.uint8), work_w, work_h


def _choose_grid_dimensions(w: int, h: int) -> Tuple[int, int]:
    """
    Use cellAspect ~ 0.50-0.54 matching physical monospace glyph width/height ratio,
    while keeping columns in ~185-220 for razor-sharp facial and hair detail.
    """
    char_aspect = 0.52
    if w >= h:
        cols = 220 if (w / max(h, 1)) >= 1.35 else 208
        rows = int(round(cols * (h / w) * char_aspect))
        rows = max(68, min(140, rows))
    else:
        cols = 192
        rows = int(round(cols * (h / w) * char_aspect))
        rows = max(96, min(160, rows))
    return cols, rows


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
    Constrain left/right eyes inside upper-middle anthropometric bands of face_box,
    refine each center toward its darkest local pupil centroid, enforce bilateral symmetry,
    and keep radii compact so eye boxes never bleed onto temples, eyebrows, or cheeks.
    """
    fx, fy, fw, fh = face_box["x"], face_box["y"], face_box["w"], face_box["h"]
    y_min = fy + 0.28 * fh
    y_max = fy + 0.48 * fh
    lx_min, lx_max = fx + 0.18 * fw, fx + 0.44 * fw
    rx_min, rx_max = fx + 0.56 * fw, fx + 0.82 * fw

    target_rx = max(3.5, fw * 0.065)
    target_ry = max(2.0, fh * 0.038)

    rx_l = _clamp(0.45 * eye_l["rx"] + 0.55 * target_rx, max(3.0, fw * 0.052), max(3.5, fw * 0.075))
    ry_l = _clamp(0.45 * eye_l["ry"] + 0.55 * target_ry, max(1.8, fh * 0.028), max(2.2, fh * 0.045))
    rx_r = _clamp(0.45 * eye_r["rx"] + 0.55 * target_rx, max(3.0, fw * 0.052), max(3.5, fw * 0.075))
    ry_r = _clamp(0.45 * eye_r["ry"] + 0.55 * target_ry, max(1.8, fh * 0.028), max(2.2, fh * 0.045))

    lcx, lcy = _refine_dark_pupil_bounded(
        gray, eye_l["iris_cx"], eye_l["iris_cy"], rx_l * 1.1, ry_l * 1.35, lx_min, lx_max, y_min, y_max
    )
    rcx, rcy = _refine_dark_pupil_bounded(
        gray, eye_r["iris_cx"], eye_r["iris_cy"], rx_r * 1.1, ry_r * 1.35, rx_min, rx_max, y_min, y_max
    )

    # Blend gently with landmark center (still clamped strictly to anthropometric band)
    cx_l = _clamp(0.55 * _clamp(eye_l["cx"], lx_min, lx_max) + 0.45 * lcx, lx_min, lx_max)
    cy_l = _clamp(0.55 * _clamp(eye_l["cy"], y_min, y_max) + 0.45 * lcy, y_min, y_max)
    cx_r = _clamp(0.55 * _clamp(eye_r["cx"], rx_min, rx_max) + 0.45 * rcx, rx_min, rx_max)
    cy_r = _clamp(0.55 * _clamp(eye_r["cy"], y_min, y_max) + 0.45 * rcy, y_min, y_max)

    # Enforce bilateral vertical symmetry within +/- 4% of face height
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

    # Enforce anthropometric inter-ocular separation (0.28 * fw .. 0.46 * fw)
    sep = cx_r - cx_l
    min_sep = 0.28 * fw
    max_sep = 0.46 * fw
    if sep < min_sep or sep > max_sep:
        clamped_sep = _clamp(sep, min_sep, max_sep)
        mid_x = _clamp((cx_l + cx_r) * 0.5, fx + 0.45 * fw, fx + 0.55 * fw)
        cx_l = _clamp(mid_x - clamped_sep * 0.5, lx_min, lx_max)
        cx_r = _clamp(mid_x + clamped_sep * 0.5, rx_min, rx_max)

    # Final local pupil refinement inside compact eye radius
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
        "tilt": _clamp(eye_l.get("tilt", 0.0), -0.15, 0.15),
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
        "tilt": _clamp(eye_r.get("tilt", 0.0), -0.15, 0.15),
        "iris_cx": iris_rx,
        "iris_cy": iris_ry,
        "iris_r": _clamp(eye_r.get("iris_r", rx_r * 0.38), 1.5, rx_r * 0.46),
        "upper_y": cy_r - ry_r,
        "lower_y": cy_r + ry_r,
    }
    return out_l, out_r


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
        if aspect < 0.18 or aspect > 0.90:
            return False
        if eye["cy"] < y_lo or eye["cy"] > y_hi:
            return False
    return True


def _run_mediapipe(rgb: np.ndarray, gray: np.ndarray) -> Dict[str, Any]:
    _init_vision_runners()
    h, w, _ = rgb.shape
    result: Dict[str, Any] = {
        "person_mask": None,
        "hair_mask": None,
        "clothes_mask": None,
        "face": None,
    }

    if _FACE_LANDMARKER is None and _BINARY_SEGMENTER is None and _MULTICLASS_SEGMENTER is None:
        return result

    mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

    if _BINARY_SEGMENTER is not None:
        with _RUNNER_LOCK:
            bin_res = _BINARY_SEGMENTER.segment(mp_img)
        masks = bin_res.confidence_masks or []
        if masks:
            raw_m = masks[-1].numpy_view().squeeze()
            person = cv2.resize(raw_m, (w, h), interpolation=cv2.INTER_LINEAR)
            result["person_mask"] = np.clip(person, 0.0, 1.0)

    if _MULTICLASS_SEGMENTER is not None:
        with _RUNNER_LOCK:
            mc_res = _MULTICLASS_SEGMENTER.segment(mp_img)
        masks = mc_res.confidence_masks or []
        if len(masks) >= 5:
            hair = cv2.resize(masks[1].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
            body_skin = cv2.resize(masks[2].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
            face_skin = cv2.resize(masks[3].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
            clothes = cv2.resize(masks[4].numpy_view().squeeze(), (w, h), interpolation=cv2.INTER_LINEAR)
            # Only trust multiclass hair/clothes when multiclass actually recognizes the face/person
            if float(face_skin.max()) >= 0.35 or float(hair.max()) >= 0.45:
                result["hair_mask"] = np.clip(hair, 0.0, 1.0)
                result["clothes_mask"] = np.clip(clothes + body_skin * 0.7, 0.0, 1.0)

    if _FACE_LANDMARKER is not None:
        with _RUNNER_LOCK:
            face_res = _FACE_LANDMARKER.detect(mp_img)
        if face_res.face_landmarks:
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
                    rx = max(4.0, float(np.hypot(p_right[0] - p_left[0], p_right[1] - p_left[1]) * 0.54))
                    eye_h = float(c_pts[:, 1].max() - c_pts[:, 1].min())
                    ry = max(2.2, max(eye_h * 0.62, rx * 0.36))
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
                    # Build exact face + eyebrow exclusion mask so features are NEVER marked hair
                    excl_mask = np.zeros((h, w), dtype=np.uint8)
                    hull = cv2.convexHull(all_face_pts.astype(np.int32))
                    cv2.fillPoly(excl_mask, [hull], 255)
                    pad = max(3, int(round(fw * 0.035)))
                    excl_mask = cv2.dilate(
                        excl_mask,
                        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (pad * 2 + 1, pad * 2 + 1)),
                    )

                    feat_mask = np.zeros((h, w), dtype=np.float32)
                    for poly_idx in (
                        SUBJECT_RIGHT_EYE_CONTOUR,
                        SUBJECT_LEFT_EYE_CONTOUR,
                        LEFT_EYEBROW_IDX,
                        RIGHT_EYEBROW_IDX,
                        LIPS_IDX,
                    ):
                        cv2.fillPoly(feat_mask, [pts[poly_idx].astype(np.int32)], 1.0)
                    nose_pts = pts[NOSE_IDX].astype(np.int32)
                    cv2.polylines(feat_mask, [nose_pts], False, 1.0, max(3, int(fw * 0.045)))
                    feat_mask = cv2.GaussianBlur(feat_mask, (0, 0), max(2.0, fw * 0.025))

                    eye_l_mask = np.zeros((h, w), dtype=np.uint8)
                    eye_r_mask = np.zeros((h, w), dtype=np.uint8)
                    cv2.ellipse(
                        eye_l_mask,
                        (int(round(eye_l["cx"])), int(round(eye_l["cy"]))),
                        (max(2, int(round(eye_l["rx"]))), max(2, int(round(eye_l["ry"])))),
                        math.degrees(eye_l["tilt"]),
                        0, 360, 255, -1,
                    )
                    cv2.ellipse(
                        eye_r_mask,
                        (int(round(eye_r["cx"])), int(round(eye_r["cy"]))),
                        (max(2, int(round(eye_r["rx"]))), max(2, int(round(eye_r["ry"])))),
                        math.degrees(eye_r["tilt"]),
                        0, 360, 255, -1,
                    )

                    result["face"] = {
                        "face_box": face_box,
                        "face_cx": (fx0 + fx1) * 0.5,
                        "face_cy": (fy0 + fy1) * 0.5,
                        "face_rx": fw * 0.52,
                        "face_ry": fh * 0.54,
                        "eye_l": eye_l,
                        "eye_r": eye_r,
                        "excl_mask": excl_mask,
                        "feat_mask": np.clip(feat_mask, 0.0, 1.0),
                        "eye_l_mask": eye_l_mask,
                        "eye_r_mask": eye_r_mask,
                    }

    return result


def _detect_face_opencv(gray: np.ndarray) -> Optional[Dict[str, Any]]:
    """OpenCV Haar face/eye fallback when MediaPipe FaceLandmarker finds no landmarks."""
    h, w = gray.shape
    cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
    if not cascade_path.exists():
        return None
    face_cascade = cv2.CascadeClassifier(str(cascade_path))
    faces = face_cascade.detectMultiScale(
        gray.astype(np.uint8), scaleFactor=1.1, minNeighbors=4, minSize=(48, 48)
    )
    if len(faces) == 0:
        return None

    fx, fy, fw, fh = max(faces, key=lambda box: box[2] * box[3])
    face_box = {"x": float(fx), "y": float(fy), "w": float(fw), "h": float(fh)}

    # Proportional compact eye anchors inside upper-middle face, refined via Haar + dark pupil
    eye_l = {
        "cx": fx + fw * 0.31,
        "cy": fy + fh * 0.37,
        "rx": max(3.5, fw * 0.065),
        "ry": max(2.0, fh * 0.038),
        "tilt": 0.0,
        "iris_cx": fx + fw * 0.31,
        "iris_cy": fy + fh * 0.37,
        "iris_r": max(1.8, fw * 0.026),
        "upper_y": fy + fh * 0.332,
        "lower_y": fy + fh * 0.408,
    }
    eye_r = {
        "cx": fx + fw * 0.69,
        "cy": fy + fh * 0.37,
        "rx": max(3.5, fw * 0.065),
        "ry": max(2.0, fh * 0.038),
        "tilt": 0.0,
        "iris_cx": fx + fw * 0.69,
        "iris_cy": fy + fh * 0.37,
        "iris_r": max(1.8, fw * 0.026),
        "upper_y": fy + fh * 0.332,
        "lower_y": fy + fh * 0.408,
    }

    eye_cascade_path = Path(cv2.data.haarcascades) / "haarcascade_eye.xml"
    if eye_cascade_path.exists():
        eye_cascade = cv2.CascadeClassifier(str(eye_cascade_path))
        roi_y0 = fy + int(fh * 0.22)
        roi_y1 = fy + int(fh * 0.54)
        roi = gray[roi_y0:roi_y1, fx : fx + fw].astype(np.uint8)
        eyes = eye_cascade.detectMultiScale(roi, scaleFactor=1.08, minNeighbors=4, minSize=(14, 10))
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
                    rx=max(3.5, min(lw * 0.36, fw * 0.075)),
                    ry=max(2.0, min(lh * 0.24, fh * 0.045)),
                    iris_cx=fx + lx + lw * 0.5,
                    iris_cy=roi_y0 + ly + lh * 0.5,
                )
                eye_r.update(
                    cx=fx + rx_b + rw * 0.5,
                    cy=roi_y0 + ry_b + rh * 0.5,
                    rx=max(3.5, min(rw * 0.36, fw * 0.075)),
                    ry=max(2.0, min(rh * 0.24, fh * 0.045)),
                    iris_cx=fx + rx_b + rw * 0.5,
                    iris_cy=roi_y0 + ry_b + rh * 0.5,
                )

    eye_l, eye_r = _enforce_anthropometric_eyes(gray, eye_l, eye_r, face_box)

    if not _validate_eye_pair(eye_l, eye_r, face_box):
        return None

    excl_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(
        excl_mask,
        (int(round(fx + fw * 0.5)), int(round(fy + fh * 0.5))),
        (int(round(fw * 0.48)), int(round(fh * 0.56))),
        0, 0, 360, 255, -1,
    )
    feat_mask = np.zeros((h, w), dtype=np.float32)
    cv2.ellipse(
        feat_mask,
        (int(round(fx + fw * 0.5)), int(round(fy + fh * 0.54))),
        (int(round(fw * 0.36)), int(round(fh * 0.36))),
        0, 0, 360, 1.0, -1,
    )
    feat_mask = cv2.GaussianBlur(feat_mask, (0, 0), max(2.0, fw * 0.03))

    return {
        "face_box": face_box,
        "face_cx": fx + fw * 0.5,
        "face_cy": fy + fh * 0.5,
        "face_rx": fw * 0.5,
        "face_ry": fh * 0.56,
        "eye_l": eye_l,
        "eye_r": eye_r,
        "excl_mask": excl_mask,
        "feat_mask": feat_mask,
        "eye_l_mask": None,
        "eye_r_mask": None,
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
    eye_rx = max(3.5, face_box["w"] * 0.065)
    eye_ry = max(2.0, face_box["h"] * 0.038)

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
    feat_mask = np.zeros((h, w), dtype=np.float32)
    cv2.ellipse(
        feat_mask,
        (int(round(face_cx)), int(round(face_cy))),
        (int(round(face_rx * 0.85)), int(round(face_ry * 0.85))),
        0, 0, 360, 1.0, -1,
    )
    feat_mask = cv2.GaussianBlur(feat_mask, (0, 0), max(2.0, face_rx * 0.08))

    return {
        "face_box": face_box,
        "face_cx": face_cx,
        "face_cy": face_cy,
        "face_rx": face_rx,
        "face_ry": face_ry,
        "eye_l": eye_l,
        "eye_r": eye_r,
        "excl_mask": excl_mask,
        "feat_mask": feat_mask,
        "eye_l_mask": None,
        "eye_r_mask": None,
    }


def _compute_foreground_mask(
    rgb: np.ndarray,
    gray: np.ndarray,
    mp_person: Optional[np.ndarray],
    has_face: bool,
    excl_mask: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, bool]:
    """
    Isolate person/subject cleanly onto black background.
    Returns (soft_fg_mask in [0,1], has_segmented_person).
    """
    h, w = gray.shape

    face_covered = True
    if mp_person is not None and excl_mask is not None and np.any(excl_mask > 0):
        face_covered = float(mp_person[excl_mask > 0].mean()) >= 0.40

    # 1. Primary: MediaPipe person segmentation when a person is confidently detected
    if mp_person is not None and face_covered and float(mp_person.max()) >= 0.45 and (
        has_face or float((mp_person > 0.5).mean()) >= 0.04
    ):
        # Smoothly suppress low-confidence background noise while preserving soft hair halo
        fg = np.clip((mp_person - 0.18) / 0.52, 0.0, 1.0)
        if excl_mask is not None and np.any(excl_mask > 0):
            fg = np.maximum(fg, excl_mask.astype(np.float32) / 255.0)
        k_blur = max(3.0, w * 0.010)
        fg = cv2.GaussianBlur(fg, (0, 0), k_blur)
        return np.clip(fg, 0.0, 1.0), True

    # 2. Secondary: Bright/uniform outer border detection (studio walls or synthetic test images)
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
        # Flood/color-distance isolation from uniform bright/grey outer border
        diff = np.abs(gray - border_med)
        fg = np.clip((diff - 10.0) / 28.0, 0.0, 1.0)

        # If OpenCV face was found, guarantee face interior stays 1.0
        if has_face:
            # Also try GrabCut seeded with center box if image has rich variance
            try:
                gc_mask = np.full((h, w), cv2.GC_PR_BGD, dtype=np.uint8)
                rect = (pad_x, pad_y, max(10, w - 2 * pad_x), max(10, h - 2 * pad_y))
                bgd_model = np.zeros((1, 65), np.float64)
                fgd_model = np.zeros((1, 65), np.float64)
                cv2.grabCut(rgb, gc_mask, rect, bgd_model, fgd_model, 3, cv2.GC_INIT_WITH_RECT)
                gc_fg = np.where(
                    (gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 1.0, 0.0
                ).astype(np.float32)
                if float(gc_fg.mean()) > 0.04:
                    fg = np.maximum(fg, gc_fg * 0.9)
            except Exception:
                pass

        fg = cv2.GaussianBlur(fg, (0, 0), max(2.0, w * 0.008))
        # Ensure outer border corners stay strictly near-zero
        corner_fade = np.ones((h, w), dtype=np.float32)
        corner_fade[:2, :] *= 0.0
        corner_fade[-2:, :] *= 0.0
        corner_fade[:, :2] *= 0.0
        corner_fade[:, -2:] *= 0.0
        return np.clip(fg * corner_fade, 0.0, 1.0), True

    # 3. Fallback: Soft radial vignette ONLY when no person / studio backdrop is isolated
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xs - w * 0.5) / max(w * 0.5, 1.0)
    ny = (ys - h * 0.5) / max(h * 0.5, 1.0)
    r = np.hypot(nx, ny)
    vignette = np.clip(1.0 - np.maximum(0.0, (r - 0.45) / 0.85) ** 1.8, 0.08, 1.0)
    return vignette.astype(np.float32), False


def _preprocess_tonal_map(
    rgb: np.ndarray,
    fg_mask: np.ndarray,
    face_info: Dict[str, Any],
) -> np.ndarray:
    """
    Drive ASCII density primarily (~88%) from Rec.709 perceptual grayscale luminance
    with gentle CLAHE (clipLimit=1.8, tileGridSize=(8,8)), keep interior Sobel/unsharp
    detail subtle (~12%) with zero silhouette boundary halo, and pass eye pixels
    continuously through the same grayscale ramp with mild local ROI contrast.
    """
    h, w = rgb.shape[:2]

    # 1. Rec. 709 perceptual grayscale luminance
    r_ch = rgb[:, :, 0].astype(np.float32)
    g_ch = rgb[:, :, 1].astype(np.float32)
    b_ch = rgb[:, :, 2].astype(np.float32)
    gray_f = 0.2126 * r_ch + 0.7152 * g_ch + 0.0722 * b_ch
    gray_u8 = np.clip(gray_f, 0, 255).astype(np.uint8)

    # 2. Gentle CLAHE local contrast inside subject & face (clipLimit=1.8, tileGridSize=(8,8))
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    clahe_f = clahe.apply(gray_u8).astype(np.float32)
    fg_var = float(np.std(gray_f[fg_mask > 0.4])) if np.any(fg_mask > 0.4) else float(np.std(gray_f))
    clahe_strength = 0.42 if fg_var > 10.0 else 0.16
    lum_base = gray_f * (1.0 - clahe_strength * fg_mask) + clahe_f * (clahe_strength * fg_mask)

    # Smooth balanced dynamic range calibration (prevents bright hair/shirt rims from crushing face skin)
    fg_pixels = lum_base[fg_mask > 0.45]
    if fg_pixels.size > 64:
        p2, p98 = np.percentile(fg_pixels, [1.5, 98.5])
        if p98 - p2 > 26.0:
            norm_stretch = np.clip((lum_base - p2) * (255.0 / (p98 - p2)), 0.0, 255.0)
            toned = 0.55 * lum_base + 0.45 * norm_stretch
        else:
            toned = lum_base
    else:
        toned = lum_base

    # Calibrated midtone lift so realistic skin maps into readable mid-density glyphs (:, ;, +, *, ?, #, %, 8)
    excl_bool = face_info["excl_mask"] > 0
    face_med = float(np.median(toned[excl_bool])) if np.any(excl_bool) else 120.0
    if face_med < 130.0:
        face_gamma = _clamp(0.72 + (face_med / 130.0) * 0.16, 0.72, 0.88)
    else:
        face_gamma = 0.90
    lum_primary = np.clip((np.clip(toned, 0.0, 255.0) / 255.0) ** face_gamma * 255.0, 0.0, 255.0)

    # 3. Subtle (~12%) interior-only unsharp/Sobel enhancement — NEVER add outer silhouette halo
    erode_r = max(3, int(round(w * 0.012)))
    erode_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_r * 2 + 1, erode_r * 2 + 1))
    fg_interior = cv2.erode((fg_mask > 0.40).astype(np.float32), erode_k)

    blur_soft = cv2.GaussianBlur(lum_primary, (0, 0), max(1.2, w * 0.0038))
    edge_detail = np.clip(lum_primary + (lum_primary - blur_soft) * 0.85, 0.0, 255.0)
    blended_tone = np.where(
        fg_interior > 0.1,
        0.88 * lum_primary + 0.12 * edge_detail,
        lum_primary,
    )

    # 4. Gentle mild local contrast inside actual eye ROIs (NO forced white sclera blocks)
    for eye_key in ("eye_l", "eye_r"):
        eye = face_info[eye_key]
        x0 = max(0, int(round(eye["cx"] - eye["rx"])))
        x1 = min(w, int(round(eye["cx"] + eye["rx"])) + 1)
        y0 = max(0, int(round(eye["cy"] - eye["ry"])))
        y1 = min(h, int(round(eye["cy"] + eye["ry"])) + 1)
        if x1 - x0 >= 3 and y1 - y0 >= 3:
            roi = blended_tone[y0:y1, x0:x1]
            roi_mean = float(roi.mean())
            # Subtle 12% local contrast amplification around actual eye tones
            blended_tone[y0:y1, x0:x1] = np.clip(roi_mean + (roi - roi_mean) * 1.12, 0.0, 255.0)

    # Suppress background smoothly to pure black (0.0) without adding a bright edge outline
    final_lum = blended_tone * fg_mask
    return np.clip(final_lum, 0.0, 255.0).astype(np.float32)


def convert_image_to_ascii(image_bytes: bytes) -> Dict[str, Any]:
    """
    Convert any uploaded image into compact, high-accuracy Living ASCII portrait JSON
    with real ML face/eye/iris landmarks, person segmentation, and calibrated tonal mapping.
    """
    rgb, w, h = _decode_rgb(image_bytes)
    gray_rec709 = (
        0.2126 * rgb[:, :, 0].astype(np.float32)
        + 0.7152 * rgb[:, :, 1].astype(np.float32)
        + 0.0722 * rgb[:, :, 2].astype(np.float32)
    )

    mp_res = _run_mediapipe(rgb, gray_rec709)
    mp_face = mp_res["face"]
    cv_face = None if mp_face is not None else _detect_face_opencv(gray_rec709)
    has_face = (mp_face is not None) or (cv_face is not None)
    detected_excl = (
        mp_face["excl_mask"]
        if mp_face is not None
        else cv_face["excl_mask"]
        if cv_face is not None
        else None
    )

    fg_mask, has_person = _compute_foreground_mask(
        rgb, gray_rec709, mp_res["person_mask"], has_face, detected_excl
    )
    face_info = mp_face or cv_face or _heuristic_face_and_eyes(gray_rec709, fg_mask)

    tone = _preprocess_tonal_map(rgb, fg_mask, face_info)

    cols, rows = _choose_grid_dimensions(w, h)
    cw = w / cols
    ch = h / rows

    raw_grid = cv2.resize(tone, (cols, rows), interpolation=cv2.INTER_AREA)
    sm_grid = cv2.resize(
        cv2.GaussianBlur(tone, (0, 0), max(1.0, w * 0.0025)),
        (cols, rows),
        interpolation=cv2.INTER_AREA,
    )
    fg_grid = cv2.resize(fg_mask, (cols, rows), interpolation=cv2.INTER_AREA)
    excl_grid = cv2.resize(
        face_info["excl_mask"].astype(np.float32) / 255.0,
        (cols, rows),
        interpolation=cv2.INTER_LINEAR,
    )

    hair_grid: Optional[np.ndarray] = None
    if mp_res["hair_mask"] is not None:
        hair_grid = cv2.resize(mp_res["hair_mask"], (cols, rows), interpolation=cv2.INTER_AREA)

    clothes_grid: Optional[np.ndarray] = None
    if mp_res["clothes_mask"] is not None:
        clothes_grid = cv2.resize(mp_res["clothes_mask"], (cols, rows), interpolation=cv2.INTER_AREA)

    face_box = face_info["face_box"]
    face_cx = face_info["face_cx"]
    face_cy = face_info["face_cy"]
    face_rx = face_info["face_rx"]
    face_ry = face_info["face_ry"]
    eye_l = face_info["eye_l"]
    eye_r = face_info["eye_r"]

    # Subject bounds derived from foreground mask (fallback full frame)
    active_fg = fg_grid > 0.25
    if np.any(active_fg):
        a_rows, a_cols = np.where(active_fg)
        sub_min_c, sub_max_c = int(a_cols.min()), int(a_cols.max())
        sub_min_r, sub_max_r = int(a_rows.min()), int(a_rows.max())
    else:
        sub_min_c, sub_max_c, sub_min_r, sub_max_r = 0, cols - 1, 0, rows - 1

    cells: List[List[int]] = []
    ramp_len = len(RAMP)
    chin_y = face_box["y"] + face_box["h"] * 1.02

    for r in range(rows):
        cy = (r + 0.5) * ch
        for c in range(cols):
            cx = (c + 0.5) * cw
            fg_val = float(fg_grid[r, c])
            raw_v = 0.55 * float(raw_grid[r, c]) + 0.45 * float(sm_grid[r, c])

            el = _eye_local_coords(
                cx, cy, eye_l["cx"], eye_l["cy"], eye_l["rx"], eye_l["ry"], eye_l["tilt"]
            )
            er = _eye_local_coords(
                cx, cy, eye_r["cx"], eye_r["cy"], eye_r["rx"], eye_r["ry"], eye_r["tilt"]
            )

            in_excl = float(excl_grid[r, c]) > 0.28
            in_clothes = (
                clothes_grid is not None
                and float(clothes_grid[r, c]) > 0.42
                and (hair_grid is None or float(hair_grid[r, c]) < 0.35)
            )
            in_body = cy > chin_y and (
                in_clothes or abs(cx - face_cx) < face_rx * 2.4
            )

            region = R_FACE
            u_int = 0
            v_int = 0
            hw = 0.0
            hs = 0
            hz = 0

            if el is not None:
                region = R_EYE_L
                raw_v = 0.72 * float(raw_grid[r, c]) + 0.28 * float(sm_grid[r, c])
                u_int = int(round(el[0] * 100))
                v_int = int(round(el[1] * 100))
            elif er is not None:
                region = R_EYE_R
                raw_v = 0.72 * float(raw_grid[r, c]) + 0.28 * float(sm_grid[r, c])
                u_int = int(round(er[0] * 100))
                v_int = int(round(er[1] * 100))
            elif in_excl:
                # Strictly lock face/brow/nose/mouth inside R_FACE (never R_HAIR)
                region = R_FACE
            elif hair_grid is not None and float(hair_grid[r, c]) > 0.30 and fg_val > 0.20:
                region = R_HAIR
            elif in_body:
                region = R_BODY
            elif not in_excl and fg_val > 0.25 and cy < chin_y + face_ry * 0.45:
                # Fallback hair zone strictly outside face exclusion mask
                region = R_HAIR
            else:
                region = R_BODY if cy > chin_y else R_FACE

            v = float(np.clip(raw_v, 0.0, 255.0))
            if v < 10.0:
                continue

            if region == R_HAIR:
                face_d = math.hypot(
                    (cx - face_cx) / max(face_rx, 1e-6),
                    (cy - face_cy) / max(face_ry, 1e-6),
                )
                d_out = max(0.0, face_d - 1.0)
                w_dist = min(1.0, d_out / 0.90)
                w_vert = min(1.0, max(0.0, (cy - face_box["y"]) / max(h * 0.42, 1.0)))
                hw = max(0.08, min(0.85, 0.20 * w_dist + 0.65 * (w_dist ** 0.7) * (0.4 + 0.6 * w_vert)))

                if cy < face_box["y"] + face_box["h"] * 0.15 and abs(cx - face_cx) < face_rx * 1.4:
                    hz = 0
                    hs = int((cx / max(cw, 1.0)) / 7.0) % 8
                elif cx <= face_cx:
                    hz = 3 if cy > chin_y * 0.95 else 1
                    wave_shift = math.sin(cy * 0.015) * 20.0
                    hs = int(abs(cx + wave_shift) / max(cw * 7.0, 1.0)) % 10
                else:
                    hz = 4 if cy > chin_y * 0.95 else 2
                    wave_shift = math.sin(cy * 0.016 + 1.2) * 18.0
                    hs = (10 + int(abs(cx - face_cx + wave_shift) / max(cw * 6.0, 1.0))) % 16

                outer_c = max(0, c - 2) if cx < face_cx else min(cols - 1, c + 2)
                is_edge = 1 if float(sm_grid[r, outer_c]) < 10.0 and cy > h * 0.08 else 0
                u_int = is_edge

            idx = (
                0
                if v < 10.0
                else min(
                    ramp_len - 1,
                    max(1, int(round((v / 255.0) * (ramp_len - 1)))),
                )
            )
            lum = int(min(255, 0 if v < 10.0 else (28 + v * 0.89)))
            cells.append([c, r, idx, lum, region, int(round(hw * 100)), hs, hz, u_int, v_int])

    def serialize_eye(eye: Dict[str, float]) -> Dict[str, Any]:
        return {
            "cx": round(eye["cx"] / w, 6),
            "cy": round(eye["cy"] / h, 6),
            "rx": round(eye["rx"] / w, 6),
            "ry": round(eye["ry"] / h, 6),
            "tilt": round(eye["tilt"], 5),
            "irisCx": round(eye["iris_cx"] / w, 6),
            "irisCy": round(eye["iris_cy"] / h, 6),
            "irisRadius": round(eye["iris_r"] / w, 6),
            "upperLid": round(eye["upper_y"] / h, 6),
            "lowerLid": round(eye["lower_y"] / h, 6),
        }

    return {
        "cols": cols,
        "rows": rows,
        "srcW": w,
        "srcH": h,
        "ramp": RAMP,
        "visionEngine": "mediapipe" if mp_face is not None or has_person else get_active_vision_backend(),
        "faceCenter": [round(face_cx / w, 6), round(face_cy / h, 6)],
        "faceBox": {
            "x": round(face_box["x"] / w, 6),
            "y": round(face_box["y"] / h, 6),
            "w": round(face_box["w"] / w, 6),
            "h": round(face_box["h"] / h, 6),
        },
        "subjectBounds": [
            round(sub_min_c / cols, 4),
            round(sub_min_r / rows, 4),
            round((sub_max_c + 1) / cols, 4),
            round((sub_max_r + 1) / rows, 4),
        ],
        "eyes": {
            "left": serialize_eye(eye_l),
            "right": serialize_eye(eye_r),
        },
        "cells": cells,
    }
