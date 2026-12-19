"use client";

import React, { useEffect, useState } from "react";

export interface FadeContentProps {
  children: React.ReactNode;
  blur?: boolean;
  duration?: number;
  easing?: string;
  delay?: number;
  initialOpacity?: number;
  initialScale?: number;
  initialY?: number;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Lightweight @react-bits/FadeContent-TS-TW entrance wrapper using native CSS transitions
 * (blur + scale + translateY + opacity) with automatic prefers-reduced-motion support.
 */
export function FadeContent({
  children,
  blur = true,
  duration = 650,
  easing = "cubic-bezier(0.16, 1, 0.3, 1)",
  delay = 0,
  initialOpacity = 0,
  initialScale = 0.94,
  initialY = 14,
  className = "",
  style,
}: FadeContentProps) {
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => {
      cancelAnimationFrame(raf);
      mq.removeEventListener("change", sync);
    };
  }, []);

  return (
    <div
      className={className}
      style={{
        opacity: visible || reduced ? 1 : initialOpacity,
        filter:
          visible || reduced || !blur ? "blur(0px)" : "blur(8px)",
        transform:
          visible || reduced
            ? "translate3d(0, 0, 0) scale(1)"
            : `translate3d(0, ${initialY}px, 0) scale(${initialScale})`,
        transition: reduced
          ? "opacity 160ms ease-out"
          : `opacity ${duration}ms ${easing} ${delay}ms, filter ${duration}ms ${easing} ${delay}ms, transform ${duration}ms ${easing} ${delay}ms`,
        willChange: visible ? undefined : "opacity, transform, filter",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export default FadeContent;
