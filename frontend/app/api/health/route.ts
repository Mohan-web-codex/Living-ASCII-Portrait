import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const HEALTH_TIMEOUT_MS = 12_000;

type WakeReason =
  | "render_wake_page"
  | "service_suspended"
  | "timeout"
  | "bad_gateway"
  | "network_error"
  | "backend_error";

type UnreachableState =
  | "container_waking"
  | "service_suspended"
  | "backend_error";

type BootPhase = "starting_db" | "loading_models" | "ready";

function isHtmlLike(contentType: string, text: string): boolean {
  if (contentType.includes("text/html")) return true;
  const trimmed = text.trimStart();
  return trimmed.startsWith("<") || /<!doctype\s+html/i.test(trimmed);
}

function isSuspendedResponse(httpStatus: number, text: string): boolean {
  if (httpStatus === 402) return true;
  return /service\s+suspended|account\s+suspended|free\s+(?:instance\s+)?hours|usage\s+limit\s+exceeded|instance\s+has\s+been\s+suspended|quota\s+exceeded/i.test(
    text
  );
}

function isRenderWakeHtml(text: string): boolean {
  return /render|spinning\s+up|waking|application\s+loading|starting\s+your\s+service/i.test(
    text
  );
}

function extractNetworkErrorCode(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const directCode = (err as { code?: unknown }).code;
  if (typeof directCode === "string" && directCode.length > 0) {
    return directCode;
  }
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string" && causeCode.length > 0) {
      return causeCode;
    }
  }
  return null;
}

function unreachableResponse(
  state: UnreachableState,
  httpStatus: number,
  reason: WakeReason,
  latencyMs: number,
  detail: string
) {
  const isWaking = state === "container_waking";
  const headers: Record<string, string> = { ...NO_STORE_HEADERS };
  if (isWaking) {
    headers["X-Cold-Start"] = "1";
    headers["Retry-After"] = "3";
  }
  return NextResponse.json(
    {
      reachable: false,
      state,
      httpStatus,
      reason,
      detail,
      latencyMs,
      checkedAt: new Date().toISOString(),
    },
    {
      status: httpStatus === 504 ? 504 : isWaking ? 503 : 502,
      headers,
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

    if (isSuspendedResponse(upstream.status, rawBody)) {
      return unreachableResponse(
        "service_suspended",
        upstream.status || 503,
        "service_suspended",
        latencyMs,
        "Backend service is suspended or free-tier usage hours are exhausted."
      );
    }

    if (isHtmlLike(contentType, rawBody)) {
      if (
        (upstream.status === 404 || upstream.status === 500) &&
        !isRenderWakeHtml(rawBody)
      ) {
        return unreachableResponse(
          "backend_error",
          upstream.status,
          "backend_error",
          latencyMs,
          `Backend returned HTTP ${upstream.status}. Check Render deploy logs or BACKEND_API_URL.`
        );
      }
      return unreachableResponse(
        "container_waking",
        upstream.status || 502,
        "render_wake_page",
        latencyMs,
        "Render container is waking up."
      );
    }

    if (!upstream.ok) {
      if (
        upstream.status === 500 ||
        upstream.status === 404 ||
        (upstream.status >= 400 &&
          upstream.status < 500 &&
          upstream.status !== 408 &&
          upstream.status !== 429)
      ) {
        return unreachableResponse(
          "backend_error",
          upstream.status,
          "backend_error",
          latencyMs,
          `Backend returned HTTP ${upstream.status}. Check Render deploy logs or free-tier usage.`
        );
      }
      return unreachableResponse(
        "container_waking",
        upstream.status || 502,
        "bad_gateway",
        latencyMs,
        `Upstream returned HTTP ${upstream.status || 502}.`
      );
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return unreachableResponse(
        "backend_error",
        502,
        "backend_error",
        latencyMs,
        "Backend returned an invalid health response."
      );
    }

    if (parsed.status !== "ok") {
      return unreachableResponse(
        "backend_error",
        upstream.status || 502,
        "backend_error",
        latencyMs,
        "Backend health check reported an unhealthy status."
      );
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
    if (timedOut) {
      return unreachableResponse(
        "container_waking",
        504,
        "timeout",
        latencyMs,
        "Health probe timed out while waiting for the backend container."
      );
    }
    const code = extractNetworkErrorCode(err);
    const isRefusalOrDns =
      code === "ECONNREFUSED" ||
      code === "ENOTFOUND" ||
      code === "EAI_AGAIN" ||
      code === "ERR_INVALID_URL" ||
      latencyMs < 500;
    return unreachableResponse(
      isRefusalOrDns ? "backend_error" : "container_waking",
      502,
      "network_error",
      latencyMs,
      code
        ? `Unable to connect to backend (${code}).`
        : "Unable to reach the ASCII backend server."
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
