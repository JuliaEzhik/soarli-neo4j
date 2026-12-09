import { describe, expect, it } from "vitest";
import type { LearningFeedbackDoc } from "./model.ts";
import {
  deriveTipPreferences,
  detectReplyKind,
  formatLengthHint,
  improveLocally,
  replyProgress,
  scoreReply,
  tipPreferencesProgressLine,
} from "./optimizer.ts";
import { routeByRules } from "./router.ts";

function fb(partial: Partial<LearningFeedbackDoc> & Pick<LearningFeedbackDoc, "id" | "rating" | "createdAt">): LearningFeedbackDoc {
  return {
    uid: "u1",
    planId: "plan_1",
    gapIds: ["gap_quantifying-impact"],
    gapLabels: ["Quantifying impact"],
    resourceIds: ["mit-resumes"],
    formats: ["article"],
    source: "chip",
    ...partial,
  };
}

const WEAK = `Dear Hiring Team,
I think I am a very hard-working team player and I am really passionate about data. I believe that I would basically be a great fit for this role because I have always been interested in analytics and I like working with numbers and people and I think I can learn things quickly if needed.
Best regards,
Julia`;

const STRONG = `Dear Kranich Delivery team,

I’m applying for the Senior Data Analyst role. In my current role I built the SQL pipeline behind our weekly operations dashboards and automated the reporting in Python, which cut preparation time by 70%. I also led an A/B test programme across 3 markets.

The role’s focus on Tableau and stakeholder reporting matches what I do every week. I designed the Tableau dashboards our country managers use, and I present the results to them monthly.

I’d welcome a conversation about how I can help Kranich Delivery make faster delivery decisions with data. My work has always been close to operations teams, and I enjoy turning messy logistics data into clear weekly priorities that people actually act on. I would bring the same habits to your team from the first week.

Best regards,
Julia`;

const JOB = { title: "Senior Data Analyst", company: "Kranich Delivery GmbH", skills: ["SQL", "Python", "Tableau", "Snowflake"] };

describe("Optimizer rubric", () => {
  it("is deterministic and scores a weak letter low on evidence, clarity and tone", () => {
    const a = scoreReply(WEAK, { job: JOB });
    expect(scoreReply(WEAK, { job: JOB })).toEqual(a);
    expect(a.kind).toBe("recruiter_email");
    expect(a.scores.evidence).toBeLessThanOrEqual(2);
    expect(a.scores.tone).toBeLessThanOrEqual(3);
    expect(a.scores.relevance).toBeLessThanOrEqual(2);
    expect(a.improvements.length).toBeGreaterThanOrEqual(1);
    expect(a.improvements.length).toBeLessThanOrEqual(3);
    expect(a.gaps).toEqual(expect.arrayContaining(["Quantifying impact", "Tailoring to the job"]));
  });

  it("rewards real numbers, named company and job skills", () => {
    const s = scoreReply(STRONG, { kind: "cover_letter", job: JOB });
    // 3 of the 4 posting skills + company named.
    expect(s.scores).toMatchObject({ evidence: 5, relevance: 4, tone: 5 });
    expect(s.overall).toBeGreaterThan(scoreReply(WEAK, { kind: "cover_letter", job: JOB }).overall + 1.5);
    expect(s.missingSkills).toEqual(["Snowflake"]);
  });

  it("rule rewrite removes hedges and adds placeholders instead of invented facts", () => {
    const r = scoreReply(WEAK, { job: JOB });
    const out = improveLocally(WEAK, r);
    expect(out).not.toMatch(/\bI think\b|\breally\b|\bbasically\b/);
    expect(out).toMatch(/passionate about data\. \[Replace the labels with one example that shows them\.\]/);
    expect(out).toMatch(/\[Add one result with your real number/);
    expect(out).not.toMatch(/\d/);
    expect(out.trim().endsWith("Julia")).toBe(true);
  });

  it("detects the kind of text", () => {
    expect(detectReplyKind(STRONG)).toBe("cover_letter");
    expect(detectReplyKind("In my last role the situation was that reporting took two days. My task was to automate it. As a result we saved a day per week.")).toBe("interview_answer");
    expect(detectReplyKind("I want to join because the product solves a real problem for city logistics.")).toBe("form_answer");
  });

  it("tracks progress and recurring weaknesses", () => {
    const e = (at: number, overall: number, ev: number, gaps: string[]) => ({ createdAt: at, overall, kind: "cover_letter" as const, scores: { relevance: 3, evidence: ev, clarity: 3, tone: 3, length: 3 }, gapLabels: gaps });
    const p = replyProgress([e(3, 3.8, 5, []), e(1, 2.4, 1, ["Quantifying impact", "Concise answers"]), e(2, 2.8, 2, ["Quantifying impact"])]);
    expect(p.points.map((x) => x.overall)).toEqual([2.4, 2.8, 3.8]);
    expect(p.trend?.evidence).toEqual({ before: 1, after: 3.5 });
    expect(p.recurring).toEqual([{ label: "Quantifying impact", count: 2 }]);
  });

  it("routes pasted text with 'rate/improve' to the Optimizer, not the Tracker", () => {
    expect(routeByRules(`Rate my cover letter:\n${STRONG}`)).toMatchObject({ agent: "optimizer", intent: "evaluate" });
    expect(routeByRules("How am I improving? Show my reply scores over time")).toMatchObject({ agent: "optimizer", intent: "progress" });
  });
});

describe("deriveTipPreferences", () => {
  it("excludes not_helpful / different resources; later helpful clears exclusion", () => {
    const prefs = deriveTipPreferences([
      fb({ id: "1", createdAt: 1, rating: "not_helpful", reason: "too_basic", resourceIds: ["mit-resumes", "sqlbolt"], formats: ["article", "course"] }),
      fb({ id: "2", createdAt: 2, rating: "helpful", resourceIds: ["mit-resumes"], formats: ["article"] }),
    ]);
    expect(prefs.excludedResourceIds).toEqual(["sqlbolt"]);
    expect(prefs.shownHelpfulIds).toEqual(["mit-resumes"]);
    expect(prefs.formatScore.article).toBe(0); // −1 then +1
    expect(prefs.formatScore.course).toBe(-1);
    expect(prefs.levelBias["gap_quantifying-impact"]).toBe(1);
  });

  it("sets too_long → shorter bias, format preference, and wrong_topic gaps", () => {
    const prefs = deriveTipPreferences([
      fb({
        id: "1",
        createdAt: 1,
        rating: "not_helpful",
        reason: "too_long",
        resourceIds: ["r4ds"],
        formats: ["book"],
        gapIds: ["sk_r"],
      }),
      fb({
        id: "2",
        createdAt: 2,
        rating: "not_helpful",
        reason: "format",
        preferredFormat: "video",
        resourceIds: ["py-tutorial"],
        formats: ["docs"],
        gapIds: ["sk_python"],
      }),
      fb({
        id: "3",
        createdAt: 3,
        rating: "not_helpful",
        reason: "wrong_topic",
        resourceIds: ["x"],
        formats: ["article"],
        gapIds: ["gap_wrong"],
      }),
    ]);
    expect(prefs.lengthBias.sk_r).toBe(-1);
    expect(prefs.preferredFormat?.sk_python).toBe("video");
    expect(prefs.wrongTopicGaps).toEqual(["gap_wrong"]);
    expect(formatLengthHint("article")).toBe("short");
    expect(formatLengthHint("course")).toBe("long");
  });

  it("builds a plain progress line from ratings only", () => {
    const rows = [
      fb({ id: "1", createdAt: 1, rating: "helpful", resourceIds: ["sqlbolt"], formats: ["course"] }),
      fb({ id: "2", createdAt: 2, rating: "helpful", resourceIds: ["mode-sql"], formats: ["course"] }),
      fb({ id: "3", createdAt: 3, rating: "not_helpful", resourceIds: ["mit-resumes"], formats: ["article"] }),
    ];
    const line = tipPreferencesProgressLine(rows);
    expect(line).toMatch(/You rated 3 sets of tips: 2 helpful/);
    expect(line).toMatch(/more courses/i);
    expect(line).toMatch(/fewer long articles/i);
    expect(line).not.toMatch(/Mira|local graph|sync|interviewCoach/i);
    expect(tipPreferencesProgressLine([])).toBeNull();
  });
});
