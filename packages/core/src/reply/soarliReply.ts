/**
 * One structured shape for every Soarli assistant answer.
 * Producers (Phase 2+) return this; Phase 1 normalizes legacy markdown into it.
 */
import { evidenceLabelPlain, evidenceLevelFromCount } from "../industryBreakdown.ts";

export type EvidenceLabel = "Observation" | "Possible pattern" | "Pattern";

export interface ReplyEvidence {
  label: EvidenceLabel;
  count: number;
  of?: number;
  unit?: string;
}

export interface ReplyItem {
  /** Inline markdown only (bold, links). */
  lead: string;
  note?: string;
  evidence?: ReplyEvidence;
}

export interface FitCompareReplyItem {
  rank: number;
  company: string;
  title: string;
  score: number;
  missing: string;
  summary: string;
}

export type ReplyBlock =
  | { type: "p"; text: string }
  | { type: "list"; title?: string; evidence?: ReplyEvidence; items: ReplyItem[] }
  | { type: "draft"; subject?: string; text: string }
  | { type: "fitCompare"; items: FitCompareReplyItem[] };

export interface ReplyChip {
  id: string;
  label: string;
  value: string;
}

/** Answer shape kind (not Optimizer's draft/rubric ReplyKind). */
export type SoarliReplyKind =
  | "review"
  | "breakdown"
  | "learning"
  | "tracker"
  | "draft"
  | "followUp"
  | "interview"
  | "notes"
  | "matches"
  | "clarify"
  | "info"
  | "cloud"
  | "error";

export interface SoarliReply {
  version: 1;
  kind: SoarliReplyKind;
  /** 1–2 sentences, the answer, ≤ 220 chars. */
  lead: string;
  body?: ReplyBlock[];
  next?: string;
  chips?: ReplyChip[];
  /** Period · dates · N of M · "by the date you applied". */
  scope?: string;
  footer?: { via: string };
  tone?: "normal" | "error";
}

const BARE_URL = /(?<!\]\()https?:\/\/[^\s)]+/i;
const AGENT_HEADING = /^\*\*(?:Soarli(?: \(Manager\))?|Job Scout|Tracker|Follow-up|Interview Coach|Writer|Learning Coach|Optimizer)\*\*\s*$/i;
const MD_HEADING = /^#{1,6}\s/;

export function evidenceForCount(count: number, of?: number, unit = "rejection"): ReplyEvidence {
  const level = evidenceLevelFromCount(count);
  return {
    label: evidenceLabelPlain(level) as EvidenceLabel,
    count,
    ...(of !== undefined ? { of } : {}),
    unit: count === 1 && !unit.endsWith("s") ? unit : unit.replace(/s$/, "") + (count === 1 ? "" : "s"),
  };
}

export function formatEvidencePill(ev: ReplyEvidence): string {
  const unit = ev.unit ?? (ev.count === 1 ? "rejection" : "rejections");
  const of = ev.of !== undefined ? ` of ${ev.of}` : "";
  return `${ev.label} · ${ev.count}${of} ${unit}`;
}

function evidenceLabelMatchesCount(ev: ReplyEvidence): boolean {
  const expected = evidenceLabelPlain(evidenceLevelFromCount(ev.count));
  return ev.label === expected;
}

function collectText(r: SoarliReply): string[] {
  const parts = [r.lead, r.next, r.scope, r.footer?.via].filter(Boolean) as string[];
  for (const b of r.body ?? []) {
    if (b.type === "p") parts.push(b.text);
    else if (b.type === "draft") {
      if (b.subject) parts.push(b.subject);
      parts.push(b.text);
    } else if (b.type === "list") {
      if (b.title) parts.push(b.title);
      for (const it of b.items) {
        parts.push(it.lead);
        if (it.note) parts.push(it.note);
      }
    } else if (b.type === "fitCompare") {
      for (const it of b.items) {
        parts.push(it.company, it.title, it.missing, it.summary);
      }
    }
  }
  return parts;
}

/** Returns violation messages; empty when valid. */
export function validateSoarliReply(r: SoarliReply): string[] {
  const v: string[] = [];
  if (r.version !== 1) v.push("version must be 1");
  if (!r.lead?.trim()) v.push("lead is required");
  else if (r.lead.length > 220) v.push("lead exceeds 220 characters");
  if (r.kind === "error" && r.tone !== "error") v.push('kind "error" requires tone "error"');
  if (r.tone === "error" && r.kind !== "error") v.push('tone "error" requires kind "error"');
  if (r.kind === "clarify") {
    if (r.body?.length) v.push("clarify must have no body");
    const n = r.chips?.length ?? 0;
    if (n < 2 || n > 3) v.push("clarify needs 2–3 chips");
  }
  const pCount = (r.body ?? []).filter((b) => b.type === "p").length;
  if (pCount > 3) v.push("at most 3 paragraph blocks");
  for (const b of r.body ?? []) {
    if (b.type === "list") {
      if (b.items.length < 2) v.push("lists need at least 2 items");
      if (b.evidence && !evidenceLabelMatchesCount(b.evidence)) {
        v.push(`list evidence label "${b.evidence.label}" does not match count ${b.evidence.count}`);
      }
      for (const it of b.items) {
        if (it.evidence && !evidenceLabelMatchesCount(it.evidence)) {
          v.push(`item evidence label "${it.evidence.label}" does not match count ${it.evidence.count}`);
        }
      }
    }
  }
  const chips = r.chips ?? [];
  if (chips.length > 6) v.push("at most 6 chips");
  const values = new Set<string>();
  for (const c of chips) {
    if (values.has(c.value)) v.push(`duplicate chip value: ${c.value}`);
    values.add(c.value);
  }
  for (const text of collectText(r)) {
    if (text.includes("---")) v.push("must not contain ---");
    if (MD_HEADING.test(text.trim()) || text.includes("\n#")) v.push("must not contain markdown headings");
    if (AGENT_HEADING.test(text.trim())) v.push("must not contain **Agent** heading lines");
    if (BARE_URL.test(text)) v.push("must not contain bare URLs (use [label](url))");
  }
  return [...new Set(v)];
}

function evidenceSuffix(ev?: ReplyEvidence): string {
  return ev ? ` [${formatEvidencePill(ev)}]` : "";
}

/** Plain-markdown fallback for AssistantMessage.text / history / old tests. */
export function replyToMarkdown(r: SoarliReply): string {
  const lines: string[] = [r.lead];
  for (const b of r.body ?? []) {
    lines.push("");
    if (b.type === "p") lines.push(b.text);
    else if (b.type === "draft") {
      if (b.subject) lines.push(`**${b.subject}**`);
      lines.push(b.text);
    } else if (b.type === "list") {
      if (b.title) lines.push(`${asBold(b.title)}${evidenceSuffix(b.evidence)}`);
      for (const it of b.items) {
        lines.push(`- ${asBold(it.lead)}${it.note ? ` — ${it.note}` : ""}${evidenceSuffix(it.evidence)}`);
      }
    } else if (b.type === "fitCompare") {
      for (const it of b.items) {
        lines.push(`- **${it.company}** — ${it.title}: ${it.score}% · ${it.missing}`);
        if (it.summary) lines.push(`  ${it.summary}`);
      }
    }
  }
  if (r.next) {
    lines.push("");
    lines.push(r.next);
  }
  if (r.scope) {
    lines.push("");
    lines.push(r.scope);
  }
  if (r.footer?.via) {
    lines.push("");
    lines.push(`via ${r.footer.via}`);
  }
  return lines.join("\n").trim();
}

function asBold(s: string): string {
  return s.includes("**") ? s : `**${s}**`;
}

/** JSON schema for Gemini/Nano structured output (Phase 3). No footer/kind — Soarli sets those. */
export const SOARLI_REPLY_SCHEMA = {
  type: "object",
  properties: {
    lead: { type: "string", description: "Direct answer first, 1–2 sentences, max 220 characters." },
    body: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["p", "list", "draft"] },
          text: { type: "string" },
          title: { type: "string" },
          subject: { type: "string" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                lead: { type: "string" },
                note: { type: "string" },
              },
              required: ["lead"],
            },
          },
        },
        required: ["type"],
      },
    },
    next: { type: "string" },
    chips: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          label: { type: "string" },
          value: { type: "string" },
        },
        required: ["id", "label", "value"],
      },
    },
    scope: { type: "string" },
  },
  required: ["lead"],
} as const;
