import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PortraitViewer } from "@/components/PortraitViewer";
import type { PortraitRecord } from "@/types/portrait";

export const dynamic = "force-dynamic";

const BACKEND_URL = (
  process.env.BACKEND_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const RESERVED_ROOT_SLUGS = new Set([
  "api",
  "p",
  "icon",
  "icon.svg",
  "favicon",
  "favicon.ico",
  "logo-mark.svg",
  "robots",
  "robots.txt",
  "sitemap",
  "sitemap.xml",
  "_next",
  "next",
  "health",
]);

async function fetchPortraitMetadata(
  slug: string,
): Promise<Pick<PortraitRecord, "recipientName" | "occasion" | "customReason"> | null> {
  const clean = slug.trim().toLowerCase();
  if (!clean || RESERVED_ROOT_SLUGS.has(clean)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(
      `${BACKEND_URL}/api/portraits/${encodeURIComponent(clean)}?count_view=false`,
      {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<PortraitRecord>;
    if (!data.recipientName) return null;
    return {
      recipientName: data.recipientName,
      occasion: data.occasion || "Living Portrait",
      customReason: data.customReason ?? null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const meta = await fetchPortraitMetadata(slug);
  if (!meta) {
    return {
      title: `Living ASCII Portrait — ${slug}`,
      description: "Interactive Living ASCII Portrait experience.",
    };
  }

  const note =
    meta.occasion === "Custom" && meta.customReason
      ? meta.customReason
      : meta.occasion;
  const title = `For ${meta.recipientName} — Living ASCII Portrait`;
  const description = `${note} · Interactive Living ASCII Portrait for ${meta.recipientName}.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      images: [{ url: "/icon.svg", width: 512, height: 512, alt: title }],
    },
    twitter: {
      card: "summary",
      title,
      description,
      images: ["/icon.svg"],
    },
  };
}

export default async function ShortPortraitPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ skip?: string; t?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const clean = slug.trim().toLowerCase();
  if (!clean || RESERVED_ROOT_SLUGS.has(clean)) {
    notFound();
  }
  return (
    <PortraitViewer
      key={clean}
      slug={clean}
      initialSkip={sp?.skip === "1"}
      initialTheme={sp?.t}
    />
  );
}
