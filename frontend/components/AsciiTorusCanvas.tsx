"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const LUM_CHARS = ".,-~:;=!*#$@";

export function AsciiTorusCanvas({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const COLS = 56;
    const ROWS = 26;
    const BUFFER_LEN = COLS * ROWS;
    const zBuffer = new Float32Array(BUFFER_LEN);
    const charBuffer = new Int16Array(BUFFER_LEN);

    let width = 0;
    let height = 0;
    let dpr = 1;
    let angleA = 0.65;
    let angleB = 0.35;
    let frameId = 0;
    let lastTime = performance.now();

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      width = Math.max(120, rect.width);
      height = Math.max(120, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };

    const drawTorusFrame = () => {
      zBuffer.fill(0);
      charBuffer.fill(-1);

      const cosA = Math.cos(angleA);
      const sinA = Math.sin(angleA);
      const cosB = Math.cos(angleB);
      const sinB = Math.sin(angleB);

      // 3D torus surface integration matching reference ASCII donut geometry
      for (let theta = 0; theta < Math.PI * 2; theta += 0.07) {
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        for (let phi = 0; phi < Math.PI * 2; phi += 0.025) {
          const sinP = Math.sin(phi);
          const cosP = Math.cos(phi);

          const circleX = cosT + 2.0;
          const invZ = 1.0 / (sinP * circleX * sinA + sinT * cosA + 5.0);
          const tVal = sinP * circleX * cosA - sinT * sinA;

          const x = Math.floor(
            COLS * 0.5 + (COLS * 0.54) * invZ * (cosP * circleX * cosB - tVal * sinB),
          );
          const y = Math.floor(
            ROWS * 0.5 + (ROWS * 0.68) * invZ * (cosP * circleX * sinB + tVal * cosB),
          );

          if (x < 0 || x >= COLS || y < 0 || y >= ROWS) continue;

          const idx = x + COLS * y;
          if (invZ > zBuffer[idx]) {
            const lum = Math.floor(
              8.0 *
                ((sinT * sinA - sinP * cosT * cosA) * cosB -
                  sinP * cosT * sinA -
                  sinT * cosA -
                  cosP * cosT * sinB),
            );
            zBuffer[idx] = invZ;
            charBuffer[idx] = Math.max(0, Math.min(LUM_CHARS.length - 1, lum));
          }
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cellW = width / COLS;
      const cellH = height / ROWS;
      const fontSize = Math.max(7, Math.min(cellH * 0.98, cellW * 1.65));
      ctx.font = `500 ${fontSize.toFixed(1)}px var(--font-mono), ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const gridW = COLS * (fontSize * 0.60);
      const gridH = ROWS * (fontSize * 0.96);
      const startX = (width - gridW) * 0.5;
      const startY = (height - gridH) * 0.5;
      const stepX = fontSize * 0.60;
      const stepY = fontSize * 0.96;

      for (let row = 0; row < ROWS; row++) {
        const py = startY + (row + 0.5) * stepY;
        for (let col = 0; col < COLS; col++) {
          const lumIdx = charBuffer[col + COLS * row];
          if (lumIdx < 0) continue;

          const t = lumIdx / (LUM_CHARS.length - 1);
          const shade = Math.round(115 + t * 140);
          ctx.fillStyle = `rgb(${shade}, ${shade}, ${Math.min(255, shade + 4)})`;
          ctx.fillText(LUM_CHARS[lumIdx], startX + (col + 0.5) * stepX, py);
        }
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;

      if (!reducedMotion.matches) {
        angleA += dt * 1.45;
        angleB += dt * 0.85;
      }

      drawTorusFrame();

      if (!reducedMotion.matches) {
        frameId = requestAnimationFrame(tick);
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      resize();
      if (reducedMotion.matches) drawTorusFrame();
    });

    const onMotionChange = () => {
      cancelAnimationFrame(frameId);
      lastTime = performance.now();
      if (reducedMotion.matches) {
        drawTorusFrame();
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    resize();
    resizeObserver.observe(parent);
    reducedMotion.addEventListener("change", onMotionChange);

    if (reducedMotion.matches) {
      drawTorusFrame();
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      reducedMotion.removeEventListener("change", onMotionChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn("block size-full", className)}
    />
  );
}
