import { describe, expect, it } from "vitest";
import { normalizeLegacyReply } from "./normalizeLegacy.ts";
import { replyToMarkdown, validateSoarliReply } from "./soarliReply.ts";

const reviewText = `**Last week · applications sent Dec 3–Dec 9**

You sent 2 applications in this period: 1 rejection, 1 still open.

**Only 1 rejection this week, so I can't tell yet what the problem was.** Here's what I know about it:

- **Siemens** — Product Manager: stopped before any interview was recorded (CV screening). Observation · 1 of 1 rejection.
- **N26** — Data Analyst: still open after apply. Observation · 1 of 1 rejection.

To get a clearer picture, add a note if you heard anything back.

For context, across all your applications (22 rejections): Data & Analytics roles make up most of them.`;

const breakdownText = `Here’s where your rejections show up by industry:

- Software: 7 times Pattern · 7 of 22 rejections
- FinTech: 6 times Pattern · 6 of 22 rejections
- Logistics: 5 times Pattern · 5 of 22 rejections

Ask “what should I improve based on my rejections?” for a simple summary of what to practice.`;

const learningText = `**What to learn next**

No recent period in this chat — using all history.

Here’s what repeats across these rejections: **dbt** · Pattern · 9 of 22 rejections.

**Focus first — dbt** · Pattern · 9 of 22 rejections · from comparing your CV with the posting

- [dbt Fundamentals](https://example.com/dbt) — dbt Labs · docs · free
  Helps with: dbt. Why: from comparing your CV with the Trade Republic posting.
- [dbt docs: Add data tests](https://example.com/tests) — dbt Labs · docs · free

Were these tips helpful?

Links last checked 9 Dec 2026`;

const draftText = `Draft cover letter for **Product Manager** at Allianz — written by a template.

---

**Writer**

Subject: Application for Product Manager

Dear Hiring Team,

I am writing to apply for the Product Manager role at Allianz.

_Fill in the specific project you want to highlight._`;

const trackerText = `### Allianz

- **Status:** Applied
- **Role:** Product Manager
- **Applied:** 2026-11-02

_No interview events yet._`;

describe("normalizeLegacyReply", () => {
  it("preserves section boundaries and evidence in a multi-theme rejection review", () => {
    const r = normalizeLegacyReply({ text: `**Last 30 days** · applications sent Nov 10–Dec 9

You sent **12** applications in this period: 5 rejections.

**What the rejections show** (5 in this period):
Clearest themes:
- **dbt** (skill gap) · Pattern · 4 of 5 rejections
- **Data & Analytics** (role family) · Pattern · 3 of 5 rejections
Early signals:
- **FinTech** (industry) · Possible pattern · 2 of 5 rejections
- **SQL** (skill gap) · Possible pattern · 2 of 5 rejections

For context, **Software** · Pattern · 7 of 22 rejections. This is not a result for the period above.` });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.body?.map(b => b.type)).toEqual(["p", "list", "list", "p"]);
    expect(r.body?.[0]).toEqual({ type: "p", text: "**What the rejections show** (5 in this period):" });
    const lists = r.body!.filter(b => b.type === "list");
    expect(lists.map(b => b.title)).toEqual(["Clearest themes:", "Early signals:"]);
    expect(lists.flatMap(b => b.items.map(i => i.evidence?.count))).toEqual([4, 3, 2, 2]);
    expect(lists[0]!.items[1]!.note).toBe("(role family)");
    expect(replyToMarkdown(r)).toContain("Pattern · 7 of 22 rejections. This is not");
  });

  it("merges overflow paragraphs without moving or dropping text", () => {
    const r = normalizeLegacyReply({ text: `Summary.\n\nFirst paragraph.\n\n- One\n- Two\n\nSecond paragraph.\n\nThird paragraph.\n\nFourth paragraph.\n\nFifth paragraph.` });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.body?.filter(b => b.type === "p")).toHaveLength(3);
    expect(replyToMarkdown(r)).toMatch(/First paragraph\.[\s\S]+One[\s\S]+Two[\s\S]+Second paragraph\.\n\nThird paragraph\.\n\nFourth paragraph\.\n\nFifth paragraph\./);
  });

  it("moves a long markdown span intact to the body", () => {
    const phrase = `**${"long phrase ".repeat(24).trim()}**`;
    const r = normalizeLegacyReply({ text: `Summary: (${phrase}).` });
    expect(r.lead).toBe("Summary:");
    expect(r.body).toEqual([{ type: "p", text: `(${phrase}).` }]);
  });

  it("does not discard an evidence claim when it is followed by a qualification or another claim", () => {
    const claim = "Possible pattern · 2 of 5 applications. Pattern · 4 of 8 rejections across all history.";
    const r = normalizeLegacyReply({ text: `Two signals:\n- **Software** — ${claim}\n- **FinTech** — A comparator.` });
    const list = r.body?.[0];
    expect(list?.type === "list" && list.items[0]!.note).toBe(claim);
  });

  it("keeps a subjectless Writer draft together through an italic paragraph and signature", () => {
    const text = "Hi Sam,\n\n_First, thank you._\n\nI would love to talk.\n\nBest,\nA.";
    const r = normalizeLegacyReply({ text: `Draft recruiter reply for **PM** at Allianz — written by a template:\n\n${text}\n\n_Fill in the [brackets] before sending._`, agents: ["writer"] });
    expect(r.body).toEqual([{ type: "draft", text }]);
    expect(r.next).toContain("[brackets]");
  });

  it("normalizes a period review", () => {
    const r = normalizeLegacyReply({ text: reviewText, agents: ["manager"] });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.lead).not.toMatch(/^#/);
    expect(r.lead.toLowerCase()).toMatch(/rejection|application|week|early|tell/);
    expect(r.body?.some((b) => b.type === "list")).toBe(true);
    const list = r.body?.find((b) => b.type === "list");
    if (list?.type === "list") {
      const siemens = list.items.find((i) => /Siemens/i.test(i.lead));
      expect(siemens?.evidence?.label).toBe("Observation");
      expect(siemens?.evidence?.count).toBe(1);
    }
    expect(JSON.stringify(r)).not.toContain("---");
    expect(r.footer?.via).toBe("Soarli");
  });

  it("normalizes an industry breakdown with evidence pills", () => {
    const r = normalizeLegacyReply({
      text: breakdownText,
      agents: ["manager"],
      rich: {
        kind: "choices",
        choices: [
          { id: "vol", label: "Is it the field or just volume?", value: "Is it the field or just volume?" },
          { id: "imp", label: "What should I improve?", value: "What should I improve based on my rejections?" },
        ],
      },
    });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.chips?.[0]?.value).toBe("Is it the field or just volume?");
    const list = r.body?.find((b) => b.type === "list");
    expect(list?.type).toBe("list");
    if (list?.type === "list") {
      expect(list.items.length).toBeGreaterThanOrEqual(2);
      expect(list.items.some((i) => i.evidence?.label === "Pattern" && i.evidence.count === 7)).toBe(true);
    }
  });

  it("normalizes a learning answer", () => {
    const r = normalizeLegacyReply({ text: learningText, agents: ["manager", "learningCoach"] });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.kind).toBe("learning");
    expect(r.footer?.via).toBe("Learning Coach");
    expect(r.scope).toMatch(/Links last checked|Dec 2026/i);
    expect(r.next).toMatch(/helpful/i);
    expect(r.body?.some((b) => b.type === "list")).toBe(true);
  });

  it("normalizes a cover letter draft with draft block", () => {
    const r = normalizeLegacyReply({ text: draftText, agents: ["manager", "writer"] });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.body?.some((b) => b.type === "draft")).toBe(true);
    const draft = r.body?.find((b) => b.type === "draft");
    expect(r.body).toEqual([draft]);
    expect(draft).toEqual({
      type: "draft", subject: "Application for Product Manager",
      text: "Dear Hiring Team,\n\nI am writing to apply for the Product Manager role at Allianz.",
    });
    expect(r.next).toBe("Fill in the specific project you want to highlight.");
    expect(JSON.stringify(r)).not.toContain("---");
    expect(r.lead).not.toMatch(/^\*\*Writer\*\*/);
  });

  it("normalizes tracker company status", () => {
    const r = normalizeLegacyReply({ text: trackerText, agents: ["manager", "tracker"] });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.kind).toBe("tracker");
    expect(r.lead).toMatch(/Allianz|Status|Applied/i);
  });

  it("maps errors to tone error without CLOUD AI kicker", () => {
    const r = normalizeLegacyReply({
      text: "Quota exceeded",
      status: "error",
      rich: {
        kind: "error",
        title: "Cloud AI quota exceeded",
        body: "Try again tomorrow or use on-device answers.",
        helpUrl: "https://example.com/help",
        helpLabel: "Learn more",
      },
      agents: ["manager"],
    });
    expect(validateSoarliReply(r)).toEqual([]);
    expect(r.kind).toBe("error");
    expect(r.tone).toBe("error");
    expect(r.lead).toMatch(/quota/i);
    expect(r.lead).not.toMatch(/^Cloud AI/i);
    expect(r.next).toContain("[Learn more](https://example.com/help)");
  });

  it("preserves clarify chips and values", () => {
    const r = normalizeLegacyReply({
      text: "Which applications should I compare? Choose a period by the date you applied.",
      rich: {
        kind: "choices",
        choices: [
          { id: "a", label: "All history", value: "All history" },
          { id: "b", label: "Last 30 days", value: "Last 30 days" },
          { id: "c", label: "Last week", value: "Last week" },
        ],
      },
      agents: ["manager"],
      kindHint: "clarify",
    });
    expect(r.kind).toBe("clarify");
    expect(r.chips?.map((c) => c.value)).toEqual(["All history", "Last 30 days", "Last week"]);
    expect(validateSoarliReply(r)).toEqual([]);
  });

  it("maps fitCompare rich content", () => {
    const r = normalizeLegacyReply({
      text: "",
      agents: ["manager", "jobScout"],
      rich: {
        kind: "fitCompare",
        items: [
          { rank: 1, company: "Allianz", title: "PM", score: 72, missing: "SQL", summary: "Strong match" },
          { rank: 2, company: "N26", title: "PM", score: 55, missing: "dbt", summary: "" },
        ],
      },
    });
    expect(r.body?.[0]?.type).toBe("fitCompare");
    expect(r.lead).toMatch(/Allianz/);
    expect(validateSoarliReply(r)).toEqual([]);
  });
});
