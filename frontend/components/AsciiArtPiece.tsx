"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type LocalArtKind =
  | "cake"
  | "heart"
  | "stars"
  | "aurora"
  | "diyas"
  | "tree";

interface AsciiArtPieceProps {
  piece: string;
  fallbackKind: LocalArtKind;
  accentColor?: string;
  secondaryColor?: string;
  reducedMotion?: boolean;
  className?: string;
}

const PIECE_DIMS: Record<string, { cols: number; rows: number }> = {
  "birthday-cake": { cols: 80, rows: 36 },
  "heart-3d": { cols: 64, rows: 30 },
  "valentine-hearts": { cols: 80, rows: 32 },
  "rotating-star": { cols: 56, rows: 30 },
  fireworks: { cols: 96, rows: 34 },
  "diwali-diyas": { cols: 96, rows: 38 },
  "christmas-tree": { cols: 80, rows: 38 },
  "new-year-countdown": { cols: 100, rows: 34 },
  "aurora-curtains": { cols: 100, rows: 34 },
};

const CAKE_FLAMES = [
  "       (   )     (   )     (   )     (   )       ",
  "        ) (       ) (       ) (       ) (        ",
  "       ( * )     ( * )     ( * )     ( * )       ",
];

function renderCakeFrame(tick: number): string {
  const f1 = CAKE_FLAMES[tick % CAKE_FLAMES.length];
  const f2 = CAKE_FLAMES[(tick + 1) % CAKE_FLAMES.length];
  const s1 = tick % 2 === 0 ? "*" : "+";
  const s2 = tick % 2 === 0 ? "·" : "*";
  const smoke = tick % 2 === 0 ? "  ~       ~       ~       ~   " : "   ~       ~       ~       ~  ";
  return [
    `   ${s1}           ${s2}                  ${s2}           ${s1}   `,
    `             ${smoke}             `,
    `             ${f1}             `,
    `             ${f2}             `,
    "              ||||      ||||      ||||      ||||              ",
    "              ||||      ||||      ||||      ||||              ",
    "              ||||      ||||      ||||      ||||              ",
    "        .==========================================.        ",
    "       /  ~~~   ~~~   ~~~   ~~~   ~~~   ~~~   ~~~   \\       ",
    "      |  (o) (o) (o) (o) (o) (o) (o) (o) (o) (o) (o)  |      ",
    "      |~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|      ",
    "      |  +  *  +  *  +  *  +  *  +  *  +  *  +  *  +  |      ",
    "   .====================================================.   ",
    "  /  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~  \\  ",
    " |   ( )   ( )   ( )   ( )   ( )   ( )   ( )   ( )   ( )   | ",
    " |~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~| ",
    ` |  ${s1}   @   ${s2}   @   ${s1}   @   ${s2}   @   ${s1}   @   ${s2}   @   ${s1}  | `,
    " |_________________________________________________________| ",
    "  \\_______________________________________________________/  ",
  ].join("\n");
}

function renderHeartFrame(tick: number, reduced: boolean): string {
  const W = 54;
  const H = 22;
  const pulse = reduced ? 1.0 : 1.0 + Math.sin(tick * 0.45) * 0.065;
  const rot = reduced ? 0 : Math.sin(tick * 0.16) * 0.35;
  const ramp = " .:-=+*#%@";
  const rows: string[] = [];
  const cosR = Math.cos(rot);

  for (let py = 0; py < H; py++) {
    let line = "";
    const y = (1.0 - (py / (H - 1)) * 2.0) * 1.18;
    for (let px = 0; px < W; px++) {
      const xRaw = ((px / (W - 1)) * 2.0 - 1.0) * 1.32;
      const x = xRaw / Math.max(0.45, Math.abs(cosR)) / pulse;
      const yy = (y - 0.12) / pulse;
      const f = Math.pow(x * x + yy * yy - 1.0, 3.0) - x * x * yy * yy * yy;
      if (f <= 0.0) {
        const edge = Math.min(1.0, Math.sqrt(Math.max(0, -f)) * 1.45);
        const shade = Math.max(0.18, Math.min(1.0, edge * (0.72 + 0.28 * (0.4 - xRaw * 0.4 + yy * 0.4))));
        const idx = Math.min(ramp.length - 1, Math.max(1, Math.floor(shade * (ramp.length - 1))));
        line += ramp[idx];
      } else {
        const spark = !reduced && ((px * 17 + py * 31 + tick * 7) % 197 === 0);
        line += spark ? "·" : " ";
      }
    }
    rows.push(line);
  }
  return rows.join("\n");
}

function renderStarsFrame(tick: number, reduced: boolean): string {
  const W = 56;
  const H = 20;
  const t = reduced ? 0 : tick * 0.22;
  const chars = " ·.+*#✦@";
  const out: string[] = [];
  for (let r = 0; r < H; r++) {
    const dy = (r - H * 0.5) * 1.9;
    let line = "";
    for (let c = 0; c < W; c++) {
      const dx = c - W * 0.5;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const rays = Math.pow(Math.abs(Math.cos(ang * 2.5 + t)), 6) * Math.exp(-dist * 0.09);
      const core = Math.exp(-dist * 0.19);
      const tw = !reduced && ((c * 13 + r * 29 + tick * 5) % 89 === 0) ? 0.55 : 0;
      const v = Math.min(1, core + rays * 0.9 + tw);
      const idx = Math.floor(v * (chars.length - 1));
      line += chars[idx];
    }
    out.push(line);
  }
  return out.join("\n");
}

function renderAuroraFrame(tick: number, reduced: boolean): string {
  const W = 58;
  const H = 20;
  const t = reduced ? 0 : tick * 0.24;
  const shades = " .,:;~=+*%#";
  const out: string[] = [];
  for (let r = 0; r < H; r++) {
    let line = "";
    for (let c = 0; c < W; c++) {
      const rib1 = Math.sin(c * 0.16 + t) * 3.5 + H * 0.36;
      const rib2 = Math.cos(c * 0.12 - t * 0.8) * 3.0 + H * 0.58;
      const d = Math.min(Math.abs(r - rib1), Math.abs(r - rib2));
      const v = Math.exp(-(d * d) / 6.2);
      const star = d > 4 && ((c * 19 + r * 37) % 97 === 0) ? 0.25 : 0;
      const idx = Math.min(shades.length - 1, Math.floor((v + star) * (shades.length - 1)));
      line += shades[idx];
    }
    out.push(line);
  }
  return out.join("\n");
}

function renderDiyasFrame(tick: number): string {
  const f = tick % 2 === 0 ? " (^) " : " )^( ";
  const sp = tick % 2 === 0 ? "*   ·   *" : "·   *   ·";
  return [
    `            ${sp}       ${sp}            `,
    "",
    `         ${f}           ${f}           ${f}         `,
    "          )|(             )|(             )|(          ",
    "       .-------.       .-------.       .-------.       ",
    "      ( ~~~~~~~ )     ( ~~~~~~~ )     ( ~~~~~~~ )      ",
    "       \\_______/       \\_______/       \\_______/       ",
    "    ===============================================    ",
    "    *  o  *  o  *  o  *  o  *  o  *  o  *  o  *  o     ",
  ].join("\n");
}

function renderTreeFrame(tick: number): string {
  const st = tick % 2 === 0 ? "*" : "+";
  const b1 = tick % 2 === 0 ? "o" : "*";
  const b2 = tick % 2 === 0 ? "*" : "o";
  return [
    `                        ${st}                        `,
    "                       /|\\                       ",
    `                      /${b1} ${b2}\\                      `,
    "                     /~~~~~\\                     ",
    `                    /${b2}  *  ${b1}\\                    `,
    "                   /~~~~~~~~~\\                   ",
    `                  /${b1}   ${b2}   ${b1}\\                  `,
    "                 /~~~~~~~~~~~~~\\                 ",
    `                /${b2}  *  ${b1}  *  ${b2}\\                `,
    "               /_________________\\               ",
    "                       | |                       ",
    "                       |_|                       ",
    "            [===]     [===]     [===]            ",
  ].join("\n");
}

function LocalAnimatedAsciiArt({
  kind,
  accentColor,
  secondaryColor,
  reducedMotion,
  boxSize,
}: {
  kind: LocalArtKind;
  accentColor: string;
  secondaryColor: string;
  reducedMotion: boolean;
  boxSize: { w: number; h: number };
}) {
  const [frameTick, setFrameTick] = useState(0);

  useEffect(() => {
    if (reducedMotion) return;
    const id = window.setInterval(() => {
      setFrameTick((t) => (t + 1) % 240);
    }, 125);
    return () => window.clearInterval(id);
  }, [reducedMotion]);

  const text = useMemo(() => {
    switch (kind) {
      case "cake":
        return renderCakeFrame(frameTick);
      case "heart":
        return renderHeartFrame(frameTick, reducedMotion);
      case "diyas":
        return renderDiyasFrame(frameTick);
      case "tree":
        return renderTreeFrame(frameTick);
      case "stars":
        return renderStarsFrame(frameTick, reducedMotion);
      case "aurora":
      default:
        return renderAuroraFrame(frameTick, reducedMotion);
    }
  }, [frameTick, kind, reducedMotion]);

  const lines = text.split("\n");
  const cols = Math.max(24, ...lines.map((l) => l.length));
  const rows = Math.max(8, lines.length);
  const fontPx = Math.max(
    5.5,
    Math.min(13.5, Math.min(boxSize.w / (cols * 0.63), boxSize.h / (rows * 1.12))),
  );

  return (
    <pre
      aria-hidden="true"
      data-ascii-source="local-fallback"
      style={{
        fontSize: `${fontPx.toFixed(1)}px`,
        lineHeight: 1.08,
        backgroundImage: `linear-gradient(135deg, ${accentColor}, ${secondaryColor})`,
        WebkitBackgroundClip: "text",
        color: "transparent",
      }}
      className="m-0 font-mono whitespace-pre select-none"
    >
      {text}
    </pre>
  );
}

const ASCII_MAGIC_SRC = "https://www.ascii-magic.com/ascii/ascii.js";
let asciiMagicPromise: Promise<boolean> | null = null;

function ensureAsciiMagicLoaded(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.customElements?.get("ascii-art")) return Promise.resolve(true);
  if (asciiMagicPromise) return asciiMagicPromise;

  asciiMagicPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${ASCII_MAGIC_SRC}"]`,
    );
    const finish = () => {
      if (!window.customElements) {
        resolve(false);
        return;
      }
      const timeoutId = window.setTimeout(() => resolve(false), 2400);
      window.customElements
        .whenDefined("ascii-art")
        .then(() => {
          window.clearTimeout(timeoutId);
          resolve(true);
        })
        .catch(() => {
          window.clearTimeout(timeoutId);
          resolve(false);
        });
    };

    if (existing) {
      finish();
      return;
    }

    const script = document.createElement("script");
    script.src = ASCII_MAGIC_SRC;
    script.type = "module";
    script.crossOrigin = "anonymous";
    script.async = true;
    script.onload = finish;
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return asciiMagicPromise;
}

export function warmupAsciiMagic(): void {
  void ensureAsciiMagicLoaded();
}

export function AsciiArtPiece({
  piece,
  fallbackKind,
  accentColor = "#ff6188",
  secondaryColor = "#ffd866",
  reducedMotion = false,
  className,
}: AsciiArtPieceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLElement>(null);

  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>(() =>
    typeof window !== "undefined"
      ? {
          w: Math.round(Math.min(window.innerWidth * 0.92, 760)),
          h: Math.round(Math.min(window.innerHeight * 0.54, 460)),
        }
      : { w: 640, h: 360 },
  );
  const boxSizeRef = useRef(boxSize);
  const [useFallback, setUseFallback] = useState(false);
  const [externalReady, setExternalReady] = useState(false);
  const [fitScale, setFitScale] = useState(1);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        const next = { w: rect.width, h: rect.height };
        boxSizeRef.current = next;
        setBoxSize(next);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let settled = false;
    let pollTimer: number | null = null;
    let fallbackTimeout: number | null = null;

    const computeScale = (rawW: number, rawH: number) => {
      const b = boxSizeRef.current;
      const nextScale = Math.min(
        1,
        (b.w * 0.94) / Math.max(1, rawW),
        (b.h * 0.94) / Math.max(1, rawH),
      );
      if (Number.isFinite(nextScale) && nextScale > 0.2) {
        setFitScale(nextScale);
      }
    };

    const inspectExternalArt = () => {
      if (cancelled) return;
      const node = artRef.current;
      const shadow = node?.shadowRoot;
      const canvas = shadow?.querySelector("canvas");
      const pre = shadow?.querySelector("pre");
      const rawText = pre?.textContent ?? "";

      if (rawText.startsWith("ascii-art: no piece")) {
        settled = true;
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        setUseFallback(true);
        return;
      }

      if (canvas && canvas.width > 0 && canvas.height > 0) {
        settled = true;
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        setExternalReady(true);
        const cw =
          parseFloat(canvas.style.width || "") ||
          canvas.clientWidth ||
          node?.clientWidth ||
          1;
        const ch =
          parseFloat(canvas.style.height || "") ||
          canvas.clientHeight ||
          node?.clientHeight ||
          1;
        computeScale(cw, ch);
        return;
      }

      const nonEmptyLines = rawText
        .split("\n")
        .filter((l) => l.trim().length > 0).length;
      if (pre && nonEmptyLines >= 6) {
        settled = true;
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        setExternalReady(true);
        const preW = pre.scrollWidth || node?.clientWidth || 1;
        const preH = pre.scrollHeight || node?.clientHeight || 1;
        computeScale(preW, preH);
      }
    };

    void ensureAsciiMagicLoaded().then((ok) => {
      if (!cancelled && !ok && !settled) {
        settled = true;
        setUseFallback(true);
      }
    });

    pollTimer = window.setInterval(inspectExternalArt, 120);
    // Keep trying external <ascii-art> up to 4.5s; show local animated fallback from 1.9s if still downloading
    const softFallbackTimeout = window.setTimeout(() => {
      if (!cancelled && !settled) {
        setUseFallback(true);
      }
    }, 1900);
    fallbackTimeout = window.setTimeout(() => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    }, 5200);

    return () => {
      cancelled = true;
      window.clearTimeout(softFallbackTimeout);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (fallbackTimeout !== null) window.clearTimeout(fallbackTimeout);
    };
  }, [piece]);

  useEffect(() => {
    if (!externalReady) return;
    const node = artRef.current;
    const shadow = node?.shadowRoot;
    const canvas = shadow?.querySelector("canvas");
    const pre = shadow?.querySelector("pre");
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      const cw =
        parseFloat(canvas.style.width || "") ||
        canvas.clientWidth ||
        node?.clientWidth ||
        1;
      const ch =
        parseFloat(canvas.style.height || "") ||
        canvas.clientHeight ||
        node?.clientHeight ||
        1;
      const nextScale = Math.min(
        1,
        (boxSize.w * 0.94) / Math.max(1, cw),
        (boxSize.h * 0.94) / Math.max(1, ch),
      );
      if (Number.isFinite(nextScale) && nextScale > 0.2) {
        setFitScale(nextScale);
      }
    } else if (pre) {
      const preW = pre.scrollWidth || node?.clientWidth || 1;
      const preH = pre.scrollHeight || node?.clientHeight || 1;
      const nextScale = Math.min(
        1,
        (boxSize.w * 0.94) / Math.max(1, preW),
        (boxSize.h * 0.94) / Math.max(1, preH),
      );
      if (Number.isFinite(nextScale) && nextScale > 0.2) {
        setFitScale(nextScale);
      }
    }
  }, [boxSize.h, boxSize.w, externalReady]);

  const dims = PIECE_DIMS[piece] ?? { cols: 88, rows: 34 };
  const fontPx = Math.max(
    4.0,
    Math.min(
      12.8,
      Math.floor(
        Math.min(boxSize.w / (dims.cols * 0.62), boxSize.h / dims.rows) * 10,
      ) / 10,
    ),
  );

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-testid="ascii-art-piece"
      data-piece={piece}
      data-ascii-source={
        externalReady
          ? "ascii-magic"
          : useFallback
            ? "local-fallback"
            : "loading"
      }
      className={cn(
        "relative flex h-[min(54dvh,460px)] w-[min(92vw,760px)] items-center justify-center overflow-hidden select-none",
        className,
      )}
    >
      {!externalReady && useFallback && (
        <LocalAnimatedAsciiArt
          kind={fallbackKind}
          accentColor={accentColor}
          secondaryColor={secondaryColor}
          reducedMotion={reducedMotion}
          boxSize={boxSize}
        />
      )}
      <div
        style={{
          transform: `scale(${fitScale.toFixed(3)})`,
          transformOrigin: "center center",
        }}
        className={`flex items-center justify-center transition-opacity duration-300 ${
          externalReady
            ? "relative opacity-100"
            : "pointer-events-none absolute inset-0 opacity-0"
        }`}
      >
        <ascii-art
          ref={artRef}
          piece={piece}
          bg="transparent"
          size={fontPx}
          still={reducedMotion ? "" : undefined}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
