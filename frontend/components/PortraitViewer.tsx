"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  LivingAsciiCanvas,
  type GyroStatus,
} from "@/components/LivingAsciiCanvas";
import { ShareQrBar } from "@/components/ShareQrBar";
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

  if (loading) {
    return (
      <div className="flex min-h-dvh w-screen items-center justify-center bg-black text-white">
        <span className="font-mono text-xs text-neutral-500">
          Loading portrait...
        </span>
      </div>
    );
  }

  if (notFound || !record) {
    return (
      <div className="flex min-h-dvh w-screen flex-col items-center justify-center gap-4 bg-black px-4 text-center text-white">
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

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-black">
      <LivingAsciiCanvas
        data={record.portraitData}
        gyroEnabled={gyroEnabled}
        onGyroStatusChange={setGyroStatus}
        onFirstPaint={handleFirstPaint}
      />
      <ShareQrBar
        slug={record.slug}
        recipientName={record.recipientName}
        occasion={record.occasion}
        customReason={record.customReason}
        gyroStatus={gyroStatus}
        onRequestGyroPermission={handleRequestGyroPermission}
      />
    </div>
  );
}
