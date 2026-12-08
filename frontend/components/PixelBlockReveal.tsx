"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

interface PixelBlockRevealProps {
  active: boolean;
  onComplete: () => void;
  durationMs?: number;
}

const TOTAL_TILES = 60; // 10x6 on desktop (>= sm), 6x10 on mobile (< sm)

export function PixelBlockReveal({
  active,
  onComplete,
  durationMs = 650,
}: PixelBlockRevealProps) {
  const [hiddenTiles, setHiddenTiles] = useState<Set<number>>(() => new Set());
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const shuffledIndices = useMemo(() => {
    const indices = Array.from({ length: TOTAL_TILES }, (_, i) => i);
    let seed = 0x51a7f3 + TOTAL_TILES * 131;
    for (let i = indices.length - 1; i > 0; i--) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }
    return indices;
  }, []);

  useEffect(() => {
    if (!active) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reducedMotion.matches) {
      const t = setTimeout(() => {
        setHiddenTiles(new Set(shuffledIndices));
        onCompleteRef.current();
      }, 60);
      return () => clearTimeout(t);
    }

    const start = performance.now();
    let rafId = 0;
    let completed = false;

    const step = (now: number) => {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / durationMs);
      const eased = p < 0.3 ? p * 0.7 : 0.21 + ((p - 0.3) / 0.7) * 0.79;
      const countToHide = Math.min(TOTAL_TILES, Math.floor(eased * TOTAL_TILES));

      setHiddenTiles(new Set(shuffledIndices.slice(0, countToHide)));

      if (p < 1) {
        rafId = requestAnimationFrame(step);
      } else if (!completed) {
        completed = true;
        setHiddenTiles(new Set(shuffledIndices));
        onCompleteRef.current();
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [active, durationMs, shuffledIndices]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 grid grid-cols-6 grid-rows-10 sm:grid-cols-10 sm:grid-rows-6"
    >
      {Array.from({ length: TOTAL_TILES }).map((_, idx) => (
        <div
          key={idx}
          className={
            active && hiddenTiles.has(idx) ? "bg-transparent" : "bg-black"
          }
        />
      ))}
    </div>
  );
}
