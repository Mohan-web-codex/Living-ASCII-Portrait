import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const WAKING_HEADERS = {
  ...NO_STORE_HEADERS,
  "X-Cold-Start": "1",
  "Retry-After": "4",
};
const HEALTH_TIMEOUT_MS = 5500;
const COLD_START_LATENCY_MS = 2500;

function isHtmlLike(contentType: string, text: string): boolean {
  if (contentType.includes("text/html")) return true;
  const trimmed = text.trimStart();
  return trimmed.startsWith("<") || /<!doctype\s+html/i.test(trimmed);
}

export async function GET() {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const upstream = await fetch(`${BACKEND_URL}/api/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    const rawBody = await upstream.text();

    if (
      !upstream.ok ||
      [502, 503, 504].includes(upstream.status) ||
      isHtmlLike(contentType, rawBody)
    ) {
      return NextResponse.json(
        {
          status: "waking",
          coldStart: true,
          latencyMs,
          modelsReady: false,
        },
        { status: 503, headers: WAKING_HEADERS }
      );
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        {
          status: "waking",
          coldStart: true,
          latencyMs,
          modelsReady: false,
        },
        { status: 503, headers: WAKING_HEADERS }
      );
    }

    const slowBoot = latencyMs > COLD_START_LATENCY_MS;
    if (parsed.status !== "ok") {
      return NextResponse.json(
        {
          status: "waking",
          coldStart: true,
          latencyMs,
          modelsReady: Boolean(parsed.modelsReady),
        },
        { status: 503, headers: WAKING_HEADERS }
      );
    }

    return NextResponse.json(
      {
        ...parsed,
        status: "ok",
        coldStart: slowBoot,
        latencyMs,
      },
      {
        status: 200,
        headers: slowBoot
          ? { ...NO_STORE_HEADERS, "X-Cold-Start": "1" }
          : NO_STORE_HEADERS,
      }
    );
  } catch {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return NextResponse.json(
      {
        status: "waking",
        coldStart: true,
        latencyMs,
        modelsReady: false,
      },
      { status: 503, headers: WAKING_HEADERS }
    );
  } finally {
    clearTimeout(timeout);
  }
}
