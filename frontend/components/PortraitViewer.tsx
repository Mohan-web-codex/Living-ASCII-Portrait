"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Compass, Copy } from "lucide-react";
import {
  LivingAsciiCanvas,
  type GyroStatus,
} from "@/components/LivingAsciiCanvas";
import { LogoMark } from "@/components/Navbar";
import { usePortraitTransition } from "@/lib/portrait-transition";
import type { PortraitRecord } from "@/types/portrait";

export function PortraitViewer({ slug }: { slug: string }) {
  const { consumeCachedPortrait, notifyPortraitMounted } =
    usePortraitTransition();
  const [record, setRecord] = useState<PortraitRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroStatus, setGyroStatus] = useState<GyroStatus>("unsupported");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadPortrait = async () => {
      const cached = consumeCachedPortrait(slug);
      if (cached) {
        if (!cancelled) {
          setRecord(cached);
          setLoading(false);
          setNotFound(false);
        }
        return;
      }

      try {
        const res = await fetch(`/api/portraits/${encodeURIComponent(slug)}`, {
          cache: "no-store",
        });
        if (res.status === 404) {
          throw new Error("NOT_FOUND");
        }
        if (!res.ok) {
          throw new Error("FETCH_ERROR");
        }
        const data = (await res.json()) as PortraitRecord;
        if (!cancelled) {
          setRecord(data);
          setLoading(false);
          setNotFound(false);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLoading(false);
          setNotFound(err instanceof Error && err.message === "NOT_FOUND");
        }
      }
    };

    void loadPortrait();

    return () => {
      cancelled = true;
    };
  }, [consumeCachedPortrait, slug]);

  const handleFirstPaint = useCallback(() => {
    notifyPortraitMounted(slug);
  }, [notifyPortraitMounted, slug]);

  const handleRequestGyroPermission = async () => {
    const DevOrient = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    if (typeof DevOrient?.requestPermission === "function") {
      try {
        const res = await DevOrient.requestPermission();
        if (res === "granted") {
          setGyroEnabled(true);
          setGyroStatus("active");
        } else {
          setGyroStatus("denied");
        }
      } catch {
        setGyroStatus("denied");
      }
    }
  };

  const handleCopyLink = async () => {
    if (!record) return;
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/${record.slug}`
        : `/${record.slug}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = shareUrl;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-black text-white">
        <span className="font-mono text-xs text-neutral-500">
          Loading portrait...
        </span>
      </div>
    );
  }

  if (notFound || !record) {
    return (
      <div className="flex h-dvh w-screen flex-col items-center justify-center gap-4 bg-black px-4 text-center text-white">
        <LogoMark className="h-6 w-auto text-[#d8e0e8]/75" />
        <span className="rounded border border-neutral-800 bg-neutral-900 px-2 py-0.5 font-mono text-xs text-neutral-400">
          404
        </span>
        <h1 className="text-lg font-medium text-neutral-100">
          Portrait not found
        </h1>
        <p className="max-w-sm text-sm text-neutral-400">
          This Living ASCII portrait link does not exist or may have been moved.
        </p>
        <Link
          href="/"
          className="mt-2 inline-flex h-10 items-center justify-center rounded-lg bg-neutral-100 px-4 text-sm font-medium text-neutral-950 transition-colors hover:bg-white"
        >
          Create a Living ASCII →
        </Link>
      </div>
    );
  }

  const occasionLabel =
    record.occasion === "Custom" && record.customReason
      ? record.customReason
      : record.occasion;

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-black">
      <LivingAsciiCanvas
        data={record.portraitData}
        gyroEnabled={gyroEnabled}
        onGyroStatusChange={setGyroStatus}
        onFirstPaint={handleFirstPaint}
      />

      {/* Top-left subtle M watermark + recipient attribution */}
      <div
        className={
          gyroStatus === "needs-permission"
            ? "pointer-events-none fixed top-4 left-4 z-20 flex max-w-[calc(100vw-276px)] items-center gap-2 select-none sm:max-w-[50vw]"
            : "pointer-events-none fixed top-4 left-4 z-20 flex max-w-[calc(100vw-160px)] items-center gap-2 select-none sm:max-w-[60vw]"
        }
      >
        <LogoMark className="h-3.5 w-auto shrink-0 text-[#d8e0e8]/40" />
        <p className="truncate font-mono text-[11px] text-white/40">
          {record.recipientName}
          {occasionLabel ? ` · ${occasionLabel}` : ""}
        </p>
      </div>

      {/* Top-right compact short-link copy pill */}
      <div className="fixed top-4 right-4 z-30 flex items-center gap-2">
        {gyroStatus === "needs-permission" && (
          <button
            type="button"
            onClick={handleRequestGyroPermission}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-medium text-neutral-200 backdrop-blur-md transition-colors hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Motion Eyes</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleCopyLink}
          aria-label={`Copy short portrait link /${record.slug}`}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/15 bg-black/65 px-3 py-1.5 text-xs font-medium text-neutral-100 backdrop-blur-md transition-colors hover:border-white/30 hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <span className="hidden max-w-[140px] truncate font-mono text-[11px] text-white/55 sm:inline">
            /{record.slug}
          </span>
          {copied ? (
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copied</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Link</span>
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
