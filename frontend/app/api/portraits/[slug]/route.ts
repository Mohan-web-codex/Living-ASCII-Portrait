import { NextResponse } from "next/server";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const upstream = await fetch(
      `${BACKEND_URL}/api/portraits/${encodeURIComponent(slug)}`,
      {
        method: "GET",
        cache: "no-store",
      },
    );

    const contentType = upstream.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await upstream.json();
      return NextResponse.json(data, { status: upstream.status });
    }

    const text = await upstream.text();
    return NextResponse.json(
      { detail: text || "Failed to load portrait." },
      { status: upstream.status },
    );
  } catch (error) {
    console.error("[API /api/portraits/[slug] GET] Proxy error:", error);
    return NextResponse.json(
      { detail: "Portrait service is unreachable." },
      { status: 502 },
    );
  }
}
