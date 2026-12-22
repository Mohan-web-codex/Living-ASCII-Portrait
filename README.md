# Living ASCII Studio

Transform any portrait photo into a living, interactive monochrome ASCII digital artwork with exact 5-layer `wallpaper.js` kinematics, dynamic 7-region computer-vision mapping, almond-aperture blinking & gaze-tracking eyes, subtle quarter-res silver bloom, and short shareable name links (`/{name}-{id}`).

## Live Demo

![Living ASCII Portrait Demo](docs/demo.gif)

## Stack Overview

- **Frontend (`frontend/`):** Next.js (App Router) + React + TypeScript + Tailwind CSS v4 + Aceternity UI (`FileUpload`, `ImageGenerationLoader`) + 60–120fps HTML5 Canvas Living ASCII engine (`LivingAsciiCanvas.tsx`) featuring:
  - **Ambient WebGL2 Upload Studio & Adaptive Feedback:** Luminous OKLab `<GradientASCII />` horizon backdrop behind a frosted dark-glass Studio card (`min-h-[100dvh]`, `bg-black/72`), passive live engine status indicator, client-side canvas optimization (`lib/image-optimize.ts`) & instant cutout preview (`lib/cutout-preview.ts`), non-intrusive `FeedbackToast` stack (`max 3`, hover/focus pause), and silent in-loader cold-start recovery (polls `/api/health` every `3s` up to `75s` and auto-resubmits without any popup).
  - **Interactive `<LetterGlitch />` Conversion Curtain & Zero-Flash Reveal:** WebGL2 `<LetterGlitch />` loader backdrop (`centerFade` focal sanctuary, interactive tear ripples, auto GPU disposal on transition), balanced slow-to-fast progressive curve, and root `z-[9999]` `#000000` curtain with a `600ms` radial `PixelBlockReveal` dissolve.
  - **3-Phase Cinematic Framed Timeline:** Top-to-bottom falling-character materialization (`0–5s`) with 135 ambient dust particles, 2-second full-portrait reveal (`5–7s`), and gentle framed close-up zoom (`7–10.4s`) preserving clean `#000000` gallery margins around face, hair, and shoulders.
  - **Interactive Retina Sprite Atlas & Direct Gestures:** Hardware-pixel aligned Retina sprite atlas (`drawImage` fast path), GPU-friendly bilinear bloom, 5-layer kinematics (flowing hair + autonomous wind gusts + stray drifting edge particles, shared-midpoint eye tracking & blinking, breathing sway, single-glyph luminance-dip shimmer, bbox-culled `48u` tight-radius hover physics with face anti-collapse protection, coherent silk hair strand wake, cursor proximity shimmer, hold magnetic breeze, and double-tap shockwaves).
  - **Choreographed 4-Stage Occasion Intro Curtain (`@react-bits` MCP + 60fps ASCII Centerpieces):** Directly before the portrait reveals (on both fresh uploads and shared `/{slug}` links), an interactive WebGL2 `<ASCIIText />` headline cascades top-to-bottom and holds center stage for `~2.5s` (`Birthday`, `Love You`, `Anniversary`, `Congratulations`, `Thank You`, `Diwali`, `Merry Christmas`, `New Year`, or custom dedications), smoothly docks into a live scaled top bar, fades in a pure-`#000000` 60fps procedural ASCII centerpiece (`FadeContent` wrapping a sculpted flickering 2-tier birthday cake, 3D beating heart, twin anniversary hearts, fireworks burst, lotus & fireflies, clay diya lamp, alpine tree, or silk aurora), and renders an unobstructed `@react-bits/StarBorder` + `ShinyText` **`Reveal Portrait →`** CTA cleanly below (supports `?skip=1` bypass and `Replay Greeting` inside the Controls popover).
  - **Minimal HUD, Controls Popover & Short Links:** Served directly at `/{slug}` (e.g., `/ananya-k7x`) with `308` permanent redirects from legacy `/p/{slug}` links, clickable **M** home mark, Replay button, collapsed Appearance popover (`?t=` palette tint, contrast slider, bloom toggle, `Replay Greeting`, clean cursor- and hover-free PNG snapshot export), and desktop shortcuts (`R`, `Space`, `W`, `B`, `C`, `S`).
- **Backend (`backend/`):** Python FastAPI (`runtime_env.py` single-thread BLAS/OpenCV/TFLite env guards, lazy on-demand imports of `cv2`/`numpy`/`PIL`/`mediapipe` for `<2s` cold boot & `<90 MB` idle RSS, `GZipMiddleware(minimum_size=512, compresslevel=5)`, `X-Process-Time-Ms` timing header, `GET`/`HEAD` `/api/health` with live `bootMs`/`rssMb`/`visionMode`/`modelsReady`) + `engineVersion: 4` vectorized `240×100` / `1024×576` CIE LAB `L*` vision pipeline (`VISION_MODE=auto|lite`, `Image.draft` fast JPEG decode, `MediaPipe` + `<=320px` trimap `GrabCut` person-only segmentation, filmic dark-skin shadow-lift & crease clarity, interior DoG detail, sweet-spot anti-blowout normalization, and bottom-row cleanup in `backend/app/ascii_engine.py`), `psycopg` Neon Postgres connection pooling (`connect_timeout=5`, `prepare_threshold=None`) + 64-entry LRU cache & `ETag` `304` on immutable `?count_view=false` reads (`backend/app/storage.py`) with automatic SQLite dev fallback.

## Project Structure

```text
Living-ASCII-Portrait-main/
├── .agents/mcp_config.json                # Workspace shadcn + @react-bits MCP server config
├── .github/workflows/ci.yml               # CI checks (pytest + frontend typecheck/lint/build)
├── components.json                        # Root @react-bits registry discovery
├── render.yaml                            # Render Free backend deployment blueprint
├── docs/
│   └── demo.gif                           # Looping README preview animation
├── frontend/                              # Next.js App Router + Tailwind v4
│   ├── components.json                    # Frontend shadcn + @react-bits registry config
│   ├── public/logo-mark.svg               # Transparent geometric M monogram
│   ├── app/
│   │   ├── globals.css
│   │   ├── icon.svg                       # Dark-obsidian M favicon
│   │   ├── layout.tsx
│   │   ├── page.tsx                       # Compact single-screen Upload Studio + Unified Loader
│   │   ├── [slug]/page.tsx                # Short root Living ASCII Portrait Viewer
│   │   ├── p/[slug]/page.tsx              # Permanent redirect to /{slug}
│   │   └── api/
│   │       ├── health/route.ts            # Latency-measured cold-start detection proxy
│   │       └── portraits/                 # Same-origin proxy routes to FastAPI backend
│   ├── components/
│   │   ├── AsciiArtPiece.tsx              # 60fps pure-black ASCII cake & 9 occasion centerpieces
│   │   ├── AsciiConversionLoader.tsx      # Unified LetterGlitch + ImageGenerationLoader + 3D ASCII Torus + Pixel Block Wipe
│   │   ├── ASCIIText.tsx                  # Upgraded @react-bits WebGL2 multi-line ASCIIText with drop shader
│   │   ├── AsciiTorusCanvas.tsx           # 3D rotating monochrome ASCII torus
│   │   ├── FadeContent.tsx                # @react-bits-inspired blur/scale entrance wrapper
│   │   ├── FeedbackToast.tsx              # Accessible stacked status/alert toast provider & hook
│   │   ├── GradientASCII.tsx              # @react-bits WebGL2 OKLab GradientASCII horizon backdrop
│   │   ├── LetterGlitch.tsx               # @react-bits WebGL2 LetterGlitch loader backdrop
│   │   ├── LivingAsciiCanvas.tsx          # 60-120fps Retina Sprite Atlas Living ASCII engine
│   │   ├── Navbar.tsx                     # Geometric M brand mark + developer links
│   │   ├── OccasionIntroStage.tsx         # 4-stage choreographed greeting (2.5s text -> dock -> art -> Reveal Portrait)
│   │   ├── PixelBlockReveal.tsx           # Radial multi-wave black tile dissolve
│   │   ├── PortraitViewer.tsx             # Framed viewer + Occasion Intro + Replay + collapsed Appearance HUD + copy pill
│   │   ├── ShinyText.tsx                  # @react-bits/ShinyText-TS-TW sweep component
│   │   ├── StarBorder.tsx                 # @react-bits/StarBorder-TS-TW orbiting glow button
│   │   ├── UploadStudio.tsx               # GradientASCII backdrop + frosted studio + cutout preview + status pill
│   │   └── ui/                            # Aceternity UI components
│   ├── lib/
│   │   ├── cutout-preview.ts              # Fast browser cutout/backdrop preview helper
│   │   ├── image-optimize.ts              # Client-side resize & transparent PNG passthrough optimizer
│   │   ├── occasion-intro.ts              # Smart occasion keyword/custom headline & art resolver
│   │   ├── portrait-form.ts               # Form & slug helpers
│   │   └── portrait-transition.tsx        # Root zero-flash state-machine transition curtain
│   └── types/portrait.ts
└── backend/                               # FastAPI + CIE LAB Vision ASCII Conversion Engine
    ├── app/
    │   ├── main.py                        # /api/health, POST /api/portraits, GET /api/portraits/{slug}
    │   ├── ascii_engine.py                # Vectorized 240x100 CIE LAB / MediaPipe / GrabCut ASCII synthesizer
    │   ├── storage.py                     # Neon Postgres (DATABASE_URL) + SQLite dev fallback
    │   └── schemas.py                     # Request/response validation & short unique slug generation
    ├── models/                            # Bundled MediaPipe landmarker & segmentation models
    ├── schema.sql                         # Neon Postgres schema DDL
    ├── tests/test_backend.py              # Pytest suite (incl. dark-skin shadow-lift & cutout fast paths)
    └── requirements.txt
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

## Security, Privacy & Resilience

- **Temporary Photo Lifecycle:** Uploaded photos are decoded in memory, converted into compact ASCII cell data (`portraitData`), and immediately wiped (`raw_bytes = b""` + `gc.collect()`). Raw photos are never written to disk or object storage — only the generated ASCII JSON and short shareable link (`/{name}-{3-4char}`) persist in Neon Postgres.
- **Upload Guardrails & Rate Limiting:** `POST /api/portraits` enforces a bounded `12 MB` stream read (`MAX_UPLOAD_BYTES + 1`, returning `413` and closing `UploadFile` in `finally`), `25 MP` Pillow decompression-bomb protection (`400`), header byte verification, control-character metadata sanitization, and a sliding-window per-IP rate limiter (`12/min`, `60/hr`, returning `429`).
- **Live `/api/health` Telemetry & Silent Recovery:** Backend `GET`/`HEAD /api/health` returns instant (`<50ms`, non-blocking) live boot & resource telemetry (`status`, `phase: "starting_db" | "loading_models" | "ready"`, `dbReady`, `dbError`, `modelsReady`, `uptimeMs`, `bootMs`, `rssMb`, `visionMode`, `storage`, `vision`, `engineVersion`). Next.js `/api/health` (`GET`/`HEAD`, `5.5s` timeout), `/api/portraits` (`maxDuration = 60`, `56s` timeout, 1 retry on `502/503/504`), and `/api/portraits/[slug]` (`8s` timeout) enforce `AbortController` cleanup and clean JSON fallbacks. During a cold start, the `<LetterGlitch />` loader stays up seamlessly, silently polls `/api/health` every `3s` (up to `75s`), and automatically re-submits the buffered `FormData` with zero popup interruption. Missing or broken routes show dark glassmorphic `not-found.tsx` / `error.tsx` boundaries with recovery actions.
  - **Mobile-First UX & WCAG 2.1 AA Accessibility:** `100dvh` safe-area layout, `>= 44×44px` mobile touch targets, `16px` no-zoom mobile inputs, bottom-anchored mobile controls sheet, semantic `<header>`/`<main>` landmarks, `role="img"` personalized canvas label, `aria-live="polite"` status announcements, `Esc` focus restoration, high-contrast `:focus-visible` outlines, and full `prefers-reduced-motion: reduce` support.
  - **Security Headers & SEO:** Security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`) are enabled across FastAPI and Next.js (`next.config.ts`), paired with `robots.ts` and `sitemap.ts`.

## Keyboard Shortcuts (Viewer)

| Key | Action |
| --- | --- |
| `R` | Replay cinematic materialization & zoom |
| `Space` | Pause / Resume animation |
| `W` | Trigger directional wind gust |
| `B` | Trigger natural eye blink |
| `C` | Copy shareable portrait link |
| `S` | Download clean cursor- & hover-free PNG snapshot |
| `Esc` | Close appearance controls popover |

## Deployment Environment Variables (Vercel + Render + Neon Postgres)

Templates are provided in `backend/.env.example` and `frontend/.env.example` (along with a ready-to-use `render.yaml` Blueprint and `.github/workflows/ci.yml`):

- **Backend (Render Python service via `render.yaml`):**
  - `DATABASE_URL`: Neon Postgres connection string (`postgresql://...`). Initialize tables with `backend/schema.sql` or let `storage.py` create `portraits` automatically on startup.
  - `ALLOWED_ORIGINS`: Optional comma-separated allowed CORS origins (defaults to `*` when unset).
  - `ENABLE_STARTUP_WARMUP`: Set `"0"` (default in `render.yaml`) for `<2s` port bind on Render Free; set `"1"` only on multi-vCPU hosts.
  - `VISION_MODE`: `"auto"` (default: pre-cutout fast-path → MediaPipe → OpenCV fallback) or `"lite"` (pure OpenCV zero-TFLite mode for ultra-low RAM).
  - `RATE_LIMIT_ENABLED`: Enable/disable per-IP rate limiting (`true` by default).
  - **Optional Keep-Alive Monitor:** Point a free monitor (e.g., UptimeRobot or cron-job.org) at `HEAD https://<your-backend>.onrender.com/api/health` every `10–14` minutes to keep Render Free warm with zero body overhead.
- **Frontend (Vercel deploying `frontend/`):**
  - `BACKEND_API_URL`: Public URL of your deployed FastAPI backend service (defaults to `http://127.0.0.1:8000` locally).
  - `NEXT_PUBLIC_SITE_URL`: Canonical public frontend URL for Open Graph metadata and `sitemap.xml`.

## Verification

```bash
# Backend tests
.\backend\.venv\Scripts\python.exe -m pytest backend\tests\test_backend.py -v

# Frontend checks
cd frontend && npm test && npm run typecheck && npm run lint && npm run build
```
