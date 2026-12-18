"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  Compass,
  Copy,
  Download,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  LivingAsciiCanvas,
  type GyroStatus,
  type LivingAsciiHandle,
  type PaletteTheme,
} from "@/components/LivingAsciiCanvas";
import { LogoMark } from "@/components/Navbar";
import { usePortraitTransition } from "@/lib/portrait-transition";
import type { PortraitRecord } from "@/types/portrait";

const THEME_OPTIONS: Array<{
  id: PaletteTheme;
  label: string;
  swatchClass: string;
}> = [
  { id: "silver", label: "Silver", swatchClass: "bg-[#d8e0e8]" },
  { id: "cyan", label: "Ice Cyan", swatchClass: "bg-sky-300" },
  { id: "amber", label: "Warm Amber", swatchClass: "bg-amber-300" },
  { id: "green", label: "Terminal Green", swatchClass: "bg-emerald-400" },
];

function isValidTheme(val: string | null): val is PaletteTheme {
  return val === "silver" || val === "cyan" || val === "amber" || val === "green";
}

export function PortraitViewer({ slug }: { slug: string }) {
  const {
    consumeCachedPortrait,
    notifyPortraitMounted,
    isWaitingForEntrance,
    subscribeEntranceStart,
  } = usePortraitTransition();

  const canvasHandleRef = useRef<LivingAsciiHandle>(null);
  const controlsContainerRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Lazy initialize from TransitionProvider cache so /{slug} mounts directly without a loading flash
  const [record, setRecord] = useState<PortraitRecord | null>(() =>
    consumeCachedPortrait(slug),
  );
  const [loading, setLoading] = useState<boolean>(() => !consumeCachedPortrait(slug));
  const [notFound, setNotFound] = useState(false);

  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroStatus, setGyroStatus] = useState<GyroStatus>("unsupported");
  const [copied, setCopied] = useState(false);
  const [holdingEntrance, setHoldingEntrance] = useState(() =>
    isWaitingForEntrance(slug),
  );

  // Optional collapsed studio controls state
  const [controlsOpen, setControlsOpen] = useState(false);
  const [theme, setTheme] = useState<PaletteTheme>("silver");
  const [contrast, setContrast] = useState(1.0);
  const [glowEnabled, setGlowEnabled] = useState(true);
  const [paused, setPaused] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tParam = new URLSearchParams(window.location.search).get("t");
    if (isValidTheme(tParam)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTheme(tParam);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isWaitingForEntrance(slug)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHoldingEntrance(false);
      return;
    }
    setHoldingEntrance(true);
    return subscribeEntranceStart(() => {
      setHoldingEntrance(false);
    });
  }, [isWaitingForEntrance, slug, subscribeEntranceStart]);

  useEffect(() => {
    let cancelled = false;

    const loadPortrait = async () => {
      const cached = consumeCachedPortrait(slug);
      if (cached) {
        if (!cancelled) {
          setRecord(cached);
          setLoading(false);
          setNotFound(false);
        }
        return;
      }

      try {
        const res = await fetch(`/api/portraits/${encodeURIComponent(slug)}`, {
          cache: "no-store",
        });
        if (res.status === 404) {
          throw new Error("NOT_FOUND");
        }
        if (!res.ok) {
          throw new Error("FETCH_ERROR");
        }
        const data = (await res.json()) as PortraitRecord;
        if (!cancelled) {
          setRecord(data);
          setLoading(false);
          setNotFound(false);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLoading(false);
          setNotFound(err instanceof Error && err.message === "NOT_FOUND");
        }
      }
    };

    void loadPortrait();

    return () => {
      cancelled = true;
    };
  }, [consumeCachedPortrait, slug]);

  const handleFirstPaint = useCallback(() => {
    notifyPortraitMounted(slug);
  }, [notifyPortraitMounted, slug]);

  const handleSelectTheme = useCallback((nextTheme: PaletteTheme) => {
    setTheme(nextTheme);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (nextTheme === "silver") {
        url.searchParams.delete("t");
      } else {
        url.searchParams.set("t", nextTheme);
      }
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  const handleRequestGyroPermission = async () => {
    const DevOrient = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    if (typeof DevOrient?.requestPermission === "function") {
      try {
        const res = await DevOrient.requestPermission();
        if (res === "granted") {
          setGyroEnabled(true);
          setGyroStatus("active");
        } else {
          setGyroStatus("denied");
        }
      } catch {
        setGyroStatus("denied");
      }
    }
  };

  const handleCopyLink = useCallback(async () => {
    if (!record) return;
    const base =
      typeof window !== "undefined"
        ? `${window.location.origin}/${record.slug}`
        : `/${record.slug}`;
    const shareUrl = theme !== "silver" ? `${base}?t=${theme}` : base;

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
  }, [record, theme]);

  const handleReplay = useCallback(() => {
    setPaused(false);
    canvasHandleRef.current?.replay();
  }, []);

  const handleSavePng = useCallback(async () => {
    if (!record) return;
    setExportingPng(true);
    try {
      await canvasHandleRef.current?.exportPng(
        record.slug || record.recipientName,
      );
    } finally {
      setTimeout(() => setExportingPng(false), 180);
    }
  }, [record]);

  // Dismiss popover on Esc / outside click
  useEffect(() => {
    if (!controlsOpen) return;
    const onDocDown = (e: PointerEvent) => {
      if (
        controlsContainerRef.current &&
        !controlsContainerRef.current.contains(e.target as Node)
      ) {
        setControlsOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDocDown);
    return () => document.removeEventListener("pointerdown", onDocDown);
  }, [controlsOpen]);

  // Desktop keyboard shortcuts: R Replay, Space Pause/Resume, W Wind, B Blink, C Copy, S Save PNG, Esc Close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === "Escape" && controlsOpen) {
        setControlsOpen(false);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "r") {
        handleReplay();
      } else if (e.code === "Space") {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (key === "w") {
        canvasHandleRef.current?.triggerGust();
      } else if (key === "b") {
        canvasHandleRef.current?.triggerBlink();
      } else if (key === "c") {
        void handleCopyLink();
      } else if (key === "s") {
        e.preventDefault();
        void handleSavePng();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controlsOpen, handleCopyLink, handleReplay, handleSavePng]);

  if (loading) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-black text-white">
        <span className="font-mono text-xs text-neutral-500">
          Loading portrait...
        </span>
      </div>
    );
  }

  if (notFound || !record) {
    return (
      <div className="flex h-dvh w-screen flex-col items-center justify-center gap-4 bg-black px-4 text-center text-white">
        <LogoMark className="h-6 w-auto text-[#d8e0e8]/75" />
        <span className="rounded border border-neutral-800 bg-neutral-900 px-2 py-0.5 font-mono text-xs text-neutral-400">
          404
        </span>
        <h1 className="text-lg font-medium text-neutral-100">
          Portrait not found
        </h1>
        <p className="max-w-sm text-sm text-neutral-400">
          This Living ASCII portrait link does not exist or may have been moved.
        </p>
        <Link
          href="/"
          className="mt-2 inline-flex h-10 items-center justify-center rounded-lg bg-neutral-100 px-4 text-sm font-medium text-neutral-950 transition-colors hover:bg-white"
        >
          Create a Living ASCII →
        </Link>
      </div>
    );
  }

  const occasionLabel =
    record.occasion === "Custom" && record.customReason
      ? record.customReason
      : record.occasion;

  return (
    <div
      className={`relative h-dvh w-screen overflow-hidden bg-black ${exportingPng ? "cursor-none" : ""}`}
    >
      <LivingAsciiCanvas
        key={record.slug}
        ref={canvasHandleRef}
        data={record.portraitData}
        gyroEnabled={gyroEnabled}
        holdEntrance={holdingEntrance}
        theme={theme}
        contrast={contrast}
        glowEnabled={glowEnabled}
        paused={paused}
        onGyroStatusChange={setGyroStatus}
        onFirstPaint={handleFirstPaint}
      />

      {/* Top-left quiet clickable M home link + recipient attribution */}
      <div
        className={
          gyroStatus === "needs-permission"
            ? "pointer-events-none fixed top-0 left-0 z-20 flex max-w-[calc(100vw-296px)] items-center gap-2 pt-[max(1rem,env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))] select-none sm:max-w-[46vw]"
            : "pointer-events-none fixed top-0 left-0 z-20 flex max-w-[calc(100vw-215px)] items-center gap-2 pt-[max(1rem,env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))] select-none sm:max-w-[55vw]"
        }
      >
        <Link
          href="/"
          aria-label="Create a new Living ASCII Portrait"
          className="pointer-events-auto inline-flex shrink-0 items-center rounded-sm py-0.5 text-[#d8e0e8] opacity-65 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <LogoMark className="h-3.5 w-auto" />
        </Link>
        <p className="truncate font-mono text-[11px] text-white/40">
          {record.recipientName}
          {occasionLabel ? ` · ${occasionLabel}` : ""}
        </p>
      </div>

      {/* Top-right safe-area cluster: Motion Eyes (iOS) + Replay + Collapsed Controls + Copy Link */}
      <div
        ref={controlsContainerRef}
        className="fixed top-0 right-0 z-30 flex items-center gap-1.5 pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] sm:gap-2"
      >
        {gyroStatus === "needs-permission" && (
          <button
            type="button"
            onClick={handleRequestGyroPermission}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs font-medium text-neutral-200 backdrop-blur-md transition-colors hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 sm:px-3"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Motion Eyes</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleReplay}
          aria-label="Replay portrait reveal (R)"
          title="Replay reveal (R)"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/60 text-neutral-300 backdrop-blur-md transition-colors hover:border-white/30 hover:bg-black/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setControlsOpen((o) => !o)}
          aria-expanded={controlsOpen}
          aria-controls="portrait-studio-controls"
          aria-label="Portrait appearance controls"
          title="Appearance & export"
          className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
            controlsOpen
              ? "border-white/35 bg-white/15 text-white"
              : "border-white/15 bg-black/60 text-neutral-300 hover:border-white/30 hover:bg-black/80 hover:text-white"
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={handleCopyLink}
          aria-label={`Copy short portrait link /${record.slug}`}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-2.5 text-xs font-medium text-neutral-100 backdrop-blur-md transition-colors hover:border-white/30 hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 sm:gap-2 sm:px-3"
        >
          <span className="hidden max-w-[135px] truncate font-mono text-[11px] text-white/55 sm:inline">
            /{record.slug}
          </span>
          {copied ? (
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copied</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Link</span>
            </span>
          )}
        </button>

        <span role="status" aria-live="polite" className="sr-only">
          {copied ? "Link copied" : ""}
        </span>

        {/* Compact Collapsed Controls Popover */}
        {controlsOpen && (
          <div
            id="portrait-studio-controls"
            role="dialog"
            aria-label="Portrait appearance and export controls"
            className="absolute top-[calc(100%+0.5rem)] right-[max(1rem,env(safe-area-inset-right))] w-60 rounded-2xl border border-white/15 bg-black/80 p-3.5 text-xs text-neutral-200 shadow-2xl backdrop-blur-md"
          >
            <div className="flex flex-col gap-3">
              <div>
                <p className="mb-2 font-mono text-[10px] tracking-wider text-neutral-400 uppercase">
                  Palette Tint
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {THEME_OPTIONS.map((opt) => {
                    const selected = theme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectTheme(opt.id)}
                        aria-label={opt.label}
                        aria-pressed={selected}
                        title={opt.label}
                        className={`flex h-8 cursor-pointer items-center justify-center rounded-lg border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                          selected
                            ? "border-white/60 bg-white/10"
                            : "border-white/10 bg-white/[0.03] hover:border-white/25"
                        }`}
                      >
                        <span
                          className={`h-3.5 w-3.5 rounded-full ${opt.swatchClass}`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-neutral-400">
                  <label htmlFor="portrait-contrast-slider" className="uppercase">
                    Contrast
                  </label>
                  <span className="tabular-nums text-neutral-300">
                    {contrast.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="portrait-contrast-slider"
                  type="range"
                  min={0.85}
                  max={1.25}
                  step={0.05}
                  value={contrast}
                  onChange={(e) => setContrast(parseFloat(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[#d8e0e8]"
                />
              </div>

              <div className="flex items-center justify-between">
                <label
                  htmlFor="portrait-glow-toggle"
                  className="cursor-pointer font-mono text-[10px] tracking-wider text-neutral-400 uppercase"
                >
                  Silver Bloom
                </label>
                <button
                  id="portrait-glow-toggle"
                  type="button"
                  role="switch"
                  aria-checked={glowEnabled}
                  onClick={() => setGlowEnabled((g) => !g)}
                  className={`inline-flex h-5 w-9 cursor-pointer items-center rounded-full border px-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                    glowEnabled
                      ? "border-white/30 bg-[#d8e0e8]/30 justify-end"
                      : "border-white/15 bg-white/5 justify-start"
                  }`}
                >
                  <span className="h-3.5 w-3.5 rounded-full bg-[#d8e0e8]" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleSavePng}
                className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 font-medium text-neutral-100 transition-colors hover:border-white/30 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save PNG Snapshot</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
