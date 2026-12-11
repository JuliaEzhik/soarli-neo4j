import { feedbackSourceFromText, parseLearningFeedbackText } from "../agents/learningFeedback.ts";
import type { AgentId, RouteDecision, SpecialistId } from "../agents/types.ts";
import { inferIndustry, inferRoleFamily } from "../graph/taxonomy.ts";
import { isStrictCreateApplicationCommand } from "../industryBreakdown.ts";
import { isAnswerScopeFresh } from "../answerScope.ts";
import { isPeriodFollowUp, parsePeriod } from "../period.ts";
import { extractSkills } from "../skills.ts";
import type { ConversationFocus } from "./context.ts";
import { findCompanyMention, isSpecialistCommand, maskCompanyMentions } from "./guards.ts";
import {
  meaningCandidates,
  pickMeaning,
  type MeaningCandidate,
} from "./meaning.ts";
import { normalizeText } from "./normalize.ts";
import { hasDeictic, ownIntent } from "./ownIntent.ts";
import { resolvePositionTarget } from "./positionTarget.ts";
import { asksIndustryFocus, asksSearchFocus, isLearningAsk } from "./registry.ts";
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
    /^(and |what about|how about|und |the |yes|yep|sure|ok|make it|make my cv|rewrite|ok rewrite|why\b|which ones|show me|details|more |only |anything |last |this |the month|the week|all time|overall|use all history|stay with|do it|go ahead|ja bitte|can you tell me|something i can|search online|how many stages)/i.test(
      t,
    )
  ) {
    return false;
  }
  if (hardRoute(t, { companies })) return true;
  const top = scoreIntents(t, { companies })[0];
  return Boolean(top && top.score >= 0.85);
}

function learningFollowUp(
  raw: string,
  focus: ConversationFocus,
): FollowUpResolution {
  const inherited = isAnswerScopeFresh(focus.turnsSinceFocus) ? focus.lastScope : null;
  const period = parsePeriod(raw) ?? inherited?.period ?? undefined;
  const target = resolvePositionTarget(raw, focus);
  if (target.kind === "ask") {
    return {
      decision: decide("manager", "ask_position_target", "resolved from context: which position for learning", {
        question: target.question,
        chips: target.chips,
      }),
      note: "resolved from context: which position for learning",
    };
  }
  const targetArg =
    target.kind === "one"
      ? {
          title: target.position.title,
          company: target.position.company,
          applicationId: target.position.applicationId,
          industry: target.row.industry,
          roleFamily: target.row.roleFamily,
          applicationIds: target.row.applicationIds,
        }
      : target.kind === "all"
        ? {
            titles: target.positions.map((p) => p.title),
            applicationIds: target.rows.flatMap((r) => r.applicationIds ?? []),
            industries: [...new Set(target.rows.map((r) => r.industry).filter(Boolean))],
            roleFamilies: [...new Set(target.rows.map((r) => r.roleFamily).filter(Boolean))],
          }
        : undefined;
  return {
    decision: decide("learningCoach", "recommend", "resolved from context: learning ask", {
      ...(period ? { period } : {}),
      ...(inherited && (!period || inherited.period === period) ? { scope: inherited } : {}),
      ...(targetArg ? { target: targetArg } : {}),
    }),
    note: "resolved from context: learning ask",
  };
}

function explainLastFollowUp(
  raw: string,
  focus: ConversationFocus,
  companies: string[],
  tEarly: string,
): FollowUpResolution {
  const rawNoCompany = maskCompanyMentions(raw, companies);
  if (
    focus.lastGraphKind === "whatWentWrong" &&
    /\b(cv|resume|role|dbt|airflow|skill|because of)\b/i.test(tEarly) &&
    !/\bpositions?\b/i.test(tEarly) &&
    !/^(?:and|only|what about|how about|und)\s+[\w &.+-]{2,40}\??$/i.test(raw.trim())
  ) {
    return {
      decision: decide("manager", "explain_last", "resolved from context: explain last review", {
        kind: "rejectionReview",
        ...(focus.lastScope ? { scope: focus.lastScope } : {}),
      }),
      note: "resolved from context: explain last review",
    };
  }
  const industryHintEarly = inferIndustry(rawNoCompany);
  const unknown =
    /\bunknown industry\b|\bindustry not known\b|\bunbekannt\b/i.test(tEarly) ? "(unknown industry)" : null;
  return {
    decision: decide("manager", "explain_last", "resolved from context: explain last answer", {
      kind: focus.lastAnswer?.kind ?? focus.lastGraphKind ?? undefined,
      key: unknown ?? industryHintEarly?.name ?? undefined,
      compare: /\bbetter|worse|compare|vs\b/i.test(tEarly),
    }),
    note: "resolved from context: explain last answer",
  };
}

/** Apply a meaning candidate chosen by specificity (or Nano). */
export function followUpFromMeaning(
  meaning: MeaningCandidate,
  text: string,
  focus: ConversationFocus,
  companies: string[] = [],
): FollowUpResolution | null {
  const raw = text.trim();
  const tEarly = normalizeText(raw);
  switch (meaning.id) {
    case "specialist_command":
      return null;
    case "where_to_apply":
      return {
        decision: decide("jobScout", "top_matches", "resolved from meaning: where to apply"),
        note: "resolved from meaning: where to apply",
      };
    case "learning":
      if (isStrictCreateApplicationCommand(raw)) return null;
      return learningFollowUp(raw, focus);
    case "search_focus":
    case "industry_focus":
    case "industry_advice":
    case "position_advice":
      return {
        decision: decide("manager", "general", "resolved from meaning: recommend search targets", {
          graphKind: "whereToFocus",
          industryOnly:
            meaning.id === "industry_focus" ||
            meaning.id === "industry_advice" ||
            Boolean(meaning.args.industryOnly) ||
            asksIndustryFocus(raw),
          positionAdvice:
            meaning.id === "position_advice" || Boolean(meaning.args.positionAdvice),
        }),
        note: "resolved from meaning: recommend search targets",
      };
    case "positions_list":
      if (!(focus.lastAnswer || focus.lastScope) || !isAnswerScopeFresh(focus.turnsSinceFocus)) return null;
      return {
        decision: decide("manager", "list_positions", "resolved from meaning: list positions behind last answer"),
        note: "resolved from meaning: list positions behind last answer",
      };
    case "draft":
    case "tracker":
    case "interview_prep":
    case "cv_advice":
    case "greeting":
    case "rejection_review":
    case "industry_rejections":
      return null;
    case "positions_behind_last_answer":
      if (!(focus.lastAnswer || focus.lastScope) || !isAnswerScopeFresh(focus.turnsSinceFocus)) return null;
      return {
        decision: decide("manager", "list_positions", "resolved from meaning: list positions behind last answer"),
        note: "resolved from meaning: list positions behind last answer",
      };
    case "explain_last":
      if (isStrictCreateApplicationCommand(raw)) return null;
      return explainLastFollowUp(raw, focus, companies, tEarly);
    default:
      return null;
  }
}

export type ResolveFollowUpHints = {
  companies?: string[];
  /** Pre-chosen meaning (e.g. after on-device Nano). When set, skips re-picking. */
  meaning?: MeaningCandidate | null;
};

/**
 * Resolve short follow-ups against ConversationFocus before normal routing.
 * Returns null when there is no recent focus or the message starts a new topic.
 * Competing meanings are collected first; specificity (not pattern order) picks the route.
 */
export function resolveFollowUp(
  text: string,
  focus: ConversationFocus | null | undefined,
  hints: ResolveFollowUpHints = {},
): FollowUpResolution | null {
  if (!focus?.lastAgent || focus.turnsSinceFocus > 3) return null;
  const raw = text.trim();
  if (!raw) return null;
  // Explicit Writer / Follow-up / interview-prep commands skip follow-up resolution.
  if (isSpecialistCommand(raw)) return null;
  const companies = hints.companies ?? [];
  const rawNoCompany = maskCompanyMentions(raw, companies);
  const tEarly = normalizeText(raw);
  const own = ownIntent(raw, companies).own;

  if (focus.lastScope && focus.lastAgent === "manager" &&
      (focus.lastGraphKind === "rejectionsByIndustry" || focus.lastGraphKind === "whatWentWrong") &&
      /^(?:(?:and|so)\s+)?(?:what (?:should|can|could) i (?:improve|work on|do better|change)|how (?:can|could|should) i improve)(?: (?:first|next|here|my applications|based on my rejections|for these applications))?[?!. ]*$/i.test(raw)) {
    const note = "resolved from context: improve the applications just discussed";
    return { decision: decide("manager", "improve_applications", note), note };
  }

  // Hypothesis tests against the reviewed cohort beat generic explain-last meanings.
  if (!own && focus.lastScope && (focus.lastAnswer?.kind === "rejectionReview" || focus.lastGraphKind === "whatWentWrong") &&
      /\b(because|cause[ds]?|due to|reason|blame|factor|affect|driv(?:e|ing)|could it be|is it|was it|what if|do you think|the problem|responsible|liegt es an|wegen)\b/i.test(raw) &&
      !/^(?:please\s+)?(?:draft|write|learn|schedule|move|show|list|review|filter|search)\b/i.test(raw) &&
      !isStrictCreateApplicationCommand(raw) &&
      !isLearningAsk(raw) &&
      !asksSearchFocus(raw)) {
    const industry = inferIndustry(rawNoCompany)?.name;
    const skill = extractSkills(raw)[0];
    const factor = industry || /\b(industr(?:y|ies)|sector|field|branche)\b/i.test(raw) ? "industry"
      : skill ? "skill" : /\b(roles?|position|job type)\b/i.test(raw) ? "role"
      : /\b(cv|résumé|resume|screening)\b/i.test(raw) ? "screening" : null;
    if (factor) return {
      decision: decide("manager", "analyze_review", "resolved from context: test a rejection hypothesis", {
        factor, ...(industry ? { industry } : {}), ...(skill ? { skill } : {}),
      }),
      note: "resolved from context: test a rejection hypothesis",
    };
  }

  const meaning =
    hints.meaning !== undefined
      ? hints.meaning
      : pickMeaning(meaningCandidates(raw, focus, { companies }), raw, companies, focus)?.pick ?? null;

  if (meaning) {
    const fromMeaning = followUpFromMeaning(meaning, raw, focus, companies);
    if (fromMeaning) return fromMeaning;
    if (meaning.id === "specialist_command") return null;
  }

  // Self-contained requests skip the rest of follow-up resolution.
  if (own) return null;

  if (looksLikeTopicChange(raw, companies)) return null;

  const t = tEarly;
  const company = findCompanyMention(raw, companies);

  // Learning scope chips / elliptical period switch ("Use all history for tips", "and for the month?").
  if (focus.lastAgent === "learningCoach") {
    const onlineGap = raw.match(
      /(?:search online for|find courses? for|online (?:courses?|resources?) for)\s+(.+?)(?:\?|$)/i,
    );
    if (onlineGap) {
      const gap = onlineGap[1]!.trim().replace(/[.?]$/, "");
      return {
        decision: decide("learningCoach", "search_online", "resolved from context: search online for gap", {
          gap: gap || focus.lastLearningGapLabels[0] || "",
        }),
        note: `resolved from context: search online for ${gap || "last gap"}`,
      };
    }
    if (isPeriodFollowUp(raw)) {
      const learnPeriod = parsePeriod(raw);
      if (learnPeriod) {
        return {
          decision: decide("learningCoach", "recommend", "resolved from context: learning scope period", {
            period: learnPeriod,
          }),
          note: `resolved from context: learning scope ${learnPeriod}`,
        };
      }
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
  const bareAffirm = /^(yes|yep|yeah|sure|ok|okay|go ahead|do it|yes do it|please do|ja|ja bitte)([.!\s,]|$)/i.test(raw);
  const affirmWithAction = /^(yep|yes|yeah|sure|ok|okay)[,!]?\s+(send|use|take|keep)\b/i.test(raw);
  if ((bareAffirm || affirmWithAction) && focus.lastOffer) {
    if (focus.lastOffer.to && focus.lastOffer.intent) {
      return {
        decision: decide(focus.lastOffer.to, focus.lastOffer.intent, "resolved from context: accepted offer", {
          ...focus.lastOffer.args,
          ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
        }),
        note: `resolved from context: accepted offer “${focus.lastOffer.label}”`,
      };
    }
    if (focus.lastOffer.value) {
      // Chip that submits a full phrase — route that value instead.
      return {
        decision: decide(focus.lastAgent, focus.lastIntent || "general", "resolved from context: accepted chip", {
          ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
          chipValue: focus.lastOffer.value,
        }),
        note: `resolved from context: accepted chip “${focus.lastOffer.label}”`,
      };
    }
  }
  // Bare “ok” / “yes” with no offer — don’t swallow “ok rewrite it then”.
  if (bareAffirm && !affirmWithAction && /^(yes|yep|yeah|sure|ok|okay|go ahead|do it|yes do it|please do|ja|ja bitte)[.!\s,]*$/i.test(raw)) {
    return null;
  }

  // Learning format filter / “something I can watch instead” (before draft “shorter”).
  if (
    focus.lastAgent === "learningCoach" &&
    (/\b(video|videos|shorter|kurz|kurzvideo)\b/i.test(t) ||
      /\bwatch instead\b|\bsomething i can watch\b|\bprefer videos?\b/i.test(t))
  ) {
    return {
      decision: decide("learningCoach", "recommend", "resolved from context: format filter", {
        format: "video",
      }),
      note: "resolved from context: learning format video",
    };
  }

  // Rewrite / style the last draft.
  if (
    (focus.lastAgent === "writer" || focus.lastAgent === "optimizer" || focus.lastDraftRef) &&
    /\b(make it shorter|make it longer|more casual|more formal|rewrite( it)?|shorter|longer|casual|formal)\b/i.test(t)
  ) {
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

  // Interview process / stages after talking about a company (before generic “what about” filters).
  if (
    focus.lastCompany &&
    /\b(their )?interview process\b|\bhow (do|does) (they|the) interview\b|\bwhat about .{0,24}interview\b|\bhow many stages\b|\bstages do they\b|\binterview stages\b/i.test(
      t,
    )
  ) {
    return {
      decision: decide("interviewCoach", "legacy", "resolved from context: interview prep for focused company", {
        company: focus.lastCompany,
      }),
      note: `resolved from context: interview prep for ${focus.lastCompany}`,
    };
  }

  // “Show me everything I applied to” after a review → tracker list (never create).
  if (
    (focus.lastGraphKind === "whatWentWrong" || focus.lastAnswer?.kind === "rejectionReview" || focus.lastAnswer?.kind === "rejectionsByIndustry") &&
    /\b(everything|all|show me).{0,24}(i )?applied\b|\bwhere i applied\b|\ball applications\b/i.test(t)
  ) {
    return {
      decision: decide("tracker", "legacy", "resolved from context: list applications from last answer", {
        ...(focus.lastPeriod ? { period: focus.lastPeriod } : {}),
        listAllApplied: true,
      }),
      note: "resolved from context: list everything applied",
    };
  }

  // Period / industry / role filters on the same graph or list intent (incl. elliptical EN/DE).
  const periodFollowUp = isPeriodFollowUp(raw);
  const period = periodFollowUp ? parsePeriod(raw) : null;
  const industryHint = inferIndustry(rawNoCompany);
  const roleHint = /\bonly\b/i.test(t) ? inferRoleFamily(raw) : null;
  const ellipticalPeriod =
    Boolean(period) &&
    /^(?:and|what about|how about|und)\b/i.test(raw.trim());
  if (
    (period || industryHint || (roleHint && roleHint.id !== "rf_other") || /\bwhat about\b|\band (for|about)\b|\bund\b/i.test(t)) &&
    (focus.lastGraphKind || focus.lastAgent === "manager" || focus.lastAgent === "tracker" || focus.lastAgent === "jobScout")
  ) {
    // Company swap: "and for SAP?" / "what about Zalando?" (not a bare period follow-up).
    if (company && /\b(and|what about|how about|for)\b/i.test(t) && !industryHint && !ellipticalPeriod) {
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
    // Period on tracker lists only when it's a real period follow-up (not "interview next month").
    if (period && periodFollowUp && focus.lastAgent === "tracker" && !focus.lastGraphKind) {
      return {
        decision: decide("tracker", "legacy", "resolved from context: list with period", {
          ...(focus.lastCompany ? { company: focus.lastCompany } : {}),
          period,
        }),
        note: `resolved from context: tracker list ${period}`,
      };
    }
    if (
      (period && periodFollowUp) ||
      industryHint ||
      (roleHint && roleHint.id !== "rf_other") ||
      (focus.lastGraphKind && ellipticalPeriod)
    ) {
      if (focus.lastGraphKind || (focus.lastAgent === "manager" && (period || industryHint || ellipticalPeriod))) {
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
  }

  // CV tips for “this role” / “that one” after Job Scout list or company focus.
  if (
    (focus.lastAgent === "jobScout" || focus.lastListItems.length > 0 || focus.lastCompany) &&
    ((/\b(tweak|improve|strengthen|make).{0,24}\bcv\b/i.test(t) && hasDeictic(raw)) ||
      /\bcv for (this|that) role\b|\bwhat to tweak on my cv\b/i.test(t))
  ) {
    const company =
      focus.lastCompany ||
      focus.lastListItems[0]?.company ||
      undefined;
    return {
      decision: decide("jobScout", "cv_tips", "resolved from context: CV tips for focused role", {
        ...(company ? { company } : {}),
        ...(focus.lastListItems[0]?.ref ? { jobRef: focus.lastListItems[0].ref } : {}),
      }),
      note: `resolved from context: CV tips${company ? ` for ${company}` : ""}`,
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
