"use client";

import React, { useEffect, useRef, useState } from "react";
import { Bell, Check, Loader2, X } from "lucide-react";
import { useFeedback } from "@/components/FeedbackToast";
import {
  formatElapsedMmSs,
  formatLatencyCompact,
  formatUptimeCompact,
  probeEngineHealth,
  useEngineHealth,
} from "@/lib/engine-health";

export interface BackendWakeModalProps {
  open: boolean;
  hasQueuedUpload: boolean;
  autoResumeEnabled: boolean;
  onToggleAutoResume: (next: boolean) => void;
  onConvertNow: () => void;
  onDismiss: () => void;
}

function formatCheckedClock(iso: string | null): string {
  if (!iso) return "";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleTimeString([], {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export function BackendWakeModal({
  open,
  hasQueuedUpload,
  autoResumeEnabled,
  onToggleAutoResume,
  onConvertNow,
  onDismiss,
}: BackendWakeModalProps) {
  const health = useEngineHealth();
  const { pushToast } = useFeedback();
  const primaryButtonRef = useRef<HTMLButtonElement | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [notifyPermission, setNotifyPermission] = useState<
    NotificationPermission | "unsupported"
  >("unsupported");

  useEffect(() => {
    if (!open) return;
    const rafId = window.requestAnimationFrame(() => {
      setNowMs(Date.now());
      if (typeof Notification !== "undefined") {
        setNotifyPermission(Notification.permission);
      }
      primaryButtonRef.current?.focus();
    });
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onDismiss]);

  if (!open) return null;

  const isOnline = Boolean(
    health.reachable && (health.state === "ready" || health.dbReady)
  );
  const isOffline = health.state === "offline";
  const showStopwatch = !isOnline && !isOffline && health.wakeStartedAt !== null;
  const elapsedMs =
    health.wakeStartedAt !== null
      ? Math.max(0, nowMs - health.wakeStartedAt)
      : 0;

  const dotClass = isOffline
    ? "bg-rose-400"
    : isOnline
      ? "bg-emerald-400"
      : `bg-amber-300 ${health.probing ? "animate-pulse" : ""}`;

  const headerTitle = isOffline
    ? "ENGINE OFFLINE"
    : isOnline
      ? "ENGINE ONLINE"
      : "SERVER WAKE-UP";

  // Row 1: Container telemetry
  let containerValue = "Checking";
  let containerTone = "text-neutral-300";
  if (isOffline) {
    containerValue = "Offline";
    containerTone = "text-rose-300";
  } else if (health.reachable === true) {
    containerValue =
      health.uptimeMs !== null
        ? `Online · up ${formatUptimeCompact(health.uptimeMs)}`
        : "Online";
    containerTone = "text-emerald-300";
  } else if (health.reason === "timeout") {
    containerValue = `Timed out (${formatLatencyCompact(health.latencyMs)})`;
    containerTone = "text-amber-200";
  } else if (health.httpStatus) {
    containerValue = `Starting (HTTP ${health.httpStatus})`;
    containerTone = "text-amber-200";
  }

  // Row 2: Database telemetry
  let dbValue = "Waiting";
  let dbTone = "text-neutral-400";
  if (health.dbError) {
    dbValue = "Error";
    dbTone = "text-rose-300";
  } else if (health.reachable && health.dbReady) {
    dbValue = "Connected";
    dbTone = "text-emerald-300";
  }

  // Row 3: Vision models telemetry
  let visionValue = "Waiting";
  let visionTone = "text-neutral-400";
  if (health.reachable && health.modelsReady) {
    visionValue = `Ready · v${health.engineVersion ?? 4}`;
    visionTone = "text-emerald-300";
  } else if (
    health.reachable &&
    health.dbReady &&
    health.modelsReady === false
  ) {
    visionValue = "Warming up";
    visionTone = "text-amber-200";
  }

  // Live probe strip text
  const nextRetrySec =
    health.nextRetryAt !== null
      ? Math.max(1, Math.ceil((health.nextRetryAt - nowMs) / 1000))
      : null;

  let probeStripText = "Awaiting initial health probe";
  if (health.probing) {
    probeStripText = `Probe #${Math.max(1, health.probeCount)} · Pinging /api/health…`;
  } else if (isOffline) {
    probeStripText = "Offline · Waiting for network connection";
  } else if (health.probeCount > 0) {
    if (!health.reachable) {
      const codeStr = health.httpStatus ? `HTTP ${health.httpStatus}` : "ERR";
      probeStripText = `Probe #${health.probeCount} · ${codeStr} · ${formatLatencyCompact(health.latencyMs)}${
        nextRetrySec !== null ? ` · next check in ${nextRetrySec}s` : ""
      }`;
    } else if (health.state === "initializing") {
      probeStripText = `Probe #${health.probeCount} · 200 OK · ${formatLatencyCompact(health.latencyMs)}${
        nextRetrySec !== null ? ` · next check in ${nextRetrySec}s` : ""
      }`;
    } else {
      const timeLabel = formatCheckedClock(health.checkedAt);
      probeStripText = `Probe #${health.probeCount} · 200 OK · ${formatLatencyCompact(health.latencyMs)}${
        timeLabel ? ` · ${timeLabel}` : ""
      }`;
    }
  }

  const handleRequestNotify = async () => {
    if (typeof Notification === "undefined") return;
    try {
      const result = await Notification.requestPermission();
      setNotifyPermission(result);
      if (result === "granted") {
        pushToast({
          id: "wake-notify-enabled",
          variant: "success",
          title: "Notifications enabled",
          description: "You will be alerted if this tab is in the background.",
        });
      }
    } catch {
      // ignore cancelled prompt
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10010] flex items-end justify-center bg-black/82 p-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wake-modal-title"
      data-testid="backend-wake-modal"
    >
      <div className="relative w-full max-w-[400px] divide-y divide-white/[0.08] overflow-hidden rounded-xl border border-white/[0.12] bg-[#060607]/95 text-white shadow-[0_32px_96px_rgba(0,0,0,0.9)] backdrop-blur-2xl">
        {/* Band 1: Compact Header Bar + indeterminate hairline strictly during active probe */}
        <div className="relative flex items-center justify-between gap-3 px-4 py-3">
          {health.probing && (
            <div
              className="pointer-events-none absolute top-0 right-0 left-0 h-px overflow-hidden"
              aria-hidden="true"
            >
              <div className="telemetry-scan-line h-full w-1/3 bg-gradient-to-r from-transparent via-white/80 to-transparent" />
            </div>
          )}

          <div className="flex min-w-0 items-center gap-2.5">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
            <h2
              id="wake-modal-title"
              className="truncate font-mono text-xs font-medium tracking-[0.12em] text-neutral-100"
            >
              {headerTitle}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {showStopwatch && (
              <span
                data-testid="wake-elapsed-clock"
                className="font-mono text-xs tabular-nums text-neutral-200"
              >
                {formatElapsedMmSs(elapsedMs)}
              </span>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close telemetry modal"
              className="-mr-2 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg text-neutral-400 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Band 2: Live Signal Matrix */}
        <div className="px-4 py-3.5">
          <dl className="grid grid-cols-[96px_1fr] items-baseline gap-y-2.5 font-mono text-xs">
            <dt className="text-[11px] tracking-wide text-neutral-500">
              CONTAINER
            </dt>
            <dd
              data-testid="telemetry-container"
              className={`text-right tabular-nums ${containerTone}`}
            >
              {containerValue}
            </dd>

            <dt className="text-[11px] tracking-wide text-neutral-500">
              DATABASE
            </dt>
            <dd
              data-testid="telemetry-database"
              title={health.dbError ?? undefined}
              className={`text-right tabular-nums ${dbTone}`}
            >
              {dbValue}
            </dd>

            <dt className="text-[11px] tracking-wide text-neutral-500">
              VISION
            </dt>
            <dd
              data-testid="telemetry-vision"
              className={`text-right tabular-nums ${visionTone}`}
            >
              {visionValue}
            </dd>
          </dl>
        </div>

        {/* Band 3: Live Probe Strip */}
        <div className="bg-white/[0.02] px-4 py-2.5">
          <p
            data-testid="wake-probe-strip"
            className="truncate font-mono text-[11px] tabular-nums text-neutral-400"
          >
            {probeStripText}
          </p>
        </div>

        {/* Band 4: Minimal Action Bar */}
        <div className="flex flex-col gap-2 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hasQueuedUpload && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoResumeEnabled}
                  aria-label="Toggle auto-convert when server wakes"
                  onClick={() => onToggleAutoResume(!autoResumeEnabled)}
                  className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-2 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:px-2.5 ${
                    autoResumeEnabled
                      ? "border-white/30 bg-white/[0.09] text-neutral-100"
                      : "border-white/[0.1] bg-transparent text-neutral-500 hover:text-neutral-300"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      autoResumeEnabled ? "bg-emerald-400" : "bg-neutral-600"
                    }`}
                  />
                  <span>Auto-convert</span>
                </button>

                {notifyPermission !== "unsupported" && (
                  <button
                    type="button"
                    onClick={
                      notifyPermission === "granted"
                        ? undefined
                        : () => void handleRequestNotify()
                    }
                    disabled={notifyPermission === "granted"}
                    aria-label={
                      notifyPermission === "granted"
                        ? "Desktop notification enabled"
                        : "Notify when server is ready"
                    }
                    title={
                      notifyPermission === "granted"
                        ? "Notifications enabled"
                        : "Notify when server is ready"
                    }
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                      notifyPermission === "granted"
                        ? "border-white/25 bg-white/[0.08] text-emerald-300"
                        : "cursor-pointer border-white/[0.12] bg-transparent text-neutral-400 hover:border-white/25 hover:text-white"
                    }`}
                  >
                    {notifyPermission === "granted" ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            )}

            <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={onDismiss}
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-neutral-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:px-2.5"
              >
                Dismiss
              </button>

              {isOnline && hasQueuedUpload ? (
                <button
                  ref={primaryButtonRef}
                  type="button"
                  onClick={onConvertNow}
                  className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-white px-3 text-xs font-medium text-neutral-950 transition-colors hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:px-3.5"
                >
                  <span>Convert now</span>
                </button>
              ) : (
                <button
                  ref={primaryButtonRef}
                  type="button"
                  onClick={() => void probeEngineHealth()}
                  disabled={health.probing || isOffline}
                  className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-white px-3 text-xs font-medium text-neutral-950 transition-colors hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-wait disabled:opacity-55 sm:px-3.5"
                >
                  {health.probing && (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  <span>{health.probing ? "Checking…" : "Check now"}</span>
                </button>
              )}
            </div>
          </div>

          {hasQueuedUpload && (
            <p className="text-[11px] text-neutral-500">
              Photo &amp; form stay saved while you wait.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
