/**
 * Unthrottled background-tab timer utility backed by an inline Blob Web Worker.
 *
 * Browsers throttle main-thread setTimeout/setInterval to >= 60s when
 * `document.hidden === true`. Dedicated Web Workers keep ticking at full
 * resolution even in background tabs. Falls back to `globalThis.setTimeout`
 * when Web Workers are unavailable (SSR, Node unit tests, strict CSP).
 */

type WorkerMessage = { id: number };

const WORKER_SCRIPT = `
const timers = new Map();
self.onmessage = function (event) {
  const data = event && event.data;
  if (!data) return;
  if (data.type === "set") {
    const existing = timers.get(data.id);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    const handle = setTimeout(function () {
      timers.delete(data.id);
      self.postMessage({ id: data.id });
    }, data.delayMs);
    timers.set(data.id, handle);
  } else if (data.type === "clear") {
    const existing = timers.get(data.id);
    if (existing !== undefined) {
      clearTimeout(existing);
      timers.delete(data.id);
    }
  }
};
`;

let workerInstance: Worker | null = null;
let workerUrl: string | null = null;
let workerUnavailable = false;
let nextTimerId = 1;

interface PendingTimer {
  fn: () => void;
  fallbackHandle: ReturnType<typeof setTimeout> | null;
}

const pendingTimers = new Map<number, PendingTimer>();

function canUseBlobWorker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Worker === "function" &&
    typeof Blob === "function" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  );
}

function getOrCreateWorker(): Worker | null {
  if (workerUnavailable) return null;
  if (workerInstance) return workerInstance;
  if (!canUseBlobWorker()) {
    workerUnavailable = true;
    return null;
  }

  try {
    const blob = new Blob([WORKER_SCRIPT], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const id = event.data?.id;
      if (typeof id !== "number") return;
      const entry = pendingTimers.get(id);
      if (!entry) return;
      pendingTimers.delete(id);
      try {
        entry.fn();
      } catch {
        // Isolate callback errors so sibling timers continue working.
      }
    };

    worker.onerror = () => {
      // Fall back to main-thread timers for any remaining callbacks.
      workerUnavailable = true;
      disposeBgTimerWorker();
      for (const [id, entry] of pendingTimers.entries()) {
        pendingTimers.delete(id);
        globalThis.setTimeout(() => {
          try {
            entry.fn();
          } catch {
            // ignore
          }
        }, 50);
        void id;
      }
    };

    workerInstance = worker;
    workerUrl = url;
    return workerInstance;
  } catch {
    workerUnavailable = true;
    disposeBgTimerWorker();
    return null;
  }
}

export function isUsingBackgroundWorker(): boolean {
  return workerInstance !== null && !workerUnavailable;
}

export function disposeBgTimerWorker(): void {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // ignore
    }
    workerInstance = null;
  }
  if (workerUrl) {
    try {
      URL.revokeObjectURL(workerUrl);
    } catch {
      // ignore
    }
    workerUrl = null;
  }
}

/**
 * Schedule `fn` after `delayMs` using the background Web Worker when available.
 * Returns an idempotent cancel callback.
 */
export function bgSetTimeout(fn: () => void, delayMs: number): () => void {
  const safeDelay = Math.max(0, Number.isFinite(delayMs) ? Math.round(delayMs) : 0);
  const id = nextTimerId++;
  let cancelled = false;

  const worker = getOrCreateWorker();
  if (worker) {
    pendingTimers.set(id, { fn, fallbackHandle: null });
    try {
      worker.postMessage({ type: "set", id, delayMs: safeDelay });
      return () => {
        if (cancelled) return;
        cancelled = true;
        pendingTimers.delete(id);
        try {
          workerInstance?.postMessage({ type: "clear", id });
        } catch {
          // ignore
        }
      };
    } catch {
      pendingTimers.delete(id);
      workerUnavailable = true;
      disposeBgTimerWorker();
    }
  }

  const handle = globalThis.setTimeout(() => {
    const entry = pendingTimers.get(id);
    if (!entry) return;
    pendingTimers.delete(id);
    fn();
  }, safeDelay);

  pendingTimers.set(id, { fn, fallbackHandle: handle });

  return () => {
    if (cancelled) return;
    cancelled = true;
    const entry = pendingTimers.get(id);
    if (entry?.fallbackHandle !== null && entry?.fallbackHandle !== undefined) {
      globalThis.clearTimeout(entry.fallbackHandle);
    }
    pendingTimers.delete(id);
  };
}

/**
 * Abortable background sleep. Resolves `true` after `delayMs`, or `false` if aborted.
 */
export function bgSleep(
  delayMs: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);

  return new Promise((resolve) => {
    let settled = false;
    let cancelTimer: (() => void) | null = null;

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cancelTimer?.();
      resolve(false);
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    cancelTimer = bgSetTimeout(() => {
      if (settled) return;
      settled = true;
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
      resolve(true);
    }, delayMs);
  });
}
