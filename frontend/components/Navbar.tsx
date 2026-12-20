import Link from "next/link";
import { IconBrandGithub } from "@tabler/icons-react";

/** Geometric slanted-facet M monogram matching public/logo-mark.svg. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 208 134"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <polygon points="36,0 102,0 1,134 0,134 0,44" />
      <polygon points="139,0 206,0 104,134 42,134 42,93 103,13 103,47" />
      <polygon points="208,13 208,134 144,134 144,96" />
    </svg>
  );
}

export function Navbar() {
  return (
    <header className="relative z-50 w-full border-b border-white/10 bg-black/55 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-8">
        <Link
          href="/"
          className="inline-flex shrink-0 items-center gap-2.5 rounded-md py-1 text-neutral-100 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <LogoMark className="h-6 w-auto text-[#d8e0e8]" />
          <span className="font-mono text-sm font-medium tracking-tight text-white whitespace-nowrap sm:text-[15px]">
            Living ASCII
          </span>
        </Link>

        <nav
          aria-label="Developer links"
          className="flex min-w-0 items-center gap-2 text-xs text-neutral-300 sm:gap-3 sm:text-[13px]"
        >
          <p className="truncate whitespace-nowrap">
            <span className="hidden sm:inline">Developed </span>
            <span>by </span>
            <a
              href="https://github.com/Mohan-web-codex"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm font-medium text-white underline decoration-white/30 underline-offset-4 transition-colors hover:text-[#a5d8ff] hover:decoration-[#a5d8ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              Mohan-web-codex
            </a>
          </p>

          <a
            href="https://github.com/Mohan-web-codex/Living-ASCII-Portrait"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Living-ASCII-Portrait GitHub repository"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-neutral-200 transition-colors hover:border-white/30 hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <IconBrandGithub className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Repo</span>
          </a>
        </nav>
      </div>
    </header>
  );
}
