import { describe, expect, it } from "vitest";
import { isSpecialistCommand, maskCompanyMentions } from "./guards.ts";

describe("maskCompanyMentions", () => {
  it("strips industry words that only appear inside a company name", () => {
    const out = maskCompanyMentions("Write a cover letter for Wattwagen Mobility", [
      "Wattwagen Mobility GmbH",
    ]);
    expect(out.toLowerCase()).not.toMatch(/mobility/);
    expect(out.toLowerCase()).toMatch(/write a cover letter for/);
  });

  it("leaves a bare industry word alone", () => {
    expect(maskCompanyMentions("and mobility?", ["Wattwagen Mobility GmbH"]).toLowerCase()).toBe(
      "and mobility?",
    );
  });

  it("masks Bytewald Software", () => {
    const out = maskCompanyMentions("Write a cover letter for Bytewald Software", ["Bytewald Software"]);
    expect(out.toLowerCase()).not.toMatch(/software/);
  });
});

describe("isSpecialistCommand", () => {
  it.each([
    "Write a cover letter for Wattwagen Mobility",
    "write a cover letter for Wattwagen Mobility",
    "cover letter for Wattwagen Mobility",
    "Anschreiben für Wattwagen Mobility",
    "Draft a recruiter reply for Wattwagen Mobility",
    "write a follow-up email to Wattwagen Mobility",
    "Follow up with Wattwagen Mobility",
    "please draft a cover letter for Siemens",
  ])("is true for %s", (text) => {
    expect(isSpecialistCommand(text)).toBe(true);
  });

  it.each([
    "and FinTech?",
    "so do you think software is not good field for me, or i just applied there the most?",
    "show Mobility applications",
    "is it the field or just volume?",
    "What should I improve in my CV?",
  ])("is false for %s", (text) => {
    expect(isSpecialistCommand(text)).toBe(false);
  });
});
