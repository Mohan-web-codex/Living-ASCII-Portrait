import Link from "next/link";
import { IconBrandGithub } from "@tabler/icons-react";

export function Navbar() {
  return (
    <header className="relative z-50 w-full border-b border-neutral-200 bg-white/85 dark:border-neutral-800/80 dark:bg-black/85">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-8">
        <Link
          href="/"
          className="inline-flex shrink-0 items-center gap-2 rounded-md py-1 text-neutral-950 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 dark:text-neutral-100 dark:focus-visible:ring-neutral-600"
        >
          <span
            aria-hidden="true"
            className="inline-flex items-center justify-center rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] leading-none text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
          >
            [::]
          </span>
          <span className="font-mono text-sm font-medium tracking-tight whitespace-nowrap sm:text-[15px]">
            Living ASCII
          </span>
        </Link>

        <nav
          aria-label="Developer links"
          className="flex min-w-0 items-center gap-2 text-xs text-neutral-500 sm:gap-3 sm:text-[13px] dark:text-neutral-400"
        >
          <p className="truncate whitespace-nowrap">
            <span className="hidden sm:inline">Developed </span>
            <span>by </span>
            <a
              href="https://github.com/Mohan-web-codex"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-4 transition-colors hover:text-black hover:decoration-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 dark:text-neutral-200 dark:decoration-neutral-700 dark:hover:text-white dark:hover:decoration-neutral-200 dark:focus-visible:ring-neutral-600"
            >
              Mohan-web-codex
            </a>
          </p>

          <a
            href="https://github.com/Mohan-web-codex/Living-ASCII-Portrait"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Living-ASCII-Portrait GitHub repository"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-100/80 px-2.5 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-200/70 hover:text-neutral-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 dark:border-neutral-800 dark:bg-neutral-900/90 dark:text-neutral-300 dark:hover:border-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-white dark:focus-visible:ring-neutral-600"
          >
            <IconBrandGithub className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Repo</span>
          </a>
        </nav>
      </div>
    </header>
  );
}
