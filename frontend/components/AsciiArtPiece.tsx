"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type OccasionArtKind =
  | "cake"
  | "heart"
  | "twin-hearts"
  | "fireworks"
  | "fireflies"
  | "diya"
  | "tree"
  | "countdown-fireworks"
  | "aurora";

interface AsciiArtPieceProps {
  kind: OccasionArtKind;
  accentColor?: string;
  secondaryColor?: string;
  reducedMotion?: boolean;
  paused?: boolean;
  className?: string;
}

const COLS = 66;
const ROWS = 26;
const SHADE_RAMP = " .,:;-~=+*!?#%@08&$";
const FONT_STACK =
  '"SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace';

interface CellPlot {
  glyph: string;
  color: string;
  alpha: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function setCell(
  grid: Array<CellPlot | null>,
  r: number,
  c: number,
  glyph: string,
  color: string,
  alpha = 1,
) {
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS || glyph === " ") return;
  grid[r * COLS + c] = { glyph, color, alpha: clamp(alpha, 0, 1) };
}

function drawTextCenter(
  grid: Array<CellPlot | null>,
  row: number,
  text: string,
  color: string,
  alpha = 1,
  colorAt?: (idx: number, ch: string) => string,
) {
  const start = Math.floor((COLS - text.length) * 0.5);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== " ") {
      setCell(
        grid,
        row,
        start + i,
        ch,
        colorAt ? colorAt(i, ch) : color,
        alpha,
      );
    }
  }
}

/** 1. Birthday: Neat 2-tier sculpted ASCII birthday cake on pure #000000 (zero background wall noise) */
function drawCake(grid: Array<CellPlot | null>, t: number, reduced: boolean) {
  const candleCols = [21, 27, 33, 39, 45];
  const candleColors = ["#ff6188", "#38bdf8", "#a3e635", "#facc15", "#c084fc"];
  const flickerPhase = reduced ? 0 : t;

  // Delicate ambient micro-sparkles around the floating cake (sparse, zero wall clutter)
  for (let i = 0; i < 14; i++) {
    const px = Math.floor(hash01(i * 13.7 + 1.1) * COLS);
    const py = Math.floor(hash01(i * 29.3 + 2.7) * (ROWS - 2));
    // Keep strictly outside cake center silhouette
    if (px >= 12 && px <= 54 && py >= 4 && py <= 23) continue;
    const pulse = reduced
      ? 0.55
      : 0.25 + 0.75 * Math.pow(Math.max(0, Math.sin(t * 2.1 + i * 1.9)), 2);
    if (pulse > 0.35) {
      const sp = i % 3 === 0 ? "✦" : i % 2 === 0 ? "*" : "·";
      const spCol =
        i % 3 === 0 ? "#ffd866" : i % 2 === 0 ? "#ffb4c8" : "#fdf9f3";
      setCell(grid, py, px, sp, spCol, pulse * 0.85);
    }
  }

  // Rising smoke wisps & 5 flickering flames
  candleCols.forEach((cx, i) => {
    const sway = reduced ? 0 : Math.sin(flickerPhase * 5.2 + i * 1.7);
    const flare = reduced ? 0.8 : 0.65 + 0.35 * Math.sin(flickerPhase * 7.8 + i * 2.4);

    // Subtle rising smoke wisp above flame
    const wispDx = sway > 0.3 ? 1 : sway < -0.3 ? -1 : 0;
    const wispChar = (Math.floor(t * 3 + i) % 2 === 0) ? ")" : "(";
    setCell(grid, 1, cx + wispDx, "·", "#cbd5e1", 0.32 * flare);
    setCell(grid, 2, cx - wispDx, wispChar, "#e2e8f0", 0.48 * flare);

    // Teardrop candle flame: outer coral/amber parentheses + white-hot core
    setCell(grid, 3, cx, sway > 0.4 ? "/" : sway < -0.4 ? "\\" : "^", "#fff6d6", 0.95);
    setCell(grid, 4, cx - 1, "(", "#ff8c42", 0.88 * flare);
    setCell(grid, 4, cx, flare > 0.78 ? "♦" : "*", "#fffbeb", 1.0);
    setCell(grid, 4, cx + 1, ")", "#ff8c42", 0.88 * flare);
    setCell(grid, 5, cx, "|", "#fbbf24", 0.92);

    // Candle body (3 rows crisp)
    const cCol = candleColors[i];
    setCell(grid, 6, cx, "║", cCol, 0.98);
    setCell(grid, 7, cx, "║", "#fdf9f3", 0.88);
    setCell(grid, 8, cx, "║", cCol, 0.98);
  });

  // Top tier sculpting (rows 9..13)
  drawTextCenter(grid, 9, ".~*~.~*~.~*~.~*~.~*~.~*~.~*~.~*~.", "#fff3e0", 0.96);
  drawTextCenter(
    grid,
    10,
    "/  ~~~~   ~~~~   ~~~~   ~~~~   ~~~~  \\",
    "#ffd6e4",
    0.96,
    (idx, ch) => (ch === "~" ? "#ff9ec4" : idx === 0 || idx === 37 ? "#ffe8cc" : "#ffd6e4"),
  );
  drawTextCenter(
    grid,
    11,
    "|   (o)    (*)    (o)    (*)    (o)   |",
    "#ff85b3",
    0.95,
    (idx, ch) => {
      if (ch === "*") return "#fde047";
      if (ch === "o") return idx % 2 === 0 ? "#ff6188" : "#38bdf8";
      return "#f9a8d4";
    },
  );
  drawTextCenter(grid, 12, "|~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|", "#ff85b3", 0.92);
  drawTextCenter(
    grid,
    13,
    "|   •   +   •   ✦   •   ✦   •   +   • |",
    "#fde047",
    0.92,
    (_idx, ch) => (ch === "✦" ? "#ffffff" : ch === "+" ? "#38bdf8" : ch === "•" ? "#fb7185" : "#f9a8d4"),
  );

  // Lower tier sculpting (rows 14..19)
  drawTextCenter(grid, 14, ".===========================================.", "#fff3e0", 0.96);
  drawTextCenter(grid, 15, "/  ~~~   ~~~   ~~~   ~~~   ~~~   ~~~   ~~~   \\", "#ffd6e4", 0.95, (_idx, ch) =>
    ch === "~" ? "#ff7aa8" : "#ffe8cc",
  );
  drawTextCenter(
    grid,
    16,
    "|   ♥   H A P P Y   B I R T H D A Y   ♥    |",
    "#fdf9f3",
    0.98,
    (_idx, ch) => (ch === "♥" ? "#ff4d79" : ch === "|" ? "#f9a8d4" : "#fff7ed"),
  );
  drawTextCenter(grid, 17, "|~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|", "#ff6188", 0.90);
  drawTextCenter(
    grid,
    18,
    "|  (•)  *  (•)  *  (•)  ✦  (•)  *  (•)  *   |",
    "#ffd866",
    0.94,
    (_idx, ch) => (ch === "✦" ? "#ffffff" : ch === "*" ? "#38bdf8" : ch === "•" ? "#ff6188" : "#f9a8d4"),
  );
  drawTextCenter(grid, 19, "|____________________________________________|", "#f472b6", 0.92);

  // Clean silver-cream pedestal cake stand (rows 20..23)
  drawTextCenter(grid, 20, "\\______________________________________________/", "#e2e8f0", 0.88);
  drawTextCenter(grid, 21, "======", "#cbd5e1", 0.82);
  drawTextCenter(grid, 22, "||", "#94a3b8", 0.82);
  drawTextCenter(grid, 23, ".____________.", "#cbd5e1", 0.86);
}

/** Parametric 3D heart helper used cleanly for both 'heart' & 'twin-hearts' */
function renderShadedHeartAt(
  grid: Array<CellPlot | null>,
  centerCol: number,
  centerRow: number,
  halfW: number,
  halfH: number,
  t: number,
  reduced: boolean,
  palette: [string, string, string],
  phaseOffset = 0,
) {
  const pulse = reduced
    ? 1.0
    : 1.0 +
      Math.pow(Math.max(0, Math.sin(t * 2.7 + phaseOffset)), 4) * 0.085 +
      Math.sin(t * 1.4 + phaseOffset) * 0.025;
  const yaw = reduced ? 0 : Math.sin(t * 1.15 + phaseOffset) * 0.42;
  const cosY = Math.max(0.55, Math.cos(yaw));

  for (let py = -halfH; py <= halfH; py++) {
    const r = Math.round(centerRow + py);
    const y = (-py / halfH) * 1.18 / pulse;
    for (let px = -halfW; px <= halfW; px++) {
      const c = Math.round(centerCol + px);
      const xRaw = (px / halfW) * 1.32;
      const x = xRaw / cosY / pulse;
      const yy = y - 0.14;
      const f = Math.pow(x * x + yy * yy - 1.0, 3.0) - x * x * yy * yy * yy;
      if (f <= 0.0) {
        const edge = Math.min(1.0, Math.sqrt(Math.max(0, -f)) * 1.45);
        const light = 0.52 + 0.34 * (-xRaw * 0.65 + yy * 0.55);
        const val = clamp(edge * (0.45 + 0.65 * light), 0.16, 1.0);
        const idx = Math.min(
          SHADE_RAMP.length - 1,
          Math.max(2, Math.floor(val * (SHADE_RAMP.length - 1))),
        );
        const col = val > 0.78 ? palette[2] : val > 0.48 ? palette[1] : palette[0];
        setCell(grid, r, c, SHADE_RAMP[idx], col, 0.72 + val * 0.28);
      }
    }
  }
}

/** 2. Love You: 3D beating mathematically-shaded ASCII heart + gentle motes */
function drawHeart(grid: Array<CellPlot | null>, t: number, reduced: boolean) {
  renderShadedHeartAt(grid, COLS * 0.5, ROWS * 0.5 + 0.5, 22, 10, t, reduced, [
    "#e11d48",
    "#ff4d79",
    "#ffd1dc",
  ]);
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2 + (reduced ? 0 : t * 0.32);
    const rx = 25 + (i % 3) * 2;
    const ry = 10.5 + (i % 2) * 1.2;
    const c = Math.round(COLS * 0.5 + Math.cos(angle) * rx);
    const r = Math.round(ROWS * 0.5 + Math.sin(angle) * ry);
    const alpha = reduced ? 0.5 : 0.25 + 0.65 * Math.abs(Math.sin(t * 2.0 + i));
    setCell(grid, r, c, i % 4 === 0 ? "♥" : i % 2 === 0 ? "·" : "+", "#ffb3c6", alpha);
  }
}

/** 3. Anniversary: Twin interlocking / gently orbiting 3D ASCII hearts */
function drawTwinHearts(grid: Array<CellPlot | null>, t: number, reduced: boolean) {
  const orbit = reduced ? 0 : Math.sin(t * 1.1) * 1.6;
  renderShadedHeartAt(
    grid,
    COLS * 0.5 - 10 + orbit * 0.5,
    ROWS * 0.5 + 1.0,
    15,
    7.5,
    t,
    reduced,
    ["#e11d48", "#fb7185", "#fecdd3"],
    0,
  );
  renderShadedHeartAt(
    grid,
    COLS * 0.5 + 10 - orbit * 0.5,
    ROWS * 0.5 - 0.5,
    15,
    7.5,
    t,
    reduced,
    ["#d97706", "#f59e0b", "#fef08a"],
    1.1,
  );
  for (let i = 0; i < 12; i++) {
    const c = Math.round(8 + hash01(i * 19.1) * (COLS - 16));
    const r = Math.round(2 + hash01(i * 31.7) * (ROWS - 4));
    if (grid[r * COLS + c]) continue;
    const pulse = reduced ? 0.6 : 0.25 + 0.75 * Math.max(0, Math.sin(t * 2.4 + i));
    setCell(grid, r, c, i % 2 === 0 ? "✦" : "·", "#fde68a", pulse * 0.8);
  }
}

/** 4 & 8. Fireworks / Countdown Celebration Bursts */
function drawFireworks(
  grid: Array<CellPlot | null>,
  t: number,
  reduced: boolean,
  colors: [string, string, string],
) {
  const bursts = [
    { cx: 18, cy: 11, phase: 0.0, col: colors[0], rays: 14, maxR: 11 },
    { cx: 34, cy: 9, phase: 0.36, col: colors[1], rays: 16, maxR: 13 },
    { cx: 49, cy: 12, phase: 0.68, col: colors[2], rays: 14, maxR: 11 },
  ];

  bursts.forEach((b, bi) => {
    const age = reduced ? 0.62 : (t * 0.58 + b.phase) % 1.0;
    const radius = age * b.maxR;
    const fade = age < 0.72 ? 1.0 : 1.0 - (age - 0.72) / 0.28;
    const gravity = age * age * 3.2;

    if (age < 0.14) {
      setCell(grid, Math.round(b.cy + (0.14 - age) * 45), b.cx, "|", "#ffffff", 0.9);
      return;
    }

    for (let k = 0; k < b.rays; k++) {
      const ang = (k / b.rays) * Math.PI * 2 + bi * 0.4;
      const vx = Math.cos(ang) * radius * 1.45;
      const vy = Math.sin(ang) * radius * 0.68 + gravity;
      const cc = Math.round(b.cx + vx);
      const rr = Math.round(b.cy + vy);
      const tip = fade > 0.6 ? "✦" : fade > 0.3 ? "*" : "·";
      setCell(grid, rr, cc, tip, b.col, fade);
      // Trail behind spark
      const tc = Math.round(b.cx + vx * 0.68);
      const tr = Math.round(b.cy + vy * 0.68 - 0.3);
      setCell(grid, tr, tc, ":", b.col, fade * 0.58);
      const ic = Math.round(b.cx + vx * 0.38);
      const ir = Math.round(b.cy + vy * 0.38);
      setCell(grid, ir, ic, ".", "#ffffff", fade * 0.42);
    }
  });

  // Ground ambient confetti stars
  for (let i = 0; i < 16; i++) {
    const px = Math.floor(hash01(i * 11.1 + 3.0) * COLS);
    const py = Math.floor(hash01(i * 23.7 + 7.0) * ROWS);
    if (grid[py * COLS + px]) continue;
    const twinkle = reduced ? 0.5 : 0.25 + 0.7 * Math.max(0, Math.sin(t * 3.1 + i * 1.4));
    setCell(grid, py, px, i % 3 === 0 ? "✦" : "·", colors[i % 3], twinkle * 0.72);
  }
}

/** 5. Thank You: Symmetrical blooming lotus + orbiting fireflies */
function drawFireflies(grid: Array<CellPlot | null>, t: number, reduced: boolean) {
  const lotus = [
    "                ._.._.                ",
    "             .-~      ~-.             ",
    "          .-~  (  /\\  )  ~-.          ",
    "        .~    \\ \\/  \\/ /    ~.        ",
    "       |   \\\\  \\ \\  / /  //   |       ",
    "        \\   \\\\__\\/\\/\\/__//   /        ",
    "         ~-._______________.-~         ",
    "               ~~~~~~~~~               ",
  ];
  const baseRow = ROWS - lotus.length - 1;
  lotus.forEach((line, i) => {
    drawTextCenter(grid, baseRow + i, line, i < 4 ? "#a7f3d0" : "#34d399", 0.94);
  });

  for (let i = 0; i < 24; i++) {
    const ph = (reduced ? 0 : t * (0.45 + hash01(i * 3.1) * 0.35)) + i * 1.7;
    const cx = Math.round(COLS * 0.5 + Math.sin(ph * 0.8 + i) * 24);
    const cy = Math.round(2 + hash01(i * 17.3) * 14 + Math.cos(ph * 1.1) * 2.2);
    const glow = reduced ? 0.75 : 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(ph * 2.2), 2);
    const ch = glow > 0.8 ? "✦" : glow > 0.55 ? "*" : "·";
    const col = i % 3 === 0 ? "#fde047" : i % 2 === 0 ? "#6ee7b7" : "#38bdf8";
    setCell(grid, cy, cx, ch, col, glow);
  }
}

/** 6. Diwali: Ornate clay Diya lamp with tall warmly flickering saffron-gold flame */
function drawDiya(grid: Array<CellPlot | null>, t: number, reduced: boolean) {
  const f = reduced ? 0 : Math.sin(t * 6.5);
  const flare = reduced ? 0.85 : 0.7 + 0.3 * Math.sin(t * 9.0);
  const sway = f > 0.35 ? 1 : f < -0.35 ? -1 : 0;

  // Tall glowing flame
  drawTextCenter(grid, 3, sway > 0 ? " /\\" : sway < 0 ? "/\\ " : "/\\", "#fffbeb", 0.96);
  drawTextCenter(grid, 4, "(  )", "#fde047", 0.95 * flare);
  drawTextCenter(grid, 5, "( ** )", "#facc15", 0.98);
  drawTextCenter(grid, 6, "( 0@@0 )", "#f97316", 0.95, (_idx, ch) =>
    ch === "@" ? "#fffbeb" : ch === "0" ? "#fde047" : "#f97316",
  );
  drawTextCenter(grid, 7, "\\ @@ /", "#ea580c", 0.96, (_idx, ch) =>
    ch === "@" ? "#fef08a" : "#ea580c",
  );
  drawTextCenter(grid, 8, "\\||/", "#facc15", 0.92);

  // Sculpted terracotta oil lamp bowl
  drawTextCenter(grid, 9, ".~~~~~~~~~~~~~~~~~~~~~~~~~~~.", "#fbbf24", 0.95);
  drawTextCenter(grid, 10, "/   ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~   \\", "#f59e0b", 0.95);
  drawTextCenter(grid, 11, "(    (o)   (o)   (✦)   (o)   (o)    )", "#ea580c", 0.92, (_idx, ch) =>
    ch === "✦" ? "#fef08a" : ch === "o" ? "#fbbf24" : "#f97316",
  );
  drawTextCenter(grid, 12, "\\~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~/", "#c2410c", 0.92);
  drawTextCenter(grid, 13, "\\__________________________/", "#9a3412", 0.92);
  drawTextCenter(grid, 14, ".____________.", "#b45309", 0.88);
  drawTextCenter(grid, 16, "·   *   ✦   *   ✦   *   ·", "#fde047", 0.72 * flare);

  // Delicate rangoli sparkle halo
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + (reduced ? 0 : t * 0.25);
    const px = Math.round(COLS * 0.5 + Math.cos(a) * 23);
    const py = Math.round(11 + Math.sin(a) * 8);
    if (grid[py * COLS + px]) continue;
    setCell(grid, py, px, i % 2 === 0 ? "✦" : "·", i % 2 === 0 ? "#facc15" : "#fb923c", 0.55);
  }
}

/** 7. Merry Christmas: Layered pine tree, star crown, ornaments, and falling snow */
function drawTree(grid: Array<CellPlot | null>, t: number, reduced: boolean) {
  const starPulse = reduced ? 0.95 : 0.7 + 0.3 * Math.sin(t * 4.0);
  drawTextCenter(grid, 1, "✦", "#fef08a", starPulse);
  drawTextCenter(grid, 2, "/\\", "#fde047", 0.96);

  const layers = [
    "/*\\",
    "/•~+~*\\",
    "/~*~o~*~\\",
    "/+~•~*~~~*~o\\",
    "/~~~~~~~~~~~~~~~\\",
    "/~o~*~~~+~~~•~~~*~\\",
    "/~~~~~~~~~~~~~~~~~~~~~\\",
    "/*~~~o~~~✦~~~•~~~*~~~o~\\",
    "/~~~~~~~~~~~~~~~~~~~~~~~~~~~\\",
    "/~•~~~*~~~o~~~+~~~*~~~o~~~•~\\",
    "/_____________________________\\",
  ];
  layers.forEach((line, i) => {
    const row = 3 + i;
    drawTextCenter(grid, row, line, "#22c55e", 0.96, (idx, ch) => {
      if (ch === "•") return "#ef4444";
      if (ch === "o") return "#38bdf8";
      if (ch === "*" || ch === "✦") {
        const blink = reduced ? 1 : Math.sin(t * 4.2 + idx + i) > -0.2 ? 1 : 0.45;
        return blink > 0.7 ? "#fde047" : "#f59e0b";
      }
      if (ch === "+") return "#f472b6";
      return i % 2 === 0 ? "#4ade80" : "#22c55e";
    });
  });

  drawTextCenter(grid, 14, "|===|", "#a16207", 0.92);
  drawTextCenter(grid, 15, "|===|", "#854d0e", 0.92);
  drawTextCenter(grid, 17, "[===]    [===]    [===]", "#e2e8f0", 0.85, (idx) =>
    idx < 6 ? "#ef4444" : idx < 15 ? "#facc15" : "#38bdf8",
  );

  // Soft snow drift outside tree silhouette
  for (let i = 0; i < 20; i++) {
    const fall = reduced ? 0 : t * (2.2 + hash01(i * 5.7) * 1.8);
    const px = Math.floor(hash01(i * 19.3 + 2.0) * COLS);
    const py = Math.floor((hash01(i * 41.1) * ROWS + fall) % ROWS);
    if (!grid[py * COLS + px]) {
      setCell(grid, py, px, i % 3 === 0 ? "*" : "·", "#e2e8f0", 0.52);
    }
  }
}

/** 9. Aurora / Custom / Default: Silky flowing ASCII aurora borealis ribbon */
function drawAurora(
  grid: Array<CellPlot | null>,
  t: number,
  reduced: boolean,
  colors: [string, string, string],
) {
  const phase = reduced ? 1.2 : t * 1.35;
  for (let c = 2; c < COLS - 2; c++) {
    const wave1 = Math.sin(c * 0.12 + phase) * 3.4 + Math.cos(c * 0.06 - phase * 0.7) * 2.2;
    const wave2 = Math.cos(c * 0.10 - phase * 0.9 + 1.4) * 2.8;
    const center1 = ROWS * 0.44 + wave1;
    const center2 = ROWS * 0.58 + wave2;
    for (let r = 1; r < ROWS - 1; r++) {
      const d1 = Math.abs(r - center1);
      const d2 = Math.abs(r - center2);
      const inten = Math.max(Math.exp(-(d1 * d1) / 8.5), Math.exp(-(d2 * d2) / 6.5) * 0.78);
      if (inten > 0.14) {
        const idx = Math.min(
          SHADE_RAMP.length - 1,
          Math.max(1, Math.floor(inten * (SHADE_RAMP.length - 1))),
        );
        const col = inten > 0.76 ? colors[0] : inten > 0.45 ? colors[1] : colors[2];
        setCell(grid, r, c, SHADE_RAMP[idx], col, clamp(inten * 1.05, 0.15, 0.98));
      }
    }
  }
}

export function AsciiArtPiece({
  kind,
  accentColor = "#ff6188",
  secondaryColor = "#ffd866",
  reducedMotion = false,
  paused = false,
  className,
}: AsciiArtPieceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) {
      wakeRef.current?.();
    }
  }, [paused]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let active = true;
    let rafId = 0;
    let vw = 600;
    let vh = 280;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      vw = Math.max(220, rect.width || 600);
      vh = Math.max(150, rect.height || 280);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let startTime = performance.now();
    let hiddenAt = 0;
    const grid = new Array<CellPlot | null>(COLS * ROWS);

    const renderFrame = (now: number) => {
      rafId = 0;
      if (!active || document.hidden || pausedRef.current) return;
      const t = (now - startTime) * 0.001;

      grid.fill(null);
      switch (kind) {
        case "cake":
          drawCake(grid, t, reducedMotion);
          break;
        case "heart":
          drawHeart(grid, t, reducedMotion);
          break;
        case "twin-hearts":
          drawTwinHearts(grid, t, reducedMotion);
          break;
        case "fireworks":
          drawFireworks(grid, t, reducedMotion, ["#38bdf8", "#818cf8", "#fde047"]);
          break;
        case "countdown-fireworks":
          drawFireworks(grid, t, reducedMotion, ["#facc15", "#38bdf8", "#f472b6"]);
          break;
        case "fireflies":
          drawFireflies(grid, t, reducedMotion);
          break;
        case "diya":
          drawDiya(grid, t, reducedMotion);
          break;
        case "tree":
          drawTree(grid, t, reducedMotion);
          break;
        case "aurora":
        default:
          drawAurora(grid, t, reducedMotion, ["#ffffff", accentColor, secondaryColor]);
          break;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);

      const cellW = Math.min((vw * 0.94) / COLS, ((vh * 0.94) / ROWS) * 0.62);
      const cellH = cellW / 0.60;
      const gridW = cellW * COLS;
      const gridH = cellH * ROWS;
      const ox = (vw - gridW) * 0.5 + cellW * 0.5;
      const oy = (vh - gridH) * 0.5 + cellH * 0.5;
      const fontSize = Math.max(6.2, cellH * 0.92);

      ctx.font = `600 ${fontSize.toFixed(2)}px ${FONT_STACK}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < ROWS; r++) {
        const py = Math.round((oy + r * cellH) * dpr) / dpr;
        for (let c = 0; c < COLS; c++) {
          const cell = grid[r * COLS + c];
          if (!cell) continue;
          const px = Math.round((ox + c * cellW) * dpr) / dpr;
          ctx.globalAlpha = cell.alpha;
          ctx.fillStyle = cell.color;
          ctx.fillText(cell.glyph, px, py);
        }
      }
      ctx.globalAlpha = 1;

      if (!reducedMotion && !document.hidden && !pausedRef.current) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    wakeRef.current = () => {
      if (active && !rafId && !document.hidden && !pausedRef.current) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAt = performance.now();
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        if (hiddenAt > 0) {
          startTime += performance.now() - hiddenAt;
          hiddenAt = 0;
        }
        if (active && !rafId) {
          rafId = requestAnimationFrame(renderFrame);
        }
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    rafId = requestAnimationFrame(renderFrame);

    return () => {
      active = false;
      wakeRef.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [accentColor, kind, reducedMotion, secondaryColor]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-testid="ascii-art-piece"
      data-art-kind={kind}
      className={cn(
        "relative flex h-[clamp(205px,39dvh,295px)] w-[min(92vw,700px)] items-center justify-center overflow-hidden select-none sm:h-[clamp(255px,44dvh,360px)]",
        className,
      )}
    >
      <canvas ref={canvasRef} className="block" />
    </div>
  );
}
