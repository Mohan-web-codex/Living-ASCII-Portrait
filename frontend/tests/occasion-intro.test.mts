import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveOccasionIntro } from "../lib/occasion-intro.ts";

describe("resolveOccasionIntro", () => {
  it("maps standard occasions to matching art kinds and wrapped mobile headlines", () => {
    const cases = [
      ["Birthday", "cake", "HAPPY BIRTHDAY", "HAPPY\nBIRTHDAY"],
      ["Love You", "heart", "I LOVE YOU", "I LOVE\nYOU"],
      ["Anniversary", "twin-hearts", "HAPPY ANNIVERSARY", "HAPPY\nANNIVERSARY"],
      ["Congratulations", "fireworks", "CONGRATS!", "CONGRATS!"],
      ["Diwali", "diya", "HAPPY DIWALI", "HAPPY\nDIWALI"],
      ["Merry Christmas", "tree", "MERRY CHRISTMAS", "MERRY\nCHRISTMAS"],
      ["New Year", "countdown-fireworks", "HAPPY NEW YEAR", "HAPPY NEW\nYEAR"],
      ["Thank You", "fireflies", "THANK YOU", "THANK YOU"],
    ] as const;

    for (const [occasion, artKind, desktopHeadline, mobileHeadline] of cases) {
      const desktop = resolveOccasionIntro(occasion, "Mohan", false);
      const mobile = resolveOccasionIntro(occasion, "Mohan", true);
      assert.equal(desktop.artKind, artKind);
      assert.equal(desktop.headline, desktopHeadline);
      assert.equal(mobile.headline, mobileHeadline);
      assert.equal(desktop.ctaLabel, "Reveal Portrait");
    }
  });

  it("uses short custom note as headline and keeps long custom note as dedication", () => {
    const shortRes = resolveOccasionIntro("Custom", "Ananya", false, "Stay Golden");
    assert.equal(shortRes.headline, "STAY GOLDEN");
    assert.equal(shortRes.dedicationNote, null);
    assert.equal(shortRes.artKind, "aurora");

    const longNote = "Wishing you endless laughter and calm mornings always";
    const longRes = resolveOccasionIntro("Custom", "Ananya", false, longNote);
    assert.equal(longRes.headline, "FOR ANANYA");
    assert.equal(longRes.dedicationNote, longNote);
  });

  it("handles blank recipient names gracefully", () => {
    const res = resolveOccasionIntro("Gift", "   ", false);
    assert.equal(res.headline, "FOR YOU");
    assert.equal(res.artKind, "aurora");
  });
});
