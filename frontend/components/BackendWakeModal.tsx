"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Bell,
  Check,
  Loader2,
  RefreshCw,
  Server,
  X,
} from "lucide-react";
import { useFeedback } from "@/components/FeedbackToast";

export const COLD_START_EMA_KEY = "living_ascii_last_cold_start_ms";
export const DEFAULT_COLD_START_MS = 45_000;
export const MIN_COLD_START_MS = 20_000;
export const MAX_COLD_START_MS = 90_000;

export function clampColdStartMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_COLD_START_MS;
  return Math.min(MAX_COLD_START_MS, Math.max(MIN_COLD_START_MS, Math.round(value)));
}

export function readColdStartEstimateMs(): number {
  if (typeof window === "undefined") return DEFAULT_COLD_START_MS;
  try {
    const raw = window.localStorage.getItem(COLD_START_EMA_KEY);
    if (!raw) return DEFAULT_COLD_START_MS;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_COLD_START_MS;
    return clampColdStartMs(parsed);
  } catch {
    return DEFAULT_COLD_START_MS;
  }
}

export function recordColdStartDurationMs(measuredMs: number): number {
  if (typeof window === "undefined") return DEFAULT_COLD_START_MS;
  if (!Number.isFinite(measuredMs) || measuredMs < 3_000) {
    return readColdStartEstimateMs();
  }
  const previous = readColdStartEstimateMs();
  const clampedSample = clampColdStartMs(measuredMs);
  const next = clampColdStartMs(previous * 0.6 + clampedSample * 0.4);
  try {
    window.localStorage.setItem(COLD_START_EMA_KEY, String(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export interface BackendWakeModalProps {
  open: boolean;
  startedAtMs: number;
  estimatedTotalMs: number;
  autoRetryEnabled: boolean;
  retryingNow?: boolean;
  mode: "upload" | "health";
  onToggleAutoRetry: (next: boolean) => void;
  onRetryNow: () => void;
  onDismiss: () => void;
}

const BOOT_STEPS = [
  "Waking cloud container",
  "Loading MediaPipe vision & face models",
  "Connecting to Neon portrait vault",
];

export function BackendWakeModal({
  open,
  startedAtMs,
  estimatedTotalMs,
  autoRetryEnabled,
  retryingNow = false,
  mode,
  onToggleAutoRetry,
  onRetryNow,
  onDismiss,
}: BackendWakeModalProps) {
  const { pushToast } = useFeedback();
  const retryButtonRef = useRef<HTMLButtonElement | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [notifyPermission, setNotifyPermission] = useState<NotificationPermission | "unsupported">("unsupported");

  useEffect(() => {
    if (!open) return;
    const rafId = window.requestAnimationFrame(() => {
      setNowMs(Date.now());
      if (typeof Notification !== "undefined") {
        setNotifyPermission(Notification.permission);
      }
    });
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(id);
    };
  }, [open, startedAtMs]);

  useEffect(() => {
    if (!open) return;
    const rafId = window.requestAnimationFrame(() => {
      retryButtonRef.current?.focus();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onDismiss]);

  if (!open) return null;

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const safeEst = clampColdStartMs(estimatedTotalMs);
  const remainingSec = Math.max(0, Math.ceil((safeEst - elapsedMs) / 1000));
  const progressRatio = Math.min(0.95, elapsedMs / Math.max(20_000, safeEst));

  const activeStep =
    progressRatio < 0.34 ? 0 : progressRatio < 0.76 ? 1 : 2;

  const handleRequestNotify = async () => {
    if (typeof Notification === "undefined") return;
    try {
      const result = await Notification.requestPermission();
      setNotifyPermission(result);
      if (result === "granted") {
        pushToast({
          id: "wake-notify-enabled",
          variant: "success",
          title: "Browser notification enabled",
          description: "We will alert you as soon as the ASCII engine wakes up.",
        });
      } else {
        pushToast({
          id: "wake-notify-denied",
          variant: "info",
          title: "Notifications stayed off",
          description: "Keep Auto-Retry on and this tab will finish automatically.",
        });
      }
    } catch {
      // ignore permission prompt cancellation
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10010] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wake-modal-title"
      aria-describedby="wake-modal-desc"
      data-testid="backend-wake-modal"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-white/15 bg-[#09090d]/95 p-5 text-white shadow-[0_28px_90px_rgba(0,0,0,0.85)] backdrop-blur-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-500/15 text-amber-300">
              <Server className="h-5 w-5" aria-hidden="true" />
              <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-amber-400 shadow-[0_0_10px_#fbbf24]">
                <span className="absolute inset-0 animate-ping rounded-full bg-amber-400 opacity-75" />
              </span>
            </span>
            <div>
              <h2
                id="wake-modal-title"
                className="font-mono text-base font-medium tracking-tight text-white"
              >
                Waking the ASCII Engine
              </h2>
              <p className="mt-0.5 font-mono text-[11px] uppercase tracking-wider text-amber-300/90">
                Free Cloud Cold Start
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss wake modal and keep photo"
            className="inline-flex min-h-[44px] min-w-[44px] -mt-1.5 -mr-1.5 cursor-pointer items-center justify-center rounded-lg text-neutral-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p
          id="wake-modal-desc"
          className="mt-3 text-xs leading-relaxed text-neutral-300 sm:text-[13px]"
        >
          {mode === "upload"
            ? "Our vision backend sleeps after 15 minutes of inactivity. Booting usually takes 25–55 seconds — your selected photo and message remain safely preserved."
            : "Our vision backend is spinning up from sleep. Once awake, portrait conversion runs in about a second."}
        </p>

        {/* Live elapsed + ETA counters */}
        <div className="mt-4 rounded-xl border border-white/10 bg-black/65 p-3.5">
          <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
            <span className="text-neutral-200">
              Elapsed: <strong className="text-white">{elapsedSec}s</strong>
            </span>
            <span className="text-[#a5d8ff]">
              {remainingSec > 2
                ? `Come back in ~${remainingSec}s`
                : "Finalizing boot…"}
            </span>
          </div>

          <div
            className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressRatio * 100)}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#38bdf8] via-[#a5d8ff] to-emerald-400 transition-all duration-300 ease-out"
              style={{ width: `${Math.max(6, Math.round(progressRatio * 100))}%` }}
            />
          </div>

          <ol className="mt-3.5 flex flex-col gap-2">
            {BOOT_STEPS.map((label, idx) => {
              const isDone = idx < activeStep;
              const isCurrent = idx === activeStep;
              return (
                <li
                  key={label}
                  className={`flex items-center gap-2.5 text-xs transition-colors ${
                    isDone
                      ? "text-emerald-300"
                      : isCurrent
                        ? "font-medium text-white"
                        : "text-neutral-500"
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      isDone
                        ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-300"
                        : isCurrent
                          ? "border-[#a5d8ff]/60 bg-[#38bdf8]/15 text-[#a5d8ff]"
                          : "border-white/15 bg-white/5 text-neutral-500"
                    }`}
                  >
                    {isDone ? (
                      <Check className="h-3 w-3" aria-hidden="true" />
                    ) : isCurrent ? (
                      <Loader2
                        className="h-3 w-3 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    )}
                  </span>
                  <span>{label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Auto-retry switch */}
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-medium text-neutral-100">
              Auto-retry every 4s
            </p>
            <p className="text-[11px] text-neutral-400">
              {mode === "upload"
                ? "Automatically converts as soon as the server replies"
                : "Marks Engine Ready automatically when awake"}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoRetryEnabled}
            aria-label="Toggle auto-retry every 4 seconds"
            onClick={() => onToggleAutoRetry(!autoRetryEnabled)}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
              autoRetryEnabled
                ? "border-emerald-400/50 bg-emerald-500/30"
                : "border-white/20 bg-white/10"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                autoRetryEnabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* Action controls */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            ref={retryButtonRef}
            type="button"
            onClick={onRetryNow}
            disabled={retryingNow}
            className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#e2e8f0] px-4 text-xs font-medium text-neutral-950 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-wait disabled:opacity-75"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${retryingNow ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{retryingNow ? "Checking…" : "Retry Now"}</span>
          </button>

          {notifyPermission !== "unsupported" &&
            notifyPermission !== "granted" && (
              <button
                type="button"
                onClick={handleRequestNotify}
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-neutral-200 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Notify me</span>
              </button>
            )}

          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-transparent px-3.5 text-xs font-medium text-neutral-300 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            {mode === "upload" ? "Cancel & Keep Photo" : "Dismiss"}
          </button>
        </div>
      </div>
    </div>
  );
}
