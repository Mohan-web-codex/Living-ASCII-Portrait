"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  AsciiConversionLoader,
  type LoaderPhase,
} from "@/components/AsciiConversionLoader";
import { FeedbackProvider, useFeedback } from "@/components/FeedbackToast";
import {
  initEngineHealthMonitor,
  markEngineConversionSucceeded,
  notifyColdStartEncountered,
  probeEngineHealth,
} from "@/lib/engine-health";
import { optimizeImageForUpload } from "@/lib/image-optimize";
import type { PortraitRecord, PortraitUploadPayload } from "@/types/portrait";

type TransitionStage = "idle" | LoaderPhase;

interface TransitionState {
  stage: TransitionStage;
  progress: number;
  elapsedMs: number;
  previewUrl: string | null;
  fileName: string;
  recipientName: string;
  wakingServer: boolean;
}

interface PortraitTransitionContextValue {
  startConversion: (
    payload: PortraitUploadPayload,
    previewUrl: string | null,
    onError: (message: string) => void,
  ) => void;
  consumeCachedPortrait: (
    slug: string,
    includeSessionStorage?: boolean,
  ) => PortraitRecord | null;
  notifyPortraitMounted: (slug: string) => void;
  isWaitingForEntrance: (slug: string) => boolean;
  subscribeEntranceStart: (cb: () => void) => () => void;
  isBusy: boolean;
}

const PortraitTransitionContext =
  createContext<PortraitTransitionContextValue | null>(null);

const CACHE_KEY_PREFIX = "living_ascii_portrait:";
const WAKE_RETRY_WINDOW_MS = 75_000;
const HEALTH_POLL_INTERVAL_MS = 3_000;

function easeInOutQuad(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function PortraitTransitionInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { pushToast } = useFeedback();

  const [state, setState] = useState<TransitionState>({
    stage: "idle",
    progress: 0,
    elapsedMs: 0,
    previewUrl: null,
    fileName: "",
    recipientName: "",
    wakingServer: false,
  });

  const memoryCacheRef = useRef<Map<string, PortraitRecord>>(new Map());
  const loaderPreviewUrlRef = useRef<string | null>(null);
  const progressRafRef = useRef<number>(0);
  const targetSlugRef = useRef<string | null>(null);
  const readySignaledRef = useRef<boolean>(false);
  const entranceReleasedRef = useRef<boolean>(false);
  const entranceListenersRef = useRef<Set<() => void>>(new Set());
  const waitingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stageRef = useRef<TransitionStage>("idle");

  useEffect(() => {
    stageRef.current = state.stage;
  }, [state.stage]);

  useEffect(() => {
    initEngineHealthMonitor();
  }, []);

  const revokeLoaderPreview = useCallback(() => {
    if (loaderPreviewUrlRef.current) {
      URL.revokeObjectURL(loaderPreviewUrlRef.current);
      loaderPreviewUrlRef.current = null;
    }
  }, []);

  const cleanupTimers = useCallback(() => {
    if (progressRafRef.current) {
      cancelAnimationFrame(progressRafRef.current);
      progressRafRef.current = 0;
    }
    if (waitingTimeoutRef.current) {
      clearTimeout(waitingTimeoutRef.current);
      waitingTimeoutRef.current = null;
    }
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (navSafetyTimerRef.current) {
      clearTimeout(navSafetyTimerRef.current);
      navSafetyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupTimers();
      revokeLoaderPreview();
      abortRef.current?.abort();
    };
  }, [cleanupTimers, revokeLoaderPreview]);

  const releaseEntrance = useCallback(() => {
    if (entranceReleasedRef.current) return;
    entranceReleasedRef.current = true;
    for (const cb of entranceListenersRef.current) {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    }
  }, []);

  const beginReveal = useCallback(() => {
    if (waitingTimeoutRef.current) {
      clearTimeout(waitingTimeoutRef.current);
      waitingTimeoutRef.current = null;
    }
    if (navSafetyTimerRef.current) {
      clearTimeout(navSafetyTimerRef.current);
      navSafetyTimerRef.current = null;
    }
    setState((prev) =>
      prev.stage !== "idle" && prev.stage !== "revealing"
        ? { ...prev, stage: "revealing", progress: 100, wakingServer: false }
        : prev,
    );
  }, []);

  // Zero-flash guard: never advance from navigating -> waitingForCanvas until pathname matches /{slug}
  useEffect(() => {
    const target = targetSlugRef.current;
    if (!target) return;
    const expectedPath = `/${target}`;
    if (pathname !== expectedPath) return;

    if (navSafetyTimerRef.current) {
      clearTimeout(navSafetyTimerRef.current);
      navSafetyTimerRef.current = null;
    }

    if (stageRef.current === "navigating") {
      if (readySignaledRef.current) {
        beginReveal();
      } else {
        setState((prev) =>
          prev.stage === "navigating"
            ? {
                ...prev,
                stage: "waitingForCanvas",
                progress: 100,
                wakingServer: false,
              }
            : prev,
        );
        waitingTimeoutRef.current = setTimeout(() => {
          beginReveal();
        }, 3000);
      }
    }
  }, [beginReveal, pathname]);

  const notifyPortraitMounted = useCallback(
    (slug: string) => {
      if (targetSlugRef.current && targetSlugRef.current === slug) {
        readySignaledRef.current = true;
        if (
          stageRef.current === "waitingForCanvas" ||
          (typeof window !== "undefined" &&
            window.location.pathname === `/${slug}`)
        ) {
          beginReveal();
        }
      }
    },
    [beginReveal],
  );

  const isWaitingForEntrance = useCallback((slug: string) => {
    return (
      Boolean(targetSlugRef.current) &&
      targetSlugRef.current === slug &&
      !entranceReleasedRef.current
    );
  }, []);

  const subscribeEntranceStart = useCallback((cb: () => void) => {
    entranceListenersRef.current.add(cb);
    return () => {
      entranceListenersRef.current.delete(cb);
    };
  }, []);

  const consumeCachedPortrait = useCallback(
    (slug: string, includeSessionStorage = false): PortraitRecord | null => {
      const mem = memoryCacheRef.current.get(slug);
      if (mem) return mem;
      if (includeSessionStorage && typeof window !== "undefined") {
        try {
          const raw = window.sessionStorage.getItem(`${CACHE_KEY_PREFIX}${slug}`);
          if (raw) {
            const parsed = JSON.parse(raw) as PortraitRecord;
            memoryCacheRef.current.set(slug, parsed);
            return parsed;
          }
        } catch {
          // ignore storage errors
        }
      }
      return null;
    },
    [],
  );

  const handleWipeComplete = useCallback(() => {
    if (waitingTimeoutRef.current) {
      clearTimeout(waitingTimeoutRef.current);
      waitingTimeoutRef.current = null;
    }
    if (navSafetyTimerRef.current) {
      clearTimeout(navSafetyTimerRef.current);
      navSafetyTimerRef.current = null;
    }
    releaseEntrance();
    targetSlugRef.current = null;
    readySignaledRef.current = false;
    revokeLoaderPreview();
    setState({
      stage: "idle",
      progress: 0,
      elapsedMs: 0,
      previewUrl: null,
      fileName: "",
      recipientName: "",
      wakingServer: false,
    });
  }, [releaseEntrance, revokeLoaderPreview]);

  const startConversion = useCallback(
    (
      payload: PortraitUploadPayload,
      _previewUrl: string | null,
      onError: (message: string) => void,
    ) => {
      cleanupTimers();
      revokeLoaderPreview();
      abortRef.current?.abort();

      const ownedPreviewUrl = URL.createObjectURL(payload.file);
      loaderPreviewUrlRef.current = ownedPreviewUrl;

      const controller = new AbortController();
      abortRef.current = controller;
      targetSlugRef.current = null;
      readySignaledRef.current = false;
      entranceReleasedRef.current = false;

      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const minShowcaseMs = reducedMotion ? 220 : 900;
      const requestStartedWallMs = Date.now();
      const wakeDeadlineMs = requestStartedWallMs + WAKE_RETRY_WINDOW_MS;
      const startedAt = performance.now();
      let lastNow = startedAt;

      let displayPct = 0;
      let apiDone = false;
      let apiResult: PortraitRecord | null = null;
      let apiFailed = false;
      let finishStartedAt = 0;
      let finishStartProgress = 0;
      let completingDispatched = false;

      setState({
        stage: "uploading",
        progress: 0,
        elapsedMs: 0,
        previewUrl: ownedPreviewUrl,
        fileName: payload.file.name,
        recipientName: payload.recipientName,
        wakingServer: false,
      });

      const tick = (now: number) => {
        if (apiFailed || controller.signal.aborted) return;

        const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
        lastNow = Math.max(lastNow, now);
        const elapsedMs = Math.max(0, now - startedAt);
        const elapsedSec = elapsedMs * 0.001;

        if (!apiDone || elapsedMs < minShowcaseMs) {
          let targetPct: number;
          if (elapsedSec <= 0.9) {
            const t1 = Math.max(0, Math.min(1, elapsedSec / 0.9));
            targetPct = 38 * Math.pow(t1, 1.28);
            if (Number.isFinite(targetPct)) {
              displayPct = Math.max(displayPct, targetPct);
            }
          } else if (elapsedSec <= 2.2) {
            const t2 = Math.max(0, Math.min(1, (elapsedSec - 0.9) / 1.3));
            targetPct = 38 + 34 * Math.pow(t2, 1.08);
            if (Number.isFinite(targetPct)) {
              displayPct = Math.max(displayPct, targetPct);
            }
          } else {
            displayPct = Math.max(displayPct, 72);
            displayPct += (97.0 - displayPct) * (1 - Math.exp(-dt * 0.65));
          }

          setState((prev) => ({
            ...prev,
            stage: "uploading",
            progress: Math.min(97.0, displayPct),
            elapsedMs,
          }));
          progressRafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (finishStartedAt === 0 && apiResult) {
          finishStartedAt = now;
          finishStartProgress = Math.min(97.0, displayPct);
          router.prefetch(`/${apiResult.slug}`);
        }

        const rampDur = reducedMotion ? 110 : 360;
        const rampP = Math.min(1, (now - finishStartedAt) / rampDur);
        const eased = easeInOutQuad(rampP);
        const pct = finishStartProgress + (100 - finishStartProgress) * eased;

        setState((prev) => ({
          ...prev,
          stage: "completing",
          progress: pct,
          elapsedMs,
          wakingServer: false,
        }));

        if (rampP < 1) {
          progressRafRef.current = requestAnimationFrame(tick);
        } else if (apiResult && !completingDispatched) {
          completingDispatched = true;
          const slug = apiResult.slug;
          const holdMs = reducedMotion ? 40 : 120;
          holdTimerRef.current = setTimeout(() => {
            targetSlugRef.current = slug;
            setState((prev) => ({
              ...prev,
              stage: "navigating",
              progress: 100,
              wakingServer: false,
            }));
            router.push(`/${slug}`);
            navSafetyTimerRef.current = setTimeout(() => {
              if (
                stageRef.current === "navigating" &&
                typeof window !== "undefined" &&
                window.location.pathname === `/${slug}`
              ) {
                beginReveal();
              }
            }, 4500);
          }, holdMs);
        }
      };

      progressRafRef.current = requestAnimationFrame(tick);

      void (async () => {
        const waitUntilBackendReady = async (httpStatus?: number): Promise<boolean> => {
          setState((prev) =>
            prev.stage === "uploading" ? { ...prev, wakingServer: true } : prev,
          );
          notifyColdStartEncountered({
            requestStartedAtMs: requestStartedWallMs,
            httpStatus: httpStatus || 503,
            reason: httpStatus === 504 ? "timeout" : "bad_gateway",
          });

          while (Date.now() < wakeDeadlineMs && !controller.signal.aborted) {
            if (typeof navigator !== "undefined" && !navigator.onLine) {
              return false;
            }
            const health = await probeEngineHealth();
            if (health.reachable && health.dbReady) {
              return true;
            }
            const slept = await abortableSleep(
              HEALTH_POLL_INTERVAL_MS,
              controller.signal,
            );
            if (!slept || controller.signal.aborted) return false;
          }
          return false;
        };

        try {
          const uploadFile = await optimizeImageForUpload(payload.file);
          if (controller.signal.aborted) return;

          const buildFormData = () => {
            const fd = new FormData();
            fd.append("file", uploadFile);
            fd.append("recipientName", payload.recipientName);
            fd.append("occasion", payload.occasion);
            if (payload.customReason) {
              fd.append("customReason", payload.customReason);
            }
            return fd;
          };

          let record: PortraitRecord | null = null;

          while (!record && !controller.signal.aborted) {
            let res: Response;
            try {
              res = await fetch("/api/portraits", {
                method: "POST",
                body: buildFormData(),
                cache: "no-store",
                signal: controller.signal,
              });
            } catch (fetchErr: unknown) {
              if (controller.signal.aborted) return;
              const online =
                typeof navigator === "undefined" ? true : navigator.onLine;
              if (!online) throw fetchErr;
              const ready = await waitUntilBackendReady(502);
              if (!ready) {
                throw new Error(
                  "The ASCII server took too long to wake up. Please try again.",
                );
              }
              continue;
            }

            const data = await res.json().catch(() => null);
            const coldHeader = res.headers.get("X-Cold-Start") === "1";
            const codeStr =
              data && typeof data.code === "string" ? data.code : "";
            const isWakingStatus =
              [502, 503, 504].includes(res.status) ||
              coldHeader ||
              codeStr === "BACKEND_WAKING";

            if (res.ok && data && data.slug) {
              record = data as PortraitRecord;
              break;
            }

            if (isWakingStatus && Date.now() < wakeDeadlineMs) {
              const ready = await waitUntilBackendReady(res.status);
              if (controller.signal.aborted) return;
              if (!ready) {
                const detail =
                  data && typeof data.detail === "string"
                    ? data.detail
                    : "The ASCII server took too long to wake up. Please try again.";
                const err = new Error(detail) as Error & { status?: number };
                err.status = res.status;
                throw err;
              }
              continue;
            }

            const detail =
              data && typeof data.detail === "string"
                ? data.detail
                : `Conversion failed (HTTP ${res.status}).`;
            const err = new Error(detail) as Error & { status?: number };
            err.status = res.status;
            throw err;
          }

          if (!record || controller.signal.aborted) return;

          markEngineConversionSucceeded();
          memoryCacheRef.current.set(record.slug, record);
          try {
            window.sessionStorage.setItem(
              `${CACHE_KEY_PREFIX}${record.slug}`,
              JSON.stringify(record),
            );
          } catch {
            // ignore quota errors
          }
          apiResult = record;
          apiDone = true;
          router.prefetch(`/${record.slug}`);
        } catch (err: unknown) {
          if (controller.signal.aborted) return;
          apiFailed = true;
          cleanupTimers();
          revokeLoaderPreview();
          setState({
            stage: "idle",
            progress: 0,
            elapsedMs: 0,
            previewUrl: null,
            fileName: "",
            recipientName: "",
            wakingServer: false,
          });

          const online =
            typeof navigator === "undefined" ? true : navigator.onLine;
          const message = !online
            ? "You appear to be offline — reconnect and try again."
            : err instanceof Error
              ? err.message
              : "Something went wrong converting your portrait. Please try again.";
          const status =
            err && typeof (err as { status?: unknown }).status === "number"
              ? (err as { status: number }).status
              : 0;

          pushToast({
            id: "conversion-error-toast",
            variant: status === 429 ? "warning" : "error",
            title:
              status === 429
                ? "Too many requests"
                : !online
                  ? "No internet connection"
                  : "Conversion failed",
            description: message,
          });
          onError(message);
        }
      })();
    },
    [beginReveal, cleanupTimers, pushToast, revokeLoaderPreview, router],
  );

  return (
    <PortraitTransitionContext.Provider
      value={{
        startConversion,
        consumeCachedPortrait,
        notifyPortraitMounted,
        isWaitingForEntrance,
        subscribeEntranceStart,
        isBusy: state.stage !== "idle",
      }}
    >
      {children}
      {state.stage !== "idle" && (
        <AsciiConversionLoader
          previewUrl={state.previewUrl}
          fileName={state.fileName}
          recipientName={state.recipientName}
          progress={state.progress}
          elapsedMs={state.elapsedMs}
          phase={state.stage}
          wakingServer={state.wakingServer}
          onWipeQuarterReach={releaseEntrance}
          onWipeComplete={handleWipeComplete}
        />
      )}
    </PortraitTransitionContext.Provider>
  );
}

export function PortraitTransitionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <FeedbackProvider>
      <PortraitTransitionInner>{children}</PortraitTransitionInner>
    </FeedbackProvider>
  );
}

export function usePortraitTransition() {
  const ctx = useContext(PortraitTransitionContext);
  if (!ctx) {
    throw new Error(
      "usePortraitTransition must be used within PortraitTransitionProvider.",
    );
  }
  return ctx;
}
