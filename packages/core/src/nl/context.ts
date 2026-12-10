import type { AnswerScope } from "../answerScope.ts";
import type { AgentId, AgentResult, SpecialistId } from "../agents/types.ts";
import type { GraphReadKind } from "./types.ts";

export type { AnswerScope };

export interface FocusListItem {
  label: string;
  ref: string;
  company?: string;
}

export interface FocusOffer {
  label: string;
  value: string;
  to?: SpecialistId;
  intent?: string;
  args?: Record<string, unknown>;
}

export type LearningFeedbackPending = "rate" | "reason" | "format";

/** One shown position from a search-target / industry answer (ids only). */
export interface LastAnswerPosition {
  applicationId: string;
  title: string;
  company: string;
  status?: string;
  reached?: boolean;
}

/** One row from the last analytic answer (ids only — never CV/note text). */
export interface LastAnswerRow {
  key: string;
  applications: number;
  rejections: number;
  open: number;
  reachedInterview: number;
  /** Rejection rate (rejections ÷ applications). Never the interview rate. */
  rate: number;
  /** Interview/offer rate (reachedInterview ÷ applications). Used for ranking only. */
  reachedRate?: number;
  companies?: string[];
  applicationIds?: string[];
  rejectionIds?: string[];
  industry?: string;
  roleFamily?: string;
  positions?: LastAnswerPosition[];
}

/** Snapshot of the last analytic answer for local follow-ups. */
export interface LastAnswerSnapshot {
  kind: GraphReadKind | "learningPlan" | "rejectionReview" | "searchTargets" | "industryFocus";
  period?: string | null;
  rows: LastAnswerRow[];
  totals: { applications: number; rejections: number; open: number; rate: number };
  roleTheme?: string;
  roleThemeCount?: number;
  roleThemeTotal?: number;
  applicationIds?: string[];
  rejectionIds?: string[];
  at: number;
}

/** On-device chat focus for follow-ups (Phase 3). Never sent off-device. */
export interface ConversationFocus {
  lastAgent: AgentId | null;
  lastIntent: string | null;
  lastGraphKind: GraphReadKind | null;
  lastCompany: string | null;
  lastListItems: FocusListItem[];
  lastDraftRef: string | null;
  lastPeriod: string | null;
  /** Last review/learning answer scope (period + ids). Inherited by chips/follow-ups while fresh. */
  lastScope: AnswerScope | null;
  /** Compact snapshot of the last analytic answer (stale with lastScope freshness). */
  lastAnswer: LastAnswerSnapshot | null;
  lastFilter: { industry?: string; roleFamily?: string; period?: string; format?: string } | null;
  pendingClarification: { question: string; options: string[] } | null;
  clarifyCount: number;
  lastClarifyQuestion: string | null;
  lastTurnAt: number | null;
  /** User turns since focus was last set; resolve follow-ups only while ≤ 3. */
  turnsSinceFocus: number;
  lastOffer: FocusOffer | null;
  /** Last ≤4 agent/intent labels for Nano (never message text). */
  recentIntentLabels: string[];
  /** Last learning plan offered for tip rating (ids only — never tip text in Nano). */
  lastLearningPlanId: string | null;
  lastLearningResourceIds: string[];
  lastLearningFormats: string[];
  lastLearningGapIds: string[];
  lastLearningGapLabels: string[];
  /** Waiting for helpful / reason / format reply. */
  pendingLearningFeedback: LearningFeedbackPending | null;
  /** Plan ids already rated this session (don’t ask again). */
  ratedLearningPlanIds: string[];
}

export function emptyFocus(): ConversationFocus {
  return {
    lastAgent: null,
    lastIntent: null,
    lastGraphKind: null,
    lastCompany: null,
    lastListItems: [],
    lastDraftRef: null,
    lastPeriod: null,
    lastScope: null,
    lastAnswer: null,
    lastFilter: null,
    pendingClarification: null,
    clarifyCount: 0,
    lastClarifyQuestion: null,
    lastTurnAt: null,
    turnsSinceFocus: 99,
    lastOffer: null,
    recentIntentLabels: [],
    lastLearningPlanId: null,
    lastLearningResourceIds: [],
    lastLearningFormats: [],
    lastLearningGapIds: [],
    lastLearningGapLabels: [],
    pendingLearningFeedback: null,
    ratedLearningPlanIds: [],
  };
}

export function bumpFocusTurn(focus: ConversationFocus | null | undefined): ConversationFocus {
  const f = focus ?? emptyFocus();
  return { ...f, turnsSinceFocus: (f.turnsSinceFocus ?? 0) + 1 };
}

/** Build/update focus after a Manager turn from the primary result + reply choices. */
export function updateFocusFromTurn(input: {
  prev?: ConversationFocus | null;
  primary: Pick<AgentResult, "agent" | "intent" | "handoffs" | "choices" | "ok"> & {
    args?: Record<string, unknown>;
  };
  graphKind?: GraphReadKind | null;
  replyChoices?: Array<{ label: string; value: string; id?: string }>;
  listItems?: FocusListItem[];
  draftRef?: string | null;
  period?: string | null;
  scope?: AnswerScope | null;
  lastAnswer?: LastAnswerSnapshot | null;
  now?: number;
}): ConversationFocus {
  const prev = input.prev ?? emptyFocus();
  if (!input.primary.ok) return { ...prev, turnsSinceFocus: prev.turnsSinceFocus + 1 };

  const args: Record<string, unknown> = input.primary.args ?? {};
  const company =
    (typeof args.company === "string" && args.company) ||
    prev.lastCompany;

  const offerFromHandoff = (input.primary.handoffs ?? [])
    .filter((h) => !h.auto && h.label)
    .map((h) => ({
      label: h.label!,
      value: h.label!,
      to: h.to,
      intent: h.intent,
      args: h.args,
    }))[0];

  const offerFromChoices = (input.replyChoices ?? input.primary.choices ?? [])[0];
  const lastOffer: FocusOffer | null = offerFromHandoff
    ? offerFromHandoff
    : offerFromChoices
      ? { label: offerFromChoices.label, value: offerFromChoices.value }
      : prev.lastOffer;

  const listItems =
    input.listItems?.length
      ? input.listItems
      : (input.replyChoices ?? input.primary.choices ?? []).map((c, i) => ({
          label: c.label,
          ref: ("id" in c && typeof c.id === "string" && c.id) || `item-${i}`,
          company: typeof args.company === "string" ? args.company : undefined,
        }));

  const graphKind =
    input.graphKind ??
    (typeof args.graphKind === "string" ? (args.graphKind as GraphReadKind) : null);

  const label = `${input.primary.agent}/${input.primary.intent}`;
  const recentIntentLabels = [...(prev.recentIntentLabels ?? []), label].slice(-4);

  return {
    ...prev,
    lastAgent: input.primary.agent,
    lastIntent: input.primary.intent,
    lastGraphKind: graphKind,
    lastCompany: company,
    lastListItems: listItems.length ? listItems : prev.lastListItems,
    lastDraftRef: input.draftRef ?? (input.primary.agent === "writer" || input.primary.agent === "optimizer" ? "last_draft" : prev.lastDraftRef),
    lastPeriod: input.period ?? input.scope?.period ?? prev.lastPeriod,
    lastScope: input.scope !== undefined ? input.scope : prev.lastScope,
    lastAnswer: input.lastAnswer !== undefined ? input.lastAnswer : prev.lastAnswer,
    lastOffer,
    lastTurnAt: input.now ?? Date.now(),
    turnsSinceFocus: 0,
    recentIntentLabels,
  };
}

export function clearFocus(): ConversationFocus {
  return emptyFocus();
}
