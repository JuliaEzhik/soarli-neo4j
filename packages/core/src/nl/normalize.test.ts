import { describe, expect, it } from "vitest";
import { editDistance, normalizeText, phraseInTokens, tokenize } from "./normalize.ts";

describe("nl normalize", () => {
  it("folds contractions, umlauts, and repeated letters", () => {
    expect(normalizeText("I've don't heyyy")).toBe("i have do not heyy");
    expect(normalizeText("Straße für Größe")).toBe("strasse fuer groesse");
  });

  it("matches phrases with word boundaries (learner ≠ learn)", () => {
    const tokens = tokenize("I am a fast learner and love data");
    expect(phraseInTokens(tokens, "learn")).toBe(false);
    expect(phraseInTokens(tokens, "learner")).toBe(true);
  });

  it("tolerates one-edit typos on long signal words", () => {
    expect(editDistance("rejeted", "rejected")).toBe(1);
    expect(phraseInTokens(tokenize("I was rejeted by them"), "rejected")).toBe(true);
  });
});
