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
}

const PortraitTransitionContext =
  createContext<PortraitTransitionContextValue | null>(null);

const CACHE_KEY_PREFIX = "living_ascii_portrait:";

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
    previewUrl: null,
    fileName: "",
    recipientName: "",
  });

  const memoryCacheRef = useRef<Map<string, PortraitRecord>>(new Map());
  const loaderPreviewUrlRef = useRef<string | null>(null);
  const progressRafRef = useRef<number>(0);
  const targetSlugRef = useRef<string | null>(null);
  const readySignaledRef = useRef<boolean>(false);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  }, []);

  useEffect(() => {
    return () => {
      cleanupTimers();
      revokeLoaderPreview();
      abortRef.current?.abort();
    };
  }, [cleanupTimers, revokeLoaderPreview]);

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
        // Let the canvas paint 1 frame behind the black tile mask before wiping open
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            beginWipe();
          });
        });
      }
    },
    [beginWipe],
  );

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
    targetSlugRef.current = null;
    readySignaledRef.current = false;
    revokeLoaderPreview();
    setState({
      active: false,
      phase: "loading",
      progress: 0,
      previewUrl: null,
      fileName: "",
      recipientName: "",
    });
  }, [revokeLoaderPreview]);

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

      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const minShowcaseMs = reducedMotion ? 450 : 2200;
      const startedAt = performance.now();

      let apiDone = false;
      let apiResult: PortraitRecord | null = null;
      let apiFailed = false;
      let finishStartedAt = 0;
      let finishStartProgress = 0;

      setState({
        active: true,
        phase: "loading",
        progress: 0,
        previewUrl: ownedPreviewUrl,
        fileName: payload.file.name,
        recipientName: payload.recipientName,
      });

      const tick = (now: number) => {
        if (apiFailed || controller.signal.aborted) return;

        const elapsed = now - startedAt;

        if (!apiDone || elapsed < minShowcaseMs) {
          // Smooth easing 0% -> 92% while conversion runs / minimum showcase plays
          const t = Math.min(1, elapsed / minShowcaseMs);
          const eased = 1 - Math.pow(1 - t, 2.2);
          const pct = Math.min(92, eased * 92);
          setState((prev) => ({ ...prev, progress: pct }));
          progressRafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (finishStartedAt === 0 && apiResult) {
          finishStartedAt = now;
          const t = Math.min(1, elapsed / minShowcaseMs);
          finishStartProgress = Math.min(92, (1 - Math.pow(1 - t, 2.2)) * 92);
          router.prefetch(`/p/${apiResult.slug}`);
        }

        const rampDur = reducedMotion ? 100 : 320;
        const rampP = Math.min(1, (now - finishStartedAt) / rampDur);
        const pct = finishStartProgress + (100 - finishStartProgress) * rampP;
        setState((prev) => ({ ...prev, progress: pct }));

        if (rampP < 1) {
          progressRafRef.current = requestAnimationFrame(tick);
        } else if (apiResult) {
          // Progress reached 100%: navigate behind closed #000000 tiles, then wipe open
          const slug = apiResult.slug;
          targetSlugRef.current = slug;
          router.push(`/p/${slug}`);
          fallbackTimerRef.current = setTimeout(() => {
            beginWipe();
          }, 420);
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
      }}
    >
      {children}
      {state.active && (
        <AsciiConversionLoader
          previewUrl={state.previewUrl}
          fileName={state.fileName}
          recipientName={state.recipientName}
          progress={state.progress}
          phase={state.phase}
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
