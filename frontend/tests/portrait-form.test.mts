import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampToMaxWords,
  countWords,
  createSlugSuffix,
  formatCompactFileSize,
  isSupportedImageFile,
  MAX_CUSTOM_WORDS,
  MAX_SLUG_NAME_LENGTH,
  slugifyName,
} from "../lib/portrait-form.ts";

describe("portrait-form helpers", () => {
  it("counts trimmed whitespace-delimited words accurately", () => {
    assert.equal(countWords(""), 0);
    assert.equal(countWords("   \n\t  "), 0);
    assert.equal(countWords("Happy birthday friend"), 3);
    assert.equal(countWords("  two   words  "), 2);
  });

  it("clamps text cleanly at MAX_CUSTOM_WORDS", () => {
    const twenty = Array.from({ length: MAX_CUSTOM_WORDS }, (_, i) => `w${i + 1}`).join(" ");
    assert.equal(clampToMaxWords(twenty, "", MAX_CUSTOM_WORDS), twenty);
    assert.equal(clampToMaxWords(`${twenty} extra`, twenty, MAX_CUSTOM_WORDS), `${twenty} `);
    assert.equal(
      countWords(clampToMaxWords(`${twenty} extra1 extra2`, "", MAX_CUSTOM_WORDS)),
      MAX_CUSTOM_WORDS,
    );
  });

  it("slugifies accented, emoji, long, and reserved names safely", () => {
    assert.equal(slugifyName("Ananya"), "ananya");
    assert.equal(slugifyName("José Núñez"), "jose-nunez");
    assert.equal(slugifyName("🎉✨!!!"), "portrait");
    assert.equal(slugifyName("   "), "portrait");
    assert.equal(slugifyName("api"), "portrait");
    assert.equal(slugifyName("robots.txt"), "robots-txt");
    assert.equal(slugifyName("health"), "portrait");
    const truncated = slugifyName("Prithika Chandrasekaran");
    assert.ok(truncated.length <= MAX_SLUG_NAME_LENGTH);
    assert.equal(truncated, "prithika-chandra");
  });

  it("generates crisp 3-character slug suffixes", () => {
    for (let i = 0; i < 20; i++) {
      assert.match(createSlugSuffix(), /^[0-9a-hjkmnpqrstuvwxyz]{3}$/);
    }
  });

  it("validates image files by MIME type or extension fallback", () => {
    assert.equal(isSupportedImageFile(new File(["x"], "a.bin", { type: "image/png" })), true);
    assert.equal(isSupportedImageFile(new File(["x"], "photo.heic", { type: "" })), true);
    assert.equal(isSupportedImageFile(new File(["x"], "vector.SVG", { type: "" })), true);
    assert.equal(isSupportedImageFile(new File(["x"], "notes.txt", { type: "text/plain" })), false);
    assert.equal(isSupportedImageFile(new File(["x"], "script.js", { type: "" })), false);
  });

  it("formats compact file sizes", () => {
    assert.equal(formatCompactFileSize(512), "512 B");
    assert.equal(formatCompactFileSize(2048), "2 KB");
    assert.equal(formatCompactFileSize(2 * 1024 * 1024), "2.00 MB");
  });
});
