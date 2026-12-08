from __future__ import annotations

import io
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _make_portrait_bytes(
    fmt: str = "PNG",
    size: tuple[int, int] = (360, 420),
    bg_color: tuple[int, int, int] = (10, 10, 14),
) -> bytes:
    img = Image.new("RGB", size, bg_color)
    draw = ImageDraw.Draw(img)
    w, h = size
    # Hair halo + shaded head/face + dark pupils + sclera + shoulders
    draw.ellipse([w * 0.22, h * 0.10, w * 0.78, h * 0.68], fill=(64, 66, 72))
    draw.ellipse([w * 0.30, h * 0.16, w * 0.70, h * 0.60], fill=(195, 190, 185))
    # Eyes (sclera + dark iris)
    draw.ellipse([w * 0.35, h * 0.31, w * 0.45, h * 0.36], fill=(235, 235, 238))
    draw.ellipse([w * 0.38, h * 0.315, w * 0.42, h * 0.355], fill=(20, 20, 24))
    draw.ellipse([w * 0.55, h * 0.31, w * 0.65, h * 0.36], fill=(235, 235, 238))
    draw.ellipse([w * 0.58, h * 0.315, w * 0.62, h * 0.355], fill=(20, 20, 24))
    # Nose bridge & mouth shadow
    draw.line([w * 0.50, h * 0.36, w * 0.50, h * 0.46], fill=(135, 130, 128), width=3)
    draw.arc([w * 0.42, h * 0.48, w * 0.58, h * 0.54], 15, 165, fill=(90, 85, 85), width=4)
    # Shoulders
    draw.polygon(
        [(w * 0.16, h), (w * 0.28, h * 0.64), (w * 0.72, h * 0.64), (w * 0.84, h)],
        fill=(145, 148, 156),
    )
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_portraits.db"
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("PORTRAIT_DB_PATH", str(db_file))

    from app import main as main_mod
    from app.storage import PortraitStorage

    main_mod.storage = PortraitStorage(database_url=None, sqlite_path=db_file)
    with TestClient(main_mod.app) as test_client:
        yield test_client


def test_health_endpoint(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["storage"] == "sqlite"
    assert body["vision"] in ("mediapipe", "opencv")
    assert body["pillow"] is True
    assert body["numpy"] is True


@pytest.mark.parametrize(
    "fmt,filename,mime",
    [
        ("PNG", "portrait.png", "image/png"),
        ("JPEG", "portrait.jpg", "image/jpeg"),
        ("WEBP", "portrait.webp", "image/webp"),
    ],
)
def test_create_portrait_formats_and_landmarks(
    client: TestClient, fmt: str, filename: str, mime: str
) -> None:
    img_bytes = _make_portrait_bytes(fmt=fmt)
    res = client.post(
        "/api/portraits",
        files={"file": (filename, img_bytes, mime)},
        data={"recipientName": "Ananya", "occasion": "Birthday"},
    )
    assert res.status_code == 201, res.text
    payload = res.json()
    assert payload["slug"].startswith("ananya-")
    assert len(payload["slug"]) == len("ananya-") + 6

    pdata = payload["portraitData"]
    for key in ("cols", "rows", "srcW", "srcH", "ramp", "faceCenter", "faceBox", "eyes", "cells"):
        assert key in pdata
    assert pdata["cols"] >= 160
    assert len(pdata["cells"]) > 500

    # Verify normalized bounded face & eye/iris coordinates
    fc_x, fc_y = pdata["faceCenter"]
    assert 0.0 < fc_x < 1.0 and 0.0 < fc_y < 1.0

    left = pdata["eyes"]["left"]
    right = pdata["eyes"]["right"]
    fbox = pdata["faceBox"]
    for eye in (left, right):
        for coord in ("cx", "cy", "rx", "ry", "irisCx", "irisCy", "irisRadius"):
            assert coord in eye
        assert 0.0 < eye["cx"] < 1.0
        assert 0.0 < eye["cy"] < 1.0
        assert 0.0 < eye["rx"] < 0.4
        assert 0.0 < eye["ry"] < 0.25
        assert 0.0 < eye["irisCx"] < 1.0
        assert 0.0 < eye["irisCy"] < 1.0
    assert left["cx"] < right["cx"]

    # Anthropometric symmetry & eye containment strictly inside [0.18, 0.82] of face width
    rel_lx = (left["cx"] - fbox["x"]) / max(fbox["w"], 1e-6)
    rel_rx = (right["cx"] - fbox["x"]) / max(fbox["w"], 1e-6)
    rel_ly = (left["cy"] - fbox["y"]) / max(fbox["h"], 1e-6)
    rel_ry = (right["cy"] - fbox["y"]) / max(fbox["h"], 1e-6)
    rel_sep = (right["cx"] - left["cx"]) / max(fbox["w"], 1e-6)
    assert 0.18 - 1e-3 <= rel_lx <= 0.44 + 1e-3, f"Left eye out of bounds: {rel_lx}"
    assert 0.56 - 1e-3 <= rel_rx <= 0.82 + 1e-3, f"Right eye out of bounds: {rel_rx}"
    assert 0.28 - 1e-3 <= rel_ly <= 0.48 + 1e-3, f"Left eye Y out of band: {rel_ly}"
    assert 0.28 - 1e-3 <= rel_ry <= 0.48 + 1e-3, f"Right eye Y out of band: {rel_ry}"
    assert abs(rel_ly - rel_ry) <= 0.04 + 1e-3, f"Asymmetric eye heights: {rel_ly} vs {rel_ry}"
    assert 0.28 - 1e-3 <= rel_sep <= 0.46 + 1e-3, f"Eye separation out of range: {rel_sep}"
    assert left["rx"] / max(fbox["w"], 1e-6) <= 0.08 + 1e-3
    assert right["rx"] / max(fbox["w"], 1e-6) <= 0.08 + 1e-3


def test_bright_background_suppression_preserves_subject_midtones(client: TestClient) -> None:
    # Bright grey/white studio backdrop around a darker centered portrait subject
    img_bytes = _make_portrait_bytes(
        fmt="PNG",
        size=(400, 460),
        bg_color=(235, 235, 238),
    )
    res = client.post(
        "/api/portraits",
        files={"file": ("bright_bg.png", img_bytes, "image/png")},
        data={"recipientName": "StudioTest", "occasion": "Gift"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    cols, rows = pdata["cols"], pdata["rows"]
    cells = pdata["cells"]

    # Map luminance grid
    lum_grid = np.zeros((rows, cols), dtype=np.float32)
    for cell in cells:
        c, r, _idx, lum = cell[0], cell[1], cell[2], cell[3]
        lum_grid[r, c] = lum

    # Outer corners must be suppressed to near-zero brightness
    corner_max = max(
        float(lum_grid[: rows // 10, : cols // 10].mean()),
        float(lum_grid[: rows // 10, -cols // 10 :].mean()),
        float(lum_grid[-rows // 10 :, : cols // 10].mean()),
        float(lum_grid[-rows // 10 :, -cols // 10 :].mean()),
    )
    assert corner_max < 15.0, f"Outer background corners were not suppressed: {corner_max}"

    # Center subject must retain rich midtone variance
    center_patch = lum_grid[rows // 4 : (rows * 3) // 4, cols // 3 : (cols * 2) // 3]
    assert float(center_patch.std()) > 20.0
    assert float(center_patch.mean()) > 40.0


def test_unique_slugs_for_duplicate_names(client: TestClient) -> None:
    img_bytes = _make_portrait_bytes("PNG")
    res1 = client.post(
        "/api/portraits",
        files={"file": ("p1.png", img_bytes, "image/png")},
        data={"recipientName": "Ananya", "occasion": "Gift"},
    )
    res2 = client.post(
        "/api/portraits",
        files={"file": ("p2.png", img_bytes, "image/png")},
        data={"recipientName": "Ananya", "occasion": "Love Note"},
    )
    assert res1.status_code == 201
    assert res2.status_code == 201

    slug1 = res1.json()["slug"]
    slug2 = res2.json()["slug"]
    assert slug1 != slug2
    assert slug1.startswith("ananya-")
    assert slug2.startswith("ananya-")

    get1 = client.get(f"/api/portraits/{slug1}")
    get2 = client.get(f"/api/portraits/{slug2}")
    assert get1.status_code == 200
    assert get2.status_code == 200
    assert get1.json()["occasion"] == "Gift"
    assert get1.json()["viewCount"] == 1
    assert get2.json()["occasion"] == "Love Note"
    assert get2.json()["viewCount"] == 1


def test_validation_rejects_bad_inputs(client: TestClient) -> None:
    img_bytes = _make_portrait_bytes("PNG")

    r_bad_mime = client.post(
        "/api/portraits",
        files={"file": ("doc.txt", b"not an image", "text/plain")},
        data={"recipientName": "Ananya", "occasion": "Birthday"},
    )
    assert r_bad_mime.status_code == 400

    r_corrupt = client.post(
        "/api/portraits",
        files={"file": ("fake.png", b"corrupted bytes", "image/png")},
        data={"recipientName": "Ananya", "occasion": "Birthday"},
    )
    assert r_corrupt.status_code == 400

    r_no_name = client.post(
        "/api/portraits",
        files={"file": ("p.png", img_bytes, "image/png")},
        data={"recipientName": "   ", "occasion": "Birthday"},
    )
    assert r_no_name.status_code == 422

    too_many_words = " ".join(f"word{i}" for i in range(1, 22))
    r_too_long = client.post(
        "/api/portraits",
        files={"file": ("p.png", img_bytes, "image/png")},
        data={
            "recipientName": "Ananya",
            "occasion": "Custom",
            "customReason": too_many_words,
        },
    )
    assert r_too_long.status_code == 422

    exact_20_words = " ".join(f"word{i}" for i in range(1, 21))
    r_ok = client.post(
        "/api/portraits",
        files={"file": ("p.png", img_bytes, "image/png")},
        data={
            "recipientName": "Ananya",
            "occasion": "Custom",
            "customReason": exact_20_words,
        },
    )
    assert r_ok.status_code == 201
    assert r_ok.json()["customReason"] == exact_20_words

    r_404 = client.get("/api/portraits/does-not-exist-123456")
    assert r_404.status_code == 404
