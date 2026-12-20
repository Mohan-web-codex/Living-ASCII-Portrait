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
import {
  BackendWakeModal,
  readColdStartEstimateMs,
  recordColdStartDurationMs,
} from "@/components/BackendWakeModal";
import { FeedbackProvider, useFeedback } from "@/components/FeedbackToast";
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
}

interface WakeModalState {
  open: boolean;
  mode: "upload" | "health";
  startedAtMs: number;
  estimatedTotalMs: number;
  autoRetryEnabled: boolean;
  retryingNow: boolean;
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
  subscribeEngineAwake: (cb: () => void) => () => void;
  openWakeModal: () => void;
  isBusy: boolean;
}

const PortraitTransitionContext =
  createContext<PortraitTransitionContextValue | null>(null);

const CACHE_KEY_PREFIX = "living_ascii_portrait:";
const COLD_START_THRESHOLD_MS = 5000;
const WAKE_POLL_INTERVAL_MS = 4000;

function easeInOutQuad(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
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
  });

  const [wakeState, setWakeState] = useState<WakeModalState>({
    open: false,
    mode: "health",
    startedAtMs: 0,
    estimatedTotalMs: 45_000,
    autoRetryEnabled: true,
    retryingNow: false,
  });

  const memoryCacheRef = useRef<Map<string, PortraitRecord>>(new Map());
  const loaderPreviewUrlRef = useRef<string | null>(null);
  const progressRafRef = useRef<number>(0);
  const targetSlugRef = useRef<string | null>(null);
  const readySignaledRef = useRef<boolean>(false);
  const entranceReleasedRef = useRef<boolean>(false);
  const entranceListenersRef = useRef<Set<() => void>>(new Set());
  const engineAwakeListenersRef = useRef<Set<() => void>>(new Set());
  const waitingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakePendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stageRef = useRef<TransitionStage>("idle");
  const wakeStateRef = useRef<WakeModalState>(wakeState);
  const pendingSubmissionRef = useRef<{
    payload: PortraitUploadPayload;
    previewUrl: string | null;
    onError: (message: string) => void;
  } | null>(null);

  useEffect(() => {
    stageRef.current = state.stage;
  }, [state.stage]);

  useEffect(() => {
    wakeStateRef.current = wakeState;
  }, [wakeState]);

  const notifyEngineAwake = useCallback(() => {
    for (const cb of engineAwakeListenersRef.current) {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    }
  }, []);

  const subscribeEngineAwake = useCallback((cb: () => void) => {
    engineAwakeListenersRef.current.add(cb);
    return () => {
      engineAwakeListenersRef.current.delete(cb);
    };
  }, []);

  const maybeNotifyDesktop = useCallback((title: string, body: string) => {
    if (
      typeof document !== "undefined" &&
      document.hidden &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(title, { body });
      } catch {
        // ignore browser notification restriction
      }
    }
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
    if (wakePendingTimerRef.current) {
      clearTimeout(wakePendingTimerRef.current);
      wakePendingTimerRef.current = null;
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
    setState((prev) =>
      prev.stage !== "idle" && prev.stage !== "revealing"
        ? { ...prev, stage: "revealing", progress: 100 }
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
        // Canvas already painted 2 rAF frames + fonts ready -> dissolve immediately
        beginReveal();
      } else {
        setState((prev) =>
          prev.stage === "navigating"
            ? { ...prev, stage: "waitingForCanvas", progress: 100 }
            : prev,
        );
        // 3s safety fallback strictly inside waitingForCanvas after route has already switched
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
      pendingSubmissionRef.current = {
        payload,
        previewUrl: _previewUrl,
        onError,
      };
      setWakeState((prev) =>
        prev.open ? { ...prev, open: false, retryingNow: false } : prev
      );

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
      const startedAt = performance.now();
      let lastNow = startedAt;

      let displayPct = 0;
      let apiDone = false;
      let apiResult: PortraitRecord | null = null;
      let apiFailed = false;
      let finishStartedAt = 0;
      let finishStartProgress = 0;
      let completingDispatched = false;

      wakePendingTimerRef.current = setTimeout(() => {
        if (apiDone || apiFailed || controller.signal.aborted) return;
        setWakeState((prev) => ({
          open: true,
          mode: "upload",
          startedAtMs:
            prev.open && prev.startedAtMs
              ? prev.startedAtMs
              : requestStartedWallMs,
          estimatedTotalMs: readColdStartEstimateMs(),
          autoRetryEnabled: prev.autoRetryEnabled,
          retryingNow: false,
        }));
      }, COLD_START_THRESHOLD_MS);

      setState({
        stage: "uploading",
        progress: 0,
        elapsedMs: 0,
        previewUrl: ownedPreviewUrl,
        fileName: payload.file.name,
        recipientName: payload.recipientName,
      });

      const tick = (now: number) => {
        if (apiFailed || controller.signal.aborted) return;

        const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
        lastNow = Math.max(lastNow, now);
        const elapsedMs = Math.max(0, now - startedAt);
        const elapsedSec = elapsedMs * 0.001;

        if (!apiDone || elapsedMs < minShowcaseMs) {
          // Balanced slow-to-fast progressive curve:
          // 0.0s - 0.9s: smooth calm start (0% -> ~38%)
          // 0.9s - 2.2s: accelerating glide (~38% -> ~72%)
          // > 2.2s: continuous smooth momentum creep toward 97% (never freezes on cold starts)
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

        // Smooth easeInOutQuad acceleration from currentPct -> 100% over ~360ms
        const rampDur = reducedMotion ? 110 : 360;
        const rampP = Math.min(1, (now - finishStartedAt) / rampDur);
        const eased = easeInOutQuad(rampP);
        const pct = finishStartProgress + (100 - finishStartProgress) * eased;

        setState((prev) => ({
          ...prev,
          stage: "completing",
          progress: pct,
          elapsedMs,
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
            }));
            router.push(`/${slug}`);
            // Last-resort safety if client navigation took > 4.5s without pathname updating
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
        try {
          const uploadFile = await optimizeImageForUpload(payload.file);
          if (controller.signal.aborted) return;

          const formData = new FormData();
          formData.append("file", uploadFile);
          formData.append("recipientName", payload.recipientName);
          formData.append("occasion", payload.occasion);
          if (payload.customReason) {
            formData.append("customReason", payload.customReason);
          }

          const res = await fetch("/api/portraits", {
            method: "POST",
            body: formData,
            cache: "no-store",
            signal: controller.signal,
          });
          const data = await res.json().catch(() => null);
          const coldHeader = res.headers.get("X-Cold-Start") === "1";
          const codeStr =
            data && typeof data.code === "string" ? data.code : "";
          const isWakingStatus =
            [502, 503, 504].includes(res.status) ||
            coldHeader ||
            codeStr === "BACKEND_WAKING";

          if (!res.ok || !data || !data.slug) {
            if (isWakingStatus && !controller.signal.aborted) {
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
              });
              setWakeState((prev) => ({
                open: true,
                mode: "upload",
                startedAtMs:
                  prev.open && prev.startedAtMs
                    ? prev.startedAtMs
                    : requestStartedWallMs,
                estimatedTotalMs: readColdStartEstimateMs(),
                autoRetryEnabled: prev.autoRetryEnabled,
                retryingNow: false,
              }));
              return;
            }

            const detail =
              data && typeof data.detail === "string"
                ? data.detail
                : `Conversion failed (HTTP ${res.status}).`;
            const err = new Error(detail) as Error & { status?: number };
            err.status = res.status;
            throw err;
          }

          if (wakePendingTimerRef.current) {
            clearTimeout(wakePendingTimerRef.current);
            wakePendingTimerRef.current = null;
          }
          if (wakeStateRef.current.open) {
            const totalElapsed =
              Date.now() -
              (wakeStateRef.current.startedAtMs || requestStartedWallMs);
            recordColdStartDurationMs(totalElapsed);
            setWakeState((prev) => ({
              ...prev,
              open: false,
              retryingNow: false,
            }));
            maybeNotifyDesktop(
              "Living ASCII Portrait Ready",
              `Portrait for ${payload.recipientName} is ready to view.`
            );
            pushToast({
              id: "wake-upload-success",
              variant: "success",
              title: "ASCII Engine Ready",
              description: "Your portrait finished converting.",
            });
          }
          notifyEngineAwake();
          pendingSubmissionRef.current = null;

          const record = data as PortraitRecord;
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
          });

          const online =
            typeof navigator === "undefined" ? true : navigator.onLine;
          const isNetworkError =
            err instanceof TypeError ||
            (err instanceof Error &&
              /failed to fetch|network/i.test(err.message));

          if (isNetworkError && online) {
            setWakeState((prev) => ({
              open: true,
              mode: "upload",
              startedAtMs:
                prev.open && prev.startedAtMs
                  ? prev.startedAtMs
                  : requestStartedWallMs,
              estimatedTotalMs: readColdStartEstimateMs(),
              autoRetryEnabled: prev.autoRetryEnabled,
              retryingNow: false,
            }));
            return;
          }

          const message =
            err instanceof Error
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
    [
      beginReveal,
      cleanupTimers,
      maybeNotifyDesktop,
      notifyEngineAwake,
      pushToast,
      revokeLoaderPreview,
      router,
    ],
  );

  const probeHealthOnce = useCallback(
    async (manual: boolean) => {
      if (wakeStateRef.current.retryingNow && manual) return;
      if (manual) {
        setWakeState((prev) => ({ ...prev, retryingNow: true }));
      }
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as {
          status?: string;
        } | null;

        if (res.ok && body?.status === "ok") {
          const startedAt = wakeStateRef.current.startedAtMs;
          if (startedAt > 0) {
            recordColdStartDurationMs(Date.now() - startedAt);
          }
          notifyEngineAwake();
          const saved = pendingSubmissionRef.current;
          const mode = wakeStateRef.current.mode;
          setWakeState((prev) => ({
            ...prev,
            open: false,
            retryingNow: false,
          }));
          maybeNotifyDesktop(
            "Living ASCII Engine Ready",
            "The vision server is awake and ready."
          );
          if (mode === "upload" && saved) {
            pushToast({
              id: "wake-auto-resume",
              variant: "success",
              title: "ASCII Engine Ready",
              description: "Resuming portrait conversion now…",
            });
            startConversion(saved.payload, saved.previewUrl, saved.onError);
          } else {
            pushToast({
              id: "wake-ready-toast",
              variant: "success",
              title: "ASCII Engine Ready",
              description: "Conversion requests will now run immediately.",
            });
          }
          return;
        }

        if (manual) {
          pushToast({
            id: "wake-still-booting",
            variant: "info",
            title: "Still waking up",
            description:
              "Cloud server is still booting — auto-retry checks every 4s.",
          });
        }
      } catch {
        if (manual) {
          pushToast({
            id: "wake-retry-network",
            variant: "warning",
            title: "Connection check timed out",
            description: "We will keep checking every 4 seconds automatically.",
          });
        }
      } finally {
        setWakeState((prev) =>
          prev.retryingNow ? { ...prev, retryingNow: false } : prev
        );
      }
    },
    [maybeNotifyDesktop, notifyEngineAwake, pushToast, startConversion]
  );

  // 4-second Auto-Retry health polling while BackendWakeModal is open
  useEffect(() => {
    if (!wakeState.open || !wakeState.autoRetryEnabled) return;
    const id = window.setInterval(() => {
      void probeHealthOnce(false);
    }, WAKE_POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [wakeState.open, wakeState.autoRetryEnabled, probeHealthOnce]);

  const openWakeModal = useCallback(() => {
    setWakeState((prev) => ({
      open: true,
      mode: pendingSubmissionRef.current ? "upload" : "health",
      startedAtMs: prev.open && prev.startedAtMs ? prev.startedAtMs : Date.now(),
      estimatedTotalMs: readColdStartEstimateMs(),
      autoRetryEnabled: prev.autoRetryEnabled,
      retryingNow: false,
    }));
  }, []);

  const dismissWakeModal = useCallback(() => {
    const wasUpload = wakeStateRef.current.mode === "upload";
    if (wasUpload && abortRef.current && stageRef.current === "uploading") {
      abortRef.current.abort();
      cleanupTimers();
      revokeLoaderPreview();
      setState({
        stage: "idle",
        progress: 0,
        elapsedMs: 0,
        previewUrl: null,
        fileName: "",
        recipientName: "",
      });
      pushToast({
        id: "wake-dismiss-toast",
        variant: "info",
        title: "Conversion paused",
        description:
          "Your photo and message remain saved — click Convert anytime.",
      });
    }
    setWakeState((prev) => ({ ...prev, open: false, retryingNow: false }));
  }, [cleanupTimers, pushToast, revokeLoaderPreview]);

  return (
    <PortraitTransitionContext.Provider
      value={{
        startConversion,
        consumeCachedPortrait,
        notifyPortraitMounted,
        isWaitingForEntrance,
        subscribeEntranceStart,
        subscribeEngineAwake,
        openWakeModal,
        isBusy: state.stage !== "idle" || wakeState.open,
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
          onWipeQuarterReach={releaseEntrance}
          onWipeComplete={handleWipeComplete}
        />
      )}
      <BackendWakeModal
        open={wakeState.open}
        mode={wakeState.mode}
        startedAtMs={wakeState.startedAtMs}
        estimatedTotalMs={wakeState.estimatedTotalMs}
        autoRetryEnabled={wakeState.autoRetryEnabled}
        retryingNow={wakeState.retryingNow}
        onToggleAutoRetry={(next) =>
          setWakeState((prev) => ({ ...prev, autoRetryEnabled: next }))
        }
        onRetryNow={() => void probeHealthOnce(true)}
        onDismiss={dismissWakeModal}
      />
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
