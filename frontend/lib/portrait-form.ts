export const MAX_NAME_LENGTH = 50;
export const MAX_CUSTOM_WORDS = 20;
export const MAX_SLUG_NAME_LENGTH = 16;

const RESERVED_SLUGS = new Set([
  "api",
  "p",
  "icon",
  "icon.svg",
  "favicon",
  "favicon.ico",
  "logo-mark.svg",
  "robots",
  "robots.txt",
  "sitemap",
  "sitemap.xml",
  "_next",
  "next",
  "health",
]);

const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "avif",
  "heic",
  "heif",
  "bmp",
  "svg",
]);

/**
 * Counts whitespace-delimited words using trimmed splitting.
 */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Enforces a hard upper bound on whitespace-delimited words while preserving
 * natural typing at the word boundary and cleanly truncating oversized pastes.
 */
export function clampToMaxWords(
  nextValue: string,
  previousValue: string,
  maxWords: number = MAX_CUSTOM_WORDS,
): string {
  const matches = Array.from(nextValue.matchAll(/\S+/g));
  if (matches.length <= maxWords) {
    return nextValue;
  }

  const prevCount = countWords(previousValue);
  const crossedSingleWordAtEnd =
    prevCount === maxWords &&
    matches.length - prevCount === 1 &&
    nextValue.startsWith(previousValue) &&
    typeof matches[maxWords].index === "number";

  if (crossedSingleWordAtEnd) {
    return nextValue.slice(0, matches[maxWords].index);
  }

  const lastAllowedMatch = matches[maxWords - 1];
  const endIndex = (lastAllowedMatch.index ?? 0) + lastAllowedMatch[0].length;
  return nextValue.slice(0, endIndex);
}

/**
 * Generates a URL-safe slug fragment from the recipient or portrait name.
 */
export function slugifyName(name: string): string {
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_NAME_LENGTH)
    .replace(/^-+|-+$/g, "");

  if (!normalized || RESERVED_SLUGS.has(normalized)) {
    return "portrait";
  }
  return normalized;
}

/**
 * Generates a short 3-character alphanumeric suffix matching crisp /{name}-{id} slugs.
 */
export function createSlugSuffix(): string {
  const alphabet = "0123456789abcdefghjkmnpqrstuvwxyz";
  let result = "";
  for (let i = 0; i < 3; i++) {
    result += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return result;
}

/**
 * Validates that a File is an image by MIME type or fallback extension
 * (handles browsers that omit MIME types on formats such as HEIC).
 */
export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith("image/")) {
    return true;
  }
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return SUPPORTED_IMAGE_EXTENSIONS.has(extension);
}

/**
 * Formats byte size cleanly for the compact selected-image preview badge.
 */
export function formatCompactFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
