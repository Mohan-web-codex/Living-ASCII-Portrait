"use client";

import React, { useEffect, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { AsciiTorusCanvas } from "@/components/AsciiTorusCanvas";
import { LetterGlitch } from "@/components/LetterGlitch";
import { LogoMark } from "@/components/Navbar";
import { PixelBlockReveal } from "@/components/PixelBlockReveal";
import { ImageGenerationLoader } from "@/components/ui/image-generation-loader";

export type LoaderPhase =
  | "uploading"
  | "completing"
  | "navigating"
  | "waitingForCanvas"
  | "revealing";

interface AsciiConversionLoaderProps {
  previewUrl: string | null;
  fileName: string;
  recipientName: string;
  progress: number;
  elapsedMs: number;
  phase: LoaderPhase;
  wakingServer?: boolean;
  onWipeQuarterReach: () => void;
  onWipeComplete: () => void;
}

function PortraitPreviewMedia({
  previewUrl,
  fileName,
}: {
  previewUrl: string | null;
  fileName: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  if (previewUrl && !imgFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={previewUrl}
        alt={`Converting portrait ${fileName}`}
        onError={() => setImgFailed(true)}
        className="size-full object-cover"
      />
    );
  }

  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 bg-neutral-950 text-neutral-500">
      <ImageIcon className="h-7 w-7" aria-hidden="true" />
      <span className="max-w-[80%] truncate font-mono text-[11px]">
        {fileName}
      </span>
    </div>
  );
}

export function AsciiConversionLoader({
  previewUrl,
  fileName,
  recipientName,
  progress,
  elapsedMs,
  phase,
  wakingServer = false,
  onWipeQuarterReach,
  onWipeComplete,
}: AsciiConversionLoaderProps) {
  const [entered, setEntered] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    const mq = window.matchMedia("(max-width: 640px)");
    const sync = () => setIsMobile(mq.matches);
    const rafMq = requestAnimationFrame(sync);
    mq.addEventListener("change", sync);
    return () => {
      cancelAnimationFrame(id);
      cancelAnimationFrame(rafMq);
      mq.removeEventListener("change", sync);
    };
  }, []);

  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  const isCompleting = phase === "completing";
  const isDoneStage =
    phase === "navigating" ||
    phase === "waitingForCanvas" ||
    phase === "revealing";
  const isRevealing = phase === "revealing";

  const bandText =
    progress >= 99.5 || isCompleting || isDoneStage
      ? "READY"
      : elapsedMs < 550
        ? "OPTIMIZING"
        : elapsedMs < 1300
          ? "ISOLATING"
          : elapsedMs < 2600
            ? "MAPPING"
            : "ENCODING";

  let caption = "Optimizing photo";
  let showPulsingEllipsis = false;
  if (isCompleting || isDoneStage || progress >= 99.5) {
    caption = "Ready";
  } else if (wakingServer) {
    caption = "Waking server — converting automatically";
    showPulsingEllipsis = true;
  } else if (elapsedMs >= 4200) {
    caption = "Preparing reveal";
    showPulsingEllipsis = true;
  } else if (elapsedMs >= 2600) {
    caption = "Encoding Living ASCII";
  } else if (elapsedMs >= 1300) {
    caption = "Mapping eyes & hair";
  } else if (elapsedMs >= 500) {
    caption = "Isolating subject";
  }

  const stageHidden = isDoneStage;
  const showInteractiveHint = elapsedMs >= 4000 && !isDoneStage;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Converting portrait for ${recipientName}: ${clamped}%, ${caption}`}
      data-progress={progress.toFixed(2)}
      data-phase={phase}
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center overflow-hidden text-white select-none transition-opacity duration-200 ease-out ${
        entered ? "opacity-100" : "opacity-0"
      }`}
    >
      {/* Solid #000000 curtain tiles lifting radially once route + 2 canvas rAF frames are ready */}
      <PixelBlockReveal
        active={isRevealing}
        durationMs={600}
        onQuarterReach={onWipeQuarterReach}
        onComplete={onWipeComplete}
      />

      {/* Interactive WebGL2 LetterGlitch living backdrop; unmounts cleanly on reveal so PixelBlockReveal exposes portrait + frees GPU */}
      {!isRevealing && (
        <div
          className={`pointer-events-none fixed inset-0 z-[5] transition-opacity duration-200 ease-out ${
            stageHidden ? "opacity-0" : "opacity-100"
          }`}
          aria-hidden="true"
        >
          <LetterGlitch
            glitchColors={["#ffffff", "#61dca3"]}
            baseColor="#ffffff"
            glitchAmount={0.5}
            speed={1}
            flow={0.5}
            clickEffect="tear"
            baseOpacity={0.15}
            edgeFade={0.22}
            centerFade={0.78}
            backgroundColor="#000000"
            fontSize={isMobile ? 12 : 14}
          />
        </div>
      )}

      {/* Unified Center Stage inside calm focal dark-glass sanctuary */}
      <div
        className={`relative z-10 flex w-full max-w-4xl flex-col items-center justify-center px-4 transition-all duration-260 ease-out ${
          stageHidden
            ? "pointer-events-none scale-[0.96] opacity-0"
            : "scale-100 opacity-100"
        }`}
      >
        <div className="flex w-full max-w-3xl flex-col items-center justify-center gap-5 rounded-3xl border border-white/10 bg-black/68 px-5 py-6 shadow-[0_0_80px_rgba(0,0,0,0.92)] backdrop-blur-md sm:gap-7 sm:px-8 sm:py-8">
          {/* Subtle Minimal Brand Header */}
          <div className="flex items-center gap-2 text-neutral-300">
            <LogoMark className="h-4 w-auto text-[#d8e0e8]" />
            <span className="font-mono text-xs tracking-widest uppercase">
              Living ASCII
            </span>
          </div>

          <div className="flex w-full flex-col items-center justify-center gap-6 md:flex-row md:gap-10">
            {/* Left / Top: Uploaded Portrait + Aceternity ImageGenerationLoader */}
            <div className="relative aspect-4/3 w-full max-w-[240px] overflow-hidden rounded-2xl bg-neutral-900 outline-1 -outline-offset-1 outline-white/15 sm:max-w-[300px]">
              <PortraitPreviewMedia
                key={previewUrl ?? fileName}
                previewUrl={previewUrl}
                fileName={fileName}
              />
              <ImageGenerationLoader
                bandHeight={48}
                cellSize={3}
                colors={["var(--color-blue-500)", "var(--color-blue-800)"]}
                duration={2200}
                easing="ease-in-out"
                effect="scale-wave"
                gap={1}
                text={bandText}
              />
            </div>

            {/* Right / Bottom: 3D Spinning Monochrome ASCII Torus */}
            <div className="h-44 w-full max-w-[240px] sm:h-52 sm:max-w-[290px]">
              <AsciiTorusCanvas />
            </div>
          </div>

          {/* Goal-Gradient Progress Counter + Cross-Fading Caption */}
          <div className="flex flex-col items-center text-center font-mono">
            <span className="text-xs tracking-wide text-neutral-300 sm:text-sm">
              Converting for{" "}
              <span className="text-white">{recipientName}</span>
            </span>
            <span className="mt-1 text-lg font-medium tabular-nums text-white sm:text-xl">
              {clamped}%
            </span>
            <div
              className="mt-2 h-1 w-48 overflow-hidden rounded-full bg-white/10 sm:w-56"
              aria-hidden="true"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-white via-[#61dca3] to-[#a5d8ff] transition-[width] duration-150 ease-out"
                style={{ width: `${clamped}%` }}
              />
            </div>
            <span className="mt-2 min-h-[1rem] text-[11px] tracking-wide text-neutral-300 transition-opacity duration-300">
              {caption}
              {showPulsingEllipsis && (
                <span className="inline-block animate-pulse">…</span>
              )}
            </span>
            <span
              className={`mt-1 min-h-[0.9rem] text-[10px] tracking-wide text-[#61dca3]/85 transition-opacity duration-300 ${
                showInteractiveHint ? "opacity-100" : "opacity-0"
              }`}
            >
              Interactive — click anywhere to ripple
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
