import type { GraphStatement } from "./types.ts";

/** Idempotent upserts — always MERGE on id; never CREATE alone for sync. */

export function mergeUser(p: { id: string; name?: string }): GraphStatement {
  return {
    name: "merge.user",
    cypher: `MERGE (u:User {id: $id}) SET u.name = coalesce($name, u.name) RETURN u.id AS id`,
    params: { id: p.id, name: p.name ?? null },
  };
}

export function mergeCompany(p: { id: string; name: string }): GraphStatement {
  return {
    name: "merge.company",
    cypher: `MERGE (c:Company {id: $id}) SET c.name = $name RETURN c.id AS id`,
    params: { id: p.id, name: p.name },
  };
}

export function mergeIndustry(p: { id: string; name: string }): GraphStatement {
  return {
    name: "merge.industry",
    cypher: `MERGE (i:Industry {id: $id}) SET i.name = $name RETURN i.id AS id`,
    params: { id: p.id, name: p.name },
  };
}

export function mergeRoleFamily(p: { id: string; name: string }): GraphStatement {
  return {
    name: "merge.roleFamily",
    cypher: `MERGE (r:RoleFamily {id: $id}) SET r.name = $name RETURN r.id AS id`,
    params: { id: p.id, name: p.name },
  };
}

export function mergeSkill(p: { id: string; name: string; category?: string }): GraphStatement {
  return {
    name: "merge.skill",
    cypher: `MERGE (s:Skill {id: $id}) SET s.name = $name, s.category = coalesce($category, s.category) RETURN s.id AS id`,
    params: { id: p.id, name: p.name, category: p.category ?? null },
  };
}

/** Cypher MERGE for a Weakness node (not Firestore WeaknessDoc merge). */
export function mergeWeaknessNode(p: { id: string; text: string; kind: "skill" | "communication" }): GraphStatement {
  return {
    name: "merge.weakness",
    cypher: `MERGE (w:Weakness {id: $id}) SET w.text = $text, w.kind = $kind RETURN w.id AS id`,
    params: { id: p.id, text: p.text, kind: p.kind },
  };
}

export function mergeTopic(p: { id: string; name: string }): GraphStatement {
  return {
    name: "merge.topic",
    cypher: `MERGE (t:Topic {id: $id}) SET t.name = $name RETURN t.id AS id`,
    params: { id: p.id, name: p.name },
  };
}

export function mergeJob(p: { id: string; title: string; url?: string; postedAt?: number | null; publishedAt?: number | null }): GraphStatement {
  return {
    name: "merge.job",
    cypher: `MERGE (j:Job {id: $id}) SET j.title = $title, j.url = coalesce($url, j.url), j.postedAt = coalesce($postedAt, j.postedAt), j.publishedAt = coalesce($publishedAt, j.publishedAt) RETURN j.id AS id`,
    params: { id: p.id, title: p.title, url: p.url ?? null, postedAt: p.postedAt ?? null, publishedAt: p.publishedAt ?? null },
  };
}

export function mergeApplication(p: {
  id: string;
  status: string;
  date?: string | null;
  appliedAt?: number | null;
  jobPostedAt?: number | null;
  cvVersion?: string | null;
  archived?: boolean;
  name?: string;
}): GraphStatement {
  return {
    name: "merge.application",
    cypher: `
MERGE (a:Application {id: $id})
SET a.status = $status,
    a.date = $date,
    a.appliedAt = $appliedAt,
    a.jobPostedAt = $jobPostedAt,
    a.cvVersion = $cvVersion,
    a.archived = coalesce($archived, false),
    a.name = coalesce($name, a.name, $id)
RETURN a.id AS id
`,
    params: {
      id: p.id,
      status: p.status,
      date: p.date ?? null,
      appliedAt: p.appliedAt ?? null,
      jobPostedAt: p.jobPostedAt ?? null,
      cvVersion: p.cvVersion ?? null,
      archived: p.archived ?? false,
      name: p.name ?? null,
    },
  };
}

export function mergeInterviewStep(p: { id: string; type: string; date?: string | null; name?: string }): GraphStatement {
  return {
    name: "merge.interviewStep",
    cypher: `MERGE (s:InterviewStep {id: $id}) SET s.type = $type, s.date = $date, s.name = coalesce($name, s.name, $id) RETURN s.id AS id`,
    params: { id: p.id, type: p.type, date: p.date ?? null, name: p.name ?? null },
  };
}

export function mergeNote(p: { id: string; text: string; name?: string }): GraphStatement {
  return {
    name: "merge.note",
    cypher: `MERGE (n:Note {id: $id}) SET n.text = $text, n.name = coalesce($name, n.name, $id) RETURN n.id AS id`,
    params: { id: p.id, text: p.text, name: p.name ?? null },
  };
}

export function mergeRejection(p: {
  id: string;
  date: string;
  reasonText?: string;
  reasonKnown: boolean;
  /** Unique label for markdown vault filenames (date alone collides). */
  name?: string;
}): GraphStatement {
  return {
    name: "merge.rejection",
    cypher: `
MERGE (r:Rejection {id: $id})
SET r.date = $date, r.reasonText = $reasonText, r.reasonKnown = $reasonKnown,
    r.name = coalesce($name, r.name, $id)
RETURN r.id AS id
`,
    params: {
      id: p.id,
      date: p.date,
      reasonText: p.reasonText ?? null,
      reasonKnown: p.reasonKnown,
      name: p.name ?? null,
    },
  };
}

export function mergeReply(p: { id: string; type: string; score: number; date: string; name?: string }): GraphStatement {
  return {
    name: "merge.reply",
    cypher: `MERGE (r:Reply {id: $id}) SET r.type = $type, r.score = $score, r.date = $date, r.name = coalesce($name, r.name, $id) RETURN r.id AS id`,
    params: { id: p.id, type: p.type, score: p.score, date: p.date, name: p.name ?? null },
  };
}

export function mergeInsight(p: {
  id: string;
  text: string;
  level: string;
  confidence: number;
  evidenceCount: number;
}): GraphStatement {
  return {
    name: "merge.insight",
    cypher: `
MERGE (i:Insight {id: $id})
SET i.text = $text, i.level = $level, i.confidence = $confidence, i.evidenceCount = $evidenceCount
RETURN i.id AS id
`,
    params: {
      id: p.id,
      text: p.text,
      level: p.level,
      confidence: p.confidence,
      evidenceCount: p.evidenceCount,
    },
  };
}

export function mergeCourse(p: {
  id: string;
  title: string;
  provider: string;
  url: string;
  hours?: number | null;
  level?: string | null;
  free: boolean;
}): GraphStatement {
  return {
    name: "merge.course",
    cypher: `
MERGE (c:Course {id: $id})
SET c.title = $title, c.provider = $provider, c.url = $url,
    c.hours = $hours, c.level = $level, c.free = $free
RETURN c.id AS id
`,
    params: {
      id: p.id,
      title: p.title,
      provider: p.provider,
      url: p.url,
      hours: p.hours ?? null,
      level: p.level ?? null,
      free: p.free,
    },
  };
}

/** Link helpers (MERGE relationship; nodes must already exist). */

export function linkUserAppliedTo(userId: string, applicationId: string): GraphStatement {
  return {
    name: "link.appliedTo",
    cypher: `
MATCH (u:User {id: $userId}), (a:Application {id: $applicationId})
MERGE (u)-[:APPLIED_TO]->(a)
RETURN u.id AS userId, a.id AS applicationId
`,
    params: { userId, applicationId },
  };
}

export function linkApplicationForJob(applicationId: string, jobId: string): GraphStatement {
  return {
    name: "link.forJob",
    cypher: `
MATCH (a:Application {id: $applicationId}), (j:Job {id: $jobId})
MERGE (a)-[:FOR]->(j)
RETURN a.id AS applicationId, j.id AS jobId
`,
    params: { applicationId, jobId },
  };
}

export function linkJobPostedBy(jobId: string, companyId: string): GraphStatement {
  return {
    name: "link.postedBy",
    cypher: `
MATCH (j:Job {id: $jobId}), (c:Company {id: $companyId})
MERGE (j)-[:POSTED_BY]->(c)
RETURN j.id AS jobId, c.id AS companyId
`,
    params: { jobId, companyId },
  };
}

export function linkCompanyIndustry(companyId: string, industryId: string): GraphStatement {
  return {
    name: "link.inIndustry",
    cypher: `
MATCH (c:Company {id: $companyId}), (i:Industry {id: $industryId})
MERGE (c)-[:IN_INDUSTRY]->(i)
RETURN c.id AS companyId, i.id AS industryId
`,
    params: { companyId, industryId },
  };
}

export function linkJobRoleFamily(jobId: string, roleFamilyId: string): GraphStatement {
  return {
    name: "link.ofRole",
    cypher: `
MATCH (j:Job {id: $jobId}), (r:RoleFamily {id: $roleFamilyId})
MERGE (j)-[:OF_ROLE]->(r)
RETURN j.id AS jobId, r.id AS roleFamilyId
`,
    params: { jobId, roleFamilyId },
  };
}

export function linkJobRequires(jobId: string, skillId: string, importance = 1): GraphStatement {
  return {
    name: "link.requires",
    cypher: `
MATCH (j:Job {id: $jobId}), (s:Skill {id: $skillId})
MERGE (j)-[r:REQUIRES]->(s)
SET r.importance = $importance
RETURN j.id AS jobId, s.id AS skillId
`,
    params: { jobId, skillId, importance },
  };
}

export function linkJobDuplicateOf(jobId: string, otherJobId: string): GraphStatement {
  return {
    name: "link.duplicateOf",
    cypher: `
MATCH (a:Job {id: $jobId}), (b:Job {id: $otherJobId})
MERGE (a)-[:DUPLICATE_OF]->(b)
RETURN a.id AS jobId, b.id AS otherJobId
`,
    params: { jobId, otherJobId },
  };
}

export function linkApplicationReached(applicationId: string, stageId: string): GraphStatement {
  return {
    name: "link.reached",
    cypher: `
MATCH (a:Application {id: $applicationId}), (s:Stage {id: $stageId})
MERGE (a)-[:REACHED]->(s)
RETURN a.id AS applicationId, s.id AS stageId
`,
    params: { applicationId, stageId },
  };
}

export function linkApplicationHasStep(applicationId: string, stepId: string): GraphStatement {
  return {
    name: "link.hasStep",
    cypher: `
MATCH (a:Application {id: $applicationId}), (s:InterviewStep {id: $stepId})
MERGE (a)-[:HAS_STEP]->(s)
RETURN a.id AS applicationId, s.id AS stepId
`,
    params: { applicationId, stepId },
  };
}

export function linkStepAtStage(stepId: string, stageId: string): GraphStatement {
  return {
    name: "link.stepAtStage",
    cypher: `
MATCH (s:InterviewStep {id: $stepId}), (st:Stage {id: $stageId})
MERGE (s)-[:AT_STAGE]->(st)
RETURN s.id AS stepId, st.id AS stageId
`,
    params: { stepId, stageId },
  };
}

export function linkStepHasNote(stepId: string, noteId: string): GraphStatement {
  return {
    name: "link.hasNote",
    cypher: `
MATCH (s:InterviewStep {id: $stepId}), (n:Note {id: $noteId})
MERGE (s)-[:HAS_NOTE]->(n)
RETURN s.id AS stepId, n.id AS noteId
`,
    params: { stepId, noteId },
  };
}

export function linkNoteMentions(
  noteId: string,
  targetId: string,
  targetLabel: "Topic" | "Skill" | "Weakness",
): GraphStatement {
  return {
    name: "link.mentions",
    cypher: `
MATCH (n:Note {id: $noteId})
MATCH (t:${targetLabel} {id: $targetId})
MERGE (n)-[:MENTIONS]->(t)
RETURN n.id AS noteId, t.id AS targetId
`,
    params: { noteId, targetId },
  };
}

export function linkRejectionPointsTo(
  rejectionId: string,
  targetId: string,
  targetLabel: "Topic" | "Skill" | "Weakness",
): GraphStatement {
  return {
    name: "link.pointsTo",
    cypher: `
MATCH (r:Rejection {id: $rejectionId})
MATCH (t:${targetLabel} {id: $targetId})
MERGE (r)-[:POINTS_TO]->(t)
RETURN r.id AS rejectionId, t.id AS targetId
`,
    params: { rejectionId, targetId },
  };
}

export function linkApplicationEndedWith(applicationId: string, rejectionId: string): GraphStatement {
  return {
    name: "link.endedWith",
    cypher: `
MATCH (a:Application {id: $applicationId}), (r:Rejection {id: $rejectionId})
MERGE (a)-[:ENDED_WITH]->(r)
RETURN a.id AS applicationId, r.id AS rejectionId
`,
    params: { applicationId, rejectionId },
  };
}

export function linkRejectionAtStage(rejectionId: string, stageId: string): GraphStatement {
  return {
    name: "link.rejectionAtStage",
    cypher: `
MATCH (r:Rejection {id: $rejectionId}), (s:Stage {id: $stageId})
MERGE (r)-[:AT_STAGE]->(s)
RETURN r.id AS rejectionId, s.id AS stageId
`,
    params: { rejectionId, stageId },
  };
}

export function linkUserHasSkill(userId: string, skillId: string, level = 1): GraphStatement {
  return {
    name: "link.hasSkill",
    cypher: `
MATCH (u:User {id: $userId}), (s:Skill {id: $skillId})
MERGE (u)-[r:HAS_SKILL]->(s)
SET r.level = $level
RETURN u.id AS userId, s.id AS skillId
`,
    params: { userId, skillId, level },
  };
}

export function linkApplicationRevealedGap(
  applicationId: string,
  gapId: string,
  gapLabel: "Skill" | "Weakness",
  source: string,
): GraphStatement {
  return {
    name: "link.revealedGap",
    cypher: `
MATCH (a:Application {id: $applicationId})
MATCH (g:${gapLabel} {id: $gapId})
MERGE (a)-[r:REVEALED_GAP]->(g)
SET r.source = $source
RETURN a.id AS applicationId, g.id AS gapId
`,
    params: { applicationId, gapId, source },
  };
}

export function linkInsightSupportedBy(insightId: string, evidenceId: string, evidenceLabel: "Rejection" | "Note" | "Reply"): GraphStatement {
  return {
    name: "link.insightSupportedBy",
    cypher: `
MATCH (i:Insight {id: $insightId})
MATCH (e:${evidenceLabel} {id: $evidenceId})
MERGE (i)-[:SUPPORTED_BY]->(e)
RETURN i.id AS insightId, e.id AS evidenceId
`,
    params: { insightId, evidenceId },
  };
}

export function linkInsightAbout(
  insightId: string,
  aboutId: string,
  aboutLabel: "Skill" | "Weakness" | "Topic" | "Stage" | "Industry" | "RoleFamily",
): GraphStatement {
  return {
    name: "link.insightAbout",
    cypher: `
MATCH (i:Insight {id: $insightId})
MATCH (a:${aboutLabel} {id: $aboutId})
MERGE (i)-[:ABOUT]->(a)
RETURN i.id AS insightId, a.id AS aboutId
`,
    params: { insightId, aboutId },
  };
}

export function mergeLearningFeedback(p: {
  id: string;
  planId: string;
  rating: string;
  reason?: string | null;
  preferredFormat?: string | null;
  at: number;
}): GraphStatement {
  return {
    name: "merge.learningFeedback",
    cypher: `
MERGE (f:LearningFeedback {id: $id})
SET f.planId = $planId, f.rating = $rating, f.reason = $reason,
    f.preferredFormat = $preferredFormat, f.at = $at
RETURN f.id AS id
`,
    params: {
      id: p.id,
      planId: p.planId,
      rating: p.rating,
      reason: p.reason ?? null,
      preferredFormat: p.preferredFormat ?? null,
      at: p.at,
    },
  };
}

/** Ids + rating enums only — never tip text. */
export function linkUserRatedCourse(
  userId: string,
  courseId: string,
  rating: string,
  reason: string | null,
  at: number,
): GraphStatement {
  return {
    name: "link.userRatedCourse",
    cypher: `
MATCH (u:User {id: $userId})
MERGE (c:Course {id: $courseId})
MERGE (u)-[r:RATED]->(c)
SET r.rating = $rating, r.reason = $reason, r.at = $at
RETURN u.id AS userId, c.id AS courseId
`,
    params: { userId, courseId, rating, reason, at },
  };
}

export function linkUserGaveFeedback(userId: string, feedbackId: string): GraphStatement {
  return {
    name: "link.userGaveFeedback",
    cypher: `
MATCH (u:User {id: $userId}), (f:LearningFeedback {id: $feedbackId})
MERGE (u)-[:GAVE]->(f)
RETURN u.id AS userId, f.id AS feedbackId
`,
    params: { userId, feedbackId },
  };
}

export function linkFeedbackAboutGap(
  feedbackId: string,
  gapId: string,
  gapLabel: "Skill" | "Weakness",
): GraphStatement {
  return {
    name: "link.feedbackAboutGap",
    cypher: `
MATCH (f:LearningFeedback {id: $feedbackId})
MATCH (g:${gapLabel} {id: $gapId})
MERGE (f)-[:ABOUT_GAP]->(g)
RETURN f.id AS feedbackId, g.id AS gapId
`,
    params: { feedbackId, gapId },
  };
}

/** Remove Insights that are only evidenced by this user's rejections (safe recompute). */
export function deleteUserInsights(userId: string): GraphStatement {
  return {
    name: "insight.deleteForUser",
    cypher: `
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(:Application)-[:ENDED_WITH]->(:Rejection)<-[:SUPPORTED_BY]-(i:Insight)
DETACH DELETE i
RETURN count(*) AS deleted
`,
    params: { userId },
  };
}

export function wipeAllUserData(): GraphStatement {
  return {
    name: "privacy.wipeAll",
    cypher: `MATCH (n) DETACH DELETE n RETURN count(*) AS deleted`,
  };
}
