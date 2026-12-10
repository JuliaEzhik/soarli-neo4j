import { describe, expect, it } from "vitest";
import { isPositionsAsk } from "../industryBreakdown.ts";
import { reportsRejection } from "./guards.ts";
import { ownIntent } from "./ownIntent.ts";

describe("ownIntent", () => {
  it.each([
    "which positions i can apply?",
    "which positions can I apply to?",
    "which positions should I apply to?",
    "which jobs can I apply for?",
    "what positions fit me?",
    "welche Stellen kann ich mich bewerben?",
    "Write a cover letter for Wattwagen Mobility",
    "write a follow-up email to Bytewald Software",
    "add application at Spotify as Data Engineer",
    "mark Zalando as rejected",
    "prepare me for an interview at Siemens",
  ])("own=true for %s", (text) => {
    expect(ownIntent(text, ["Wattwagen Mobility GmbH", "Bytewald Software", "Siemens", "Zalando", "Spotify"]).own).toBe(
      true,
    );
  });

  it.each([
    "and which positions?",
    "in which positions?",
    "is it the field or just volume?",
    "and FinTech?",
    "what about Software?",
    "why?",
    "which ones?",
    "did I apply mostly to software?",
    "make it shorter",
    "and the second one?",
    "make my cv fit that one",
    "How many stages do they usually have?",
    "Show Mobility applications",
  ])("own=false for %s", (text) => {
    expect(ownIntent(text, ["Wattwagen Mobility GmbH"]).own).toBe(false);
  });

  // Singular "and in which position?" stays lead-in for ownIntent (word-list elliptical),
  // but meaningCandidates nominates position_advice and pickMeaning skips elliptical reuse.
  it("keeps lead-in own=false for and in which position? (advice wins in meaning)", () => {
    expect(ownIntent("and in which position?", []).own).toBe(false);
  });
});

describe("isPositionsAsk", () => {
  it.each([
    "which positions i can apply?",
    "which positions can I apply to?",
    "which positions should I apply to?",
    "which jobs can I apply for?",
    "what positions fit me?",
    "which positions i should be focused more?",
    "and which positions?",
    "which roles?",
    "and in which position?",
    "in which positions?",
    "in welchen Positionen?",
    "und welche Stellen?",
    "which positions in Software?",
  ])("true as a candidate detector for %s (specificity picks the route)", (text) => {
    expect(isPositionsAsk(text)).toBe(true);
  });
});

describe("reportsRejection", () => {
  it("treats 'which companies rejected me?' as a question, not a status report", () => {
    expect(reportsRejection("which companies rejected me?")).toBe(false);
  });

  it("keeps 'Zalando rejected me' as a status report", () => {
    expect(reportsRejection("Zalando rejected me")).toBe(true);
  });
});
