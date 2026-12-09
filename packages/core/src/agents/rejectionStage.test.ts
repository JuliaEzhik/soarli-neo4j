import { describe, expect, it } from "vitest";
import { createApplication, newId, upsertStep, changeStatus, type Application, type InterviewStep } from "../tracker.ts";
import { adviceForRejectionStage, applicationNotesCorpus, classifyRejectionStage, collectApplicationNotes } from "./rejectionStage.ts";

function app(partial: Partial<Application> = {}): Application {
  const base = createApplication({ company_name: "Siemens AG", vacancy_title: "Data Analyst", status: "applied" });
  return { id: "a1", ...base, ...partial };
}

function step(over: Partial<InterviewStep>): InterviewStep {
  return {
    id: newId(),
    title: "",
    short_name: "",
    description: "",
    with_people: "",
    scheduled_at: null,
    duration_minutes: null,
    meeting_url: "",
    status: "complete",
    notes: "",
    interview_notes: "",
    answer_wait_days: null,
    answer_expected_on: null,
    sort_order: 1,
    created_at: new Date().toISOString(),
    tasks: [],
    ...over,
  };
}

describe("rejection stage from applications", () => {
  it("treats reject-after-apply with no steps as CV screen", () => {
    const a = changeStatus(app(), "rejected");
    expect(classifyRejectionStage(a)).toBe("cv_screen");
    expect(adviceForRejectionStage(a, "cv_screen", "").focusGaps.some((g) => g.label === "Tailoring to the job")).toBe(true);
  });

  it("detects HR / technical / behavioural from step names and notes", () => {
    let a = changeStatus(app(), "interviewing");
    a = upsertStep(a, step({ short_name: "HR screen", sort_order: 1, status: "complete" }));
    a = changeStatus(a, "rejected");
    expect(classifyRejectionStage(a)).toBe("hr_screen");

    a = changeStatus(app(), "interviewing");
    a = upsertStep(a, step({ short_name: "Technical", title: "SQL live coding", sort_order: 1, status: "failed", interview_notes: "Blanked on window functions." }));
    a = changeStatus(a, "rejected");
    expect(classifyRejectionStage(a)).toBe("technical");
    expect(applicationNotesCorpus(a)).toMatch(/window functions/);

    a = changeStatus(app(), "interviewing");
    a = upsertStep(a, step({ short_name: "Behavioural", interview_notes: "Tell me about a time — I had no STAR story.", sort_order: 1 }));
    a = changeStatus(a, "rejected");
    expect(classifyRejectionStage(a)).toBe("behavioural");
    expect(adviceForRejectionStage(a, "behavioural", applicationNotesCorpus(a)).focusGaps.some((g) => g.label.includes("STAR"))).toBe(true);
  });

  it("collects application, status and step notes", () => {
    let a = app({ notes: "Overall: tough process." });
    a = upsertStep(a, step({ short_name: "HR", notes: "Felt nervous.", interview_notes: "Why us? was vague.", sort_order: 1 }));
    const chunks = collectApplicationNotes(a);
    expect(chunks.map((c) => c.source)).toEqual(["application", "step_personal", "step_interview"]);
  });
});
