/**
 * Resolve "this/these position(s)" against the last search-target / industry answer.
 */
import type { Application } from "../tracker.ts";
import type { ConversationFocus, LastAnswerPosition, LastAnswerRow } from "./context.ts";

export type PositionTarget =
  | { kind: "one"; position: LastAnswerPosition; row: LastAnswerRow }
  | { kind: "all"; positions: LastAnswerPosition[]; rows: LastAnswerRow[] }
  | {
      kind: "ask";
      question: string;
      chips: Array<{ id: string; label: string; value: string }>;
    }
  | { kind: "none" };

function positionsFromFocus(focus: ConversationFocus | null | undefined): {
  positions: LastAnswerPosition[];
  rows: LastAnswerRow[];
} {
  const snap = focus?.lastAnswer;
  if (
    !snap ||
    (snap.kind !== "searchTargets" &&
      snap.kind !== "industryFocus" &&
      snap.kind !== "rejectionsByIndustry")
  ) {
    return { positions: [], rows: [] };
  }
  const rows = snap.rows.filter((r) => (r.positions?.length ?? 0) > 0);
  const positions = rows.flatMap((r) => r.positions ?? []);
  return { positions, rows };
}

function chipFor(p: LastAnswerPosition, i: number) {
  const label = p.company ? `${p.title} — ${p.company}` : p.title;
  return {
    id: `pos-${i}`,
    label: label.length > 42 ? `${label.slice(0, 40)}…` : label,
    value: `What should I learn for ${p.title} at ${p.company}?`,
  };
}

/** Chips from open applications + optional job titles when nothing was shown. */
export function positionAskFromApps(
  apps: Application[],
  jobs: Array<{ company: string; title: string }> = [],
): PositionTarget {
  const open = apps
    .filter((a) => !a.archived && (a.status === "applied" || a.status === "interviewing"))
    .slice(0, 3)
    .map((a, i) => ({
      id: `open-${i}`,
      label: a.company_name ? `${a.vacancy_title} — ${a.company_name}` : a.vacancy_title,
      value: `What should I learn for ${a.vacancy_title} at ${a.company_name}?`,
    }));
  const fromJobs = jobs.slice(0, Math.max(0, 3 - open.length)).map((j, i) => ({
    id: `job-${i}`,
    label: `${j.title} — ${j.company}`,
    value: `What should I learn for ${j.title} at ${j.company}?`,
  }));
  const chips = [...open, ...fromJobs].slice(0, 3);
  if (!chips.length) {
    return {
      kind: "ask",
      question: "Which position should I plan for?",
      chips: [{ id: "learn-next", label: "What should I learn next?", value: "What should I learn next?" }],
    };
  }
  return { kind: "ask", question: "Which position should I plan for?", chips };
}

/**
 * Map "this/that/these position(s)/role(s)" to rows shown in the last answer.
 */
export function resolvePositionTarget(
  text: string,
  focus: ConversationFocus | null | undefined,
  fallback?: { apps?: Application[]; jobs?: Array<{ company: string; title: string }> },
): PositionTarget {
  const t = text.trim().toLowerCase();
  const pointsBack =
    /\b(this|that|these|dafür|diese)\b/i.test(t) &&
    /\b(positions?|roles?|stelle|stellen)\b/i.test(t);
  if (!pointsBack) return { kind: "none" };

  const { positions, rows } = positionsFromFocus(focus);
  const plural = /\b(these|those|positions|roles|stellen)\b/i.test(t) && !/\bthis position\b|\bthis role\b|\bdiese stelle\b/i.test(t);

  if (positions.length === 1 && rows[0]) {
    return { kind: "one", position: positions[0]!, row: rows[0]! };
  }
  if (positions.length > 1 && plural) {
    return { kind: "all", positions, rows };
  }
  if (positions.length > 1) {
    return {
      kind: "ask",
      question: "Which position should I plan for?",
      chips: [
        ...positions.slice(0, 3).map(chipFor),
        { id: "all-pos", label: "All of them", value: "What should I learn to fit these positions?" },
      ],
    };
  }
  return positionAskFromApps(fallback?.apps ?? [], fallback?.jobs ?? []);
}
