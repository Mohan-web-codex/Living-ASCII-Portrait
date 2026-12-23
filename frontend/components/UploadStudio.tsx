"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  WifiOff,
  X,
} from "lucide-react";
import { useFeedback } from "@/components/FeedbackToast";
import { GradientASCII } from "@/components/GradientASCII";
import { FileUpload } from "@/components/ui/file-upload";
import {
  generateLiveCutoutPreview,
  type CutoutPreviewResult,
} from "@/lib/cutout-preview";
import {
  formatElapsedMmSs,
  formatLatencyCompact,
  initEngineHealthMonitor,
  probeEngineHealth,
  recheckEngineHealth,
  useEngineHealth,
} from "@/lib/engine-health";
import { optimizeImageForUpload } from "@/lib/image-optimize";
import {
  clampToMaxWords,
  countWords,
  formatCompactFileSize,
  MAX_CUSTOM_WORDS,
  MAX_NAME_LENGTH,
  slugifyName,
} from "@/lib/portrait-form";
import { usePortraitTransition } from "@/lib/portrait-transition";
import { cn } from "@/lib/utils";
import {
  OCCASION_OPTIONS,
  type OccasionOption,
  type PortraitUploadPayload,
} from "@/types/portrait";

export function UploadStudio() {
  const {
    startConversion,
    isBusy: isTransitionBusy,
  } = usePortraitTransition();
  const engineHealth = useEngineHealth();
  const { pushToast } = useFeedback();

  const [isMobile, setIsMobile] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [optimizedFile, setOptimizedFile] = useState<File | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [cutoutPreview, setCutoutPreview] =
    useState<CutoutPreviewResult | null>(null);
  const [previewMode, setPreviewMode] = useState<"cutout" | "original">(
    "cutout"
  );
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
    null
  );
  const [uploadResetKey, setUploadResetKey] = useState(0);

  const [recipientName, setRecipientName] = useState("");
  const [slugSuffix] = useState("k7x");
  const [occasion, setOccasion] = useState<OccasionOption>("Birthday");
  const [customReason, setCustomReason] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hostLabel, setHostLabel] = useState("domain");
  const [pillNowMs, setPillNowMs] = useState<number>(() => Date.now());

  const previewUrlRef = useRef<string | null>(null);
  const lastIdleProbeAtRef = useRef<number>(0);
  const previewReqIdRef = useRef<number>(0);
  const errorAlertRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (submitError) {
      errorAlertRef.current?.focus({ preventScroll: true });
    }
  }, [submitError]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    lastIdleProbeAtRef.current = Date.now();
    initEngineHealthMonitor();

    const mq = window.matchMedia("(max-width: 640px)");
    const rafInit = window.requestAnimationFrame(() => {
      if (window.location.host) {
        setHostLabel(window.location.host);
      }
      setIsMobile(mq.matches);
    });
    const onMqChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
    };
    mq.addEventListener("change", onMqChange);

    const onOnline = () => {
      pushToast({
        id: "network-status-toast",
        variant: "info",
        title: "Back online",
        description: "Checking engine availability…",
      });
    };
    const onOffline = () => {
      pushToast({
        id: "network-status-toast",
        variant: "warning",
        title: "You are offline",
        description: "Reconnect to the internet to convert your portrait.",
      });
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      window.cancelAnimationFrame(rafInit);
      mq.removeEventListener("change", onMqChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, [pushToast]);

  const isOnline = Boolean(
    engineHealth.reachable &&
      (engineHealth.state === "ready" || engineHealth.dbReady)
  );
  const isOffline = engineHealth.state === "offline";
  const isUnavailable = engineHealth.state === "unavailable";
  const showWakingPillClock =
    !isOnline &&
    !isOffline &&
    !isUnavailable &&
    engineHealth.wakeStartedAt !== null;

  useEffect(() => {
    if (!showWakingPillClock) return;
    const rafId = window.requestAnimationFrame(() => setPillNowMs(Date.now()));
    const id = window.setInterval(() => {
      setPillNowMs(Date.now());
    }, 250);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(id);
    };
  }, [showWakingPillClock]);

  const trimmedName = recipientName.trim();
  const trimmedCustomReason = customReason.trim();
  const customWordCount = countWords(customReason);
  const isCustom = occasion === "Custom";
  const isNearWordLimit = customWordCount >= 18;
  const slugPreview = `${slugifyName(trimmedName)}-${slugSuffix}`;

  const canSubmit =
    Boolean(selectedFile) &&
    trimmedName.length > 0 &&
    (!isCustom ||
      (trimmedCustomReason.length > 0 && customWordCount <= MAX_CUSTOM_WORDS));

  const revokeCurrentPreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  const handleFileUpload = (files: File[]) => {
    const file = files[0];
    if (!file) return;

    if (
      !isOnline &&
      Date.now() - lastIdleProbeAtRef.current > 12 * 60 * 1000
    ) {
      lastIdleProbeAtRef.current = Date.now();
      void probeEngineHealth();
    }

    revokeCurrentPreview();
    const nextUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextUrl;

    setSelectedFile(file);
    setOptimizedFile(null);
    setPreviewUrl(nextUrl);
    setPreviewFailed(false);
    setCutoutPreview(null);
    setPreviewMode("cutout");
    setDimensions(null);
    setSubmitError(null);

    const reqId = ++previewReqIdRef.current;
    void generateLiveCutoutPreview(file).then((result) => {
      if (previewReqIdRef.current === reqId && result) {
        setCutoutPreview(result);
        setDimensions({ w: result.origW, h: result.origH });
      }
    });
    void optimizeImageForUpload(file).then((prepared) => {
      if (previewReqIdRef.current === reqId) {
        setOptimizedFile(prepared);
      }
    });
  };

  const handleClearFile = () => {
    previewReqIdRef.current++;
    revokeCurrentPreview();
    setSelectedFile(null);
    setOptimizedFile(null);
    setPreviewUrl(null);
    setPreviewFailed(false);
    setCutoutPreview(null);
    setPreviewMode("cutout");
    setDimensions(null);
    setSubmitError(null);
    setUploadResetKey((k) => k + 1);
  };

  const handleChangePhotoClick = () => {
    const input = document.getElementById(
      "file-upload-handle"
    ) as HTMLInputElement | null;
    if (input) {
      input.value = "";
      input.click();
    }
  };

  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setRecipientName(e.target.value.slice(0, MAX_NAME_LENGTH));
    setSubmitError(null);
  };

  const handleOccasionChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value as OccasionOption;
    setOccasion(next);
    setSubmitError(null);
  };

  const handleCustomReasonChange = (
    e: React.ChangeEvent<HTMLTextAreaElement>
  ) => {
    const clamped = clampToMaxWords(
      e.target.value,
      customReason,
      MAX_CUSTOM_WORDS
    );
    setCustomReason(clamped);
    setSubmitError(null);
  };

  const triggerSubmit = async () => {
    if (!canSubmit || !selectedFile || isTransitionBusy || isPreparing) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const msg = "You appear to be offline — reconnect to convert your portrait.";
      setSubmitError(msg);
      pushToast({
        id: "offline-submit-toast",
        variant: "warning",
        title: "Offline",
        description: msg,
      });
      return;
    }

    setSubmitError(null);
    let uploadCandidate = optimizedFile;
    if (!uploadCandidate) {
      setIsPreparing(true);
      try {
        uploadCandidate = await optimizeImageForUpload(selectedFile);
      } finally {
        setIsPreparing(false);
      }
    }

    const payload: PortraitUploadPayload = {
      file: uploadCandidate ?? selectedFile,
      recipientName: trimmedName,
      slugPreview: `/${slugPreview}`,
      occasion,
      ...(isCustom ? { customReason: trimmedCustomReason } : {}),
    };

    startConversion(payload, previewUrl, (message) => {
      const safeMsg = /<!doctype|<html/i.test(message)
        ? "Server is starting — please try again."
        : message;
      setSubmitError(safeMsg);
    });
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void triggerSubmit();
  };

  const fileExtension =
    selectedFile?.name.split(".").pop()?.toUpperCase().slice(0, 6) || "IMG";
  const isPreCutout =
    cutoutPreview?.mode === "alpha" || cutoutPreview?.mode === "dark-bg";
  const wasOptimized =
    Boolean(selectedFile) &&
    Boolean(optimizedFile) &&
    optimizedFile!.size < selectedFile!.size;

  const wakeElapsedMs =
    engineHealth.wakeStartedAt !== null
      ? Math.max(0, pillNowMs - engineHealth.wakeStartedAt)
      : 0;

  return (
    <section
      aria-label="Living ASCII Upload Studio"
      className="mx-auto flex w-full max-w-2xl flex-col justify-center px-3.5 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-3"
    >
      {/* Screen 1 Interactive WebGL2 Ambient Horizon + Contrasty Dark Vignette Scrim */}
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        <GradientASCII
          colors={["#1e3fd8", "#f6f8ff", "#a5d8ff", "#38bdf8"]}
          shape="horizon"
          characters=" =+xX0S8#@"
          cellSize={isMobile ? 16 : 18}
          density={0.8}
          glyphOpacity={0.82}
          gradientOpacity={0.85}
          glow={0.22}
          flicker={0.18}
          speed={0.85}
          grain={0.06}
          mouseInteraction
          clickEffect="wave"
          intro
          dpr={isMobile ? 1.25 : 1.75}
          paused={isTransitionBusy}
        />
        <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/15 via-black/40 to-black/82" />
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="relative z-10 flex w-full flex-col gap-3 rounded-2xl border border-white/15 bg-black/72 p-4 text-white shadow-[0_24px_80px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:gap-3.5 sm:p-5"
      >
        {/* Top Studio Bar & Live Single-Source Engine Telemetry Pill */}
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-300">
            Portrait Studio
          </span>

          {isOffline ? (
            <span
              data-testid="engine-status-pill"
              className="inline-flex min-h-[24px] items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-0.5 font-mono text-[11px] text-rose-200 select-none"
            >
              <WifiOff className="h-3 w-3" aria-hidden="true" />
              <span>Offline</span>
            </span>
          ) : isUnavailable ? (
            <span
              data-testid="engine-status-pill"
              className="inline-flex min-h-[24px] items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-0.5 font-mono text-[11px] text-rose-200 select-none"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              <span>Engine unavailable</span>
            </span>
          ) : isOnline ? (
            <span
              data-testid="engine-status-pill"
              className="inline-flex min-h-[24px] items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-neutral-300 select-none"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>
                Engine ready
                {engineHealth.latencyMs !== null
                  ? ` · ${formatLatencyCompact(engineHealth.latencyMs)}`
                  : ""}
              </span>
            </span>
          ) : engineHealth.wakeStartedAt !== null ||
            engineHealth.state === "container_waking" ||
            engineHealth.state === "initializing" ? (
            <span
              data-testid="engine-status-pill"
              className="inline-flex min-h-[24px] items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-amber-200 select-none"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full bg-amber-300 ${
                  engineHealth.probing ? "animate-pulse" : ""
                }`}
              />
              <span>Server starting · {formatElapsedMmSs(wakeElapsedMs)}</span>
            </span>
          ) : (
            <span
              data-testid="engine-status-pill"
              className="inline-flex min-h-[24px] items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] text-neutral-300 select-none"
            >
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              <span>Checking…</span>
            </span>
          )}
        </div>

        {/* 1. Photo Upload Dropzone + Compact Selected Thumbnail Strip */}
        <div className="flex flex-col gap-2">
          <div className="overflow-hidden rounded-xl border border-white/15 bg-black/55">
            <FileUpload key={uploadResetKey} onChange={handleFileUpload} />
          </div>

          {!selectedFile ? (
            <p className="px-0.5 text-center font-mono text-[11px] tracking-wide text-neutral-300/90">
              Supports PNG, JPG, JPEG, WEBP, GIF, AVIF, HEIC, BMP, SVG
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/15 bg-neutral-950/85 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/20 bg-black">
                  {previewUrl && !previewFailed ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={
                        previewMode === "cutout" && cutoutPreview
                          ? cutoutPreview.dataUrl
                          : previewUrl
                      }
                      alt={
                        previewMode === "cutout" && cutoutPreview
                          ? `Isolated preview for ${selectedFile.name}`
                          : `Original preview for ${selectedFile.name}`
                      }
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (
                          !dimensions &&
                          (previewMode === "original" || !cutoutPreview) &&
                          img.naturalWidth &&
                          img.naturalHeight
                        ) {
                          setDimensions({
                            w: img.naturalWidth,
                            h: img.naturalHeight,
                          });
                        }
                      }}
                      onError={() => setPreviewFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-neutral-400">
                      <ImageIcon className="h-4 w-4" aria-hidden="true" />
                      <span className="mt-0.5 font-mono text-[9px] leading-none">
                        {fileExtension}
                      </span>
                    </div>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-white">
                    {selectedFile.name}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-neutral-300">
                    <span>
                      {formatCompactFileSize(selectedFile.size)}
                      {dimensions ? ` · ${dimensions.w}×${dimensions.h}` : ""}
                    </span>
                    {isPreCutout ? (
                      <span className="inline-flex items-center rounded border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-200">
                        Pre-Cutout · Fast Path
                      </span>
                    ) : wasOptimized && optimizedFile ? (
                      <span className="inline-flex items-center rounded border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-200">
                        Optimized · {formatCompactFileSize(optimizedFile.size)}
                      </span>
                    ) : null}
                    {cutoutPreview && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewMode((m) =>
                            m === "cutout" ? "original" : "cutout"
                          )
                        }
                        aria-pressed={previewMode === "cutout"}
                        aria-label="Toggle live cutout preview"
                        className="inline-flex min-h-[44px] cursor-pointer items-center rounded border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-medium text-neutral-100 transition-colors active:scale-[0.97] hover-capable:hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:min-h-[28px] sm:px-2 sm:py-0.5 sm:text-[10px]"
                      >
                        {previewMode === "cutout" ? "Cutout" : "Original"}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleChangePhotoClick}
                  className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-medium text-neutral-100 transition-colors active:scale-[0.97] hover-capable:hover:border-white/35 hover-capable:hover:bg-white/15 hover-capable:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:min-h-[36px]"
                >
                  Change photo
                </button>
                <button
                  type="button"
                  onClick={handleClearFile}
                  aria-label="Remove selected photo"
                  className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-transparent text-neutral-300 transition-colors active:scale-[0.97] hover-capable:hover:border-white/20 hover-capable:hover:bg-white/10 hover-capable:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:min-h-[36px] sm:min-w-[36px]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 2. Name & Occasion Row */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="recipient-name"
                className="text-xs font-medium text-neutral-200 sm:text-sm"
              >
                Name
              </label>
              {recipientName.length >= 40 && (
                <span className="font-mono text-[11px] tabular-nums text-neutral-300">
                  {recipientName.length} / {MAX_NAME_LENGTH}
                </span>
              )}
            </div>
            <input
              id="recipient-name"
              name="recipientName"
              type="text"
              value={recipientName}
              onChange={handleNameChange}
              placeholder="Enter name (e.g. Ananya)"
              maxLength={MAX_NAME_LENGTH}
              autoComplete="name"
              required
              aria-invalid={Boolean(submitError)}
              aria-describedby={submitError ? "studio-submit-error" : undefined}
              onFocus={(e) => {
                const target = e.currentTarget;
                window.setTimeout(() => {
                  target.scrollIntoView({ block: "nearest", behavior: "smooth" });
                }, 180);
              }}
              className="h-11 w-full rounded-lg border border-white/15 bg-black/70 px-3 text-base text-white placeholder:text-neutral-400 transition-colors focus:border-[#a5d8ff]/60 focus:bg-black/90 focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 sm:h-10 [@media(hover:hover)_and_(pointer:fine)]:text-sm"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="occasion-select"
              className="text-xs font-medium text-neutral-200 sm:text-sm"
            >
              Occasion / Reason
            </label>
            <div className="relative">
              <select
                id="occasion-select"
                name="occasion"
                value={occasion}
                onChange={handleOccasionChange}
                className="h-11 w-full cursor-pointer appearance-none rounded-lg border border-white/15 bg-black/70 pr-9 pl-3 text-base text-white transition-colors focus:border-[#a5d8ff]/60 focus:bg-black/90 focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 sm:h-10 [@media(hover:hover)_and_(pointer:fine)]:text-sm"
              >
                {OCCASION_OPTIONS.map((option) => (
                  <option
                    key={option}
                    value={option}
                    className="bg-[#09090d] text-white"
                  >
                    {option === "Custom" ? "Custom Note" : option}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-neutral-300"
              />
            </div>
          </div>
        </div>

        {/* Live Short Link Preview */}
        {trimmedName.length > 0 && (
          <p
            aria-live="polite"
            className="-mt-1.5 break-all px-0.5 font-mono text-xs text-neutral-300"
          >
            {hostLabel}/
            <span className="font-medium text-[#a5d8ff]">{slugPreview}</span>
          </p>
        )}

        {/* Custom Occasion Note */}
        <AnimatePresence initial={false}>
          {isCustom && (
            <motion.div
              key="custom-reason-panel"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="overflow-hidden"
            >
              <div>
                <label htmlFor="custom-reason" className="sr-only">
                  Custom occasion or note
                </label>
                <textarea
                  id="custom-reason"
                  name="customReason"
                  rows={2}
                  value={customReason}
                  onChange={handleCustomReasonChange}
                  placeholder="Write your custom occasion or note (max 20 words)..."
                  aria-invalid={Boolean(submitError)}
                  aria-describedby={
                    submitError
                      ? "custom-reason-counter studio-submit-error"
                      : "custom-reason-counter"
                  }
                  className="w-full resize-none rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-base leading-snug text-white placeholder:text-neutral-400 transition-colors focus:border-[#a5d8ff]/60 focus:bg-black/90 focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 [@media(hover:hover)_and_(pointer:fine)]:text-sm"
                />
                <div className="mt-1 flex items-center justify-between gap-2 px-0.5">
                  <span className="text-[11px] text-neutral-300">
                    {customWordCount === MAX_CUSTOM_WORDS
                      ? "20-word maximum reached"
                      : "Displayed subtly on the living portrait"}
                  </span>
                  <span
                    id="custom-reason-counter"
                    aria-live="polite"
                    className={cn(
                      "font-mono text-[11px] tabular-nums transition-colors",
                      isNearWordLimit
                        ? "font-medium text-amber-300"
                        : "text-neutral-300"
                    )}
                  >
                    {customWordCount} / {MAX_CUSTOM_WORDS} words
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Inline Engine Unavailable Notice with Manual Recheck */}
        {isUnavailable && !submitError && (
          <div
            data-testid="engine-unavailable-banner"
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2.5 rounded-xl border border-rose-400/35 bg-rose-500/12 px-3 py-2 text-xs text-rose-100"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-300"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">
                {engineHealth.errorDetail ||
                  "Backend did not respond after 2m (HTTP 502). Check Render deploy logs or free-tier usage."}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void recheckEngineHealth()}
              disabled={engineHealth.probing}
              className="min-h-[44px] shrink-0 cursor-pointer rounded-md border border-rose-300/45 bg-rose-500/25 px-3 py-1 text-[11px] font-medium text-white transition-colors hover:bg-rose-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:cursor-wait disabled:opacity-70 sm:min-h-[34px] sm:px-2.5"
            >
              Recheck
            </button>
          </div>
        )}

        {/* Inline API / Conversion Error Alert */}
        {submitError && (
          <div
            ref={errorAlertRef}
            id="studio-submit-error"
            tabIndex={-1}
            role="alert"
            className="flex items-center justify-between gap-2.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-300"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{submitError}</span>
            </div>
            {canSubmit && (
              <button
                type="button"
                onClick={() => void triggerSubmit()}
                className="min-h-[44px] shrink-0 cursor-pointer rounded-md border border-rose-300/45 bg-rose-500/25 px-3 py-1 text-[11px] font-medium text-white transition-colors hover:bg-rose-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 sm:min-h-[34px] sm:px-2.5"
              >
                Try Again
              </button>
            )}
          </div>
        )}

        {/* Primary Thumb-Zone CTA */}
        <button
          type="submit"
          disabled={!canSubmit || isPreparing || isTransitionBusy}
          aria-busy={isPreparing || isTransitionBusy}
          className="inline-flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-[#e2e8f0] px-4 text-base font-medium text-neutral-950 transition-all active:scale-[0.97] hover-capable:hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/10 disabled:text-neutral-400 [@media(hover:hover)_and_(pointer:fine)]:min-h-[48px] sm:rounded-lg [@media(hover:hover)_and_(pointer:fine)]:text-sm"
        >
          {isPreparing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Preparing photo…</span>
            </>
          ) : isTransitionBusy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Converting…</span>
            </>
          ) : (
            <span>Convert to Living ASCII →</span>
          )}
        </button>

        <p className="text-center text-[11px] leading-tight text-neutral-300/85">
          Photos are processed temporarily &amp; deleted immediately · Your ASCII
          link stays permanent
        </p>
      </form>
    </section>
  );
}
