import { extractSkills } from "../skills.ts";
import { quoteInSource, sentenceAround } from "./grounding.ts";
import type { GapKind, InsightKind } from "./model.ts";

export interface NoteInsight {
  kind: InsightKind;
  label: string;
  /** Verbatim sentence from the user's text. */
  evidence: string;
  gap: { label: string; kind: GapKind } | null;
}

export interface NoteRejection {
  reason: string;
  label: string;
  evidence: string;
  gap: { label: string; kind: GapKind } | null;
}

export interface NoteAnalysis {
  insights: NoteInsight[];
  rejections: NoteRejection[];
  isRejection: boolean;
}

const WENT_WELL = /\b(went (really )?well|went great|nailed|confident|smooth(ly)?|enjoyed|clicked|impressed|liked my|loved my|positive (feedback|vibe)|good (rapport|conversation|feedback)|strong (answer|point)|felt good|they (liked|loved|appreciated))\b/i;
const WEAK = /\b(struggled|stuck|blanked|couldn'?t (answer|explain|think|remember)|didn'?t know|did not know|weak|unsure|nervous|rambled|too long|long-winded|forgot|messed up|bad answer|no (good |concrete )?example|vague|generic|went badly|stumbled|hesitated|froze|unprepared|not prepared|caught off guard|wasn'?t able|could have been better|tough question|hard question)\b/i;
const SUGGESTION = /\b(should have|next time|need to (practi[cs]e|prepare|work on|improve|brush up)|must (practi[cs]e|prepare)|practi[cs]e more|prepare better|work on my|brush up)\b/i;
const REJECTION = /\b(unfortunately|regret to inform|not (to )?(move|proceed) forward|decided not to|other candidates?|leider|absage|nicht weiter berücksichtigen|not been successful|unsuccessful|position (has been|was) filled|we will not|won'?t be moving)\b/i;

/** Communication gaps: interview habits rather than tools. Labels double as weakness node names. */
const COMMUNICATION: Array<[RegExp, string]> = [
  [/\b(rambl|too long|long-winded|went on and on|over-?explain)/i, "Concise answers"],
  [/\b(no (good |concrete )?example|vague|generic|abstract|star\b|situation.*task.*action)/i, "Concrete examples (STAR)"],
  [/\b(numbers?|metrics?|quantif|impact|results?)\b/i, "Quantifying impact"],
  [/\b(nervous|anxious|froze|blanked|confidence)\b/i, "Interview confidence"],
  [/\b(salary|compensation|negotiat)/i, "Salary negotiation"],
  [/\b(case (study|interview|question)|estimation|market sizing|guesstimate)\b/i, "Case interviews"],
  [/\b(behaviou?ral|tell me about a time|conflict|stakeholder (question|story))\b/i, "Behavioural questions"],
  [/\b(why (this|our) company|why us|research(ed)? the company|company knowledge)\b/i, "Company research"],
  [/\b(system design|architecture question)\b/i, "System design"],
];

/** Habits named explicitly ("rambled", "no example", "nervous") — reported even when a tool is mentioned too. */
const HABITS = new Set(["Concise answers", "Concrete examples (STAR)", "Interview confidence"]);

/** "I struggled with SQL and rambled" → [SQL, Concise answers]. A habit-only sentence doesn't get the topic as a skill gap. */
function gapsFor(sentence: string): NonNullable<NoteInsight["gap"]>[] {
  const habits = COMMUNICATION.filter(([re, label]) => HABITS.has(label) && re.test(sentence)).map(([, label]) => ({ label, kind: "communication" as const }));
  const skillClause = habits.length ? sentence.split(/\b(?:and|but|,)\s+/i).filter((part) => !COMMUNICATION.some(([re, l]) => HABITS.has(l) && re.test(part))).join(" ") : sentence;
  const skills = extractSkills(skillClause).slice(0, 2).map((label) => ({ label, kind: "skill" as const }));
  if (habits.length || skills.length) return [...skills, ...habits];
  const other = COMMUNICATION.find(([re]) => re.test(sentence));
  return other ? [{ label: other[1], kind: "communication" }] : [];
}

function gapFor(sentence: string): NoteInsight["gap"] {
  return gapsFor(sentence)[0] ?? null;
}

const REJECTION_REASONS: Array<{ reason: string; label: string; re: RegExp; withSkill?: boolean }> = [
  { reason: "position_closed", label: "Position filled or closed", re: /\b(position|role) (has been|was|is) (filled|closed|on hold)|no longer (open|available)|hiring freeze|stelle (wurde )?besetzt/i },
  { reason: "skill_gap", label: "Missing a required skill", re: /\b(lack|missing|limited|no) (of )?(hands-on |practical )?(experience|knowledge|exposure)( with| in| of)?|stronger (background|skills?|experience) in|more (hands-on |practical |direct )?experience (with|in)/i, withSkill: true },
  { reason: "language", label: "Language requirement", re: /\b(german|deutsch|language) (skills|level|requirements?|kenntnisse)|fluent german|fließend(e)? deutsch/i },
  { reason: "more_experience", label: "Wanted more experience / seniority", re: /\bmore (senior|experienced)|more (relevant )?experience|years of experience|not enough experience|seniority|more berufserfahrung/i },
  { reason: "culture_fit", label: "Team / culture fit", re: /\b(culture|cultural|team) fit\b/i },
  { reason: "other_candidates", label: "Other candidates matched more closely", re: /\bother candidates?|candidates? whose (profile|experience)|more closely (match|align)|better match(es)?\b/i },
];

function sentences(text: string): Array<{ s: string; at: number }> {
  const out: Array<{ s: string; at: number }> = [];
  const re = /[^.!?\n]+[.!?]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const s = m[0].trim();
    if (s.split(/\s+/).length >= 3) out.push({ s, at: m.index + m[0].indexOf(s) });
  }
  return out;
}

function shortLabel(kind: InsightKind, gap: NoteInsight["gap"], s: string): string {
  if (gap) return kind === "went_well" ? `Strong on ${gap.label}` : kind === "weak_answer" ? `Weak spot: ${gap.label}` : `Practise: ${gap.label}`;
  const words = s.replace(/^(i|we|they)\s+/i, "").split(/\s+/).slice(0, 7).join(" ");
  return words.length < s.length ? `${words}…` : words;
}

/** Deterministic analysis of interview notes or a rejection email. Evidence is always the user's own sentence. */
export function analyzeNotesLocally(text: string, opts: { kind?: "notes" | "rejection" } = {}): NoteAnalysis {
  const isRejection = opts.kind === "rejection" || REJECTION.test(text);
  const insights: NoteInsight[] = [];
  const rejections: NoteRejection[] = [];
  const seen = new Set<string>();

  for (const { s, at } of sentences(text)) {
    const evidence = sentenceAround(text, at);
    if (isRejection) {
      for (const r of REJECTION_REASONS) {
        if (!r.re.test(s) || seen.has(`r:${r.reason}`)) continue;
        const skill = r.withSkill ? extractSkills(s)[0] : undefined;
        if (r.withSkill && !skill) continue;
        seen.add(`r:${r.reason}`);
        const gap = skill ? { label: skill, kind: "skill" as const } : r.reason === "language" && /german|deutsch/i.test(s) ? { label: "German", kind: "skill" as const } : null;
        rejections.push({ reason: r.reason, label: skill ? `${r.label}: ${skill}` : r.label, evidence, gap });
        break;
      }
      continue;
    }
    const kind: InsightKind | null = WEAK.test(s) ? "weak_answer" : SUGGESTION.test(s) ? "suggestion" : WENT_WELL.test(s) ? "went_well" : null;
    if (!kind) continue;
    const gaps = kind === "went_well" ? [gapFor(s)] : gapsFor(s);
    for (const gap of gaps.length ? gaps : [null]) {
      const label = shortLabel(kind, gap, s);
      const key = `${kind}:${gap?.label ?? label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      insights.push({ kind, label, evidence, gap });
    }
  }

  if (isRejection && !rejections.length) {
    const first = sentences(text).find(({ s }) => REJECTION.test(s));
    rejections.push({ reason: "unspecified", label: "No specific reason given", evidence: first ? sentenceAround(text, first.at) : "", gap: null });
  }
  return { insights, rejections, isRejection };
}

/* ---------- Gemini Nano (on-device only: notes can contain names) ---------- */

export const NOTES_SCHEMA = {
  type: "object",
  properties: {
    insights: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["went_well", "weak_answer", "suggestion"] },
          label: { type: "string" },
          quote: { type: "string" },
          skill: { type: "string" },
        },
        required: ["kind", "label", "quote", "skill"],
      },
    },
  },
  required: ["insights"],
} as const;

export function notesPrompt(text: string): string {
  return [
    "You analyse a job seeker's own interview notes. Find what went well, weak answers, and concrete suggestions for next time.",
    "For each finding give: kind (went_well | weak_answer | suggestion), a short label (max 6 words), quote = an EXACT sentence copied from the notes,",
    "and skill = the tool/skill or interview habit involved (e.g. SQL, Concise answers, Concrete examples (STAR)) or empty string.",
    "Only report what the notes actually say. Never invent. Max 8 findings. Return JSON only.",
    "",
    `Notes: """${text.slice(0, 4000)}"""`,
  ].join("\n");
}

/** Keeps only model findings whose quote is literally in the notes; merges with the rule findings. */
export function mergeModelInsights(text: string, local: NoteInsight[], data: unknown): { insights: NoteInsight[]; kept: number } {
  const rows = (data as { insights?: unknown } | null)?.insights;
  if (!Array.isArray(rows)) return { insights: local, kept: 0 };
  const out = [...local];
  let kept = 0;
  for (const r of rows.slice(0, 8)) {
    const row = r as { kind?: unknown; label?: unknown; quote?: unknown; skill?: unknown };
    if (row.kind !== "went_well" && row.kind !== "weak_answer" && row.kind !== "suggestion") continue;
    if (typeof row.quote !== "string" || !quoteInSource(row.quote, text)) continue;
    if (out.some((o) => o.evidence.toLowerCase().includes(row.quote!.toString().toLowerCase().slice(0, 30)))) continue;
    const skill = typeof row.skill === "string" ? row.skill.trim() : "";
    const gap = skill ? (extractSkills(skill)[0] ? { label: extractSkills(skill)[0], kind: "skill" as const } : { label: skill.slice(0, 40), kind: "communication" as const }) : gapFor(row.quote);
    const label = typeof row.label === "string" && row.label.trim() ? row.label.trim().slice(0, 60) : shortLabel(row.kind, gap, row.quote);
    out.push({ kind: row.kind, label, evidence: row.quote.trim(), gap });
    kept++;
  }
  return { insights: out, kept };
}

export interface PatternRow {
  key: string;
  label: string;
  count: number;
  examples: string[];
}

/** Recurring themes across stored insights / rejection reasons. */
export function countPatterns<T>(rows: T[], key: (r: T) => string | null, label: (r: T) => string, evidence: (r: T) => string): PatternRow[] {
  const m = new Map<string, PatternRow>();
  for (const r of rows) {
    const k = key(r);
    if (!k) continue;
    const row = m.get(k) ?? { key: k, label: label(r), count: 0, examples: [] };
    row.count++;
    const e = evidence(r);
    if (e && row.examples.length < 2 && !row.examples.includes(e)) row.examples.push(e);
    m.set(k, row);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}
