import { extractSkills, normalizeSkill } from "../skills.ts";
import { REPLY_CRITERIA, type LearningFeedbackDoc, type ReplyCriterion, type ReplyKind } from "./model.ts";

export const REPLY_KIND_LABEL: Record<ReplyKind, string> = {
  cover_letter: "cover letter",
  recruiter_email: "recruiter email",
  form_answer: "application form answer",
  interview_answer: "interview answer",
};

export const CRITERION_LABEL: Record<ReplyCriterion, string> = {
  relevance: "Relevance",
  evidence: "Evidence",
  clarity: "Clarity",
  tone: "Tone",
  length: "Length",
};

/** Target word ranges per kind (an interview answer ≈ 1–2 minutes spoken). */
export const LENGTH_TARGET: Record<ReplyKind, [number, number]> = {
  cover_letter: [180, 350],
  recruiter_email: [40, 150],
  form_answer: [60, 200],
  interview_answer: [80, 250],
};

export interface ReplyJob {
  title: string;
  company: string;
  skills: string[];
}

export interface RubricResult {
  kind: ReplyKind;
  scores: Record<ReplyCriterion, number>;
  overall: number;
  improvements: string[];
  /** Communication gaps (become shared weakness nodes). */
  gaps: string[];
  wordCount: number;
  /** Job skills the reply doesn't mention. */
  missingSkills: string[];
  /** Phrases worth replacing (hedges, clichés). */
  flagged: string[];
}

const GREETING = /^(dear|hi|hello|hey|hallo|good (morning|afternoon)|sehr geehrte|liebe[rs]?)\b/i;
const SIGNOFF = /\n\s*(best( regards| wishes)?|kind regards|warm regards|regards|sincerely|yours|thanks|thank you|cheers|mit freundlichen grüßen|viele grüße|beste grüße)[,!.]?\s*(\n|$)/i;
const METRIC = /(?<![\w-])(\d+(?:[.,]\d+)?\s?(%|percent|x\b|k\b|m\b|€|eur\b|\$|hours?|hrs?|days?|weeks?|users?|customers?|people|reports?|dashboards?|markets?|countries)|[€$]\s?\d+)/gi;
const ACTION = /\b(built|led|launched|reduced|increased|cut|grew|improved|automated|designed|delivered|created|migrated|implemented|analy[sz]ed|owned|shipped|saved|introduced|developed|optimi[sz]ed|scaled|negotiated|managed|trained|set up)\b/gi;
const HEDGES = /\b(i think|i believe|i feel like|maybe|perhaps|kind of|sort of|a bit|somewhat|just|really|very|basically|actually|hopefully)\b/gi;
const CLICHES = /\b(hard[- ]working|team player|passionate about|go-getter|think outside the box|self-starter|detail-oriented|results-driven|dynamic|synergy|fast learner|highly motivated|perfectionist)\b/gi;
const NEGATIVE = /\b(unfortunately|i know i (don'?t|do not) have|although i (lack|don'?t have)|i'?m sorry|sorry for|i only have|not much experience|no experience)\b/gi;
const INFORMAL = /\b(lol|btw|gonna|wanna|hey there|u\b|thx)\b|!!|[\u{1F300}-\u{1FAFF}]/giu;
const YEAR = /^(19|20)\d{2}$/;

export function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

function sentencesOf(text: string): string[] {
  return text
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => wordsOf(s).length >= 3);
}

/** Best guess at what was pasted. The UI can override it. */
export function detectReplyKind(text: string): ReplyKind {
  const t = text.trim();
  const words = wordsOf(t).length;
  const letter = GREETING.test(t) || SIGNOFF.test(t);
  if (letter) return words > 160 || /\b(apply|applying|application) for\b/i.test(t) ? "cover_letter" : "recruiter_email";
  if (/\b(in my (last|previous|current) (role|job)|the situation was|my task was|as a result)\b/i.test(t)) return "interview_answer";
  return "form_answer";
}

function clamp(n: number): number {
  return Math.max(1, Math.min(5, Math.round(n)));
}

function metrics(text: string): string[] {
  return (text.match(METRIC) ?? []).filter((m) => !YEAR.test(m.trim()));
}

function uniq(items: string[]): string[] {
  return [...new Set(items.map((s) => s.toLowerCase().replace(/\bi\b/g, "I")))];
}

/**
 * Deterministic rubric (1–5 per criterion) so scores are comparable over time.
 * Nothing here calls a model.
 */
export function scoreReply(text: string, opts: { kind?: ReplyKind; job?: ReplyJob | null } = {}): RubricResult {
  const kind = opts.kind ?? detectReplyKind(text);
  const words = wordsOf(text).length;
  const sentences = sentencesOf(text);
  const job = opts.job ?? null;
  const improvements: Array<{ c: ReplyCriterion; tip: string }> = [];
  const gaps: string[] = [];

  // Relevance: posting skills and company/role named.
  let relevance = 3;
  let missingSkills: string[] = [];
  if (job) {
    const want = [...new Set(job.skills.map(normalizeSkill))].slice(0, 8);
    const have = new Set(extractSkills(text).map(normalizeSkill));
    const hits = want.filter((s) => have.has(s));
    missingSkills = want.filter((s) => !have.has(s));
    const company = job.company.replace(/\s*\(demo\)\s*$/i, "").replace(/\s+(gmbh|ag|se|inc\.?|ltd\.?)$/i, "").trim();
    const namesCompany = company.length > 1 && text.toLowerCase().includes(company.toLowerCase());
    const ratio = want.length ? hits.length / Math.min(4, want.length) : 0.5;
    relevance = clamp(1 + Math.min(1, ratio) * 3 + (namesCompany || kind === "interview_answer" ? 1 : 0));
    if (relevance <= 3) {
      const miss = missingSkills.slice(0, 2);
      improvements.push({
        c: "relevance",
        tip: `Tie it to this job: ${miss.length ? `the ad asks for ${miss.join(" and ")} — if you’ve used ${miss.length > 1 ? "them" : "it"}, say where` : "mention what the role needs"}${namesCompany || kind === "interview_answer" ? "" : `, and name ${company}`}.`,
      });
      gaps.push("Tailoring to the job");
    }
  }

  // Evidence: real numbers, concrete actions, an example.
  const nums = metrics(text);
  const actions = uniq(text.match(ACTION) ?? []);
  const example = /\b(for example|for instance|e\.g\.|when i|in my (last|previous|current) role|at my (last|previous|current))\b/i.test(text);
  const evidence = clamp(1 + (nums.length ? 2 : 0) + (nums.length >= 2 ? 1 : 0) + (actions.length >= 2 ? 1 : 0) + (example && !nums.length ? 1 : 0));
  if (evidence <= 3) {
    improvements.push({
      c: "evidence",
      tip: nums.length
        ? "Add one more concrete result: what changed because of your work — use your real number."
        : `Show impact with one real number (time saved, % change, volume, users)${actions[0] ? ` — e.g. after “${actions[0]}”` : ""}. If you don’t know it exactly, use an honest estimate you can defend.`,
    });
    gaps.push("Quantifying impact");
  }

  // Clarity: sentence length, very long sentences, hedging.
  const avg = sentences.length ? sentences.reduce((n, s) => n + wordsOf(s).length, 0) / sentences.length : words;
  const long = sentences.filter((s) => wordsOf(s).length > 30).length;
  const hedges = text.match(HEDGES) ?? [];
  const clarity = clamp(5 - (avg > 22 ? 1 : 0) - (avg > 28 ? 1 : 0) - Math.min(2, long) - (hedges.length >= 3 ? 1 : 0));
  if (clarity <= 3) {
    improvements.push({
      c: "clarity",
      tip: `${long ? `Split ${long === 1 ? "the sentence" : `the ${long} sentences`} over 30 words. ` : avg > 22 ? `Shorter sentences (now ~${Math.round(avg)} words on average; aim for under 20). ` : ""}${hedges.length >= 3 ? `Cut hedges like “${uniq(hedges).slice(0, 3).join("”, “")}”.` : ""}`.trim(),
    });
    gaps.push("Concise answers");
  }

  // Tone: greeting / sign-off for letters, negativity, clichés, informality.
  const cliches = uniq(text.match(CLICHES) ?? []);
  const negative = uniq(text.match(NEGATIVE) ?? []);
  const informal = (text.match(INFORMAL) ?? []).length;
  const letter = kind === "cover_letter" || kind === "recruiter_email";
  const missingFrame = letter ? (GREETING.test(text.trim()) ? 0 : 1) + (SIGNOFF.test(text) ? 0 : 1) : 0;
  const tone = clamp(5 - Math.min(2, cliches.length) - Math.min(2, negative.length) - (informal ? 1 : 0) - missingFrame * 0.5);
  if (tone <= 3) {
    const bits = [
      cliches.length ? `replace “${cliches.slice(0, 2).join("”, “")}” with a specific example that shows it` : "",
      negative.length ? `drop apologetic phrasing (“${negative[0]}”) — lead with what you bring` : "",
      informal ? "keep it professional (no slang or emojis)" : "",
      missingFrame ? "add a greeting and a sign-off" : "",
    ].filter(Boolean);
    improvements.push({ c: "tone", tip: `${bits.join("; ").replace(/^./, (c) => c.toUpperCase())}.` });
    if (cliches.length) gaps.push("Specific, cliché-free wording");
    if (negative.length) gaps.push("Confident framing");
  }

  // Length vs. the target for this kind.
  const [lo, hi] = LENGTH_TARGET[kind];
  const off = words < lo ? (lo - words) / lo : words > hi ? (words - hi) / hi : 0;
  const length = off === 0 ? 5 : off <= 0.25 ? 4 : off <= 0.5 ? 3 : off <= 1 ? 2 : 1;
  if (length <= 3) {
    improvements.push({ c: "length", tip: words > hi ? `Trim to under ${hi} words (now ${words}). Keep the strongest example, drop the rest.` : `Too short for a ${REPLY_KIND_LABEL[kind]} (${words} words; aim for ${lo}–${hi}). Add one concrete example.` });
    if (words > hi) gaps.push("Concise answers");
  }

  const scores = { relevance, evidence, clarity, tone, length } as Record<ReplyCriterion, number>;
  const overall = Math.round((REPLY_CRITERIA.reduce((n, c) => n + scores[c], 0) / REPLY_CRITERIA.length) * 10) / 10;
  const top = improvements.sort((a, b) => scores[a.c] - scores[b.c]).slice(0, 3);
  return {
    kind,
    scores,
    overall,
    improvements: top.map((i) => i.tip),
    gaps: [...new Set(gaps)],
    wordCount: words,
    missingSkills,
    flagged: [...uniq(hedges), ...cliches, ...negative],
  };
}

/** Rule-based improved version: removes hedges, flags clichés, adds honest placeholders. Never adds facts. */
export function improveLocally(text: string, r: RubricResult): string {
  let out = text.replace(/\b(i think|i believe|i feel like) (that )?/gi, "").replace(/\b(just|really|very|basically|actually) /gi, "");
  out = out.replace(/[^.!?\n]+[.!?]?/g, (sentence) => {
    CLICHES.lastIndex = 0;
    return CLICHES.test(sentence) ? `${sentence.trimEnd()} [Replace the labels with one example that shows them.]` : sentence;
  });
  out = out.replace(/(^|[.!?]\s+)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
  const additions: string[] = [];
  if (r.scores.evidence <= 3) additions.push("[Add one result with your real number: what changed, by how much.]");
  if (r.missingSkills.length && r.scores.relevance <= 3) additions.push(`[If you’ve used ${r.missingSkills.slice(0, 2).join(" or ")}, add one line on where.]`);
  const letter = r.kind === "cover_letter" || r.kind === "recruiter_email";
  if (letter && !GREETING.test(out.trim())) out = `Dear [name],\n\n${out}`;
  if (additions.length) {
    const sign = out.match(SIGNOFF);
    out = sign?.index != null ? `${out.slice(0, sign.index).trimEnd()}\n\n${additions.join(" ")}${out.slice(sign.index)}` : `${out.trimEnd()}\n\n${additions.join(" ")}`;
  }
  if (letter && !SIGNOFF.test(out)) out = `${out.trimEnd()}\n\nBest regards,\n[Your name]`;
  return out.trim();
}

/** Gemini Nano rewrite (on-device). Gets the reply and the rubric tips — never the CV. */
export function optimizerPrompt(text: string, r: RubricResult, job: ReplyJob | null): string {
  return [
    `Improve this ${REPLY_KIND_LABEL[r.kind]} written by a job seeker${job ? ` for "${job.title}" at ${job.company}` : ""}.`,
    "Apply these improvements:",
    ...r.improvements.map((i) => `- ${i}`),
    "Rules: keep every fact as written; do NOT add employers, numbers, dates, tools or achievements that aren't in the text.",
    "Where a number or example is needed but missing, insert a bracketed placeholder like [your result].",
    `Keep the same language and roughly ${Math.min(r.wordCount, LENGTH_TARGET[r.kind][1])} words. Return only the improved text.`,
    "",
    `Text: """${text.slice(0, 3000)}"""`,
  ].join("\n");
}

export interface ProgressPoint {
  at: number;
  overall: number;
  kind: ReplyKind;
  scores: Record<ReplyCriterion, number>;
}

export interface ReplyProgress {
  points: ProgressPoint[];
  /** Mean per criterion: first half vs second half of history (needs ≥ 2 evaluations). */
  trend: Record<ReplyCriterion, { before: number; after: number }> | null;
  /** Gap list: communication weaknesses that recur across evaluations. */
  recurring: Array<{ label: string; count: number }>;
}

export function replyProgress(evals: Array<{ createdAt: number; overall: number; kind: ReplyKind; scores: Record<ReplyCriterion, number>; gapLabels: string[] }>): ReplyProgress {
  const points = [...evals].sort((a, b) => a.createdAt - b.createdAt).map((e) => ({ at: e.createdAt, overall: e.overall, kind: e.kind, scores: e.scores }));
  let trend: ReplyProgress["trend"] = null;
  if (points.length >= 2) {
    const mid = Math.floor(points.length / 2);
    const mean = (rows: ProgressPoint[], c: ReplyCriterion) => Math.round((rows.reduce((n, p) => n + p.scores[c], 0) / rows.length) * 10) / 10;
    trend = Object.fromEntries(REPLY_CRITERIA.map((c) => [c, { before: mean(points.slice(0, mid), c), after: mean(points.slice(mid), c) }])) as ReplyProgress["trend"];
  }
  const counts = new Map<string, number>();
  for (const e of evals) for (const g of new Set(e.gapLabels)) counts.set(g, (counts.get(g) ?? 0) + 1);
  const recurring = [...counts.entries()].filter(([, n]) => n >= 2 || evals.length === 1).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  return { points, trend, recurring };
}

/** Catalogue length hint from format only — never guess content. */
export type FormatLengthHint = "short" | "medium" | "long";

export function formatLengthHint(format: string): FormatLengthHint {
  if (format === "docs" || format === "article") return "short";
  if (format === "course" || format === "programme" || format === "book") return "long";
  return "medium";
}

export interface TipPreferences {
  /** Rated not_helpful or different — don't show again (later helpful clears). */
  excludedResourceIds: string[];
  /** Rated helpful — can reference as "you found this helpful". */
  shownHelpfulIds: string[];
  /** +1 helpful, −1 not_helpful, per format. */
  formatScore: Record<string, number>;
  /** too_basic → +1 (harder), too_advanced → −1 (easier). */
  levelBias: Record<string, -1 | 0 | 1>;
  /** too_long → −1 (shorter first). */
  lengthBias: Record<string, -1 | 0 | 1>;
  preferredFormat?: Record<string, string>;
  /** User said the gap itself is wrong. */
  wrongTopicGaps: string[];
}

/**
 * Turn stored tip ratings into ranking preferences for Learning Coach.
 * Pure / deterministic. Recent ratings win (processed oldest → newest).
 */
export interface DeriveTipPreferencesOpts {
  /**
   * When set, only feedback from this period (plus legacy rows without scopePeriod)
   * shapes ranking. Never changes evidence levels or notes.
   */
  scopePeriod?: "all history" | "last 30 days" | "last week" | null;
  scopeIndustry?: string | null;
}

/** Feedback that may re-rank tips for the current AnswerScope. */
export function feedbackForScope(
  feedback: LearningFeedbackDoc[],
  opts?: DeriveTipPreferencesOpts | null,
): LearningFeedbackDoc[] {
  if (!opts?.scopePeriod) return feedback;
  const period = opts.scopePeriod;
  const industry = opts.scopeIndustry?.trim().toLowerCase() || null;
  return feedback.filter((doc) => {
    if (!doc.scopePeriod) return true; // legacy rows apply everywhere
    if (doc.scopePeriod !== period) return false;
    if (industry && doc.scopeIndustry && doc.scopeIndustry.trim().toLowerCase() !== industry) return false;
    return true;
  });
}

export function deriveTipPreferences(
  feedback: LearningFeedbackDoc[],
  opts?: DeriveTipPreferencesOpts | null,
): TipPreferences {
  const sorted = [...feedbackForScope(feedback, opts)].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  const excluded = new Set<string>();
  const helpful = new Set<string>();
  const formatScore: Record<string, number> = {};
  const levelBias: Record<string, -1 | 0 | 1> = {};
  const lengthBias: Record<string, -1 | 0 | 1> = {};
  const preferredFormat: Record<string, string> = {};
  const wrongTopic = new Set<string>();

  for (const doc of sorted) {
    if (doc.rating === "helpful") {
      for (const id of doc.resourceIds) {
        excluded.delete(id);
        helpful.add(id);
      }
      for (const f of doc.formats) {
        formatScore[f] = (formatScore[f] ?? 0) + 1;
      }
    } else if (doc.rating === "not_helpful" || doc.rating === "different") {
      for (const id of doc.resourceIds) {
        helpful.delete(id);
        excluded.add(id);
      }
      if (doc.rating === "not_helpful") {
        for (const f of doc.formats) {
          formatScore[f] = (formatScore[f] ?? 0) - 1;
        }
      }
    }

    if (doc.reason === "too_basic") {
      for (const g of doc.gapIds) levelBias[g] = 1;
    } else if (doc.reason === "too_advanced") {
      for (const g of doc.gapIds) levelBias[g] = -1;
    }
    if (doc.reason === "too_long") {
      for (const g of doc.gapIds) lengthBias[g] = -1;
    }
    if (doc.reason === "wrong_topic") {
      for (const g of doc.gapIds) wrongTopic.add(g);
    }
    if (doc.preferredFormat) {
      for (const g of doc.gapIds) preferredFormat[g] = doc.preferredFormat;
    }
  }

  return {
    excludedResourceIds: [...excluded].sort(),
    shownHelpfulIds: [...helpful].sort(),
    formatScore,
    levelBias,
    lengthBias,
    ...(Object.keys(preferredFormat).length ? { preferredFormat } : {}),
    wrongTopicGaps: [...wrongTopic].sort(),
  };
}

function formatPhrase(format: string, plural: boolean): string {
  const map: Record<string, [string, string]> = {
    article: ["article", "articles"],
    course: ["course", "courses"],
    video: ["video", "videos"],
    book: ["book", "books"],
    docs: ["docs page", "docs pages"],
    programme: ["programme", "programmes"],
  };
  const pair = map[format] ?? [format, `${format}s`];
  return plural ? pair[1] : pair[0];
}

/**
 * One plain line for Optimizer progress from tip ratings only.
 * Example: "You rated 3 sets of tips: 2 helpful. Next time I'll show more courses and fewer long articles."
 */
export function tipPreferencesProgressLine(
  feedback: LearningFeedbackDoc[],
  prefs: TipPreferences = deriveTipPreferences(feedback),
): string | null {
  if (!feedback.length) return null;
  const sets = feedback.length;
  const helpfulCount = feedback.filter((f) => f.rating === "helpful").length;
  const head = `You rated ${sets} set${sets === 1 ? "" : "s"} of tips: ${helpfulCount} helpful.`;

  const liked = Object.entries(prefs.formatScore)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const disliked = Object.entries(prefs.formatScore)
    .filter(([, s]) => s < 0)
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));

  const bits: string[] = [];
  if (liked[0]) bits.push(`more ${formatPhrase(liked[0][0], true)}`);
  const longDisliked = disliked.filter(([f]) => formatLengthHint(f) === "long" || f === "article");
  if (longDisliked[0]) {
    bits.push(`fewer long ${formatPhrase(longDisliked[0][0] === "article" ? "article" : longDisliked[0][0], true)}`);
  } else if (disliked[0] && (!liked[0] || disliked[0][0] !== liked[0][0])) {
    bits.push(`fewer ${formatPhrase(disliked[0][0], true)}`);
  }

  if (!bits.length) return head;
  return `${head} Next time I'll show ${bits.join(" and ")}.`;
}
