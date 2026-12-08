import { NextResponse } from "next/server";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export async function POST(request: Request) {
  try {
    const formData = await request.formData();

    const upstream = await fetch(`${BACKEND_URL}/api/portraits`, {
      method: "POST",
      body: formData,
      cache: "no-store",
    });

    const contentType = upstream.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await upstream.json();
      return NextResponse.json(data, { status: upstream.status });
    }

    const text = await upstream.text();
    return NextResponse.json(
      { detail: text || "Backend conversion error." },
      { status: upstream.status },
    );
  } catch (error) {
    console.error("[API /api/portraits POST] Proxy error:", error);
    return NextResponse.json(
      {
        detail:
          "Portrait conversion service is unreachable. Please ensure the FastAPI backend is running.",
      },
      { status: 502 },
    );
  }
}
