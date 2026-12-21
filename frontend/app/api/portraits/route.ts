import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const WAKING_HEADERS = {
  ...NO_STORE_HEADERS,
  "X-Cold-Start": "1",
  "Retry-After": "5",
};
const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const UPSTREAM_TIMEOUT_MS = 56_000;
const RETRY_DELAY_MS = 2500;
const FRIENDLY_BUSY_MSG =
  "The ASCII engine is waking up or momentarily busy. Please try again in a moment.";

function buildFormData(entries: Array<[string, string | File]>): FormData {
  const fd = new FormData();
  for (const [k, v] of entries) {
    fd.append(k, v);
  }
  return fd;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isHtmlLike(contentType: string, body: string): boolean {
  if (contentType.includes("text/html")) return true;
  const trimmed = body.trimStart();
  return trimmed.startsWith("<") || /<!doctype\s+html/i.test(trimmed);
}

export async function POST(request: Request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const incoming = await request.formData();
    const entries: Array<[string, string | File]> = [];
    for (const [key, value] of incoming.entries()) {
      if (typeof value === "string") {
        entries.push([key, value]);
      } else {
        const buf = await value.arrayBuffer();
        entries.push([
          key,
          new File([buf], value.name || "portrait.png", {
            type: value.type || "image/png",
            lastModified: value.lastModified || Date.now(),
          }),
        ]);
      }
    }

    let lastResponse: Response | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const upstream = await fetch(`${BACKEND_URL}/api/portraits`, {
          method: "POST",
          body: buildFormData(entries),
          cache: "no-store",
          signal: controller.signal,
        });
        lastResponse = upstream;
        if (TRANSIENT_STATUSES.has(upstream.status) && attempt === 0) {
          if (controller.signal.aborted) break;
          await sleep(RETRY_DELAY_MS);
          if (controller.signal.aborted) break;
          continue;
        }
        break;
      } catch (err) {
        lastError = err;
        const aborted = err instanceof Error && err.name === "AbortError";
        if (aborted || attempt === 1) {
          throw err;
        }
        await sleep(RETRY_DELAY_MS);
      }
    }

    if (!lastResponse) {
      throw lastError ?? new Error("No response from portrait backend.");
    }

    const contentType = (lastResponse.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const data = (await lastResponse.json()) as Record<string, unknown>;
      const isWaking = TRANSIENT_STATUSES.has(lastResponse.status);
      return NextResponse.json(
        isWaking ? { ...data, code: data.code || "BACKEND_WAKING" } : data,
        {
          status: lastResponse.status,
          headers: isWaking ? WAKING_HEADERS : NO_STORE_HEADERS,
        }
      );
    }

    const text = await lastResponse.text();
    if (isHtmlLike(contentType, text) || TRANSIENT_STATUSES.has(lastResponse.status)) {
      const status = TRANSIENT_STATUSES.has(lastResponse.status)
        ? lastResponse.status
        : 502;
      return NextResponse.json(
        { detail: FRIENDLY_BUSY_MSG, code: "BACKEND_WAKING" },
        { status, headers: WAKING_HEADERS }
      );
    }

    return NextResponse.json(
      { detail: text.slice(0, 300) || FRIENDLY_BUSY_MSG },
      { status: lastResponse.status, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    console.error("[API /api/portraits POST] Proxy error:", error);
    return NextResponse.json(
      {
        detail: timedOut
          ? "Portrait conversion timed out while the engine was waking up. Please try again."
          : FRIENDLY_BUSY_MSG,
        code: "BACKEND_WAKING",
      },
      { status: timedOut ? 504 : 502, headers: WAKING_HEADERS },
    );
  } finally {
    clearTimeout(timeout);
  }
}
