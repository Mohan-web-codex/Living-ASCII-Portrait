"use client";

import React, { useEffect, useRef } from "react";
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

// Alphanumeric sibling pools sorted by optical density for seamless symbol/digit/letter morphing
const ALPHANUM_TIERS: Array<[string, string, string]> = [
  [" ", " ", " "],
  [".", ".", "'"],
  [",", "`", "."],
  [":", ";", "i"],
  [";", ":", "l"],
  ["-", "~", "r"],
  ["~", "-", "c"],
  ["=", "1", "v"],
  ["+", "7", "x"],
  ["*", "z", "t"],
  ["!", "s", "n"],
  ["?", "2", "o"],
  ["#", "3", "e"],
  ["%", "5", "a"],
  ["@", "4", "u"],
  ["0", "9", "g"],
  ["8", "6", "b"],
  ["&", "8", "d"],
  ["$", "0", "M"],
];

const ALPHA_BANDS = 8;
const BAND_ALPHAS = Array.from({ length: ALPHA_BANDS }, (_, k) =>
  Number((0.12 + (k / (ALPHA_BANDS - 1)) * 0.84).toFixed(3)),
);

// Exact wallpaper.js timeline constants (seconds)
const PHASE1_END = 5.0; // 0-5s: top-to-bottom portrait materialization
const REVEAL_END = 7.0; // 5-7s: 2-second full portrait reveal hold
const ZOOM_END = 10.4; // 7-10.4s: smooth cinematic zoom toward face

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

export type GyroStatus = "unsupported" | "needs-permission" | "active" | "denied";

interface LivingAsciiCanvasProps {
  data: PortraitData;
  gyroEnabled: boolean;
  holdEntrance?: boolean;
  onGyroStatusChange?: (status: GyroStatus) => void;
  onFirstPaint?: () => void;
}

export function LivingAsciiCanvas({
  data,
  gyroEnabled,
  holdEntrance = false,
  onGyroStatusChange,
  onFirstPaint,
}: LivingAsciiCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gyroEnabledRef = useRef(gyroEnabled);
  const holdEntranceRef = useRef(holdEntrance);
  const onGyroStatusRef = useRef(onGyroStatusChange);
  const onFirstPaintRef = useRef(onFirstPaint);
  const entranceTriggerRef = useRef<(() => void) | null>(null);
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
      g.gazeX = dGamma * 0.27;
      g.gazeY = dBeta * 0.17;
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

    const glowCanvas = document.createElement("canvas");
    const glowCtx = glowCanvas.getContext("2d", { alpha: true });

    const COLS = data.cols || 220;
    const ROWS = data.rows || 92;
    const SRC_W = data.srcW || 1024;
    const SRC_H = data.srcH || 576;
    const CELL_W = SRC_W / COLS;
    const CELL_H = SRC_H / ROWS;
    const RAMP = data.ramp || " .,:;-~=+*!?#%@08&$";
    const RAMP_LEN = RAMP.length;

    // Build unified character pool: [0..RAMP_LEN-1] = exact RAMP, followed by density-matched digits/letters
    const charPool: string[] = Array.from(RAMP);
    const charToPoolIdx = new Map<string, number>();
    for (let k = 0; k < charPool.length; k++) {
      charToPoolIdx.set(charPool[k], k);
    }
    const ensurePoolChar = (ch: string): number => {
      const existing = charToPoolIdx.get(ch);
      if (existing !== undefined) return existing;
      const idx = charPool.length;
      charPool.push(ch);
      charToPoolIdx.set(ch, idx);
      return idx;
    };
    const tierPoolMap: number[][] = ALPHANUM_TIERS.map(([sym, dig, letCh], tierIdx) => [
      tierIdx < RAMP_LEN ? tierIdx : ensurePoolChar(sym),
      ensurePoolChar(dig),
      ensurePoolChar(letCh),
    ]);
    const fallPoolIndices = FALL_GLYPHS.map((ch) => ensurePoolChar(ch));

    const FACE_CX = (data.faceCenter?.[0] ?? 0.5) * SRC_W;
    const FACE_CY = (data.faceCenter?.[1] ?? 0.39) * SRC_H;
    const leftEye = data.eyes.left;
    const rightEye = data.eyes.right;
    const EYE_MID_X = ((leftEye.cx + rightEye.cx) * 0.5) * SRC_W;
    const EYE_MID_Y = ((leftEye.cy + rightEye.cy) * 0.5) * SRC_H;

    // Optional detected iris rest coordinates (fallback to wallpaper.js resting center)
    const leftRestU =
      leftEye.irisCx !== undefined
        ? clamp((leftEye.irisCx - leftEye.cx) / Math.max(leftEye.rx, 1e-4), -0.25, 0.25)
        : -0.05;
    const leftRestV =
      leftEye.irisCy !== undefined
        ? clamp((leftEye.irisCy - leftEye.cy) / Math.max(leftEye.ry, 1e-4), -0.25, 0.25)
        : -0.04;
    const rightRestU =
      rightEye.irisCx !== undefined
        ? clamp((rightEye.irisCx - rightEye.cx) / Math.max(rightEye.rx, 1e-4), -0.25, 0.25)
        : -0.05;
    const rightRestV =
      rightEye.irisCy !== undefined
        ? clamp((rightEye.irisCy - rightEye.cy) / Math.max(rightEye.ry, 1e-4), -0.25, 0.25)
        : -0.04;

    const bounds = data.subjectBounds ?? [0.12, 0.04, 0.88, 1.0];
    const subLeft = bounds[0] * SRC_W;
    const subTop = bounds[1] * SRC_H;
    const subRight = bounds[2] * SRC_W;
    const subBottom = bounds[3] * SRC_H;
    const subW = Math.max(SRC_W * 0.38, subRight - subLeft);
    const subH = Math.max(SRC_H * 0.45, subBottom - subTop);
    const subCx = (subLeft + subRight) * 0.5;
    const subCy = (subTop + subBottom) * 0.5;
    const faceBoxW = (data.faceBox?.w ?? 0.19) * SRC_W;

    // Monochrome / cool-silver palette buckets (16 levels, pure black background)
    const BUCKETS = 16;
    const PALETTE: string[] = new Array(BUCKETS);
    for (let i = 0; i < BUCKETS; i++) {
      const t = i / (BUCKETS - 1);
      const v = Math.round(32 + t * 223);
      const r = Math.min(255, Math.round(v * (0.97 + 0.03 * t)));
      const g = Math.min(255, Math.round(v * (0.985 + 0.015 * t)));
      const b = Math.min(255, Math.round(v + (t > 0.65 ? (t - 0.65) * 10 : 0)));
      PALETTE[i] = `rgb(${r},${g},${b})`;
    }

    // Typed arrays for zero-GC 60 FPS performance
    const rawCells = data.cells;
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

      baseX[i] = (col + 0.5) * CELL_W;
      baseY[i] = (row + 0.5) * CELL_H;
      baseIdx[i] = idx;
      baseLum[i] = lum;
      regionArr[i] = reg;
      hairWeight[i] = hw;
      hairStrand[i] = hs;
      hairZone[i] = hz;

      if (reg === R_EYE_L || reg === R_EYE_R) {
        eyeU[i] = uOrEdge / 100;
        eyeV[i] = vInt / 100;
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

    const bucketChar = Array.from({ length: BUCKETS }, () => new Uint8Array(N));
    const bucketX = Array.from({ length: BUCKETS }, () => new Float32Array(N));
    const bucketY = Array.from({ length: BUCKETS }, () => new Float32Array(N));
    const bucketCnt = new Int32Array(BUCKETS);

    const glowChar = new Uint8Array(N);
    const glowX = new Float32Array(N);
    const glowY = new Float32Array(N);
    const glowAlpha = new Float32Array(N);
    let glowCnt = 0;

    // Pre-allocated dual-glyph optical cross-fade buffers (grouped by alpha band & luminance bucket)
    const morphTotalBuckets = ALPHA_BANDS * BUCKETS;
    const morphCapPerBucket = Math.max(64, Math.ceil(N * 0.25));
    const morphChar = Array.from(
      { length: morphTotalBuckets },
      () => new Uint8Array(morphCapPerBucket),
    );
    const morphX = Array.from(
      { length: morphTotalBuckets },
      () => new Float32Array(morphCapPerBucket),
    );
    const morphY = Array.from(
      { length: morphTotalBuckets },
      () => new Float32Array(morphCapPerBucket),
    );
    const morphCnt = new Int32Array(morphTotalBuckets);

    // =========================================================================
    // 1. VIEWPORT & CAMERA SYSTEM (Phase 3 Cinematic Zoom, NO manual zoom-out)
    // =========================================================================
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const camera = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      baseScale: 1,
      baseOffsetX: 0,
      baseOffsetY: 0,
      zoomProgress: 0,

      resize() {
        vw = window.innerWidth;
        vh = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.round(vw * dpr);
        canvas.height = Math.round(vh * dpr);
        canvas.style.width = `${vw}px`;
        canvas.style.height = `${vh}px`;

        glowCanvas.width = Math.max(1, Math.round(vw * 0.28));
        glowCanvas.height = Math.max(1, Math.round(vh * 0.28));

        const aspect = vw / Math.max(1, vh);
        if (aspect >= 1.28) {
          const sH = vh / SRC_H;
          const sW = (vw * 0.96) / Math.max(subW, SRC_W * 0.65);
          this.baseScale = Math.min(sH, sW);
          this.baseOffsetX = vw * 0.5 - subCx * this.baseScale;
          this.baseOffsetY =
            subBottom >= SRC_H * 0.94
              ? vh - SRC_H * this.baseScale
              : vh * 0.5 - subCy * this.baseScale;
        } else {
          // Mobile / tall portrait screens: fit active subject cleanly without horizontal overflow
          this.baseScale = Math.min((vw * 0.94) / subW, (vh * 0.92) / subH);
          this.baseOffsetX = vw * 0.5 - subCx * this.baseScale;
          this.baseOffsetY =
            subBottom >= SRC_H * 0.94 && aspect >= 0.9
              ? vh - SRC_H * this.baseScale
              : vh * 0.5 - subCy * this.baseScale;
        }
      },

      update(elapsed: number) {
        const zp = smootherstep(REVEAL_END, ZOOM_END, elapsed);
        this.zoomProgress = zp;

        const aspect = vw / Math.max(1, vh);
        const desiredCloseHeight = 325;
        const desiredCloseWidth =
          aspect < 1.0 ? Math.max(330, faceBoxW * 2.05) : 465;
        const closeScale = Math.min(
          vh / desiredCloseHeight,
          vw / desiredCloseWidth,
        );
        const minZoomMult = aspect < 1.0 ? 1.35 : 1.48;
        const maxZoomMult = aspect < 1.0 ? 1.78 : 2.12;
        const targetScale = Math.max(
          this.baseScale * minZoomMult,
          Math.min(this.baseScale * maxZoomMult, closeScale),
        );

        const postZoom = smoothstep(ZOOM_END, ZOOM_END + 2.5, elapsed);
        const breathZoom =
          postZoom * (Math.sin((elapsed - ZOOM_END) * 0.34) * 0.022);
        const breathPanX =
          postZoom * (Math.sin((elapsed - ZOOM_END) * 0.23) * 4.5);
        const breathPanY =
          postZoom * (Math.cos((elapsed - ZOOM_END) * 0.29) * 3.0);

        const focusX = FACE_CX + breathPanX;
        const focusY = FACE_CY + 6 + breathPanY;

        const curScale = this.baseScale + (targetScale - this.baseScale) * zp;
        const finalScale = curScale * (1 + breathZoom);

        const closeOffsetX = vw * 0.5 - focusX * finalScale;
        const closeOffsetY = vh * 0.495 - focusY * finalScale;

        this.scale = finalScale;
        this.offsetX = this.baseOffsetX + (closeOffsetX - this.baseOffsetX) * zp;
        this.offsetY = this.baseOffsetY + (closeOffsetY - this.baseOffsetY) * zp;

        canvas.dataset.zoom = (finalScale / Math.max(this.baseScale, 1e-4)).toFixed(3);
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
    // 2. FALLING AMBIENT DIGITAL DUST (135 particles, Phase 1 Materialization)
    // =========================================================================
    const dustXMin = Math.max(0, subLeft - 45);
    const dustSpan = Math.max(240, Math.min(SRC_W, subRight + 45) - dustXMin);
    const INTRO_PARTICLES = 135;
    const introP = Array.from({ length: INTRO_PARTICLES }, (_, k) => ({
      x: dustXMin + hash01(k * 9.1) * dustSpan,
      y: -hash01(k * 5.7) * 380,
      speed: 90 + hash01(k * 3.3) * 155,
      swayAmp: 3 + hash01(k * 7.9) * 8,
      swayFreq: 1.2 + hash01(k * 2.1) * 1.8,
      phase: hash01(k * 13.7) * Math.PI * 2,
      glyphIdx: 1 + Math.floor(hash01(k * 17.3) * 5),
      lum: 75 + Math.floor(hash01(k * 19.1) * 115),
    }));

    // =========================================================================
    // 3. LAYER 1: CONTINUOUS FLOWING HAIR + 54 STRAY DRIFT PARTICLES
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

    function computeWindState(t: number) {
      const gust =
        0.72 +
        0.28 * Math.sin(t * 0.41) +
        0.18 * Math.sin(t * 0.73 + 1.4) +
        0.12 * Math.cos(t * 0.19 - 0.8);
      const crossDraft =
        Math.sin(t * 0.33 + 0.6) * 0.55 + Math.cos(t * 0.58) * 0.3;
      return { gust, crossDraft };
    }

    // =========================================================================
    // 4. LAYER 5: INTERACTIVE POINTER/TOUCH REPULSION + 8 RIPPLE RINGS
    // =========================================================================
    const MAX_RIPPLES = 8;
    const ripples: Array<{
      x: number;
      y: number;
      radius: number;
      maxRadius: number;
      strength: number;
      age: number;
      life: number;
    }> = [];

    const cursor = {
      sx: -9999,
      sy: -9999,
      px: -9999,
      py: -9999,
      prevPx: -9999,
      prevPy: -9999,
      vx: 0,
      vy: 0,
      speed: 0,
      active: false,
      isTouch: false,
      idleTime: 10,
      rippleCooldown: 0,

      onMove(clientX: number, clientY: number, isTouch = false) {
        this.sx = clientX;
        this.sy = clientY;
        this.active = true;
        this.isTouch = isTouch;
        this.idleTime = 0;
      },

      onLeave() {
        this.active = false;
        this.isTouch = false;
        this.vx = 0;
        this.vy = 0;
        this.speed = 0;
      },

      update(dt: number) {
        this.idleTime += dt;
        this.rippleCooldown = Math.max(0, this.rippleCooldown - dt);

        if (this.active) {
          const newPx = camera.screenToPortraitX(this.sx);
          const newPy = camera.screenToPortraitY(this.sy);
          if (this.prevPx < -5000) {
            this.prevPx = newPx;
            this.prevPy = newPy;
          }
          const rawVx = (newPx - this.prevPx) / Math.max(dt, 0.008);
          const rawVy = (newPy - this.prevPy) / Math.max(dt, 0.008);
          const damp = 1 - Math.exp(-dt * 12);
          this.vx += (clamp(rawVx, -900, 900) - this.vx) * damp;
          this.vy += (clamp(rawVy, -900, 900) - this.vy) * damp;
          this.speed = Math.hypot(this.vx, this.vy);
          this.px = newPx;
          this.py = newPy;
          this.prevPx = newPx;
          this.prevPy = newPy;

          if (this.speed > 55 && this.rippleCooldown <= 0) {
            if (ripples.length >= MAX_RIPPLES) ripples.shift();
            ripples.push({
              x: newPx,
              y: newPy,
              radius: 10,
              maxRadius: 95 + Math.min(85, this.speed * 0.14),
              strength: Math.min(1.0, 0.35 + this.speed / 480),
              age: 0,
              life: 0.95,
            });
            this.rippleCooldown = 0.11;
          }
        } else {
          const decay = Math.exp(-dt * 7);
          this.vx *= decay;
          this.vy *= decay;
          this.speed *= decay;
          this.prevPx = -9999;
          this.prevPy = -9999;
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
    // 5. LAYER 2: REALISTIC ALMOND ASCII EYES (BLINKING + GAZE TRACKING)
    // =========================================================================
    const eyeSystem = {
      blink: 0,
      blinkState: "idle" as "idle" | "closing" | "hold" | "opening",
      blinkTimer: 0,
      nextBlinkIn: 6.25,
      doubleBlinkPending: false,
      forcedBlink: null as number | null,

      gazeX: 0,
      gazeY: 0,
      targetGazeX: 0,
      targetGazeY: 0,
      idleSaccadeTimer: 2.2,
      idleTargetX: 0,
      idleTargetY: 0,
      shimmerPulse: 0,

      update(dt: number, elapsed: number) {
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
            const closeDur = 0.078;
            this.blinkTimer += dt;
            const p = clamp(this.blinkTimer / closeDur, 0, 1);
            this.blink = p * p * (2.2 - 1.2 * p);
            if (p >= 1) {
              this.blink = 1;
              this.blinkState = "hold";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "hold") {
            const holdDur = 0.036;
            this.blinkTimer += dt;
            this.blink = 1;
            if (this.blinkTimer >= holdDur) {
              this.blinkState = "opening";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "opening") {
            const openDur = 0.145;
            this.blinkTimer += dt;
            const p = clamp(this.blinkTimer / openDur, 0, 1);
            const inv = 1 - p;
            this.blink = inv * inv * inv;
            if (p >= 1) {
              this.blink = 0;
              this.blinkState = "idle";
              if (this.doubleBlinkPending) {
                this.doubleBlinkPending = false;
                this.nextBlinkIn = 0.19 + Math.random() * 0.11;
              } else {
                this.nextBlinkIn = 2.7 + Math.random() * 3.7;
                this.doubleBlinkPending = Math.random() < 0.17;
              }
            }
          }
        }

        this.idleSaccadeTimer -= dt;
        if (this.idleSaccadeTimer <= 0) {
          this.idleSaccadeTimer = 2.2 + Math.random() * 3.6;
          this.idleTargetX = (Math.random() - 0.5) * 0.14;
          this.idleTargetY = (Math.random() - 0.5) * 0.08;
        }

        const cursorActiveWeight = cursor.active
          ? clamp(1 - cursor.idleTime / 4.5, 0, 1)
          : 0;
        if (cursorActiveWeight > 0.02 && elapsed > 4.2) {
          const dx = cursor.px - EYE_MID_X;
          const dy = cursor.py - EYE_MID_Y;
          const cx = Math.atan(dx / 155) * (2 / Math.PI) * 0.27;
          const cy = Math.atan(dy / 135) * (2 / Math.PI) * 0.17;
          this.targetGazeX =
            cx * cursorActiveWeight + this.idleTargetX * (1 - cursorActiveWeight);
          this.targetGazeY =
            cy * cursorActiveWeight + this.idleTargetY * (1 - cursorActiveWeight);
        } else if (
          gyroRef.current.active &&
          (gyroEnabledRef.current || gyroAutoRef.current) &&
          elapsed > 4.2
        ) {
          this.targetGazeX = gyroRef.current.gazeX;
          this.targetGazeY = gyroRef.current.gazeY;
        } else {
          this.targetGazeX = this.idleTargetX;
          this.targetGazeY = this.idleTargetY;
        }

        const lerpRate = 1 - Math.exp(-dt * 5.8);
        this.gazeX += (this.targetGazeX - this.gazeX) * lerpRate;
        this.gazeY += (this.targetGazeY - this.gazeY) * lerpRate;

        this.shimmerPulse =
          0.5 + 0.5 * Math.sin(elapsed * 2.15) * Math.cos(elapsed * 0.87 + 0.5);
      },

      evaluateEyeCell(i: number, origLum: number, isLeft: boolean) {
        const u = eyeU[i];
        const v = eyeV[i];
        const b = this.blink;

        const lidTop = -1.06 + b * 1.76;
        const lidBot = 1.06 - b * 0.18;

        const dome = Math.cos(u * 1.25) * 34 + Math.sin((v + 0.55) * 1.25) * 24;
        const creaseShadow = smoothstep(-0.35, -1.0, v) * 36;
        const microTex = (seedA[i] - 0.5) * 14;
        const lidSkinLum = clamp(154 + dome - creaseShadow + microTex, 68, 212);

        if (v < lidTop - 0.19) {
          return { lum: lidSkinLum, shimmer: 0, isLidSkin: true };
        }

        if (b > 0.05 && v <= lidTop + 0.18) {
          const edgeDist = Math.abs(v - lidTop) / 0.185;
          const lashLum = 8 + edgeDist * edgeDist * 42;
          return { lum: lashLum, shimmer: 0, isLidSkin: false };
        }

        if (b > 0.18 && v > lidBot) {
          return {
            lum: clamp(lidSkinLum * 0.9, 58, 185),
            shimmer: 0,
            isLidSkin: true,
          };
        }

        let lum = origLum;
        const gx = this.gazeX;
        const gy = this.gazeY;

        const restU = isLeft ? leftRestU : rightRestU;
        const restV = isLeft ? leftRestV : rightRestV;
        const irisRU = 0.42;
        const irisRV = 0.66;

        const dRest = Math.hypot((u - restU) / irisRU, (v - restV) / irisRV);
        const dNew = Math.hypot(
          (u - (restU + gx)) / irisRU,
          (v - (restV + gy)) / irisRV,
        );

        const mRest = 1 - smoothstep(0.55, 1.15, dRest);
        const mNew = 1 - smoothstep(0.55, 1.15, dNew);

        const deltaIris = mNew - mRest;
        lum -= deltaIris * 128;

        if (deltaIris < -0.08) {
          lum = Math.max(lum, 138 + -deltaIris * 58);
        }

        const catchU = restU + gx + 0.18;
        const catchV = restV + gy - 0.22;
        const dCatch = Math.hypot((u - catchU) / 0.25, (v - catchV) / 0.36);
        const catchAmt = (1 - smoothstep(0.0, 1.0, dCatch)) * (1 - b);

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

    const onPointerDown = (e: PointerEvent) => {
      const isTouch = e.pointerType === "touch";
      cursor.onMove(e.clientX, e.clientY, isTouch);
      if (ripples.length >= MAX_RIPPLES) ripples.shift();
      ripples.push({
        x: camera.screenToPortraitX(e.clientX),
        y: camera.screenToPortraitY(e.clientY),
        radius: 8,
        maxRadius: 155,
        strength: 1.0,
        age: 0,
        life: 1.1,
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      const isTouch = e.pointerType === "touch";
      cursor.onMove(e.clientX, e.clientY, isTouch);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        cursor.onLeave();
      }
    };

    const onPointerLeave = () => {
      cursor.onLeave();
    };

    const onResize = () => camera.resize();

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
    let frameTimeEmaMs = 16.6;

    entranceTriggerRef.current = () => {
      startTime = performance.now();
      lastTime = startTime;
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

    // Optional URL query inspection overrides (inactive during normal viewing)
    const params = new URLSearchParams(window.location.search);
    if (params.has("_t")) {
      const tVal = parseFloat(params.get("_t") ?? "");
      if (!Number.isNaN(tVal)) manualElapsed = tVal;
    }
    if (params.has("_blink")) {
      const bVal = parseFloat(params.get("_blink") ?? "");
      if (!Number.isNaN(bVal)) eyeSystem.forcedBlink = clamp(bVal, 0, 1);
    }

    const renderFrame = (now: number) => {
      const rawDt = (now - lastTime) * 0.001;
      const dt = clamp(rawDt, 0.001, 0.05);
      lastTime = now;
      frameTimeEmaMs = frameTimeEmaMs * 0.9 + rawDt * 1000 * 0.1;

      const reduced = reducedMotion.matches;
      const elapsed =
        manualElapsed !== null
          ? manualElapsed
          : reduced
            ? ZOOM_END + 1.0
            : holdEntranceRef.current
              ? 0
              : (now - startTime) * 0.001;

      camera.update(elapsed);
      cursor.update(dt);
      eyeSystem.update(dt, elapsed);

      const wind = computeWindState(elapsed);
      const hairFlowStrength = reduced ? 0 : smoothstep(0.6, 5.4, elapsed);
      const liveRamp = reduced ? 0 : smoothstep(3.8, 6.2, elapsed);
      const breathPhase = elapsed * 1.15;
      const bodyBreathY = Math.sin(breathPhase) * 0.72 * liveRamp;
      const handBreathY = Math.sin(breathPhase - 0.35) * 0.44 * liveRamp;
      const faceBreathY = Math.sin(breathPhase - 0.55) * 0.28 * liveRamp;
      const faceBreathX = Math.sin(elapsed * 0.42) * 0.16 * liveRamp;

      bucketCnt.fill(0);
      morphCnt.fill(0);
      glowCnt = 0;

      const scale = camera.scale;
      const offX = camera.offsetX;
      const offY = camera.offsetY;
      const interactRamp = reduced ? 0 : smoothstep(2.5, 5.2, elapsed);
      const curRadius = 96;
      const curRadiusSq = curRadius * curRadius;

      const springK = 28.0;
      const damping = Math.exp(-dt * 7.8);
      let frameMaxDispPx = 0;
      const allowMorph = !reduced && frameTimeEmaMs < 26;
      let activeMorphDraws = 0;
      const maxMorphDraws = frameTimeEmaMs > 21 ? 450 : 1200;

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
        let extraGlow = 0;
        let poolIdxA = charIdx;
        let poolIdxB = charIdx;
        let morphFrac = 0;

        // ---- PHASE 1: PORTRAIT MATERIALIZATION (smooth 350ms settle morph) ----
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

          const gStepFloat = (elapsed * 12 + seedB[i] * 10) % fallPoolIndices.length;
          const gStep0 = Math.floor(gStepFloat) % fallPoolIndices.length;
          const fallGlyphPool = fallPoolIndices[gStep0];
          const timeToLock = tLock - elapsed;
          if (timeToLock > 0.35) {
            poolIdxA = fallGlyphPool;
            poolIdxB = fallGlyphPool;
            morphFrac = 0;
          } else {
            const settleP = smoothstep(0, 1, 1 - timeToLock / 0.35);
            poolIdxA = fallGlyphPool;
            poolIdxB = charIdx;
            morphFrac = settleP;
          }
          lum = Math.max(lum, 150) * matAlpha;
        } else if (!reduced) {
          const sinceLock = elapsed - tLock;
          if (sinceLock < 0.42) {
            const gleam = 1 - sinceLock / 0.42;
            const g2 = gleam * gleam;
            lum = Math.min(255, lum + g2 * 65);
            extraGlow += g2 * 0.45;
          }
        }

        let hairWaveCrest = 0;
        let hairW = 0;

        // ---- LAYER 1: CONTINUOUS FLOWING HAIR ----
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

          hairWaveCrest = waveCrest;
          px += waveX;
          py += waveY;

          if (elapsed >= tLock && charIdx > 0) {
            const lumRipple = waveCrest * 26 * hw;
            lum = clamp(lum + lumRipple, 28, 255);
            if (waveCrest > 0.62 && lum > 155) {
              extraGlow += (waveCrest - 0.62) * 0.45 * hw;
            }
          }
        } else if (reg === R_EYE_L || reg === R_EYE_R) {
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
            poolIdxA = charIdx;
            poolIdxB = charIdx;
            morphFrac = 0;
            extraGlow += res.shimmer * 0.78;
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

        // ---- LAYER 4: SEAMLESS DUAL-GLYPH LIQUID-INK MORPHING & SHIMMER ----
        if (
          !reduced &&
          elapsed >= tLock &&
          charIdx > 0 &&
          reg !== R_BINDI &&
          reg !== R_EYE_L &&
          reg !== R_EYE_R
        ) {
          const flicker = Math.sin(
            elapsed * (1.35 + seedA[i] * 1.9) + seedB[i] * 62.8,
          );
          const hiWeight = lum > 155 ? 0.92 : 0.42;
          lum = clamp(lum + flicker * 9.5 * hiWeight, 22, 255);

          // Continuous floating-point morph phase (zero Math.round snapping)
          const slowDrift =
            Math.sin(elapsed * (0.55 + seedA[i] * 0.45) + seedB[i] * 62.8) * 0.55 +
            Math.sin(elapsed * (0.28 + seedC[i] * 0.25) + seedA[i] * 31.4) * 0.25;
          const hairShift = reg === R_HAIR ? hairWaveCrest * 1.15 * hairW : 0;
          const cFloat = clamp(charIdx + slowDrift + hairShift, 1, RAMP_LEN - 1.001);
          const idx0 = Math.floor(cFloat);
          const idx1 = Math.min(RAMP_LEN - 1, idx0 + 1);
          const densityFrac = smoothstep(0.0, 1.0, cFloat - idx0);

          // ~32% of midtone/hair cells gently cycle between density-matched symbols, digits, and letters
          if (seedC[i] > 0.68 && charIdx >= 3) {
            const cyclePeriod = 2.2 + seedB[i] * 3.3;
            const ringPhase = ((elapsed / cyclePeriod + seedA[i] * 3.0) % 3 + 3) % 3;
            const r0 = Math.floor(ringPhase) % 3;
            const r1 = (r0 + 1) % 3;
            const ringFrac = smoothstep(0.0, 1.0, ringPhase - Math.floor(ringPhase));

            const tier = tierPoolMap[clamp(idx0, 1, tierPoolMap.length - 1)];
            if (densityFrac > 0.5 && idx1 !== idx0) {
              poolIdxA = tier[r0];
              poolIdxB = tierPoolMap[clamp(idx1, 1, tierPoolMap.length - 1)][r1];
              morphFrac = 0.5 * ringFrac + 0.5 * densityFrac;
            } else {
              poolIdxA = tier[r0];
              poolIdxB = tier[r1];
              morphFrac = ringFrac;
            }
          } else {
            poolIdxA = idx0;
            poolIdxB = idx1;
            morphFrac = densityFrac;
          }
          charIdx = morphFrac >= 0.5 ? idx1 : idx0;
        }

        // ---- LAYER 5: INTERACTIVE CURSOR/TOUCH DISPLACEMENT & RIPPLES ----
        let forceX = 0;
        let forceY = 0;
        let rippleGlint = 0;

        if (!reduced && interactRamp > 0.01 && elapsed >= tLock) {
          const resp =
            reg === R_HAIR
              ? 1.72
              : reg === R_EYE_L || reg === R_EYE_R || reg === R_BINDI
                ? 0.24
                : reg === R_FACE
                  ? 0.42
                  : 0.92;

          if (cursor.active) {
            const dx = px - cursor.px;
            const dy = py - cursor.py;
            const d2 = dx * dx + dy * dy;
            if (d2 < curRadiusSq && d2 > 0.001) {
              const dist = Math.sqrt(d2);
              const falloff = 1 - dist / curRadius;
              const smoothF = falloff * falloff * (3 - 2 * falloff);
              const nx = dx / dist;
              const ny = dy / dist;

              const push = 310 * smoothF * resp * interactRamp;
              forceX += nx * push - ny * push * 0.16;
              forceY += ny * push + nx * push * 0.16;

              if (reg === R_HAIR && cursor.speed > 12) {
                const drag = smoothF * 0.52 * hairWeight[i] * interactRamp;
                forceX += cursor.vx * drag;
                forceY += cursor.vy * drag;
              }

              rippleGlint += smoothF * 28 * resp;
            }
          }

          for (let r = 0; r < ripples.length; r++) {
            const rp = ripples[r];
            const dx = px - rp.x;
            const dy = py - rp.y;
            const dist = Math.hypot(dx, dy);
            const band = Math.abs(dist - rp.radius);
            if (band < 26 && dist > 1) {
              const wave = Math.cos((band / 26) * Math.PI * 0.5);
              const env = (1 - rp.age / rp.life) * rp.strength * wave * wave;
              const nx = dx / dist;
              const ny = dy / dist;
              const rPush = 240 * env * resp * interactRamp;
              forceX += nx * rPush;
              forceY += ny * rPush;
              rippleGlint += env * 34;
            }
          }
        }

        const vx = (curVelX[i] + (forceX - curOffX[i] * springK) * dt) * damping;
        const vy = (curVelY[i] + (forceY - curOffY[i] * springK) * dt) * damping;
        let ox = curOffX[i] + vx * dt;
        let oy = curOffY[i] + vy * dt;

        const maxDisp =
          reg === R_HAIR
            ? 34
            : reg === R_FACE ||
                reg === R_EYE_L ||
                reg === R_EYE_R ||
                reg === R_BINDI
              ? 7.5
              : 20;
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

        px += ox;
        py += oy;

        const dispPx = dMag * scale;
        if (dispPx > frameMaxDispPx) frameMaxDispPx = dispPx;

        if (rippleGlint > 0.5 && charIdx > 0) {
          lum = clamp(lum + rippleGlint, 0, 255);
          extraGlow += Math.min(0.45, rippleGlint / 90);
        }

        if (charIdx <= 0 || lum < 16) continue;

        const sx = offX + px * scale;
        const sy = offY + py * scale;

        if (sx < -24 || sx > vw + 24 || sy < -24 || sy > vh + 24) continue;

        const bIdx = clamp(
          Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
          0,
          BUCKETS - 1,
        );

        if (
          allowMorph &&
          poolIdxA !== poolIdxB &&
          morphFrac > 0.06 &&
          morphFrac < 0.94 &&
          activeMorphDraws < maxMorphDraws
        ) {
          const a0 = clamp(Math.pow(Math.cos(morphFrac * Math.PI * 0.5), 0.78), 0.12, 0.96);
          const a1 = clamp(Math.pow(Math.sin(morphFrac * Math.PI * 0.5), 0.78), 0.12, 0.96);
          const band0 = clamp(
            Math.round(((a0 - 0.12) / 0.84) * (ALPHA_BANDS - 1)),
            0,
            ALPHA_BANDS - 1,
          );
          const band1 = clamp(
            Math.round(((a1 - 0.12) / 0.84) * (ALPHA_BANDS - 1)),
            0,
            ALPHA_BANDS - 1,
          );
          const mb0 = band0 * BUCKETS + bIdx;
          const mb1 = band1 * BUCKETS + bIdx;
          const mPos0 = morphCnt[mb0];
          const mPos1 = morphCnt[mb1];
          if (mPos0 < morphCapPerBucket && mPos1 < morphCapPerBucket) {
            morphChar[mb0][mPos0] = poolIdxA;
            morphX[mb0][mPos0] = sx;
            morphY[mb0][mPos0] = sy;
            morphCnt[mb0] = mPos0 + 1;

            morphChar[mb1][mPos1] = poolIdxB;
            morphX[mb1][mPos1] = sx;
            morphY[mb1][mPos1] = sy;
            morphCnt[mb1] = mPos1 + 1;
            activeMorphDraws++;
          } else {
            const pos = bucketCnt[bIdx]++;
            bucketChar[bIdx][pos] = morphFrac >= 0.5 ? poolIdxB : poolIdxA;
            bucketX[bIdx][pos] = sx;
            bucketY[bIdx][pos] = sy;
          }
        } else {
          const chosenPool = morphFrac >= 0.5 ? poolIdxB : poolIdxA;
          const pos = bucketCnt[bIdx]++;
          bucketChar[bIdx][pos] = chosenPool;
          bucketX[bIdx][pos] = sx;
          bucketY[bIdx][pos] = sy;
        }

        if (lum > 186 || extraGlow > 0.14) {
          const gStrength = clamp(
            ((lum - 180) / 75) * 0.55 + extraGlow,
            0.1,
            1.0,
          );
          glowChar[glowCnt] = morphFrac >= 0.5 ? poolIdxB : poolIdxA;
          glowX[glowCnt] = sx;
          glowY[glowCnt] = sy;
          glowAlpha[glowCnt] = gStrength;
          glowCnt++;
        }
      }

      lastMaxDispPx = frameMaxDispPx;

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
          const p = introP[k];
          const py = ((p.y + elapsed * p.speed) % (SRC_H + 140)) - 70;
          const distAhead = py - frontierY;
          if (distAhead > 110 || py < -30) continue;
          const localFade = dustFade * (1 - smoothstep(15, 110, distAhead));
          const lum = p.lum * localFade;
          if (lum < 22) continue;

          const px =
            p.x + Math.sin(elapsed * p.swayFreq + p.phase) * p.swayAmp;
          const sx = offX + px * scale;
          const sy = offY + py * scale;
          if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

          const bIdx = clamp(
            Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
            0,
            BUCKETS - 1,
          );
          const pos = bucketCnt[bIdx]++;
          bucketChar[bIdx][pos] = p.glyphIdx;
          bucketX[bIdx][pos] = sx;
          bucketY[bIdx][pos] = sy;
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

          const lum = (92 + 78 * arc) * strayRamp;
          if (lum < 22) continue;

          const bIdx = clamp(
            Math.floor(((lum - 16) / 239) * (BUCKETS - 1)),
            0,
            BUCKETS - 1,
          );
          const pos = bucketCnt[bIdx]++;
          bucketChar[bIdx][pos] = sp.glyphIdx;
          bucketX[bIdx][pos] = sx;
          bucketY[bIdx][pos] = sy;
        }
      }

      // =====================================================================
      // RENDER PASS 1: PURE #000000 BACKGROUND + CRISP RETINA ASCII CHARS
      // =====================================================================
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, vw, vh);

      const fontSize = Math.max(5.5, CELL_H * scale * 1.13);
      ctx.font = `500 ${fontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let b = 0; b < BUCKETS; b++) {
        const cnt = bucketCnt[b];
        if (cnt === 0) continue;
        ctx.fillStyle = PALETTE[b];
        const chars = bucketChar[b];
        const xs = bucketX[b];
        const ys = bucketY[b];
        for (let j = 0; j < cnt; j++) {
          ctx.fillText(charPool[chars[j]], xs[j], ys[j]);
        }
      }

      // Draw actively cross-fading dual-glyph pairs with equal-perception optical alpha
      for (let ab = 0; ab < ALPHA_BANDS; ab++) {
        let bandHasAny = false;
        const baseBand = ab * BUCKETS;
        for (let b = 0; b < BUCKETS; b++) {
          if (morphCnt[baseBand + b] > 0) {
            bandHasAny = true;
            break;
          }
        }
        if (!bandHasAny) continue;
        ctx.globalAlpha = BAND_ALPHAS[ab];
        for (let b = 0; b < BUCKETS; b++) {
          const mb = baseBand + b;
          const cnt = morphCnt[mb];
          if (cnt === 0) continue;
          ctx.fillStyle = PALETTE[b];
          const chars = morphChar[mb];
          const xs = morphX[mb];
          const ys = morphY[mb];
          for (let j = 0; j < cnt; j++) {
            ctx.fillText(charPool[chars[j]], xs[j], ys[j]);
          }
        }
      }
      ctx.globalAlpha = 1.0;

      // =====================================================================
      // RENDER PASS 2: SUBTLE SILVER-WHITE QUARTER-RES BLOOM
      // =====================================================================
      if (glowCnt > 0 && glowCtx) {
        const gw = glowCanvas.width;
        const gh = glowCanvas.height;
        const gsx = gw / vw;
        const gsy = gh / vh;

        glowCtx.clearRect(0, 0, gw, gh);
        const gFontSize = Math.max(2.5, fontSize * gsy * 1.18);
        glowCtx.font = `600 ${gFontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", monospace`;
        glowCtx.textAlign = "center";
        glowCtx.textBaseline = "middle";
        glowCtx.fillStyle = "rgba(236, 244, 255, 0.85)";

        for (let j = 0; j < glowCnt; j++) {
          if (glowAlpha[j] > 0.22) {
            glowCtx.fillText(
              charPool[glowChar[j]],
              glowX[j] * gsx,
              glowY[j] * gsy,
            );
          }
        }

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.28;
        if ("filter" in ctx && frameTimeEmaMs < 24) {
          ctx.filter = "blur(3.5px)";
        }
        ctx.drawImage(glowCanvas, 0, 0, vw, vh);
        ctx.restore();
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
        cursor.onLeave();
      },
      getStats() {
        return {
          cells: N,
          scale: camera.scale,
          baseScale: camera.baseScale,
          zoomProgress: camera.zoomProgress,
          blink: eyeSystem.blink,
          gazeX: eyeSystem.gazeX,
          gazeY: eyeSystem.gazeY,
          maxDispPx: lastMaxDispPx,
          ripples: ripples.length,
        };
      },
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      clearTimeout(fontTimeout);
      cancelAnimationFrame(rafId);
      entranceTriggerRef.current = null;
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
      aria-label="Interactive Living ASCII Portrait"
      className="fixed inset-0 block h-dvh w-screen touch-none bg-black select-none"
    />
  );
}
