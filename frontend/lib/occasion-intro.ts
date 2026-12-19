import type { LocalArtKind } from "@/components/AsciiArtPiece";

export interface OccasionIntroConfig {
  headline: string;
  compactHeadline: string;
  piece: string;
  fallbackKind: LocalArtKind;
  colors: [string, string, string];
  glowRgba: string;
  sparkleColors: [string, string, string];
  ctaLabel: string;
  dedicationNote: string | null;
}

function wrapShortPhrase(phrase: string, isMobile: boolean): string {
  const clean = phrase.trim().replace(/\s+/g, " ");
  if (!isMobile || clean.includes("\n") || clean.length <= 9) {
    return clean;
  }
  const words = clean.split(" ");
  if (words.length === 2) {
    return `${words[0]}\n${words[1]}`;
  }
  if (words.length >= 3) {
    const mid = Math.ceil(words.length / 2);
    return `${words.slice(0, mid).join(" ")}\n${words.slice(mid).join(" ")}`;
  }
  return clean;
}

function firstUpperToken(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ").toUpperCase();
  if (!cleaned) return "YOU";
  const first = cleaned.split(" ")[0];
  return first.slice(0, 14);
}

export function resolveOccasionIntro(
  occasion: string,
  recipientName: string,
  isMobile: boolean,
  customReason?: string | null,
): OccasionIntroConfig {
  const cleanOccasion = (occasion || "").trim();
  const cleanCustom = (customReason || "").trim();
  const combinedSource =
    cleanOccasion.toLowerCase() === "custom" && cleanCustom
      ? cleanCustom
      : `${cleanOccasion} ${cleanCustom}`.trim();
  const lower = combinedSource.toLowerCase();
  const nameUpper = firstUpperToken(recipientName);
  const shortCustom =
    cleanOccasion.toLowerCase() === "custom" &&
    cleanCustom.length > 0 &&
    cleanCustom.length <= 16;

  // 1. Birthday
  if (/(birthday|bday|\bborn\b)/i.test(lower)) {
    const compact = shortCustom ? cleanCustom.toUpperCase() : "HAPPY BIRTHDAY";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "birthday-cake",
      fallbackKind: "cake",
      colors: ["#ff6188", "#fc9867", "#ffd866"],
      glowRgba: "rgba(255, 118, 136, 0.22)",
      sparkleColors: ["#ff6188", "#ffd866", "#fdf9f3"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 2. Anniversary / Wedding
  if (/(anniversary|wedding|married)/i.test(lower)) {
    const compact = shortCustom
      ? cleanCustom.toUpperCase()
      : "HAPPY ANNIVERSARY";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "valentine-hearts",
      fallbackKind: "heart",
      colors: ["#f59e0b", "#fb7185", "#fde68a"],
      glowRgba: "rgba(251, 113, 133, 0.22)",
      sparkleColors: ["#f59e0b", "#fb7185", "#fde68a"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 3. Love / Romantic / Valentine / Proposal
  if (/(love|valentine|crush|bae|forever|heart|proposal|propose)/i.test(lower)) {
    const literalLoveYou = cleanOccasion.toLowerCase() === "love you";
    const compact = shortCustom
      ? cleanCustom.toUpperCase()
      : literalLoveYou
        ? "LOVE YOU"
        : "I LOVE YOU";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "heart-3d",
      fallbackKind: "heart",
      colors: ["#ff4d79", "#ff7597", "#ffb3c6"],
      glowRgba: "rgba(255, 77, 121, 0.24)",
      sparkleColors: ["#ff4d79", "#ffb3c6", "#fdf9f3"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 4. Congratulations / Graduation / Milestone
  if (/(congrat|graduat|proud|promo|\bwin\b|success)/i.test(lower)) {
    const compact = shortCustom ? cleanCustom.toUpperCase() : "CONGRATS!";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "rotating-star",
      fallbackKind: "stars",
      colors: ["#38bdf8", "#818cf8", "#fde047"],
      glowRgba: "rgba(56, 189, 248, 0.22)",
      sparkleColors: ["#38bdf8", "#fde047", "#ffffff"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 5. Diwali / Festival
  if (/(diwali|deepavali|festival)/i.test(lower)) {
    const compact = shortCustom ? cleanCustom.toUpperCase() : "HAPPY DIWALI";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "diwali-diyas",
      fallbackKind: "diyas",
      colors: ["#f97316", "#facc15", "#fef08a"],
      glowRgba: "rgba(249, 115, 22, 0.22)",
      sparkleColors: ["#f97316", "#facc15", "#fef08a"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 6. Christmas / Holiday
  if (/(christmas|xmas)/i.test(lower)) {
    const compact = shortCustom ? cleanCustom.toUpperCase() : "MERRY CHRISTMAS";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "christmas-tree",
      fallbackKind: "tree",
      colors: ["#22c55e", "#ef4444", "#fde08a"],
      glowRgba: "rgba(34, 197, 94, 0.20)",
      sparkleColors: ["#22c55e", "#ef4444", "#fde047"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 7. New Year
  if (/(new\s*year|2026|2027)/i.test(lower)) {
    const compact = shortCustom ? cleanCustom.toUpperCase() : "HAPPY NEW YEAR";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "new-year-countdown",
      fallbackKind: "stars",
      colors: ["#facc15", "#38bdf8", "#f472b6"],
      glowRgba: "rgba(250, 204, 21, 0.22)",
      sparkleColors: ["#facc15", "#38bdf8", "#f472b6"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 8. Thank You / Appreciation / Friendship
  if (/(thank|appreciat|friend|bestie|\bmiss\b)/i.test(lower)) {
    const isThank = /(thank|appreciat)/i.test(lower);
    const compact = shortCustom
      ? cleanCustom.toUpperCase()
      : isThank
        ? "THANK YOU"
        : "FOR YOU";
    return {
      headline: wrapShortPhrase(compact, isMobile),
      compactHeadline: compact,
      piece: "aurora-curtains",
      fallbackKind: "aurora",
      colors: ["#34d399", "#38bdf8", "#a7f3d0"],
      glowRgba: "rgba(52, 211, 153, 0.20)",
      sparkleColors: ["#34d399", "#a7f3d0", "#ffffff"],
      ctaLabel: "Continue to Portrait",
      dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
    };
  }

  // 9. Custom Note / Gift / Just For You / Default
  const compactFallback = shortCustom
    ? cleanCustom.toUpperCase()
    : `FOR ${nameUpper}`;
  return {
    headline: wrapShortPhrase(compactFallback, isMobile),
    compactHeadline: compactFallback,
    piece: "aurora-curtains",
    fallbackKind: "aurora",
    colors: ["#ffffff", "#d4d4d8", "#a1a1aa"],
    glowRgba: "rgba(216, 224, 232, 0.16)",
    sparkleColors: ["#ffffff", "#d8e0e8", "#a1a1aa"],
    ctaLabel: "Continue to Portrait",
    dedicationNote: !shortCustom && cleanCustom ? cleanCustom : null,
  };
}
