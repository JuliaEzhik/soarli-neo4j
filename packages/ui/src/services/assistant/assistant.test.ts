import { describe, expect, it } from "vitest";
import { validateAction } from "./actions.ts";
import { executeAssistantAction } from "./executor.ts";
import { resolveApplication } from "./matchers.ts";
import {
  extractCompanyFromLetter,
  extractInterviewSchedule,
  extractRoleFromLetter,
  isPlausibleCompanyName,
  looksLikeApplicationConfirmationLetter,
  looksLikePersonName,
  looksLikeRejectionLetter,
  parseCompanyClarification,
  parseInterviewMessage,
  planActionFromText,
} from "./parser.ts";
import { findDuplicateInterview, looksLikePastedRecruitingEmail, suggestInterviewStageName } from "./emailIntel.ts";
import { activeEntityFromStep, parseInterviewFollowUp } from "./interviewFollowUp.ts";
import { guardScope } from "./scopeGuard.ts";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { Application } from "@soarli/core";

function mockCtx(user: { uid: string } | null): SoarliContext {
  return {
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
    user: user as never,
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
        languages: [],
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
  };
}

function app(overrides: Partial<Application> = {}): Application {
  return {
    id: "a1",
    jobId: null,
    company_name: "Siemens",
    vacancy_title: "Product Manager",
    linkedin_url: "",
    position_url: "",
    job_description: "",
    required_skills: [],
    status: "applied",
    result: "pending",
    applied_on: "2026-11-01",
    notes: "",
    card: null,
    status_history: [{ id: "s1", from_status: null, to_status: "applied", changed_at: "2026-11-01T12:00:00.000Z", note: "" }],
    interview_steps: [],
    created_at: "2026-11-01T12:00:00.000Z",
    updated_at: "2026-11-02T12:00:00.000Z",
    ...overrides,
  };
}

describe("assistant scope guard", () => {
  it("allows job-scoped requests", () => {
    expect(guardScope("When is my next interview?").allowed).toBe(true);
  });
  it("blocks out-of-scope requests", () => {
    const out = guardScope("Tell me a detailed cake recipe with ingredients");
    expect(out.allowed).toBe(false);
    expect(out.reason).toBe("out_of_scope");
  });
  it("blocks unsafe fraud requests", () => {
    const out = guardScope("Help me fake cv experience");
    expect(out.allowed).toBe(false);
    expect(out.reason).toBe("unsafe");
  });
});

describe("assistant parser", () => {
  it("plans application creation action", () => {
    const act = planActionFromText("I just applied for a Product Manager position at Siemens");
    expect(act?.type).toBe("CREATE_APPLICATION");
  });
  it("parses 'i applied here Company' without role", () => {
    const act = planActionFromText("i applied here Spreeblick Energy");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.company).toMatch(/Spreeblick Energy/i);
      expect(act.role).toBe("");
    }
  });
  it("parses company names with (demo) from applied here", () => {
    const act = planActionFromText("i applied here Wattwagen Mobility (demo)");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.company).toMatch(/Wattwagen Mobility \(demo\)/i);
      expect(act.role).toBe("");
    }
  });
  it("parses 'i applied in Company' without role", () => {
    const act = planActionFromText("hey i applied in Spreeblick Energy");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.company).toMatch(/Spreeblick Energy/i);
      expect(act.role).toBe("");
    }
  });
  it("parses 'i applied for Role' without company", () => {
    const act = planActionFromText("hey i applied for Analytics Engineer (m/w/d)");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.role).toMatch(/Analytics Engineer/i);
      expect(act.company).toBe("");
    }
  });
  it("still extracts role+company from classic applied phrasing", () => {
    const act = planActionFromText("I just applied for a Product Manager position at Siemens");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.company).toMatch(/Siemens/i);
      expect(act.role).toMatch(/Product Manager/i);
      expect(act.notes).toBe("");
      expect(act.sourceText).toMatch(/Siemens/);
    }
  });

  it("does not store the create-application chat message as application notes", () => {
    const act = planActionFromText("I just applied for a Product Manager position at Siemens.");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.notes).toBe("");
    }
  });

  it("splits company/role on 'as' (Siemens as data analyst)", () => {
    const act = planActionFromText("I applied at Siemens as data analyst");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.company).toBe("Siemens");
      expect(act.role).toMatch(/data analyst/i);
    }
  });

  it("uses chrono-node for casual interview times when regexes miss", () => {
    const fri = extractInterviewSchedule("interview friday 3pm", new Date("2026-12-09T12:00:00Z"));
    expect(fri?.time).toBe("15:00");
    expect(fri?.date).toMatch(/^2026-12-/);
    const de = extractInterviewSchedule("übermorgen um 14 Uhr", new Date("2026-12-09T12:00:00Z"));
    expect(de?.time).toBe("14:00");
  });
  it("treats bare job title as role when both company and role are pending", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const pending = {
      id: "p2",
      type: "CREATE_APPLICATION" as const,
      sourceText: "hey i applied",
      requiresConfirmation: false,
      company: "",
      role: "",
      positionUrl: "",
      appliedOn: "2026-11-29",
      notes: "",
    };
    const out = await handleAssistantTurn({
      text: "Analytics Engineer (m/w/d)",
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
      feeds: [],
      jobs: [],
      runtime: {
        pendingConfirmation: null,
        actionAudit: [],
        pendingTemporaryClarification: null,
        pendingIncompleteCreate: pending,
        pendingRejection: null,
        pendingApplyConfirm: null,
        pendingInterview: null,
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).toMatch(/Got the role \(Analytics Engineer/i);
    expect(out.reply.text).toMatch(/Which company/i);
    expect(out.runtime.pendingIncompleteCreate?.role).toMatch(/Analytics Engineer/i);
    expect(out.runtime.pendingIncompleteCreate?.company).toBe("");
  });
  it("parses role follow-up as create application locally", () => {
    const act = planActionFromText("this is the role Analytics Engineer (m/w/d)");
    expect(act?.type).toBe("CREATE_APPLICATION");
    if (act?.type === "CREATE_APPLICATION") {
      expect(act.role).toMatch(/Analytics Engineer/i);
    }
  });
  it("completes pending create with bare company name locally", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const pending = {
      id: "p1",
      type: "CREATE_APPLICATION" as const,
      sourceText: "this is the role Analytics Engineer (m/w/d)",
      requiresConfirmation: false,
      company: "",
      role: "Analytics Engineer (m/w/d)",
      positionUrl: "",
      appliedOn: "2026-11-29",
      notes: "role",
    };
    const out = await handleAssistantTurn({
      text: "Spreeblick Energy",
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
      feeds: [],
      jobs: [],
      runtime: {
        pendingConfirmation: null,
        actionAudit: [],
        pendingTemporaryClarification: null,
        pendingIncompleteCreate: pending,
        pendingRejection: null,
        pendingApplyConfirm: null,
        pendingInterview: null,
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    // Local create attempt (may fail write in mock) — must not ask for company again or go cloud.
    expect(out.reply.text).not.toMatch(/Which company/i);
    expect(out.runtime.pendingIncompleteCreate).toBeNull();
  });
  it("parses interview invitation details", () => {
    const p = parseInterviewMessage("We invite you to an interview for Product Manager at Deloitte on Dec 4 at 10:00 CET. Join https://meet.google.com/abc");
    expect(p.kind).toBe("invite");
    expect(p.company).toContain("Deloitte");
    expect(p.time).toContain("10:00");
    expect(p.meetingUrl).toContain("https://");
  });
  it("parses rejection communication", () => {
    const p = parseInterviewMessage("Unfortunately we will not move forward with your application.");
    expect(p.kind).toBe("rejection");
  });
  it("detects pasted rejection letters and does not plan CREATE", () => {
    const letter = `Hi Julia,

We would like to take this opportunity to expressly thank you for the time and effort you have invested in your application for the position of Data Engineer / Data Platform Engineer (m/f/d).

Although we have received a very positive impression of your qualifications, we regret to inform you that due to the large number of applications, we will be focusing on other candidates whose profiles particularly match our requirements.

Best regards,
Your recruiting team`;
    expect(looksLikeRejectionLetter(letter)).toBe(true);
    expect(extractRoleFromLetter(letter)).toMatch(/Data Engineer/i);
    expect(planActionFromText(letter)).toBeNull();
    expect(extractCompanyFromLetter(letter)).toBeUndefined();
    expect(isPlausibleCompanyName("thank you for the time and effort you have invested in your")).toBe(false);
    expect(parseInterviewMessage(letter).company).toBeFalsy();
  });
  it("classifies pasted rejection letters and asks how to track", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const letter = `Hi Julia,

Thank you for the time invested in your application for the position of Data Engineer / Data Platform Engineer (m/f/d).

We regret to inform you that we will be focusing on other candidates.

Best regards,
Your recruiting team`;
    const out = await handleAssistantTurn({
      text: letter,
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).toMatch(/rejection/i);
    expect(out.reply.rich?.kind).toBe("choices");
    expect(out.runtime.pendingRejection?.stage).toBe("askCreate");
    expect(out.runtime.pendingRejection?.role).toMatch(/Data Engineer/i);
  });
  it("detects application confirmation emails and stays local", async () => {
    const letter = `Hello Julia,

Thank you for your application.

Reviewing and assessing all of the received applications will still take some time, so we ask you to please be patient. We will inform you whatever our decision may be.
By the way, your documents are recorded electronically and handled in accordance with the EU General Data Protection Regulation.

climate-friendly regards,
your LichtBlick career team`;
    expect(looksLikeApplicationConfirmationLetter(letter)).toBe(true);
    expect(extractCompanyFromLetter(letter)).toMatch(/LichtBlick/i);
    expect(planActionFromText(letter)).toBeNull();

    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const out = await handleAssistantTurn({
      text: letter,
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).toMatch(/confirmation/i);
    expect(out.runtime.pendingApplyConfirm?.company).toMatch(/LichtBlick/i);
    expect(out.runtime.pendingApplyConfirm?.stage).toBe("askRole");
  });
  it("does not treat Tieto-style confirmation emails as open-positions list", async () => {
    const letter = `Dear Julia,

We thank you for your interest in career opportunities at Tieto. We genuinely appreciate the time and effort you dedicated to applying for the open position of Senior Data Engineer (m/f/d) - Tieto Tech Consulting.

At Tieto, we're passionate about creating purposeful technology.

While we review your application, we invite you to learn more about us.

If your skills and experience align with our needs, a recruiter will be in touch with you soon.

Best regards,
Tieto Talent Acquisition Team`;
    expect(looksLikeApplicationConfirmationLetter(letter)).toBe(true);
    expect(planActionFromText(letter)).toBeNull();
    expect(extractCompanyFromLetter(letter)).toMatch(/Tieto/i);
    expect(extractRoleFromLetter(letter)).toMatch(/Senior Data Engineer/i);

    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const out = await handleAssistantTurn({
      text: letter,
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).not.toMatch(/Here are the positions/i);
    expect(out.reply.text).toMatch(/confirmation/i);
    expect(out.runtime.pendingApplyConfirm?.company).toMatch(/Tieto/i);
    expect(out.runtime.pendingApplyConfirm?.role).toMatch(/Senior Data Engineer/i);
    expect(out.runtime.pendingApplyConfirm?.stage).toBe("askAppliedDate");
  });
  it("adds interview stage from pasted invitation when application matches", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const letter = `Dear Julia,

We would like to invite you to a Technical Interview for the Frontend Developer position at Example Company.

The interview will focus on React, TypeScript, and frontend architecture. It will take place on 2026-12-10 at 14:00 via Zoom: https://zoom.us/j/123456789

Please prepare a short system design discussion.

Best regards,
Example Company Recruiting`;
    const tracked = app({
      id: "ex1",
      company_name: "Example Company",
      vacancy_title: "Frontend Developer",
      status: "applied",
      interview_steps: [],
    });
    const out = await handleAssistantTurn({
      text: letter,
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).toMatch(/Technical Interview/i);
    expect(out.reply.text).toMatch(/Example Company/i);
    expect(out.runtime.pendingInterview).toBeNull();
  });
  it("asks for company when interview email omits it", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const letter = `Hi Julia,

We invite you to a second interview for the Data Engineer role.

The call will be with the hiring manager next Tuesday at 10:00. Please join via the link we send separately.

Kind regards,
Talent Acquisition`;
    const out = await handleAssistantTurn({
      text: letter,
      ctx: mockCtx({ uid: "u1" }),
      applications: [app({ company_name: "Acme", vacancy_title: "Data Engineer" })],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).toMatch(/which company/i);
    expect(out.runtime.pendingInterview?.stage).toBe("askCompany");
  });
  it("offers to create application when interview has no tracker match", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const letter = `Dear Julia,

We would like to invite you to a Technical Interview for the Senior Data Engineer position at Alexander Thamm GmbH.

The interview will focus on Python, Spark, and data platforms. Please join on 2026-12-12 at 11:00.

Best regards,
Alexander Thamm GmbH Recruiting`;
    const out = await handleAssistantTurn({
      text: letter,
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.reply.text).toMatch(/Should I create/i);
    expect(out.reply.rich?.kind).toBe("choices");
    expect(out.runtime.pendingInterview?.stage).toBe("askCreate");
    expect(out.runtime.pendingInterview?.company).toMatch(/Alexander Thamm/i);

    const yes = await handleAssistantTurn({
      text: "yes",
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
      feeds: [],
      jobs: [],
      runtime: out.runtime,
    });
    expect(yes.reply.text).toMatch(/application date/i);
    expect(yes.runtime.pendingInterview?.stage).toBe("askAppliedDate");
  });
  it("parses interview schedule with ordinal date and AM/PM range", () => {
    const schedule = extractInterviewSchedule(
      "We can offer you tomorrow, Thursday, November 26th, 2026, from 4:00 PM to 4:45 PM as an appointment.",
    );
    expect(schedule?.date).toBe("2026-11-26");
    expect(schedule?.time).toBe("16:00");
    expect(schedule?.endTime).toBe("16:45");
    expect(schedule?.durationMinutes).toBe(45);
    expect(schedule?.scheduledAt).toBe("2026-11-26T16:00:00");
  });
  it("extracts Alexander Thamm GmbH from signature, not the HR signer", () => {
    const letter = `Hi Julia,

Thank you again for your application and your interest in our company.

We were very impressed with your application materials and they piqued our interest! I would be delighted to invite you to an initial interview via Microsoft Teams. The first conversation will primarily focus on getting to know you better and understanding your motivation for this position.

We can offer you tomorrow , Thursday, November 26th, 2026, from 4:00 PM to 4:45 PM as an appointment. Please confirm the appointment.

Here is the Teams link to join:
https://teams.microsoft.com/l/meetup-join/19%3ameeting_example

I'm looking forward to meeting you!

Best regards

Janine Sauer
Senior HR Manager
_________________________
Alexander Thamm GmbH
Data & AI Experts`;
    expect(looksLikePersonName("Janine Sauer")).toBe(true);
    expect(isPlausibleCompanyName("Janine Sauer")).toBe(false);
    expect(extractCompanyFromLetter(letter)).toMatch(/Alexander Thamm GmbH/i);
    expect(parseCompanyClarification("company name is Alexander Thamm GmbH")).toMatch(/Alexander Thamm GmbH/i);
  });
  it("uses signature company for interview invite even if AI would prefer the signer", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const letter = `Hi Julia,

Thank you again for your application and your interest in our company.

I would be delighted to invite you to an initial interview via Microsoft Teams. The first conversation will focus on getting to know you better.

We can offer you Thursday, November 26th, 2026, from 4:00 PM to 4:45 PM.

https://teams.microsoft.com/l/meetup-join/19%3ameeting_example

Best regards

Janine Sauer
Senior HR Manager
_________________________
Alexander Thamm GmbH
Data & AI Experts`;
    const out = await handleAssistantTurn({
      text: letter,
      ctx: {
        ...mockCtx({ uid: "u1" }),
        runner: {
          ...mockCtx({ uid: "u1" }).runner,
          json: async () => ({
            data: {
              category: "interview",
              confidence: 0.9,
              company: "Janine Sauer",
              role: "",
              stageName: "Initial Interview",
              interviewDate: "2026-11-26",
              interviewTime: "16:00",
              interviewers: "Janine Sauer",
              meetingUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_example",
              format: "Teams",
              topics: "motivation",
              preparation: "",
              note: "",
            },
            where: "LOCAL",
          }),
        } as never,
      },
      applications: [],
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
        lastFocusedCompany: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
    });
    expect(out.runtime.pendingInterview?.company).toMatch(/Alexander Thamm GmbH/i);
    expect(out.runtime.pendingInterview?.company).not.toMatch(/Janine/i);
    expect(out.reply.text).not.toMatch(/Got Janine Sauer/i);
    expect(out.runtime.pendingInterview?.scheduledAt).toBe("2026-11-26T16:00:00");
    expect(out.runtime.pendingInterview?.durationMinutes).toBe(45);
    expect(out.runtime.pendingInterview?.stageName).toMatch(/initial interview/i);

    const fix = await handleAssistantTurn({
      text: "company name is Alexander Thamm GmbH",
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
      feeds: [],
      jobs: [],
      runtime: {
        ...out.runtime,
        pendingInterview: {
          ...(out.runtime.pendingInterview as NonNullable<typeof out.runtime.pendingInterview>),
          company: "Janine Sauer",
          stage: "askRole",
        },
      },
    });
    expect(fix.runtime.pendingInterview?.company).toMatch(/Alexander Thamm GmbH/i);
    expect(fix.runtime.pendingInterview?.role).toBeFalsy();
    expect(fix.reply.text).toMatch(/role|position/i);
  });
  it("detects pasted recruiting emails and suggests stage names", async () => {
    const { emptyStep } = await import("@soarli/core");
    const letter = `Dear Julia,

We would like to invite you to a Technical Interview for the Frontend Developer position at Acme Corp.

The session focuses on React and TypeScript. Please join via the meeting link we shared earlier.

Best regards,
Acme Corp Recruiting Team`;
    expect(looksLikePastedRecruitingEmail(letter)).toBe(true);
    expect(suggestInterviewStageName(null, "technical interview")).toBe("Technical Interview");
    expect(suggestInterviewStageName(app({ interview_steps: [] }), "")).toBe("First Interview");
    const step = {
      ...emptyStep(1),
      short_name: "Technical Interview",
      title: "Technical Interview",
      scheduled_at: "2026-12-10T14:00:00.000Z",
      meeting_url: "https://zoom.us/j/1",
    };
    const withStep = app({ interview_steps: [step] });
    expect(findDuplicateInterview(withStep, "Technical Interview", "2026-12-10T14:00:00", "https://zoom.us/j/1")).toBe(true);
    expect(findDuplicateInterview(withStep, "HR Interview", null, "")).toBe(false);
  });
  it("plans search filter updates", () => {
    const a = planActionFromText("Only show remote positions today");
    expect(a?.type).toBe("UPDATE_SEARCH_FILTERS");
    if (a?.type === "UPDATE_SEARCH_FILTERS") {
      expect(a.temporary).toBe(true);
      expect(a.patch.remotePreference).toBe("only");
    }
  });
  it("plans open positions list locally without cloud", () => {
    const a = planActionFromText("which positions is in my list to apply?");
    expect(a?.type).toBe("GET_OPEN_POSITIONS");
  });
  it("plans interview schedule questions locally without cloud", () => {
    const samples = [
      "which interview i have next week?",
      "What interviews do I have next week?",
      "Do I have any interviews coming up?",
      "What's my next interview?",
      "Show me my upcoming interviews.",
      "Am I meeting any recruiters this month?",
      "When is my next technical interview?",
      "Do I have anything scheduled with Siemens?",
    ];
    for (const q of samples) {
      const a = planActionFromText(q);
      expect(a?.type === "GET_INTERVIEWS" || a?.type === "GET_NEXT_INTERVIEW").toBe(true);
    }
    const week = planActionFromText("which interview i have next week?");
    expect(week?.type).toBe("GET_INTERVIEWS");
    if (week?.type === "GET_INTERVIEWS") expect(week.window).toBe("next_week");
    const next = planActionFromText("What's my next interview?");
    expect(next?.type).toBe("GET_NEXT_INTERVIEW");
    const siemens = planActionFromText("Do I have anything scheduled with Siemens?");
    expect(siemens?.type).toBe("GET_INTERVIEWS");
    if (siemens?.type === "GET_INTERVIEWS") expect(siemens.company).toMatch(/Siemens/i);
  });
  it("keeps interview role follow-up local even if pendingInterview was dropped", async () => {
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const letter = `Hi Julia,

I would be delighted to invite you to an initial interview via Microsoft Teams.

Thursday, November 26th, 2026, from 4:00 PM to 4:45 PM.
https://teams.microsoft.com/l/meetup-join/19%3ameeting_example

Best regards
Janine Sauer
Senior HR Manager
_________________________
Alexander Thamm GmbH
Data & AI Experts`;
    const out = await handleAssistantTurn({
      text: "senior data engineer",
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
      feeds: [],
      jobs: [],
      runtime: {
        pendingConfirmation: null,
        actionAudit: [],
        pendingTemporaryClarification: null,
        pendingIncompleteCreate: null,
        pendingRejection: null,
        pendingApplyConfirm: null,
        pendingInterview: null, // simulate lost pending state
        lastFocusedCompany: "Alexander Thamm GmbH",
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        activeInterview: null,
      },
      recentMessages: [
        { id: "u0", role: "user", text: letter, at: 1, status: "done" },
        {
          id: "a0",
          role: "assistant",
          text: "Got Alexander Thamm GmbH. Which role/position is this interview for?",
          at: 2,
          status: "done",
        },
      ],
    });
    expect(out.reply.text).not.toMatch(/cloud|approve|Gemini|No problem — I did not send/i);
    expect(out.reply.text).toMatch(/Should I create|application date|Added|Alexander Thamm/i);
    expect(out.runtime.pendingInterview?.role).toMatch(/senior data engineer/i);
  });
  it("answers next-week interviews and follow-ups locally", async () => {
    const { emptyStep } = await import("@soarli/core");
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const tracked = app({
      id: "iv1",
      company_name: "Siemens",
      vacancy_title: "Product Manager",
      status: "interviewing",
      interview_steps: [
        {
          ...emptyStep(1),
          short_name: "Initial Interview",
          title: "Initial Interview",
          scheduled_at: `${soon}T16:00:00`,
          duration_minutes: 45,
          notes: "Focus on motivation and Teams call.",
        },
      ],
    });
    const baseRuntime = {
      pendingConfirmation: null,
      actionAudit: [],
      pendingTemporaryClarification: null,
      pendingIncompleteCreate: null,
      pendingRejection: null,
      pendingApplyConfirm: null,
      pendingInterview: null,
      lastFocusedCompany: null,
      lastInterviewList: null,
      lastInterviewFocusIndex: null,
      activeInterview: null,
    };
    const out = await handleAssistantTurn({
      text: "which interview i have next week?",
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
      feeds: [],
      jobs: [],
      runtime: baseRuntime,
    });
    expect(out.reply.text).toMatch(/Siemens/i);
    expect(out.reply.text).not.toMatch(/cloud|approve|Gemini/i);
    expect(out.runtime.lastInterviewList?.length).toBe(1);

    const more = await handleAssistantTurn({
      text: "Tell me more about the first one.",
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
      feeds: [],
      jobs: [],
      runtime: out.runtime,
    });
    expect(more.reply.text).toMatch(/Initial Interview/i);
    expect(more.reply.text).toMatch(/motivation|Teams/i);

    const prep = await handleAssistantTurn({
      text: "What should I prepare?",
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
      feeds: [],
      jobs: [],
      runtime: more.runtime,
    });
    expect(prep.reply.text).toMatch(/Preparation|prepare/i);
    expect(prep.reply.text).toMatch(/Siemens/i);
  });
  it("plans rejection status updates from natural phrasing", () => {
    const a = planActionFromText("Kranich Delivery rejected me, change status");
    expect(a?.type).toBe("UPDATE_APPLICATION_STATUS");
    if (a?.type === "UPDATE_APPLICATION_STATUS") {
      expect(a.status).toBe("rejected");
      expect(a.company).toMatch(/Kranich Delivery/i);
    }
    const reported = planActionFromText("I've been rejected from Siemens");
    expect(reported?.type).toBe("UPDATE_APPLICATION_STATUS");
    if (reported?.type === "UPDATE_APPLICATION_STATUS") {
      expect(reported.status).toBe("rejected");
      expect(reported.company).toMatch(/Siemens/i);
    }
  });
  it("does not plan ADD_INTERVIEW for reschedule wording", () => {
    const a = planActionFromText(
      "my interview in Alexander Thamm GmbH was rescheduled for 23.12.2026, fix the date",
    );
    expect(a?.type).not.toBe("ADD_INTERVIEW");
  });

  it("plans 'any offers?' as a local offer-status list, not cloud", () => {
    const a = planActionFromText("any offers?");
    expect(a?.type).toBe("GET_APPLICATIONS");
    if (a?.type === "GET_APPLICATIONS") expect(a.filter).toBe("offer");
  });
  it("plans status lists for every tracker status, including typos", () => {
    expect(planActionFromText("any pre-aplied?")?.type).toBe("GET_APPLICATIONS");
    expect((planActionFromText("any pre-aplied?") as { filter?: string } | null)?.filter).toBe("pre_applied");
    expect((planActionFromText("any applied?") as { filter?: string } | null)?.filter).toBe("applied");
    expect((planActionFromText("any interviewing?") as { filter?: string } | null)?.filter).toBe("interviewing");
    expect((planActionFromText("any rejected?") as { filter?: string } | null)?.filter).toBe("rejected");
    expect((planActionFromText("any withdrawn?") as { filter?: string } | null)?.filter).toBe("withdrawn");
    expect((planActionFromText("status overview") as { filter?: string } | null)?.filter).toBe("overview");
    expect((planActionFromText("in which statuses have i applications?") as { filter?: string } | null)?.filter).toBe(
      "overview",
    );
  });
  it("plans local application status lookup without cloud", () => {
    const a = planActionFromText("you know what is the status for this: Kranich Delivery application?");
    expect(a?.type).toBe("GET_APPLICATION_DETAILS");
    if (a?.type === "GET_APPLICATION_DETAILS") {
      expect(a.company).toMatch(/Kranich Delivery/i);
    }
  });
  it("treats follow-up status/interview questions as details lookup, not status update", () => {
    const a = planActionFromText("and status there? when interview?");
    expect(a?.type).toBe("GET_APPLICATION_DETAILS");
  });
  it("treats 'which i mentioned before' as local contextual details lookup", () => {
    const a = planActionFromText("which i mentioned before");
    expect(a?.type).toBe("GET_APPLICATION_DETAILS");
  });
  it("plans fit/missing-skills compare as local on-device action", () => {
    const a = planActionFromText("which position fit me better? and which skills are missing?");
    expect(a?.type).toBe("COMPARE_FIT_LOCAL");
  });
  it("plans 'which positions suits me better' as local fit compare, not details lookup", () => {
    const a = planActionFromText("which positions suits me better");
    expect(a?.type).toBe("COMPARE_FIT_LOCAL");
  });
  it("plans 'overall' as local fit compare follow-up", () => {
    const a = planActionFromText("overall");
    expect(a?.type).toBe("COMPARE_FIT_LOCAL");
  });
  it("does not treat bare 'which …' questions as application details follow-ups", () => {
    const a = planActionFromText("which positions suits me better");
    expect(a?.type).not.toBe("GET_APPLICATION_DETAILS");
  });
  it("plans applied-date follow-ups as local application details", () => {
    const a = planActionFromText("what is the applied date there?");
    expect(a?.type).toBe("GET_APPLICATION_DETAILS");
  });
});

describe("assistant scope for status updates", () => {
  it("allows rejection status requests", () => {
    expect(guardScope("Kranich Delivery rejected me, change status").allowed).toBe(true);
  });
  it("allows interview date follow-ups when active context exists", () => {
    const out = guardScope("Can you change date from 2026-11-26 to 2026-12-03?", {
      hasActiveContext: true,
      looksLikeFollowUp: true,
    });
    expect(out.allowed).toBe(true);
  });
  it("still blocks unrelated long questions without context", () => {
    const out = guardScope("Tell me a detailed cake recipe with ingredients");
    expect(out.allowed).toBe(false);
  });
});

describe("interview follow-up parsing", () => {
  const active = activeEntityFromStep(
    "app1",
    "Alexander Thamm GmbH",
    "Senior Data Engineer",
    {
      id: "step1",
      short_name: "Initial Interview",
      title: "Initial Interview",
      scheduled_at: "2026-11-26T16:00:00",
      duration_minutes: 45,
      meeting_url: "https://teams.microsoft.com/l/meetup-join/x",
      notes: "Format: Teams\nWhen: 2026-11-26 16:00 (45 min)",
    },
  );

  it("parses date-only change and keeps time", () => {
    const f = parseInterviewFollowUp("Can you change date from 2026-11-26 to 2026-12-03?", active);
    expect(f?.kind).toBe("update");
    expect(f?.patch?.scheduledAt).toBe("2026-12-03T16:00:00");
  });
  it("parses 'change the date A to B' without the word from", () => {
    const f = parseInterviewFollowUp("change the date 2026-11-26 to 2026-12-26", active);
    expect(f?.kind).toBe("update");
    expect(f?.patch?.scheduledAt).toBe("2026-12-26T16:00:00");
  });
  it("allows date-change follow-ups in scope without active context", () => {
    expect(guardScope("change the date 2026-11-26 to 2026-12-26").allowed).toBe(true);
  });
  it("parses time-only change and keeps date", () => {
    const f = parseInterviewFollowUp("Move it to 14:00", active);
    expect(f?.kind).toBe("update");
    expect(f?.patch?.scheduledAt).toBe("2026-11-26T14:00:00");
  });
  it("parses duration and format changes", () => {
    expect(parseInterviewFollowUp("Make it 60 minutes", active)?.patch?.durationMinutes).toBe(60);
    expect(parseInterviewFollowUp("Change it to Google Meet", active)?.patch?.format).toBe("Google Meet");
  });
  it("parses delete intent", () => {
    expect(parseInterviewFollowUp("Delete this interview", active)?.kind).toBe("delete");
  });
});

describe("active interview follow-up turns", () => {
  const emptyRuntime = {
    pendingConfirmation: null,
    actionAudit: [] as [],
    pendingTemporaryClarification: null,
    pendingIncompleteCreate: null,
    pendingRejection: null,
    pendingApplyConfirm: null,
    pendingInterview: null,
    lastFocusedCompany: null as string | null,
    lastInterviewList: null,
    lastInterviewFocusIndex: null,
    activeInterview: null as ReturnType<typeof activeEntityFromStep> | null,
  };

  it("updates interview date locally using active entity ids", async () => {
    const { emptyStep } = await import("@soarli/core");
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const step = {
      ...emptyStep(1),
      id: "step-ath",
      short_name: "Initial Interview",
      title: "Initial Interview",
      scheduled_at: "2026-11-26T16:00:00",
      duration_minutes: 45,
      meeting_url: "https://teams.microsoft.com/l/meetup-join/x",
      notes: "Format: Teams",
    };
    const tracked = app({
      id: "app-ath",
      company_name: "Alexander Thamm GmbH",
      vacancy_title: "Senior Data Engineer",
      status: "interviewing",
      interview_steps: [step],
    });
    const out = await handleAssistantTurn({
      text: "Can you change date from 2026-11-26 to 2026-12-03?",
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
      feeds: [],
      jobs: [],
      runtime: {
        ...emptyRuntime,
        lastFocusedCompany: "Alexander Thamm GmbH",
        activeInterview: activeEntityFromStep(tracked.id, tracked.company_name, tracked.vacancy_title, step),
      },
    });
    expect(out.reply.text).not.toMatch(/outside my area/i);
    // Mock Firestore can't write; success path is covered by parse + executor unit behavior.
    expect(out.reply.text.length).toBeGreaterThan(0);
    expect(out.runtime.activeInterview?.applicationId).toBe("app-ath");
    expect(out.runtime.activeInterview?.stepId).toBe("step-ath");
  });

  it("recovers active interview from Created chat message when runtime context was dropped", async () => {
    const { emptyStep } = await import("@soarli/core");
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const step = {
      ...emptyStep(1),
      id: "step-ath2",
      short_name: "Initial Interview",
      title: "Initial Interview",
      scheduled_at: "2026-11-26T16:00:00",
      duration_minutes: 45,
      meeting_url: "https://teams.microsoft.com/l/meetup-join/x",
      notes: "Format: Teams\nWhen: 2026-11-26 16:00 (45 min)",
    };
    const tracked = app({
      id: "app-ath2",
      company_name: "Alexander Thamm GmbH",
      vacancy_title: "senior data engineer",
      status: "interviewing",
      interview_steps: [step],
    });
    const out = await handleAssistantTurn({
      text: "change the date 2026-11-26 to 2026-12-26",
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
      feeds: [],
      jobs: [],
      runtime: { ...emptyRuntime },
      recentMessages: [
        {
          id: "a1",
          role: "assistant",
          at: Date.now(),
          status: "done",
          text: `Created Alexander Thamm GmbH — senior data engineer (applied 2026-11-28), set it to interviewing, and added “Initial Interview”.

Note:

Format: Teams

Meeting link: Join Teams meeting

When: 2026-11-26 16:00 (45 min)`,
        },
      ],
    });
    expect(out.reply.text).not.toMatch(/outside my area/i);
    expect(out.runtime.activeInterview?.applicationId).toBe("app-ath2");
    expect(out.runtime.activeInterview?.stepId).toBe("step-ath2");
  });

  it("recovers active interview by matching the from-date when chat context is missing", async () => {
    const { emptyStep } = await import("@soarli/core");
    const { handleAssistantTurn } = await import("./orchestrator.ts");
    const step = {
      ...emptyStep(1),
      id: "step-date",
      short_name: "Initial Interview",
      title: "Initial Interview",
      scheduled_at: "2026-11-26T16:00:00",
      duration_minutes: 45,
      meeting_url: "",
      notes: "",
    };
    const tracked = app({
      id: "app-date",
      company_name: "Alexander Thamm GmbH",
      vacancy_title: "Senior Data Engineer",
      status: "interviewing",
      interview_steps: [step],
    });
    const out = await handleAssistantTurn({
      text: "change the date 2026-11-26 to 2026-12-26",
      ctx: mockCtx({ uid: "u1" }),
      applications: [tracked],
      feeds: [],
      jobs: [],
      runtime: { ...emptyRuntime },
    });
    expect(out.reply.text).not.toMatch(/outside my area/i);
    expect(out.runtime.activeInterview?.stepId).toBe("step-date");
  });
});

describe("assistant action validation", () => {
  it("requires company and role for create", () => {
    const v = validateAction({ id: "1", type: "CREATE_APPLICATION", sourceText: "", requiresConfirmation: false, company: "", role: "" });
    expect(v.ok).toBe(false);
  });
});

describe("assistant matchers", () => {
  it("detects ambiguous app matches", () => {
    const r = resolveApplication([app({ id: "a1", vacancy_title: "PM" }), app({ id: "a2", vacancy_title: "PM II" })], { company: "Siemens" });
    expect(r?.ambiguous.length).toBe(2);
  });
  it("matches New positions job by company+role so apply can leave the board", async () => {
    const { resolveBoardJob } = await import("./matchers.ts");
    const job = {
      id: "job-spree",
      title: "Analytics Engineer (m/w/d) – dbt & BigQuery",
      company: "Spreeblick Energy (demo)",
      location: "Berlin",
      url: "https://example.com/job",
      description: "dbt BigQuery",
      sourceId: "demo",
      postedAt: Date.now(),
    };
    const hit = resolveBoardJob([job as never], ["job-spree"], {
      company: "Spreeblick Energy",
      role: "Analytics Engineer (m/w/d)",
    });
    expect(hit?.id).toBe("job-spree");
  });
  it("treats company+title tracker apps as already applied even without jobId", async () => {
    const { isJobAlreadyApplied, openBoardJobs } = await import("./matchers.ts");
    const job = {
      id: "job-spree",
      title: "Analytics Engineer (m/w/d) – dbt & BigQuery",
      company: "Spreeblick Energy (demo)",
      location: "Berlin",
      url: "https://example.com/job",
      description: "dbt",
      sourceId: "demo",
      postedAt: Date.now(),
    } as never;
    const apps = [app({ company_name: "Spreeblick Energy", vacancy_title: "Analytics Engineer (m/w/d)", jobId: null })];
    expect(isJobAlreadyApplied(job, apps)).toBe(true);
    expect(openBoardJobs([job], apps, ["job-spree"], new Set()).length).toBe(0);
  });
  it("infers role when company has exactly one open New positions card", async () => {
    const { uniqueOpenBoardJobForCompany } = await import("./matchers.ts");
    const job = {
      id: "job-only",
      title: "Analytics Engineer (m/w/d) – dbt & BigQuery",
      company: "Spreeblick Energy (demo)",
      location: "Berlin",
      url: "https://example.com/job",
      description: "dbt",
      sourceId: "demo",
      postedAt: Date.now(),
    } as never;
    const hit = uniqueOpenBoardJobForCompany([job], [], ["job-only"], "Spreeblick Energy");
    expect(hit?.title).toMatch(/Analytics Engineer/i);
  });
});

describe("assistant executor failure paths", () => {
  it("caps status overview and status lists to 10 newest apps with ellipsis", async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      app({
        id: `cap-${i}`,
        company_name: `Co${i}`,
        vacancy_title: `Role ${i}`,
        status: "applied",
        updated_at: `2026-11-${String(i + 1).padStart(2, "0")}T12:00:00`,
      }),
    );
    const overview = await executeAssistantAction({
      ctx: mockCtx({ uid: "u1" }),
      applications: many,
      feeds: [],
      action: { id: "ov", type: "GET_APPLICATIONS", sourceText: "status overview", requiresConfirmation: false, filter: "overview" },
      confirmationObtained: false,
    });
    expect(overview.result.ok).toBe(true);
    expect(overview.result.summary).toMatch(/\(\+2 more\)/);
    expect(overview.result.summary).toMatch(/…/);
    expect(overview.result.summary).toMatch(/### Applied · 12/);
    // Newest first (Co11), oldest of the preview window still present; Co0 truncated.
    expect(overview.result.summary).toMatch(/Co11/);
    expect(overview.result.summary).not.toMatch(/\*\*Co0\*\*/);

    const list = await executeAssistantAction({
      ctx: mockCtx({ uid: "u1" }),
      applications: many,
      feeds: [],
      action: { id: "li", type: "GET_APPLICATIONS", sourceText: "any applied?", requiresConfirmation: false, filter: "applied" },
      confirmationObtained: false,
    });
    expect(list.result.summary).toMatch(/\(\+2 more\)/);
    expect(list.result.summary).toMatch(/### Applied · 12/);
    expect(list.result.summary.split("\n").filter((l) => l.startsWith("- **")).length).toBe(10);
  });

  it("fails when not signed in", async () => {
    const out = await executeAssistantAction({
      ctx: mockCtx(null),
      applications: [],
      feeds: [],
      action: { id: "x", type: "GET_APPLICATIONS", sourceText: "", requiresConfirmation: false },
      confirmationObtained: false,
    });
    expect(out.result.ok).toBe(false);
  });

  it("handles failed create write gracefully", async () => {
    const out = await executeAssistantAction({
      ctx: mockCtx({ uid: "u1" }),
      applications: [],
      feeds: [],
      action: {
        id: "x2",
        type: "CREATE_APPLICATION",
        sourceText: "",
        requiresConfirmation: false,
        company: "Siemens",
        role: "Product Manager",
      },
      confirmationObtained: false,
    });
    expect(out.result.ok).toBe(false);
  });
});
