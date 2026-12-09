/**
 * Build period-scoped rejection evidence from tracker applications when the graph is unavailable.
 * Same dimensions as graph insights (stage, industry, role family, gaps); never invents reasons.
 */
import { skillId, stableId } from "./agents/ids.ts";
import { classifyRejectionStage } from "./agents/rejectionStage.ts";
import { userFacingAppNotes } from "./applicationNotes.ts";
import type { ComputedInsight, RejectionEvidenceRow } from "./graph/insights.ts";
import { computeInsightsForPeriod } from "./graph/insights.ts";
import { rejectionStageToGraph, stageId } from "./graph/stages.ts";
import { inferIndustry, inferRoleFamily } from "./graph/taxonomy.ts";
import {
  applicationAppliedDay,
  filterApplicationsByPeriod,
  type ReviewPeriod,
} from "./period.ts";
import { normalizeSkill } from "./skills.ts";
import type { Application } from "./tracker.ts";

function completedSteps(app: Application) {
  return (app.interview_steps ?? []).filter(
    (s) => s.status === "complete" || s.status === "passed" || s.status === "failed",
  );
}

function noteCount(app: Application): number {
  let n = 0;
  if (userFacingAppNotes(app)) n += 1;
  for (const step of app.interview_steps ?? []) {
    if (step.notes?.trim()) n += 1;
    if (step.interview_notes?.trim()) n += 1;
  }
  return n;
}

function gapIdsFromApp(app: Application): string[] {
  const ids = new Set<string>();
  const missing = app.card?.missingSkills;
  if (missing?.length) {
    for (const label of missing) {
      const id = skillId(normalizeSkill(label), "skill");
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/** One evidence row per rejected application (tracker-only; no Relate required). */
export function rejectionEvidenceFromApplications(apps: Application[]): RejectionEvidenceRow[] {
  const out: RejectionEvidenceRow[] = [];
  for (const app of apps) {
    if (app.status !== "rejected" || !app.id) continue;
    const rStage = rejectionStageToGraph(classifyRejectionStage(app));
    const industry = inferIndustry(`${app.company_name} ${app.job_description} ${app.vacancy_title}`);
    const role = inferRoleFamily(app.vacancy_title);
    const appliedDay = applicationAppliedDay(app);
    const appliedAt = typeof app.appliedAt === "number" && Number.isFinite(app.appliedAt) ? app.appliedAt : null;
    out.push({
      rejectionId: stableId("rej", app.id),
      applicationId: app.id,
      stageId: rStage ? stageId(rStage) : null,
      stage: rStage,
      roleFamilyId: role.id,
      roleFamily: role.name,
      industryId: industry?.id ?? null,
      industry: industry?.name ?? null,
      topicIds: [],
      gapIds: gapIdsFromApp(app),
      noteCount: noteCount(app) || (completedSteps(app).some((s) => s.interview_notes?.trim()) ? 1 : 0),
      appliedDay,
      appliedAt,
      rejectionDate: app.updated_at?.slice(0, 10) ?? app.applied_on ?? null,
    });
  }
  return out;
}

export function computePeriodInsightsFromApplications(
  userId: string,
  apps: Application[],
  period: ReviewPeriod,
  now = Date.now(),
): { insights: ComputedInsight[]; inPeriodApps: Application[]; undatedExcluded: number; rejectedInPeriod: Application[] } {
  const { inPeriod, undatedExcluded } = filterApplicationsByPeriod(apps, period, now);
  const rejectedInPeriod = inPeriod.filter((a) => a.status === "rejected");
  const rows = rejectionEvidenceFromApplications(rejectedInPeriod);
  const insights = computeInsightsForPeriod(userId, rows, period, now);
  return { insights, inPeriodApps: inPeriod, undatedExcluded, rejectedInPeriod };
}
