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

const EMERGE_GLYPHS = [".", ":", "*", "+"];
const LID_SKIN_RAMP = [4, 6, 7, 8, 9, 12, 13, 14, 15];

const REVEAL_DURATION = 3.2;
const REVEAL_BAND_ROWS = 6.0;

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 3.5;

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
  onGyroStatusChange?: (status: GyroStatus) => void;
  onFirstPaint?: () => void;
}

export function LivingAsciiCanvas({
  data,
  gyroEnabled,
  onGyroStatusChange,
  onFirstPaint,
}: LivingAsciiCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gyroEnabledRef = useRef(gyroEnabled);
  const onGyroStatusRef = useRef(onGyroStatusChange);
  const onFirstPaintRef = useRef(onFirstPaint);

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
    const canvas = canvasRef.current;
    if (!canvas || !data || !data.cells?.length) return;

    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) return;

    const glowCanvas = document.createElement("canvas");
    const glowCtx = glowCanvas.getContext("2d", { alpha: true });

    const COLS = data.cols;
    const ROWS = data.rows;
    const SRC_W = data.srcW;
    const SRC_H = data.srcH;
    const CELL_W = SRC_W / COLS;
    const CELL_H = SRC_H / ROWS;
    const RAMP = data.ramp || " .,:;-~=+*!?#%@08&$";
    const RAMP_LEN = RAMP.length;
    const EMERGE_INDICES = EMERGE_GLYPHS.map((ch, k) => {
      const idx = RAMP.indexOf(ch);
      return idx > 0 ? idx : clamp(1 + k * 2, 1, RAMP_LEN - 1);
    });

    const FACE_CX = (data.faceCenter?.[0] ?? 0.5) * SRC_W;

    const leftEye = data.eyes.left;
    const rightEye = data.eyes.right;
    const EYE_MID_X = ((leftEye.cx + rightEye.cx) * 0.5) * SRC_W;
    const EYE_MID_Y = ((leftEye.cy + rightEye.cy) * 0.5) * SRC_H;

    // Exact normalized iris rest positions inside each detected eye contour
    const leftRestU =
      leftEye.irisCx !== undefined
        ? clamp((leftEye.irisCx - leftEye.cx) / Math.max(leftEye.rx, 1e-4), -0.35, 0.35)
        : 0;
    const leftRestV =
      leftEye.irisCy !== undefined
        ? clamp((leftEye.irisCy - leftEye.cy) / Math.max(leftEye.ry, 1e-4), -0.35, 0.35)
        : 0;
    const rightRestU =
      rightEye.irisCx !== undefined
        ? clamp((rightEye.irisCx - rightEye.cx) / Math.max(rightEye.rx, 1e-4), -0.35, 0.35)
        : 0;
    const rightRestV =
      rightEye.irisCy !== undefined
        ? clamp((rightEye.irisCy - rightEye.cy) / Math.max(rightEye.ry, 1e-4), -0.35, 0.35)
        : 0;

    const leftIrisRU =
      leftEye.irisRadius !== undefined
        ? clamp(leftEye.irisRadius / Math.max(leftEye.rx, 1e-4), 0.28, 0.52)
        : 0.38;
    const leftIrisRV = clamp(
      leftIrisRU * (leftEye.rx / Math.max(leftEye.ry, 1e-4)),
      0.44,
      0.78,
    );
    const rightIrisRU =
      rightEye.irisRadius !== undefined
        ? clamp(rightEye.irisRadius / Math.max(rightEye.rx, 1e-4), 0.28, 0.52)
        : 0.38;
    const rightIrisRV = clamp(
      rightIrisRU * (rightEye.rx / Math.max(rightEye.ry, 1e-4)),
      0.44,
      0.78,
    );

    // Clamp gaze shift strictly to +-1.2..1.8 cells inside eye sclera boundaries
    const avgEyeRxPx = ((leftEye.rx + rightEye.rx) * 0.5) * SRC_W;
    const avgEyeRyPx = ((leftEye.ry + rightEye.ry) * 0.5) * SRC_H;
    const maxGazeU = clamp((1.65 * CELL_W) / Math.max(avgEyeRxPx, 1), 0.14, 0.26);
    const maxGazeV = clamp((1.25 * CELL_H) / Math.max(avgEyeRyPx, 1), 0.10, 0.20);

    const bounds = data.subjectBounds ?? [0, 0, 1, 1];
    const subLeft = bounds[0] * SRC_W;
    const subTop = bounds[1] * SRC_H;
    const subRight = bounds[2] * SRC_W;
    const subBottom = bounds[3] * SRC_H;
    const subW = Math.max(SRC_W * 0.35, subRight - subLeft);
    const subH = Math.max(SRC_H * 0.35, subBottom - subTop);
    const subCx = (subLeft + subRight) * 0.5;
    const subCy = (subTop + subBottom) * 0.5;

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

    const seedA = new Float32Array(N);
    const seedB = new Float32Array(N);
    const seedC = new Float32Array(N);

    const cellRow = new Float32Array(N);
    const revealJitter = new Float32Array(N);

    const curOffX = new Float32Array(N);
    const curOffY = new Float32Array(N);
    const curVelX = new Float32Array(N);
    const curVelY = new Float32Array(N);

    const hairEdgeIndices: number[] = [];

    for (let i = 0; i < N; i++) {
      const cell = rawCells[i];
      const col = cell[0];
      const row = cell[1];
      const idx = cell[2];
      const lum = cell[3];
      const reg = cell[4];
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
        hairEdgeIndices.push(i);
      }

      const r1 = hash01(i * 1.13 + row * 7.3 + col * 3.1);
      const r2 = hash01(i * 2.71 + col * 11.9 + row * 1.7);
      const r3 = hash01(i * 4.37 + row * 5.9 + col * 13.3);
      seedA[i] = r1;
      seedB[i] = r2;
      seedC[i] = r3;

      cellRow[i] = row;
      // Per-cell deterministic jitter (0..10 rows) for a scattered cascading frontier
      revealJitter[i] = hash01(col * 17.3 + row * 31.7 + i * 0.37) * 10.0;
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

    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const camera = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      baseScale: 1,
      fitScale: 1,
      userZoom: 1,
      panX: 0,
      panY: 0,
      userInteracted: false,
      resetting: false,
      anchorX: subCx,
      anchorY: subCy,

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

        const fitW = (vw * 0.92) / subW;
        const fitH = (vh * 0.90) / subH;
        this.baseScale = Math.min(fitW, fitH);
        this.clampPan();
      },

      clampPan() {
        if (this.userZoom <= 1.01) {
          this.panX = 0;
          this.panY = 0;
          return;
        }
        const activeScale = this.baseScale * this.userZoom;
        const drawnW = subW * activeScale;
        const drawnH = subH * activeScale;
        const slackT = clamp((this.userZoom - 1.0) / 0.5, 0, 1);
        const maxPanX =
          Math.max(0, (drawnW - vw) * 0.5) +
          Math.min(drawnW * 0.22, vw * 0.12) * slackT;
        const maxPanY =
          Math.max(0, (drawnH - vh) * 0.5) +
          Math.min(drawnH * 0.22, vh * 0.12) * slackT;
        this.panX = clamp(this.panX, -maxPanX, maxPanX);
        this.panY = clamp(this.panY, -maxPanY, maxPanY);
      },

      zoomAt(screenX: number, screenY: number, nextZoomRaw: number) {
        const prevZoom = this.userZoom;
        const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
        if (Math.abs(nextZoom - prevZoom) < 1e-5) return;

        this.userInteracted = true;
        this.resetting = false;

        const cx0 = vw * 0.5 + this.panX;
        const cy0 = vh * 0.5 + this.panY;
        const ratio = nextZoom / prevZoom;

        const cx1 = screenX - (screenX - cx0) * ratio;
        const cy1 = screenY - (screenY - cy0) * ratio;

        this.userZoom = nextZoom;
        if (nextZoom <= 1.01) {
          this.panX = 0;
          this.panY = 0;
        } else if (nextZoom < prevZoom) {
          const recenterRatio = (nextZoom - 1.0) / Math.max(prevZoom - 1.0, 1e-4);
          const anchorPanX = cx1 - vw * 0.5;
          const anchorPanY = cy1 - vh * 0.5;
          const scaledPanX = this.panX * recenterRatio;
          const scaledPanY = this.panY * recenterRatio;
          this.panX =
            Math.abs(anchorPanX) < Math.abs(scaledPanX) ? anchorPanX : scaledPanX;
          this.panY =
            Math.abs(anchorPanY) < Math.abs(scaledPanY) ? anchorPanY : scaledPanY;
        } else {
          this.panX = cx1 - vw * 0.5;
          this.panY = cy1 - vh * 0.5;
        }
        this.clampPan();
      },

      panBy(dx: number, dy: number) {
        if (this.userZoom <= 1.01) {
          this.panX = 0;
          this.panY = 0;
          return;
        }
        this.userInteracted = true;
        this.resetting = false;
        this.panX += dx;
        this.panY += dy;
        this.clampPan();
      },

      resetView() {
        this.userInteracted = false;
        this.resetting = true;
      },

      update(dt: number, _elapsed: number, reduced: boolean) {
        this.userZoom = clamp(this.userZoom, MIN_ZOOM, MAX_ZOOM);

        if (this.resetting) {
          if (reduced) {
            this.userZoom = MIN_ZOOM;
            this.panX = 0;
            this.panY = 0;
            this.resetting = false;
          } else {
            const rate = 1 - Math.exp(-dt * 12);
            this.userZoom = clamp(
              this.userZoom + (MIN_ZOOM - this.userZoom) * rate,
              MIN_ZOOM,
              MAX_ZOOM,
            );
            this.panX += (0 - this.panX) * rate;
            this.panY += (0 - this.panY) * rate;
            if (
              Math.abs(this.userZoom - MIN_ZOOM) < 0.002 &&
              Math.hypot(this.panX, this.panY) < 0.4
            ) {
              this.userZoom = MIN_ZOOM;
              this.panX = 0;
              this.panY = 0;
              this.resetting = false;
            }
          }
        } else if (this.userZoom <= 1.01) {
          const recenterRate = reduced ? 1 : 1 - Math.exp(-dt * 14);
          this.panX += (0 - this.panX) * recenterRate;
          this.panY += (0 - this.panY) * recenterRate;
          if (Math.hypot(this.panX, this.panY) < 0.25) {
            this.panX = 0;
            this.panY = 0;
          }
        }

        // Exact fit-to-screen baseline (zoom = 1.0) strictly centered on subject
        this.anchorX = subCx;
        this.anchorY = subCy;

        this.fitScale = this.baseScale;
        this.scale = this.fitScale * this.userZoom;
        this.offsetX = vw * 0.5 + this.panX - this.anchorX * this.scale;
        this.offsetY = vh * 0.5 + this.panY - this.anchorY * this.scale;

        canvas.dataset.zoom = this.userZoom.toFixed(3);
        canvas.dataset.scale = this.scale.toFixed(4);
      },

      screenToPortraitX(sx: number) {
        return (sx - this.offsetX) / this.scale;
      },

      screenToPortraitY(sy: number) {
        return (sy - this.offsetY) / this.scale;
      },
    };

    const STRAY_COUNT = Math.min(36, hairEdgeIndices.length);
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
            (10 + hash01(k * 4.7) * 20),
          driftY: -6 + hash01(k * 15.1) * 22,
          curlFreq: 1.4 + hash01(k * 3.9) * 1.6,
          glyphIdx: 1 + Math.floor(hash01(k * 19.3) * 6),
        });
      }
    }

    function computeWindState(t: number) {
      const gust =
        0.74 +
        0.24 * Math.sin(t * 0.41) +
        0.16 * Math.sin(t * 0.73 + 1.4) +
        0.10 * Math.cos(t * 0.19 - 0.8);
      const crossDraft =
        Math.sin(t * 0.33 + 0.6) * 0.45 + Math.cos(t * 0.58) * 0.25;
      return { gust, crossDraft };
    }

    const gyro = {
      active: false,
      baseBeta: null as number | null,
      gazeX: 0,
      gazeY: 0,
    };

    const MAX_RIPPLES = 6;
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
          this.vx += (clamp(rawVx, -600, 600) - this.vx) * damp;
          this.vy += (clamp(rawVy, -600, 600) - this.vy) * damp;
          this.speed = Math.hypot(this.vx, this.vy);
          this.px = newPx;
          this.py = newPy;
          this.prevPx = newPx;
          this.prevPy = newPy;

          if (this.speed > 75 && this.rippleCooldown <= 0) {
            if (ripples.length >= MAX_RIPPLES) ripples.shift();
            const rScale = 1 / Math.max(camera.scale, 0.45);
            ripples.push({
              x: newPx,
              y: newPy,
              radius: 6 * rScale,
              maxRadius: 56 * rScale,
              strength: Math.min(0.65, 0.25 + this.speed / 650),
              age: 0,
              life: 0.8,
            });
            this.rippleCooldown = 0.14;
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
            rp.radius =
              rp.maxRadius * 0.12 +
              rp.maxRadius * 0.88 * (1 - (1 - p) * (1 - p));
          }
        }
      },
    };

    const eyeSystem = {
      blink: 0,
      blinkState: "idle" as "idle" | "closing" | "hold" | "opening",
      blinkTimer: 0,
      nextBlinkIn: 5.5,
      doubleBlinkPending: false,

      gazeX: 0,
      gazeY: 0,
      targetGazeX: 0,
      targetGazeY: 0,
      idleSaccadeTimer: 2.4,
      idleTargetX: 0,
      idleTargetY: 0,
      shimmerPulse: 0,

      update(dt: number, elapsed: number) {
        if (elapsed > REVEAL_DURATION) {
          if (this.blinkState === "idle") {
            this.nextBlinkIn -= dt;
            if (this.nextBlinkIn <= 0) {
              this.blinkState = "closing";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "closing") {
            const closeDur = 0.135;
            this.blinkTimer += dt;
            const p = clamp(this.blinkTimer / closeDur, 0, 1);
            this.blink = p * p * (2.2 - 1.2 * p);
            if (p >= 1) {
              this.blink = 1;
              this.blinkState = "hold";
              this.blinkTimer = 0;
            }
          } else if (this.blinkState === "hold") {
            const holdDur = 0.038;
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
                this.nextBlinkIn = 0.22 + Math.random() * 0.12;
              } else {
                // Randomized human blink interval 3.5s - 6.5s
                this.nextBlinkIn = 3.5 + Math.random() * 3.0;
                this.doubleBlinkPending = Math.random() < 0.15;
              }
            }
          }
        }

        this.idleSaccadeTimer -= dt;
        if (this.idleSaccadeTimer <= 0) {
          this.idleSaccadeTimer = 2.6 + Math.random() * 3.4;
          this.idleTargetX = (Math.random() - 0.5) * maxGazeU * 0.45;
          this.idleTargetY = (Math.random() - 0.5) * maxGazeV * 0.45;
        }

        const cursorActiveWeight = cursor.active
          ? clamp(1 - cursor.idleTime / 4.0, 0, 1)
          : 0;

        if (cursorActiveWeight > 0.02 && elapsed > 4.0) {
          const dx = cursor.px - EYE_MID_X;
          const dy = cursor.py - EYE_MID_Y;
          const cx = Math.atan(dx / (SRC_W * 0.18)) * (2 / Math.PI) * maxGazeU;
          const cy = Math.atan(dy / (SRC_H * 0.18)) * (2 / Math.PI) * maxGazeV;
          this.targetGazeX =
            cx * cursorActiveWeight +
            this.idleTargetX * (1 - cursorActiveWeight);
          this.targetGazeY =
            cy * cursorActiveWeight +
            this.idleTargetY * (1 - cursorActiveWeight);
        } else if (gyro.active && gyroEnabledRef.current && elapsed > 4.0) {
          this.targetGazeX = clamp(gyro.gazeX, -maxGazeU, maxGazeU);
          this.targetGazeY = clamp(gyro.gazeY, -maxGazeV, maxGazeV);
        } else {
          this.targetGazeX = this.idleTargetX;
          this.targetGazeY = this.idleTargetY;
        }

        const lerpRate = 1 - Math.exp(-dt * 6.2);
        this.gazeX += (this.targetGazeX - this.gazeX) * lerpRate;
        this.gazeY += (this.targetGazeY - this.gazeY) * lerpRate;

        this.shimmerPulse =
          0.5 +
          0.5 *
            Math.sin(elapsed * 2.0) *
            Math.cos(elapsed * 0.85 + 0.5);
      },

      evaluateEyeCell(i: number, origLum: number, isLeft: boolean) {
        const u = eyeU[i];
        const v = eyeV[i];
        const b = this.blink;

        const lidTop = -1.06 + b * 1.76;
        const lidBot = 1.06 - b * 0.18;

        const dome =
          Math.cos(u * 1.25) * 32 + Math.sin((v + 0.55) * 1.25) * 22;
        const creaseShadow = smoothstep(-0.35, -1.0, v) * 34;
        const microTex = (seedA[i] - 0.5) * 12;
        const lidSkinLum = clamp(150 + dome - creaseShadow + microTex, 68, 206);

        if (v < lidTop - 0.19) {
          return { lum: lidSkinLum, shimmer: 0, isLidSkin: true };
        }

        if (b > 0.05 && v <= lidTop + 0.18) {
          const edgeDist = Math.abs(v - lidTop) / 0.185;
          const lashLum = 8 + edgeDist * edgeDist * 40;
          return { lum: lashLum, shimmer: 0, isLidSkin: false };
        }

        if (b > 0.18 && v > lidBot) {
          return {
            lum: clamp(lidSkinLum * 0.9, 58, 180),
            shimmer: 0,
            isLidSkin: true,
          };
        }

        // Shift ONLY the iris/pupil inside this eye's detected sclera contour
        let lum = origLum;
        const gx = this.gazeX;
        const gy = this.gazeY;

        const restU = isLeft ? leftRestU : rightRestU;
        const restV = isLeft ? leftRestV : rightRestV;
        const irisRU = isLeft ? leftIrisRU : rightIrisRU;
        const irisRV = isLeft ? leftIrisRV : rightIrisRV;

        const dRest = Math.hypot((u - restU) / irisRU, (v - restV) / irisRV);
        const dNew = Math.hypot(
          (u - (restU + gx)) / irisRU,
          (v - (restV + gy)) / irisRV,
        );

        const mRest = 1 - smoothstep(0.55, 1.15, dRest);
        const mNew = 1 - smoothstep(0.55, 1.15, dNew);

        const deltaIris = mNew - mRest;
        lum -= deltaIris * 115;

        if (deltaIris < -0.08) {
          lum = Math.max(lum, 142 + -deltaIris * 52);
        }

        const catchU = restU + gx + 0.15;
        const catchV = restV + gy - 0.18;
        const dCatch = Math.hypot(
          (u - catchU) / 0.24,
          (v - catchV) / 0.34,
        );
        const catchAmt = (1 - smoothstep(0.0, 1.0, dCatch)) * (1 - b);

        const shimmerStrength = catchAmt * (0.65 + 0.25 * this.shimmerPulse);
        lum += catchAmt * (52 + 22 * this.shimmerPulse);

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

    const spawnTapRipple = (clientX: number, clientY: number) => {
      if (ripples.length >= MAX_RIPPLES) ripples.shift();
      const rScale = 1 / Math.max(camera.scale, 0.45);
      ripples.push({
        x: camera.screenToPortraitX(clientX),
        y: camera.screenToPortraitY(clientY),
        radius: 6 * rScale,
        maxRadius: 72 * rScale,
        strength: 0.72,
        age: 0,
        life: 0.9,
      });
    };

    // Mouse / Pan & Wheel Zoom State
    let isDragging = false;
    let dragMoved = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let lastDragX = 0;
    let lastDragY = 0;

    // Multi-touch Pinch & Pan State
    let touchMode: "none" | "single" | "pinch" = "none";
    let prevPinchDist = 0;
    let prevPinchMidX = 0;
    let prevPinchMidY = 0;
    let singleTouchStartX = 0;
    let singleTouchStartY = 0;
    let lastSingleTouchX = 0;
    let lastSingleTouchY = 0;
    let singleTouchMoved = false;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    const updateCursorStyle = () => {
      if (isDragging && dragMoved) {
        canvas.style.cursor = "grabbing";
      } else if (camera.userZoom > 1.05) {
        canvas.style.cursor = "grab";
      } else {
        canvas.style.cursor = "default";
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const sensitivity = e.ctrlKey ? 0.006 : 0.0018;
      const factor = Math.exp(-e.deltaY * sensitivity);
      camera.zoomAt(e.clientX, e.clientY, camera.userZoom * factor);
      updateCursorStyle();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      isDragging = true;
      dragMoved = false;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      cursor.onMove(e.clientX, e.clientY, false);
      updateCursorStyle();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (isDragging && (e.buttons & 1) === 1) {
        const totalDist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
        if (totalDist > 4) {
          dragMoved = true;
          camera.panBy(e.clientX - lastDragX, e.clientY - lastDragY);
          updateCursorStyle();
        }
        lastDragX = e.clientX;
        lastDragY = e.clientY;
      } else {
        cursor.onMove(e.clientX, e.clientY, false);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (isDragging && !dragMoved) {
        spawnTapRipple(e.clientX, e.clientY);
      }
      isDragging = false;
      dragMoved = false;
      updateCursorStyle();
    };

    const onPointerLeave = () => {
      isDragging = false;
      dragMoved = false;
      cursor.onLeave();
      updateCursorStyle();
    };

    const onDoubleClick = () => {
      camera.resetView();
      updateCursorStyle();
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        touchMode = "pinch";
        cursor.onLeave();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        prevPinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        prevPinchMidX = (t0.clientX + t1.clientX) * 0.5;
        prevPinchMidY = (t0.clientY + t1.clientY) * 0.5;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        touchMode = "single";
        singleTouchStartX = t.clientX;
        singleTouchStartY = t.clientY;
        lastSingleTouchX = t.clientX;
        lastSingleTouchY = t.clientY;
        singleTouchMoved = false;
        cursor.onMove(t.clientX, t.clientY, true);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        cursor.onLeave();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;

        if (touchMode !== "pinch") {
          touchMode = "pinch";
          prevPinchDist = dist;
          prevPinchMidX = midX;
          prevPinchMidY = midY;
          return;
        }

        const dx = midX - prevPinchMidX;
        const dy = midY - prevPinchMidY;
        if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
          camera.panBy(dx, dy);
        }
        if (prevPinchDist > 8 && dist > 8) {
          const factor = dist / prevPinchDist;
          camera.zoomAt(midX, midY, camera.userZoom * factor);
        }
        prevPinchDist = dist;
        prevPinchMidX = midX;
        prevPinchMidY = midY;
      } else if (e.touches.length === 1 && touchMode === "single") {
        const t = e.touches[0];
        const movedDist = Math.hypot(
          t.clientX - singleTouchStartX,
          t.clientY - singleTouchStartY,
        );
        if (movedDist > 5) singleTouchMoved = true;

        e.preventDefault();
        if (camera.userZoom > 1.05) {
          camera.panBy(t.clientX - lastSingleTouchX, t.clientY - lastSingleTouchY);
          cursor.onLeave();
        } else {
          cursor.onMove(t.clientX, t.clientY, true);
        }
        lastSingleTouchX = t.clientX;
        lastSingleTouchY = t.clientY;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 1 && touchMode === "pinch") {
        const t = e.touches[0];
        touchMode = "single";
        singleTouchStartX = t.clientX;
        singleTouchStartY = t.clientY;
        lastSingleTouchX = t.clientX;
        lastSingleTouchY = t.clientY;
        singleTouchMoved = true;
        return;
      }

      if (e.touches.length === 0) {
        if (touchMode === "single" && !singleTouchMoved) {
          const now = performance.now();
          const tapDist = Math.hypot(
            singleTouchStartX - lastTapX,
            singleTouchStartY - lastTapY,
          );
          if (now - lastTapTime < 300 && tapDist < 32) {
            camera.resetView();
            lastTapTime = 0;
          } else {
            spawnTapRipple(singleTouchStartX, singleTouchStartY);
            lastTapTime = now;
            lastTapX = singleTouchStartX;
            lastTapY = singleTouchStartY;
          }
        }
        touchMode = "none";
        cursor.onLeave();
      }
    };

    const onResize = () => camera.resize();

    const onDeviceOrientation = (e: DeviceOrientationEvent) => {
      if (e.gamma == null || e.beta == null) return;
      if (!gyro.active) {
        gyro.active = true;
        gyro.baseBeta = e.beta;
        onGyroStatusRef.current?.("active");
      }
      const refBeta = gyro.baseBeta ?? 45;
      const dGamma = clamp(e.gamma, -35, 35) / 35;
      const dBeta = clamp(e.beta - refBeta, -28, 28) / 28;
      gyro.gazeX = dGamma * maxGazeU;
      gyro.gazeY = dBeta * maxGazeV;
    };

    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown, { passive: true });
    canvas.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerup", onPointerUp, { passive: true });
    canvas.addEventListener("pointercancel", onPointerLeave, { passive: true });
    canvas.addEventListener("pointerleave", onPointerLeave, { passive: true });
    canvas.addEventListener("dblclick", onDoubleClick, { passive: true });
    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("touchend", onTouchEnd, { passive: true });
    canvas.addEventListener("touchcancel", onTouchEnd, { passive: true });
    window.addEventListener("blur", onPointerLeave, { passive: true });
    window.addEventListener("resize", onResize);

    let lastMaxDispPx = 0;

    // Expose read-only camera & interaction telemetry for inspection & verification
    (window as unknown as Record<string, unknown>).__LIVING_ASCII_CAMERA__ = {
      getState: () => ({
        zoom: camera.userZoom,
        scale: camera.scale,
        fitScale: camera.fitScale,
        panX: camera.panX,
        panY: camera.panY,
      }),
      getInteractionState: () => ({
        maxDispPx: lastMaxDispPx,
        cursorActive: cursor.active,
        isTouch: cursor.isTouch,
      }),
      reset: () => camera.resetView(),
    };

    let gyroListening = false;
    const attachGyro = () => {
      if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) {
        onGyroStatusRef.current?.("unsupported");
        return;
      }
      const DevOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<"granted" | "denied">;
      };
      const isTouchDevice =
        window.matchMedia("(pointer: coarse)").matches ||
        navigator.maxTouchPoints > 0;
      if (typeof DevOrient.requestPermission === "function") {
        if (gyroEnabledRef.current) {
          window.addEventListener("deviceorientation", onDeviceOrientation);
          gyroListening = true;
        } else if (isTouchDevice) {
          onGyroStatusRef.current?.("needs-permission");
        } else {
          onGyroStatusRef.current?.("unsupported");
        }
      } else {
        window.addEventListener("deviceorientation", onDeviceOrientation);
        gyroListening = true;
      }
    };
    attachGyro();

    camera.resize();

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const startTime = performance.now();
    let lastTime = startTime;
    let rafId = 0;
    let paintedOnce = false;

    const renderFrame = (now: number) => {
      const rawDt = (now - lastTime) * 0.001;
      const dt = clamp(rawDt, 0.001, 0.05);
      lastTime = now;

      const reduced = reducedMotion.matches;
      const elapsed = reduced ? REVEAL_DURATION + 1.0 : (now - startTime) * 0.001;

      camera.update(dt, elapsed, reduced);
      cursor.update(dt);
      eyeSystem.update(dt, elapsed);

      const wind = computeWindState(elapsed);
      const hairFlowStrength = reduced ? 0 : smoothstep(0.8, 3.4, elapsed);
      const liveRamp = reduced ? 0 : smoothstep(2.0, 3.6, elapsed);
      const breathPhase = elapsed * 1.15;
      const bodyBreathY = Math.sin(breathPhase) * 0.55 * liveRamp;
      const handBreathY = Math.sin(breathPhase - 0.35) * 0.35 * liveRamp;
      const faceBreathY = Math.sin(breathPhase - 0.55) * 0.22 * liveRamp;
      const faceBreathX = Math.sin(elapsed * 0.42) * 0.12 * liveRamp;

      bucketCnt.fill(0);
      glowCnt = 0;

      const scale = camera.scale;
      const offX = camera.offsetX;
      const offY = camera.offsetY;
      const interactRamp = reduced ? 0 : smoothstep(0.8, 2.8, elapsed);

      const sweepEase = reduced ? 1 : smootherstep(0, REVEAL_DURATION, elapsed);
      const ySweep = reduced ? ROWS + 30 : -8 + sweepEase * (ROWS + 24);

      // Screen-space spring-damper repulsion scaled uniformly by 1 / zoom scale
      const invScale = 1 / Math.max(scale, 0.4);
      const curRadiusScreen = cursor.isTouch ? 75 : 98;
      const maxDispScreen = cursor.isTouch ? 15 : 22;
      const curRadius = curRadiusScreen * invScale;
      const curRadiusSq = curRadius * curRadius;
      const maxCursorDisp = maxDispScreen * invScale;
      const step60 = clamp(dt * 60, 0.25, 2.5);
      const springStiffness = 0.12;
      const springDamping = Math.pow(0.78, step60);
      let frameMaxDispPx = 0;

      for (let i = 0; i < N; i++) {
        const revealDist = ySweep - (cellRow[i] + revealJitter[i]);
        if (revealDist <= 0) continue;

        const revealP =
          reduced || revealDist >= REVEAL_BAND_ROWS
            ? 1
            : revealDist / REVEAL_BAND_ROWS;
        const isLocked = revealP >= 1;

        const reg = regionArr[i];
        const bx = baseX[i];
        const by = baseY[i];

        let px = bx;
        let py = by;
        let lum = baseLum[i];
        let charIdx = baseIdx[i];
        let extraGlow = 0;

        if (!isLocked) {
          const easeP = revealP * (2 - revealP);
          // Subtle downward settle (-6px -> 0px) while fading through sparse glyphs
          py += -6.0 * (1 - easeP) * invScale;
          lum = clamp(
            lum * smoothstep(0.0, 1.0, revealP) + 28 * Math.sin(revealP * Math.PI),
            0,
            255,
          );
          if (revealP < 0.72) {
            const gIdx = clamp(
              Math.floor(
                (revealP / 0.72) * EMERGE_INDICES.length + seedA[i] * 0.45,
              ),
              0,
              EMERGE_INDICES.length - 1,
            );
            charIdx = EMERGE_INDICES[gIdx];
          }
        } else if (!reduced && revealDist < REVEAL_BAND_ROWS + 3.5) {
          const gleam = 1 - (revealDist - REVEAL_BAND_ROWS) / 3.5;
          const g2 = gleam * gleam;
          lum = Math.min(255, lum + g2 * 36);
          extraGlow += g2 * 0.24;
        }

        // Hair flow strictly limited to R_HAIR cells outside face/brow/nose/lip oval
        if (reg === R_HAIR && !reduced) {
          const hw = hairWeight[i] * hairFlowStrength;
          const hs = hairStrand[i];
          const hz = hairZone[i];
          const strandPhase = hs * 0.78 + seedA[i] * 0.35;

          let waveX = 0;
          let waveY = 0;
          let waveCrest = 0;

          if (hz === 0) {
            const w1 = Math.sin(by * 0.022 - elapsed * 1.35 + strandPhase);
            waveX = w1 * 2.0 * hw * wind.gust;
            waveY =
              Math.cos(by * 0.022 - elapsed * 1.35 + strandPhase) * 0.7 * hw;
            waveCrest = w1;
          } else if (hz === 1) {
            const w1 = Math.sin(by * 0.0175 - elapsed * 1.65 + strandPhase);
            const w2 = Math.sin(
              by * 0.036 - elapsed * 2.45 + strandPhase * 1.5,
            );
            waveX = (w1 * 4.2 + w2 * 1.6 + wind.crossDraft * 1.4) * hw * wind.gust;
            waveY =
              (Math.cos(by * 0.0175 - elapsed * 1.65 + strandPhase) * 1.4 +
                w2 * 0.6) *
              hw;
            waveCrest = 0.65 * w1 + 0.35 * w2;
          } else if (hz === 2) {
            const w1 = Math.sin(
              by * 0.0195 - elapsed * 1.52 + strandPhase + 1.9,
            );
            const w2 = Math.sin(
              by * 0.039 - elapsed * 2.35 + strandPhase * 1.4,
            );
            waveX = (w1 * 3.8 + w2 * 1.5 + wind.crossDraft * 1.2) * hw * wind.gust;
            waveY =
              Math.cos(by * 0.0195 - elapsed * 1.52 + strandPhase + 1.9) *
              1.3 *
              hw;
            waveCrest = 0.65 * w1 + 0.35 * w2;
          } else {
            const dirSign = hz === 3 ? -1 : 1;
            const w1 = Math.sin(
              by * 0.026 -
                elapsed * 2.05 +
                strandPhase * 1.25 +
                dirSign * 0.9,
            );
            waveX = w1 * 3.4 * hw * wind.gust;
            waveY =
              Math.cos(by * 0.026 - elapsed * 2.05 + strandPhase) * 1.2 * hw;
            waveCrest = w1;
          }

          px += waveX;
          py += waveY;

          if (isLocked && charIdx > 0) {
            const lumRipple = waveCrest * 18 * hw;
            lum = clamp(lum + lumRipple, 28, 255);
            if (waveCrest > 0.68 && lum > 150) {
              extraGlow += (waveCrest - 0.68) * 0.35 * hw;
            }
          }
        } else if (reg === R_EYE_L || reg === R_EYE_R) {
          px += faceBreathX;
          py += faceBreathY;
          if (isLocked && !reduced) {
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
            extraGlow += res.shimmer * 0.65;
          }
        } else if (reg === R_FACE || reg === R_BINDI) {
          px += faceBreathX;
          py += faceBreathY;
        } else if (reg === R_HAND) {
          px += faceBreathX * 0.55;
          py += handBreathY;
        } else if (reg === R_BODY) {
          py += bodyBreathY;
        }

        // Subtle shimmer on non-eye regions
        if (
          !reduced &&
          isLocked &&
          charIdx > 0 &&
          reg !== R_BINDI &&
          reg !== R_EYE_L &&
          reg !== R_EYE_R
        ) {
          const flicker = Math.sin(
            elapsed * (1.6 + seedA[i] * 2.4) + seedB[i] * 62.8,
          );
          const hiWeight = lum > 160 ? 0.85 : 0.35;
          lum = clamp(lum + flicker * 8.0 * hiWeight, 22, 255);
        }

        // Fluid spring-damper hover & touch repulsion with quadratic falloff
        let targetOx = 0;
        let targetOy = 0;
        let rippleGlint = 0;

        if (!reduced && interactRamp > 0.01 && isLocked) {
          const resp =
            reg === R_HAIR
              ? 1.05
              : reg === R_EYE_L || reg === R_EYE_R || reg === R_BINDI
                ? 0.45
                : reg === R_FACE
                  ? 0.68
                  : 0.9;

          if (cursor.active && !(isDragging && dragMoved)) {
            const dx = px - cursor.px;
            const dy = py - cursor.py;
            const d2 = dx * dx + dy * dy;
            if (d2 < curRadiusSq && d2 > 0.0004) {
              const dist = Math.sqrt(d2);
              const norm = 1 - dist / curRadius;
              const falloff = norm * norm;
              const nx = dx / dist;
              const ny = dy / dist;

              const pushMag = maxCursorDisp * falloff * resp * interactRamp;
              const wakeScale = clamp(cursor.speed / 240, 0, 1) * 0.22;
              const wakeVx =
                cursor.speed > 1
                  ? (cursor.vx / cursor.speed) * pushMag * wakeScale
                  : 0;
              const wakeVy =
                cursor.speed > 1
                  ? (cursor.vy / cursor.speed) * pushMag * wakeScale
                  : 0;

              targetOx += nx * pushMag + wakeVx;
              targetOy += ny * pushMag + wakeVy;
              rippleGlint += falloff * 24 * resp;
            }
          }

          for (let r = 0; r < ripples.length; r++) {
            const rp = ripples[r];
            const dx = px - rp.x;
            const dy = py - rp.y;
            const dist = Math.hypot(dx, dy);
            const bandWidth = 22 * invScale;
            const band = Math.abs(dist - rp.radius);
            if (band < bandWidth && dist > 1) {
              const wave = Math.cos((band / bandWidth) * Math.PI * 0.5);
              const env = (1 - rp.age / rp.life) * rp.strength * wave * wave;
              const nx = dx / dist;
              const ny = dy / dist;
              const rPush = maxCursorDisp * 0.9 * env * resp * interactRamp;
              targetOx += nx * rPush;
              targetOy += ny * rPush;
              rippleGlint += env * 26;
            }
          }
        }

        let ox = curOffX[i];
        let oy = curOffY[i];
        let vx = curVelX[i];
        let vy = curVelY[i];

        if (
          targetOx !== 0 ||
          targetOy !== 0 ||
          Math.abs(ox) > 0.004 ||
          Math.abs(oy) > 0.004 ||
          Math.abs(vx) > 0.004 ||
          Math.abs(vy) > 0.004
        ) {
          const ax = (targetOx - ox) * springStiffness;
          const ay = (targetOy - oy) * springStiffness;
          vx = (vx + ax * step60) * springDamping;
          vy = (vy + ay * step60) * springDamping;
          ox += vx * step60;
          oy += vy * step60;

          const regionCap = maxCursorDisp * 1.18;
          const dMag = Math.hypot(ox, oy);
          if (dMag > regionCap) {
            const s = regionCap / dMag;
            ox *= s;
            oy *= s;
          }

          curOffX[i] = ox;
          curOffY[i] = oy;
          curVelX[i] = vx;
          curVelY[i] = vy;

          px += ox;
          py += oy;

          const dispPx = Math.hypot(ox, oy) * scale;
          if (dispPx > frameMaxDispPx) frameMaxDispPx = dispPx;

          const dispFrac = dispPx / Math.max(maxDispScreen, 1);
          if (dispFrac > 0.4 && charIdx > 0) {
            const energy = clamp((dispFrac - 0.4) / 0.6, 0, 1);
            lum = clamp(lum + 18 + energy * 34, 0, 255);
            extraGlow += 0.1 + energy * 0.24;
            const flickerTick = Math.floor(elapsed * 18 + seedA[i] * 7) % 4;
            const flickerOffset =
              flickerTick === 0 ? -1 : flickerTick === 2 ? 1 : 0;
            charIdx = clamp(charIdx + flickerOffset, 1, RAMP_LEN - 1);
          }
        } else {
          curOffX[i] = 0;
          curOffY[i] = 0;
          curVelX[i] = 0;
          curVelY[i] = 0;
        }

        if (rippleGlint > 0.5 && charIdx > 0) {
          lum = clamp(lum + rippleGlint, 0, 255);
          extraGlow += Math.min(0.32, rippleGlint / 90);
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
        const pos = bucketCnt[bIdx]++;
        bucketChar[bIdx][pos] = charIdx;
        bucketX[bIdx][pos] = sx;
        bucketY[bIdx][pos] = sy;

        if (lum > 192 || extraGlow > 0.16) {
          const gStrength = clamp(
            ((lum - 186) / 70) * 0.5 + extraGlow,
            0.08,
            0.9,
          );
          glowChar[glowCnt] = charIdx;
          glowX[glowCnt] = sx;
          glowY[glowCnt] = sy;
          glowAlpha[glowCnt] = gStrength;
          glowCnt++;
        }
      }

      lastMaxDispPx = frameMaxDispPx;

      if (!reduced && elapsed > REVEAL_DURATION && strayParticles.length > 0) {
        const strayRamp = smoothstep(REVEAL_DURATION, REVEAL_DURATION + 2.5, elapsed);
        for (let k = 0; k < strayParticles.length; k++) {
          const sp = strayParticles[k];
          const hi = sp.homeIdx;
          if (ySweep < cellRow[hi] + revealJitter[hi] + REVEAL_BAND_ROWS) continue;

          const cycle = ((elapsed + sp.phase) % sp.period) / sp.period;
          if (cycle > 0.68) continue;
          const p = cycle / 0.68;
          const arc = Math.sin(p * Math.PI);
          const arcSmooth = arc * arc;

          const px =
            baseX[hi] +
            sp.driftX * arcSmooth * wind.gust +
            Math.sin(p * Math.PI * 2 * sp.curlFreq + sp.phase) * 4.5 * arc;
          const py =
            baseY[hi] +
            sp.driftY * arcSmooth +
            Math.cos(p * Math.PI * 2 + sp.phase) * 3.5 * arc;

          const sx = offX + px * scale;
          const sy = offY + py * scale;
          if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

          const lum = (84 + 72 * arc) * strayRamp;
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

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, vw, vh);

      const fontSize = Math.max(4.5, CELL_H * scale * 0.96);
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
          ctx.fillText(RAMP[chars[j]], xs[j], ys[j]);
        }
      }

      if (glowCnt > 0 && glowCtx) {
        const gw = glowCanvas.width;
        const gh = glowCanvas.height;
        const gsx = gw / vw;
        const gsy = gh / vh;

        glowCtx.clearRect(0, 0, gw, gh);
        const gFontSize = Math.max(2.5, fontSize * gsy * 1.15);
        glowCtx.font = `600 ${gFontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", monospace`;
        glowCtx.textAlign = "center";
        glowCtx.textBaseline = "middle";
        glowCtx.fillStyle = "rgba(236, 244, 255, 0.82)";

        for (let j = 0; j < glowCnt; j++) {
          if (glowAlpha[j] > 0.24) {
            glowCtx.fillText(
              RAMP[glowChar[j]],
              glowX[j] * gsx,
              glowY[j] * gsy,
            );
          }
        }

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.24;
        if ("filter" in ctx) {
          ctx.filter = "blur(3px)";
        }
        ctx.drawImage(glowCanvas, 0, 0, vw, vh);
        ctx.restore();
      }

      if (!paintedOnce) {
        paintedOnce = true;
        onFirstPaintRef.current?.();
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerLeave);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("blur", onPointerLeave);
      window.removeEventListener("resize", onResize);
      if (gyroListening) {
        window.removeEventListener("deviceorientation", onDeviceOrientation);
      }
      delete (window as unknown as Record<string, unknown>).__LIVING_ASCII_CAMERA__;
    };
  }, [data, gyroEnabled]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Interactive Living ASCII Portrait"
      className="fixed inset-0 block h-dvh w-screen touch-none bg-black select-none"
    />
  );
}
