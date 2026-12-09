/**
 * Idempotent Firestore/tracker → Relate mirror (Part D).
 * Specialists keep writing Firestore; this layer MERGEs into the local graph.
 */
import { companyId, skillId, stableId } from "../agents/ids.ts";
import { resourceSkillIds, verifiedCatalog } from "../agents/learningCoach.ts";
import { classifyRejectionStage } from "../agents/rejectionStage.ts";
import { userFacingAppNotes } from "../applicationNotes.ts";
import type { Application, InterviewStep } from "../tracker.ts";
import { recomputeInsights, type ComputedInsight } from "./insights.ts";
import type { LearningFeedbackDoc } from "../agents/model.ts";
import {
  linkApplicationEndedWith,
  linkApplicationForJob,
  linkApplicationHasStep,
  linkApplicationReached,
  linkApplicationRevealedGap,
  linkCompanyIndustry,
  linkFeedbackAboutGap,
  linkJobPostedBy,
  linkJobRequires,
  linkJobRoleFamily,
  linkRejectionAtStage,
  linkStepAtStage,
  linkStepHasNote,
  linkUserAppliedTo,
  linkUserGaveFeedback,
  linkUserHasSkill,
  linkUserRatedCourse,
  mergeApplication,
  mergeCompany,
  mergeCourse,
  mergeIndustry,
  mergeInterviewStep,
  mergeJob,
  mergeLearningFeedback,
  mergeNote,
  mergeRejection,
  mergeRoleFamily,
  mergeSkill,
  mergeUser,
  mergeWeaknessNode,
  wipeAllUserData,
} from "./merge.ts";
import { runAll, runOrThrow } from "./session.ts";
import { rejectionStageToGraph, stageId } from "./stages.ts";
import { inferIndustry, inferRoleFamily } from "./taxonomy.ts";
import type { GraphAppStatus, GraphSession, GraphStatement, GraphStageName } from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const NO_RESPONSE_AFTER_DAYS = 28;

export interface GraphSyncResult {
  /** Named statements for the agent-trace panel (“wrote to graph”). */
  wrote: string[];
  applications: number;
  rejections: number;
  insights: ComputedInsight[];
}

export interface SyncUserOptions {
  userId: string;
  userName?: string;
  applications: Application[];
  /** User skills already known (CV / HAS_SKILL). */
  skills?: Array<{ id?: string; name: string; category?: string; level?: number }>;
  /**
   * Gap skill/weakness ids already known for this user (Firestore weaknesses / REVEALED_GAP).
   * Public catalogue courses that teach these gaps are MERGEd (no personal data).
   */
  gapIds?: string[];
  now?: Date;
  /** Recompute Part C Insights after mirroring (default true). */
  recompute?: boolean;
  /** Seed verified Learning Coach courses for `gapIds` (default true). */
  seedCourses?: boolean;
}

function teachesGapIds(r: Parameters<typeof resourceSkillIds>[0]): string[] {
  return resourceSkillIds(r);
}

/**
 * Idempotent MERGE of verified catalogue courses + TEACHES edges for the user's gap ids.
 * Public URLs only — never CV/notes. Skips silently when a gap id is unknown to the catalog.
 */
export async function seedVerifiedCatalogueCourses(
  session: GraphSession,
  gapIds: string[],
): Promise<number> {
  const want = new Set(gapIds.filter(Boolean));
  if (!want.size) return 0;
  const catalog = verifiedCatalog();
  let wrote = 0;
  for (const r of catalog) {
    const teaches = teachesGapIds(r).filter((id) => want.has(id));
    if (!teaches.length) continue;
    const courseId = `course_${r.id}`;
    await runOrThrow(
      session,
      mergeCourse({
        id: courseId,
        title: r.title,
        provider: r.provider,
        url: r.url,
        free: r.free,
        hours: null,
        level: null,
      }),
    );
    wrote += 1;
    for (const gid of teaches) {
      const isWeakness = gid.startsWith("gap_");
      if (isWeakness) {
        await runOrThrow(session, mergeWeaknessNode({ id: gid, text: gid.replace(/^gap_/, "").replace(/-/g, " "), kind: "communication" }));
      } else {
        await runOrThrow(session, mergeSkill({ id: gid, name: gid.replace(/^sk_/, "").replace(/-/g, " ") }));
      }
      await runOrThrow(session, {
        name: "link.teaches",
        cypher: `
MATCH (c:Course {id: $courseId})
MATCH (g${isWeakness ? ":Weakness" : ":Skill"} {id: $gapId})
MERGE (c)-[:TEACHES]->(g)
RETURN c.id AS courseId, g.id AS gapId
`,
        params: { courseId, gapId: gid },
      });
      wrote += 1;
    }
  }
  return wrote;
}

function graphStatus(app: Application, now: Date): GraphAppStatus {
  if (app.status === "rejected" || app.status === "withdrawn" || app.status === "offer") {
    return app.status;
  }
  if (isNoResponse(app, now)) return "no_response";
  return app.status;
}

/** No reply after 4 weeks → graph status no_response; never create a Rejection node. */
export function isNoResponse(app: Application, now = new Date()): boolean {
  if (app.status === "rejected" || app.status === "withdrawn" || app.status === "offer") return false;
  if (app.status !== "applied" && app.status !== "interviewing" && app.status !== "pre_applied") return false;
  const anchor = app.applied_on || app.created_at?.slice(0, 10);
  if (!anchor) return false;
  const t = Date.parse(anchor.length <= 10 ? `${anchor}T12:00:00` : anchor);
  if (!Number.isFinite(t)) return false;
  return now.getTime() - t >= NO_RESPONSE_AFTER_DAYS * DAY_MS;
}

function stepStage(step: InterviewStep): GraphStageName {
  const blob = `${step.short_name} ${step.title} ${step.description}`;
  if (/\bcase\b/i.test(blob)) return "case_study";
  if (/\b(final|offer)\b/i.test(blob)) return "final";
  if (/\b(tech|coding|sql|system design|take[\s-]?home)\b/i.test(blob)) return "technical";
  if (/\b(behav|star|culture|hiring manager)\b/i.test(blob)) return "hiring_manager";
  if (/\b(hr|recruiter|screen|phone)\b/i.test(blob)) return "recruiter";
  return "recruiter";
}

function rejectionDate(app: Application): string {
  const last = [...app.status_history].reverse().find((e) => e.to_status === "rejected");
  if (last?.changed_at) return last.changed_at.slice(0, 10);
  return app.updated_at?.slice(0, 10) || new Date().toISOString().slice(0, 10);
}

/** Build MERGE statements for one application (idempotent). */
export function statementsForApplication(userId: string, app: Application, now: Date): GraphStatement[] {
  const stmts: GraphStatement[] = [];
  const coId = app.company_id || companyId(app.company_name);
  const jobId = app.jobId || stableId("job", coId, app.vacancy_title);
  const status = graphStatus(app, now);
  const role = inferRoleFamily(app.vacancy_title);
  const industry = inferIndustry(`${app.company_name} ${app.job_description} ${app.vacancy_title}`);

  const cardPostedAt = Number.isFinite(app.card?.postedAt) ? app.card!.postedAt! : null;
  const cardPublishedAt = Number.isFinite(app.card?.publishedAt) ? app.card!.publishedAt! : null;
  const jobPostedAt = cardPublishedAt ?? cardPostedAt;
  const appliedAt = Number.isFinite(app.appliedAt) ? app.appliedAt! : null;

  stmts.push(mergeCompany({ id: coId, name: app.company_name }));
  stmts.push(
    mergeJob({
      id: jobId,
      title: app.vacancy_title,
      url: app.position_url || undefined,
      postedAt: cardPostedAt,
      publishedAt: cardPublishedAt,
    }),
  );
  stmts.push(mergeRoleFamily(role));
  stmts.push(linkJobRoleFamily(jobId, role.id));
  stmts.push(linkJobPostedBy(jobId, coId));
  if (industry) {
    stmts.push(mergeIndustry(industry));
    stmts.push(linkCompanyIndustry(coId, industry.id));
  }

  for (const skill of app.required_skills ?? []) {
    const sid = skillId(skill);
    if (!sid) continue;
    stmts.push(mergeSkill({ id: sid, name: skill }));
    stmts.push(linkJobRequires(jobId, sid, 1));
  }

  stmts.push(
    mergeApplication({
      id: app.id,
      status,
      date: app.applied_on,
      appliedAt,
      jobPostedAt,
      cvVersion: app.cv_version ?? null,
      archived: Boolean(app.archived),
      name: `${app.company_name} — ${app.vacancy_title}`,
    }),
  );
  stmts.push(linkUserAppliedTo(userId, app.id));
  stmts.push(linkApplicationForJob(app.id, jobId));

  // Funnel reach: applied → ats; interviewing → recruiter at least
  stmts.push(linkApplicationReached(app.id, stageId("ats_screening")));
  if (app.status === "interviewing" || app.status === "offer" || app.interview_steps.length) {
    stmts.push(linkApplicationReached(app.id, stageId("recruiter")));
  }

  const steps = [...app.interview_steps].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  for (const step of steps) {
    const stId = `${app.id}_${step.id}`;
    const gStage = stepStage(step);
    stmts.push(
      mergeInterviewStep({
        id: stId,
        type: step.short_name || step.title || "Interview",
        date: step.scheduled_at?.slice(0, 10) ?? null,
        name: `${app.company_name} · ${step.short_name || step.title || "Interview"} · ${stId}`,
      }),
    );
    stmts.push(linkApplicationHasStep(app.id, stId));
    stmts.push(linkStepAtStage(stId, stageId(gStage)));
    stmts.push(linkApplicationReached(app.id, stageId(gStage)));

    const noteBits = [
      step.notes?.trim() ? { id: `${stId}_personal`, text: step.notes.trim() } : null,
      step.interview_notes?.trim() ? { id: `${stId}_interview`, text: step.interview_notes.trim() } : null,
    ].filter(Boolean) as Array<{ id: string; text: string }>;
    for (const n of noteBits) {
      stmts.push(mergeNote({ ...n, name: `${app.company_name} · ${n.id}` }));
      stmts.push(linkStepHasNote(stId, n.id));
    }
  }

  {
    const facing = userFacingAppNotes(app);
    if (facing) {
      const nid = `${app.id}_app_notes`;
      stmts.push(mergeNote({ id: nid, text: facing, name: `${app.company_name} · application notes` }));
    }
  }

  // Rejection node only for real rejections — never for no_response
  if (app.status === "rejected") {
    const rejId = stableId("rej", app.id);
    const rStage = rejectionStageToGraph(classifyRejectionStage(app));
    const when = rejectionDate(app);
    stmts.push(
      mergeRejection({
        id: rejId,
        date: when,
        name: `${app.company_name} — ${app.vacancy_title} (${when})`,
        reasonText: undefined,
        reasonKnown: false,
      }),
    );
    stmts.push(linkApplicationEndedWith(app.id, rejId));
    if (rStage) {
      stmts.push(linkRejectionAtStage(rejId, stageId(rStage)));
      stmts.push(linkApplicationReached(app.id, stageId(rStage)));
    }
  }

  return stmts;
}

/**
 * Mirror a user's applications into Relate, then recompute Insights.
 * Safe to re-run: all writes are MERGE.
 */
export async function syncUserApplications(session: GraphSession, opts: SyncUserOptions): Promise<GraphSyncResult> {
  const now = opts.now ?? new Date();
  const wrote: string[] = [];
  let rejections = 0;

  await runOrThrow(session, mergeUser({ id: opts.userId, name: opts.userName }));
  wrote.push("merge.user");

  for (const skill of opts.skills ?? []) {
    const id = skill.id || skillId(skill.name);
    if (!id) continue;
    await runOrThrow(session, mergeSkill({ id, name: skill.name, category: skill.category }));
    await runOrThrow(session, linkUserHasSkill(opts.userId, id, skill.level ?? 1));
    wrote.push("merge.skill", "link.hasSkill");
  }

  for (const app of opts.applications) {
    if (!app.id) continue;
    const stmts = statementsForApplication(opts.userId, app, now);
    await runAll(session, stmts);
    wrote.push(...stmts.map((s) => s.name));
    if (app.status === "rejected") rejections += 1;
  }

  if (opts.seedCourses !== false && opts.gapIds?.length) {
    const n = await seedVerifiedCatalogueCourses(session, opts.gapIds);
    if (n) wrote.push("merge.course");
  }

  let insights: ComputedInsight[] = [];
  if (opts.recompute !== false) {
    const out = await recomputeInsights(session, opts.userId);
    insights = out.insights;
    wrote.push("insight.recompute");
  }

  return {
    wrote: [...new Set(wrote)],
    applications: opts.applications.length,
    rejections,
    insights,
  };
}

/** Part G — wipe the local graph (OPFS / demo store). Does not touch Firestore. */
export async function deleteMyGraph(session: GraphSession): Promise<{ deleted: number }> {
  const env = await runOrThrow(session, wipeAllUserData());
  const deleted = typeof env.rows[0]?.deleted === "number" ? env.rows[0].deleted : 0;
  return { deleted };
}

/** Sync a weakness gap revealed by an application (Job Scout / Optimizer). */
export async function syncRevealedGap(
  session: GraphSession,
  applicationId: string,
  gap: { id: string; text: string; kind: "skill" | "communication" },
  source: string,
): Promise<void> {
  if (gap.kind === "skill") {
    await runOrThrow(session, mergeSkill({ id: gap.id, name: gap.text }));
    await runOrThrow(session, linkApplicationRevealedGap(applicationId, gap.id, "Skill", source));
  } else {
    await runOrThrow(session, mergeWeaknessNode({ id: gap.id, text: gap.text, kind: gap.kind }));
    await runOrThrow(session, linkApplicationRevealedGap(applicationId, gap.id, "Weakness", source));
  }
}

/**
 * Mirror one tip-rating doc into Relate: User-[:RATED]->Course and LearningFeedback-[:ABOUT_GAP]->Skill/Weakness.
 * Ids and rating enums only — never free text.
 */
export async function syncLearningFeedback(
  session: GraphSession,
  userId: string,
  doc: LearningFeedbackDoc,
): Promise<void> {
  await runOrThrow(session, mergeUser({ id: userId }));
  await runOrThrow(
    session,
    mergeLearningFeedback({
      id: doc.id,
      planId: doc.planId,
      rating: doc.rating,
      reason: doc.reason ?? null,
      preferredFormat: doc.preferredFormat ?? null,
      at: doc.createdAt,
    }),
  );
  await runOrThrow(session, linkUserGaveFeedback(userId, doc.id));

  for (const resourceId of doc.resourceIds) {
    const courseId = resourceId.startsWith("course_") ? resourceId : `course_${resourceId}`;
    await runOrThrow(
      session,
      linkUserRatedCourse(userId, courseId, doc.rating, doc.reason ?? null, doc.createdAt),
    );
  }

  for (let i = 0; i < doc.gapIds.length; i++) {
    const gapId = doc.gapIds[i]!;
    const label = doc.gapLabels[i] ?? gapId.replace(/^(sk_|gap_)/, "").replace(/-/g, " ");
    const isWeakness = gapId.startsWith("gap_");
    if (isWeakness) {
      await runOrThrow(session, mergeWeaknessNode({ id: gapId, text: label, kind: "communication" }));
      await runOrThrow(session, linkFeedbackAboutGap(doc.id, gapId, "Weakness"));
    } else {
      await runOrThrow(session, mergeSkill({ id: gapId, name: label }));
      await runOrThrow(session, linkFeedbackAboutGap(doc.id, gapId, "Skill"));
    }
  }
}
