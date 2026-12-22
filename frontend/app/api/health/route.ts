import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const HEALTH_TIMEOUT_MS = 5500;

type WakeReason =
  | "render_wake_page"
  | "timeout"
  | "bad_gateway"
  | "network_error";

type BootPhase = "starting_db" | "loading_models" | "ready";

function isHtmlLike(contentType: string, text: string): boolean {
  if (contentType.includes("text/html")) return true;
  const trimmed = text.trimStart();
  return trimmed.startsWith("<") || /<!doctype\s+html/i.test(trimmed);
}

function wakingResponse(
  httpStatus: number,
  reason: WakeReason,
  latencyMs: number
) {
  return NextResponse.json(
    {
      reachable: false,
      state: "container_waking" as const,
      httpStatus,
      reason,
      latencyMs,
      checkedAt: new Date().toISOString(),
    },
    {
      status: httpStatus === 504 ? 504 : 503,
      headers: {
        ...NO_STORE_HEADERS,
        "X-Cold-Start": "1",
        "Retry-After": "3",
      },
    }
  );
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
    const contentType = (
      upstream.headers.get("content-type") || ""
    ).toLowerCase();
    const rawBody = await upstream.text();

    if (isHtmlLike(contentType, rawBody)) {
      return wakingResponse(
        upstream.status || 502,
        "render_wake_page",
        latencyMs
      );
    }

    if (!upstream.ok || [502, 503, 504].includes(upstream.status)) {
      return wakingResponse(upstream.status || 502, "bad_gateway", latencyMs);
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return wakingResponse(502, "bad_gateway", latencyMs);
    }

    if (parsed.status !== "ok") {
      return wakingResponse(upstream.status || 502, "bad_gateway", latencyMs);
    }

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

    const state =
      dbReady && modelsReady && phase === "ready" ? "ready" : "initializing";
    const uptimeMs =
      typeof parsed.uptimeMs === "number" && Number.isFinite(parsed.uptimeMs)
        ? Math.max(0, Math.round(parsed.uptimeMs))
        : 0;
    const engineVersion =
      typeof parsed.engineVersion === "number" &&
      Number.isFinite(parsed.engineVersion)
        ? parsed.engineVersion
        : 4;
    const bootMs =
      typeof parsed.bootMs === "number" && Number.isFinite(parsed.bootMs)
        ? Math.max(0, Math.round(parsed.bootMs))
        : undefined;
    const rssMb =
      typeof parsed.rssMb === "number" && Number.isFinite(parsed.rssMb)
        ? Math.max(0, Math.round(parsed.rssMb * 10) / 10)
        : undefined;
    const visionMode =
      typeof parsed.visionMode === "string" ? parsed.visionMode : undefined;

    return NextResponse.json(
      {
        reachable: true,
        state,
        httpStatus: upstream.status,
        phase,
        dbReady,
        dbError,
        modelsReady,
        uptimeMs,
        ...(bootMs !== undefined ? { bootMs } : {}),
        ...(rssMb !== undefined ? { rssMb } : {}),
        ...(visionMode ? { visionMode } : {}),
        engineVersion,
        storage: typeof parsed.storage === "string" ? parsed.storage : undefined,
        latencyMs,
        checkedAt: new Date().toISOString(),
      },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      }
    );
  } catch (err: unknown) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const timedOut = err instanceof Error && err.name === "AbortError";
    return wakingResponse(
      timedOut ? 504 : 502,
      timedOut ? "timeout" : "network_error",
      latencyMs
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function HEAD() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${BACKEND_URL}/api/health`, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    return new NextResponse(null, {
      status: upstream.ok ? 200 : 503,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    return new NextResponse(null, { status: 503, headers: NO_STORE_HEADERS });
  } finally {
    clearTimeout(timeout);
  }
}
