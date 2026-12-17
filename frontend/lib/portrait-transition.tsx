"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  AsciiConversionLoader,
  type LoaderPhase,
} from "@/components/AsciiConversionLoader";
import type { PortraitRecord, PortraitUploadPayload } from "@/types/portrait";

interface TransitionState {
  active: boolean;
  phase: LoaderPhase;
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

function easeOutCubic(t: number): number {
  const inv = 1 - Math.max(0, Math.min(1, t));
  return 1 - inv * inv * inv;
}

export function PortraitTransitionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [state, setState] = useState<TransitionState>({
    active: false,
    phase: "loading",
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
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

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
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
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

  const beginWipe = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    setState((prev) =>
      prev.active && prev.phase !== "wiping"
        ? { ...prev, phase: "wiping", progress: 100 }
        : prev,
    );
  }, []);

  const notifyPortraitMounted = useCallback(
    (slug: string) => {
      if (targetSlugRef.current && targetSlugRef.current === slug) {
        readySignaledRef.current = true;
        beginWipe();
      }
    },
    [beginWipe],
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
      active: false,
      phase: "loading",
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
      const minShowcaseMs = reducedMotion ? 320 : 1650;
      const startedAt = performance.now();
      let lastNow = startedAt;

      let displayPct = 0;
      let apiDone = false;
      let apiResult: PortraitRecord | null = null;
      let apiFailed = false;
      let finishStartedAt = 0;
      let finishStartProgress = 0;
      let completingStarted = false;

      setState({
        active: true,
        phase: "loading",
        progress: 0,
        elapsedMs: 0,
        previewUrl: ownedPreviewUrl,
        fileName: payload.file.name,
        recipientName: payload.recipientName,
      });

      const tick = (now: number) => {
        if (apiFailed || controller.signal.aborted) return;

        const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
        lastNow = now;
        const elapsedMs = now - startedAt;
        const elapsedSec = elapsedMs * 0.001;

        if (!apiDone || elapsedMs < minShowcaseMs) {
          // Asymptotic easing curve:
          // 0 -> 72% over ~1.8s, 72 -> 90% over ~2.5s, 90 -> 98.4% continuous exponential creep
          let targetPct: number;
          if (elapsedSec <= 1.8) {
            const t1 = Math.min(1, elapsedSec / 1.8);
            targetPct = 72 * (1 - Math.pow(1 - t1, 2.2));
            displayPct = Math.max(displayPct, targetPct);
          } else if (elapsedSec <= 4.3) {
            const t2 = Math.min(1, (elapsedSec - 1.8) / 2.5);
            targetPct = 72 + 18 * (1 - Math.pow(1 - t2, 1.6));
            displayPct = Math.max(displayPct, targetPct);
          } else {
            displayPct = Math.max(displayPct, 90);
            displayPct += (98.4 - displayPct) * (1 - Math.exp(-dt * 0.34));
          }

          setState((prev) => ({
            ...prev,
            progress: Math.min(98.4, displayPct),
            elapsedMs,
          }));
          progressRafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (finishStartedAt === 0 && apiResult) {
          finishStartedAt = now;
          finishStartProgress = Math.min(98.4, displayPct);
          router.prefetch(`/${apiResult.slug}`);
        }

        // Smooth easeOutCubic completion from currentPct -> 100% over ~620ms
        const rampDur = reducedMotion ? 140 : 620;
        const rampP = Math.min(1, (now - finishStartedAt) / rampDur);
        const eased = easeOutCubic(rampP);
        const pct = finishStartProgress + (100 - finishStartProgress) * eased;

        setState((prev) => ({
          ...prev,
          phase: rampP >= 1 ? "completing" : "loading",
          progress: pct,
          elapsedMs,
        }));

        if (rampP < 1) {
          progressRafRef.current = requestAnimationFrame(tick);
        } else if (apiResult && !completingStarted) {
          completingStarted = true;
          const slug = apiResult.slug;
          const holdMs = reducedMotion ? 80 : 220;
          holdTimerRef.current = setTimeout(() => {
            targetSlugRef.current = slug;
            router.push(`/${slug}`);
            fallbackTimerRef.current = setTimeout(() => {
              beginWipe();
            }, 1200);
          }, holdMs);
        }
      };

      progressRafRef.current = requestAnimationFrame(tick);

      const formData = new FormData();
      formData.append("file", payload.file);
      formData.append("recipientName", payload.recipientName);
      formData.append("occasion", payload.occasion);
      if (payload.customReason) {
        formData.append("customReason", payload.customReason);
      }

      fetch("/api/portraits", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      })
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.slug) {
            const detail =
              data && typeof data.detail === "string"
                ? data.detail
                : `Conversion failed (HTTP ${res.status}).`;
            throw new Error(detail);
          }
          return data as PortraitRecord;
        })
        .then((record) => {
          memoryCacheRef.current.set(record.slug, record);
          try {
            window.sessionStorage.setItem(
              `${CACHE_KEY_PREFIX}${record.slug}`,
              JSON.stringify(record),
            );
          } catch {
            // ignore quota errors; memoryCacheRef still holds the record
          }
          apiResult = record;
          apiDone = true;
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          apiFailed = true;
          cleanupTimers();
          revokeLoaderPreview();
          setState({
            active: false,
            phase: "loading",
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
        });
    },
    [beginWipe, cleanupTimers, revokeLoaderPreview, router],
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
      {state.active && (
        <AsciiConversionLoader
          previewUrl={state.previewUrl}
          fileName={state.fileName}
          recipientName={state.recipientName}
          progress={state.progress}
          elapsedMs={state.elapsedMs}
          phase={state.phase}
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
