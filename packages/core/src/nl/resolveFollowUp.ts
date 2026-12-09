import { feedbackSourceFromText, parseLearningFeedbackText } from "../agents/learningFeedback.ts";
import type { AgentId, RouteDecision, SpecialistId } from "../agents/types.ts";
import { inferIndustry, inferRoleFamily } from "../graph/taxonomy.ts";
import type { ConversationFocus } from "./context.ts";
import { findCompanyMention } from "./guards.ts";
import { normalizeText } from "./normalize.ts";
import { hardRoute, scoreIntents } from "./score.ts";

export interface FollowUpResolution {
  decision: RouteDecision;
  /** Trace note, always starts with "resolved from context:". */
  note: string;
}

function decide(
  agent: AgentId,
  intent: string,
  reason: string,
  args: Record<string, unknown> = {},
  followUps?: RouteDecision["followUps"],
): RouteDecision {
  return { agent, intent, args, confidence: 1, source: "context", reason, followUps };
}

function parsePeriod(t: string): string | null {
  if (/\b(?:all history|all time|entire history)\b/i.test(t)) return "all history";
  if (/\b(?:last|past) 30 days\b/i.test(t)) return "last 30 days";
  if (/\b(?:last week|(?:last|past) 7 days)\b/i.test(t)) return "last week";
  return null;
}

function ordinalIndex(t: string, n: number): number | null {
  if (/\b(the )?first\b|\bnumber 1\b|\b#1\b|\bone\b/i.test(t) && !/\bsecond|third|last\b/i.test(t)) return 0;
  if (/\b(the )?second\b|\bnumber 2\b|\b#2\b|\btwo\b/i.test(t)) return 1;
  if (/\b(the )?third\b|\bnumber 3\b|\b#3\b|\bthree\b/i.test(t)) return 2;
  if (/\b(the )?last\b|\bfinal one\b/i.test(t)) return Math.max(0, n - 1);
  const m = t.match(/\b(?:number|no\.?|#)\s*(\d+)\b/i) || t.match(/\b(\d+)(?:st|nd|rd|th)?\s+one\b/i);
  if (m) {
    const i = Number(m[1]) - 1;
    return i >= 0 && i < n ? i : null;
  }
  return null;
}

function namedListItem(t: string, focus: ConversationFocus): (typeof focus.lastListItems)[0] | null {
  for (const item of focus.lastListItems) {
    const label = normalizeText(item.label);
    const company = item.company ? normalizeText(item.company) : "";
    if (label && t.includes(label)) return item;
    if (company && t.includes(company)) return item;
  }
  return null;
}

function looksLikeTopicChange(text: string, companies: string[]): boolean {
  const t = text.trim();
  if (t.length < 12) return false;
  if (
    /^(and |what about|how about|the |yes|sure|ok|make it|rewrite|why\b|which ones|show me|details|more |only |anything |last |all time|use all history|stay with|do it|go ahead|ja bitte)/i.test(
      t,
    )
  ) {
    return false;
  }
  if (hardRoute(t, { companies })) return true;
  const top = scoreIntents(t, { companies })[0];
  return Boolean(top && top.score >= 0.85);
}

/**
 * Resolve short follow-ups against ConversationFocus before normal routing.
 * Returns null when there is no recent focus or the message starts a new topic.
 */
export function resolveFollowUp(
  text: string,
  focus: ConversationFocus | null | undefined,
  hints: { companies?: string[] } = {},
): FollowUpResolution | null {
  if (!focus?.lastAgent || focus.turnsSinceFocus > 3) return null;
  const raw = text.trim();
  if (!raw) return null;
  const companies = hints.companies ?? [];
  if (looksLikeTopicChange(raw, companies)) return null;

  const t = normalizeText(raw);
  const company = findCompanyMention(raw, companies);

  // Learning scope chips / typed period switch ("Use all history for tips", "Stay with last week…").
  if (focus.lastAgent === "learningCoach") {
    const learnPeriod = parsePeriod(raw);
    if (learnPeriod && (/\b(for )?tips\b/i.test(raw) || /\buse all history\b|\bstay with\b/i.test(raw))) {
      return {
        decision: decide("learningCoach", "recommend", "resolved from context: learning scope period", {
          period: learnPeriod,
        }),
        note: `resolved from context: learning scope ${learnPeriod}`,
      };
    }
  }

  // Tip feedback after a learning answer (chips or typed). Only when a plan is in focus.
  if (focus.lastLearningPlanId && focus.pendingLearningFeedback) {
    const fb = parseLearningFeedbackText(raw, focus.pendingLearningFeedback);
    if (fb) {
      return {
        decision: decide("learningCoach", "feedback", "resolved from context: learning tip feedback", {
          planId: focus.lastLearningPlanId,
          resourceIds: focus.lastLearningResourceIds,
          formats: focus.lastLearningFormats,
          gapIds: focus.lastLearningGapIds,
          gapLabels: focus.lastLearningGapLabels,
          rating: fb.rating,
          reason: fb.reason,
          preferredFormat: fb.preferredFormat,
          skipReason: fb.skipReason,
          source: feedbackSourceFromText(raw),
        }),
        note: `resolved from context: learning feedback ${fb.rating ?? "reason"}`,
      };
    }
  }

  // Affirm last offered chip / handoff (draft only — never send).
  if (/^(yes|yep|yeah|sure|ok|okay|go ahead|do it|yes do it|please do|ja|ja bitte)([.!\s]|$)/i.test(raw)) {
    if (focus.lastOffer?.to && focus.lastOffer.intent) {
      return {
        decision: decide(focus.lastOffer.to, focus.lastOffer.intent, "resolved from context: accepted offer", {
          ...focus.lastOffer.args,
          ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
        }),
        note: `resolved from context: accepted offer “${focus.lastOffer.label}”`,
      };
    }
    if (focus.lastOffer?.value) {
      // Chip that submits a full phrase — route that value instead.
      return {
        decision: decide(focus.lastAgent, focus.lastIntent || "general", "resolved from context: accepted chip", {
          ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
          chipValue: focus.lastOffer.value,
        }),
        note: `resolved from context: accepted chip “${focus.lastOffer.label}”`,
      };
    }
    return null;
  }

  // Rewrite / style the last draft.
  if (/\b(make it shorter|make it longer|more casual|more formal|rewrite( it)?|shorter|longer|casual|formal)\b/i.test(t)) {
    const style = /\bshorter\b/i.test(t)
      ? "shorter"
      : /\blonger\b/i.test(t)
        ? "longer"
        : /\bcasual\b/i.test(t)
          ? "casual"
          : /\bformal\b/i.test(t)
            ? "formal"
            : "rewrite";
    const agent: AgentId =
      focus.lastAgent === "optimizer" || focus.lastAgent === "writer" ? focus.lastAgent : "writer";
    const intent = agent === "optimizer" ? "evaluate" : focus.lastIntent === "cover_letter" ? "cover_letter" : "recruiter_reply";
    return {
      decision: decide(agent, intent, "resolved from context: rewrite draft", {
        ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
        draftRef: focus.lastDraftRef ?? "last_draft",
        style,
        rewrite: true,
      }),
      note: `resolved from context: ${style} draft`,
    };
  }

  // Expand evidence of the last answer.
  if (/^(why\??|which ones\??|show me|details|which applications\??)[.!?]*$/i.test(raw) || /\bwhich ones\b|\bshow me the (apps|applications|ones)\b/i.test(t)) {
    return {
      decision: decide("manager", "general", "resolved from context: expand evidence", {
        graphKind: focus.lastGraphKind ?? undefined,
        expandEvidence: true,
        ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
        ...(focus.lastFilter ?? {}),
      }),
      note: "resolved from context: expand evidence",
    };
  }

  // Period / industry / role filters on the same graph or list intent.
  const period = parsePeriod(raw);
  const industryHint = inferIndustry(raw);
  const roleHint = /\bonly\b/i.test(t) ? inferRoleFamily(raw) : null;
  if (
    (period || industryHint || (roleHint && roleHint.id !== "rf_other") || /\bwhat about\b|\band (for|about)\b/i.test(t)) &&
    (focus.lastGraphKind || focus.lastAgent === "manager" || focus.lastAgent === "tracker" || focus.lastAgent === "jobScout")
  ) {
    // Company swap: "and for SAP?" / "what about Zalando?"
    if (company && /\b(and|what about|how about|for)\b/i.test(t) && !industryHint) {
      const agent = focus.lastAgent!;
      const intent = focus.lastIntent || "legacy";
      return {
        decision: decide(agent, intent, "resolved from context: same intent, new company", {
          company,
          graphKind: focus.lastGraphKind ?? undefined,
        }),
        note: `resolved from context: same intent for ${company}`,
      };
    }
    if (period && focus.lastAgent === "tracker" && !focus.lastGraphKind) {
      return {
        decision: decide("tracker", "legacy", "resolved from context: list with period", {
          ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
          period,
        }),
        note: `resolved from context: tracker list ${period}`,
      };
    }
    if (focus.lastGraphKind || (focus.lastAgent === "manager" && (period || industryHint))) {
      const args: Record<string, unknown> = {
        graphKind: focus.lastGraphKind ?? "whatWentWrong",
        ...(period ? { period } : focus.lastPeriod ? { period: focus.lastPeriod } : {}),
        ...(industryHint ? { industry: industryHint.name } : {}),
        ...(roleHint && roleHint.id !== "rf_other" ? { roleFamily: roleHint.name } : {}),
      };
      return {
        decision: decide("manager", "general", "resolved from context: filter last graph/report", args),
        note: `resolved from context: filter ${[period, industryHint?.name, roleHint?.name].filter(Boolean).join(", ")}`,
      };
    }
  }

  // Learning format filter.
  if (focus.lastAgent === "learningCoach" && /\b(video|videos|shorter|kurz|kurzvideo)\b/i.test(t)) {
    return {
      decision: decide("learningCoach", "recommend", "resolved from context: format filter", {
        format: "video",
      }),
      note: "resolved from context: learning format video",
    };
  }

  // Ordinal / named item from last list.
  if (focus.lastListItems.length) {
    const idx = ordinalIndex(t, focus.lastListItems.length);
    const named = namedListItem(t, focus);
    const item = named ?? (idx !== null ? focus.lastListItems[idx] : null);
    if (item) {
      const companyForItem = item.company || company || focus.lastCompany || undefined;
      if (/\bcv\b|\bresume\b|\blebenslauf\b/i.test(t)) {
        return {
          decision: decide("jobScout", "cv_tips", "resolved from context: list item → CV tips", {
            company: companyForItem,
            jobRef: item.ref,
          }),
          note: `resolved from context: CV tips for “${item.label}”`,
        };
      }
      if (/\bdraft\b|\bwrite\b|\bnudge\b|\bfollow[\s-]?up\b/i.test(t)) {
        return {
          decision: decide("followUp", "plan_for_company", "resolved from context: list item → draft nudge", {
            company: companyForItem,
          }, [{ to: "writer" as SpecialistId, intent: "follow_up_email", args: { company: companyForItem } }]),
          note: `resolved from context: draft for “${item.label}”`,
        };
      }
      return {
        decision: decide(focus.lastAgent!, focus.lastIntent || "legacy", "resolved from context: list ordinal", {
          company: companyForItem,
          listRef: item.ref,
          listLabel: item.label,
        }),
        note: `resolved from context: list item “${item.label}”`,
      };
    }
  }

  // Tracker details for focused company.
  if (focus.lastCompany && /\b(interview|status|stand)\b/i.test(t) && /\b(and |what about|how about|when|there)\b/i.test(t)) {
    return {
      decision: decide("tracker", "legacy", "resolved from context: tracker details for focused company", {
        company: focus.lastCompany,
        ...( /\binterview\b/i.test(t) ? { askInterview: true } : { askStatus: true }),
      }),
      note: `resolved from context: ${focus.lastCompany} details`,
    };
  }

  // Same intent, new company (generic).
  if (company && focus.lastIntent && /\b(and|what about|how about|for the .+ one)\b/i.test(t)) {
    return {
      decision: decide(focus.lastAgent!, focus.lastIntent, "resolved from context: same intent, new company", {
        company,
        graphKind: focus.lastGraphKind ?? undefined,
      }),
      note: `resolved from context: ${focus.lastIntent} for ${company}`,
    };
  }

  return null;
}
