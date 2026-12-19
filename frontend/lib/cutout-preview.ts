export interface CutoutPreviewResult {
  dataUrl: string;
  mode: "alpha" | "dark-bg" | "subject-preview";
  origW: number;
  origH: number;
}

const SKIP_PREVIEW_EXTS = new Set(["heic", "heif", "svg"]);

function loadPreviewImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Preview decode failed"));
    };
    img.src = url;
  });
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Lightweight browser-only cutout preview (<=256px offscreen canvas, zero WASM/downloads).
 * - Preserves transparent alpha cutouts cleanly on pure #000000.
 * - Preserves dark-backdrop portraits natively.
 * - Gently darkens uniform outer borders on regular photos to preview the isolated ASCII look.
 */
export async function generateLiveCutoutPreview(
  file: File,
): Promise<CutoutPreviewResult | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (SKIP_PREVIEW_EXTS.has(ext)) {
    return null;
  }

  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;

  try {
    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        bitmap = null;
      }
    }
    if (!bitmap) {
      imgEl = await loadPreviewImage(file);
    }

    const srcW = bitmap ? bitmap.width : imgEl!.naturalWidth;
    const srcH = bitmap ? bitmap.height : imgEl!.naturalHeight;
    if (srcW <= 0 || srcH <= 0) return null;

    const maxSide = 160;
    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const w = Math.max(16, Math.round(srcW * scale));
    const h = Math.max(16, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage((bitmap ?? imgEl)!, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const px = imgData.data;

    let lowAlphaCount = 0;
    let borderDark = 0;
    let borderCount = 0;
    let borderR = 0;
    let borderG = 0;
    let borderB = 0;
    const total = w * h;
    const pad = Math.min(4, Math.floor(Math.min(w, h) / 6));

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = px[i];
        const g = px[i + 1];
        const b = px[i + 2];
        const a = px[i + 3];
        if (a < 32) lowAlphaCount++;
        const isBorder = y < pad || y >= h - pad || x < pad || x >= w - pad;
        if (isBorder) {
          borderCount++;
          borderR += r;
          borderG += g;
          borderB += b;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (lum < 24) borderDark++;
        }
      }
    }

    const alphaRatio = lowAlphaCount / total;
    if (alphaRatio >= 0.08) {
      // Composite transparent cutout crisply onto #000000
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);
      return { dataUrl: canvas.toDataURL("image/png"), mode: "alpha", origW: srcW, origH: srcH };
    }

    if (borderCount > 0 && borderDark / borderCount >= 0.72) {
      return { dataUrl: canvas.toDataURL("image/png"), mode: "dark-bg", origW: srcW, origH: srcH };
    }

    // Approximate uniform border color removal + gentle radial vignette preview
    const avgR = borderR / Math.max(1, borderCount);
    const avgG = borderG / Math.max(1, borderCount);
    const avgB = borderB / Math.max(1, borderCount);

    for (let y = 0; y < h; y++) {
      const ny = (y - h * 0.48) / (h * 0.56);
      for (let x = 0; x < w; x++) {
        const nx = (x - w * 0.5) / (w * 0.52);
        const i = (y * w + x) * 4;
        const dr = px[i] - avgR;
        const dg = px[i + 1] - avgG;
        const db = px[i + 2] - avgB;
        const dist = Math.hypot(dr, dg, db);
        const r = Math.hypot(nx, ny);
        const colorMask = clamp01((dist - 22) / 38);
        const radialMask = clamp01(1 - Math.max(0, (r - 0.52) / 0.52));
        const mask = Math.max(colorMask * (0.28 + 0.72 * radialMask), radialMask > 0.78 ? 0.92 : 0);
        // Subtle monochrome silver preview tint on #000000
        const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        const shade = Math.round(Math.min(255, lum * mask));
        px[i] = shade;
        px[i + 1] = shade;
        px[i + 2] = Math.min(255, Math.round(shade * 1.03));
        px[i + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return { dataUrl: canvas.toDataURL("image/png"), mode: "subject-preview", origW: srcW, origH: srcH };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
