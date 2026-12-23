"use client";

import { useSyncExternalStore } from "react";
import { bgSetTimeout } from "@/lib/bg-timer";

export type EngineTelemetryState =
  | "checking"
  | "container_waking"
  | "initializing"
  | "ready"
  | "unavailable"
  | "offline";

export type BootPhase = "starting_db" | "loading_models" | "ready";
export type WakeReason =
  | "render_wake_page"
  | "service_suspended"
  | "timeout"
  | "bad_gateway"
  | "network_error"
  | "backend_error"
  | "wake_timeout";

export interface EngineHealthSnapshot {
  state: EngineTelemetryState;
  probing: boolean;
  reachable: boolean | null;
  phase: BootPhase | null;
  dbReady: boolean | null;
  dbError: string | null;
  modelsReady: boolean | null;
  uptimeMs: number | null;
  engineVersion: number | null;
  storage: string | null;
  httpStatus: number | null;
  reason: WakeReason | null;
  errorDetail: string | null;
  latencyMs: number | null;
  checkedAt: string | null;
  probeCount: number;
  wakeStartedAt: number | null;
  consecutiveFailures: number;
  consecutiveFastErrors: number;
}

export const WAKE_STARTED_STORAGE_KEY = "living_ascii_wake_started_at";
const PROBE_INTERVAL_MS = 2500;
const PROBE_TIMEOUT_MS = 12_500;
const MAX_STALE_WAKE_MS = 5 * 60 * 1000;
export const MAX_WAKE_WAIT_MS = 120_000;
const FAST_ERROR_LATENCY_MS = 500;
const MAX_FAST_ERRORS = 3;

const SERVER_SNAPSHOT: EngineHealthSnapshot = {
  state: "checking",
  probing: false,
  reachable: null,
  phase: null,
  dbReady: null,
  dbError: null,
  modelsReady: null,
  uptimeMs: null,
  engineVersion: null,
  storage: null,
  httpStatus: null,
  reason: null,
  errorDetail: null,
  latencyMs: null,
  checkedAt: null,
  probeCount: 0,
  wakeStartedAt: null,
  consecutiveFailures: 0,
  consecutiveFastErrors: 0,
};

let currentSnapshot: EngineHealthSnapshot = { ...SERVER_SNAPSHOT };
const listeners = new Set<() => void>();

let started = false;
let inFlightPromise: Promise<EngineHealthSnapshot> | null = null;
let inFlightAbort: AbortController | null = null;
let cancelScheduledTimer: (() => void) | null = null;

function emit() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

function setSnapshot(next: Partial<EngineHealthSnapshot>) {
  currentSnapshot = { ...currentSnapshot, ...next };
  emit();
}

function readPersistedWakeStart(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(WAKE_STARTED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      window.sessionStorage.removeItem(WAKE_STARTED_STORAGE_KEY);
      return null;
    }
    if (Date.now() - parsed > MAX_STALE_WAKE_MS) {
      window.sessionStorage.removeItem(WAKE_STARTED_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function persistWakeStart(ts: number | null) {
  if (typeof window === "undefined") return;
  try {
    if (ts === null) {
      window.sessionStorage.removeItem(WAKE_STARTED_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(WAKE_STARTED_STORAGE_KEY, String(ts));
    }
  } catch {
    // ignore storage errors
  }
}

function clearScheduledRetry() {
  if (cancelScheduledTimer) {
    cancelScheduledTimer();
    cancelScheduledTimer = null;
  }
}

function scheduleNextProbe(delayMs = PROBE_INTERVAL_MS) {
  if (typeof window === "undefined") return;
  clearScheduledRetry();
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return;
  }
  cancelScheduledTimer = bgSetTimeout(() => {
    cancelScheduledTimer = null;
    void probeEngineHealth();
  }, delayMs);
}

function ensureWakeStarted(preferredStartMs?: number): number {
  const existing = currentSnapshot.wakeStartedAt ?? readPersistedWakeStart();
  if (existing !== null) {
    persistWakeStart(existing);
    return existing;
  }
  const created =
    typeof preferredStartMs === "number" &&
    Number.isFinite(preferredStartMs) &&
    preferredStartMs > 0
      ? Math.round(preferredStartMs)
      : Date.now();
  persistWakeStart(created);
  return created;
}

function isHtmlLike(contentType: string, body: string): boolean {
  if (contentType.includes("text/html")) return true;
  const trimmed = body.trimStart();
  return trimmed.startsWith("<") || /<!doctype\s+html/i.test(trimmed);
}

function formatUnavailableDetail(
  reason: WakeReason,
  httpStatus: number | null,
  rawDetail: string | null,
  timedOutAfterCap: boolean
): string {
  if (reason === "service_suspended") {
    return (
      rawDetail ||
      "Backend service appears suspended or out of free-tier hours. Check Render dashboard."
    );
  }
  if (timedOutAfterCap) {
    const codePart = httpStatus ? ` (HTTP ${httpStatus})` : "";
    return `Backend did not respond after 2m${codePart}. Check Render deploy logs or free-tier usage.`;
  }
  if (reason === "backend_error" || httpStatus === 404 || httpStatus === 500) {
    const codePart = httpStatus ? ` (HTTP ${httpStatus})` : "";
    return (
      rawDetail ||
      `Backend returned an error${codePart}. Check Render deploy logs or BACKEND_API_URL.`
    );
  }
  const codePart = httpStatus ? ` (HTTP ${httpStatus})` : "";
  return (
    rawDetail ||
    `Backend is currently unreachable${codePart}. Check Render deploy logs or free-tier usage.`
  );
}

function normalizeReason(
  raw: unknown,
  fallback: WakeReason
): WakeReason {
  if (
    raw === "render_wake_page" ||
    raw === "service_suspended" ||
    raw === "timeout" ||
    raw === "bad_gateway" ||
    raw === "network_error" ||
    raw === "backend_error" ||
    raw === "wake_timeout"
  ) {
    return raw;
  }
  return fallback;
}

export async function probeEngineHealth(): Promise<EngineHealthSnapshot> {
  if (inFlightPromise) {
    return inFlightPromise;
  }

  clearScheduledRetry();

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setSnapshot({
      state: "offline",
      probing: false,
      reachable: false,
      checkedAt: new Date().toISOString(),
    });
    return currentSnapshot;
  }

  const controller = new AbortController();
  inFlightAbort = controller;
  const cancelTimeout =
    typeof window !== "undefined"
      ? bgSetTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
      : null;

  const attemptNum = currentSnapshot.probeCount + 1;
  const startedAt = Date.now();

  setSnapshot({
    probing: true,
    probeCount: attemptNum,
  });

  const runProbe = async (): Promise<EngineHealthSnapshot> => {
    try {
      const res = await fetch("/api/health", {
        cache: "no-store",
        keepalive: true,
        signal: controller.signal,
      });
      const measuredLatencyMs = Math.max(1, Date.now() - startedAt);
      const contentType = (
        res.headers.get("content-type") || ""
      ).toLowerCase();
      const rawText = await res.text();
      const nowIso = new Date().toISOString();

      let parsed: Record<string, unknown> | null = null;
      if (!isHtmlLike(contentType, rawText)) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      const parsedReachable =
        parsed && typeof parsed.reachable === "boolean"
          ? parsed.reachable
          : null;

      // Case 1: Suspended, backend error, HTML wake page, or gateway error
      if (!parsed || parsedReachable === false || res.status >= 500) {
        const parsedState =
          parsed && typeof parsed.state === "string" ? parsed.state : "";
        const parsedDetail =
          parsed && typeof parsed.detail === "string" ? parsed.detail : null;
        const reason = normalizeReason(
          parsed?.reason,
          isHtmlLike(contentType, rawText) ? "render_wake_page" : "bad_gateway"
        );
        const httpStatus =
          parsed && typeof parsed.httpStatus === "number"
            ? parsed.httpStatus
            : res.status || 502;
        const latencyMs =
          parsed && typeof parsed.latencyMs === "number"
            ? parsed.latencyMs
            : measuredLatencyMs;

        const wakeStartedAt = ensureWakeStarted();
        const wakeElapsedMs = Math.max(0, Date.now() - wakeStartedAt);
        const nextFailures = currentSnapshot.consecutiveFailures + 1;
        const isFastFailure =
          latencyMs < FAST_ERROR_LATENCY_MS &&
          (parsedState === "backend_error" ||
            httpStatus === 502 ||
            httpStatus === 500 ||
            httpStatus === 404);
        const nextFastErrors = isFastFailure
          ? currentSnapshot.consecutiveFastErrors + 1
          : 0;

        const hitWakeCap = wakeElapsedMs >= MAX_WAKE_WAIT_MS;
        const isHardHttpError =
          (parsedState === "backend_error" &&
            (httpStatus === 404 || httpStatus === 500) &&
            nextFailures >= 2) ||
          nextFastErrors >= MAX_FAST_ERRORS;
        const shouldEscalateUnavailable =
          parsedState === "service_suspended" ||
          reason === "service_suspended" ||
          hitWakeCap ||
          isHardHttpError;

        if (shouldEscalateUnavailable) {
          const finalReason: WakeReason = hitWakeCap ? "wake_timeout" : reason;
          persistWakeStart(null);
          clearScheduledRetry();
          setSnapshot({
            state: "unavailable",
            probing: false,
            reachable: false,
            phase: null,
            dbReady: false,
            dbError: null,
            modelsReady: false,
            uptimeMs: null,
            httpStatus,
            reason: finalReason,
            errorDetail: formatUnavailableDetail(
              finalReason,
              httpStatus,
              parsedDetail,
              hitWakeCap
            ),
            latencyMs,
            checkedAt:
              parsed && typeof parsed.checkedAt === "string"
                ? parsed.checkedAt
                : nowIso,
            wakeStartedAt: null,
            consecutiveFailures: nextFailures,
            consecutiveFastErrors: nextFastErrors,
          });
          return currentSnapshot;
        }

        setSnapshot({
          state: "container_waking",
          probing: false,
          reachable: false,
          phase: null,
          dbReady: false,
          dbError: null,
          modelsReady: false,
          uptimeMs: null,
          httpStatus,
          reason,
          errorDetail: null,
          latencyMs,
          checkedAt:
            parsed && typeof parsed.checkedAt === "string"
              ? parsed.checkedAt
              : nowIso,
          wakeStartedAt,
          consecutiveFailures: nextFailures,
          consecutiveFastErrors: nextFastErrors,
        });
        scheduleNextProbe(PROBE_INTERVAL_MS);
        return currentSnapshot;
      }

      // Case 2: Backend responded with JSON telemetry
      const dbReady = Boolean(parsed.dbReady);
      const dbError =
        typeof parsed.dbError === "string" && parsed.dbError.length > 0
          ? parsed.dbError
          : null;
      const modelsReady = Boolean(parsed.modelsReady);
      const rawPhase = parsed.phase;
      const phase: BootPhase =
        rawPhase === "starting_db" ||
        rawPhase === "loading_models" ||
        rawPhase === "ready"
          ? rawPhase
          : !dbReady
            ? "starting_db"
            : !modelsReady
              ? "loading_models"
              : "ready";

      const isFullyReady = dbReady && modelsReady && phase === "ready";
      const latencyMs =
        typeof parsed.latencyMs === "number"
          ? parsed.latencyMs
          : measuredLatencyMs;
      const uptimeMs =
        typeof parsed.uptimeMs === "number" ? parsed.uptimeMs : 0;
      const engineVersion =
        typeof parsed.engineVersion === "number" ? parsed.engineVersion : 4;
      const storage =
        typeof parsed.storage === "string"
          ? parsed.storage
          : currentSnapshot.storage;

      const wakeStartedAt = dbReady ? null : ensureWakeStarted();
      if (dbReady) {
        persistWakeStart(null);
      } else if (wakeStartedAt !== null && Date.now() - wakeStartedAt >= MAX_WAKE_WAIT_MS) {
        persistWakeStart(null);
        clearScheduledRetry();
        setSnapshot({
          state: "unavailable",
          probing: false,
          reachable: true,
          phase,
          dbReady,
          dbError,
          modelsReady,
          uptimeMs,
          engineVersion,
          storage,
          httpStatus: typeof parsed.httpStatus === "number" ? parsed.httpStatus : res.status,
          reason: "wake_timeout",
          errorDetail:
            dbError ||
            "Database initialization took longer than 2m. Check Neon or Render logs.",
          latencyMs,
          checkedAt:
            typeof parsed.checkedAt === "string" ? parsed.checkedAt : nowIso,
          wakeStartedAt: null,
          consecutiveFailures: currentSnapshot.consecutiveFailures + 1,
          consecutiveFastErrors: 0,
        });
        return currentSnapshot;
      }

      setSnapshot({
        state: isFullyReady ? "ready" : "initializing",
        probing: false,
        reachable: true,
        phase,
        dbReady,
        dbError,
        modelsReady,
        uptimeMs,
        engineVersion,
        storage,
        httpStatus:
          typeof parsed.httpStatus === "number"
            ? parsed.httpStatus
            : res.status,
        reason: null,
        errorDetail: null,
        latencyMs,
        checkedAt:
          typeof parsed.checkedAt === "string" ? parsed.checkedAt : nowIso,
        wakeStartedAt,
        consecutiveFailures: 0,
        consecutiveFastErrors: 0,
      });

      if (!isFullyReady) {
        scheduleNextProbe(PROBE_INTERVAL_MS);
      } else {
        clearScheduledRetry();
      }

      return currentSnapshot;
    } catch (err: unknown) {
      const measuredLatencyMs = Math.max(1, Date.now() - startedAt);
      const offline =
        typeof navigator !== "undefined" && !navigator.onLine;
      const timedOut = err instanceof Error && err.name === "AbortError";

      if (offline) {
        setSnapshot({
          state: "offline",
          probing: false,
          reachable: false,
          reason: "network_error",
          httpStatus: null,
          latencyMs: measuredLatencyMs,
          checkedAt: new Date().toISOString(),
        });
        return currentSnapshot;
      }

      const wakeStartedAt = ensureWakeStarted();
      const wakeElapsedMs = Math.max(0, Date.now() - wakeStartedAt);
      const nextFailures = currentSnapshot.consecutiveFailures + 1;
      const httpStatus = timedOut ? 504 : 502;
      const isFastFailure =
        !timedOut && measuredLatencyMs < FAST_ERROR_LATENCY_MS;
      const nextFastErrors = isFastFailure
        ? currentSnapshot.consecutiveFastErrors + 1
        : 0;
      const hitWakeCap = wakeElapsedMs >= MAX_WAKE_WAIT_MS;

      if (hitWakeCap || nextFastErrors >= MAX_FAST_ERRORS) {
        const finalReason: WakeReason = hitWakeCap
          ? "wake_timeout"
          : "network_error";
        persistWakeStart(null);
        clearScheduledRetry();
        setSnapshot({
          state: "unavailable",
          probing: false,
          reachable: false,
          phase: null,
          dbReady: false,
          dbError: null,
          modelsReady: false,
          uptimeMs: null,
          httpStatus,
          reason: finalReason,
          errorDetail: formatUnavailableDetail(
            finalReason,
            httpStatus,
            null,
            hitWakeCap
          ),
          latencyMs: measuredLatencyMs,
          checkedAt: new Date().toISOString(),
          wakeStartedAt: null,
          consecutiveFailures: nextFailures,
          consecutiveFastErrors: nextFastErrors,
        });
        return currentSnapshot;
      }

      setSnapshot({
        state: "container_waking",
        probing: false,
        reachable: false,
        phase: null,
        dbReady: false,
        dbError: null,
        modelsReady: false,
        uptimeMs: null,
        httpStatus,
        reason: timedOut ? "timeout" : "network_error",
        errorDetail: null,
        latencyMs: measuredLatencyMs,
        checkedAt: new Date().toISOString(),
        wakeStartedAt,
        consecutiveFailures: nextFailures,
        consecutiveFastErrors: nextFastErrors,
      });
      scheduleNextProbe(PROBE_INTERVAL_MS);
      return currentSnapshot;
    } finally {
      if (cancelTimeout) {
        cancelTimeout();
      }
      if (inFlightAbort === controller) {
        inFlightAbort = null;
      }
      inFlightPromise = null;
    }
  };

  inFlightPromise = runProbe();
  return inFlightPromise;
}

/**
 * Mark an observed cold-start from an in-flight conversion request or gateway 502/503/504
 * without resetting any existing wake clock, and immediately trigger single-flight polling.
 */
export function notifyColdStartEncountered(opts?: {
  requestStartedAtMs?: number;
  httpStatus?: number;
  reason?: WakeReason;
}) {
  const wakeStartedAt = ensureWakeStarted(opts?.requestStartedAtMs);
  if (opts?.httpStatus !== undefined || !currentSnapshot.dbReady) {
    setSnapshot({
      state: "container_waking",
      reachable: false,
      dbReady: false,
      modelsReady: false,
      wakeStartedAt,
      errorDetail: null,
      httpStatus: opts?.httpStatus ?? currentSnapshot.httpStatus ?? 502,
      reason: opts?.reason ?? currentSnapshot.reason ?? "bad_gateway",
    });
  } else {
    setSnapshot({ wakeStartedAt });
  }
  void probeEngineHealth();
}

export function markEngineConversionSucceeded() {
  persistWakeStart(null);
  clearScheduledRetry();
  setSnapshot({
    state: "ready",
    probing: false,
    reachable: true,
    phase: currentSnapshot.modelsReady === false ? "loading_models" : "ready",
    dbReady: true,
    dbError: null,
    httpStatus: 200,
    reason: null,
    errorDetail: null,
    wakeStartedAt: null,
    consecutiveFailures: 0,
    consecutiveFastErrors: 0,
  });
}

export function recheckEngineHealth(): Promise<EngineHealthSnapshot> {
  persistWakeStart(null);
  clearScheduledRetry();
  inFlightAbort?.abort();
  setSnapshot({
    state: "checking",
    reachable: null,
    reason: null,
    errorDetail: null,
    httpStatus: null,
    wakeStartedAt: null,
    consecutiveFailures: 0,
    consecutiveFastErrors: 0,
  });
  return probeEngineHealth();
}

export function initEngineHealthMonitor() {
  if (typeof window === "undefined") return;
  if (!started) {
    started = true;
    const savedWake = readPersistedWakeStart();
    if (savedWake !== null && currentSnapshot.wakeStartedAt === null) {
      setSnapshot({
        state: "container_waking",
        wakeStartedAt: savedWake,
      });
    }

    window.addEventListener("online", () => {
      void probeEngineHealth();
    });
    window.addEventListener("offline", () => {
      clearScheduledRetry();
      inFlightAbort?.abort();
      setSnapshot({
        state: "offline",
        probing: false,
        reachable: false,
        checkedAt: new Date().toISOString(),
      });
    });
    document.addEventListener("visibilitychange", () => {
      if (
        document.visibilityState === "visible" &&
        currentSnapshot.state !== "ready" &&
        currentSnapshot.state !== "unavailable"
      ) {
        void probeEngineHealth();
      }
    });
  }

  if (
    currentSnapshot.state !== "ready" &&
    currentSnapshot.state !== "unavailable" &&
    !inFlightPromise &&
    cancelScheduledTimer === null
  ) {
    void probeEngineHealth();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): EngineHealthSnapshot {
  return currentSnapshot;
}

function getServerSnapshot(): EngineHealthSnapshot {
  return SERVER_SNAPSHOT;
}

export function useEngineHealth(): EngineHealthSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Format elapsed milliseconds as crisp tabular-nums MM:SS stopwatch. */
export function formatElapsedMmSs(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatLatencyCompact(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "--";
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}
