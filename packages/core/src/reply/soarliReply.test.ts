import { describe, expect, it } from "vitest";
import {
  evidenceForCount,
  replyToMarkdown,
  validateSoarliReply,
  type SoarliReply,
} from "./soarliReply.ts";

const valid: SoarliReply = {
  version: 1,
  kind: "breakdown",
  lead: "**Software** has rejected you most — 7 times, then **FinTech** (6).",
  body: [
    {
      type: "list",
      items: [
        { lead: "**Software**", note: "7 of 9 applications rejected (78%)", evidence: evidenceForCount(7, 22) },
        { lead: "**FinTech**", note: "6 of 7 applications rejected (86%)", evidence: evidenceForCount(6, 22) },
      ],
    },
    { type: "p", text: "Software has the most rejections, but also the most applications." },
  ],
  next: "Ask if volume or fit explains Software.",
  chips: [
    { id: "vol", label: "Is it the field or just volume?", value: "Is it the field or just volume?" },
    { id: "imp", label: "What should I improve?", value: "What should I improve?" },
  ],
  scope: "All history · 22 rejections · by the date you applied",
  footer: { via: "Soarli" },
};

describe("validateSoarliReply", () => {
  it("accepts a valid reply", () => {
    expect(validateSoarliReply(valid)).toEqual([]);
  });

  it("flags empty or overlong lead", () => {
    expect(validateSoarliReply({ ...valid, lead: "" })).toContain("lead is required");
    expect(validateSoarliReply({ ...valid, lead: "x".repeat(221) })).toContain("lead exceeds 220 characters");
  });

  it("flags ---, headings, agent headings, bare URLs", () => {
    expect(validateSoarliReply({ ...valid, lead: "A — B --- C" })).toContain("must not contain ---");
    expect(validateSoarliReply({ ...valid, body: [{ type: "p", text: "# Title" }] })).toContain(
      "must not contain markdown headings",
    );
    expect(validateSoarliReply({ ...valid, body: [{ type: "p", text: "**Writer**" }] })).toContain(
      "must not contain **Agent** heading lines",
    );
    expect(validateSoarliReply({ ...valid, next: "See https://example.com/x" })).toContain(
      "must not contain bare URLs (use [label](url))",
    );
  });

  it("allows markdown links", () => {
    expect(
      validateSoarliReply({
        ...valid,
        body: [{ type: "p", text: "Try [dbt Fundamentals](https://example.com/dbt)." }],
      }),
    ).toEqual([]);
  });

  it("flags short lists, too many paragraphs, chip limits, evidence mismatch", () => {
    expect(
      validateSoarliReply({
        ...valid,
        body: [{ type: "list", items: [{ lead: "Only one" }] }],
      }),
    ).toContain("lists need at least 2 items");
    expect(
      validateSoarliReply({
        ...valid,
        body: [
          { type: "p", text: "a" },
          { type: "p", text: "b" },
          { type: "p", text: "c" },
          { type: "p", text: "d" },
        ],
      }),
    ).toContain("at most 3 paragraph blocks");
    expect(
      validateSoarliReply({
        ...valid,
        chips: Array.from({ length: 7 }, (_, i) => ({ id: `${i}`, label: `${i}`, value: `${i}` })),
      }),
    ).toContain("at most 6 chips");
    expect(
      validateSoarliReply({
        ...valid,
        chips: [
          { id: "a", label: "A", value: "same" },
          { id: "b", label: "B", value: "same" },
        ],
      }),
    ).toContain("duplicate chip value: same");
    expect(
      validateSoarliReply({
        ...valid,
        body: [
          {
            type: "list",
            items: [
              { lead: "A", evidence: { label: "Pattern", count: 1 } },
              { lead: "B" },
            ],
          },
        ],
      }),
    ).toContain('item evidence label "Pattern" does not match count 1');
  });

  it("requires error tone for error kind and 2–3 chips for clarify", () => {
    expect(validateSoarliReply({ version: 1, kind: "error", lead: "Failed" })).toContain(
      'kind "error" requires tone "error"',
    );
    expect(
      validateSoarliReply({ version: 1, kind: "error", tone: "error", lead: "Failed" }),
    ).toEqual([]);
    expect(validateSoarliReply({ version: 1, kind: "clarify", lead: "Which period?" })).toContain(
      "clarify needs 2–3 chips",
    );
    expect(
      validateSoarliReply({
        version: 1,
        kind: "clarify",
        lead: "Which period?",
        chips: [
          { id: "1", label: "Last week", value: "Last week" },
          { id: "2", label: "Last 30 days", value: "Last 30 days" },
        ],
      }),
    ).toEqual([]);
  });
});

describe("replyToMarkdown", () => {
  it("renders lead, list, next, scope, via without ---", () => {
    const md = replyToMarkdown(valid);
    expect(md).toContain("Software");
    expect(md).toContain("- **Software**");
    expect(md).toContain("via Soarli");
    expect(md).not.toContain("---");
  });
});
