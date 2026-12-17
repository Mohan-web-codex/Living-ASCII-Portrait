"use client";

import React, { useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { ImageGenerationLoader } from "@/components/ui/image-generation-loader";
import { AsciiTorusCanvas } from "@/components/AsciiTorusCanvas";
import { LogoMark } from "@/components/Navbar";
import { PixelBlockReveal } from "@/components/PixelBlockReveal";

export type LoaderPhase = "loading" | "wiping";

interface AsciiConversionLoaderProps {
  previewUrl: string | null;
  fileName: string;
  recipientName: string;
  progress: number;
  phase: LoaderPhase;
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
  phase,
  onWipeComplete,
}: AsciiConversionLoaderProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  const stageText =
    clamped <= 45 ? "ANALYSING" : clamped <= 85 ? "MAPPING" : "ENCODING";
  const isWiping = phase === "wiping";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Converting portrait for ${recipientName}: ${clamped}%`}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden text-white select-none"
    >
      {/* Solid black tile layer behind loader content; snaps away tile-by-tile at 100% */}
      <PixelBlockReveal active={isWiping} onComplete={onWipeComplete} />

      {/* Unified Center Stage */}
      <div
        className={`relative z-10 flex w-full max-w-4xl flex-col items-center justify-center gap-5 px-4 transition-opacity duration-150 sm:gap-8 ${
          isWiping ? "opacity-0" : "opacity-100"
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
              text={stageText}
            />
          </div>

          {/* Right / Bottom: 3D Spinning Monochrome ASCII Torus */}
          <div className="h-44 w-full max-w-[260px] sm:h-56 sm:max-w-[310px]">
            <AsciiTorusCanvas />
          </div>
        </div>

        {/* Minimalist Two-Line Monospace Counter */}
        <div className="flex flex-col items-center text-center font-mono">
          <span className="text-xs tracking-wide text-neutral-400 sm:text-sm">
            Loading
          </span>
          <span className="mt-0.5 text-sm font-medium tabular-nums text-white sm:text-base">
            {clamped}%
          </span>
        </div>
      </div>
    </div>
  );
}
