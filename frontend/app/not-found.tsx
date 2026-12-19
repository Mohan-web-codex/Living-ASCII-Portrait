import Link from "next/link";
import { LogoMark } from "@/components/Navbar";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh w-screen items-center justify-center bg-black px-4 text-white">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-white/10 bg-neutral-950/75 p-8 text-center shadow-[0_24px_80px_-28px_rgba(0,0,0,0.8)] backdrop-blur-xl">
        <LogoMark className="h-7 w-auto text-[#d8e0e8]/85" />
        <span className="rounded-md border border-white/10 bg-white/5 px-2.5 py-0.5 font-mono text-[11px] tracking-widest text-neutral-400">
          404
        </span>
        <h1 className="text-xl font-medium tracking-tight text-neutral-100">
          Portrait Not Found
        </h1>
        <p className="text-sm leading-relaxed text-neutral-400">
          This Living ASCII portrait link doesn&apos;t exist or may have been
          removed.
        </p>
        <Link
          href="/"
          className="mt-2 inline-flex h-10 items-center justify-center rounded-lg bg-[#d8e0e8] px-4 text-sm font-medium text-neutral-950 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          Create a Living ASCII Portrait →
        </Link>
      </div>
    </main>
  );
}
