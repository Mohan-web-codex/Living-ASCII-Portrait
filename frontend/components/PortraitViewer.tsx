"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  Compass,
  Copy,
  Download,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useFeedback } from "@/components/FeedbackToast";
import {
  LivingAsciiCanvas,
  type GyroStatus,
  type LivingAsciiHandle,
  type PaletteTheme,
} from "@/components/LivingAsciiCanvas";
import { LogoMark } from "@/components/Navbar";
import { OccasionIntroStage } from "@/components/OccasionIntroStage";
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

export function PortraitViewer({
  slug,
  initialSkip = false,
  initialTheme,
}: {
  slug: string;
  initialSkip?: boolean;
  initialTheme?: string;
}) {
  const {
    consumeCachedPortrait,
    notifyPortraitMounted,
    isWaitingForEntrance,
    subscribeEntranceStart,
  } = usePortraitTransition();

  const canvasHandleRef = useRef<LivingAsciiHandle>(null);
  const controlsContainerRef = useRef<HTMLDivElement>(null);
  const controlsDialogRef = useRef<HTMLDivElement>(null);
  const controlsTriggerRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Lazy initialize from TransitionProvider cache so /{slug} mounts directly without a loading flash
  const [record, setRecord] = useState<PortraitRecord | null>(() =>
    consumeCachedPortrait(slug),
  );
  const [loading, setLoading] = useState<boolean>(() => !consumeCachedPortrait(slug));
  const [notFound, setNotFound] = useState(false);

  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroStatus, setGyroStatus] = useState<GyroStatus>("unsupported");
  const [copied, setCopied] = useState(false);
  const [waitingForTransition, setWaitingForTransition] = useState(() =>
    isWaitingForEntrance(slug),
  );
  const [introOpen, setIntroOpen] = useState(() => !initialSkip);
  const [introBlockingPortrait, setIntroBlockingPortrait] = useState(
    () => !initialSkip,
  );
  const [introReplayKey, setIntroReplayKey] = useState(0);

  // Optional collapsed studio controls state
  const [controlsOpen, setControlsOpen] = useState(false);
  const [theme, setTheme] = useState<PaletteTheme>(() => {
    const candidate = initialTheme ?? null;
    return isValidTheme(candidate) ? candidate : "silver";
  });
  const [contrast, setContrast] = useState(1.0);
  const [glowEnabled, setGlowEnabled] = useState(true);
  const [paused, setPaused] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const announce = useCallback((msg: string) => {
    setAnnouncement(msg);
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    announceTimerRef.current = setTimeout(() => setAnnouncement(""), 2400);
  }, []);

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
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isWaitingForEntrance(slug)) {
      return;
    }
    return subscribeEntranceStart(() => {
      setWaitingForTransition(false);
    });
  }, [isWaitingForEntrance, slug, subscribeEntranceStart]);

  useEffect(() => {
    let cancelled = false;

    const loadPortrait = async () => {
      const cached = consumeCachedPortrait(slug, true);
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

  const { pushToast, setSheetActive } = useFeedback();
  const [canNativeShare, setCanNativeShare] = useState(false);
  const sheetDragStartYRef = useRef<number | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      setCanNativeShare(
        typeof navigator !== "undefined" && typeof navigator.share === "function",
      );
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    setSheetActive(controlsOpen);
    return () => setSheetActive(false);
  }, [controlsOpen, setSheetActive]);

  const handleSelectTheme = useCallback(
    (nextTheme: PaletteTheme) => {
      setTheme(nextTheme);
      const label =
        THEME_OPTIONS.find((opt) => opt.id === nextTheme)?.label ?? nextTheme;
      announce(`Theme changed to ${label}`);
      pushToast({
        id: "viewer-theme-toast",
        variant: "info",
        title: `Theme: ${label}`,
        description: "Palette applied to live portrait and share URL.",
        durationMs: 2600,
      });
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (nextTheme === "silver") {
          url.searchParams.delete("t");
        } else {
          url.searchParams.set("t", nextTheme);
        }
        window.history.replaceState(null, "", url.toString());
      }
    },
    [announce, pushToast],
  );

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
    announce("Portrait link copied");
    pushToast({
      id: "viewer-copy-toast",
      variant: "success",
      title: "Portrait link copied",
      description: shareUrl,
      durationMs: 3000,
    });
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  }, [announce, pushToast, record, theme]);

  const handleSharePortrait = useCallback(async () => {
    if (!record) return;
    const base =
      typeof window !== "undefined"
        ? `${window.location.origin}/${record.slug}`
        : `/${record.slug}`;
    const shareUrl = theme !== "silver" ? `${base}?t=${theme}` : base;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `For ${record.recipientName} — Living ASCII Portrait`,
          text: `Open this interactive Living ASCII Portrait for ${record.recipientName}.`,
          url: shareUrl,
        });
        announce("Shared portrait link");
        return;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
      }
    }
    await handleCopyLink();
  }, [announce, handleCopyLink, record, theme]);

  const handleReplay = useCallback(() => {
    setPaused(false);
    canvasHandleRef.current?.replay();
    announce("Portrait replayed");
  }, [announce]);

  const handleReplayGreeting = useCallback(() => {
    setControlsOpen(false);
    setPaused(false);
    setIntroReplayKey((k) => k + 1);
    setIntroBlockingPortrait(true);
    setIntroOpen(true);
    canvasHandleRef.current?.replay();
    pushToast({
      id: "viewer-replay-greeting",
      variant: "info",
      title: "Replaying occasion greeting",
      durationMs: 2400,
    });
  }, [pushToast]);

  const handleSavePng = useCallback(async () => {
    if (!record) return;
    setExportingPng(true);
    try {
      await canvasHandleRef.current?.exportPng(
        record.slug || record.recipientName,
      );
      pushToast({
        id: "viewer-save-png",
        variant: "success",
        title: "PNG snapshot downloaded",
        description: "Clean monochrome frame saved without cursor or HUD overlays.",
      });
    } catch {
      pushToast({
        id: "viewer-save-png-error",
        variant: "error",
        title: "Could not export PNG",
        description: "Please try saving again once the portrait settles.",
      });
    } finally {
      setTimeout(() => setExportingPng(false), 180);
    }
  }, [pushToast, record]);

  // Move focus into Controls dialog on open, trap Tab inside, and dismiss on outside click
  useEffect(() => {
    if (!controlsOpen) return;

    const dialog = controlsDialogRef.current;
    const getFocusable = () =>
      dialog
        ? Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          )
        : [];

    const rafFocus = window.requestAnimationFrame(() => {
      const items = getFocusable();
      items[0]?.focus({ preventScroll: true });
    });

    const onDialogKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = getFocusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !dialog?.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialog?.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    const onDocDown = (e: PointerEvent) => {
      if (
        controlsContainerRef.current &&
        !controlsContainerRef.current.contains(e.target as Node)
      ) {
        setControlsOpen(false);
        controlsTriggerRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener("keydown", onDialogKeyDown);
    document.addEventListener("pointerdown", onDocDown);
    return () => {
      window.cancelAnimationFrame(rafFocus);
      document.removeEventListener("keydown", onDialogKeyDown);
      document.removeEventListener("pointerdown", onDocDown);
    };
  }, [controlsOpen]);

  // Desktop keyboard shortcuts: R Replay, Space Pause/Resume, W Wind, B Blink, C Copy, S Save PNG, Esc Close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (introOpen) return;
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
        controlsTriggerRef.current?.focus();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "r") {
        handleReplay();
      } else if (e.code === "Space") {
        e.preventDefault();
        setPaused((p) => {
          const next = !p;
          announce(next ? "Paused" : "Resumed");
          return next;
        });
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
  }, [announce, controlsOpen, handleCopyLink, handleReplay, handleSavePng, introOpen]);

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
    <main
      className={`relative h-dvh min-h-dvh w-screen overflow-hidden bg-black ${exportingPng ? "cursor-none" : ""}`}
    >
      <LivingAsciiCanvas
        key={record.slug}
        ref={canvasHandleRef}
        data={record.portraitData}
        gyroEnabled={gyroEnabled}
        holdEntrance={waitingForTransition || introBlockingPortrait}
        theme={theme}
        contrast={contrast}
        glowEnabled={glowEnabled}
        paused={paused}
        ariaLabel={`Interactive Living ASCII Portrait of ${record.recipientName}`}
        onGyroStatusChange={setGyroStatus}
        onFirstPaint={handleFirstPaint}
      />

      {/* Solid #000000 shield behind PixelBlockReveal until loader curtain begins radial dissolve */}
      {introOpen && waitingForTransition && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-black"
        />
      )}

      {/* Choreographed 4-stage Occasion Intro Curtain (runs before portrait materialization) */}
      {introOpen && !waitingForTransition && (
        <OccasionIntroStage
          key={`${record.slug}:${introReplayKey}`}
          active={true}
          recipientName={record.recipientName}
          occasion={record.occasion}
          customReason={record.customReason}
          onStartPortraitReveal={() => {
            setIntroBlockingPortrait(false);
          }}
          onComplete={() => {
            setIntroBlockingPortrait(false);
            setIntroOpen(false);
          }}
        />
      )}

      {/* Top HUD Header with safe-area padding */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-2 pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pr-[max(1rem,env(safe-area-inset-right))] sm:pl-[max(1rem,env(safe-area-inset-left))]">
        {/* Top-left quiet clickable M home link + recipient attribution */}
        <div className="flex min-w-0 items-center gap-1.5 select-none sm:gap-2">
          <Link
            href="/"
            aria-label="Create a new Living ASCII Portrait"
            className="pointer-events-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-[#d8e0e8] opacity-75 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:min-w-[36px]"
          >
            <LogoMark className="h-4 w-auto sm:h-3.5" />
          </Link>
          <p
            className={`truncate font-mono text-[11px] text-white/65 transition-opacity duration-500 ${
              introOpen ? "opacity-0" : "opacity-100"
            }`}
          >
            {record.recipientName}
            {occasionLabel ? ` · ${occasionLabel}` : ""}
          </p>
        </div>

        {/* Top-right safe-area cluster: fades cleanly once greeting dissolves (avoid transform so fixed mobile sheet stays viewport-anchored) */}
        <div
          ref={controlsContainerRef}
          className={`relative flex shrink-0 items-center gap-1.5 transition-opacity duration-500 ease-out sm:gap-2 ${
            introOpen
              ? "pointer-events-none opacity-0"
              : "pointer-events-auto opacity-100"
          }`}
        >
          {gyroStatus === "needs-permission" && (
            <button
              type="button"
              onClick={handleRequestGyroPermission}
              aria-label="Enable motion tilt eye tracking"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-2.5 text-xs font-medium text-neutral-100 backdrop-blur-md transition-colors hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:min-w-[36px] sm:px-3"
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Tilt</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReplay}
            aria-label="Replay portrait reveal (R)"
            title="Replay reveal (R)"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/65 text-neutral-200 backdrop-blur-md transition-colors hover:border-white/30 hover:bg-black/85 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:min-w-[36px]"
          >
            <RotateCcw className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>

          <button
            ref={controlsTriggerRef}
            type="button"
            onClick={() => setControlsOpen((o) => !o)}
            aria-expanded={controlsOpen}
            aria-controls="portrait-studio-controls"
            aria-label="Portrait appearance controls"
            title="Appearance & export"
            className={`inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:min-w-[36px] ${
              controlsOpen
                ? "border-white/40 bg-white/15 text-white"
                : "border-white/15 bg-black/65 text-neutral-200 hover:border-white/30 hover:bg-black/85 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => void handleSharePortrait()}
            aria-label={
              canNativeShare
                ? `Share portrait link /${record.slug}`
                : `Copy short portrait link /${record.slug}`
            }
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-3 text-xs font-medium text-neutral-100 backdrop-blur-md transition-all active:scale-[0.97] hover-capable:hover:border-white/30 hover-capable:hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:gap-2 sm:px-3"
          >
            <span className="hidden max-w-[135px] truncate font-mono text-[11px] text-white/65 sm:inline">
              /{record.slug}
            </span>
            {copied ? (
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copied</span>
              </span>
            ) : canNativeShare ? (
              <span className="inline-flex items-center gap-1">
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Share</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy</span>
              </span>
            )}
          </button>

          <span role="status" aria-live="polite" className="sr-only">
            {announcement}
          </span>

          {/* Mobile Backdrop + Mobbin-Style Frosted Obsidian Bottom Sheet (<640px) / Anchored Popover (>=640px) */}
          {controlsOpen && (
            <>
              <div
                aria-hidden="true"
                onClick={() => {
                  setControlsOpen(false);
                  controlsTriggerRef.current?.focus({ preventScroll: true });
                }}
                className="fixed inset-0 z-30 bg-black/55 backdrop-blur-[2px] sm:hidden"
              />
              <div
                ref={controlsDialogRef}
                id="portrait-studio-controls"
                role="dialog"
                aria-modal="false"
                aria-label="Portrait appearance and export controls"
                onTouchStart={(e) => {
                  sheetDragStartYRef.current = e.touches[0]?.clientY ?? null;
                }}
                onTouchEnd={(e) => {
                  const startY = sheetDragStartYRef.current;
                  sheetDragStartYRef.current = null;
                  const endY = e.changedTouches[0]?.clientY;
                  if (
                    startY !== null &&
                    typeof endY === "number" &&
                    endY - startY > 56
                  ) {
                    setControlsOpen(false);
                    controlsTriggerRef.current?.focus({ preventScroll: true });
                  }
                }}
                className="fixed inset-x-0 bottom-0 z-40 rounded-t-2xl border-t border-white/15 bg-[#070709]/96 px-4 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-xs text-neutral-200 shadow-[0_-18px_60px_rgba(0,0,0,0.85)] backdrop-blur-2xl sm:absolute sm:inset-x-auto sm:top-[calc(100%+0.5rem)] sm:right-0 sm:bottom-auto sm:w-64 sm:rounded-2xl sm:border sm:bg-black/88 sm:p-3.5 sm:shadow-2xl sm:backdrop-blur-md"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25 sm:hidden"
                />
                <div className="flex flex-col gap-3.5 sm:gap-3">
                  <div>
                    <p className="mb-2 font-mono text-[10px] tracking-wider text-neutral-300 uppercase">
                      Palette Tint
                    </p>
                    <div className="grid grid-cols-4 gap-2 sm:gap-1.5">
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
                            className={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border transition-all active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:rounded-lg ${
                              selected
                                ? "border-white/60 bg-white/15"
                                : "border-white/15 bg-white/[0.04] hover-capable:hover:border-white/30"
                            }`}
                          >
                            <span
                              className={`h-4 w-4 rounded-full sm:h-3.5 sm:w-3.5 ${opt.swatchClass}`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-neutral-300">
                      <label htmlFor="portrait-contrast-slider" className="uppercase">
                        Contrast
                      </label>
                      <span className="tabular-nums text-neutral-100">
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
                      className="h-8 w-full cursor-pointer accent-[#d8e0e8] sm:h-2"
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="portrait-glow-toggle"
                      className="cursor-pointer font-mono text-[10px] tracking-wider text-neutral-300 uppercase"
                    >
                      Silver Bloom
                    </label>
                    <button
                      id="portrait-glow-toggle"
                      type="button"
                      role="switch"
                      aria-checked={glowEnabled}
                      onClick={() => setGlowEnabled((g) => !g)}
                      className={`inline-flex h-8 w-14 cursor-pointer items-center rounded-full border px-0.5 transition-colors active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:h-6 sm:w-10 ${
                        glowEnabled
                          ? "border-white/35 bg-[#d8e0e8]/30 justify-end"
                          : "border-white/15 bg-white/5 justify-start"
                      }`}
                    >
                      <span className="h-6 w-6 rounded-full bg-[#d8e0e8] sm:h-4 sm:w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-col sm:gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setControlsOpen(false);
                        handleReplay();
                      }}
                      className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] font-medium text-neutral-200 transition-all active:scale-[0.97] hover-capable:hover:border-white/30 hover-capable:hover:bg-white/12 hover-capable:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:hidden"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Replay Portrait</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleReplayGreeting}
                      className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] font-medium text-neutral-200 transition-all active:scale-[0.97] hover-capable:hover:border-white/30 hover-capable:hover:bg-white/12 hover-capable:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:rounded-lg"
                    >
                      <Sparkles className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                      <span>Replay Greeting</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        void handleSavePng();
                      }}
                      className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/10 font-medium text-neutral-100 transition-all active:scale-[0.97] hover-capable:hover:border-white/35 hover-capable:hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:min-h-[36px] sm:rounded-lg"
                    >
                      <Download className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                      <span>Save PNG</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        void handleCopyLink();
                      }}
                      className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/10 font-medium text-neutral-100 transition-all active:scale-[0.97] hover-capable:hover:border-white/35 hover-capable:hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:hidden"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      <span>Copy Link</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </header>
    </main>
  );
}
