# Living ASCII Studio

Transform any portrait photo into a living, interactive monochrome ASCII digital artwork with exact 5-layer `wallpaper.js` kinematics, dynamic 7-region computer-vision mapping, almond-aperture blinking & gaze-tracking eyes, subtle quarter-res silver bloom, and short shareable name links (`/{name}-{id}`).

## Live Demo

![Living ASCII Portrait Demo](docs/demo.gif)

## Stack Overview

- **Frontend (`frontend/`):** Next.js (App Router) + React + TypeScript + Tailwind CSS v4 + Aceternity UI (`FileUpload`, `ImageGenerationLoader`) + HTML5 Canvas Living ASCII engine (`LivingAsciiCanvas.tsx`) featuring:
  - **3-Phase Cinematic Timeline:** Top-to-bottom falling-character materialization (`0–5s`) with 135 ambient dust particles, 2-second full-portrait reveal (`5–7s`), and smooth `smootherstep` face close-up zoom (`7–10.4s`) with continuous micro-breathing.
  - **5 Living Animation Layers:** Multi-zone flowing hair + 54 stray drifting edge particles, almond-aperture blinking & cursor/touch/gyroscope gaze-tracking eyes, phase-lagged breathing, character-level highlight shimmer, and elastic spring-damper repulsion with concentric ripple rings.
  - **Short Crisp Links:** Served directly at `/{slug}` (e.g., `/ananya-k7x`) with `308` permanent redirects from legacy `/p/{slug}` links.
- **Backend (`backend/`):** Python FastAPI + dynamic `220×92` / `1024×576` 10-field vision pipeline (`MediaPipe` + `OpenCV` + `GrabCut` + `Pillow` + `NumPy` in `backend/app/ascii_engine.py`), Pydantic validation, and Neon Postgres persistence with automatic local SQLite fallback (`backend/data/portraits.db`).
- **Legacy (`legacy/`):** Original static HTML/CSS/Canvas reference prototype (`index.html`, `styles.css`, `portrait-data.js`, `wallpaper.js`, `build_portrait_data.py`).

## Project Structure

```text
Living-ASCII-Portrait-main/
├── docs/
│   └── demo.gif                           # Looping README preview animation
├── frontend/                              # Next.js App Router + Tailwind v4
│   ├── public/logo-mark.svg               # Transparent geometric M monogram
│   ├── app/
│   │   ├── globals.css
│   │   ├── icon.svg                       # Dark-obsidian M favicon
│   │   ├── layout.tsx
│   │   ├── page.tsx                       # Compact single-screen Upload Studio + Unified Loader
│   │   ├── [slug]/page.tsx                # Short root Living ASCII Portrait Viewer
│   │   ├── p/[slug]/page.tsx              # Permanent redirect to /{slug}
│   │   └── api/portraits/                 # Same-origin proxy routes to FastAPI backend
│   ├── components/
│   │   ├── AsciiConversionLoader.tsx      # Unified M header + ImageGenerationLoader + 3D ASCII Torus + Pixel Block Wipe
│   │   ├── AsciiTorusCanvas.tsx           # 3D rotating monochrome ASCII torus
│   │   ├── LivingAsciiCanvas.tsx          # Exact 5-layer HTML5 Canvas Living ASCII engine
│   │   ├── Navbar.tsx                     # Geometric M brand mark + developer links
│   │   ├── PixelBlockReveal.tsx           # Randomized black square-tile transition wipe
│   │   ├── PortraitViewer.tsx             # Full-bleed viewer + top-left M watermark + top-right copy pill
│   │   ├── UploadStudio.tsx               # Compact dropzone + live short-link preview + event selector
│   │   └── ui/                            # Aceternity UI components
│   ├── lib/
│   └── types/
├── backend/                               # FastAPI + Vision ASCII Conversion Engine
│   ├── app/
│   │   ├── main.py                        # /api/health, POST /api/portraits, GET /api/portraits/{slug}
│   │   ├── ascii_engine.py                # 220x92 7-region MediaPipe/OpenCV/GrabCut ASCII synthesizer
│   │   ├── storage.py                     # Neon Postgres (DATABASE_URL) + SQLite dev fallback
│   │   └── schemas.py                     # Request/response validation & short unique slug generation
│   ├── models/                            # Bundled MediaPipe landmarker & segmentation models
│   ├── schema.sql                         # Neon Postgres schema DDL
│   ├── tests/test_backend.py              # Pytest suite
│   └── requirements.txt
└── legacy/                                # Original static reference implementation
```

## Local Development

### 1. Start the Backend (`backend/`)

```bash
python -m venv backend/.venv
# Windows:
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
# macOS/Linux:
# backend/.venv/bin/pip install -r backend/requirements.txt
# backend/.venv/bin/uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

When `DATABASE_URL` is omitted locally, `backend/app/storage.py` automatically falls back to SQLite at `backend/data/portraits.db`.

### 2. Start the Frontend (`frontend/`)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`.

## Deployment Environment Variables (Vercel + Render + Neon Postgres)

- **Backend (Render / Python host running `backend/`):**
  - `DATABASE_URL`: Neon Postgres connection string (`postgresql://...`). Initialize tables with `backend/schema.sql` or let `storage.py` create `portraits` automatically on startup.
  - `CORS_ORIGINS`: Comma-separated allowed origins for direct backend calls.
- **Frontend (Vercel deploying `frontend/`):**
  - `BACKEND_API_URL`: Public URL of your deployed FastAPI backend service (defaults to `http://127.0.0.1:8000` locally).

## Verification

```bash
# Backend tests
.\backend\.venv\Scripts\python.exe -m pytest backend\tests\test_backend.py -v

# Frontend checks
cd frontend && npm run typecheck && npm run lint && npm run build
```
