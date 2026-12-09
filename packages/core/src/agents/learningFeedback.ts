/**
 * Learning-tip feedback: ask once, parse chip/NL replies, never change evidence levels.
 * Storage helpers are deterministic (ids + enums only — no free text).
 */
import { normalizeText } from "../nl/normalize.ts";
import type { ResourceFormat } from "./learningCoach.ts";
import type { LearningPlan } from "./learningPlan.ts";
import type { LearningFeedbackDoc } from "./model.ts";
import { stableId } from "./ids.ts";

export type TipRating = "helpful" | "not_helpful" | "different";
export type TipReason = "too_basic" | "too_advanced" | "too_long" | "wrong_topic" | "format";
export type FeedbackPendingStep = "rate" | "reason" | "format";

export const FEEDBACK_QUESTION = "Were these tips helpful?";
export const FEEDBACK_REASON_QUESTION = "What was off?";
export const FEEDBACK_FORMAT_QUESTION = "Which format?";

export interface ParsedLearningFeedback {
  rating?: TipRating;
  reason?: TipReason;
  preferredFormat?: ResourceFormat;
  /** User skipped the reason follow-up. */
  skipReason?: boolean;
}

export interface FeedbackChip {
  label: string;
  value: string;
}

export function planResourceIds(plan: Pick<LearningPlan, "uniqueResources">): string[] {
  return plan.uniqueResources.map((r) => r.resource.id);
}

export function planFormats(plan: Pick<LearningPlan, "uniqueResources">): ResourceFormat[] {
  return [...new Set(plan.uniqueResources.map((r) => r.resource.format))];
}

export function shouldAskTipFeedback(
  plan: Pick<LearningPlan, "id" | "uniqueResources">,
  ratedPlanIds: string[] | null | undefined,
): boolean {
  if (!plan.uniqueResources.length) return false;
  if (!plan.id) return false;
  return !(ratedPlanIds ?? []).includes(plan.id);
}

export function appendFeedbackQuestion(markdown: string, question = FEEDBACK_QUESTION): string {
  const base = markdown.trimEnd();
  if (!base) return question;
  if (base.includes(question)) return base;
  return `${base}\n\n${question}`;
}

export function feedbackRatingChips(): FeedbackChip[] {
  return [
    { label: "Yes, helpful", value: "Yes, helpful" },
    { label: "Not really", value: "Not really" },
    { label: "Show me different ones", value: "Show me different ones" },
  ];
}

export function feedbackReasonChips(): FeedbackChip[] {
  return [
    { label: "Too basic", value: "Too basic" },
    { label: "Too advanced", value: "Too advanced" },
    { label: "Too long", value: "Too long" },
    { label: "Wrong topic", value: "Wrong topic" },
    { label: "Prefer another format", value: "Prefer another format" },
    { label: "Skip", value: "Skip" },
  ];
}

const FORMAT_CHIP: Record<ResourceFormat, FeedbackChip> = {
  article: { label: "Article", value: "Prefer articles" },
  course: { label: "Course", value: "Prefer courses" },
  video: { label: "Video", value: "Prefer videos" },
  book: { label: "Book", value: "Prefer books" },
  docs: { label: "Docs", value: "Prefer docs" },
  programme: { label: "Programme", value: "Prefer programmes" },
};

export function feedbackFormatChips(formats: ResourceFormat[]): FeedbackChip[] {
  const uniq = [...new Set(formats)];
  return uniq.map((f) => FORMAT_CHIP[f]).filter(Boolean);
}

/** Formats available in the catalogue for the plan's gap skill labels (Phase 1: plan resources only). */
export function formatsForPlanGaps(plan: Pick<LearningPlan, "uniqueResources">): ResourceFormat[] {
  return planFormats(plan);
}

/**
 * Parse a user message as tip feedback. Call only when ConversationFocus has a learning plan pending.
 * Returns null when the text is not feedback.
 */
export function parseLearningFeedbackText(
  text: string,
  pending: FeedbackPendingStep | null | undefined = "rate",
): ParsedLearningFeedback | null {
  const raw = text.trim();
  if (!raw) return null;
  const t = normalizeText(raw);

  if (pending === "format" || /^(prefer )?(articles?|courses?|videos?|books?|docs|programmes?)\b/i.test(raw) || /\bprefer (articles?|courses?|videos?|books?|docs|programmes?)\b/i.test(t)) {
    const preferredFormat = formatFromText(t);
    if (preferredFormat) return { rating: "not_helpful", reason: "format", preferredFormat };
  }

  if (pending === "reason" || pending === "format") {
    if (/^(skip|überspringen|keine angabe)([.!\s]|$)/i.test(raw) || t === "skip") {
      return { rating: "not_helpful", skipReason: true };
    }
    const reason = reasonFromText(t);
    if (reason) return { rating: "not_helpful", reason };
    if (pending === "reason" && /prefer another format|andere[sr]? format|anderes format/i.test(t)) {
      return { rating: "not_helpful", reason: "format" };
    }
  }

  if (
    /^(yes,? helpful|helpful|that helped|thanks?,? useful|useful|hilfreich)([.!\s]|$)/i.test(raw) ||
    /\b(that helped|thanks?,? (that was )?useful|were helpful|sehr hilfreich)\b/i.test(t) ||
    t === "yes helpful" ||
    t === "hilfreich"
  ) {
    return { rating: "helpful" };
  }

  if (
    /^(not really|not useful|not helpful|nicht hilfreich)([.!\s]|$)/i.test(raw) ||
    /\b(not useful|not helpful|didn'?t help|nicht hilfreich)\b/i.test(t)
  ) {
    return { rating: "not_helpful" };
  }

  if (
    /^(show me different ones|other tips please|something else)([.!\s]|$)/i.test(raw) ||
    /\b(show me (something else|different( ones)?|other tips)|other tips please|zeig mir andere|andere tipps)\b/i.test(t)
  ) {
    return { rating: "different" };
  }

  // Standalone reason phrases even when pending is still "rate" (typed feedback).
  const reason = reasonFromText(t);
  if (reason) return { rating: "not_helpful", reason };

  return null;
}

function reasonFromText(t: string): TipReason | null {
  if (/\b(too basic|zu einfach|zu basic)\b/i.test(t)) return "too_basic";
  if (/\b(too advanced|zu schwer|zu fortgeschritten)\b/i.test(t)) return "too_advanced";
  if (/\b(too long|zu lang|these are too long)\b/i.test(t)) return "too_long";
  if (/\b(wrong topic|falsches thema|wrong subject)\b/i.test(t)) return "wrong_topic";
  if (/\b(prefer another format|anderes format|andere[sr]? format)\b/i.test(t)) return "format";
  return null;
}

function formatFromText(t: string): ResourceFormat | null {
  if (/\barticles?\b/.test(t)) return "article";
  if (/\bcourses?\b/.test(t)) return "course";
  if (/\bvideos?\b/.test(t)) return "video";
  if (/\bbooks?\b/.test(t)) return "book";
  if (/\bdocs\b/.test(t)) return "docs";
  if (/\bprogrammes?\b/.test(t)) return "programme";
  return null;
}

/** True when the reply is complete enough to persist (not waiting on reason/format chips). */
export function isFinalLearningFeedback(parsed: ParsedLearningFeedback): boolean {
  if (!parsed.rating) return false;
  if (parsed.rating === "helpful" || parsed.rating === "different") return true;
  if (parsed.skipReason) return true;
  if (parsed.reason === "format") return Boolean(parsed.preferredFormat);
  return Boolean(parsed.reason);
}

export function feedbackSourceFromText(text: string): "chip" | "text" {
  const raw = text.trim();
  const chips = [
    ...feedbackRatingChips(),
    ...feedbackReasonChips(),
    ...feedbackFormatChips(["article", "course", "video", "book", "docs", "programme"]),
  ];
  return chips.some((c) => c.value === raw) ? "chip" : "text";
}

export function buildLearningFeedbackDoc(input: {
  uid: string;
  planId: string;
  gapIds: string[];
  gapLabels: string[];
  resourceIds: string[];
  formats: string[];
  rating: TipRating;
  reason?: TipReason;
  preferredFormat?: string;
  source: "chip" | "text";
  now?: number;
  /** Scope the tips were shown under — stored for scoped re-ranking only. */
  scopePeriod?: LearningFeedbackDoc["scopePeriod"];
  scopeIndustry?: string;
  scopeRejectionIds?: string[];
}): LearningFeedbackDoc {
  const now = input.now ?? Date.now();
  const id = stableId(
    "lfb",
    input.planId,
    input.rating,
    input.reason ?? "",
    input.preferredFormat ?? "",
    input.scopePeriod ?? "",
    now,
  );
  return {
    id,
    uid: input.uid,
    createdAt: now,
    planId: input.planId,
    gapIds: [...input.gapIds],
    gapLabels: [...input.gapLabels],
    resourceIds: [...input.resourceIds],
    formats: [...input.formats],
    rating: input.rating,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.preferredFormat ? { preferredFormat: input.preferredFormat } : {}),
    source: input.source,
    ...(input.scopePeriod ? { scopePeriod: input.scopePeriod } : {}),
    ...(input.scopeIndustry ? { scopeIndustry: input.scopeIndustry } : {}),
    ...(input.scopeRejectionIds?.length ? { scopeRejectionIds: [...input.scopeRejectionIds] } : {}),
  };
}

export interface WrongTopicContext {
  origin?: "your_notes" | "cv_analysis" | "stage_template";
  company?: string;
  stage?: string;
  label?: string;
}

/** Plain wrong-topic reply — never changes evidence level. */
export function wrongTopicAck(ctx: WrongTopicContext = {}): string {
  let basis = "your applications and notes";
  if (ctx.origin === "your_notes") basis = "your interview notes";
  else if (ctx.origin === "cv_analysis") basis = "comparing your CV with the posting";
  else if (ctx.origin === "stage_template") {
    const stage = ctx.stage || "this stage";
    const company = ctx.company;
    basis = company ? `your ${stage} rejection at ${company}` : `a typical rejection at ${stage}`;
  }
  return `Got it. These tips came from ${basis}. Should I look at your rejections again, or do you want to add notes about what happened?`;
}

/** Short plain ack after a rating. */
export function feedbackAck(parsed: ParsedLearningFeedback, wrongTopic?: WrongTopicContext): string {
  if (parsed.rating === "helpful") {
    return "Glad they helped — I'll keep tips like these in mind.";
  }
  if (parsed.rating === "different") {
    return "Here are different tips for the same gaps:";
  }
  if (parsed.skipReason) {
    return "Got it. I'll avoid repeating those tips.";
  }
  if (parsed.reason === "too_basic") {
    return "Thanks, I'll skip those and look for something more in-depth next time.";
  }
  if (parsed.reason === "too_advanced") {
    return "Thanks — next time I'll aim for gentler starting points.";
  }
  if (parsed.reason === "too_long") {
    return "Thanks — I'll prefer shorter reads next time.";
  }
  if (parsed.reason === "wrong_topic") {
    return wrongTopicAck(wrongTopic);
  }
  if (parsed.reason === "format" && parsed.preferredFormat) {
    return `Thanks — I'll prefer ${parsed.preferredFormat} next time when I can.`;
  }
  if (parsed.reason === "format") {
    return FEEDBACK_FORMAT_QUESTION;
  }
  if (parsed.rating === "not_helpful") {
    return FEEDBACK_REASON_QUESTION;
  }
  return "Thanks for the feedback.";
}

/** All user-visible tip-feedback strings (for forbidden-word checks). */
export function allLearningFeedbackUserStrings(): string[] {
  return [
    FEEDBACK_QUESTION,
    FEEDBACK_REASON_QUESTION,
    FEEDBACK_FORMAT_QUESTION,
    ...feedbackRatingChips().map((c) => c.label),
    ...feedbackReasonChips().map((c) => c.label),
    ...feedbackFormatChips(["article", "course", "video", "book", "docs", "programme"]).map((c) => c.label),
    feedbackAck({ rating: "helpful" }),
    feedbackAck({ rating: "different" }),
    feedbackAck({ rating: "not_helpful", skipReason: true }),
    feedbackAck({ rating: "not_helpful", reason: "too_basic" }),
    feedbackAck({ rating: "not_helpful", reason: "too_advanced" }),
    feedbackAck({ rating: "not_helpful", reason: "too_long" }),
    feedbackAck({ rating: "not_helpful", reason: "wrong_topic" }),
    feedbackAck({ rating: "not_helpful", reason: "format", preferredFormat: "course" }),
    differentTipsIntro(["Quantifying impact"], "too_basic"),
    differentTipsIntro(["SQL"], "too_advanced"),
    differentTipsIntro(["SQL"], "too_long"),
    differentTipsIntro(["SQL"]),
    wrongTopicAck({ origin: "your_notes" }),
    wrongTopicAck({ origin: "cv_analysis" }),
    wrongTopicAck({ origin: "stage_template", company: "Siemens (demo)", stage: "CV screening" }),
  ];
}

/** Intro when returning a replacement tip set after feedback. */
export function differentTipsIntro(gapLabels: string[], reason?: TipReason): string {
  const gaps = gapLabels.length ? gapLabels.join(", ") : "these gaps";
  if (reason === "too_basic") {
    return `Here are different tips for ${gaps} (you said the last ones were too basic):`;
  }
  if (reason === "too_advanced") {
    return `Here are different tips for ${gaps} (you said the last ones were too advanced):`;
  }
  if (reason === "too_long") {
    return `Here are different tips for ${gaps} (you said the last ones were too long):`;
  }
  return `Here are different tips for ${gaps}:`;
}
