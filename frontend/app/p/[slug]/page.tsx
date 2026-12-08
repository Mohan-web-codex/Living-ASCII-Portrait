import type { Metadata } from "next";
import { PortraitViewer } from "@/components/PortraitViewer";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: `Living ASCII — ${slug}`,
    description: "Interactive Living ASCII Portrait experience.",
  };
}

export default async function PortraitPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <PortraitViewer slug={slug} />;
}
