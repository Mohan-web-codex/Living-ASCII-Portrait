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

interface PortraitTransitionContextValue {
  startConversion: (
    payload: PortraitUploadPayload,
    previewUrl: string | null,
    onError: (message: string) => void,
  ) => void;
  consumeCachedPortrait: (slug: string) => PortraitRecord | null;
  notifyPortraitMounted: (slug: string) => void;
  isWaitingForEntrance: (slug: string) => boolean;
  subscribeEntranceStart: (cb: () => void) => () => void;
}

const PortraitTransitionContext =
  createContext<PortraitTransitionContextValue | null>(null);

const CACHE_KEY_PREFIX = "living_ascii_portrait:";

function easeInOutQuad(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

export function PortraitTransitionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<TransitionState>({
    stage: "idle",
    progress: 0,
    elapsedMs: 0,
    previewUrl: null,
    fileName: "",
    recipientName: "",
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
    (slug: string): PortraitRecord | null => {
      const mem = memoryCacheRef.current.get(slug);
      if (mem) return mem;
      if (typeof window !== "undefined") {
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
      const minShowcaseMs = reducedMotion ? 320 : 1850;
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
      });

      const tick = (now: number) => {
        if (apiFailed || controller.signal.aborted) return;

        const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
        lastNow = Math.max(lastNow, now);
        const elapsedMs = Math.max(0, now - startedAt);
        const elapsedSec = elapsedMs * 0.001;

        if (!apiDone || elapsedMs < minShowcaseMs) {
          // Slow-to-fast progressive momentum curve:
          // 0.0s - 1.8s: calm deliberate ramp (0% -> ~14%)
          // 1.8s - 3.8s: picking up pace (~14% -> ~36%)
          // 3.8s - 6.2s: noticeably faster glide (~36% -> ~66%)
          // > 6.2s: continuous smooth momentum creep up toward 96.5%
          let targetPct: number;
          if (elapsedSec <= 1.8) {
            const t1 = Math.max(0, Math.min(1, elapsedSec / 1.8));
            targetPct = 14 * Math.pow(t1, 1.45);
            if (Number.isFinite(targetPct)) {
              displayPct = Math.max(displayPct, targetPct);
            }
          } else if (elapsedSec <= 3.8) {
            const t2 = Math.max(0, Math.min(1, (elapsedSec - 1.8) / 2.0));
            targetPct = 14 + 22 * Math.pow(t2, 1.18);
            if (Number.isFinite(targetPct)) {
              displayPct = Math.max(displayPct, targetPct);
            }
          } else if (elapsedSec <= 6.2) {
            const t3 = Math.max(0, Math.min(1, (elapsedSec - 3.8) / 2.4));
            targetPct = 36 + 30 * Math.pow(t3, 1.05);
            if (Number.isFinite(targetPct)) {
              displayPct = Math.max(displayPct, targetPct);
            }
          } else {
            displayPct = Math.max(displayPct, 66);
            displayPct += (96.5 - displayPct) * (1 - Math.exp(-dt * 0.42));
          }

          setState((prev) => ({
            ...prev,
            stage: "uploading",
            progress: Math.min(96.5, displayPct),
            elapsedMs,
          }));
          progressRafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (finishStartedAt === 0 && apiResult) {
          finishStartedAt = now;
          finishStartProgress = Math.min(96.5, displayPct);
          router.prefetch(`/${apiResult.slug}`);
        }

        // Smooth easeInOutQuad acceleration from currentPct -> 100% over ~540ms
        const rampDur = reducedMotion ? 140 : 540;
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
          const holdMs = reducedMotion ? 60 : 180;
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
          if (!res.ok || !data || !data.slug) {
            const detail =
              data && typeof data.detail === "string"
                ? data.detail
                : `Conversion failed (HTTP ${res.status}).`;
            throw new Error(detail);
          }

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
          const message =
            err instanceof Error
              ? err.message
              : "Something went wrong converting your portrait. Please try again.";
          onError(message);
        }
      })();
    },
    [beginReveal, cleanupTimers, revokeLoaderPreview, router],
  );

  return (
    <PortraitTransitionContext.Provider
      value={{
        startConversion,
        consumeCachedPortrait,
        notifyPortraitMounted,
        isWaitingForEntrance,
        subscribeEntranceStart,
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
    </PortraitTransitionContext.Provider>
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
