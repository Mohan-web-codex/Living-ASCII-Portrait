"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from "lucide-react";

export type FeedbackVariant = "success" | "info" | "warning" | "error";

export interface FeedbackAction {
  label: string;
  onClick: () => void;
}

export interface FeedbackToastInput {
  id?: string;
  variant: FeedbackVariant;
  title: string;
  description?: string;
  durationMs?: number;
  action?: FeedbackAction;
}

interface ToastRecord extends FeedbackToastInput {
  id: string;
  variant: FeedbackVariant;
  exiting: boolean;
}

export interface FeedbackContextValue {
  pushToast: (input: FeedbackToastInput) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  setSheetActive: (open: boolean) => void;
}

const MAX_VISIBLE_TOASTS = 3;
const EXIT_TRANSITION_MS = 180;

const DEFAULT_DURATION_BY_VARIANT: Record<FeedbackVariant, number> = {
  success: 3600,
  info: 3800,
  warning: 5200,
  error: 6400,
};

const VARIANT_STYLES: Record<
  FeedbackVariant,
  {
    border: string;
    iconWrap: string;
    badge: string;
    actionBtn: string;
  }
> = {
  success: {
    border: "border-emerald-400/35",
    iconWrap: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25",
    badge: "text-emerald-300",
    actionBtn:
      "border-emerald-400/35 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25",
  },
  info: {
    border: "border-sky-400/35",
    iconWrap: "bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/25",
    badge: "text-sky-300",
    actionBtn:
      "border-sky-400/35 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25",
  },
  warning: {
    border: "border-amber-400/40",
    iconWrap: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/25",
    badge: "text-amber-300",
    actionBtn:
      "border-amber-400/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25",
  },
  error: {
    border: "border-rose-400/45",
    iconWrap: "bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/25",
    badge: "text-rose-300",
    actionBtn:
      "border-rose-400/45 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25",
  },
};

const NOOP_CONTEXT: FeedbackContextValue = {
  pushToast: () => "",
  dismissToast: () => {},
  clearToasts: () => {},
  setSheetActive: () => {},
};

const FeedbackContext = createContext<FeedbackContextValue>(NOOP_CONTEXT);

function VariantIcon({ variant }: { variant: FeedbackVariant }) {
  switch (variant) {
    case "success":
      return <CheckCircle2 className="h-4 w-4" aria-hidden="true" />;
    case "warning":
      return <AlertTriangle className="h-4 w-4" aria-hidden="true" />;
    case "error":
      return <AlertCircle className="h-4 w-4" aria-hidden="true" />;
    case "info":
    default:
      return <Info className="h-4 w-4" aria-hidden="true" />;
  }
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [paused, setPaused] = useState(false);
  const [sheetActive, setSheetActive] = useState(false);
  const seqRef = useRef(0);
  const startedAtRef = useRef<Map<string, number>>(new Map());
  const remainingMsRef = useRef<Map<string, number>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());

  const clearTimer = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearTimer(id);
      startedAtRef.current.delete(id);
      remainingMsRef.current.delete(id);
      setToasts((prev) =>
        prev.map((item) => (item.id === id ? { ...item, exiting: true } : item))
      );
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, EXIT_TRANSITION_MS);
    },
    [clearTimer]
  );

  const clearToasts = useCallback(() => {
    for (const id of timersRef.current.keys()) {
      clearTimer(id);
    }
    startedAtRef.current.clear();
    remainingMsRef.current.clear();
    setToasts([]);
  }, [clearTimer]);

  const pushToast = useCallback(
    (input: FeedbackToastInput): string => {
      const id =
        input.id?.trim() || `toast-${Date.now()}-${(seqRef.current += 1)}`;
      const duration =
        typeof input.durationMs === "number"
          ? input.durationMs
          : DEFAULT_DURATION_BY_VARIANT[input.variant];

      clearTimer(id);
      startedAtRef.current.delete(id);
      remainingMsRef.current.set(id, duration);

      const nextRecord: ToastRecord = {
        ...input,
        id,
        exiting: false,
      };

      setToasts((prev) => {
        const filtered = prev.filter((t) => t.id !== id);
        const next = [...filtered, nextRecord];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const evicted = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
          for (const item of evicted) {
            clearTimer(item.id);
            startedAtRef.current.delete(item.id);
            remainingMsRef.current.delete(item.id);
          }
          return next.slice(next.length - MAX_VISIBLE_TOASTS);
        }
        return next;
      });

      return id;
    },
    [clearTimer]
  );

  // Schedule auto-dismiss timers while unpaused; freeze remaining ms on hover or focus.
  useEffect(() => {
    if (paused) {
      const now = performance.now();
      for (const toast of toasts) {
        clearTimer(toast.id);
        const started = startedAtRef.current.get(toast.id);
        const rem = remainingMsRef.current.get(toast.id) ?? 0;
        if (started !== undefined && Number.isFinite(rem) && rem > 0) {
          const elapsed = now - started;
          remainingMsRef.current.set(toast.id, Math.max(250, rem - elapsed));
          startedAtRef.current.delete(toast.id);
        }
      }
      return;
    }

    const now = performance.now();
    for (const toast of toasts) {
      if (toast.exiting) continue;
      const rem = remainingMsRef.current.get(toast.id) ?? 0;
      if (!Number.isFinite(rem) || rem <= 0) continue;
      if (timersRef.current.has(toast.id)) continue;

      startedAtRef.current.set(toast.id, now);
      const handle = window.setTimeout(() => {
        dismissToast(toast.id);
      }, rem);
      timersRef.current.set(toast.id, handle);
    }
  }, [toasts, paused, clearTimer, dismissToast]);

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      for (const handle of activeTimers.values()) {
        window.clearTimeout(handle);
      }
      activeTimers.clear();
    };
  }, []);

  const value = useMemo<FeedbackContextValue>(
    () => ({ pushToast, dismissToast, clearToasts, setSheetActive }),
    [pushToast, dismissToast, clearToasts]
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <section
          aria-label="Status notifications"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocusCapture={() => setPaused(true)}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setPaused(false);
            }
          }}
          className={`pointer-events-none fixed inset-x-3 z-[10000] flex flex-col items-end gap-2 sm:inset-x-auto sm:top-auto sm:right-6 sm:bottom-6 sm:w-full sm:max-w-[380px] ${
            sheetActive
              ? "top-[max(4.5rem,env(safe-area-inset-top))] bottom-auto"
              : "bottom-[max(1rem,env(safe-area-inset-bottom))]"
          }`}
        >
          {toasts.map((toast) => {
            const styles = VARIANT_STYLES[toast.variant];
            const isUrgent =
              toast.variant === "error" || toast.variant === "warning";
            return (
              <div
                key={toast.id}
                role={isUrgent ? "alert" : "status"}
                aria-live={isUrgent ? "assertive" : "polite"}
                aria-atomic="true"
                className={`pointer-events-auto flex w-full items-start gap-3 rounded-xl border ${styles.border} bg-[#09090d]/94 px-3.5 py-3 text-white shadow-[0_18px_50px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-all duration-200 ease-out ${
                  toast.exiting
                    ? "translate-y-1.5 scale-[0.98] opacity-0"
                    : "translate-y-0 scale-100 opacity-100"
                }`}
              >
                <span
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${styles.iconWrap}`}
                >
                  <VariantIcon variant={toast.variant} />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium leading-snug text-white">
                    {toast.title}
                  </p>
                  {toast.description && (
                    <p className="mt-0.5 text-xs leading-relaxed text-neutral-300">
                      {toast.description}
                    </p>
                  )}
                  {toast.action && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.action?.onClick();
                        dismissToast(toast.id);
                      }}
                      className={`mt-2 inline-flex min-h-[32px] cursor-pointer items-center rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${styles.actionBtn}`}
                    >
                      {toast.action.label}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="-mr-1 -mt-1 inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-neutral-400 transition-colors active:scale-[0.97] hover-capable:hover:bg-white/10 hover-capable:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:h-9 sm:w-9"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </section>
      )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): FeedbackContextValue {
  return useContext(FeedbackContext);
}
