"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Compass, Copy } from "lucide-react";
import type { GyroStatus } from "@/components/LivingAsciiCanvas";

interface ShareQrBarProps {
  slug: string;
  recipientName: string;
  occasion: string;
  customReason?: string | null;
  gyroStatus: GyroStatus;
  onRequestGyroPermission: () => void;
}

export function ShareQrBar({
  slug,
  recipientName,
  occasion,
  customReason,
  gyroStatus,
  onRequestGyroPermission,
}: ShareQrBarProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/p/${slug}`
        : `/p/${slug}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = shareUrl;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const occasionLabel =
    occasion === "Custom" && customReason ? customReason : occasion;

  return (
    <>
      {/* Ultra-subtle top-left attribution (non-blocking) */}
      <div
        className={
          gyroStatus === "needs-permission"
            ? "pointer-events-none fixed top-4 left-4 z-20 max-w-[34vw] select-none sm:max-w-[50vw]"
            : "pointer-events-none fixed top-4 left-4 z-20 max-w-[58vw] select-none sm:max-w-[60vw]"
        }
      >
        <p className="truncate font-mono text-[11px] text-white/40">
          {recipientName}
          {occasionLabel ? ` · ${occasionLabel}` : ""}
        </p>
      </div>

      {/* Minimal top-right Copy Link HUD */}
      <div className="fixed top-4 right-4 z-30 flex items-center gap-2">
        {gyroStatus === "needs-permission" && (
          <button
            type="button"
            onClick={onRequestGyroPermission}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-medium text-neutral-200 backdrop-blur-md transition-colors hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Motion Eyes</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-medium text-neutral-100 backdrop-blur-md transition-colors hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Link</span>
            </>
          )}
        </button>
      </div>
    </>
  );
}
