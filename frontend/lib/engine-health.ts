"use client";

import { useSyncExternalStore } from "react";

export type EngineTelemetryState =
  | "checking"
  | "container_waking"
  | "initializing"
  | "ready"
  | "offline";

export type BootPhase = "starting_db" | "loading_models" | "ready";
export type WakeReason =
  | "render_wake_page"
  | "timeout"
  | "bad_gateway"
  | "network_error";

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
  latencyMs: number | null;
  checkedAt: string | null;
  probeCount: number;
  wakeStartedAt: number | null;
  nextRetryAt: number | null;
  consecutiveFailures: number;
}

const WAKE_STARTED_STORAGE_KEY = "living_ascii_wake_started_at";
const PROBE_INTERVAL_MS = 2500;
const PROBE_TIMEOUT_MS = 6500;
const MAX_STALE_WAKE_MS = 30 * 60 * 1000;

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
  latencyMs: null,
  checkedAt: null,
  probeCount: 0,
  wakeStartedAt: null,
  nextRetryAt: null,
  consecutiveFailures: 0,
};

let currentSnapshot: EngineHealthSnapshot = { ...SERVER_SNAPSHOT };
const listeners = new Set<() => void>();

let started = false;
let inFlightPromise: Promise<EngineHealthSnapshot> | null = null;
let inFlightAbort: AbortController | null = null;
let scheduledTimer: number | null = null;
const awakeCallbacks = new Set<() => void>();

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
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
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
  if (scheduledTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(scheduledTimer);
    scheduledTimer = null;
  }
}

function scheduleNextProbe(delayMs = PROBE_INTERVAL_MS) {
  if (typeof window === "undefined") return;
  clearScheduledRetry();
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setSnapshot({ nextRetryAt: null });
    return;
  }
  const targetAt = Date.now() + delayMs;
  setSnapshot({ nextRetryAt: targetAt });
  scheduledTimer = window.setTimeout(() => {
    scheduledTimer = null;
    void probeEngineHealth();
  }, delayMs);
}

function notifyAwakeSubscribers() {
  for (const cb of awakeCallbacks) {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  }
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
      nextRetryAt: null,
      checkedAt: new Date().toISOString(),
    });
    return currentSnapshot;
  }

  const controller = new AbortController();
  inFlightAbort = controller;
  const timeoutId =
    typeof window !== "undefined"
      ? window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
      : null;

  const attemptNum = currentSnapshot.probeCount + 1;
  const startedAt = Date.now();

  setSnapshot({
    probing: true,
    probeCount: attemptNum,
    nextRetryAt: null,
  });

  const runProbe = async (): Promise<EngineHealthSnapshot> => {
    try {
      const res = await fetch("/api/health", {
        cache: "no-store",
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

      // Case 1: HTML error page or invalid/gateway error payload
      const parsedReachable =
        parsed && typeof parsed.reachable === "boolean"
          ? parsed.reachable
          : null;

      if (
        !parsed ||
        parsedReachable === false ||
        res.status >= 500 ||
        [502, 503, 504].includes(res.status)
      ) {
        const reasonRaw = parsed?.reason;
        const reason: WakeReason =
          reasonRaw === "render_wake_page" ||
          reasonRaw === "timeout" ||
          reasonRaw === "bad_gateway" ||
          reasonRaw === "network_error"
            ? reasonRaw
            : isHtmlLike(contentType, rawText)
              ? "render_wake_page"
              : "bad_gateway";
        const httpStatus =
          parsed && typeof parsed.httpStatus === "number"
            ? parsed.httpStatus
            : res.status || 502;
        const latencyMs =
          parsed && typeof parsed.latencyMs === "number"
            ? parsed.latencyMs
            : measuredLatencyMs;
        const wakeStartedAt = ensureWakeStarted();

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
          latencyMs,
          checkedAt:
            parsed && typeof parsed.checkedAt === "string"
              ? parsed.checkedAt
              : nowIso,
          wakeStartedAt,
          consecutiveFailures: currentSnapshot.consecutiveFailures + 1,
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
        typeof parsed.storage === "string" ? parsed.storage : currentSnapshot.storage;

      // Once reachable && dbReady, backend can accept uploads cleanly -> clear wake clock.
      const wakeStartedAt =
        dbReady ? null : ensureWakeStarted();
      if (dbReady) {
        persistWakeStart(null);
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
        latencyMs,
        checkedAt:
          typeof parsed.checkedAt === "string" ? parsed.checkedAt : nowIso,
        wakeStartedAt,
        nextRetryAt: null,
        consecutiveFailures: 0,
      });

      if (dbReady) {
        notifyAwakeSubscribers();
      }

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
          nextRetryAt: null,
        });
        return currentSnapshot;
      }

      const wakeStartedAt = ensureWakeStarted();
      setSnapshot({
        state: "container_waking",
        probing: false,
        reachable: false,
        phase: null,
        dbReady: false,
        dbError: null,
        modelsReady: false,
        uptimeMs: null,
        httpStatus: timedOut ? 504 : 502,
        reason: timedOut ? "timeout" : "network_error",
        latencyMs: measuredLatencyMs,
        checkedAt: new Date().toISOString(),
        wakeStartedAt,
        consecutiveFailures: currentSnapshot.consecutiveFailures + 1,
      });
      scheduleNextProbe(PROBE_INTERVAL_MS);
      return currentSnapshot;
    } finally {
      if (timeoutId !== null && typeof window !== "undefined") {
        window.clearTimeout(timeoutId);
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
  if (
    opts?.httpStatus !== undefined ||
    !currentSnapshot.dbReady
  ) {
    setSnapshot({
      state: "container_waking",
      reachable: false,
      dbReady: false,
      modelsReady: false,
      wakeStartedAt,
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
    wakeStartedAt: null,
    nextRetryAt: null,
    consecutiveFailures: 0,
  });
  notifyAwakeSubscribers();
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
        nextRetryAt: null,
        checkedAt: new Date().toISOString(),
      });
    });
  }

  if (
    currentSnapshot.state !== "ready" &&
    !inFlightPromise &&
    scheduledTimer === null
  ) {
    void probeEngineHealth();
  }
}

export function subscribeEngineAwake(cb: () => void): () => void {
  awakeCallbacks.add(cb);
  return () => {
    awakeCallbacks.delete(cb);
  };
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

export function formatUptimeCompact(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "--";
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}
