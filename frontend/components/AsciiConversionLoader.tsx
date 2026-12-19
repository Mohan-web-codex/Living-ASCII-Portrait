"use client";

import React, { useEffect, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { ImageGenerationLoader } from "@/components/ui/image-generation-loader";
import { AsciiTorusCanvas } from "@/components/AsciiTorusCanvas";
import { LogoMark } from "@/components/Navbar";
import { PixelBlockReveal } from "@/components/PixelBlockReveal";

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
  onWipeQuarterReach,
  onWipeComplete,
}: AsciiConversionLoaderProps) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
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
        ? "PREPARING"
        : elapsedMs < 1400
          ? "ISOLATING"
          : elapsedMs < 2600
            ? "MAPPING"
            : "ENCODING";

  let caption = "Preparing image";
  let showPulsingEllipsis = false;
  if (isCompleting || isDoneStage || progress >= 99.5) {
    caption = "Ready";
  } else if (elapsedMs >= 4000) {
    caption = "Finalizing";
    showPulsingEllipsis = true;
  } else if (elapsedMs >= 2600) {
    caption = "Encoding ASCII";
  } else if (elapsedMs >= 1400) {
    caption = "Mapping eyes & hair";
  } else if (elapsedMs >= 550) {
    caption = "Isolating person";
  }

  // Smoothly fade & scale down stage right before/during radial block reveal while black tiles stay solid behind
  const stageHidden = isDoneStage;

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

      {/* Unified Center Stage */}
      <div
        className={`relative z-10 flex w-full max-w-4xl flex-col items-center justify-center gap-5 px-4 transition-all duration-260 ease-out sm:gap-8 ${
          stageHidden
            ? "pointer-events-none scale-[0.96] opacity-0"
            : isCompleting
              ? "scale-[0.985] opacity-95"
              : "scale-100 opacity-100"
        }`}
      >
        {/* Subtle minimal M header mark */}
        <div className="pointer-events-none flex items-center gap-2 opacity-80">
          <LogoMark className="h-5 w-auto text-[#d8e0e8]" />
          <span className="font-mono text-xs tracking-widest text-neutral-400 uppercase">
            Living ASCII
          </span>
        </div>

        <div className="flex w-full flex-col items-center justify-center gap-6 md:flex-row md:gap-12">
          {/* Left / Top: Uploaded Portrait + Aceternity ImageGenerationLoader */}
          <div className="relative aspect-4/3 w-full max-w-[260px] overflow-hidden rounded-2xl bg-neutral-900 outline-1 -outline-offset-1 outline-white/10 sm:max-w-[320px]">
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
          <div className="h-44 w-full max-w-[260px] sm:h-56 sm:max-w-[310px]">
            <AsciiTorusCanvas />
          </div>
        </div>

        {/* Minimalist Monospace Counter + Calm Cross-Fading Micro-Caption */}
        <div className="flex flex-col items-center text-center font-mono">
          <span className="text-xs tracking-wide text-neutral-400 sm:text-sm">
            Loading
          </span>
          <span className="mt-0.5 text-sm font-medium tabular-nums text-white sm:text-base">
            {clamped}%
          </span>
          <span className="mt-1.5 min-h-[1rem] text-[11px] tracking-wide text-neutral-400/90 transition-opacity duration-300">
            {caption}
            {showPulsingEllipsis && (
              <span className="inline-block animate-pulse">...</span>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
