"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { LogoMark } from "@/components/Navbar";

export default function PortraitError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[Portrait Route Error Boundary]", error);
  }, [error]);

  return (
    <main className="flex min-h-dvh w-screen items-center justify-center bg-black px-4 text-white">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-white/10 bg-neutral-950/75 p-8 text-center shadow-[0_24px_80px_-28px_rgba(0,0,0,0.8)] backdrop-blur-xl">
        <LogoMark className="h-7 w-auto text-[#d8e0e8]/85" />
        <h1 className="text-xl font-medium tracking-tight text-neutral-100">
          Unable to display portrait
        </h1>
        <p className="text-sm leading-relaxed text-neutral-400">
          The portrait engine had trouble connecting. Please try again in a
          moment or create a new portrait.
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-[#d8e0e8] px-4 text-sm font-medium text-neutral-950 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            Try Again
          </button>
          <Link
            href="/"
            className="inline-flex h-10 items-center justify-center rounded-lg border border-white/15 bg-white/5 px-4 text-sm font-medium text-neutral-200 transition-colors hover:border-white/30 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            Back to Studio
          </Link>
        </div>
      </div>
    </main>
  );
}
