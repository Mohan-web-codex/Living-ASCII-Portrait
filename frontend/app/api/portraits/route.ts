import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75_000);

  try {
    const formData = await request.formData();

    const upstream = await fetch(`${BACKEND_URL}/api/portraits`, {
      method: "POST",
      body: formData,
      cache: "no-store",
      signal: controller.signal,
    });

    const contentType = upstream.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await upstream.json();
      return NextResponse.json(data, {
        status: upstream.status,
        headers: NO_STORE_HEADERS,
      });
    }

    const text = await upstream.text();
    return NextResponse.json(
      { detail: text || "Backend conversion error." },
      { status: upstream.status, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    console.error("[API /api/portraits POST] Proxy error:", error);
    return NextResponse.json(
      {
        detail: timedOut
          ? "Portrait conversion timed out while the engine was waking up. Please try again."
          : "Portrait conversion service is unreachable. Please ensure the FastAPI backend is running.",
      },
      { status: timedOut ? 504 : 502, headers: NO_STORE_HEADERS },
    );
  } finally {
    clearTimeout(timeout);
  }
}
