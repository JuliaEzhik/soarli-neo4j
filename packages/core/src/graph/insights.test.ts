import { describe, expect, it } from "vitest";
import { companyId } from "../agents/ids.ts";
import { insightLevelForEvidence } from "./evidence.ts";
import {
  computeInsightsFromEvidence,
  notesAgreeInCluster,
  parseEvidenceRows,
  recomputeInsights,
  type RejectionEvidenceRow,
} from "./insights.ts";
import {
  linkApplicationEndedWith,
  linkApplicationForJob,
  linkCompanyIndustry,
  linkJobPostedBy,
  linkJobRoleFamily,
  linkRejectionAtStage,
  linkUserAppliedTo,
  mergeApplication,
  mergeCompany,
  mergeIndustry,
  mergeJob,
  mergeRejection,
  mergeRoleFamily,
  mergeUser,
} from "./merge.ts";
import { openNodeGraph } from "./nodeDriver.ts";
import { whatWentWrong } from "./queries.ts";
import { applySchema, runAll, runOrThrow } from "./session.ts";
import { stageId } from "./stages.ts";

describe("insightLevelForEvidence", () => {
  it("follows Part C thresholds", () => {
    expect(insightLevelForEvidence(1)).toBe("observation");
    expect(insightLevelForEvidence(2)).toBe("possible_pattern");
    expect(insightLevelForEvidence(2, true)).toBe("pattern");
    expect(insightLevelForEvidence(3)).toBe("pattern");
  });
});

describe("computeInsightsFromEvidence (pure)", () => {
  const base = (n: number, stage: string, extras: Partial<RejectionEvidenceRow> = {}): RejectionEvidenceRow => ({
    rejectionId: `rej_${n}`,
    applicationId: `app_${n}`,
    stageId: stageId(stage as "ats_screening"),
    stage: stage as RejectionEvidenceRow["stage"],
    roleFamilyId: null,
    roleFamily: null,
    industryId: null,
    industry: null,
    topicIds: [],
    gapIds: [],
    noteCount: 0,
    ...extras,
  });

  it("one rejection → observation only, no invented reason", () => {
    const insights = computeInsightsFromEvidence("u1", [base(1, "ats_screening")]);
    expect(insights).toHaveLength(1);
    expect(insights[0].level).toBe("observation");
    expect(insights[0].text).toMatch(/Observation/);
    expect(insights[0].text).toMatch(/No pattern claimed/);
    expect(insights[0].text).not.toMatch(/because you lack/i);
  });

  it("two rejections at same stage → possible_pattern", () => {
    const insights = computeInsightsFromEvidence("u1", [base(1, "technical"), base(2, "technical")]);
    const stage = insights.find((i) => i.dimension === "stage");
    expect(stage?.level).toBe("possible_pattern");
    expect(stage?.evidenceCount).toBe(2);
  });

  it("three rejections at same stage → pattern", () => {
    const insights = computeInsightsFromEvidence("u1", [
      base(1, "technical"),
      base(2, "technical"),
      base(3, "technical"),
    ]);
    expect(insights.find((i) => i.dimension === "stage")?.level).toBe("pattern");
  });

  it("two + agreeing notes → pattern", () => {
    const rows = [
      base(1, "technical", { topicIds: ["topic_sql"], noteCount: 1 }),
      base(2, "technical", { topicIds: ["topic_sql"], noteCount: 1 }),
    ];
    expect(notesAgreeInCluster(rows)).toBe(true);
    expect(computeInsightsFromEvidence("u1", rows).find((i) => i.dimension === "stage")?.level).toBe("pattern");
  });

  it("does not emit industry observation from a single rejection", () => {
    const insights = computeInsightsFromEvidence("u1", [
      base(1, "ats_screening", { industryId: "ind_fintech", industry: "FinTech" }),
    ]);
    expect(insights.every((i) => i.dimension !== "industry")).toBe(true);
  });
});

describe("recomputeInsights on Relate", () => {
  it("writes observation then upgrades when more evidence lands", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      await applySchema(session);
      const uid = "user_mira";
      const co = companyId("Acme");
      const ind = "ind_fintech";
      const rf = "rf_data";

      await runAll(session, [
        mergeUser({ id: uid, name: "Mira" }),
        mergeCompany({ id: co, name: "Acme" }),
        mergeIndustry({ id: ind, name: "FinTech" }),
        mergeRoleFamily({ id: rf, name: "Data" }),
        mergeJob({ id: "job_1", title: "Analyst" }),
        mergeApplication({ id: "app_1", status: "rejected", date: "2026-10-01" }),
        mergeRejection({ id: "rej_1", date: "2026-10-08", reasonKnown: false }),
        linkUserAppliedTo(uid, "app_1"),
        linkApplicationForJob("app_1", "job_1"),
        linkJobPostedBy("job_1", co),
        linkCompanyIndustry(co, ind),
        linkJobRoleFamily("job_1", rf),
        linkApplicationEndedWith("app_1", "rej_1"),
        linkRejectionAtStage("rej_1", stageId("ats_screening")),
      ]);

      let out = await recomputeInsights(session, uid);
      expect(out.wrote).toBeGreaterThanOrEqual(1);
      expect(out.insights.every((i) => i.level === "observation")).toBe(true);

      const ww1 = await runOrThrow(session, whatWentWrong({ userId: uid, applicationId: "app_1" }));
      expect(ww1.rows.length).toBeGreaterThanOrEqual(1);
      expect(ww1.rows[0]?.level).toBe("observation");

      await runAll(session, [
        mergeJob({ id: "job_2", title: "Analyst II" }),
        mergeApplication({ id: "app_2", status: "rejected", date: "2026-11-01" }),
        mergeRejection({ id: "rej_2", date: "2026-11-08", reasonKnown: false }),
        linkUserAppliedTo(uid, "app_2"),
        linkApplicationForJob("app_2", "job_2"),
        linkJobPostedBy("job_2", co),
        linkJobRoleFamily("job_2", rf),
        linkApplicationEndedWith("app_2", "rej_2"),
        linkRejectionAtStage("rej_2", stageId("ats_screening")),
      ]);

      out = await recomputeInsights(session, uid);
      const stageInsight = out.insights.find((i) => i.dimension === "stage" && i.key === "ats_screening");
      expect(stageInsight?.level).toBe("possible_pattern");
      expect(stageInsight?.evidenceCount).toBe(2);

      const ww2 = await runOrThrow(session, whatWentWrong({ userId: uid }));
      expect(ww2.rows.some((r) => r.level === "possible_pattern")).toBe(true);
    } finally {
      session.close?.();
    }
  });
});

describe("parseEvidenceRows", () => {
  it("normalises query rows", () => {
    const rows = parseEvidenceRows([
      {
        rejectionId: "r1",
        applicationId: "a1",
        stageId: "stage_technical",
        stage: "technical",
        roleFamilyId: null,
        roleFamily: null,
        industryId: null,
        industry: null,
        topicIds: ["topic_sql"],
        gapIds: [],
        noteCount: 1,
      },
    ]);
    expect(rows[0].topicIds).toEqual(["topic_sql"]);
  });
});
