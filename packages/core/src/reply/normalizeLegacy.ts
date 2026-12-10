/**
 * Deterministic legacy markdown → SoarliReply so saved chats keep rendering.
 * Pure: no network.
 */
import { AGENT_META, type AgentId } from "../agents/types.ts";
import {
  evidenceForCount,
  formatEvidencePill,
  replyToMarkdown,
  type FitCompareReplyItem,
  type ReplyBlock,
  type ReplyChip,
  type ReplyEvidence,
  type ReplyItem,
  type SoarliReply,
  type SoarliReplyKind,
} from "./soarliReply.ts";

export interface LegacyRichChoices {
  kind: "choices";
  choices: ReplyChip[];
}

export interface LegacyRichError {
  kind: "error";
  title: string;
  body: string;
  helpUrl?: string;
  helpLabel?: string;
}

export interface LegacyRichFitCompare {
  kind: "fitCompare";
  items: FitCompareReplyItem[];
}

export type LegacyRich = LegacyRichChoices | LegacyRichError | LegacyRichFitCompare;

export interface LegacyMessageInput {
  text: string;
  rich?: LegacyRich | null;
  agents?: string[] | null;
  status?: "pending" | "done" | "error" | null;
  kindHint?: SoarliReplyKind;
}

const EVIDENCE_RE =
  /(?:\s*·\s*)?\b(?:Observation|Possible pattern|Pattern)\s*·\s*(\d+)(?:\s+of\s+(\d+))?(?:\s+(rejections?|applications?|progressed))?\b[.]?/i;
const AGENT_LINE =
  /^\*\*(?:Soarli(?: \(Manager\))?|Job Scout|Tracker|Follow-up|Interview Coach|Writer|Learning Coach|Optimizer)\*\*\s*$/i;
const PERIOD_SCOPE =
  /^(?:\*\*)?(Last week|Last 30 days|All history|Overall)\b/i;
const SCOPE_HINT =
  /applications sent|by the date you applied|Links last checked|rejected applications|·\s*\d+\s+(sent|rejection)/i;
const NEXT_HINT =
  /^(?:Were these tips helpful|To get a clearer picture|Add a note|Ask [“"]|Import your CV|_(?:Fill in|I replaced|Import your CV))/i;
const DRAFT_TAIL = /^_(?:Fill in|I replaced|Import your CV)\b/i;

function viaFromAgents(agents?: string[] | null): string {
  const list = agents ?? [];
  const specialists = list.filter((a): a is AgentId => a !== "manager" && a in AGENT_META);
  if (!specialists.length) return "Soarli";
  return specialists.map((a) => AGENT_META[a].label).join(" → ");
}

function kindFromAgents(agents?: string[] | null, hint?: SoarliReplyKind): SoarliReplyKind {
  if (hint) return hint;
  const a = agents ?? [];
  if (a.includes("learningCoach")) return "learning";
  if (a.includes("writer")) return "draft";
  if (a.includes("followUp")) return "followUp";
  if (a.includes("interviewCoach")) return "interview";
  if (a.includes("jobScout")) return "matches";
  if (a.includes("tracker")) return "tracker";
  if (a.includes("optimizer")) return "notes";
  return "info";
}

function parseEvidence(text: string): { cleaned: string; evidence?: ReplyEvidence } {
  const m = EVIDENCE_RE.exec(text);
  if (!m) return { cleaned: text.trim() };
  // Move a suffix to the pill only when it can be separated losslessly.
  // Inline/quoted evidence and additional context stay in their original prose.
  const cleaned = text.slice(0, m.index).trimEnd();
  if (!cleaned || text.slice(m.index + m[0].length).trim()) return { cleaned: text.trim() };
  const count = Number(m[1]);
  const evidence = evidenceForCount(count, m[2] ? Number(m[2]) : undefined, m[3]);
  if (m[3] === "progressed") evidence.unit = "progressed";
  return { cleaned, evidence };
}

function splitLead(text: string): [string, string] {
  if (text.length <= 220) return [text, ""];
  // Never cut through an emphasized phrase or a link (even a long URL).
  const tokens = text.matchAll(/\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|_[^_]+_|\*[^*]+\*|\s+/g);
  let end = 0;
  for (const t of tokens) {
    const pos = t.index!;
    if (pos > 220) break;
    if (!/^\s/.test(t[0])) continue;
    end = pos;
    if (/[.!?](?:\*\*|_)?$/.test(text.slice(0, pos))) break;
  }
  return [text.slice(0, end), text.slice(end).trimStart()];
}

function isBulletLine(line: string): boolean {
  return /^\s*[-•*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line);
}

function stripBullet(line: string): string {
  return line.replace(/^\s*(?:[-•*]|\d+\.)\s+/, "").trim();
}

function parseBulletItem(line: string, cont: string[]): ReplyItem {
  const raw = [stripBullet(line), ...cont.map((c) => c.trim())].filter(Boolean).join(" ");
  const { cleaned, evidence } = parseEvidence(raw);
  const dash = cleaned.match(/^\*\*(.+?)\*\*\s*[—–-]\s*(.+)$/);
  if (dash) {
    return { lead: `**${dash[1]}**`, note: dash[2]!.trim(), ...(evidence ? { evidence } : {}) };
  }
  const boldOnly = cleaned.match(/^\*\*(.+?)\*\*\s*(.*)$/);
  if (boldOnly?.[2]) {
    return { lead: `**${boldOnly[1]!.replace(/:$/, "")}**`, note: boldOnly[2].trim(), ...(evidence ? { evidence } : {}) };
  }
  const colon = cleaned.match(/^([^*:[\]]+):\s+(.+)$/);
  if (colon) {
    return { lead: `**${colon[1]}**`, note: colon[2]!, ...(evidence ? { evidence } : {}) };
  }
  return { lead: cleaned || stripBullet(line), ...(evidence ? { evidence } : {}) };
}

function extractDraft(text: string): { subject?: string; body: string } {
  const subj = text.match(/^(?:Subject|Betreff):[ \t]*(.+)$/im);
  if (subj) {
    const without = text.replace(subj[0], "").trim();
    return { subject: subj[1]!.trim(), body: without };
  }
  return { body: text.trim() };
}

function isScopeParagraph(p: string): boolean {
  const plain = p.replace(/\*\*/g, "").trim();
  if (PERIOD_SCOPE.test(p) || PERIOD_SCOPE.test(plain)) {
    return SCOPE_HINT.test(plain) || plain.length < 90;
  }
  return /Links last checked/i.test(plain);
}

function stripCloudKicker(title: string): string {
  return title.replace(/^Cloud AI[:\s-]*/i, "").trim() || title;
}

/**
 * Normalize a legacy assistant message into SoarliReply.
 */
export function normalizeLegacyReply(input: LegacyMessageInput): SoarliReply {
  const rich = input.rich ?? undefined;
  const via = viaFromAgents(input.agents);

  if (input.status === "error" || rich?.kind === "error") {
    const rawTitle =
      rich?.kind === "error" ? rich.title : input.text.trim();
    const title = stripCloudKicker(rawTitle);
    const [errorLead, rest] = splitLead(title);
    const bodyText = [rest, rich?.kind === "error" ? rich.body : ""].filter(Boolean).join("\n\n");
    const next =
      rich?.kind === "error" && rich.helpUrl
        ? `[${rich.helpLabel || "Learn more"}](${rich.helpUrl})`
        : undefined;
    return {
      version: 1,
      kind: "error",
      tone: "error",
      lead: errorLead || "Something went wrong",
      body: bodyText ? [{ type: "p", text: bodyText }] : undefined,
      ...(next ? { next } : {}),
      footer: { via },
    };
  }

  if (rich?.kind === "fitCompare") {
    const [summary, rest] = splitLead(input.text.trim());
    return {
      version: 1,
      kind: "matches",
      lead: summary || (rich.items[0]
        ? `**${rich.items[0].company}** is the best fit at ${rich.items[0].score}%.`
        : "Here are your fit scores."),
      body: [...(rest ? [{ type: "p" as const, text: rest }] : []), { type: "fitCompare", items: rich.items }],
      footer: { via },
    };
  }

  const chips: ReplyChip[] | undefined =
    rich?.kind === "choices" ? rich.choices.map((c) => ({ id: c.id, label: c.label, value: c.value })) : undefined;

  const text = input.text.replace(/\r\n/g, "\n").trim();
  const lines = text.split("\n");
  let lead = "";
  const body: ReplyBlock[] = [];
  let next: string | undefined;
  let scope: string | undefined;
  let writerHeader = false;
  const divider = (s: string) => /^-{3,}$/.test(s.trim()) || AGENT_LINE.test(s.trim());
  const para = (s: string) => { if (s) body.push({ type: "p", text: s }); };
  for (let i = 0; i < lines.length;) {
    const raw = lines[i++]!;
    const line = raw.trim().replace(/^#{1,6}\s+/, "");
    if (!line || divider(line)) continue;

    if (writerHeader || /^(?:(?:Subject|Betreff):|Dear\s)/i.test(line)) {
      const draft = [raw];
      while (i < lines.length && !divider(lines[i]!) && !DRAFT_TAIL.test(lines[i]!.trim())) {
        draft.push(lines[i++]!);
      }
      const d = extractDraft(draft.join("\n").trim());
      body.push({ type: "draft", ...(d.subject ? { subject: d.subject } : {}), text: d.body });
      writerHeader = false;
      if (!lead) lead = "I only draft; nothing is sent.";
      continue;
    }
    writerHeader = /^Draft .+ — written by .+[:.]$/i.test(line);
    if (!scope && isScopeParagraph(line)) {
      scope = line.replace(/\*\*/g, "");
      continue;
    }
    if (!next && NEXT_HINT.test(line)) {
      next = line.replace(/^_|_$/g, "");
      continue;
    }

    let title: string | undefined;
    let first = raw;
    if (!isBulletLine(raw)) {
      let j = i;
      while (j < lines.length && !lines[j]!.trim()) j++;
      if (lead && j < lines.length && isBulletLine(lines[j]!) && (/^(\*\*|#)/.test(raw.trim()) || line.endsWith(":"))) {
        title = line;
        first = lines[j]!;
        i = j + 1;
      } else {
        if (!lead && body.length === 0) {
          const [prefix, rest] = splitLead(line);
          lead = prefix || "Here’s what I found.";
          para(rest);
        } else para(line);
        continue;
      }
    }
    if (!lead) lead = "Here’s what I found.";
    const items: ReplyItem[] = [];
    let bullet = first;
    for (;;) {
      const cont: string[] = [];
      while (i < lines.length && lines[i]!.trim() && !isBulletLine(lines[i]!) &&
        /^(?:\s{2,}|\t|Helps with:|Why:)/i.test(lines[i]!)) cont.push(lines[i++]!);
      items.push(parseBulletItem(bullet, cont));
      if (i >= lines.length || !isBulletLine(lines[i]!)) break;
      bullet = lines[i++]!;
    }
    if (items.length === 1) {
      const item = items[0]!;
      const label = item.evidence ? ` (${formatEvidencePill(item.evidence)})` : "";
      para([title, [item.lead, item.note].filter(Boolean).join(" — ") + label].filter(Boolean).join("\n\n"));
    } else {
      const heading = title ? parseEvidence(title) : undefined;
      body.push({ type: "list", ...(heading ? { title: heading.cleaned, evidence: heading.evidence } : {}), items });
    }
  }

  if (!lead) lead = "Here’s what I found.";

  let kind = kindFromAgents(input.agents, input.kindHint);
  if (kind === "info") {
    if (body.some((b) => b.type === "draft")) kind = "draft";
    else if (/rejection|week|30 days|history/i.test(lead + (scope ?? "")) && (body.some((b) => b.type === "list") || /rejection/i.test(text)))
      kind = "review";
    else if (/industr/i.test(text) && body.some((b) => b.type === "list")) kind = "breakdown";
    else if (/learn|dbt|Focus first/i.test(text)) kind = "learning";
    else if (chips && chips.length >= 2 && chips.length <= 3 && body.length === 0) kind = "clarify";
  }

  if (kind === "clarify" && body.length) kind = "info";
  // The slot budget limits blocks, not information. Merge adjacent prose first.
  while (body.filter(b => b.type === "p").length > 3) {
    const positions = body.flatMap((b, i) => b.type === "p" ? [i] : []);
    const end = positions.slice().reverse().find(i => body[i - 1]?.type === "p") ?? positions.at(-1)!;
    const start = positions[positions.indexOf(end) - 1]!;
    const pieces = body.slice(start, end + 1);
    const merged = pieces.map(b => b.type === "p" ? b.text :
      replyToMarkdown({ version: 1, kind: "info", lead: "", body: [b] })).join("\n\n");
    body.splice(start, pieces.length, { type: "p", text: merged });
  }

  return {
    version: 1,
    kind,
    lead,
    ...(body.length ? { body } : {}),
    ...(next ? { next } : {}),
    ...(chips?.length ? { chips } : {}),
    ...(scope ? { scope } : {}),
    footer: { via },
  };
}
