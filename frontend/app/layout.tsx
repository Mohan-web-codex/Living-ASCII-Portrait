import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { MotionProvider } from "@/components/MotionProvider";
import { PortraitTransitionProvider } from "@/lib/portrait-transition";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const rawSiteUrl =
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://living-ascii-portrait.vercel.app");
const siteUrl = rawSiteUrl.replace(/\/+$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Living ASCII — Portrait Studio",
  description:
    "Transform any portrait into a living, interactive ASCII digital artwork with a unique shareable link.",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    shortcut: ["/icon.svg"],
    apple: ["/icon.svg"],
  },
  openGraph: {
    title: "Living ASCII — Portrait Studio",
    description:
      "Transform any portrait into a living, interactive ASCII digital artwork with a unique shareable link.",
    type: "website",
    images: [
      {
        url: "/icon.svg",
        width: 512,
        height: 512,
        alt: "Living ASCII geometric M emblem",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "Living ASCII — Portrait Studio",
    description:
      "Transform any portrait into a living, interactive ASCII digital artwork with a unique shareable link.",
    images: ["/icon.svg"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#050505" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body
        className={`${geistSans.variable} ${geistMono.variable} min-h-dvh bg-neutral-50 font-sans text-neutral-900 antialiased selection:bg-neutral-900 selection:text-white dark:bg-[#050505] dark:text-neutral-100 dark:selection:bg-neutral-100 dark:selection:text-neutral-950`}
      >
        <MotionProvider>
          <PortraitTransitionProvider>{children}</PortraitTransitionProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
