"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, ChevronDown, Image as ImageIcon, X } from "lucide-react";
import { FileUpload } from "@/components/ui/file-upload";
import {
  generateLiveCutoutPreview,
  type CutoutPreviewResult,
} from "@/lib/cutout-preview";
import {
  clampToMaxWords,
  countWords,
  formatCompactFileSize,
  MAX_CUSTOM_WORDS,
  MAX_NAME_LENGTH,
  slugifyName,
} from "@/lib/portrait-form";
import { usePortraitTransition } from "@/lib/portrait-transition";
import {
  OCCASION_OPTIONS,
  type OccasionOption,
  type PortraitUploadPayload,
} from "@/types/portrait";
import { cn } from "@/lib/utils";

export function UploadStudio() {
  const { startConversion } = usePortraitTransition();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [cutoutPreview, setCutoutPreview] =
    useState<CutoutPreviewResult | null>(null);
  const [previewMode, setPreviewMode] = useState<"cutout" | "original">(
    "cutout",
  );
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
    null,
  );
  const [uploadResetKey, setUploadResetKey] = useState(0);

  const [recipientName, setRecipientName] = useState("");
  const [slugSuffix] = useState("k7x");
  const [occasion, setOccasion] = useState<OccasionOption>("Birthday");
  const [customReason, setCustomReason] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hostLabel, setHostLabel] = useState("domain");

  const previewUrlRef = useRef<string | null>(null);
  const lastWarmupAtRef = useRef<number>(0);
  const previewReqIdRef = useRef<number>(0);

  const warmUpBackend = () => {
    lastWarmupAtRef.current = Date.now();
    fetch("/api/health", { cache: "no-store" }).catch(() => {
      // Ignore silent cold-start warmup errors
    });
  };

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.host) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHostLabel(window.location.host);
    }
    warmUpBackend();
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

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

    if (Date.now() - lastWarmupAtRef.current > 10 * 60 * 1000) {
      warmUpBackend();
    }

    revokeCurrentPreview();
    const nextUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextUrl;

    setSelectedFile(file);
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
  };

  const handleClearFile = () => {
    previewReqIdRef.current++;
    revokeCurrentPreview();
    setSelectedFile(null);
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
      "file-upload-handle",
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
    e: React.ChangeEvent<HTMLTextAreaElement>,
  ) => {
    const clamped = clampToMaxWords(
      e.target.value,
      customReason,
      MAX_CUSTOM_WORDS,
    );
    setCustomReason(clamped);
    setSubmitError(null);
  };

  const triggerSubmit = () => {
    if (!canSubmit || !selectedFile) return;

    setSubmitError(null);

    const payload: PortraitUploadPayload = {
      file: selectedFile,
      recipientName: trimmedName,
      slugPreview: `/${slugPreview}`,
      occasion,
      ...(isCustom ? { customReason: trimmedCustomReason } : {}),
    };

    startConversion(payload, previewUrl, (message) => {
      const safeMsg =
        /<!doctype|<html/i.test(message)
          ? "Server is waking up — please tap Convert again."
          : message;
      setSubmitError(safeMsg);
    });
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    triggerSubmit();
  };

  const fileExtension =
    selectedFile?.name.split(".").pop()?.toUpperCase() || "IMG";

  return (
    <section
      aria-label="Living ASCII Upload Studio"
      className="mx-auto flex w-full max-w-2xl flex-col justify-center px-3.5 py-2 sm:px-6 sm:py-3"
    >
      <form
        onSubmit={handleSubmit}
        noValidate
        className="flex w-full flex-col gap-3.5 rounded-2xl border border-neutral-200/90 bg-white/95 p-4 shadow-[0_24px_80px_-28px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-5 dark:border-white/10 dark:bg-neutral-950/75"
      >
        {/* 1. Image Upload Zone */}
        <div className="flex flex-col gap-2">
          <div className="compact-dropzone flex min-h-[205px] w-full items-center overflow-hidden rounded-xl border border-dashed border-neutral-200 bg-white sm:min-h-[232px] dark:border-white/12 dark:bg-black/80">
            <FileUpload key={uploadResetKey} onChange={handleFileUpload} />
          </div>

          {!selectedFile ? (
            <p className="px-0.5 text-center font-mono text-[11px] tracking-wide text-neutral-500">
              Supports PNG, JPG, JPEG, WEBP, GIF, AVIF, HEIC, BMP, SVG
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-neutral-200 bg-neutral-50/90 px-3 py-2 dark:border-white/10 dark:bg-neutral-900/70">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-black dark:border-white/15">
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
                  <p className="truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    {selectedFile.name}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>
                      {formatCompactFileSize(selectedFile.size)}
                      {dimensions ? ` · ${dimensions.w}×${dimensions.h}` : ""}
                    </span>
                    {cutoutPreview && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewMode((m) =>
                            m === "cutout" ? "original" : "cutout",
                          )
                        }
                        aria-pressed={previewMode === "cutout"}
                        aria-label="Toggle live cutout preview"
                        className="inline-flex cursor-pointer items-center rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 dark:border-white/15 dark:bg-black/60 dark:text-neutral-200 dark:hover:bg-white/10"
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
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 sm:min-h-[34px] dark:border-white/15 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:border-white/25 dark:hover:bg-neutral-800 dark:hover:text-white dark:focus-visible:ring-neutral-600"
                >
                  Change photo
                </button>
                <button
                  type="button"
                  onClick={handleClearFile}
                  aria-label="Remove selected photo"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-transparent text-neutral-500 transition-colors hover:border-neutral-200 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 sm:min-h-[34px] sm:min-w-[34px] dark:text-neutral-400 dark:hover:border-white/15 dark:hover:bg-neutral-800 dark:hover:text-neutral-100 dark:focus-visible:ring-neutral-600"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 2. Name & Occasion Row (side-by-side on desktop for clean single-viewport fit) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* Portrait / Recipient Name */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="recipient-name"
                className="text-xs font-medium text-neutral-800 sm:text-sm dark:text-neutral-200"
              >
                Name
              </label>
              {recipientName.length >= 40 && (
                <span className="font-mono text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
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
              className="h-11 w-full rounded-lg border border-neutral-200 bg-neutral-50/50 px-3 text-base text-neutral-950 placeholder:text-neutral-400 transition-colors focus:border-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-900/10 sm:h-10 sm:text-sm dark:border-white/10 dark:bg-black/70 dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25 dark:focus:bg-neutral-950 dark:focus:ring-neutral-100/10"
            />
          </div>

          {/* Occasion / Reason */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="occasion-select"
              className="text-xs font-medium text-neutral-800 sm:text-sm dark:text-neutral-200"
            >
              Occasion / Reason
            </label>
            <div className="relative">
              <select
                id="occasion-select"
                name="occasion"
                value={occasion}
                onChange={handleOccasionChange}
                className="h-11 w-full cursor-pointer appearance-none rounded-lg border border-neutral-200 bg-neutral-50/50 pr-9 pl-3 text-base text-neutral-950 transition-colors focus:border-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-900/10 sm:h-10 sm:text-sm dark:border-white/10 dark:bg-black/70 dark:text-neutral-100 dark:focus:border-white/25 dark:focus:bg-neutral-950 dark:focus:ring-neutral-100/10"
              >
                {OCCASION_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option === "Custom" ? "Custom Note" : option}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-neutral-500 dark:text-neutral-400"
              />
            </div>
          </div>
        </div>

        {/* Live Short Link Preview */}
        {trimmedName.length > 0 && (
          <p
            aria-live="polite"
            className="-mt-1.5 break-all px-0.5 font-mono text-xs text-neutral-500 dark:text-neutral-400"
          >
            {hostLabel}/
            <span className="font-medium text-neutral-900 dark:text-[#d8e0e8]">
              {slugPreview}
            </span>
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
                  aria-describedby="custom-reason-counter"
                  className="w-full resize-none rounded-lg border border-neutral-200 bg-neutral-50/50 px-3 py-2 text-base leading-snug text-neutral-950 placeholder:text-neutral-400 transition-colors focus:border-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-900/10 sm:text-sm dark:border-white/10 dark:bg-black/70 dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25 dark:focus:bg-neutral-950 dark:focus:ring-neutral-100/10"
                />
                <div className="mt-1 flex items-center justify-between gap-2 px-0.5">
                  <span className="text-[11px] text-neutral-500">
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
                        ? "font-medium text-amber-600 dark:text-amber-400"
                        : "text-neutral-500 dark:text-neutral-400",
                    )}
                  >
                    {customWordCount} / {MAX_CUSTOM_WORDS} words
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Inline API / Conversion Error Alert */}
        {submitError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{submitError}</span>
            </div>
            {canSubmit && (
              <button
                type="button"
                onClick={triggerSubmit}
                className="shrink-0 cursor-pointer rounded-md border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-[11px] font-medium text-red-800 transition-colors hover:bg-red-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 dark:text-red-100"
              >
                Try Again
              </button>
            )}
          </div>
        )}

        {/* 3. Primary Action Button */}
        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-transparent bg-neutral-950 px-4 text-sm font-medium text-white transition-colors hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-2 focus-visible:ring-offset-white disabled:cursor-not-allowed disabled:border-neutral-200 disabled:bg-neutral-100 disabled:text-neutral-400 dark:bg-[#d8e0e8] dark:text-neutral-950 dark:hover:bg-white dark:focus-visible:ring-neutral-200 dark:focus-visible:ring-offset-neutral-950 dark:disabled:border-white/10 dark:disabled:bg-neutral-900 dark:disabled:text-neutral-500"
        >
          <span>Convert to Living ASCII →</span>
        </button>

        <p className="-mt-1 text-center font-mono text-[10.5px] leading-snug text-neutral-500 dark:text-neutral-500">
          Photos are processed temporarily &amp; deleted immediately · Your ASCII link stays permanent
        </p>
      </form>
    </section>
  );
}
