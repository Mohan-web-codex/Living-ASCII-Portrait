const SKIP_OPTIMIZE_EXTS = new Set(["heic", "heif", "gif", "svg"]);
const SKIP_OPTIMIZE_MIMES = new Set([
  "image/heic",
  "image/heif",
  "image/gif",
  "image/svg+xml",
]);

const MAX_DIMENSION = 1024;
const MAX_PASSTHROUGH_BYTES = 650_000;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image element decode failed"));
    };
    img.src = url;
  });
}

function detectCanvasAlpha(
  source: ImageBitmap | HTMLImageElement,
  sw: number,
  sh: number,
): boolean {
  try {
    const probeW = Math.min(64, Math.max(1, sw));
    const probeH = Math.min(64, Math.max(1, sh));
    const probe = document.createElement("canvas");
    probe.width = probeW;
    probe.height = probeH;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    if (!pctx) return false;
    pctx.clearRect(0, 0, probeW, probeH);
    pctx.drawImage(source, 0, 0, probeW, probeH);
    const data = pctx.getImageData(0, 0, probeW, probeH).data;
    for (let idx = 3; idx < data.length; idx += 4) {
      if (data[idx] < 245) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Downscale oversized uploads cleanly (>1400px or >900KB) and flatten transparent PNG/WEBP
 * cutouts onto pure #000000 black prior to upload. Falls back silently to the original file
 * for unsupported/vector/animated formats or any decode error.
 */
export async function optimizeImageForUpload(file: File): Promise<File> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mime = (file.type || "").toLowerCase();
  if (SKIP_OPTIMIZE_EXTS.has(ext) || SKIP_OPTIMIZE_MIMES.has(mime)) {
    return file;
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
      imgEl = await loadImageElement(file);
    }

    const srcW = bitmap ? bitmap.width : imgEl!.naturalWidth;
    const srcH = bitmap ? bitmap.height : imgEl!.naturalHeight;
    if (srcW <= 0 || srcH <= 0) {
      return file;
    }

    const src = (bitmap ?? imgEl)!;
    const isAlphaCandidate =
      mime === "image/png" ||
      mime === "image/webp" ||
      ext === "png" ||
      ext === "webp";
    const hasAlpha = isAlphaCandidate ? detectCanvasAlpha(src, srcW, srcH) : false;

    const maxSide = Math.max(srcW, srcH);
    const isPng = mime === "image/png" || ext === "png";
    // Pass small PNG cutouts (<=1024px, <=500KB) straight through untouched so alpha transparency stays 100% crisp
    if (isPng && hasAlpha && maxSide <= MAX_DIMENSION && file.size <= 500_000) {
      return file;
    }

    const needsResize = maxSide > MAX_DIMENSION;
    const needsCompress = file.size > MAX_PASSTHROUGH_BYTES;

    if (!needsResize && !needsCompress && !hasAlpha) {
      return file;
    }

    const scale = needsResize ? MAX_DIMENSION / maxSide : 1;
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      return file;
    }

    // Composite cleanly onto pure #000000 so transparent cutouts never pick up white borders
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, outW, outH);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(
        (b) => resolve(b),
        "image/jpeg",
        0.88,
      );
    });
    if (!blob || blob.size === 0) {
      return file;
    }
    // Keep original if already small without alpha flattening and JPEG didn't save space
    if (!hasAlpha && !needsResize && blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "portrait";
    return new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
