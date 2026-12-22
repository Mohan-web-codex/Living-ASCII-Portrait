"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { ASCIIText } from "@/components/ASCIIText";
import { AsciiArtPiece } from "@/components/AsciiArtPiece";
import { FadeContent } from "@/components/FadeContent";
import ShinyText from "@/components/ShinyText";
import StarBorder from "@/components/StarBorder";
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
  const [isMobile, setIsMobile] = useState<boolean>(false);
  const [isShortLandscape, setIsShortLandscape] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

  const [phase, setPhase] = useState<StagePhase>("phaseA");
  const [artVisible, setArtVisible] = useState<boolean>(false);
  const [ctaVisible, setCtaVisible] = useState<boolean>(false);
  const [rippleKey, setRippleKey] = useState(0);

  const exitDispatchedRef = useRef(false);
  const dockTimersRef = useRef<number[]>([]);
  const ctaWrapperRef = useRef<HTMLDivElement | null>(null);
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
    const updateViewport = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setIsMobile(w < 640);
      setIsShortLandscape(h < 500 && w > h);
    };
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = (matches: boolean) => {
      setReducedMotion(matches);
      if (matches) {
        setPhase("docked");
        setArtVisible(true);
        setCtaVisible(true);
      }
    };
    const rafInit = window.requestAnimationFrame(() => {
      updateViewport();
      syncMotion(mq.matches);
    });
    window.addEventListener("resize", updateViewport);
    const onMq = () => syncMotion(mq.matches);
    mq.addEventListener("change", onMq);
    return () => {
      window.cancelAnimationFrame(rafInit);
      window.removeEventListener("resize", updateViewport);
      mq.removeEventListener("change", onMq);
    };
  }, []);

  const config = useMemo(
    () => resolveOccasionIntro(occasion, recipientName, isMobile, customReason),
    [customReason, isMobile, occasion, recipientName],
  );

  const sparkles = useMemo<SparkleSpec[]>(() => {
    const count = isMobile ? 14 : 24;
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

  const focusRevealButton = useCallback(() => {
    const btn = ctaWrapperRef.current?.querySelector<HTMLButtonElement>(
      '[data-testid="reveal-portrait-btn"]',
    );
    btn?.focus({ preventScroll: true });
  }, []);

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
    }, 100);
    const tCta = window.setTimeout(() => {
      setCtaVisible(true);
      const tFocus = window.setTimeout(focusRevealButton, 70);
      dockTimersRef.current.push(tFocus);
    }, 380);
    dockTimersRef.current.push(tArt, tCta);
  }, [clearScheduledTimers, focusRevealButton, reducedMotion]);

  // Phase A runs ~2.55s hero window (top-to-bottom WebGL2 drop + shimmer), then docks smoothly
  useEffect(() => {
    if (!active) return;

    if (reducedMotion) {
      const tFocus = window.setTimeout(focusRevealButton, 60);
      return () => window.clearTimeout(tFocus);
    }

    const tDock = window.setTimeout(() => {
      enterDockSequence();
    }, 2550);

    return () => {
      window.clearTimeout(tDock);
      clearScheduledTimers();
    };
  }, [active, clearScheduledTimers, enterDockSequence, focusRevealButton, reducedMotion]);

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

    const revealDelay = reducedMotion ? 20 : 160;
    const doneDelay = reducedMotion ? 160 : 520;

    const tRev = window.setTimeout(() => {
      onRevealRef.current();
    }, revealDelay);
    const tDone = window.setTimeout(() => {
      // Defer unmount by 1 animation frame after opacity=0 so WebGL teardown causes zero Phase 1 hitch
      window.requestAnimationFrame(() => {
        onCompleteRef.current();
      });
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

  let headerTransform: string;
  let headerOpacity = 1;
  if (phase === "phaseA") {
    headerTransform = "translate3d(-50%, calc(46dvh - 50%), 0) scale(1)";
  } else if (isDocked) {
    headerTransform = isShortLandscape
      ? "translate3d(-50%, max(-10px, calc(env(safe-area-inset-top) - 10px)), 0) scale(0.36)"
      : isMobile
        ? "translate3d(-50%, max(-6px, calc(env(safe-area-inset-top) - 6px)), 0) scale(0.46)"
        : "translate3d(-50%, max(-14px, calc(env(safe-area-inset-top) - 12px)), 0) scale(0.42)";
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
      className={`fixed inset-0 z-40 flex flex-col items-center justify-center overflow-hidden overscroll-none bg-black select-none transition-opacity duration-500 ease-out ${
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
                  opacity: 0.42,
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

      {/* Choreographed live WebGL2 <ASCIIText /> — cascades top-to-bottom for ~2.5s then docks cleanly to top bar */}
      <div
        data-testid="intro-headline-wrapper"
        data-docked={isDocked ? "true" : "false"}
        style={{
          transform: headerTransform,
          transformOrigin: "center top",
          opacity: headerOpacity,
          willChange: phase === "phaseA" || isExiting ? "transform, opacity" : "auto",
          transition: reducedMotion
            ? "opacity 180ms ease-out"
            : "transform 780ms cubic-bezier(0.22, 1, 0.36, 1), opacity 460ms ease-out",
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
          paused={isExiting}
          dropDuration={1350}
          triggerRippleKey={rippleKey}
        />
      </div>

      {/* Subtle top hairline border beneath docked ASCII header */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-[calc(84px+env(safe-area-inset-top))] z-20 h-px bg-gradient-to-r from-transparent via-white/12 to-transparent transition-opacity duration-700 sm:top-[calc(96px+env(safe-area-inset-top))] ${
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

      {/* Phase B/C/D Clean Stacked Stage: Top Dock -> Unobstructed Art -> Dedication -> Reveal Portrait CTA */}
      <div
        className={`relative z-20 flex h-dvh w-full flex-col items-center justify-center pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] ${
          isShortLandscape
            ? "gap-1.5 pt-[calc(58px+env(safe-area-inset-top))]"
            : "gap-3 pt-[calc(86px+env(safe-area-inset-top))] sm:gap-4 sm:pt-[calc(98px+env(safe-area-inset-top))]"
        }`}
      >
        {/* Unobstructed Animated Occasion Art wrapped in FadeContent */}
        <div
          className={`relative flex items-center justify-center transition-all duration-500 ease-out ${
            isExiting ? "scale-[1.05] opacity-0" : "opacity-100"
          }`}
        >
          <div
            aria-hidden="true"
            style={{
              background: `radial-gradient(circle, ${config.glowRgba} 0%, transparent 66%)`,
            }}
            className="pointer-events-none absolute inset-4 rounded-full blur-2xl"
          />

          {artVisible ? (
            <FadeContent
              blur={true}
              duration={650}
              initialScale={0.94}
              initialY={14}
            >
              <AsciiArtPiece
                kind={config.artKind}
                accentColor={config.colors[0]}
                secondaryColor={config.colors[2]}
                reducedMotion={reducedMotion}
                paused={isExiting}
                className={isShortLandscape ? "!h-[clamp(135px,40dvh,190px)]" : undefined}
              />
            </FadeContent>
          ) : (
            <div
              aria-hidden="true"
              className="h-[clamp(205px,39dvh,295px)] w-[min(92vw,700px)] sm:h-[clamp(255px,44dvh,360px)]"
            />
          )}
        </div>

        {/* Dedication Badge + Optional Long Custom Note cleanly below centerpiece */}
        <div
          className={`flex flex-col items-center gap-1 px-4 text-center transition-all duration-500 ${
            isDocked && artVisible && !isExiting
              ? "translate-y-0 opacity-100"
              : "translate-y-2 opacity-0"
          }`}
        >
          <p className="max-w-[88vw] truncate font-mono text-xs tracking-wider text-neutral-300 sm:text-sm">
            For <span className="font-medium text-white">{recipientName}</span>
          </p>
          {config.dedicationNote && (
            <p className="max-w-md font-sans text-xs leading-snug text-neutral-400">
              &ldquo;{config.dedicationNote}&rdquo;
            </p>
          )}
        </div>

        {/* StarBorder + ShinyText "Reveal Portrait ->" CTA placed strictly BELOW the cake/art */}
        <div
          ref={ctaWrapperRef}
          style={{
            transition: reducedMotion
              ? "opacity 160ms ease-out"
              : "opacity 420ms cubic-bezier(0.16, 1, 0.3, 1), transform 420ms cubic-bezier(0.16, 1, 0.3, 1)",
          }}
          className={`flex w-full max-w-[320px] flex-col items-center gap-2 sm:w-auto sm:max-w-none ${
            ctaVisible && !isExiting
              ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
              : "pointer-events-none translate-y-2 scale-[0.95] opacity-0"
          }`}
        >
          <StarBorder
            as="button"
            type="button"
            data-testid="reveal-portrait-btn"
            aria-label="Reveal Living ASCII Portrait"
            onClick={(e) => {
              e.stopPropagation();
              handleContinue();
            }}
            tabIndex={ctaVisible ? 0 : -1}
            aria-hidden={!ctaVisible}
            color={config.colors[0]}
            trailColor={config.colors[2]}
            radius={999}
            thickness={1.5}
            stars={2}
            glow={0.85}
            sparkle={!reducedMotion}
            hover="brighten"
            backgroundColor="rgba(255, 255, 255, 0.06)"
            borderColor="rgba(255, 255, 255, 0.34)"
            className={`group w-full px-7 font-medium tracking-wide backdrop-blur-md transition-transform duration-200 active:scale-[0.97] hover-capable:hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:w-auto sm:px-8 sm:text-base ${
              isShortLandscape ? "min-h-[44px] py-2 text-sm" : "min-h-[52px] py-3 text-sm sm:min-h-[48px]"
            }`}
          >
            <Sparkles
              aria-hidden="true"
              className="h-4 w-4 text-white/85 transition-transform duration-300 group-hover:rotate-12"
            />
            <ShinyText
              text={config.ctaLabel}
              color="#e5e7eb"
              shineColor="#ffffff"
              speed={2.2}
              glow={0.28}
              disabled={reducedMotion}
              className="font-medium tracking-wide"
            />
            <ArrowRight
              aria-hidden="true"
              className="h-4 w-4 text-white transition-transform duration-200 group-hover:translate-x-0.5"
            />
          </StarBorder>

          {!reducedMotion && (
            <p className="hidden font-mono text-[10px] tracking-widest text-neutral-500 uppercase sm:block">
              Press Enter or Space to reveal
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
