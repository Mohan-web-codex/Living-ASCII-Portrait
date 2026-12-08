# Living ASCII Studio

Transform any portrait photo into a living, interactive monochrome ASCII digital artwork with vision-detected eye tracking, breathing motion, cascading reveal animation, spring hover/touch repulsion, zoom & pan controls, and a unique shareable URL (`/p/[slug]`).

## Live Demo

![Living ASCII Portrait Demo](docs/demo.gif)

## Stack Overview

- **Frontend (`frontend/`):** Next.js (App Router) + React + TypeScript + Tailwind CSS v4 + Aceternity UI (`FileUpload`, `ImageGenerationLoader`) + HTML5 Canvas Living ASCII engine (`LivingAsciiCanvas.tsx`) with desktop hover spring repulsion, wheel/pinch zoom (`1.0x–3.5x`), clamped pan, and gyroscope eye tracking.
- **Backend (`backend/`):** Python FastAPI + computer-vision facial/eye/iris/hair landmark pipeline (`MediaPipe` + `OpenCV` + `Pillow` + `NumPy` in `backend/app/ascii_engine.py`), Pydantic validation, and Neon Postgres persistence with automatic local SQLite fallback (`backend/data/portraits.db`).
- **Legacy (`legacy/`):** Original static HTML/CSS/Canvas reference prototype (`index.html`, `styles.css`, `portrait-data.js`, `wallpaper.js`, `build_portrait_data.py`).

## Project Structure

```text
Living-ASCII-Portrait-main/
├── docs/
│   └── demo.gif                           # Looping README preview animation
├── frontend/                              # Next.js App Router + Tailwind v4
│   ├── app/
│   │   ├── globals.css
│   │   ├── icon.svg
│   │   ├── layout.tsx
│   │   ├── page.tsx                       # Upload Studio + Unified Conversion Loader
│   │   ├── p/[slug]/page.tsx              # Living ASCII Portrait Viewer
│   │   └── api/portraits/                 # Same-origin proxy routes to FastAPI backend
│   ├── components/
│   │   ├── AsciiConversionLoader.tsx      # Unified ImageGenerationLoader + 3D ASCII Torus + Pixel Block Wipe
│   │   ├── AsciiTorusCanvas.tsx           # 3D rotating monochrome ASCII torus
│   │   ├── LivingAsciiCanvas.tsx          # Interactive HTML5 Canvas Living ASCII engine
│   │   ├── Navbar.tsx
│   │   ├── PixelBlockReveal.tsx           # Randomized black square-tile transition wipe
│   │   ├── PortraitViewer.tsx
│   │   ├── ShareQrBar.tsx                 # Minimal Copy Link / Motion Eyes overlay
│   │   ├── UploadStudio.tsx               # Upload dropzone + slug preview + event selector
│   │   └── ui/                            # Aceternity UI components
│   ├── lib/
│   └── types/
├── backend/                               # FastAPI + Vision ASCII Conversion Engine
│   ├── app/
│   │   ├── main.py                        # /api/health, POST /api/portraits, GET /api/portraits/{slug}
│   │   ├── ascii_engine.py                # MediaPipe / OpenCV landmark + ASCII grid synthesizer
│   │   ├── storage.py                     # Neon Postgres (DATABASE_URL) + SQLite dev fallback
│   │   └── schemas.py                     # Request/response validation & unique slug generation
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
