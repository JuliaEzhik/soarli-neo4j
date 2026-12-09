import { describe, expect, it } from "vitest";
import { formatWhatWentWrong } from "./graphReads.ts";

describe("formatWhatWentWrong wording", () => {
  it("shows level and counts instead of many/couple, and skips practice line without Patterns", () => {
    const text = formatWhatWentWrong([
      {
        applicationId: "a1",
        insightId: "i1",
        level: "possible_pattern",
        evidenceCount: 2,
        text: 'Several rejections share industry "FinTech"',
        about: [{ labels: ["Industry"], name: "FinTech", id: "ind_fintech" }],
      },
      {
        applicationId: "a2",
        insightId: "i1",
        level: "possible_pattern",
        evidenceCount: 2,
        text: 'Several rejections share industry "FinTech"',
        about: [{ labels: ["Industry"], name: "FinTech", id: "ind_fintech" }],
      },
    ]);
    expect(text).toContain("**FinTech** (industry) · Possible pattern · 2 of 2 rejections");
    expect(text).not.toMatch(/many of your rejections|a couple of times|Graph insights|Looking at your rejections together|local graph|load the demo|Mira/i);
    expect(text).not.toMatch(/I’d practice the clearest themes first/);
  });

  it("mentions practicing clearest themes only when Pattern-level themes exist", () => {
    const text = formatWhatWentWrong([
      {
        applicationId: "a1",
        insightId: "p1",
        level: "pattern",
        evidenceCount: 4,
        about: [{ labels: ["Industry"], name: "FinTech", id: "ind_fintech" }],
      },
      { applicationId: "a2", insightId: "p1", level: "pattern", evidenceCount: 4 },
      { applicationId: "a3", insightId: "p1", level: "pattern", evidenceCount: 4 },
      { applicationId: "a4", insightId: "p1", level: "pattern", evidenceCount: 4 },
    ]);
    expect(text).toContain("**FinTech** (industry) · Pattern · 4 of 4 rejections");
    expect(text).toMatch(/I’d practice the clearest themes first/);
    expect(text).not.toMatch(/many of your rejections|a couple of times/i);
  });

  it("does not invent patterns when only observations exist", () => {
    const text = formatWhatWentWrong([
      {
        applicationId: "a1",
        insightId: "o1",
        level: "observation",
        evidenceCount: 1,
        about: [{ labels: ["Stage"], name: "ats_screening", id: "st_ats" }],
      },
    ]);
    expect(text).toContain("Observation");
    expect(text).toContain("Nothing repeats enough yet");
    expect(text).not.toMatch(/I’d practice the clearest themes first/);
  });
});
