import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const upstream = await fetch(`${BACKEND_URL}/api/health`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });

    const contentType = upstream.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await upstream.json();
      return NextResponse.json(data, {
        status: upstream.status,
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    return NextResponse.json(
      { status: upstream.ok ? "ok" : "unavailable" },
      {
        status: upstream.status,
        headers: { "Cache-Control": "no-store, max-age=0" },
      },
    );
  } catch {
    return NextResponse.json(
      { status: "waking" },
      {
        status: 503,
        headers: { "Cache-Control": "no-store, max-age=0" },
      },
    );
  } finally {
    clearTimeout(timeout);
  }
}
