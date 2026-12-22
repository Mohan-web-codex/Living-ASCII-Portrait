"use client";

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import type { PortraitData } from "@/types/portrait";

const R_HAIR = 1;
const R_FACE = 2;
const R_EYE_L = 3;
const R_EYE_R = 4;
const R_BINDI = 5;
const R_HAND = 6;
const R_BODY = 7;

const FALL_GLYPHS = [".", ":", ",", ";", "-", "~", "+", "*", "!", "?"];
const LID_SKIN_RAMP = [4, 6, 7, 8, 9, 12, 13, 14, 15]; // ;-~=+*#%@0

// Exact wallpaper.js timeline constants (seconds)
const PHASE1_END = 5.0; // 0-5s: top-to-bottom portrait materialization
const REVEAL_END = 7.0; // 5-7s: 2-second full portrait reveal hold
const ZOOM_END = 10.4; // 7-10.4s: smooth cinematic framed zoom

export type GyroStatus = "unsupported" | "needs-permission" | "active" | "denied";
export type PaletteTheme = "silver" | "cyan" | "amber" | "green";

export interface LivingAsciiHandle {
  replay: () => void;
  triggerGust: () => void;
  triggerBlink: () => void;
  exportPng: (label?: string) => Promise<void>;
}

interface LivingAsciiCanvasProps {
  data: PortraitData;
  gyroEnabled: boolean;
  holdEntrance?: boolean;
  theme?: PaletteTheme;
  contrast?: number;
  glowEnabled?: boolean;
  paused?: boolean;
  ariaLabel?: string;
  onGyroStatusChange?: (status: GyroStatus) => void;
  onFirstPaint?: () => void;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function buildPalette(theme: PaletteTheme, buckets: number): {
  stops: string[];
  glowColor: string;
} {
  const stops: string[] = new Array(buckets);
  for (let i = 0; i < buckets; i++) {
    const t = i / (buckets - 1);
    const v = Math.round(32 + t * 223);
    let r = v;
    let g = v;
    let b = v;
    if (theme === "cyan") {
      r = Math.min(255, Math.round(v * (0.72 + 0.16 * t)));
      g = Math.min(255, Math.round(v * (0.94 + 0.06 * t)));
      b = Math.min(255, Math.round(v * 1.04 + (t > 0.5 ? (t - 0.5) * 18 : 0)));
    } else if (theme === "amber") {
      r = Math.min(255, Math.round(v * 1.04 + (t > 0.55 ? (t - 0.55) * 16 : 0)));
      g = Math.min(255, Math.round(v * (0.83 + 0.12 * t)));
      b = Math.min(255, Math.round(v * (0.58 + 0.24 * t)));
    } else if (theme === "green") {
      r = Math.min(255, Math.round(v * (0.64 + 0.22 * t)));
      g = Math.min(255, Math.round(v * 1.03 + (t > 0.55 ? (t - 0.55) * 14 : 0)));
      b = Math.min(255, Math.round(v * (0.74 + 0.16 * t)));
    } else {
      r = Math.min(255, Math.round(v * (0.97 + 0.03 * t)));
      g = Math.min(255, Math.round(v * (0.985 + 0.015 * t)));
      b = Math.min(255, Math.round(v + (t > 0.65 ? (t - 0.65) * 10 : 0)));
    }
    stops[i] = `rgb(${r},${g},${b})`;
  }

  const glowColor =
    theme === "cyan"
      ? "rgba(186, 240, 255, 0.88)"
      : theme === "amber"
        ? "rgba(255, 224, 176, 0.86)"
        : theme === "green"
          ? "rgba(190, 255, 212, 0.86)"
          : "rgba(236, 244, 255, 0.86)";

  return { stops, glowColor };
}

/**
 * Defensive sanitizer for legacy pre-v3 Neon Postgres rows:
 * - Softens over-saturated idx >= 16 walls if >25% of cells clipped
 * - Strips unsupported bottom-3-row horizontal leak streaks outside torso envelope
 */
function sanitizePortraitCells(data: PortraitData): number[][] {
  const raw = data.cells ?? [];
  if (data.engineVersion && data.engineVersion >= 3) {
    return raw;
  }
  const cols = data.cols || 220;
  const rows = data.rows || 92;
  const rampLen = (data.ramp || " .,:;-~=+*!?#%@08&$").length;

  let top3Count = 0;
  const occ: Uint8Array = new Uint8Array(rows * cols);
  let refMinC = cols - 1;
  let refMaxC = 0;
  let refCount = 0;
  const refR0 = Math.max(0, rows - 14);
  const refR1 = Math.max(refR0 + 1, rows - 3);

  for (let i = 0; i < raw.length; i++) {
    const cell = raw[i];
    const c = cell[0] ?? 0;
    const r = cell[1] ?? 0;
    const idx = cell[2] ?? 0;
    if (idx >= rampLen - 3) top3Count++;
    if (c >= 0 && c < cols && r >= 0 && r < rows) {
      occ[r * cols + c] = 1;
      if (r >= refR0 && r < refR1) {
        if (c < refMinC) refMinC = c;
        if (c > refMaxC) refMaxC = c;
        refCount++;
      }
    }
  }

  const hasEnv = refCount >= 10;
  const envMin = hasEnv ? refMinC - 3 : 0;
  const envMax = hasEnv ? refMaxC + 3 : cols - 1;

  for (let r = Math.max(2, rows - 3); r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!occ[r * cols + c]) continue;
      if (hasEnv && (c < envMin || c > envMax)) {
        occ[r * cols + c] = 0;
        continue;
      }
      const cLo = Math.max(0, c - 1);
      const cHi = Math.min(cols - 1, c + 1);
      let supported = false;
      for (let nc = cLo; nc <= cHi; nc++) {
        if (occ[(r - 1) * cols + nc] || occ[(r - 2) * cols + nc]) {
          supported = true;
          break;
        }
      }
      if (!supported) occ[r * cols + c] = 0;
    }
  }

  const softenExposure = raw.length > 0 && top3Count / raw.length > 0.25;
  const cleaned: number[][] = [];
  for (let i = 0; i < raw.length; i++) {
    const cell = raw[i];
    const c = cell[0] ?? 0;
    const r = cell[1] ?? 0;
    if (c >= 0 && c < cols && r >= 0 && r < rows && !occ[r * cols + c]) {
      continue;
    }
    if (!softenExposure) {
      cleaned.push(cell);
      continue;
    }
    const copy = cell.slice();
    const idx = copy[2] ?? 0;
    const lum = copy[3] ?? 0;
    if (idx > 0) {
      const t = idx / Math.max(1, rampLen - 1);
      const remapped = Math.round(Math.pow(t, 1.24) * (rampLen - 1));
      copy[2] = clamp(remapped, 1, rampLen - 1);
      copy[3] = clamp(Math.round(lum * (0.85 + 0.15 * t)), 36, 255);
    }
    cleaned.push(copy);
  }
  return cleaned;
}

export const LivingAsciiCanvas = forwardRef<
  LivingAsciiHandle,
  LivingAsciiCanvasProps
>(function LivingAsciiCanvas(
  {
    data,
    gyroEnabled,
    holdEntrance = false,
    theme = "silver",
    contrast = 1.0,
    glowEnabled = true,
    paused = false,
    ariaLabel = "Interactive Living ASCII Portrait",
    onGyroStatusChange,
    onFirstPaint,
  },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gyroEnabledRef = useRef(gyroEnabled);
  const holdEntranceRef = useRef(holdEntrance);
  const themeRef = useRef<PaletteTheme>(theme);
  const contrastRef = useRef(contrast);
  const glowEnabledRef = useRef(glowEnabled);
  const pausedRef = useRef(paused);

  const onGyroStatusRef = useRef(onGyroStatusChange);
  const onFirstPaintRef = useRef(onFirstPaint);

  const entranceTriggerRef = useRef<(() => void) | null>(null);
  const manualGustTriggerRef = useRef<(() => void) | null>(null);
  const manualBlinkTriggerRef = useRef<(() => void) | null>(null);
  const renderCleanSnapshotRef = useRef<(() => HTMLCanvasElement | null) | null>(
    null,
  );
  const clearCursorTriggerRef = useRef<(() => void) | null>(null);
  const pausedToggleAtRef = useRef<number | null>(null);
  const pausedAccumMsRef = useRef<number>(0);

  const gyroAutoRef = useRef(false);
  const gyroRef = useRef({
    active: false,
    baseBeta: null as number | null,
    gazeX: 0,
    gazeY: 0,
  });

  useEffect(() => {
    gyroEnabledRef.current = gyroEnabled;
  }, [gyroEnabled]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    contrastRef.current = clamp(contrast, 0.75, 1.35);
  }, [contrast]);

  useEffect(() => {
    glowEnabledRef.current = glowEnabled;
  }, [glowEnabled]);

  useEffect(() => {
    const prev = pausedRef.current;
    pausedRef.current = paused;
    if (!prev && paused) {
      pausedToggleAtRef.current = performance.now();
    } else if (prev && !paused && pausedToggleAtRef.current !== null) {
      pausedAccumMsRef.current += performance.now() - pausedToggleAtRef.current;
      pausedToggleAtRef.current = null;
    }
  }, [paused]);

  useEffect(() => {
    onGyroStatusRef.current = onGyroStatusChange;
  }, [onGyroStatusChange]);

  useEffect(() => {
    onFirstPaintRef.current = onFirstPaint;
  }, [onFirstPaint]);

  useEffect(() => {
    const wasHolding = holdEntranceRef.current;
    holdEntranceRef.current = holdEntrance;
    if (wasHolding && !holdEntrance) {
      entranceTriggerRef.current?.();
    }
  }, [holdEntrance]);

  useImperativeHandle(
    ref,
    () => ({
      replay() {
        pausedAccumMsRef.current = 0;
        pausedToggleAtRef.current = null;
        entranceTriggerRef.current?.();
      },
      triggerGust() {
        manualGustTriggerRef.current?.();
      },
      triggerBlink() {
        manualBlinkTriggerRef.current?.();
      },
      async exportPng(label?: string) {
        // Clear any live cursor/hover interaction and render an undisturbed settled frame offscreen
        clearCursorTriggerRef.current?.();
        const outCanvas = renderCleanSnapshotRef.current?.();
        if (!outCanvas) return;

        const octx = outCanvas.getContext("2d", { alpha: false });
        if (!octx) return;

        // Subtle geometric M emblem & Living ASCII caption in bottom-right corner of snapshot
        const scalePx = Math.max(1, outCanvas.width / Math.max(1, window.innerWidth));
        const pad = Math.round(18 * scalePx);
        const markH = Math.round(16 * scalePx);
        const markW = Math.round(markH * (98 / 60));
        const mx = outCanvas.width - pad - markW;
        const my = outCanvas.height - pad - markH;

        octx.save();
        octx.globalAlpha = 0.52;
        octx.fillStyle = "#d8e0e8";
        octx.translate(mx, my);
        octx.scale(markW / 98, markH / 60);
        const drawPoly = (pts: Array<[number, number]>) => {
          octx.beginPath();
          octx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i][0], pts[i][1]);
          octx.closePath();
          octx.fill();
        };
        drawPoly([
          [0, 60],
          [0, 17],
          [17, 0],
          [48, 0],
        ]);
        drawPoly([
          [53, 0],
          [98, 0],
          [47, 60],
          [18, 60],
          [18, 39],
          [46, 8],
          [46, 22],
          [66, 0],
        ]);
        drawPoly([
          [98, 5],
          [98, 60],
          [68, 60],
          [68, 41],
        ]);
        octx.restore();

        const safeSlug = (label || "portrait")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "") || "portrait";

        const blob = await new Promise<Blob | null>((resolve) =>
          outCanvas.toBlob((b) => resolve(b), "image/png"),
        );
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${safeSlug}-living-ascii.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    }),
    [],
  );

  useEffect(() => {
    if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) {
      onGyroStatusRef.current?.("unsupported");
      return;
    }

    const onDeviceOrientation = (e: DeviceOrientationEvent) => {
      if (e.gamma == null || e.beta == null) return;
      const g = gyroRef.current;
      if (!g.active) {
        g.active = true;
        g.baseBeta = e.beta;
        onGyroStatusRef.current?.("active");
      }
      const refBeta = g.baseBeta ?? 45;
      const dGamma = clamp(e.gamma, -35, 35) / 35;
      const dBeta = clamp(e.beta - refBeta, -28, 28) / 28;
      g.gazeX = dGamma * 0.26;
      g.gazeY = dBeta * 0.16;
    };

    const DevOrient = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    const isTouchDevice =
      window.matchMedia("(pointer: coarse)").matches ||
      navigator.maxTouchPoints > 0;

    let listening = false;
    if (typeof DevOrient.requestPermission === "function") {
      if (gyroEnabled) {
        window.addEventListener("deviceorientation", onDeviceOrientation);
        listening = true;
      } else if (isTouchDevice) {
        onGyroStatusRef.current?.("needs-permission");
      } else {
        onGyroStatusRef.current?.("unsupported");
      }
    } else {
      gyroAutoRef.current = true;
      window.addEventListener("deviceorientation", onDeviceOrientation);
      listening = true;
    }

    return () => {
      if (listening) {
        window.removeEventListener("deviceorientation", onDeviceOrientation);
      }
    };
  }, [gyroEnabled]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data || !data.cells?.length) return;

    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) return;

    let active = true;
    const glowCanvas = document.createElement("canvas");
    const glowCtx = glowCanvas.getContext("2d", { alpha: true });
    const glowCanvas2 = document.createElement("canvas");
    const glowCtx2 = glowCanvas2.getContext("2d", { alpha: true });
    const atlasCanvas = document.createElement("canvas");
    const atlasCtx = atlasCanvas.getContext("2d", { alpha: true });

    const COLS = data.cols || 220;
    const ROWS = data.rows || 92;
    const SRC_W = data.srcW || 1024;
    const SRC_H = data.srcH || 576;
    const CELL_W = SRC_W / COLS;
    const CELL_H = SRC_H / ROWS;
    const RAMP = data.ramp || " .,:;-~=+*!?#%@08&$";
    const RAMP_LEN = RAMP.length;
    const fallRampIndices = FALL_GLYPHS.map((ch) => {
      const idx = RAMP.indexOf(ch);
      return idx >= 0 ? idx : 1;
    });

    const FACE_CX = (data.faceCenter?.[0] ?? 0.5) * SRC_W;
    const FACE_CY = (data.faceCenter?.[1] ?? 0.39) * SRC_H;
    const leftEye = data.eyes.left;
    const rightEye = data.eyes.right;
    const LEFT_EYE_X = leftEye.cx * SRC_W;
    const LEFT_EYE_Y = leftEye.cy * SRC_H;
    const RIGHT_EYE_X = rightEye.cx * SRC_W;
    const RIGHT_EYE_Y = rightEye.cy * SRC_H;
    const leftTilt = leftEye.tilt ?? 0;
    const rightTilt = rightEye.tilt ?? 0;
    const avgTilt = (leftTilt + rightTilt) * 0.5;
    const cosAT = Math.cos(avgTilt);
    const sinAT = Math.sin(avgTilt);

    const leftRestU =
      leftEye.restU !== undefined
        ? clamp(leftEye.restU, -0.35, 0.35)
        : leftEye.irisCx !== undefined
          ? clamp(
              (leftEye.irisCx - leftEye.cx) / Math.max(leftEye.rx, 1e-4),
              -0.35,
              0.35,
            )
          : -0.05;
    const leftRestV =
      leftEye.restV !== undefined
        ? clamp(leftEye.restV, -0.35, 0.35)
        : leftEye.irisCy !== undefined
          ? clamp(
              (leftEye.irisCy - leftEye.cy) / Math.max(leftEye.ry, 1e-4),
              -0.35,
              0.35,
            )
          : -0.04;
    const rightRestU =
      rightEye.restU !== undefined
        ? clamp(rightEye.restU, -0.35, 0.35)
        : rightEye.irisCx !== undefined
          ? clamp(
              (rightEye.irisCx - rightEye.cx) / Math.max(rightEye.rx, 1e-4),
              -0.35,
              0.35,
            )
          : -0.05;
    const rightRestV =
      rightEye.restV !== undefined
        ? clamp(rightEye.restV, -0.35, 0.35)
        : rightEye.irisCy !== undefined
          ? clamp(
              (rightEye.irisCy - rightEye.cy) / Math.max(rightEye.ry, 1e-4),
              -0.35,
              0.35,
            )
          : -0.04;

    const BUCKETS = 16;
    const PALETTE_THEMES: Record<
      PaletteTheme,
      { stops: string[]; glowColor: string }
    > = {
      silver: buildPalette("silver", BUCKETS),
      cyan: buildPalette("cyan", BUCKETS),
      amber: buildPalette("amber", BUCKETS),
      green: buildPalette("green", BUCKETS),
    };

    // Defensive sanitizer handles both v3 records and pre-v3 Neon rows seamlessly
    const rawCells = sanitizePortraitCells(data);
    const N = rawCells.length;

    const baseX = new Float32Array(N);
    const baseY = new Float32Array(N);
    const baseIdx = new Uint8Array(N);
    const baseLum = new Uint8Array(N);
    const regionArr = new Uint8Array(N);
    const hairWeight = new Float32Array(N);
    const hairStrand = new Uint8Array(N);
    const hairZone = new Uint8Array(N);
    const eyeU = new Float32Array(N);
    const eyeV = new Float32Array(N);
    const isHairEdge = new Uint8Array(N);

    const seedA = new Float32Array(N);
    const seedB = new Float32Array(N);
    const seedC = new Float32Array(N);

    const spawnTime = new Float32Array(N);
    const lockTime = new Float32Array(N);
    const fallStartY = new Float32Array(N);
    const fallDriftX = new Float32Array(N);
    const floatHold = new Float32Array(N);

    const curOffX = new Float32Array(N);
    const curOffY = new Float32Array(N);
    const curVelX = new Float32Array(N);
    const curVelY = new Float32Array(N);

    const hairEdgeIndices: number[] = [];
    const leftEyeLums: number[] = [];
    const rightEyeLums: number[] = [];

    let boxMinX = SRC_W;
    let boxMaxX = 0;
    let boxMinY = SRC_H;
    let boxMaxY = 0;
    let eyeCellCount = 0;

    for (let i = 0; i < N; i++) {
      const cell = rawCells[i];
      const col = cell[0] ?? 0;
      const row = cell[1] ?? 0;
      const idx = cell[2] ?? 0;
      const lum = cell[3] ?? 0;
      const reg = cell[4] ?? R_FACE;
      const hw = (cell[5] ?? 0) / 100;
      const hs = cell[6] ?? 0;
      const hz = cell[7] ?? 0;
      const uOrEdge = cell[8] ?? 0;
      const vInt = cell[9] ?? 0;

      const cx = (col + 0.5) * CELL_W;
      const cy = (row + 0.5) * CELL_H;
      baseX[i] = cx;
      baseY[i] = cy;
      baseIdx[i] = idx;
      baseLum[i] = lum;
      regionArr[i] = reg;
      hairWeight[i] = hw;
      hairStrand[i] = hs;
      hairZone[i] = hz;

      if (col * CELL_W < boxMinX) boxMinX = col * CELL_W;
      if ((col + 1) * CELL_W > boxMaxX) boxMaxX = (col + 1) * CELL_W;
      if (row * CELL_H < boxMinY) boxMinY = row * CELL_H;
      if ((row + 1) * CELL_H > boxMaxY) boxMaxY = (row + 1) * CELL_H;

      if (reg === R_EYE_L || reg === R_EYE_R) {
        eyeCellCount++;
        eyeU[i] = uOrEdge / 100;
        eyeV[i] = vInt / 100;
        if (lum > 70) {
          if (reg === R_EYE_L) leftEyeLums.push(lum);
          else rightEyeLums.push(lum);
        }
      } else if (reg === R_HAIR && uOrEdge === 1) {
        isHairEdge[i] = 1;
        hairEdgeIndices.push(i);
      }

      const r1 = hash01(i * 1.13 + row * 7.3 + col * 3.1);
      const r2 = hash01(i * 2.71 + col * 11.9 + row * 1.7);
      const r3 = hash01(i * 4.37 + row * 5.9 + col * 13.3);
      seedA[i] = r1;
      seedB[i] = r2;
      seedC[i] = r3;

      const rowFrac = row / Math.max(1, ROWS - 1);
      const colWave =
        Math.sin(col * 0.075 + row * 0.04) * 0.14 + (r1 - 0.5) * 0.24;
      const targetT = 0.58 + rowFrac * 4.05 + colWave;
      const fallDur = 0.58 + r2 * 0.68;

      lockTime[i] = clamp(targetT, 0.35, PHASE1_END - 0.06);
      spawnTime[i] = Math.max(0.02, lockTime[i] - fallDur);
      fallStartY[i] = -(115 + r3 * 225 + (1 - rowFrac) * 55);
      fallDriftX[i] = (r1 - 0.5) * 56;
      floatHold[i] = r3 > 0.76 ? 0.14 + (r3 - 0.76) * 0.72 : 0;
    }

    if (boxMaxX <= boxMinX || boxMaxY <= boxMinY) {
      const b = data.subjectBounds ?? [0.12, 0.04, 0.88, 1.0];
      boxMinX = b[0] * SRC_W;
      boxMinY = b[1] * SRC_H;
      boxMaxX = b[2] * SRC_W;
      boxMaxY = b[3] * SRC_H;
    }

    const subLeft = boxMinX;
    const subTop = boxMinY;
    const subRight = boxMaxX;
    const subBottom = boxMaxY;
    const subW = Math.max(SRC_W * 0.28, subRight - subLeft);
    const subH = Math.max(SRC_H * 0.35, subBottom - subTop);
    const subCx = (subLeft + subRight) * 0.5;
    const subCy = (subTop + subBottom) * 0.5;
    const faceBoxW = (data.faceBox?.w ?? 0.19) * SRC_W;
    const hasEyes = data.hasEyes !== false && eyeCellCount > 0;

    const pickScleraLum = (samples: number[]): number => {
      if (samples.length === 0) return 152;
      samples.sort((a, b) => a - b);
      const p75 =
        samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.75))];
      return clamp(p75, 112, 198);
    };
    const leftScleraLum = pickScleraLum(leftEyeLums);
    const rightScleraLum = pickScleraLum(rightEyeLums);

    // Coherent per-strand air-wake accumulator (0..15) so adjacent hair strands part like silk
    const strandWakeX = new Float32Array(16);
    const strandWakeY = new Float32Array(16);

    const bucketChar = Array.from({ length: BUCKETS }, () => new Uint8Array(N));
    const bucketX = Array.from({ length: BUCKETS }, () => new Float32Array(N));
    const bucketY = Array.from({ length: BUCKETS }, () => new Float32Array(N));
    const bucketCnt = new Int32Array(BUCKETS);

    // Single-glyph luminance-dip swap state (strictly 1 char/cell, zero overlaps)
    const curDisplayIdx = new Uint8Array(baseIdx);
    const pendingSwapIdx = new Int16Array(N);
    pendingSwapIdx.fill(-1);
    const dipTimer = new Float32Array(N);

    // Offscreen Glyph Sprite Atlas state (pre-baked once per theme/resize at max zoom resolution)
    let atlasFontSize = 0;
    let atlasScale = 1;
    let atlasDpr = 0;
    let atlasTheme: PaletteTheme | null = null;
    let atlasSlotW = 0;
    let atlasSlotH = 0;
    let atlasSlotPxW = 0;
    let atlasSlotPxH = 0;
    let atlasReady = false;
    let atlasRebuildCount = 0;

    const vignetteCanvas = document.createElement("canvas");
    const vignetteCtx = vignetteCanvas.getContext("2d", { alpha: true });

    const rebuildAtlas = (
      fontSize: number,
      targetScale: number,
      curDpr: number,
      curTheme: PaletteTheme,
    ) => {
      if (!atlasCtx) return;
      const slotW = Math.max(8, Math.ceil(fontSize * 1.55));
      const slotH = Math.max(8, Math.ceil(fontSize * 1.55));
      const slotPxW = Math.max(8, Math.ceil(slotW * curDpr));
      const slotPxH = Math.max(8, Math.ceil(slotH * curDpr));

      atlasCanvas.width = RAMP_LEN * slotPxW;
      atlasCanvas.height = BUCKETS * slotPxH;

      atlasCtx.setTransform(curDpr, 0, 0, curDpr, 0, 0);
      atlasCtx.clearRect(0, 0, RAMP_LEN * slotW, BUCKETS * slotH);
      atlasCtx.font = `500 ${fontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace`;
      atlasCtx.textAlign = "center";
      atlasCtx.textBaseline = "middle";

      const stops = PALETTE_THEMES[curTheme].stops;
      for (let b = 0; b < BUCKETS; b++) {
        atlasCtx.fillStyle = stops[b];
        const cy = b * slotH + slotH * 0.5;
        for (let r = 1; r < RAMP_LEN; r++) {
          atlasCtx.fillText(RAMP[r], r * slotW + slotW * 0.5, cy);
        }
      }

      atlasFontSize = fontSize;
      atlasScale = Math.max(0.1, targetScale);
      atlasDpr = curDpr;
      atlasTheme = curTheme;
      atlasSlotW = slotW;
      atlasSlotH = slotH;
      atlasSlotPxW = slotPxW;
      atlasSlotPxH = slotPxH;
      atlasReady = true;
      atlasRebuildCount++;
    };

    // =========================================================================
    // 1. FRAMED CAMERA SYSTEM (Clean #000000 Border Margin on All 4 Sides)
    // =========================================================================
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, vw < 640 ? 1.5 : 2);

    const camera = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      baseScale: 1,
      zoomTargetScale: 1,
      baseOffsetX: 0,
      baseOffsetY: 0,
      zoomProgress: 0,
      zoomVel: 0,

      resize(heightOnlyUrlBar = false) {
        vw = window.innerWidth;
        vh = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, vw < 640 ? 1.5 : 2);

        canvas.width = Math.round(vw * dpr);
        canvas.height = Math.round(vh * dpr);
        canvas.style.width = `${vw}px`;
        canvas.style.height = `${vh}px`;

        const bloomScale = vw < 640 ? 0.16 : 0.2;
        glowCanvas.width = Math.max(1, Math.round(vw * bloomScale));
        glowCanvas.height = Math.max(1, Math.round(vh * bloomScale));
        glowCanvas2.width = Math.max(1, Math.round(vw * 0.11));
        glowCanvas2.height = Math.max(1, Math.round(vh * 0.11));

        vignetteCanvas.width = Math.max(1, vw);
        vignetteCanvas.height = Math.max(1, vh);
        if (vignetteCtx) {
          vignetteCtx.clearRect(0, 0, vw, vh);
          const rad = Math.max(vw, vh) * 0.72;
          const vig = vignetteCtx.createRadialGradient(
            vw * 0.5,
            vh * 0.5,
            rad * 0.62,
            vw * 0.5,
            vh * 0.5,
            rad,
          );
          vig.addColorStop(0, "rgba(0,0,0,0)");
          vig.addColorStop(1, "rgba(0,0,0,0.42)");
          vignetteCtx.fillStyle = vig;
          vignetteCtx.fillRect(0, 0, vw, vh);
        }

        if (heightOnlyUrlBar && atlasReady) {
          // Keep pre-baked atlas intact and preserve current zoom framing during mobile URL-bar collapse
          return;
        }

        const aspect = vw / Math.max(1, vh);
        const isMobile = aspect < 1.0;
        if (aspect >= 1.28) {
          // Desktop: fit active cell bbox inside 82% x 82% for balanced ~9% black frame margin
          this.baseScale = Math.min((vw * 0.82) / subW, (vh * 0.82) / subH);
        } else {
          // Mobile / portrait: fit inside 88% width x 78% height for clean margins
          this.baseScale = Math.min((vw * 0.88) / subW, (vh * 0.78) / subH);
        }

        const desiredCloseHeight = 445;
        const desiredCloseWidth = isMobile
          ? Math.max(360, faceBoxW * 2.25)
          : 620;
        const closeScale = Math.min(
          vh / desiredCloseHeight,
          vw / desiredCloseWidth,
        );
        const minZoomMult = isMobile ? 1.16 : 1.24;
        const maxZoomMult = isMobile ? 1.30 : 1.46;
        let zTarget = Math.max(
          this.baseScale * minZoomMult,
          Math.min(this.baseScale * maxZoomMult, closeScale),
        );
        if (isMobile) {
          const maxFitMobile = Math.min((vw * 0.88) / subW, (vh * 0.82) / subH);
          zTarget = Math.max(
            this.baseScale * 1.08,
            Math.min(zTarget, maxFitMobile),
          );
        }
        this.zoomTargetScale = zTarget;
        this.baseOffsetX = vw * 0.5 - subCx * this.baseScale;
        this.baseOffsetY = vh * 0.5 - subCy * this.baseScale;
        atlasReady = false;
      },

      update(elapsed: number, dt = 0.016) {
        const prevScale = this.scale;
        const zp = smootherstep(REVEAL_END, ZOOM_END, elapsed);
        this.zoomProgress = zp;

        const targetScale = this.zoomTargetScale;
        const postZoom = smoothstep(ZOOM_END, ZOOM_END + 2.5, elapsed);
        const breathOmega = (Math.PI * 2) / 4.8;
        const breathWave =
          0.65 * Math.sin((elapsed - ZOOM_END) * breathOmega) +
          0.25 * Math.sin(2 * (elapsed - ZOOM_END) * breathOmega - 0.6);
        const breathZoom = postZoom * (breathWave * 0.0035);
        const breathPanX =
          postZoom * (Math.sin((elapsed - ZOOM_END) * 0.23) * 2.6);
        const breathPanY =
          postZoom * (breathWave * 1.9);

        const focusBaseX = hasEyes ? FACE_CX : subCx;
        const focusBaseY = hasEyes ? FACE_CY + 6 : subTop + subH * 0.38;
        const focusX = focusBaseX + breathPanX;
        const focusY = focusBaseY + breathPanY;

        const curScale = this.baseScale + (targetScale - this.baseScale) * zp;
        const finalScale = curScale * (1 + breathZoom);

        let closeOffsetX = vw * 0.5 - focusX * finalScale;
        let closeOffsetY = vh * 0.5 - focusY * finalScale;

        // Enforce clean >= 6-8% border clearance on crown/sides/chin after zoom
        const minTopClear = vh * 0.08;
        const minSideClear = vw * 0.06;
        const crownScreenY = closeOffsetY + subTop * finalScale;
        if (crownScreenY < minTopClear) {
          closeOffsetY += Math.min(vh * 0.09, minTopClear - crownScreenY);
        }
        const leftScreenX = closeOffsetX + subLeft * finalScale;
        const rightScreenX = closeOffsetX + subRight * finalScale;
        if (leftScreenX < minSideClear && rightScreenX > vw - minSideClear) {
          closeOffsetX = vw * 0.5 - subCx * finalScale;
        }

        this.scale = finalScale;
        this.zoomVel = dt > 0 ? (finalScale - prevScale) / dt : 0;
        this.offsetX =
          this.baseOffsetX + (closeOffsetX - this.baseOffsetX) * zp;
        this.offsetY =
          this.baseOffsetY + (closeOffsetY - this.baseOffsetY) * zp;

        canvas.dataset.zoom = (
          finalScale / Math.max(this.baseScale, 1e-4)
        ).toFixed(3);
        canvas.dataset.scale = this.scale.toFixed(4);
        canvas.dataset.zoomProgress = zp.toFixed(3);
      },

      screenToPortraitX(sx: number) {
        return (sx - this.offsetX) / this.scale;
      },

      screenToPortraitY(sy: number) {
        return (sy - this.offsetY) / this.scale;
      },
    };

    // =========================================================================
    // 2. FALLING AMBIENT DIGITAL DUST (135 particles, flat TypedArrays)
    // =========================================================================
    const dustXMin = Math.max(0, subLeft - 45);
    const dustSpan = Math.max(240, Math.min(SRC_W, subRight + 45) - dustXMin);
    const INTRO_PARTICLES = 135;
    const introX = new Float32Array(INTRO_PARTICLES);
    const introY = new Float32Array(INTRO_PARTICLES);
    const introSpeed = new Float32Array(INTRO_PARTICLES);
    const introSwayAmp = new Float32Array(INTRO_PARTICLES);
    const introSwayFreq = new Float32Array(INTRO_PARTICLES);
    const introPhase = new Float32Array(INTRO_PARTICLES);
    const introGlyphIdx = new Uint8Array(INTRO_PARTICLES);
    const introLum = new Uint8Array(INTRO_PARTICLES);
    for (let k = 0; k < INTRO_PARTICLES; k++) {
      introX[k] = dustXMin + hash01(k * 9.1) * dustSpan;
      introY[k] = -hash01(k * 5.7) * 380;
      introSpeed[k] = 90 + hash01(k * 3.3) * 155;
      introSwayAmp[k] = 3 + hash01(k * 7.9) * 8;
      introSwayFreq[k] = 1.2 + hash01(k * 2.1) * 1.8;
      introPhase[k] = hash01(k * 13.7) * Math.PI * 2;
      introGlyphIdx[k] = 1 + Math.floor(hash01(k * 17.3) * 5);
      introLum[k] = 75 + Math.floor(hash01(k * 19.1) * 115);
    }

    // =========================================================================
    // 3. LAYER 1: CONTINUOUS FLOWING HAIR + AUTONOMOUS GUSTS + STRAY PARTICLES
    // =========================================================================
    const STRAY_COUNT = 54;
    const strayParticles: Array<{
      homeIdx: number;
      phase: number;
      period: number;
      driftX: number;
      driftY: number;
      curlFreq: number;
      glyphIdx: number;
    }> = [];
    if (hairEdgeIndices.length > 0) {
      for (let k = 0; k < STRAY_COUNT; k++) {
        const homeIdx =
          hairEdgeIndices[
            Math.floor(hash01(k * 11.7 + 3.1) * hairEdgeIndices.length)
          ];
        strayParticles.push({
          homeIdx,
          phase: hash01(k * 6.3 + 1.9) * 14.0,
          period: 4.8 + hash01(k * 8.9) * 4.4,
          driftX:
            (baseX[homeIdx] < FACE_CX ? -1 : 1) *
            (16 + hash01(k * 4.7) * 38),
          driftY: -8 + hash01(k * 15.1) * 34,
          curlFreq: 1.4 + hash01(k * 3.9) * 1.6,
          glyphIdx: 1 + Math.floor(hash01(k * 19.3) * 6),
        });
      }
    }

    let autoGustProgress = 1; // >= 1 means inactive
    let autoGustDir = 1;
    let nextAutoGustIn = 8.5;

    const triggerGustPulse = (dir = Math.random() < 0.5 ? 1 : -1) => {
      autoGustProgress = 0;
      autoGustDir = dir;
    };
    manualGustTriggerRef.current = () => triggerGustPulse(1);

    function computeWindState(t: number, gustRibbon: number) {
      const gust =
        0.72 +
        0.28 * Math.sin(t * 0.41) +
        0.18 * Math.sin(t * 0.73 + 1.4) +
        0.12 * Math.cos(t * 0.19 - 0.8) +
        gustRibbon * 0.58;
      const crossDraft =
        Math.sin(t * 0.31) * 0.42 +
        Math.cos(t * 0.53 + 1.1) * 0.24 +
        gustRibbon * autoGustDir * 0.75;
      return { gust, crossDraft };
    }

    // =========================================================================
    // 4. LAYER 5: INTERACTIVE CURSOR/TOUCH + HOLD BREEZE + DOUBLE-TAP RIPPLES
    // =========================================================================
    interface Ripple {
      x: number;
      y: number;
      radius: number;
      maxRadius: number;
      strength: number;
      age: number;
      life: number;
    }
    const ripples: Ripple[] = [];
    const MAX_RIPPLES = 8;
    const rMinX = new Float32Array(MAX_RIPPLES);
    const rMaxX = new Float32Array(MAX_RIPPLES);
    const rMinY = new Float32Array(MAX_RIPPLES);
    const rMaxY = new Float32Array(MAX_RIPPLES);
    const rInnerSq = new Float32Array(MAX_RIPPLES);
    const rOuterSq = new Float32Array(MAX_RIPPLES);

    const cursor = {
      active: false,
      pressing: false,
      pressDur: 0,
      isTouch: false,
      presence: 0,
      sx: -9999,
      sy: -9999,
      smoothSx: -9999,
      smoothSy: -9999,
      px: -9999,
      py: -9999,
      prevPx: -9999,
      prevPy: -9999,
      vx: 0,
      vy: 0,
      speed: 0,
      idleTime: 99,
      rippleCooldown: 0,

      onMove(clientX: number, clientY: number, isTouch = false) {
        this.active = true;
        this.isTouch = isTouch;
        this.sx = clientX;
        this.sy = clientY;
        if (this.smoothSx < -5000) {
          this.smoothSx = clientX;
          this.smoothSy = clientY;
        }
        this.idleTime = 0;
      },

      onPressStart(clientX: number, clientY: number, isTouch = false) {
        this.pressing = true;
        this.pressDur = 0;
        this.onMove(clientX, clientY, isTouch);
      },

      onPressEnd(isTouch = false) {
        this.pressing = false;
        this.pressDur = 0;
        if (isTouch) {
          this.onLeave(true);
        }
      },

      onLeave(keepTouchMomentum = false) {
        this.active = false;
        this.pressing = false;
        this.pressDur = 0;
        this.isTouch = false;
        if (!keepTouchMomentum) {
          this.vx *= 0.45;
          this.vy *= 0.45;
          this.speed = Math.hypot(this.vx, this.vy);
        }
      },

      update(dt: number) {
        this.idleTime += dt;
        this.rippleCooldown = Math.max(0, this.rippleCooldown - dt);
        if (this.pressing) {
          this.pressDur += dt;
          this.idleTime = 0;
        }

        if (this.active) {
          this.presence = Math.min(1, this.presence + dt / 0.11);
          const posFilter = 1 - Math.exp(-dt * 22.0);
          this.smoothSx += (this.sx - this.smoothSx) * posFilter;
          this.smoothSy += (this.sy - this.smoothSy) * posFilter;

          const targetPx = camera.screenToPortraitX(this.smoothSx);
          const targetPy = camera.screenToPortraitY(this.smoothSy);
          if (this.px < -5000) {
            this.px = targetPx;
            this.py = targetPy;
            this.prevPx = targetPx;
            this.prevPy = targetPy;
          } else {
            this.px += (targetPx - this.px) * posFilter;
            this.py += (targetPy - this.py) * posFilter;
          }

          const rawVx = (this.px - this.prevPx) / Math.max(dt, 0.008);
          const rawVy = (this.py - this.prevPy) / Math.max(dt, 0.008);
          const velFilter = 1 - Math.exp(-dt * 16.0);
          this.vx += (clamp(rawVx, -900, 900) - this.vx) * velFilter;
          this.vy += (clamp(rawVy, -900, 900) - this.vy) * velFilter;
          this.speed = Math.hypot(this.vx, this.vy);
          this.prevPx = this.px;
          this.prevPy = this.py;

          if (this.speed > 65 && this.rippleCooldown <= 0) {
            if (ripples.length >= MAX_RIPPLES) ripples.shift();
            ripples.push({
              x: this.px,
              y: this.py,
              radius: 6,
              maxRadius: 68 + Math.min(54, this.speed * 0.09),
              strength: Math.min(0.95, 0.32 + this.speed / 520),
              age: 0,
              life: 0.88,
            });
            this.rippleCooldown = 0.11;
          }
        } else {
          this.presence = Math.max(0, this.presence - dt / 0.34);
          const decay = Math.exp(-dt * 5.2);
          this.vx *= decay;
          this.vy *= decay;
          this.speed *= decay;
          if (this.presence > 0.01 && this.px > -5000) {
            this.px += this.vx * dt * 0.25;
            this.py += this.vy * dt * 0.25;
          } else {
            this.prevPx = -9999;
            this.prevPy = -9999;
            this.smoothSx = -9999;
            this.smoothSy = -9999;
          }
        }

        for (let r = ripples.length - 1; r >= 0; r--) {
          const rp = ripples[r];
          rp.age += dt;
          const p = rp.age / rp.life;
          if (p >= 1) {
            ripples.splice(r, 1);
          } else {
            rp.radius = 10 + (rp.maxRadius - 10) * (1 - (1 - p) * (1 - p));
          }
        }
      },
    };

    // =========================================================================
    // 5. LAYER 2: SAME-DIRECTION SHARED-MIDPOINT GAZE + ALMOND BLINKING
    // =========================================================================
    const eyeSystem = {
      blink: 0,
      blinkState: "idle" as "idle" | "closing" | "hold" | "opening",
      blinkTimer: 0,
      nextBlinkIn: 6.25,
      doubleBlinkPending: false,
      forcedBlink: null as number | null,

      gazeLX: 0,
      gazeLY: 0,
      gazeRX: 0,
      gazeRY: 0,
      velLX: 0,
      velLY: 0,
      velRX: 0,
      velRY: 0,
      targetLX: 0,
      targetLY: 0,
      targetRX: 0,
      targetRY: 0,
      idleSaccadeTimer: 2.2,
      idleTargetX: 0,
      idleTargetY: 0,
      shimmerPulse: 0,

      triggerSoftBlink() {
        if (hasEyes && this.forcedBlink === null && this.blinkState === "idle") {
          this.blinkState = "closing";
          this.blinkTimer = 0;
        }
      },

      update(dt: number, elapsed: number, faceBx: number, faceBy: number) {
        if (!hasEyes) {
          this.blink = 0;
          this.gazeLX = 0;
          this.gazeLY = 0;
          this.gazeRX = 0;
          this.gazeRY = 0;
          return;
        }

        const holdFocus = cursor.pressing && cursor.pressDur > 0.14;
        const cursorActiveWeight =
          cursor.presence > 0.02
            ? cursor.presence *
              (holdFocus ? 1.0 : clamp(1 - cursor.idleTime / 4.5, 0, 1))
            : 0;

        if (this.forcedBlink !== null) {
          this.blink = this.forcedBlink;
        } else if (elapsed > 4.6) {
          if (this.blinkState === "idle") {
            this.nextBlinkIn -= dt;
            if (this.nextBlinkIn <= 0) {
              this.blinkState = "closing";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "closing") {
            const closeDur = 0.055;
            this.blinkTimer += dt;
            const p = clamp(this.blinkTimer / closeDur, 0, 1);
            this.blink = p * p * (2.2 - 1.2 * p);
            if (p >= 1) {
              this.blink = 1;
              this.blinkState = "hold";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "hold") {
            const holdDur = 0.028;
            this.blinkTimer += dt;
            this.blink = 1;
            if (this.blinkTimer >= holdDur) {
              this.blinkState = "opening";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "opening") {
            const openDur = 0.115;
            this.blinkTimer += dt;
            const p = clamp(this.blinkTimer / openDur, 0, 1);
            const inv = 1 - p;
            this.blink = inv * inv * inv;
            if (p >= 1) {
              this.blink = 0;
              this.blinkState = "idle";
              if (this.doubleBlinkPending) {
                this.doubleBlinkPending = false;
                this.nextBlinkIn = 0.18 + Math.random() * 0.10;
              } else if (cursorActiveWeight > 0.35 && cursor.speed > 25) {
                this.nextBlinkIn = 4.0 + Math.random() * 4.5;
                this.doubleBlinkPending = Math.random() < 0.14;
              } else {
                this.nextBlinkIn = 2.7 + Math.random() * 3.7;
                this.doubleBlinkPending = Math.random() < 0.14;
              }
            }
          }
        }

        this.idleSaccadeTimer -= dt;
        if (this.idleSaccadeTimer <= 0) {
          this.idleSaccadeTimer = 2.8 + Math.random() * 3.0;
          const dirX = Math.random() < 0.5 ? -1 : 1;
          this.idleTargetX = dirX * (0.14 + Math.random() * 0.08);
          this.idleTargetY = (Math.random() - 0.5) * 0.14;
        }

        if (cursorActiveWeight > 0.02 && elapsed > 4.2 && cursor.smoothSx > -5000) {
          // Compute shared gaze direction from eye midpoint rotated by -avgTilt
          // so left/right eyes always share identical direction sign outside the nose bridge
          const s = camera.scale;
          const ox = camera.offsetX;
          const oy = camera.offsetY;
          const eyeLSx = ox + (LEFT_EYE_X + faceBx) * s;
          const eyeLSy = oy + (LEFT_EYE_Y + faceBy) * s;
          const eyeRSx = ox + (RIGHT_EYE_X + faceBx) * s;
          const eyeRSy = oy + (RIGHT_EYE_Y + faceBy) * s;
          const midSx = (eyeLSx + eyeRSx) * 0.5;
          const midSy = (eyeLSy + eyeRSy) * 0.5;
          const interOcularPx = Math.max(36, Math.abs(eyeRSx - eyeLSx));

          const normX = Math.max(85, Math.min(230, 95 * s));
          const normY = Math.max(75, Math.min(190, 82 * s));

          const dx = cursor.smoothSx - midSx;
          const dy = cursor.smoothSy - midSy;
          const rdx = dx * cosAT + dy * sinAT;
          const rdy = -dx * sinAT + dy * cosAT;

          const rawGazeX = clamp(
            Math.atan(rdx / normX) * (2 / Math.PI) * 0.26,
            -0.26,
            0.26,
          );
          const rawGazeY = clamp(
            Math.atan(rdy / normY) * (2 / Math.PI) * 0.16,
            -0.16,
            0.16,
          );

          // Tiny symmetric inward convergence <= ±0.032 strictly when cursor is right between the eyes
          const horizBand = clamp(
            1 - Math.abs(dx) / Math.max(28, interOcularPx * 0.55),
            0,
            1,
          );
          const vertBand = 1 - smoothstep(18 * s, 68 * s, Math.abs(dy));
          const conv = horizBand * vertBand * 0.032;

          const gxL = clamp(rawGazeX + conv, -0.27, 0.27);
          const gxR = clamp(rawGazeX - conv, -0.27, 0.27);

          this.targetLX =
            gxL * cursorActiveWeight +
            this.idleTargetX * (1 - cursorActiveWeight);
          this.targetLY =
            rawGazeY * cursorActiveWeight +
            this.idleTargetY * (1 - cursorActiveWeight);
          this.targetRX =
            gxR * cursorActiveWeight +
            this.idleTargetX * (1 - cursorActiveWeight);
          this.targetRY =
            rawGazeY * cursorActiveWeight +
            this.idleTargetY * (1 - cursorActiveWeight);
        } else if (
          gyroRef.current.active &&
          (gyroEnabledRef.current || gyroAutoRef.current) &&
          elapsed > 4.2
        ) {
          this.targetLX = gyroRef.current.gazeX;
          this.targetLY = gyroRef.current.gazeY;
          this.targetRX = gyroRef.current.gazeX;
          this.targetRY = gyroRef.current.gazeY;
        } else {
          this.targetLX = this.idleTargetX;
          this.targetLY = this.idleTargetY;
          this.targetRX = this.idleTargetX;
          this.targetRY = this.idleTargetY;
        }

        // Two-stage eye-muscle filter: crisp initial saccade + silky settle
        const eyeStiff = 88.0;
        const eyeDamp = Math.exp(-dt * 18.0);
        this.velLX =
          (this.velLX + (this.targetLX - this.gazeLX) * eyeStiff * dt) * eyeDamp;
        this.velLY =
          (this.velLY + (this.targetLY - this.gazeLY) * eyeStiff * dt) * eyeDamp;
        this.velRX =
          (this.velRX + (this.targetRX - this.gazeRX) * eyeStiff * dt) * eyeDamp;
        this.velRY =
          (this.velRY + (this.targetRY - this.gazeRY) * eyeStiff * dt) * eyeDamp;

        this.gazeLX = clamp(this.gazeLX + this.velLX * dt, -0.28, 0.28);
        this.gazeLY = clamp(this.gazeLY + this.velLY * dt, -0.18, 0.18);
        this.gazeRX = clamp(this.gazeRX + this.velRX * dt, -0.28, 0.28);
        this.gazeRY = clamp(this.gazeRY + this.velRY * dt, -0.18, 0.18);

        this.shimmerPulse =
          0.5 + 0.5 * Math.sin(elapsed * 2.15) * Math.cos(elapsed * 0.87 + 0.5);
      },

      evaluateEyeCell(idx: number, lum: number, isLeft: boolean) {
        const u = eyeU[idx];
        const v = eyeV[idx];
        const b = this.blink;
        const gx = isLeft ? this.gazeLX : this.gazeRX;
        const gy = isLeft ? this.gazeLY : this.gazeRY;
        const restU = isLeft ? leftRestU : rightRestU;
        const restV = isLeft ? leftRestV : rightRestV;
        const baseScleraLum = isLeft ? leftScleraLum : rightScleraLum;

        const uSq = u * u;
        const lidCurve = (1 - uSq * 0.3) * 0.96;

        // Subtle natural upper/lower eyelid follow with vertical gaze
        const upperGazeShift = gy < 0 ? gy * 0.1 : gy * 0.14;
        const lidTop = clamp(-1.0 + b * (1.76 - (1 - lidCurve) * 0.3) + upperGazeShift, -1.05, 0.9);
        const lidBot = 1.0 - b * (0.28 + (1 - lidCurve) * 0.15);

        if (v < lidTop || v > lidBot) {
          const lashBand = Math.abs(v - lidTop);
          if (b > 0.08 && lashBand < 0.18) {
            return { lum: 38, shimmer: 0, isLidSkin: true };
          }
          const skinGrad = clamp(1 - (lidTop - v) * 0.55, 0.35, 1.0);
          return { lum: 95 + skinGrad * 75, shimmer: 0, isLidSkin: true };
        }

        if (b > 0.1 && Math.abs(v - lidTop) < 0.14) {
          return { lum: 42, shimmer: 0, isLidSkin: true };
        }

        const irisScaleX = 0.44;
        const irisScaleY = 0.72;
        const newU = restU + gx * 1.15;
        const newV = restV + gy * 1.25;

        const rOld = Math.hypot((u - restU) / irisScaleX, (v - restV) / irisScaleY);
        const rNew = Math.hypot((u - newU) / irisScaleX, (v - newV) / irisScaleY);

        const mOld = 1 - smoothstep(0.65, 1.15, rOld);
        const mNew = 1 - smoothstep(0.65, 1.15, rNew);
        const deltaIris = mNew - mOld;

        if (deltaIris > 0.04) {
          lum = lum * (1 - deltaIris * 0.88) + 22 * deltaIris * 0.88;
        } else if (deltaIris < -0.04) {
          const w = -deltaIris;
          const sampledSclera = baseScleraLum - uSq * 18;
          lum = lum * (1 - w * 0.82) + sampledSclera * (w * 0.82);
        }

        // Corneal parallax on catchlight highlight
        const catchU = newU - 0.11 + gx * 0.18;
        const catchV = newV - 0.22 + gy * 0.16;
        const catchD = Math.hypot((u - catchU) / 0.17, (v - catchV) / 0.26);
        const catchAmt = Math.max(0, 1 - catchD);
        const shimmerStrength = catchAmt * (0.72 + 0.28 * this.shimmerPulse);
        lum += catchAmt * (64 + 28 * this.shimmerPulse);

        if (b > 0.05) {
          const shadowNearLid = 1 - smoothstep(0.18, 0.56, v - lidTop);
          lum *= 1 - shadowNearLid * 0.35 * b;
        }

        return {
          lum: clamp(lum, 0, 255),
          shimmer: shimmerStrength,
          isLidSkin: false,
        };
      },
    };
    manualBlinkTriggerRef.current = () => eyeSystem.triggerSoftBlink();

    let lastTapAt = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    const spawnShockwave = (pxDown: number, pyDown: number, strong: boolean) => {
      if (ripples.length >= MAX_RIPPLES) ripples.shift();
      ripples.push({
        x: pxDown,
        y: pyDown,
        radius: 8,
        maxRadius: strong ? 210 : 160,
        strength: strong ? 1.35 : 1.0,
        age: 0,
        life: strong ? 1.28 : 1.15,
      });
    };

    const onPointerDown = (e: PointerEvent) => {
      const isTouch = e.pointerType === "touch";
      cursor.onPressStart(e.clientX, e.clientY, isTouch);
      const pxDown = camera.screenToPortraitX(e.clientX);
      const pyDown = camera.screenToPortraitY(e.clientY);
      const nowMs = performance.now();
      const isDoubleTap =
        nowMs - lastTapAt < 320 &&
        Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 42;
      lastTapAt = nowMs;
      lastTapX = e.clientX;
      lastTapY = e.clientY;

      if (
        isDoubleTap ||
        Math.hypot(pxDown - FACE_CX, pyDown - FACE_CY) < faceBoxW * 0.95
      ) {
        eyeSystem.triggerSoftBlink();
      }
      spawnShockwave(pxDown, pyDown, isDoubleTap);
    };

    const onPointerMove = (e: PointerEvent) => {
      const isTouch = e.pointerType === "touch";
      cursor.onMove(e.clientX, e.clientY, isTouch);
    };

    const onPointerUp = (e: PointerEvent) => {
      cursor.onPressEnd(e.pointerType === "touch");
    };

    const onPointerLeave = () => {
      cursor.onLeave(false);
    };

    const onResize = () => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      const isCoarseOrNarrow =
        window.matchMedia("(pointer: coarse)").matches || nextW < 640;
      const isMinorUrlBarJitter =
        atlasReady &&
        isCoarseOrNarrow &&
        nextW === vw &&
        Math.abs(nextH - vh) < 110;
      camera.resize(isMinorUrlBarJitter);
    };

    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerLeave, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("blur", onPointerLeave, { passive: true });
    window.addEventListener("resize", onResize);

    camera.resize();

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let startTime = performance.now();
    let lastTime = startTime;
    let manualElapsed: number | null = null;
    let rafId = 0;
    let renderedFrames = 0;
    let fontsReady = false;
    let readySignaled = false;
    let lastMaxDispPx = 0;
    let lastFaceDispPx = 0;
    let lastHairDispPx = 0;
    let frameTimeEmaMs = 16.6;
    let usedAtlasLastFrame = false;

    clearCursorTriggerRef.current = () => {
      cursor.active = false;
      cursor.pressing = false;
      cursor.presence = 0;
      cursor.vx = 0;
      cursor.vy = 0;
      cursor.speed = 0;
      cursor.px = -9999;
      cursor.py = -9999;
      cursor.prevPx = -9999;
      cursor.prevPy = -9999;
      cursor.smoothSx = -9999;
      cursor.smoothSy = -9999;
      ripples.length = 0;
    };

    renderCleanSnapshotRef.current = () => {
      const snapW = canvas.width || Math.round(vw * dpr);
      const snapH = canvas.height || Math.round(vh * dpr);
      const outCanvas = document.createElement("canvas");
      outCanvas.width = snapW;
      outCanvas.height = snapH;
      const sctx = outCanvas.getContext("2d", { alpha: false });
      if (!sctx) return null;

      // Compute clean settled Phase 3 framing with zero hover displacement, cursor, ripples, or blink
      camera.update(ZOOM_END);
      const sScale = camera.scale;
      const sOffX = camera.offsetX;
      const sOffY = camera.offsetY;
      const activeTheme = themeRef.current;
      const palette = PALETTE_THEMES[activeTheme];
      const contrastScale = contrastRef.current;
      const snapFontSize = Math.max(
        4.6,
        Math.min(CELL_H * sScale * 1.03, CELL_W * sScale * 1.6),
      );

      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.fillStyle = "#000000";
      sctx.fillRect(0, 0, vw, vh);
      sctx.font = `500 ${snapFontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace`;
      sctx.textAlign = "center";
      sctx.textBaseline = "middle";

      const snapGlowCanvas = document.createElement("canvas");
      snapGlowCanvas.width = Math.max(1, Math.round(vw * 0.2));
      snapGlowCanvas.height = Math.max(1, Math.round(vh * 0.2));
      const sgCtx = snapGlowCanvas.getContext("2d", { alpha: true });
      const gsx = snapGlowCanvas.width / vw;
      const gsy = snapGlowCanvas.height / vh;
      if (sgCtx && glowEnabledRef.current) {
        const gFontSize = Math.max(2.2, snapFontSize * gsy);
        sgCtx.font = `600 ${gFontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", monospace`;
        sgCtx.textAlign = "center";
        sgCtx.textBaseline = "middle";
        sgCtx.fillStyle = palette.glowColor;
      }

      const bChar = Array.from({ length: BUCKETS }, () => [] as number[]);
      const bX = Array.from({ length: BUCKETS }, () => [] as number[]);
      const bY = Array.from({ length: BUCKETS }, () => [] as number[]);

      for (let i = 0; i < N; i++) {
        const cIdx = baseIdx[i];
        let lum = baseLum[i];
        if (contrastScale !== 1.0 && lum > 0) {
          lum = clamp((lum - 128) * contrastScale + 128, 0, 255);
        }
        if (cIdx <= 0 || lum < 16) continue;
        const sx = sOffX + baseX[i] * sScale;
        const sy = sOffY + baseY[i] * sScale;
        if (sx < -24 || sx > vw + 24 || sy < -24 || sy > vh + 24) continue;

        const bIdx = clamp(
          Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
          0,
          BUCKETS - 1,
        );
        bChar[bIdx].push(cIdx);
        bX[bIdx].push(sx);
        bY[bIdx].push(sy);

        if (sgCtx && glowEnabledRef.current && lum > 205) {
          sgCtx.fillText(RAMP[cIdx] ?? " ", sx * gsx, sy * gsy);
        }
      }

      for (let b = 0; b < BUCKETS; b++) {
        const cnt = bChar[b].length;
        if (cnt === 0) continue;
        sctx.fillStyle = palette.stops[b];
        for (let j = 0; j < cnt; j++) {
          sctx.fillText(RAMP[bChar[b][j]] ?? " ", bX[b][j], bY[b][j]);
        }
      }

      if (sgCtx && glowEnabledRef.current) {
        sctx.save();
        sctx.imageSmoothingEnabled = true;
        sctx.globalCompositeOperation = "lighter";
        sctx.globalAlpha = 0.24;
        sctx.drawImage(snapGlowCanvas, 0, 0, vw, vh);
        sctx.restore();
      }

      const rad = Math.max(vw, vh) * 0.72;
      const vig = sctx.createRadialGradient(
        vw * 0.5,
        vh * 0.5,
        rad * 0.62,
        vw * 0.5,
        vh * 0.5,
        rad,
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.42)");
      sctx.fillStyle = vig;
      sctx.fillRect(0, 0, vw, vh);
      return outCanvas;
    };

    let isCanvasVisible = true;
    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            isCanvasVisible = entries.some((entry) => entry.isIntersecting);
            if (isCanvasVisible) {
              lastTime = performance.now();
            }
          })
        : null;
    io?.observe(canvas);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        lastTime = performance.now();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    entranceTriggerRef.current = () => {
      startTime = performance.now();
      lastTime = startTime;
      manualElapsed = null;
      curOffX.fill(0);
      curOffY.fill(0);
      curVelX.fill(0);
      curVelY.fill(0);
      strandWakeX.fill(0);
      strandWakeY.fill(0);
    };

    const fontTimeout = setTimeout(() => {
      fontsReady = true;
    }, 350);
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready
        .then(() => {
          fontsReady = true;
        })
        .catch(() => {
          fontsReady = true;
        });
    } else {
      fontsReady = true;
    }

    const params = new URLSearchParams(window.location.search);
    if (params.has("_t")) {
      const tVal = parseFloat(params.get("_t") ?? "");
      if (!Number.isNaN(tVal)) manualElapsed = tVal;
    }
    if (params.has("_blink")) {
      const bVal = parseFloat(params.get("_blink") ?? "");
      if (!Number.isNaN(bVal)) eyeSystem.forcedBlink = bVal;
    }

    // =========================================================================
    // 6. MAIN RENDER LOOP
    // =========================================================================
    const renderFrame = (now: number) => {
      if (!active) return;

      if (document.visibilityState === "hidden" || !isCanvasVisible) {
        lastTime = now;
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const rawDtMs = now - lastTime;
      const dt = pausedRef.current ? 0.001 : clamp(rawDtMs * 0.001, 0.001, 0.033);
      if (rawDtMs > 0 && rawDtMs < 120) {
        frameTimeEmaMs = frameTimeEmaMs * 0.9 + rawDtMs * 0.1;
      }
      lastTime = now;

      const reduced = reducedMotion.matches;
      const effectiveNow =
        pausedRef.current && pausedToggleAtRef.current !== null
          ? pausedToggleAtRef.current
          : now;
      const elapsed =
        manualElapsed !== null
          ? manualElapsed
          : reduced
            ? ZOOM_END + 1.0
            : holdEntranceRef.current
              ? 0
              : Math.max(0, (effectiveNow - startTime - pausedAccumMsRef.current) * 0.001);

      // Autonomous gentle wind gusts every ~7-11s while idle
      let gustRibbon = 0;
      if (!reduced && !pausedRef.current && elapsed > REVEAL_END) {
        if (autoGustProgress < 1) {
          autoGustProgress = Math.min(1, autoGustProgress + dt / 2.6);
          gustRibbon = Math.sin(autoGustProgress * Math.PI);
        } else {
          nextAutoGustIn -= dt;
          if (nextAutoGustIn <= 0) {
            nextAutoGustIn = 7.0 + Math.random() * 4.0;
            triggerGustPulse(Math.random() < 0.5 ? 1 : -1);
          }
        }
      }

      const wind = computeWindState(elapsed, gustRibbon);
      const hairFlowStrength = reduced ? 0 : smoothstep(0.6, 5.4, elapsed);
      const liveRamp = reduced ? 0 : smoothstep(3.8, 6.2, elapsed);
      const breathOmega = (Math.PI * 2) / 4.8;
      const breathCurve =
        (0.65 * Math.sin(elapsed * breathOmega) +
          0.25 * Math.sin(2 * elapsed * breathOmega - 0.6)) *
        liveRamp;
      const bodyBreathY = breathCurve * 0.85;
      const handBreathY = breathCurve * 0.52;
      const faceBreathY = breathCurve * 0.30;
      const hairNodY = breathCurve * 0.13;
      const faceBreathX = Math.sin(elapsed * 0.42) * 0.16 * liveRamp;

      camera.update(elapsed, dt);
      if (!pausedRef.current) {
        cursor.update(dt);
        eyeSystem.update(dt, elapsed, faceBreathX, faceBreathY);
      }

      const wakeDecay = Math.exp(-dt * 6.8);
      for (let s = 0; s < 16; s++) {
        strandWakeX[s] *= wakeDecay;
        strandWakeY[s] *= wakeDecay;
      }
      // Coherent neighbor silk coupling across adjacent hair strands
      for (let s = 1; s < 15; s++) {
        const mixX = (strandWakeX[s - 1] + strandWakeX[s + 1]) * 0.5;
        const mixY = (strandWakeY[s - 1] + strandWakeY[s + 1]) * 0.5;
        strandWakeX[s] = strandWakeX[s] * 0.84 + mixX * 0.16;
        strandWakeY[s] = strandWakeY[s] * 0.84 + mixY * 0.16;
      }

      bucketCnt.fill(0);

      const scale = camera.scale;
      const offX = camera.offsetX;
      const offY = camera.offsetY;
      const cullPad = Math.max(12, CELL_H * scale * 1.6);
      const interactRamp = reduced ? 0 : smoothstep(2.5, 5.2, elapsed);
      // Tight focal hover radius (48u) prevents wide collapse while feeling responsive & alive
      const curRadius = 48;
      const curRadiusSq = curRadius * curRadius;
      const spotRadius = 56;
      const spotRadiusSq = spotRadius * spotRadius;
      const contrastScale = contrastRef.current;

      // Pre-compute spatial bounding boxes outside hot cell loop
      const curActive =
        !reduced &&
        interactRamp > 0.01 &&
        cursor.presence > 0.01 &&
        cursor.px > -5000;
      const cMinX = cursor.px - curRadius;
      const cMaxX = cursor.px + curRadius;
      const cMinY = cursor.py - curRadius;
      const cMaxY = cursor.py + curRadius;
      const holdBreeze = cursor.pressing && cursor.pressDur > 0.14;
      const swirlMult = holdBreeze ? 0.36 : 0.22;

      const rCount = Math.min(MAX_RIPPLES, ripples.length);
      for (let r = 0; r < rCount; r++) {
        const rp = ripples[r];
        const outerR = rp.radius + 32;
        const innerR = Math.max(0, rp.radius - 32);
        rMinX[r] = rp.x - outerR;
        rMaxX[r] = rp.x + outerR;
        rMinY[r] = rp.y - outerR;
        rMaxY[r] = rp.y + outerR;
        rInnerSq[r] = innerR * innerR;
        rOuterSq[r] = outerR * outerR;
      }

      const subSteps = dt > 0.018 ? 2 : 1;
      const subDt = dt / subSteps;
      const springK = 26.0;
      const damping = Math.exp(-subDt * 7.2);
      let frameMaxDispPx = 0;
      let frameFaceDispPx = 0;
      let frameHairDispPx = 0;

      for (let i = 0; i < N; i++) {
        const tSpawn = spawnTime[i];
        if (elapsed < tSpawn) continue;

        const reg = regionArr[i];
        const bx = baseX[i];
        const by = baseY[i];
        const tLock = lockTime[i];

        let px = bx;
        let py = by;
        let lum = baseLum[i];
        let charIdx = baseIdx[i];

        // ---- PHASE 1: PORTRAIT MATERIALIZATION (single crisp glyph per cell) ----
        let matAlpha = 1.0;
        if (elapsed < tLock) {
          const dur = tLock - tSpawn;
          const p = clamp((elapsed - tSpawn) / Math.max(dur, 1e-4), 0, 1);
          const hold = floatHold[i];

          if (hold > 0 && p > 1 - hold) {
            const hp = (p - (1 - hold)) / hold;
            const hoverEase = 1 - smootherstep(0, 1, hp);
            px += Math.sin(elapsed * 9.5 + seedA[i] * 20) * 3.8 * hoverEase;
            py +=
              Math.cos(elapsed * 7.5 + seedB[i] * 20) * 3.2 * hoverEase -
              5.5 * hoverEase;
            matAlpha = 0.72 + 0.28 * hp;
          } else {
            const fp = hold > 0 ? p / (1 - hold) : p;
            const inv = 1 - fp;
            const fallEase = inv * inv * inv;
            py += fallStartY[i] * fallEase;
            px +=
              fallDriftX[i] * fallEase +
              Math.sin(fp * Math.PI * 2 + seedA[i] * 6.28) * 5.0 * inv;
            matAlpha = smoothstep(0.0, 0.22, fp) * (0.45 + 0.55 * fp);
          }

          const gStep0 =
            Math.floor(elapsed * 12 + seedB[i] * 10) % fallRampIndices.length;
          const timeToLock = tLock - elapsed;
          charIdx =
            timeToLock > 0.14 ? fallRampIndices[gStep0] : baseIdx[i];
          lum = Math.max(lum, 150) * matAlpha;
        } else if (!reduced) {
          const sinceLock = elapsed - tLock;
          if (sinceLock < 0.42) {
            const gleam = 1 - sinceLock / 0.42;
            const g2 = gleam * gleam;
            lum = Math.min(255, lum + g2 * 65);
          }
        }

        let hairWaveCrest = 0;
        let hairW = 0;

        // ---- LAYER 1: CONTINUOUS FLOWING HAIR + AUTONOMOUS GUST RIBBONS ----
        if (reg === R_HAIR && !reduced) {
          const hw = hairWeight[i] * hairFlowStrength;
          hairW = hw;
          const hs = hairStrand[i];
          const hz = hairZone[i];
          const strandPhase = hs * 0.78 + seedA[i] * 0.35;

          let waveX = 0;
          let waveY = 0;
          let waveCrest = 0;

          if (hz === 0) {
            const w1 = Math.sin(by * 0.022 - elapsed * 1.45 + strandPhase);
            waveX = w1 * 3.6 * hw * wind.gust;
            waveY =
              Math.cos(by * 0.022 - elapsed * 1.45 + strandPhase) * 1.2 * hw;
            waveCrest = w1;
          } else if (hz === 1) {
            const w1 = Math.sin(by * 0.0175 - elapsed * 1.85 + strandPhase);
            const w2 = Math.sin(
              by * 0.036 - elapsed * 2.95 + strandPhase * 1.65,
            );
            const w3 = Math.sin(by * 0.0105 - elapsed * 1.02 + hs * 0.42);
            waveX =
              (w1 * 9.8 + w2 * 3.6 + w3 * 5.8 * wind.gust + wind.crossDraft * 3.2) *
              hw;
            waveY =
              (Math.cos(by * 0.0175 - elapsed * 1.85 + strandPhase) * 2.5 +
                w2 * 1.1) *
              hw;
            waveCrest = 0.65 * w1 + 0.35 * w2;
          } else if (hz === 2) {
            const w1 = Math.sin(
              by * 0.0195 - elapsed * 1.62 + strandPhase + 1.9,
            );
            const w2 = Math.sin(
              by * 0.039 - elapsed * 2.68 + strandPhase * 1.4,
            );
            waveX =
              (w1 * 7.2 + w2 * 2.9 + wind.crossDraft * 2.4) * hw * wind.gust;
            waveY =
              Math.cos(by * 0.0195 - elapsed * 1.62 + strandPhase + 1.9) *
              2.1 *
              hw;
            waveCrest = 0.65 * w1 + 0.35 * w2;
          } else {
            const dirSign = hz === 3 ? -1 : 1;
            const w1 = Math.sin(
              by * 0.027 - elapsed * 2.28 + strandPhase * 1.25 + dirSign * 0.9,
            );
            const w2 = Math.cos(by * 0.048 - elapsed * 3.35 + seedB[i] * 6.28);
            waveX = (w1 * 6.6 + w2 * 2.6) * hw * wind.gust;
            waveY =
              Math.cos(by * 0.027 - elapsed * 2.28 + strandPhase) * 2.4 * hw;
            waveCrest = 0.6 * w1 + 0.4 * w2;
          }

          const travelWave = Math.sin(
            (bx / CELL_W) * 0.09 + (by / CELL_H) * 0.04 - elapsed * 2.3,
          );
          hairWaveCrest = 0.72 * waveCrest + 0.28 * travelWave + gustRibbon * 0.48;
          px += waveX + travelWave * (1.8 + gustRibbon * 3.2) * hw;
          py += waveY + hairNodY;

          if (elapsed >= tLock && charIdx > 0) {
            const lumRipple = hairWaveCrest * 26 * hw;
            lum = clamp(lum + lumRipple, 28, 255);
          }
        } else if (hasEyes && (reg === R_EYE_L || reg === R_EYE_R)) {
          // ---- LAYER 2: REALISTIC ALMOND ASCII EYES ----
          px += faceBreathX;
          py += faceBreathY;
          if (elapsed >= tLock && !reduced) {
            const res = eyeSystem.evaluateEyeCell(i, lum, reg === R_EYE_L);
            lum = res.lum;
            if (lum < 14) {
              charIdx = 0;
            } else if (res.isLidSkin) {
              const lidStep = clamp(
                Math.floor(((lum - 48) / 172) * (LID_SKIN_RAMP.length - 1)),
                0,
                LID_SKIN_RAMP.length - 1,
              );
              charIdx = LID_SKIN_RAMP[lidStep];
            } else {
              charIdx = clamp(
                Math.floor(Math.pow(lum / 255, 0.92) * (RAMP_LEN - 1)),
                1,
                RAMP_LEN - 1,
              );
            }
          }
        } else if (reg === R_FACE || reg === R_BINDI) {
          // ---- LAYER 3: SUBTLE LIVING BREATHING ----
          px += faceBreathX;
          py += faceBreathY;
        } else if (reg === R_HAND) {
          px += faceBreathX * 0.55;
          py += handBreathY;
        } else if (reg === R_BODY) {
          py += bodyBreathY;
        }

        // ---- LAYER 4: SINGLE-GLYPH LUMINANCE-DIP TRANSITION & BREATH ----
        if (
          !reduced &&
          !pausedRef.current &&
          elapsed >= tLock &&
          baseIdx[i] > 0 &&
          reg !== R_BINDI &&
          (!hasEyes || (reg !== R_EYE_L && reg !== R_EYE_R))
        ) {
          const flicker = Math.sin(
            elapsed * (1.35 + seedA[i] * 1.9) + seedB[i] * 62.8,
          );
          const breath = Math.sin(
            elapsed * (0.45 + seedC[i] * 0.4) + seedA[i] * 31.4,
          );
          const hiWeight = lum > 170 ? 1.18 : lum > 145 ? 0.92 : 0.55;
          lum = clamp(lum + (flicker * 10.5 + breath * 5.8) * hiWeight, 22, 255);

          const cyclePeriod = 2.6 + seedB[i] * 3.2;
          const slowShift =
            Math.sin((elapsed / cyclePeriod) * Math.PI * 2 + seedA[i] * 62.8) *
            0.72;
          const hairShift = reg === R_HAIR ? hairWaveCrest * 1.15 * hairW : 0;
          const shiftSignal = clamp(slowShift + hairShift, -1.25, 1.25);

          const curOffset = curDisplayIdx[i] - baseIdx[i];
          let desiredOffset = curOffset;
          if (curOffset <= 0 && shiftSignal > 0.72) {
            desiredOffset = Math.min(1, curOffset + 1);
          } else if (curOffset >= 0 && shiftSignal < -0.72) {
            desiredOffset = Math.max(-1, curOffset - 1);
          } else if (curOffset > 0 && shiftSignal < 0.28) {
            desiredOffset = 0;
          } else if (curOffset < 0 && shiftSignal > -0.28) {
            desiredOffset = 0;
          }

          const targetIdx = clamp(baseIdx[i] + desiredOffset, 1, RAMP_LEN - 1);
          if (targetIdx !== curDisplayIdx[i] && dipTimer[i] === 0) {
            pendingSwapIdx[i] = targetIdx;
            dipTimer[i] = 0.0001;
          }

          if (dipTimer[i] > 0) {
            const prevT = dipTimer[i];
            const nextT = prevT + dt;
            if (prevT < 0.09 && nextT >= 0.09 && pendingSwapIdx[i] >= 0) {
              curDisplayIdx[i] = pendingSwapIdx[i];
              pendingSwapIdx[i] = -1;
            }
            if (nextT >= 0.18) {
              dipTimer[i] = 0;
            } else {
              dipTimer[i] = nextT;
              const dipNorm = nextT / 0.18;
              lum *= 1.0 - 0.45 * Math.sin(dipNorm * Math.PI);
            }
          }

          charIdx = curDisplayIdx[i];
        }

        // ---- LAYER 5: BBOX-CULLED PHYSICS, MAGNETIC BREEZE & CURSOR SPOTLIGHT ----
        let forceX = 0;
        let forceY = 0;
        let rippleGlint = 0;

        if (!reduced && !pausedRef.current && interactRamp > 0.01 && elapsed >= tLock) {
          // Strict face/eye anti-collapse protection while hair remains fluid & expressive
          const resp =
            reg === R_HAIR
              ? 1.55
              : reg === R_EYE_L || reg === R_EYE_R
                ? 0.025
                : reg === R_BINDI
                  ? 0.05
                  : reg === R_FACE
                    ? 0.085
                    : 0.65;

          if (
            curActive &&
            px >= cMinX &&
            px <= cMaxX &&
            py >= cMinY &&
            py <= cMaxY
          ) {
            const dx = px - cursor.px;
            const dy = py - cursor.py;
            const d2 = dx * dx + dy * dy;

            // Delicate radial proximity luminance shimmer across face/hair without distorting features
            if (d2 < spotRadiusSq && charIdx > 0) {
              const spotGlow = Math.exp(-d2 / (2 * 22 * 22));
              lum = clamp(lum + spotGlow * 16 * cursor.presence, 0, 255);
            }

            if (d2 < curRadiusSq && d2 > 0.001) {
              const dist = Math.sqrt(d2);
              const falloff = 1 - dist / curRadius;
              const smoothF = falloff * falloff * (3 - 2 * falloff);
              const env = smoothF * cursor.presence * interactRamp;
              const nx = dx / dist;
              const ny = dy / dist;

              const push = (holdBreeze && reg === R_HAIR ? 310 : 255) * env * resp;
              forceX += nx * push - ny * push * swirlMult;
              forceY += ny * push + nx * push * swirlMult;

              if (reg === R_HAIR && (cursor.speed > 10 || holdBreeze)) {
                const drag = env * (holdBreeze ? 0.64 : 0.48) * hairWeight[i];
                const dVx = cursor.vx * drag;
                const dVy = cursor.vy * drag;
                forceX += dVx;
                forceY += dVy;
                const hsIdx = hairStrand[i] & 15;
                strandWakeX[hsIdx] = clamp(strandWakeX[hsIdx] + dVx * 0.014, -42, 42);
                strandWakeY[hsIdx] = clamp(strandWakeY[hsIdx] + dVy * 0.014, -32, 32);
              }

              rippleGlint += env * (reg === R_FACE ? 20 : 26 * resp);
            }
          }

          if (reg === R_HAIR) {
            const hsIdx = hairStrand[i] & 15;
            forceX += strandWakeX[hsIdx] * hairWeight[i] * interactRamp;
            forceY += strandWakeY[hsIdx] * hairWeight[i] * interactRamp;
          }

          for (let r = 0; r < rCount; r++) {
            if (
              px < rMinX[r] ||
              px > rMaxX[r] ||
              py < rMinY[r] ||
              py > rMaxY[r]
            ) {
              continue;
            }
            const rp = ripples[r];
            const dx = px - rp.x;
            const dy = py - rp.y;
            const d2 = dx * dx + dy * dy;
            if (d2 >= rOuterSq[r] || d2 <= rInnerSq[r] || d2 <= 1) continue;

            const dist = Math.sqrt(d2);
            const band = Math.abs(dist - rp.radius);
            if (band < 32) {
              const wave = Math.exp(-(band * band) / (2 * 11.5 * 11.5));
              const env = (1 - rp.age / rp.life) * rp.strength * wave;
              const nx = dx / dist;
              const ny = dy / dist;
              const rPush = 230 * env * resp * interactRamp;
              forceX += nx * rPush;
              forceY += ny * rPush;
              rippleGlint += env * 32;
            }
          }
        }

        if (!pausedRef.current) {
          let vx = curVelX[i];
          let vy = curVelY[i];
          let ox = curOffX[i];
          let oy = curOffY[i];
          for (let step = 0; step < subSteps; step++) {
            vx = (vx + (forceX - ox * springK) * subDt) * damping;
            vy = (vy + (forceY - oy * springK) * subDt) * damping;
            ox += vx * subDt;
            oy += vy * subDt;
          }

          const maxDisp =
            reg === R_HAIR
              ? 28
              : reg === R_EYE_L || reg === R_EYE_R
                ? 0.85
                : reg === R_BINDI
                  ? 1.2
                  : reg === R_FACE
                    ? 1.75
                    : 12;
          const dMag = Math.hypot(ox, oy);
          if (dMag > maxDisp) {
            const s = maxDisp / dMag;
            ox *= s;
            oy *= s;
          }

          curVelX[i] = vx;
          curVelY[i] = vy;
          curOffX[i] = ox;
          curOffY[i] = oy;

          const dispPx = dMag * scale;
          if (dispPx > frameMaxDispPx) frameMaxDispPx = dispPx;
          if (
            (reg === R_FACE || reg === R_EYE_L || reg === R_EYE_R) &&
            dispPx > frameFaceDispPx
          ) {
            frameFaceDispPx = dispPx;
          }
          if (reg === R_HAIR && dispPx > frameHairDispPx) {
            frameHairDispPx = dispPx;
          }

          if (reg === R_HAIR && dMag > 1.5 && charIdx > 0) {
            lum = clamp(lum + dMag * 1.15 * hairW, 0, 255);
          }
        }

        px += curOffX[i];
        py += curOffY[i];

        if (rippleGlint > 0.5 && charIdx > 0) {
          lum = clamp(lum + rippleGlint, 0, 255);
        }

        // Apply client-side contrast adjustment cleanly without any backend roundtrip
        if (contrastScale !== 1.0 && lum > 0) {
          lum = clamp((lum - 128) * contrastScale + 128, 0, 255);
        }

        if (charIdx <= 0 || lum < 16) continue;

        const sx = offX + px * scale;
        const sy = offY + py * scale;
        if (sx < -cullPad || sx > vw + cullPad || sy < -cullPad || sy > vh + cullPad) continue;

        const bIdx = clamp(
          Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
          0,
          BUCKETS - 1,
        );

        const pos = bucketCnt[bIdx]++;
        bucketChar[bIdx][pos] = charIdx;
        bucketX[bIdx][pos] = px;
        bucketY[bIdx][pos] = py;
      }

      lastMaxDispPx = frameMaxDispPx;
      lastFaceDispPx = frameFaceDispPx;
      lastHairDispPx = frameHairDispPx;

      // ---- PHASE 1 AMBIENT FALLING DIGITAL PARTICLES ----
      if (!reduced && elapsed < PHASE1_END + 0.35) {
        const dustFade =
          smoothstep(0.0, 0.45, elapsed) *
          (1 - smoothstep(PHASE1_END - 0.9, PHASE1_END + 0.2, elapsed));
        const frontierY = clamp(
          (elapsed / (PHASE1_END - 0.25)) * SRC_H,
          0,
          SRC_H,
        );
        for (let k = 0; k < INTRO_PARTICLES; k++) {
          const py = ((introY[k] + elapsed * introSpeed[k]) % (SRC_H + 140)) - 70;
          const distAhead = py - frontierY;
          if (distAhead > 110 || py < -30) continue;
          const localFade = dustFade * (1 - smoothstep(15, 110, distAhead));
          const lum = introLum[k] * localFade;
          if (lum < 22) continue;

          const px =
            introX[k] + Math.sin(elapsed * introSwayFreq[k] + introPhase[k]) * introSwayAmp[k];
          const sx = offX + px * scale;
          const sy = offY + py * scale;
          if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

          const bIdx = clamp(
            Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
            0,
            BUCKETS - 1,
          );
          const pos = bucketCnt[bIdx]++;
          bucketChar[bIdx][pos] = introGlyphIdx[k];
          bucketX[bIdx][pos] = px;
          bucketY[bIdx][pos] = py;
        }
      }

      // ---- STRAY DRIFTING HAIR ASCII PARTICLES ----
      if (!reduced && elapsed > 3.2 && strayParticles.length > 0) {
        const strayRamp = smoothstep(3.2, 6.2, elapsed);
        for (let k = 0; k < strayParticles.length; k++) {
          const sp = strayParticles[k];
          const hi = sp.homeIdx;
          if (elapsed < lockTime[hi]) continue;

          const cycle = ((elapsed + sp.phase) % sp.period) / sp.period;
          if (cycle > 0.68) continue;
          const p = cycle / 0.68;
          const arc = Math.sin(p * Math.PI);
          const arcSmooth = arc * arc;
          const loopFade =
            smoothstep(0.0, 0.16, p) * (1 - smoothstep(0.84, 1.0, p));

          const px =
            baseX[hi] +
            sp.driftX * arcSmooth * wind.gust +
            Math.sin(p * Math.PI * 2 * sp.curlFreq + sp.phase) * 5.5 * arc;
          const py =
            baseY[hi] +
            sp.driftY * arcSmooth +
            Math.cos(p * Math.PI * 2 + sp.phase) * 4.5 * arc;

          const sx = offX + px * scale;
          const sy = offY + py * scale;
          if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

          const lum = (92 + 78 * arc) * strayRamp * loopFade;
          if (lum < 22) continue;

          const bIdx = clamp(
            Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
            0,
            BUCKETS - 1,
          );
          const pos = bucketCnt[bIdx]++;
          bucketChar[bIdx][pos] = sp.glyphIdx;
          bucketX[bIdx][pos] = px;
          bucketY[bIdx][pos] = py;
        }
      }

      // =====================================================================
      // RENDER PASS 1: PURE #000000 + OFFSCREEN SPRITE ATLAS FAST PATH
      // =====================================================================
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, vw, vh);

      const activeTheme = themeRef.current;
      const palette = PALETTE_THEMES[activeTheme];
      const fontSize = Math.max(
        4.6,
        Math.min(CELL_H * scale * 1.03, CELL_W * scale * 1.6),
      );

      // Bake atlas once per theme/resize at the target zoomed resolution (never rebuild during zoom!)
      if (!atlasReady || atlasTheme !== activeTheme || atlasDpr !== dpr) {
        const bakeScale = Math.max(camera.baseScale, camera.zoomTargetScale);
        const bakeFontSize = clamp(
          Math.min(CELL_H * bakeScale * 1.03, CELL_W * bakeScale * 1.6),
          4.6,
          48,
        );
        rebuildAtlas(bakeFontSize, bakeScale, dpr, activeTheme);
      }

      const canUseAtlas = atlasReady && atlasFontSize > 0;
      usedAtlasLastFrame = canUseAtlas;

      if (canUseAtlas) {
        const isZoomMoving =
          Math.abs(camera.zoomVel) >= 0.0005 ||
          (camera.zoomProgress > 0 && camera.zoomProgress < 1);
        const settledSnap =
          reduced ||
          (!isZoomMoving &&
            elapsed >= ZOOM_END &&
            !curActive &&
            rCount === 0 &&
            !holdBreeze &&
            gustRibbon < 0.02);
        const prevSmooth = ctx.imageSmoothingEnabled;

        if (settledSnap) {
          const zoomRatio = scale / atlasScale;
          const drawW = atlasSlotW * zoomRatio;
          const drawH = atlasSlotH * zoomRatio;
          const halfW = drawW * 0.5;
          const halfH = drawH * 0.5;
          ctx.imageSmoothingEnabled = false;
          for (let b = 0; b < BUCKETS; b++) {
            const cnt = bucketCnt[b];
            if (cnt === 0) continue;
            const srcY = b * atlasSlotPxH;
            const chars = bucketChar[b];
            const xs = bucketX[b];
            const ys = bucketY[b];
            for (let j = 0; j < cnt; j++) {
              const cIdx = chars[j];
              if (cIdx <= 0 || cIdx >= RAMP_LEN) continue;
              const dx = Math.round((offX + xs[j] * scale - halfW) * dpr) / dpr;
              const dy = Math.round((offY + ys[j] * scale - halfH) * dpr) / dpr;
              ctx.drawImage(
                atlasCanvas,
                cIdx * atlasSlotPxW,
                srcY,
                atlasSlotPxW,
                atlasSlotPxH,
                dx,
                dy,
                drawW,
                drawH,
              );
            }
          }
        } else {
          // Single-matrix GPU zoom transform: zero per-cell coordinate scaling or rounding jitter
          const portraitSlotW = atlasSlotW / atlasScale;
          const portraitSlotH = atlasSlotH / atlasScale;
          const halfPW = portraitSlotW * 0.5;
          const halfPH = portraitSlotH * 0.5;
          ctx.setTransform(dpr * scale, 0, 0, dpr * scale, offX * dpr, offY * dpr);
          ctx.imageSmoothingEnabled = true;
          for (let b = 0; b < BUCKETS; b++) {
            const cnt = bucketCnt[b];
            if (cnt === 0) continue;
            const srcY = b * atlasSlotPxH;
            const chars = bucketChar[b];
            const xs = bucketX[b];
            const ys = bucketY[b];
            for (let j = 0; j < cnt; j++) {
              const cIdx = chars[j];
              if (cIdx <= 0 || cIdx >= RAMP_LEN) continue;
              ctx.drawImage(
                atlasCanvas,
                cIdx * atlasSlotPxW,
                srcY,
                atlasSlotPxW,
                atlasSlotPxH,
                xs[j] - halfPW,
                ys[j] - halfPH,
                portraitSlotW,
                portraitSlotH,
              );
            }
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        ctx.imageSmoothingEnabled = prevSmooth;
      } else {
        ctx.font = `500 ${fontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (let b = 0; b < BUCKETS; b++) {
          const cnt = bucketCnt[b];
          if (cnt === 0) continue;
          ctx.fillStyle = palette.stops[b];
          const chars = bucketChar[b];
          const xs = bucketX[b];
          const ys = bucketY[b];
          for (let j = 0; j < cnt; j++) {
            ctx.fillText(RAMP[chars[j]] ?? " ", offX + xs[j] * scale, offY + ys[j] * scale);
          }
        }
      }

      // =====================================================================
      // RENDER PASS 2: 1-BLIT GPU BILINEAR BLOOM (zero per-cell fillText)
      // =====================================================================
      if (glowEnabledRef.current && glowCtx) {
        const gw = glowCanvas.width;
        const gh = glowCanvas.height;

        glowCtx.setTransform(1, 0, 0, 1, 0, 0);
        glowCtx.clearRect(0, 0, gw, gh);
        glowCtx.imageSmoothingEnabled = true;
        glowCtx.drawImage(canvas, 0, 0, gw, gh);

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = frameTimeEmaMs > 22 ? 0.16 : 0.22;
        ctx.drawImage(glowCanvas, 0, 0, vw, vh);

        if (glowCtx2 && frameTimeEmaMs < 22) {
          const gw2 = glowCanvas2.width;
          const gh2 = glowCanvas2.height;
          glowCtx2.setTransform(1, 0, 0, 1, 0, 0);
          glowCtx2.clearRect(0, 0, gw2, gh2);
          glowCtx2.imageSmoothingEnabled = true;
          glowCtx2.drawImage(glowCanvas, 0, 0, gw2, gh2);
          ctx.globalAlpha = 0.12;
          ctx.drawImage(glowCanvas2, 0, 0, vw, vh);
        }
        ctx.restore();
      }

      // Subtle gallery vignette border (cached offscreen canvas)
      if (vignetteCtx) {
        ctx.drawImage(vignetteCanvas, 0, 0, vw, vh);
      }

      renderedFrames++;
      if (!readySignaled && renderedFrames >= 2 && fontsReady) {
        readySignaled = true;
        onFirstPaintRef.current?.();
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    // Non-intrusive inspection hook matching wallpaper.js for automated verification
    (window as unknown as Record<string, unknown>).__WALLPAPER__ = {
      setElapsed(t: number) {
        manualElapsed = t;
      },
      clearElapsed() {
        manualElapsed = null;
        startTime = performance.now();
      },
      setBlink(b: number | null) {
        eyeSystem.forcedBlink = b;
      },
      setCursor(x: number, y: number) {
        cursor.onMove(x, y, false);
      },
      clearCursor() {
        cursor.onLeave(false);
      },
      getStats() {
        return {
          cells: N,
          scale: camera.scale,
          baseScale: camera.baseScale,
          zoomProgress: camera.zoomProgress,
          blink: eyeSystem.blink,
          gazeX: (eyeSystem.gazeLX + eyeSystem.gazeRX) * 0.5,
          gazeY: (eyeSystem.gazeLY + eyeSystem.gazeRY) * 0.5,
          gazeLX: eyeSystem.gazeLX,
          gazeLY: eyeSystem.gazeLY,
          gazeRX: eyeSystem.gazeRX,
          gazeRY: eyeSystem.gazeRY,
          cursorPresence: cursor.presence,
          hoverRadius: 48,
          maxDispPx: lastMaxDispPx,
          faceMaxDispPx: lastFaceDispPx,
          hairMaxDispPx: lastHairDispPx,
          ripples: ripples.length,
          avgFrameMs: frameTimeEmaMs,
          usingAtlas: usedAtlasLastFrame,
          atlasRebuilds: atlasRebuildCount,
          exportCleanSnapshot: () => renderCleanSnapshotRef.current?.() ?? null,
          theme: themeRef.current,
          hasEyes,
          screenBbox: {
            left: offXGlobal(subLeft, camera),
            top: offYGlobal(subTop, camera),
            right: offXGlobal(subRight, camera),
            bottom: offYGlobal(subBottom, camera),
          },
        };
      },
    };

    function offXGlobal(px: number, cam: typeof camera) {
      return cam.offsetX + px * cam.scale;
    }
    function offYGlobal(py: number, cam: typeof camera) {
      return cam.offsetY + py * cam.scale;
    }

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      active = false;
      clearTimeout(fontTimeout);
      if (rafId) cancelAnimationFrame(rafId);
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      renderCleanSnapshotRef.current = null;
      clearCursorTriggerRef.current = null;
      entranceTriggerRef.current = null;
      manualGustTriggerRef.current = null;
      manualBlinkTriggerRef.current = null;
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerLeave);
      window.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onPointerLeave);
      window.removeEventListener("resize", onResize);
      delete (window as unknown as Record<string, unknown>).__WALLPAPER__;
    };
  }, [data]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      className="fixed inset-0 block h-dvh w-screen touch-none bg-black select-none"
    />
  );
});
