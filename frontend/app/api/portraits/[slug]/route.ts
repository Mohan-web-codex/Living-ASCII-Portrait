import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const SLUG_FETCH_TIMEOUT_MS = 8_000;

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SLUG_FETCH_TIMEOUT_MS);

  try {
    const { slug } = await context.params;
    const { searchParams } = new URL(request.url);
    const countView = searchParams.get("count_view");
    const qs = countView === "false" ? "?count_view=false" : "";
    const upstream = await fetch(
      `${BACKEND_URL}/api/portraits/${encodeURIComponent(slug)}${qs}`,
      {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      },
    );

    const contentType = upstream.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await upstream.json();
      return NextResponse.json(data, {
        status: upstream.status,
        headers: NO_STORE_HEADERS,
      });
    }

    const text = await upstream.text();
    const isHtml =
      contentType.toLowerCase().includes("text/html") ||
      text.trimStart().startsWith("<") ||
      /<!doctype\s+html/i.test(text);
    return NextResponse.json(
      {
        detail: isHtml
          ? "Portrait service is momentarily busy. Please try again."
          : text.slice(0, 300) || "Failed to load portrait.",
      },
      { status: upstream.status, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    console.error("[API /api/portraits/[slug] GET] Proxy error:", error);
    return NextResponse.json(
      {
        detail: timedOut
          ? "Portrait lookup timed out. Please try again."
          : "Portrait service is unreachable.",
      },
      { status: timedOut ? 504 : 502, headers: NO_STORE_HEADERS },
    );
  } finally {
    clearTimeout(timeout);
  }
}
