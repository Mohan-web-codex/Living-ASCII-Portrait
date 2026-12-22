from __future__ import annotations

import io
import re
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.ascii_engine import R_BODY, R_EYE_L, R_EYE_R, R_FACE, R_HAIR, RAMP
from app.schemas import RESERVED_SLUGS, generate_unique_slug, slugify_name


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
    main_mod.rate_limiter.reset()
    with TestClient(main_mod.app) as test_client:
        yield test_client


def test_health_endpoint(client: TestClient) -> None:
    root_res = client.get("/")
    assert root_res.status_code == 200
    assert root_res.json()["status"] == "ok"
    assert root_res.json()["engineVersion"] == 4

    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.headers.get("cache-control", "").startswith("no-store")
    body = res.json()
    assert body["status"] == "ok"
    assert body["storage"] == "sqlite"
    assert body["vision"] in ("mediapipe", "opencv")
    assert body["pillow"] is True
    assert body["numpy"] is True
    assert body["engineVersion"] == 4
    assert body["phase"] in ("starting_db", "loading_models", "ready")
    assert isinstance(body["dbReady"], bool)
    assert body["dbError"] is None or isinstance(body["dbError"], str)
    assert isinstance(body["modelsReady"], bool)
    assert isinstance(body["uptimeMs"], int) and body["uptimeMs"] >= 0


def test_health_endpoint_non_blocking_during_warmup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """GET /api/health must respond immediately without blocking and report live transitions across phases."""
    import threading
    import time

    from app import main as main_mod
    from app.storage import PortraitStorage

    release_db = threading.Event()
    release_models = threading.Event()
    models_done = threading.Event()
    models_ready_flag = False

    def _gated_warmup() -> None:
        nonlocal models_ready_flag
        release_models.wait(timeout=3.0)
        models_ready_flag = True
        models_done.set()

    db_file = tmp_path / "fast_health.db"
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("PORTRAIT_DB_PATH", str(db_file))
    monkeypatch.setenv("ENABLE_STARTUP_WARMUP", "1")
    test_storage = PortraitStorage(database_url=None, sqlite_path=db_file)
    real_init_db = test_storage.init_db

    def _gated_init_db() -> None:
        release_db.wait(timeout=3.0)
        real_init_db()

    monkeypatch.setattr(test_storage, "init_db", _gated_init_db)
    monkeypatch.setattr(main_mod, "storage", test_storage)
    monkeypatch.setattr(main_mod, "warmup_vision_models", _gated_warmup)
    monkeypatch.setattr(main_mod, "are_vision_models_ready", lambda: models_ready_flag)

    try:
        t0 = time.perf_counter()
        with TestClient(main_mod.app) as fast_client:
            # Phase 1: DB init still waiting -> starting_db
            res1 = fast_client.get("/api/health")
            elapsed = time.perf_counter() - t0
            assert res1.status_code == 200
            b1 = res1.json()
            assert b1["status"] == "ok"
            assert b1["phase"] == "starting_db"
            assert b1["dbReady"] is False
            assert b1["modelsReady"] is False
            assert b1["dbError"] is None
            assert isinstance(b1["uptimeMs"], int) and b1["uptimeMs"] >= 0
            assert elapsed < 0.35, f"Startup + /api/health blocked for {elapsed:.3f}s"

            # Phase 2: Release DB, keep vision models gated -> loading_models
            release_db.set()
            for _ in range(40):
                if test_storage.is_ready:
                    break
                time.sleep(0.02)
            res2 = fast_client.get("/api/health")
            b2 = res2.json()
            assert b2["dbReady"] is True
            assert b2["modelsReady"] is False
            assert b2["phase"] == "loading_models"

            # Phase 3: Release vision models -> ready
            release_models.set()
            models_done.wait(timeout=2.0)
            res3 = fast_client.get("/api/health")
            b3 = res3.json()
            assert b3["dbReady"] is True
            assert b3["modelsReady"] is True
            assert b3["phase"] == "ready"
            assert b3["uptimeMs"] >= b1["uptimeMs"]
    finally:
        release_db.set()
        release_models.set()


def test_health_endpoint_sanitizes_db_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Any database init failure must scrub URL credentials in dbError and keep phase='starting_db'."""
    from app import main as main_mod
    from app.storage import PortraitStorage

    broken = PortraitStorage(
        database_url="postgresql://admin:supersecret@db.internal:5432/prod",
        sqlite_path=tmp_path / "unused.db",
    )
    monkeypatch.setattr(broken, "_with_pg_conn", lambda _fn: (_ for _ in ()).throw(
        RuntimeError("connect failed: postgresql://admin:supersecret@db.internal:5432/prod")
    ))
    monkeypatch.setattr(main_mod, "storage", broken)
    monkeypatch.setattr(main_mod, "warmup_vision_models", lambda: None)

    try:
        broken.init_db()
    except RuntimeError:
        pass

    assert broken.is_ready is False
    assert broken.last_error is not None
    assert "supersecret" not in broken.last_error
    assert "***" in broken.last_error

    with TestClient(main_mod.app) as err_client:
        res = err_client.get("/api/health")
        assert res.status_code == 200
        body = res.json()
        assert body["dbReady"] is False
        assert body["phase"] == "starting_db"
        assert body["dbError"] is not None
        assert "supersecret" not in body["dbError"]


@pytest.mark.parametrize(
    "fmt,filename,mime",
    [
        ("PNG", "portrait.png", "image/png"),
        ("JPEG", "portrait.jpg", "image/jpeg"),
        ("WEBP", "portrait.webp", "image/webp"),
    ],
)
def test_create_portrait_formats_and_10_field_schema(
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
    assert re.fullmatch(r"ananya-[a-z0-9]{3,4}", payload["slug"]), payload["slug"]

    pdata = payload["portraitData"]
    assert pdata["cols"] == 240
    assert pdata["rows"] == 100
    assert pdata["srcW"] == 1024
    assert pdata["srcH"] == 576
    assert pdata["ramp"] == RAMP
    assert "faceCenter" in pdata
    assert "faceBox" in pdata
    assert "eyes" in pdata
    assert len(pdata["cells"]) > 650

    # Validate exact 10-field cell tuple & region metadata
    eye_l_cells = []
    eye_r_cells = []
    hair_cells = []
    face_cells = []
    body_cells = []

    for cell in pdata["cells"]:
        assert len(cell) == 10
        col, row, idx, lum, reg, hw_int, hs, hz, u_or_edge, v_int = cell
        assert 0 <= col < 240
        assert 0 <= row < 100
        assert 0 <= idx < len(RAMP)
        assert 0 <= lum <= 255
        assert reg in (R_HAIR, R_FACE, R_EYE_L, R_EYE_R, R_BODY)

        if reg == R_EYE_L:
            assert -100 <= u_or_edge <= 100
            assert -100 <= v_int <= 100
            eye_l_cells.append(cell)
        elif reg == R_EYE_R:
            assert -100 <= u_or_edge <= 100
            assert -100 <= v_int <= 100
            eye_r_cells.append(cell)
        elif reg == R_HAIR:
            assert 8 <= hw_int <= 100
            assert 0 <= hs <= 15
            assert 0 <= hz <= 4
            assert u_or_edge in (0, 1)
            assert v_int == 0
            hair_cells.append(cell)
        elif reg == R_FACE:
            face_cells.append(cell)
        elif reg == R_BODY:
            body_cells.append(cell)

    assert len(eye_l_cells) > 0, "Expected non-zero R_EYE_L cells"
    assert len(eye_r_cells) > 0, "Expected non-zero R_EYE_R cells"
    assert len(hair_cells) > 0, "Expected non-zero R_HAIR cells"
    assert any(c[8] == 1 for c in hair_cells), "Expected is_edge=1 stray-seed hair cells"
    assert len(face_cells) > 0
    assert len(body_cells) > 0

    # Verify normalized bounded face & eye/iris coordinates
    fc_x, fc_y = pdata["faceCenter"]
    assert 0.0 < fc_x < 1.0 and 0.0 < fc_y < 1.0

    left = pdata["eyes"]["left"]
    right = pdata["eyes"]["right"]
    fbox = pdata["faceBox"]
    for eye in (left, right):
        for coord in ("cx", "cy", "rx", "ry", "tilt", "restU", "restV", "irisCx", "irisCy", "irisRadius"):
            assert coord in eye
        assert 0.0 < eye["cx"] < 1.0
        assert 0.0 < eye["cy"] < 1.0
        assert 0.0 < eye["rx"] < 0.4
        assert 0.0 < eye["ry"] < 0.25
        assert -0.20 <= eye["tilt"] <= 0.20
        assert -0.45 <= eye["restU"] <= 0.45
        assert -0.45 <= eye["restV"] <= 0.45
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


def test_bright_background_suppression_preserves_subject_midtones(client: TestClient) -> None:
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

    lum_grid = np.zeros((rows, cols), dtype=np.float32)
    for cell in cells:
        c, r, _idx, lum = cell[0], cell[1], cell[2], cell[3]
        lum_grid[r, c] = lum

    corner_max = max(
        float(lum_grid[: rows // 10, : cols // 10].mean()),
        float(lum_grid[: rows // 10, -cols // 10 :].mean()),
        float(lum_grid[-rows // 10 :, : cols // 10].mean()),
        float(lum_grid[-rows // 10 :, -cols // 10 :].mean()),
    )
    assert corner_max < 15.0, f"Outer background corners were not suppressed: {corner_max}"

    center_patch = lum_grid[rows // 4 : (rows * 3) // 4, cols // 3 : (cols * 2) // 3]
    assert float(center_patch.std()) > 20.0
    assert float(center_patch.mean()) > 40.0


def test_short_unique_slugs_and_reserved_word_protection(client: TestClient) -> None:
    # Reserved path protection in slugify & generator & API lookup
    for reserved in ("api", "p", "icon", "favicon", "robots", "sitemap", "_next", "health"):
        assert slugify_name(reserved) not in RESERVED_SLUGS
        slug = generate_unique_slug(reserved)
        assert slug not in RESERVED_SLUGS
        assert re.fullmatch(r"portrait-[a-z0-9]{3,4}", slug)
        assert client.get(f"/api/portraits/{reserved}").status_code == 404

    # Long name truncation to <=16 chars + short 3-4 char suffix
    long_slug = generate_unique_slug("Prithika Chandrasekaran")
    assert re.fullmatch(r"prithika-chandra-[a-z0-9]{3,4}", long_slug), long_slug

    # Duplicate names get distinct short slugs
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
    assert re.fullmatch(r"ananya-[a-z0-9]{3,4}", slug1)
    assert re.fullmatch(r"ananya-[a-z0-9]{3,4}", slug2)

    # Preview metadata lookup does not inflate viewCount
    meta1 = client.get(f"/api/portraits/{slug1}?count_view=false")
    assert meta1.status_code == 200
    assert meta1.json()["viewCount"] == 0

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

    r_404 = client.get("/api/portraits/does-not-exist-123")
    assert r_404.status_code == 404


def test_normal_bright_portrait_histogram_avoids_blowout(client: TestClient) -> None:
    """Bright/normally exposed portraits must retain rich midtones instead of saturating into 8/&/$."""
    w, h = 380, 440
    img = Image.new("RGB", (w, h), (16, 16, 20))
    draw = ImageDraw.Draw(img)
    # Dark hair outer halo -> warm shaded skin face -> shaded bright hoodie -> specular highlights
    draw.ellipse([w * 0.22, h * 0.10, w * 0.78, h * 0.68], fill=(75, 72, 70))
    # Smooth gradient shading across the face & shoulders (fg mean ~155-185)
    for k in range(36, 0, -1):
        t = 1.0 - (k / 36.0)
        tone = int(125 + 95 * (t ** 1.1))
        inset = (1.0 - t) * 0.14
        draw.ellipse(
            [
                w * (0.30 + inset * 0.6),
                h * (0.16 + inset * 0.8),
                w * (0.70 - inset * 0.6),
                h * (0.60 - inset * 0.8),
            ],
            fill=(tone, tone - 4, tone - 8),
        )
    # Eyes + brows + mouth
    draw.ellipse([w * 0.35, h * 0.31, w * 0.45, h * 0.36], fill=(242, 242, 245))
    draw.ellipse([w * 0.38, h * 0.315, w * 0.42, h * 0.355], fill=(18, 18, 22))
    draw.ellipse([w * 0.55, h * 0.31, w * 0.65, h * 0.36], fill=(242, 242, 245))
    draw.ellipse([w * 0.58, h * 0.315, w * 0.62, h * 0.355], fill=(18, 18, 22))
    draw.arc([w * 0.42, h * 0.48, w * 0.58, h * 0.54], 15, 165, fill=(95, 88, 86), width=4)
    # Shaded light hoodie
    for y_idx in range(int(h * 0.63), h):
        frac = (y_idx - h * 0.63) / max(1.0, h * 0.37)
        c_val = int(195 - 55 * frac)
        draw.line(
            [(int(w * (0.28 - 0.12 * frac)), y_idx), (int(w * (0.72 + 0.12 * frac)), y_idx)],
            fill=(c_val, c_val, c_val + 4),
        )

    buf = io.BytesIO()
    img.save(buf, format="PNG")

    res = client.post(
        "/api/portraits",
        files={"file": ("bright_subject.png", buf.getvalue(), "image/png")},
        data={"recipientName": "TonalTest", "occasion": "Birthday"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    cells = pdata["cells"]
    indices = [cell[2] for cell in cells]
    top3_frac = sum(1 for idx in indices if idx >= len(RAMP) - 3) / max(1, len(indices))
    distinct_count = len(set(indices))
    print(
        f"[histogram] total={len(indices)} top3_frac={top3_frac:.3f} distinct={distinct_count} cov={pdata.get('fgCoverage')}"
    )
    assert pdata["engineVersion"] == 4
    assert 0.03 <= top3_frac <= 0.16, f"top3_frac outside sweet spot [0.03, 0.16]: {top3_frac:.3f}"
    assert distinct_count >= 14, f"Expected >= 14 distinct ramp indices, got {distinct_count}"


def test_bottom_row_streak_suppression(client: TestClient) -> None:
    """Thin bright artifacts hugging the bottom edge must not leak across row == ROWS - 1."""
    w, h = 380, 440
    img = Image.new("RGB", (w, h), (10, 10, 14))
    draw = ImageDraw.Draw(img)
    draw.ellipse([w * 0.24, h * 0.10, w * 0.76, h * 0.66], fill=(70, 70, 74))
    draw.ellipse([w * 0.31, h * 0.16, w * 0.69, h * 0.58], fill=(175, 172, 168))
    draw.ellipse([w * 0.35, h * 0.31, w * 0.45, h * 0.36], fill=(235, 235, 238))
    draw.ellipse([w * 0.38, h * 0.315, w * 0.42, h * 0.355], fill=(20, 20, 24))
    draw.ellipse([w * 0.55, h * 0.31, w * 0.65, h * 0.36], fill=(235, 235, 238))
    draw.ellipse([w * 0.58, h * 0.315, w * 0.62, h * 0.355], fill=(20, 20, 24))
    # Narrow centered torso
    draw.polygon(
        [(w * 0.26, h), (w * 0.32, h * 0.63), (w * 0.68, h * 0.63), (w * 0.74, h)],
        fill=(145, 148, 156),
    )
    # Inject a bright full-width 3px horizontal streak right on the bottom edge
    draw.rectangle([0, h - 3, w - 1, h - 1], fill=(225, 225, 228))

    buf = io.BytesIO()
    img.save(buf, format="PNG")

    res = client.post(
        "/api/portraits",
        files={"file": ("bottom_leak.png", buf.getvalue(), "image/png")},
        data={"recipientName": "EdgeClean", "occasion": "Gift"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    rows, cols = pdata["rows"], pdata["cols"]
    cells = pdata["cells"]

    last_row_cols = [c for c, r, *_ in cells if r == rows - 1]
    above_cols = [c for c, r, *_ in cells if r in (rows - 5, rows - 4)]
    if above_cols:
        max_above = max(above_cols)
        min_above = min(above_cols)
        assert all(min_above - 4 <= c <= max_above + 4 for c in last_row_cols), (
            f"Found stray horizontal streak on bottom row: last_row={last_row_cols}, torso=[{min_above},{max_above}]"
        )
    # Outer bottom corners must always remain pure #000000
    assert not any(c < cols * 0.10 or c > cols * 0.90 for c in last_row_cols), (
        f"Bottom corner streak leaked: {last_row_cols}"
    )


def test_underexposed_dark_portrait_lifts_midtones(client: TestClient) -> None:
    """Dark underexposed portraits must lift face midtones cleanly instead of staying nearly blank."""
    w, h = 360, 420
    img = Image.new("RGB", (w, h), (8, 8, 10))
    draw = ImageDraw.Draw(img)
    draw.ellipse([w * 0.24, h * 0.12, w * 0.76, h * 0.66], fill=(32, 32, 35))
    draw.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.58], fill=(64, 62, 60))
    draw.ellipse([w * 0.36, h * 0.32, w * 0.44, h * 0.36], fill=(92, 92, 96))
    draw.ellipse([w * 0.38, h * 0.325, w * 0.42, h * 0.355], fill=(12, 12, 15))
    draw.ellipse([w * 0.56, h * 0.32, w * 0.64, h * 0.36], fill=(92, 92, 96))
    draw.ellipse([w * 0.58, h * 0.325, w * 0.62, h * 0.355], fill=(12, 12, 15))
    draw.polygon([(w * 0.22, h), (w * 0.30, h * 0.64), (w * 0.70, h * 0.64), (w * 0.78, h)], fill=(48, 50, 54))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    res = client.post(
        "/api/portraits",
        files={"file": ("dark.png", buf.getvalue(), "image/png")},
        data={"recipientName": "DarkLift", "occasion": "Gift"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    lums = [cell[3] for cell in pdata["cells"]]
    idxs = [cell[2] for cell in pdata["cells"]]
    assert len(lums) > 800
    assert float(np.mean(lums)) >= 65.0
    assert max(idxs) >= 12


def test_transparent_rgba_png_composites_onto_black(client: TestClient) -> None:
    """RGBA transparent cutouts must composite onto pure #000000 with zero corner garbage."""
    w, h = 360, 420
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([w * 0.25, h * 0.14, w * 0.75, h * 0.64], fill=(80, 78, 74, 255))
    draw.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.58], fill=(190, 185, 180, 255))
    draw.polygon([(w * 0.26, h * 0.96), (w * 0.34, h * 0.62), (w * 0.66, h * 0.62), (w * 0.74, h * 0.96)], fill=(150, 154, 160, 255))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    res = client.post(
        "/api/portraits",
        files={"file": ("cutout.png", buf.getvalue(), "image/png")},
        data={"recipientName": "AlphaCutout", "occasion": "Birthday"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    cols, rows = pdata["cols"], pdata["rows"]
    cells = pdata["cells"]
    corner_cells = [
        cell
        for cell in cells
        if (cell[0] < cols * 0.12 or cell[0] > cols * 0.88) and cell[1] < rows * 0.15
    ]
    assert len(corner_cells) == 0, f"Transparent corners leaked cells: {corner_cells}"
    assert 0.05 <= pdata["fgCoverage"] <= 0.85


@pytest.mark.parametrize(
    "label,size",
    [
        ("tall-9-19", (360, 760)),
        ("tiny-180", (180, 180)),
        ("wide-landscape", (900, 320)),
    ],
)
def test_diverse_aspect_ratios_and_resolutions(
    client: TestClient, label: str, size: tuple[int, int]
) -> None:
    """Tall phone screenshots, tiny thumbnails, and wide landscapes must all convert cleanly."""
    img_bytes = _make_portrait_bytes("PNG", size=size)
    res = client.post(
        "/api/portraits",
        files={"file": (f"{label}.png", img_bytes, "image/png")},
        data={"recipientName": "AspectCheck", "occasion": "Thank You"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    assert pdata["engineVersion"] == 4
    assert len(pdata["cells"]) > 250


def test_no_face_object_fallback_has_zero_phantom_eyes(client: TestClient) -> None:
    """Non-face subjects (objects/silhouettes) must set hasEyes=False and emit 0 eye cells."""
    w, h = 320, 320
    img = Image.new("RGB", (w, h), (10, 10, 14))
    draw = ImageDraw.Draw(img)
    # Single abstract shaded sphere — no eyes, no mouth
    for k in range(28, 0, -1):
        t = 1.0 - (k / 28.0)
        tone = int(70 + 145 * t)
        inset = (1.0 - t) * 0.22
        draw.ellipse(
            [w * (0.24 + inset), h * (0.24 + inset), w * (0.76 - inset), h * (0.76 - inset)],
            fill=(tone, tone, tone),
        )
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    res = client.post(
        "/api/portraits",
        files={"file": ("object.png", buf.getvalue(), "image/png")},
        data={"recipientName": "ObjectTest", "occasion": "Just For You"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    assert pdata["hasEyes"] is False
    eye_cells = [c for c in pdata["cells"] if c[4] in (R_EYE_L, R_EYE_R)]
    assert len(eye_cells) == 0, f"Unexpected phantom eye cells on non-face image: {len(eye_cells)}"


def test_cluttered_background_removal_and_dark_crease_clarity(client: TestClient) -> None:
    """Textured outer wall shapes must vanish while dark facial creases preserve sharp contrast."""
    w, h = 420, 460
    img = Image.new("RGB", (w, h), (226, 224, 220))
    draw = ImageDraw.Draw(img)
    # Cluttered room wall stripes/furniture rects on left and right margins
    draw.rectangle([12, 30, 58, 220], fill=(110, 95, 80))
    draw.rectangle([w - 64, 45, w - 14, 260], fill=(95, 115, 130))
    draw.rectangle([10, h - 120, 68, h - 15], fill=(135, 125, 115))

    # Centered subject with hair, bright skin, sharp dark brow/eye/mouth creases
    draw.ellipse([w * 0.26, h * 0.12, w * 0.74, h * 0.66], fill=(62, 58, 56))
    draw.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.58], fill=(198, 192, 186))
    # Dark eyebrows & mouth crease
    draw.line([(w * 0.35, h * 0.28), (w * 0.45, h * 0.275)], fill=(25, 25, 28), width=4)
    draw.line([(w * 0.55, h * 0.275), (w * 0.65, h * 0.28)], fill=(25, 25, 28), width=4)
    draw.ellipse([w * 0.36, h * 0.32, w * 0.45, h * 0.36], fill=(235, 235, 238))
    draw.ellipse([w * 0.39, h * 0.325, w * 0.42, h * 0.355], fill=(18, 18, 20))
    draw.ellipse([w * 0.55, h * 0.32, w * 0.64, h * 0.36], fill=(235, 235, 238))
    draw.ellipse([w * 0.58, h * 0.325, w * 0.61, h * 0.355], fill=(18, 18, 20))
    draw.line([(w * 0.43, h * 0.50), (w * 0.57, h * 0.50)], fill=(45, 42, 42), width=3)
    draw.polygon([(w * 0.26, h), (w * 0.33, h * 0.62), (w * 0.67, h * 0.62), (w * 0.74, h)], fill=(130, 134, 142))

    buf = io.BytesIO()
    img.save(buf, format="PNG")

    res = client.post(
        "/api/portraits",
        files={"file": ("cluttered.png", buf.getvalue(), "image/png")},
        data={"recipientName": "ClutterClean", "occasion": "Gift"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    cols = pdata["cols"]
    cells = pdata["cells"]

    # Outer cluttered wall margins (first & last 6% columns) should have 0 leaked cells
    outer_wall_cells = [c for c in cells if c[0] < int(cols * 0.06) or c[0] > int(cols * 0.94)]
    assert len(outer_wall_cells) == 0, f"Background clutter leaked into outer wall edges: {len(outer_wall_cells)}"

    # Face cells must show dark creases clearly darker than bright skin peak
    face_lums = [c[3] for c in cells if c[4] == R_FACE]
    assert len(face_lums) > 80
    assert max(face_lums) - min(face_lums) >= 45


def test_reupload_same_image_fresh_slugs_and_gzip_transfer(client: TestClient) -> None:
    """Uploading the exact same image twice must produce distinct v3 records and GZip < 60KB."""
    img_bytes = _make_portrait_bytes("PNG")
    r1 = client.post(
        "/api/portraits",
        files={"file": ("same.png", img_bytes, "image/png")},
        data={"recipientName": "Mira", "occasion": "Birthday"},
    )
    r2 = client.post(
        "/api/portraits",
        files={"file": ("same.png", img_bytes, "image/png")},
        data={"recipientName": "Mira", "occasion": "Birthday"},
    )
    assert r1.status_code == 201 and r2.status_code == 201
    s1, s2 = r1.json()["slug"], r2.json()["slug"]
    assert s1 != s2
    assert r1.json()["portraitData"]["engineVersion"] == 4
    assert r2.json()["portraitData"]["engineVersion"] == 4

    # Request compressed response over HTTP with ?count_view=false (read-only lookup)
    gz_res = client.get(
        f"/api/portraits/{s1}?count_view=false",
        headers={"Accept-Encoding": "gzip"},
    )
    assert gz_res.status_code == 200
    assert gz_res.headers.get("content-encoding") == "gzip"
    assert "public" in gz_res.headers.get("cache-control", "")
    assert gz_res.headers.get("etag")
    assert gz_res.json()["viewCount"] == 0
    # Raw bytes in httpx get decompressed, check Content-Length header on wire < 60 KB
    wire_bytes = int(gz_res.headers.get("content-length", "0"))
    print(f"[gzip] slug={s1} wire_bytes={wire_bytes}")
    assert 100 < wire_bytes < 60_000


def test_pre_cutout_black_background_fast_path(client: TestClient) -> None:
    """Already-isolated 512x512 black-bg portrait (like mohan.png) must take fast-path (<1.5s) cleanly."""
    import time

    w, h = 512, 512
    img = Image.new("RGB", (w, h), (0, 0, 0))
    draw = ImageDraw.Draw(img)
    # Centered subject with hair, shaded face, eyes, mouth, and shoulders on pure #000000
    draw.ellipse([w * 0.25, h * 0.12, w * 0.75, h * 0.64], fill=(58, 56, 54))
    draw.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.56], fill=(192, 182, 174))
    draw.ellipse([w * 0.36, h * 0.31, w * 0.45, h * 0.35], fill=(238, 238, 240))
    draw.ellipse([w * 0.39, h * 0.315, w * 0.42, h * 0.345], fill=(18, 18, 22))
    draw.ellipse([w * 0.55, h * 0.31, w * 0.64, h * 0.35], fill=(238, 238, 240))
    draw.ellipse([w * 0.58, h * 0.315, w * 0.61, h * 0.345], fill=(18, 18, 22))
    draw.polygon(
        [(w * 0.20, h * 0.98), (w * 0.30, h * 0.62), (w * 0.70, h * 0.62), (w * 0.80, h * 0.98)],
        fill=(136, 140, 148),
    )

    buf = io.BytesIO()
    img.save(buf, format="PNG")

    t0 = time.perf_counter()
    res = client.post(
        "/api/portraits",
        files={"file": ("mohan.png", buf.getvalue(), "image/png")},
        data={"recipientName": "Mohan", "occasion": "Birthday"},
    )
    elapsed_s = time.perf_counter() - t0
    print(f"[fast-cutout black] elapsed={elapsed_s*1000:.1f}ms status={res.status_code}")
    assert res.status_code == 201, res.text
    assert elapsed_s < 1.5, f"Black cutout took too long: {elapsed_s:.2f}s"

    pdata = res.json()["portraitData"]
    assert pdata["visionEngine"] == "fast-cutout"
    assert len(pdata["cells"]) > 800
    cols, rows = pdata["cols"], pdata["rows"]
    # Outer top corners must have zero leaked background cells
    leaked = [
        c for c in pdata["cells"]
        if (c[0] < cols * 0.12 or c[0] > cols * 0.88) and c[1] < rows * 0.15
    ]
    assert len(leaked) == 0, f"Black cutout leaked background cells: {len(leaked)}"


def test_transparent_rgba_cutout_fast_path(client: TestClient) -> None:
    """RGBA cutout (>=10% alpha < 32) must skip MediaPipe/GrabCut cleanly without errors."""
    import time

    w, h = 512, 512
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([w * 0.25, h * 0.12, w * 0.75, h * 0.64], fill=(64, 62, 60, 255))
    draw.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.56], fill=(196, 188, 180, 255))
    draw.ellipse([w * 0.36, h * 0.31, w * 0.45, h * 0.35], fill=(238, 238, 240, 255))
    draw.ellipse([w * 0.39, h * 0.315, w * 0.42, h * 0.345], fill=(18, 18, 22, 255))
    draw.ellipse([w * 0.55, h * 0.31, w * 0.64, h * 0.35], fill=(238, 238, 240, 255))
    draw.ellipse([w * 0.58, h * 0.315, w * 0.61, h * 0.345], fill=(18, 18, 22, 255))
    draw.polygon(
        [(w * 0.20, h * 0.98), (w * 0.30, h * 0.62), (w * 0.70, h * 0.62), (w * 0.80, h * 0.98)],
        fill=(145, 148, 156, 255),
    )

    buf = io.BytesIO()
    img.save(buf, format="PNG")

    t0 = time.perf_counter()
    res = client.post(
        "/api/portraits",
        files={"file": ("mohan_rgba.png", buf.getvalue(), "image/png")},
        data={"recipientName": "Mohan", "occasion": "Gift"},
    )
    elapsed_s = time.perf_counter() - t0
    print(f"[fast-cutout rgba] elapsed={elapsed_s*1000:.1f}ms status={res.status_code}")
    assert res.status_code == 201, res.text
    assert elapsed_s < 1.5, f"RGBA cutout took too long: {elapsed_s:.2f}s"

    pdata = res.json()["portraitData"]
    assert pdata["visionEngine"] == "fast-cutout"
    assert len(pdata["cells"]) > 800
    assert 0.05 <= pdata["fgCoverage"] <= 0.85


def test_security_headers_12mb_limit_and_rate_limiter(client: TestClient) -> None:
    """Verify security headers, 12MB upload cap (413), and per-IP 12/min rate limit (429)."""
    h_res = client.get("/api/health")
    assert h_res.headers.get("x-content-type-options") == "nosniff"
    assert h_res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

    oversized = b"\x89PNG\r\n\x1a\n" + b"\x00" * (12 * 1024 * 1024 + 16)
    r_big = client.post(
        "/api/portraits",
        files={"file": ("huge.png", oversized, "image/png")},
        data={"recipientName": "BigFile", "occasion": "Gift"},
        headers={"X-Forwarded-For": "203.0.113.99"},
    )
    assert r_big.status_code == 413

    # Note: the 413 request above counted as 1 hit against 203.0.113.99; next 11 hit empty-file 400
    # and the 13th must return clean JSON 429.
    for _ in range(11):
        r_hit = client.post(
            "/api/portraits",
            files={"file": ("empty.png", b"", "image/png")},
            data={"recipientName": "RateCheck", "occasion": "Gift"},
            headers={"X-Forwarded-For": "203.0.113.99"},
        )
        assert r_hit.status_code == 400

    r_limited = client.post(
        "/api/portraits",
        files={"file": ("empty.png", b"", "image/png")},
        data={"recipientName": "RateCheck", "occasion": "Gift"},
        headers={"X-Forwarded-For": "203.0.113.99"},
    )
    assert r_limited.status_code == 429
    assert "Too many" in r_limited.json()["detail"]


def test_exif_orientation_transpose(client: TestClient) -> None:
    """EXIF-rotated mobile JPEGs (Orientation=6, 90° CW) must decode upright without crashing."""
    w, h = 480, 360
    img = Image.new("RGB", (w, h), (0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([w * 0.25, h * 0.12, w * 0.75, h * 0.68], fill=(64, 62, 60))
    draw.ellipse([w * 0.34, h * 0.20, w * 0.66, h * 0.58], fill=(192, 184, 176))
    exif = img.getexif()
    exif[274] = 6  # Orientation: Rotate 90 CW

    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())

    res = client.post(
        "/api/portraits",
        files={"file": ("rotated_mobile.jpg", buf.getvalue(), "image/jpeg")},
        data={"recipientName": "ExifTest", "occasion": "Gift"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    assert len(pdata["cells"]) > 500


@pytest.mark.parametrize(
    "occasion",
    [
        "Birthday",
        "Love You",
        "Anniversary",
        "Congratulations",
        "Thank You",
        "Diwali",
        "Merry Christmas",
        "New Year",
    ],
)
def test_expanded_occasions_roundtrip(client: TestClient, occasion: str) -> None:
    """All expanded occasion presets must save and retrieve cleanly."""
    img_bytes = _make_portrait_bytes("PNG", size=(240, 260))
    res = client.post(
        "/api/portraits",
        files={"file": ("occ.png", img_bytes, "image/png")},
        data={"recipientName": "Mohan", "occasion": occasion},
    )
    assert res.status_code == 201, res.text
    assert res.json()["occasion"] == occasion


def test_dark_skin_portrait_clarity(client: TestClient) -> None:
    """
    Rich/dark complexions RGB(82,54,40) with darker brows/eyes/lips RGB(26,18,14) and subtle
    cheek/nose speculars RGB(115,82,64) must lift into readable mid-density ASCII while keeping
    creases clearly darker than surrounding skin and preventing highlight blowout.
    """
    w, h = 420, 480
    img = Image.new("RGB", (w, h), (16, 18, 22))
    draw = ImageDraw.Draw(img)
    # Dark coily hair & silhouette
    draw.ellipse([w * 0.23, h * 0.10, w * 0.77, h * 0.64], fill=(22, 18, 16))
    # Rich dark-skin face base RGB(82, 54, 40)
    draw.ellipse([w * 0.30, h * 0.17, w * 0.70, h * 0.59], fill=(82, 54, 40))
    # Subtle forehead, nose bridge & cheekbone speculars RGB(115, 82, 64)
    draw.ellipse([w * 0.41, h * 0.21, w * 0.59, h * 0.27], fill=(115, 82, 64))
    draw.ellipse([w * 0.34, h * 0.39, w * 0.43, h * 0.46], fill=(115, 82, 64))
    draw.ellipse([w * 0.57, h * 0.39, w * 0.66, h * 0.46], fill=(115, 82, 64))
    draw.rectangle([w * 0.47, h * 0.31, w * 0.53, h * 0.44], fill=(115, 82, 64))
    # Darker eyebrows & lip parting crease RGB(26, 18, 14)
    draw.line([(w * 0.35, h * 0.29), (w * 0.45, h * 0.285)], fill=(26, 18, 14), width=5)
    draw.line([(w * 0.55, h * 0.285), (w * 0.65, h * 0.29)], fill=(26, 18, 14), width=5)
    draw.line([(w * 0.42, h * 0.50), (w * 0.58, h * 0.50)], fill=(26, 18, 14), width=5)
    # Eyes with crisp catchlight/sclera + dark iris RGB(26, 18, 14)
    draw.ellipse([w * 0.36, h * 0.325, w * 0.45, h * 0.365], fill=(228, 224, 218))
    draw.ellipse([w * 0.39, h * 0.33, w * 0.425, h * 0.36], fill=(26, 18, 14))
    draw.ellipse([w * 0.55, h * 0.325, w * 0.64, h * 0.365], fill=(228, 224, 218))
    draw.ellipse([w * 0.575, h * 0.33, w * 0.61, h * 0.36], fill=(26, 18, 14))
    # Light collared shirt below neck (tests white clothing does not crush dark skin!)
    draw.polygon(
        [(w * 0.20, h), (w * 0.31, h * 0.62), (w * 0.69, h * 0.62), (w * 0.80, h)],
        fill=(198, 200, 206),
    )

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    res = client.post(
        "/api/portraits",
        files={"file": ("dark_skin_portrait.png", buf.getvalue(), "image/png")},
        data={"recipientName": "Zara", "occasion": "Birthday"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    cells = pdata["cells"]
    cols, rows = pdata["cols"], pdata["rows"]
    indices = [c[2] for c in cells]
    top3_frac = sum(1 for i in indices if i >= len(RAMP) - 3) / max(1, len(indices))

    face_cells = [c for c in cells if c[4] == 2]
    assert len(face_cells) > 400
    face_mean_idx = float(np.mean([c[2] for c in face_cells]))

    # Compare lifted mid-cheek skin band vs brow/lip crease band
    skin_vals = [
        c[2]
        for c in face_cells
        if (0.37 <= c[1] / rows <= 0.45) and (0.34 <= c[0] / cols <= 0.46 or 0.54 <= c[0] / cols <= 0.66)
    ]
    brow_vals = [
        c[2]
        for c in face_cells
        if (0.27 <= c[1] / rows <= 0.31) and (0.35 <= c[0] / cols <= 0.45 or 0.55 <= c[0] / cols <= 0.65)
    ]
    skin_mean = float(np.mean(skin_vals)) if skin_vals else face_mean_idx
    crease_min = float(np.percentile(brow_vals, 25)) if brow_vals else float(np.percentile([c[2] for c in face_cells], 10))
    print(
        f"[dark-skin] face_mean_idx={face_mean_idx:.2f} skin={skin_mean:.2f} crease={crease_min:.2f} top3_frac={top3_frac:.3f}"
    )
    assert face_mean_idx >= 5.0, f"Dark skin crushed too dark: face_mean_idx={face_mean_idx:.2f}"
    assert skin_mean - crease_min >= 2.0, f"Dark creases lost contrast: skin={skin_mean:.2f}, crease={crease_min:.2f}"
    assert top3_frac <= 0.16, f"Highlight blowout on dark-skin portrait: top3_frac={top3_frac:.3f}"


def test_accented_emoji_symbol_and_control_char_metadata(client: TestClient) -> None:
    """Accented, emoji-only, punctuation-only names and control characters must sanitize cleanly."""
    assert slugify_name("José Núñez") == "jose-nunez"
    assert slugify_name("🎉✨🚀") == "portrait"
    assert slugify_name("!!!---...") == "portrait"
    assert slugify_name("  \x00\x07\t  ") == "portrait"
    assert re.fullmatch(r"portrait-[a-z0-9]{3,4}", generate_unique_slug("🎉✨"))
    assert re.fullmatch(r"portrait-[a-z0-9]{3,4}", generate_unique_slug("!!!"))

    img_bytes = _make_portrait_bytes("PNG", size=(240, 260))
    r_ctrl = client.post(
        "/api/portraits",
        files={"file": ("ctrl.png", img_bytes, "image/png")},
        data={
            "recipientName": "  Ana\x00\n  Maria\t ",
            "occasion": "Custom",
            "customReason": "Happy\x07\nDay\tTo   You",
        },
    )
    assert r_ctrl.status_code == 201, r_ctrl.text
    body = r_ctrl.json()
    assert body["recipientName"] == "Ana Maria"
    assert body["customReason"] == "Happy Day To You"
    assert re.fullmatch(r"ana-maria-[a-z0-9]{3,4}", body["slug"])

    r_emoji = client.post(
        "/api/portraits",
        files={"file": ("emoji.png", img_bytes, "image/png")},
        data={"recipientName": "🎉✨", "occasion": "Gift"},
    )
    assert r_emoji.status_code == 201, r_emoji.text
    assert re.fullmatch(r"portrait-[a-z0-9]{3,4}", r_emoji.json()["slug"])

    r_only_ctrl = client.post(
        "/api/portraits",
        files={"file": ("empty_ctrl.png", img_bytes, "image/png")},
        data={"recipientName": "\x00\x1f\n\t", "occasion": "Gift"},
    )
    assert r_only_ctrl.status_code == 422


def test_low_key_dark_skin_cutout_and_outer_margin_isolation(client: TestClient) -> None:
    """A very low-key dark-skin RGBA cutout must lift midtones without leaking outer side/top margins."""
    w, h = 480, 520
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([w * 0.26, h * 0.12, w * 0.74, h * 0.62], fill=(20, 16, 14, 255))
    draw.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.56], fill=(66, 44, 34, 255))
    draw.ellipse([w * 0.41, h * 0.22, w * 0.59, h * 0.28], fill=(98, 68, 52, 255))
    draw.ellipse([w * 0.36, h * 0.32, w * 0.45, h * 0.36], fill=(220, 216, 210, 255))
    draw.ellipse([w * 0.39, h * 0.325, w * 0.425, h * 0.355], fill=(20, 14, 12, 255))
    draw.ellipse([w * 0.55, h * 0.32, w * 0.64, h * 0.36], fill=(220, 216, 210, 255))
    draw.ellipse([w * 0.575, h * 0.325, w * 0.61, h * 0.355], fill=(20, 14, 12, 255))
    draw.line([(w * 0.43, h * 0.49), (w * 0.57, h * 0.49)], fill=(18, 12, 10, 255), width=4)
    draw.polygon(
        [(w * 0.22, h * 0.96), (w * 0.32, h * 0.61), (w * 0.68, h * 0.61), (w * 0.78, h * 0.96)],
        fill=(188, 190, 196, 255),
    )

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    res = client.post(
        "/api/portraits",
        files={"file": ("low_key_cutout.png", buf.getvalue(), "image/png")},
        data={"recipientName": "Kavi", "occasion": "Birthday"},
    )
    assert res.status_code == 201, res.text
    pdata = res.json()["portraitData"]
    assert pdata["visionEngine"] == "fast-cutout"
    cols, rows = pdata["cols"], pdata["rows"]
    cells = pdata["cells"]
    leaked = [
        c for c in cells
        if c[0] < int(cols * 0.08) or c[0] > int(cols * 0.92) or c[1] < int(rows * 0.04)
    ]
    assert len(leaked) == 0, f"Low-key cutout leaked outer margin cells: {len(leaked)}"
    indices = [c[2] for c in cells]
    top3_frac = sum(1 for i in indices if i >= len(RAMP) - 3) / max(1, len(indices))
    assert top3_frac <= 0.16, f"Low-key cutout blew out highlights: {top3_frac:.3f}"


def test_gzip_compression_ratio_and_repeated_count_view_false(client: TestClient) -> None:
    """GZip must compress portrait JSON substantially (<50% raw) and repeated count_view=false stays at 0."""
    img_bytes = _make_portrait_bytes("PNG", size=(420, 480))
    res = client.post(
        "/api/portraits",
        files={"file": ("gz_ratio.png", img_bytes, "image/png")},
        data={"recipientName": "Dev", "occasion": "Thank You"},
    )
    assert res.status_code == 201, res.text
    slug = res.json()["slug"]

    last_gz = None
    for _ in range(3):
        gz = client.get(
            f"/api/portraits/{slug}?count_view=false",
            headers={"Accept-Encoding": "gzip"},
        )
        assert gz.status_code == 200
        assert gz.headers.get("content-encoding") == "gzip"
        assert gz.json()["viewCount"] == 0
        last_gz = gz

    assert last_gz is not None
    raw_len = len(last_gz.content)
    wire_len = int(last_gz.headers.get("content-length", "0"))
    assert raw_len > 1024
    assert 100 < wire_len < raw_len * 0.50, f"Expected gzip <50% of raw ({raw_len}B), got {wire_len}B"

    # A normal view lookup increments count exactly once to 1
    viewed = client.get(f"/api/portraits/{slug}")
    assert viewed.status_code == 200
    assert viewed.json()["viewCount"] == 1


def test_cold_import_skips_heavy_cv_and_mediapipe() -> None:
    """Fresh Python subprocess importing app.main must complete quickly without importing cv2/numpy/PIL/mediapipe."""
    import subprocess
    import time

    script = (
        "import sys, time; "
        "t0 = time.perf_counter(); "
        "import app.main; "
        "dt = time.perf_counter() - t0; "
        "heavy = [m for m in ('cv2', 'numpy', 'PIL', 'mediapipe') if m in sys.modules]; "
        "assert not heavy, f'Heavy modules loaded eagerly: {heavy}'; "
        "assert dt < 4.5, f'Cold import took too long: {dt:.2f}s'; "
        "print(f'ok:{dt:.3f}')"
    )
    t0 = time.perf_counter()
    proc = subprocess.run(
        [sys.executable, "-c", script],
        cwd=str(BACKEND_DIR),
        capture_output=True,
        text=True,
        check=True,
    )
    assert "ok:" in proc.stdout
    assert time.perf_counter() - t0 < 8.0


def test_head_health_and_telemetry_headers(client: TestClient) -> None:
    """HEAD and GET on / and /api/health must return 200 with X-Process-Time-Ms, bootMs, rssMb, and visionMode."""
    h_root = client.head("/")
    assert h_root.status_code == 200
    assert float(h_root.headers.get("x-process-time-ms", "-1")) >= 0.0

    h_health = client.head("/api/health")
    assert h_health.status_code == 200
    assert float(h_health.headers.get("x-process-time-ms", "-1")) >= 0.0

    g_health = client.get("/api/health")
    assert g_health.status_code == 200
    body = g_health.json()
    assert isinstance(body["bootMs"], int) and body["bootMs"] >= 0
    assert isinstance(body["rssMb"], (int, float)) and body["rssMb"] > 0.0
    assert body["visionMode"] in ("auto", "lite")
    assert body["engineVersion"] == 4


def test_pre_cutout_fast_path_never_imports_mediapipe() -> None:
    """Converting transparent RGBA or black-bg cutouts in a fresh process must never import mediapipe."""
    import subprocess

    script = (
        "import io, sys; "
        "from PIL import Image, ImageDraw; "
        "from app.ascii_engine import convert_image_to_ascii; "
        "w, h = 512, 512; "
        "img = Image.new('RGBA', (w, h), (0, 0, 0, 0)); "
        "d = ImageDraw.Draw(img); "
        "d.ellipse([w*0.25, h*0.12, w*0.75, h*0.64], fill=(64, 62, 60, 255)); "
        "d.ellipse([w*0.32, h*0.18, w*0.68, h*0.56], fill=(190, 185, 180, 255)); "
        "d.polygon([(w*0.22, h*0.96), (w*0.30, h*0.62), (w*0.70, h*0.62), (w*0.78, h*0.96)], fill=(140, 145, 152, 255)); "
        "buf = io.BytesIO(); img.save(buf, format='PNG'); "
        "out = convert_image_to_ascii(buf.getvalue()); "
        "assert out['visionEngine'] == 'fast-cutout'; "
        "assert len(out['cells']) > 700; "
        "assert 'mediapipe' not in sys.modules, 'mediapipe was imported on pre-cutout fast path!'; "
        "print('ok')"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        cwd=str(BACKEND_DIR),
        capture_output=True,
        text=True,
        check=True,
    )
    assert "ok" in proc.stdout


def test_lru_cache_etag_304_and_view_count_consistency(client: TestClient) -> None:
    """GET ?count_view=false must serve from LRU cache with ETag/304 while count_view=true updates DB."""
    from app import main as main_mod

    img_bytes = _make_portrait_bytes("PNG", size=(240, 260))
    res = client.post(
        "/api/portraits",
        files={"file": ("lru.png", img_bytes, "image/png")},
        data={"recipientName": "LruTest", "occasion": "Gift"},
    )
    assert res.status_code == 201
    slug = res.json()["slug"]
    assert main_mod.storage._cache_get(slug) is not None

    r_meta = client.get(f"/api/portraits/{slug}?count_view=false")
    assert r_meta.status_code == 200
    assert r_meta.json()["viewCount"] == 0
    etag = r_meta.headers.get("etag")
    assert etag and etag.startswith('"p-')
    assert "max-age=60" in r_meta.headers.get("cache-control", "")

    r_304 = client.get(
        f"/api/portraits/{slug}?count_view=false",
        headers={"If-None-Match": etag},
    )
    assert r_304.status_code == 304

    r_view1 = client.get(f"/api/portraits/{slug}")
    assert r_view1.status_code == 200
    assert r_view1.headers.get("cache-control", "").startswith("no-store")
    assert r_view1.json()["viewCount"] == 1

    r_view2 = client.get(f"/api/portraits/{slug}")
    assert r_view2.status_code == 200
    assert r_view2.json()["viewCount"] == 2


def test_vision_mode_lite_skips_mediapipe_completely() -> None:
    """VISION_MODE=lite must process bright-background portraits via OpenCV GrabCut/Haar without importing mediapipe."""
    import os
    import subprocess

    script = (
        "import io, sys; "
        "from PIL import Image, ImageDraw; "
        "from app.ascii_engine import convert_image_to_ascii, peek_vision_backend; "
        "assert peek_vision_backend() == 'opencv'; "
        "w, h = 380, 440; "
        "img = Image.new('RGB', (w, h), (225, 225, 228)); "
        "d = ImageDraw.Draw(img); "
        "d.ellipse([w*0.24, h*0.10, w*0.76, h*0.66], fill=(60, 58, 56)); "
        "d.ellipse([w*0.31, h*0.16, w*0.69, h*0.58], fill=(192, 184, 176)); "
        "d.ellipse([w*0.36, h*0.31, w*0.45, h*0.35], fill=(238, 238, 240)); "
        "d.ellipse([w*0.39, h*0.315, w*0.42, h*0.345], fill=(18, 18, 22)); "
        "d.ellipse([w*0.55, h*0.31, w*0.64, h*0.35], fill=(238, 238, 240)); "
        "d.ellipse([w*0.58, h*0.315, w*0.61, h*0.345], fill=(18, 18, 22)); "
        "d.polygon([(w*0.20, h), (w*0.30, h*0.62), (w*0.70, h*0.62), (w*0.80, h)], fill=(142, 146, 154)); "
        "buf = io.BytesIO(); img.save(buf, format='PNG'); "
        "out = convert_image_to_ascii(buf.getvalue()); "
        "assert out['visionEngine'] == 'opencv'; "
        "assert len(out['cells']) > 500; "
        "assert 'mediapipe' not in sys.modules, 'mediapipe was imported in VISION_MODE=lite!'; "
        "print('ok')"
    )
    env = dict(os.environ)
    env["VISION_MODE"] = "lite"
    proc = subprocess.run(
        [sys.executable, "-c", script],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "ok" in proc.stdout
