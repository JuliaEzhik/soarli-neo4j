import { describe, expect, it } from "vitest";
import {
  isChatCreationCommandNote,
  migrateApplicationNotes,
  stripChatCreationCommandNotes,
  userFacingAppNotes,
} from "./applicationNotes.ts";
import { rejectionReport } from "./rejectionReport.ts";
import { createApplication } from "./tracker.ts";

const now = Date.parse("2026-12-09T12:00:00Z");

describe("applicationNotes — chat commands vs user notes", () => {
  it("detects Siemens create-application chat as a command, not a note", () => {
    const cmd = "I just applied for a Product Manager position at Siemens.";
    expect(isChatCreationCommandNote(cmd, "Siemens", "Product Manager")).toBe(true);
    expect(stripChatCreationCommandNotes(cmd, "Siemens", "Product Manager")).toBe("");
  });

  it("keeps real tracker notes", () => {
    const note = "Panel said my product sense stories were too shallow.";
    expect(isChatCreationCommandNote(note, "Siemens", "Product Manager")).toBe(false);
    expect(stripChatCreationCommandNotes(note, "Siemens", "Product Manager")).toBe(note);
  });

  it("strips a leading create command when followed by a real note", () => {
    const mixed = "I just applied for a Product Manager position at Siemens.\nThey never replied.";
    expect(stripChatCreationCommandNotes(mixed, "Siemens", "Product Manager")).toBe("They never replied.");
  });

  it("migration clears command notes idempotently", () => {
    const app = {
      ...createApplication({
        company_name: "Siemens",
        vacancy_title: "Product Manager",
        status: "rejected",
        now: new Date(now),
      }),
      id: "siemens1",
      notes: "I just applied for a Product Manager position at Siemens.",
    };
    const once = migrateApplicationNotes(app);
    expect(once.notes).toBe("");
    expect(migrateApplicationNotes(once)).toEqual(once);
    expect(userFacingAppNotes(once)).toBe("");
  });

  it("review says No notes saved for chat-created note text", () => {
    const app = {
      ...createApplication({
        company_name: "Siemens",
        vacancy_title: "Product Manager",
        status: "rejected",
        now: new Date(now),
      }),
      id: "siemens1",
      applied_on: "2026-12-05",
      notes: "I just applied for a Product Manager position at Siemens.",
    };
    const text = rejectionReport([app], "last week", now);
    expect(text).toContain("No notes saved");
    expect(text).not.toMatch(/Notes say:.*just applied/i);
  });

  it("review quotes a real tracker note", () => {
    const app = {
      ...createApplication({
        company_name: "Siemens",
        vacancy_title: "Product Manager",
        status: "rejected",
        now: new Date(now),
      }),
      id: "siemens1",
      applied_on: "2026-12-05",
      notes: "Recruiter said the CV did not match the PM posting.",
    };
    const text = rejectionReport([app], "last week", now);
    expect(text).toMatch(/Notes say:.*Recruiter said the CV/);
    expect(text).not.toContain("No notes saved");
  });
});
