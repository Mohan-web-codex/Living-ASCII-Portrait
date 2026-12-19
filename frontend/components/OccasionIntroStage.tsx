"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { ASCIIText } from "@/components/ASCIIText";
import { AsciiArtPiece } from "@/components/AsciiArtPiece";
import { resolveOccasionIntro } from "@/lib/occasion-intro";

interface OccasionIntroStageProps {
  active: boolean;
  recipientName: string;
  occasion: string;
  customReason?: string | null;
  onStartPortraitReveal: () => void;
  onComplete: () => void;
}

type StagePhase = "phaseA" | "docked" | "exiting";

interface SparkleSpec {
  id: number;
  leftPct: number;
  topPct: number;
  glyph: string;
  colorIdx: number;
  dur: number;
  delay: number;
  dx: number;
  sizePx: number;
}

const SPARKLE_GLYPHS = ["*", "+", "·", "✦"];

function pseudo01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function OccasionIntroStage({
  active,
  recipientName,
  occasion,
  customReason,
  onStartPortraitReveal,
  onComplete,
}: OccasionIntroStageProps) {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false,
  );
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );

  const [phase, setPhase] = useState<StagePhase>(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "docked"
      : "phaseA",
  );
  const [artVisible, setArtVisible] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [ctaVisible, setCtaVisible] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [rippleKey, setRippleKey] = useState(0);

  const continueBtnRef = useRef<HTMLButtonElement>(null);
  const exitDispatchedRef = useRef(false);
  const dockTimersRef = useRef<number[]>([]);
  const phaseRef = useRef<StagePhase>(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const onRevealRef = useRef(onStartPortraitReveal);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onRevealRef.current = onStartPortraitReveal;
    onCompleteRef.current = onComplete;
  }, [onComplete, onStartPortraitReveal]);

  useEffect(() => {
    const updateViewport = () => setIsMobile(window.innerWidth < 640);
    updateViewport();
    window.addEventListener("resize", updateViewport);

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMq = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onMq);
    return () => {
      window.removeEventListener("resize", updateViewport);
      mq.removeEventListener("change", onMq);
    };
  }, []);

  const config = useMemo(
    () => resolveOccasionIntro(occasion, recipientName, isMobile, customReason),
    [customReason, isMobile, occasion, recipientName],
  );

  const sparkles = useMemo<SparkleSpec[]>(() => {
    const count = isMobile ? 16 : 28;
    return Array.from({ length: count }, (_, idx) => ({
      id: idx,
      leftPct: 6 + pseudo01(idx * 3.7 + 1.1) * 88,
      topPct: 14 + pseudo01(idx * 7.3 + 2.5) * 76,
      glyph: SPARKLE_GLYPHS[idx % SPARKLE_GLYPHS.length],
      colorIdx: idx % 3,
      dur: 5.2 + pseudo01(idx * 5.1) * 4.4,
      delay: -pseudo01(idx * 9.9) * 6.0,
      dx: (pseudo01(idx * 11.3) - 0.5) * 26,
      sizePx: 10 + Math.floor(pseudo01(idx * 4.3) * 5),
    }));
  }, [isMobile]);

  const clearScheduledTimers = useCallback(() => {
    for (const id of dockTimersRef.current) {
      window.clearTimeout(id);
    }
    dockTimersRef.current = [];
  }, []);

  const enterDockSequence = useCallback(() => {
    if (exitDispatchedRef.current) return;
    if (phaseRef.current === "docked" || phaseRef.current === "exiting") return;

    clearScheduledTimers();
    setPhase("docked");

    if (reducedMotion) {
      setArtVisible(true);
      setCtaVisible(true);
      return;
    }

    const tArt = window.setTimeout(() => {
      setArtVisible(true);
    }, 120);
    const tCta = window.setTimeout(() => {
      setCtaVisible(true);
      window.setTimeout(() => {
        continueBtnRef.current?.focus({ preventScroll: true });
      }, 60);
    }, 380);
    dockTimersRef.current.push(tArt, tCta);
  }, [clearScheduledTimers, reducedMotion]);

  // Orchestrate Phase A -> Phase B -> Phase C cleanly on mount
  useEffect(() => {
    if (!active) return;

    if (reducedMotion) {
      const tFocus = window.setTimeout(() => {
        continueBtnRef.current?.focus({ preventScroll: true });
      }, 60);
      return () => window.clearTimeout(tFocus);
    }

    const tDock = window.setTimeout(() => {
      enterDockSequence();
    }, 2050);

    return () => {
      window.clearTimeout(tDock);
      clearScheduledTimers();
    };
  }, [active, clearScheduledTimers, enterDockSequence, reducedMotion]);

  const handleContinue = useCallback(() => {
    if (exitDispatchedRef.current) return;
    if (phaseRef.current === "phaseA") {
      enterDockSequence();
      return;
    }
    if (phaseRef.current !== "docked") return;

    exitDispatchedRef.current = true;
    clearScheduledTimers();
    setRippleKey((k) => k + 1);
    setPhase("exiting");

    const revealDelay = reducedMotion ? 20 : 180;
    const doneDelay = reducedMotion ? 160 : 540;

    const tRev = window.setTimeout(() => {
      onRevealRef.current();
    }, revealDelay);
    const tDone = window.setTimeout(() => {
      onCompleteRef.current();
    }, doneDelay);
    dockTimersRef.current.push(tRev, tDone);
  }, [clearScheduledTimers, enterDockSequence, reducedMotion]);

  // Allow Enter / Space once Phase B/C is active (or tap during Phase A to dock early)
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter" || e.code === "Space") {
        e.preventDefault();
        e.stopPropagation();
        if (phaseRef.current === "phaseA") {
          enterDockSequence();
        } else if (phaseRef.current === "docked") {
          handleContinue();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, enterDockSequence, handleContinue]);

  const isDocked = phase === "docked";
  const isExiting = phase === "exiting";

  // Smooth GPU-accelerated position/scale choreography for <ASCIIText />
  let headerTransform: string;
  let headerOpacity = 1;
  if (phase === "phaseA") {
    headerTransform = "translate3d(-50%, calc(46dvh - 50%), 0) scale(1)";
  } else if (isDocked) {
    headerTransform = isMobile
      ? "translate3d(-50%, max(-6px, calc(env(safe-area-inset-top) - 6px)), 0) scale(0.47)"
      : "translate3d(-50%, max(-14px, calc(env(safe-area-inset-top) - 12px)), 0) scale(0.44)";
  } else {
    headerTransform = isMobile
      ? "translate3d(-50%, -44px, 0) scale(0.34)"
      : "translate3d(-50%, -52px, 0) scale(0.30)";
    headerOpacity = 0;
  }

  return (
    <section
      aria-label={`${config.compactHeadline} greeting for ${recipientName}`}
      data-testid="occasion-intro-stage"
      data-intro-phase={phase}
      onClick={() => {
        if (phase === "phaseA") {
          enterDockSequence();
        }
      }}
      className={`fixed inset-0 z-40 flex flex-col items-center justify-center overflow-hidden bg-black transition-opacity duration-500 ease-out ${
        isExiting ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <h1 className="sr-only">
        {config.compactHeadline} — For {recipientName}
      </h1>

      {/* Ambient radial occasion glow */}
      <div
        aria-hidden="true"
        style={{
          background: `radial-gradient(circle at 50% 48%, ${config.glowRgba} 0%, rgba(0,0,0,0) 62%)`,
        }}
        className={`pointer-events-none fixed inset-0 transition-opacity duration-700 ${
          isExiting ? "opacity-0" : "opacity-100"
        }`}
      />

      {/* Lightweight drifting monochrome/tinted ASCII sparkle backdrop */}
      {!reducedMotion && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden"
        >
          {sparkles.map((sp) => (
            <span
              key={sp.id}
              className="intro-sparkle absolute font-mono select-none"
              style={
                {
                  left: `${sp.leftPct}%`,
                  top: `${sp.topPct}%`,
                  color: config.sparkleColors[sp.colorIdx],
                  fontSize: `${sp.sizePx}px`,
                  opacity: 0.45,
                  "--sparkle-dur": `${sp.dur.toFixed(2)}s`,
                  "--sparkle-delay": `${sp.delay.toFixed(2)}s`,
                  "--sparkle-dx": `${sp.dx.toFixed(1)}px`,
                } as React.CSSProperties
              }
            >
              {sp.glyph}
            </span>
          ))}
        </div>
      )}

      {/* Choreographed live WebGL2 <ASCIIText /> — smoothly cascades top-to-bottom then docks to top header */}
      <div
        data-testid="intro-headline-wrapper"
        data-docked={isDocked ? "true" : "false"}
        style={{
          transform: headerTransform,
          transformOrigin: "center top",
          opacity: headerOpacity,
          transition: reducedMotion
            ? "opacity 180ms ease-out"
            : "transform 820ms cubic-bezier(0.22, 1, 0.36, 1), opacity 460ms ease-out",
        }}
        className={`fixed top-0 left-1/2 z-30 h-[min(36dvh,260px)] w-[min(92vw,420px)] sm:h-[min(42dvh,360px)] sm:w-[min(90vw,860px)] ${
          isDocked || isExiting ? "pointer-events-none" : ""
        }`}
      >
        <ASCIIText
          text={config.headline}
          asciiFontSize={isMobile ? 6 : 8}
          colors={config.colors}
          textColor="#fdf9f3"
          blocks={0.82}
          waves={0.85}
          waveSpeed={0.95}
          chroma={0.85}
          tilt={0.9}
          hueShift={0.35}
          scramble={0.55}
          clickRipple={true}
          intro={!reducedMotion}
          idle={!reducedMotion}
          interactive={!isDocked && !isExiting}
          dropDuration={1350}
          triggerRippleKey={rippleKey}
        />
      </div>

      {/* Subtle top hairline divider fading in beneath docked ASCII header */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-[92px] z-20 h-px bg-gradient-to-r from-transparent via-white/14 to-transparent transition-opacity duration-700 sm:top-[98px] ${
          isDocked ? "opacity-100" : "opacity-0"
        }`}
      />

      {/* Phase A Dedication Subtitle right under center-stage ASCIIText */}
      <div
        className={`pointer-events-none fixed inset-x-0 top-[calc(46dvh+min(19dvh,140px))] z-20 flex flex-col items-center px-6 text-center transition-all duration-500 sm:top-[calc(46dvh+min(22dvh,188px))] ${
          phase === "phaseA"
            ? "translate-y-0 opacity-100"
            : "-translate-y-3 opacity-0"
        }`}
      >
        <p className="font-mono text-xs tracking-[0.28em] text-neutral-300 uppercase sm:text-sm">
          FOR {recipientName}
        </p>
        {!reducedMotion && (
          <p className="mt-2 font-mono text-[10px] tracking-widest text-neutral-500 uppercase">
            Tap anywhere to continue
          </p>
        )}
      </div>

      {/* Phase B/C Animated Centerpiece (<ascii-art> / local animated fallback) + Centered CTA */}
      <div className="relative z-20 flex h-full w-full flex-col items-center justify-center px-3 pt-[94px] pb-[72px] sm:px-6 sm:pt-[100px] sm:pb-[84px]">
        <div
          style={{
            transition: reducedMotion
              ? "opacity 180ms ease-out"
              : "opacity 680ms cubic-bezier(0.16, 1, 0.3, 1), transform 680ms cubic-bezier(0.16, 1, 0.3, 1)",
          }}
          className={`relative flex items-center justify-center ${
            isExiting
              ? "scale-[1.06] opacity-0"
              : artVisible
                ? "translate-y-0 scale-100 opacity-100"
                : "translate-y-4 scale-[0.92] opacity-0"
          }`}
        >
          {/* Subtle celebratory halo directly behind cake/art */}
          <div
            aria-hidden="true"
            style={{
              background: `radial-gradient(circle, ${config.glowRgba} 0%, transparent 66%)`,
            }}
            className="pointer-events-none absolute inset-4 rounded-full blur-2xl"
          />

          <AsciiArtPiece
            piece={config.piece}
            fallbackKind={config.fallbackKind}
            accentColor={config.colors[0]}
            secondaryColor={config.colors[2]}
            reducedMotion={reducedMotion}
          />

          {/* Phase C: Unmistakable High-Contrast CTA Centered Over the Middle of the Art */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4">
            <button
              ref={continueBtnRef}
              type="button"
              data-testid="continue-to-portrait-btn"
              onClick={(e) => {
                e.stopPropagation();
                handleContinue();
              }}
              tabIndex={ctaVisible ? 0 : -1}
              aria-hidden={!ctaVisible}
              style={{
                transition: reducedMotion
                  ? "opacity 140ms ease-out"
                  : "opacity 380ms cubic-bezier(0.16, 1, 0.3, 1), transform 380ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms ease, background-color 220ms ease",
              }}
              className={`group relative inline-flex min-h-[48px] items-center justify-center gap-2.5 overflow-hidden rounded-full border border-white/55 bg-black/86 px-6 py-3 text-sm font-medium tracking-wide text-white shadow-[0_0_32px_rgba(0,0,0,0.98),0_0_24px_rgba(255,255,255,0.2)] backdrop-blur-md hover:scale-[1.03] hover:border-white/90 hover:bg-black/94 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:px-7 sm:text-base ${
                ctaVisible && !isExiting
                  ? "pointer-events-auto scale-100 cursor-pointer opacity-100"
                  : "pointer-events-none scale-[0.88] opacity-0"
              }`}
            >
              <span
                aria-hidden="true"
                className="intro-cta-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/15 to-transparent"
              />
              <span className="relative z-10">{config.ctaLabel}</span>
              <ArrowRight
                aria-hidden="true"
                className="relative z-10 h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom safe-area recipient badge, optional long custom note, and desktop Enter/Space hint */}
      <footer
        className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col items-center gap-1.5 px-4 pb-[max(1.1rem,env(safe-area-inset-bottom))] text-center transition-all duration-500 ${
          isDocked && ctaVisible && !isExiting
            ? "translate-y-0 opacity-100"
            : "translate-y-2 opacity-0"
        }`}
      >
        <p className="max-w-[88vw] truncate font-mono text-xs tracking-wider text-neutral-300">
          For <span className="font-medium text-white">{recipientName}</span>
        </p>
        {config.dedicationNote && (
          <p className="max-w-md font-sans text-xs leading-snug text-neutral-400">
            &ldquo;{config.dedicationNote}&rdquo;
          </p>
        )}
        {!reducedMotion && (
          <p className="hidden font-mono text-[10px] tracking-widest text-neutral-500 uppercase sm:block">
            Press Enter or Space to continue
          </p>
        )}
      </footer>
    </section>
  );
}
