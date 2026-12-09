import { describe, expect, it } from "vitest";
import { emptyStep, type Application } from "@soarli/core";
import {
  extractMutationDraft,
  interpretMutation,
  looksLikeMutationRequest,
  looksLikeTrackerMutation,
  mutationToAction,
  type MutationContext,
} from "./mutationIntent.ts";
import { guardScope } from "./scopeGuard.ts";
import { activeEntityFromStep } from "./interviewFollowUp.ts";

function app(partial: Partial<Application> & Pick<Application, "id" | "company_name" | "vacancy_title">): Application {
  return {
    status: "interviewing",
    applied_on: "2026-11-01",
    notes: "",
    interview_steps: [],
    history: [],
    created_at: "2026-11-01T00:00:00",
    updated_at: "2026-11-20T00:00:00",
    jobId: "",
    position_url: "",
    location: "",
    result: "pending",
    ...partial,
  } as Application;
}

function step(id: string, name: string, scheduledAt: string, extras: Partial<ReturnType<typeof emptyStep>> = {}) {
  return {
    ...emptyStep(1),
    id,
    short_name: name,
    title: name,
    scheduled_at: scheduledAt,
    duration_minutes: 45,
    meeting_url: "https://teams.microsoft.com/l/meetup-join/x",
    notes: "Format: Teams",
    ...extras,
  };
}

const productAnalyst = app({
  id: "app-pa",
  company_name: "Alexander Thamm GmbH",
  vacancy_title: "Senior / Staff Product Analyst – Logistics, Service",
  interview_steps: [step("step-pa", "Initial Interview", "2026-12-26T16:00:00")],
});

const dataEngineer = app({
  id: "app-de",
  company_name: "Alexander Thamm GmbH",
  vacancy_title: "senior data engineer",
  interview_steps: [step("step-de", "Initial Interview", "2026-11-26T16:00:00")],
});

const siemens = app({
  id: "app-si",
  company_name: "Siemens",
  vacancy_title: "Product Analyst",
  status: "applied",
  interview_steps: [
    step("step-si-1", "HR Interview", "2026-12-01T09:00:00"),
    step("step-si-2", "Technical Interview", "2026-12-08T14:00:00"),
  ],
});

const apps = [productAnalyst, dataEngineer, siemens];

function ctx(overrides: Partial<MutationContext> = {}): MutationContext {
  return {
    applications: apps,
    activeInterview: activeEntityFromStep(
      dataEngineer.id,
      dataEngineer.company_name,
      dataEngineer.vacancy_title,
      dataEngineer.interview_steps[0],
    ),
    lastFocusedCompany: "Alexander Thamm GmbH",
    lastInterviewList: null,
    lastInterviewFocusIndex: null,
    ...overrides,
  };
}

describe("looksLikeMutationRequest / scope", () => {
  it("detects varied mutation phrasings", () => {
    expect(looksLikeMutationRequest("change the interview time to 10:30")).toBe(true);
    expect(looksLikeMutationRequest("In Senior Product Analyst change time on 10:30")).toBe(true);
    expect(looksLikeMutationRequest("The interview should start at half past ten")).toBe(true);
    expect(looksLikeMutationRequest("Verschiebe das Interview auf 11:00")).toBe(true);
    expect(looksLikeMutationRequest("Tell me a cake recipe")).toBe(false);
  });

  it("keeps position-specific edits in scope", () => {
    expect(
      guardScope("In Senior / Staff Product Analyst – Logistics, Service change time on 10:30", {
        looksLikeTrackerMutation: looksLikeTrackerMutation(
          "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30",
          apps,
        ),
      }).allowed,
    ).toBe(true);
  });
});

describe("extractMutationDraft", () => {
  it("extracts time from position-prefixed request", () => {
    const d = extractMutationDraft(
      "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30",
      apps,
    );
    expect(d?.operation).toBe("update");
    expect(d?.entity).toBe("interview_step");
    expect(d?.fields.timeOnly).toBe("10:30");
    expect(d?.hints.position?.toLowerCase()).toContain("product analyst");
  });

  it("extracts spoken time and format/duration/status", () => {
    expect(extractMutationDraft("The interview should start at half past ten", apps)?.fields.timeOnly).toBe("10:30");
    expect(extractMutationDraft("Make the interview 60 minutes", apps)?.fields.durationMinutes).toBe(60);
    expect(extractMutationDraft("Change my second interview to Google Meet", apps)?.fields.format).toBe("Google Meet");
    expect(extractMutationDraft("Mark my Product Analyst application as rejected", apps)?.operation).toBe("set_status");
    expect(extractMutationDraft("Mark my Product Analyst application as rejected", apps)?.fields.status).toBe("rejected");
    const reported = extractMutationDraft("I've been rejected from Siemens", apps);
    expect(reported?.operation).toBe("set_status");
    expect(reported?.fields.status).toBe("rejected");
    expect(reported?.hints.company?.toLowerCase()).toMatch(/siemens/);
  });
});

describe("interpretMutation target resolution", () => {
  it("prefers explicit position over active interview context", () => {
    const out = interpretMutation(
      "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30",
      ctx(),
    );
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.application.id).toBe("app-pa");
    expect(out.step?.id).toBe("step-pa");
    expect(out.patch.scheduledAt).toBe("2026-12-26T10:30:00");
  });

  it("updates only time and preserves existing date", () => {
    const out = interpretMutation("Change the interview time to 10:30", ctx());
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    // Falls back to active data engineer interview
    expect(out.application.id).toBe("app-de");
    expect(out.patch.scheduledAt).toBe("2026-11-26T10:30:00");
  });

  it("resolves company + interview date phrasing using active role at that company", () => {
    const out = interpretMutation(
      "Move my Alexander Thamm interview to December 3rd",
      ctx({
        activeInterview: activeEntityFromStep(
          dataEngineer.id,
          dataEngineer.company_name,
          dataEngineer.vacancy_title,
          dataEngineer.interview_steps[0],
        ),
      }),
    );
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.application.id).toBe("app-de");
    expect(out.patch.scheduledAt?.startsWith("2026-12-03")).toBe(true);
  });

  it("asks which role when company has multiple apps and no active focus", () => {
    const out = interpretMutation(
      "Move my Alexander Thamm interview to December 3rd",
      ctx({ activeInterview: null, lastFocusedCompany: null }),
    );
    expect(out && "kind" in out && out.kind === "clarify").toBe(true);
  });

  it("resolves stage-specific time updates", () => {
    const out = interpretMutation("Change the technical interview to 11:00", ctx({
      activeInterview: null,
      lastFocusedCompany: "Siemens",
      applications: [siemens],
    }));
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.step?.id).toBe("step-si-2");
    expect(out.patch.scheduledAt).toBe("2026-12-08T11:00:00");
  });

  it("resolves ordinal from last interview list", () => {
    const out = interpretMutation("Change the time of the second one to 10:30", ctx({
      activeInterview: null,
      lastInterviewList: [
        {
          appId: "app-si",
          company: "Siemens",
          role: "Product Analyst",
          stepId: "step-si-1",
          stepName: "HR Interview",
          scheduledAt: "2026-12-01T09:00:00",
        },
        {
          appId: "app-si",
          company: "Siemens",
          role: "Product Analyst",
          stepId: "step-si-2",
          stepName: "Technical Interview",
          scheduledAt: "2026-12-08T14:00:00",
        },
      ],
    }));
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.step?.id).toBe("step-si-2");
    expect(out.patch.scheduledAt).toBe("2026-12-08T10:30:00");
  });

  it("maps to UPDATE_INTERVIEW_STEP with real ids", () => {
    const out = interpretMutation(
      "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30",
      ctx(),
    );
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    const action = mutationToAction(out, "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30");
    expect(action.type).toBe("UPDATE_INTERVIEW_STEP");
    if (action.type !== "UPDATE_INTERVIEW_STEP") return;
    expect(action.applicationId).toBe("app-pa");
    expect(action.stepId).toBe("step-pa");
    expect(action.patch.scheduledAt).toBe("2026-12-26T10:30:00");
  });

  it("asks to clarify when multiple apps match equally", () => {
    const twin = app({
      id: "app-pa-2",
      company_name: "Other Co",
      vacancy_title: "Senior / Staff Product Analyst – Logistics, Service",
      interview_steps: [step("step-pa-2", "Initial Interview", "2026-12-26T16:00:00")],
    });
    const out = interpretMutation(
      "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30",
      ctx({ applications: [productAnalyst, twin], activeInterview: null, lastFocusedCompany: null }),
    );
    expect(out && "kind" in out && out.kind === "clarify").toBe(true);
  });

  it("adds a note to the focused stage", () => {
    const out = interpretMutation("Add a note to my final interview: bring portfolio", ctx({
      applications: [
        app({
          id: "app-final",
          company_name: "Acme",
          vacancy_title: "PM",
          interview_steps: [step("step-final", "Final Interview", "2026-12-20T10:00:00")],
        }),
      ],
      activeInterview: null,
      lastFocusedCompany: "Acme",
    }));
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.patch.notesAppend).toMatch(/portfolio/i);
  });

  it("handles German reschedule wording", () => {
    const out = interpretMutation("Verschiebe das Interview auf 11:00", ctx());
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.patch.scheduledAt?.endsWith("T11:00:00")).toBe(true);
  });

  it("treats 'rescheduled for 23.12.2026, fix the date' as an update, not add", () => {
    const rejectedTwin = app({
      id: "app-rejected-ath",
      company_name: "Alexander Thamm GmbH",
      vacancy_title: "Other role",
      status: "rejected",
      interview_steps: [],
    });
    const out = interpretMutation(
      "my interview in Alexander Thamm GmbH was rescheduled for 23.12.2026, fix the date",
      ctx({ applications: [dataEngineer, rejectedTwin, productAnalyst, siemens] }),
    );
    expect(out && !("kind" in out)).toBe(true);
    if (!out || "kind" in out) return;
    expect(out.operation).toBe("update");
    expect(out.application.id).toBe("app-de");
    expect(out.application.status).toBe("interviewing");
    expect(out.patch.scheduledAt?.startsWith("2026-12-23")).toBe(true);
  });
});

describe("orchestrator generalized mutation turns", () => {
  it("handles position-specific time update without treating it as create", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const out = await handleAssistantTurn({
      text: "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30",
      ctx: {
        services: {
          db: {} as never,
          local: { get: async () => undefined, set: async () => {}, del: async () => {}, clear: async () => {} },
          ai: {} as never,
          app: {} as never,
          auth: {} as never,
          platform: "web",
          rc: null,
          cloudAvailable: false,
        },
        user: { uid: "u1" } as never,
        authReady: true,
        profile: {
          cvText: "",
          cvFileName: "",
          prefs: {
            salaryFloor: 0,
            salaryCeiling: 0,
            permanentOnly: false,
            needsVisaSponsorship: false,
            germanLevel: "none",
            countries: ["DE"],
            cities: [],
            companiesInclude: [],
            companiesExclude: [],
            companySizes: [],
            remotePreference: "ok",
            remoteOk: true,
            gender: "unspecified",
          },
          facts: null,
          factsEngine: null,
          allowCloudParse: false,
          customSources: [],
          dismissals: [],
          boardJobIds: [],
        },
        profileReady: true,
        updateProfile: async () => {},
        cfg: {
          cloudModel: "gemini-3.5-flash",
          researchModel: "gemini-3.5-flash",
          maxOnDeviceJdChars: 12000,
          fitExcerptChars: 3500,
          minMatchScore: 55,
          triageMinScore: 40,
          ingestIntervalMinutes: 60,
        },
        registry: {} as never,
        runner: {
          initializeDeviceModel: async () => {},
          json: async () => ({ data: {}, where: "LOCAL" }),
          text: async () => ({ text: "ok", where: "CLOUD" }),
          grounded: async () => ({ text: "", where: "CLOUD", renderedContent: "", sources: [], queries: [] }),
          chat: (() => ({})) as never,
        } as never,
        device: "available",
        downloadProgress: null,
        enableDevice: () => {},
        online: true,
        cloudAvailable: false,
        approve: async () => true,
        toast: () => {},
      } as never,
      applications: apps,
      feeds: [],
      jobs: [],
      runtime: {
        pendingConfirmation: null,
        actionAudit: [],
        pendingTemporaryClarification: null,
        pendingIncompleteCreate: null,
        pendingRejection: null,
        pendingApplyConfirm: null,
        pendingInterview: null,
        lastFocusedCompany: "Alexander Thamm GmbH",
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        // Wrong active entity on purpose — explicit position must win.
        activeInterview: activeEntityFromStep(
          dataEngineer.id,
          dataEngineer.company_name,
          dataEngineer.vacancy_title,
          dataEngineer.interview_steps[0],
        ),
      },
    });
    expect(out.reply.text).not.toMatch(/outside my area/i);
    expect(out.reply.text).not.toMatch(/create application|which company/i);
    expect(out.runtime.activeInterview?.applicationId).toBe("app-pa");
    expect(out.runtime.activeInterview?.position.toLowerCase()).toContain("product analyst");
  });
});
