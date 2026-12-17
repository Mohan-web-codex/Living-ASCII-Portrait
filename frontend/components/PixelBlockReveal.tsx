"use client";

import React, { useEffect, useMemo, useRef } from "react";

interface PixelBlockRevealProps {
  active: boolean;
  onComplete: () => void;
  onQuarterReach?: () => void;
  durationMs?: number;
}

const TOTAL_TILES = 60; // 10x6 on desktop (>= sm), 6x10 on mobile (< sm)
const TILE_FADE_MS = 280;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function PixelBlockReveal({
  active,
  onComplete,
  onQuarterReach,
  durationMs = 1020,
}: PixelBlockRevealProps) {
  const tileRefs = useRef<Array<HTMLDivElement | null>>([]);
  const onCompleteRef = useRef(onComplete);
  const onQuarterRef = useRef(onQuarterReach);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    onQuarterRef.current = onQuarterReach;
  }, [onQuarterReach]);

  // Deterministic subtle jitter per tile so radial wave feels organic, not mechanical
  const tileJitters = useMemo(() => {
    const jitters = new Float32Array(TOTAL_TILES);
    let seed = 0x51a7f3 + TOTAL_TILES * 131;
    for (let i = 0; i < TOTAL_TILES; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      jitters[i] = (seed % 1000) / 1000;
    }
    return jitters;
  }, []);

  useEffect(() => {
    if (!active) {
      for (let i = 0; i < TOTAL_TILES; i++) {
        const el = tileRefs.current[i];
        if (el) {
          el.style.opacity = "1";
          el.style.transform = "scale(1)";
        }
      }
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reducedMotion.matches) {
      onQuarterRef.current?.();
      const t = setTimeout(() => {
        for (let i = 0; i < TOTAL_TILES; i++) {
          const el = tileRefs.current[i];
          if (el) {
            el.style.opacity = "0";
            el.style.transform = "scale(0.72)";
          }
        }
        onCompleteRef.current();
      }, 110);
      return () => clearTimeout(t);
    }

    const isDesktop = window.innerWidth >= 640;
    const cols = isDesktop ? 10 : 6;
    const rows = isDesktop ? 6 : 10;
    const centerX = 0.5;
    const centerY = 0.43; // Slightly upper-center aligned with face/portrait focus
    const maxDist = Math.hypot(centerX, 1 - centerY);
    const maxDelay = Math.max(120, durationMs - TILE_FADE_MS);

    const tileDelays = new Float32Array(TOTAL_TILES);
    for (let idx = 0; idx < TOTAL_TILES; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const nx = (col + 0.5) / cols;
      const ny = (row + 0.5) / rows;
      const distNorm = clamp01(Math.hypot(nx - centerX, ny - centerY) / maxDist);
      // Outward radial wave from face center + gentle deterministic jitter
      const frac = clamp01(distNorm * 0.84 + tileJitters[idx] * 0.16);
      tileDelays[idx] = frac * maxDelay;
    }

    const start = performance.now();
    let rafId = 0;
    let quarterFired = false;
    let completed = false;

    const step = (now: number) => {
      const elapsed = now - start;
      const p = clamp01(elapsed / durationMs);

      if (!quarterFired && p >= 0.25) {
        quarterFired = true;
        onQuarterRef.current?.();
      }

      for (let idx = 0; idx < TOTAL_TILES; idx++) {
        const el = tileRefs.current[idx];
        if (!el) continue;
        const localP = clamp01((elapsed - tileDelays[idx]) / TILE_FADE_MS);
        const eased = easeInOutCubic(localP);
        el.style.opacity = (1 - eased).toFixed(4);
        el.style.transform = `scale(${(1 - 0.28 * eased).toFixed(4)})`;
      }

      if (p < 1) {
        rafId = requestAnimationFrame(step);
      } else if (!completed) {
        completed = true;
        if (!quarterFired) {
          quarterFired = true;
          onQuarterRef.current?.();
        }
        onCompleteRef.current();
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [active, durationMs, tileJitters]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 grid grid-cols-6 grid-rows-10 sm:grid-cols-10 sm:grid-rows-6"
    >
      {Array.from({ length: TOTAL_TILES }).map((_, idx) => (
        <div
          key={idx}
          ref={(el) => {
            tileRefs.current[idx] = el;
          }}
          style={{
            opacity: 1,
            transform: "scale(1)",
            willChange: active ? "opacity, transform" : undefined,
          }}
          className="bg-black"
        />
      ))}
    </div>
  );
}
