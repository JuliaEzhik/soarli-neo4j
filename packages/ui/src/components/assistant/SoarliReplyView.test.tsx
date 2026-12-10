import { evidenceForCount, type SoarliReply } from "@soarli/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SoarliReplyView } from "./SoarliReplyView.tsx";
import { AssistantMessageList } from "./AssistantMessageList.tsx";

function skeleton(html: string): string {
  return html
    .replace(/ class="/g, " class=\"")
    .replace(/\s+/g, " ")
    .replace(/>([^<]*)</g, "><")
    .replace(/ class="([^"]*)"/g, (_, cls: string) => {
      const keep = cls
        .split(/\s+/)
        .filter((c) => c.startsWith("jw-reply") || c === "jw-assistant-choices" || c === "jw-fit-compare")
        .join(" ");
      return keep ? ` class="${keep}"` : "";
    })
    .replace(/<(button|a|mark|span|strong|em|pre|ul|ol|li|h3|div|p)(\s[^>]*)?>/g, (_, tag, attrs = "") => {
      const cls = attrs.match(/class="([^"]*)"/)?.[1];
      return cls ? `<${tag} class="${cls}">` : `<${tag}>`;
    })
    .replace(/<\/[^>]+>/g, (m) => m)
    .replace(/<[^>]+\/>/g, "")
    .trim();
}

const samples: Array<{ kind: SoarliReply["kind"]; reply: SoarliReply }> = [
  {
    kind: "review",
    reply: {
      version: 1,
      kind: "review",
      lead: "One of your two applications from last week was rejected.",
      body: [
        {
          type: "list",
          items: [
            { lead: "**Siemens**", note: "Stopped at CV screening.", evidence: evidenceForCount(1, 1) },
            { lead: "**N26**", note: "Still open." },
          ],
        },
      ],
      next: "Add a note if you heard anything back.",
      chips: [
        { id: "all", label: "All history", value: "All history" },
        { id: "learn", label: "What should I learn next?", value: "What should I learn next?" },
      ],
      scope: "Last week · applications sent Dec 3–Dec 9",
      footer: { via: "Soarli" },
    },
  },
  {
    kind: "breakdown",
    reply: {
      version: 1,
      kind: "breakdown",
      lead: "**Software** has rejected you most — 7 times.",
      body: [
        {
          type: "list",
          items: [
            { lead: "**Software**", note: "7 of 9 rejected", evidence: evidenceForCount(7, 22) },
            { lead: "**FinTech**", note: "6 of 7 rejected", evidence: evidenceForCount(6, 22) },
          ],
        },
      ],
      scope: "All history · 22 rejections",
      footer: { via: "Soarli" },
    },
  },
  {
    kind: "learning",
    reply: {
      version: 1,
      kind: "learning",
      lead: "Start with **dbt**: it’s a gap in 9 of your 22 rejections.",
      body: [
        {
          type: "list",
          title: "Start here — dbt",
          evidence: evidenceForCount(9, 22),
          items: [
            { lead: "[dbt Fundamentals](https://example.com/dbt)", note: "Free official course." },
            { lead: "[dbt docs](https://example.com/docs)", note: "Data tests." },
          ],
        },
      ],
      next: "Were these tips helpful?",
      scope: "All history · 22 rejected applications",
      footer: { via: "Learning Coach" },
    },
  },
  {
    kind: "tracker",
    reply: {
      version: 1,
      kind: "tracker",
      lead: "**Allianz** is still marked Applied.",
      body: [
        {
          type: "list",
          items: [
            { lead: "**Status**", note: "Applied" },
            { lead: "**Role**", note: "Product Manager" },
          ],
        },
      ],
      footer: { via: "Tracker" },
    },
  },
  {
    kind: "draft",
    reply: {
      version: 1,
      kind: "draft",
      lead: "I only draft; nothing is sent.",
      body: [{ type: "draft", subject: "Application for Product Manager", text: "Dear Hiring Team,\n\nI am writing…" }],
      footer: { via: "Writer" },
    },
  },
  {
    kind: "followUp",
    reply: {
      version: 1,
      kind: "followUp",
      lead: "Allianz has been quiet for 12 days.",
      body: [{ type: "p", text: "A short nudge this week keeps the door open." }],
      footer: { via: "Follow-up" },
    },
  },
  {
    kind: "interview",
    reply: {
      version: 1,
      kind: "interview",
      lead: "Siemens stopped at CV screening.",
      body: [{ type: "p", text: "That’s one data point, so I can’t say why yet." }],
      footer: { via: "Interview Coach" },
    },
  },
  {
    kind: "notes",
    reply: {
      version: 1,
      kind: "notes",
      lead: "Your draft scores 72 overall.",
      body: [{ type: "p", text: "Tighten the opening line and name one result." }],
      footer: { via: "Optimizer" },
    },
  },
  {
    kind: "clarify",
    reply: {
      version: 1,
      kind: "clarify",
      lead: "Which applications should I compare?",
      chips: [
        { id: "a", label: "All history", value: "All history" },
        { id: "b", label: "Last week", value: "Last week" },
      ],
      footer: { via: "Soarli" },
    },
  },
  {
    kind: "cloud",
    reply: {
      version: 1,
      kind: "cloud",
      lead: "I did not send anything to the cloud.",
      footer: { via: "Soarli" },
    },
  },
  {
    kind: "matches",
    reply: {
      version: 1,
      kind: "matches",
      lead: "**Allianz** is the best fit at 72%.",
      body: [
        {
          type: "fitCompare",
          items: [
            { rank: 1, company: "Allianz", title: "PM", score: 72, missing: "SQL", summary: "Strong" },
            { rank: 2, company: "N26", title: "PM", score: 55, missing: "dbt", summary: "" },
          ],
        },
      ],
      footer: { via: "Job Scout" },
    },
  },
  {
    kind: "error",
    reply: {
      version: 1,
      kind: "error",
      tone: "error",
      lead: "Cloud quota exceeded.",
      body: [{ type: "p", text: "Try again tomorrow." }],
      footer: { via: "Soarli" },
    },
  },
];

describe("SoarliReplyView structure", () => {
  it("renders a saved review with balanced emphasis, distinct sections and evidence pills", () => {
    const html = renderToStaticMarkup(<AssistantMessageList messages={[{
      role: "assistant", id: "review", at: 0,
      text: `Five rejections.\n\n**What the rejections show** (5 in this period):\n- **dbt** (skill gap) · Pattern · 4 of 5 rejections\n- **SQL** (skill gap) · Pattern · 3 of 5 rejections\nEarly signals:\n- **FinTech** (industry) · Possible pattern · 2 of 5 rejections\n- **Software** (industry) · Possible pattern · 2 of 5 rejections`,
    }]} />);
    expect(html).toContain("<strong>What the rejections show</strong> (5 in this period):");
    expect(html).not.toContain("**");
    expect(html).toMatch(/<\/ul>[\s\S]*Early signals:[\s\S]*<ul/);
    expect(html).toContain('class="jw-reply-ev is-possible">Possible pattern · 2 of 5 rejections');
  });

  it("keeps user markdown and friendly formatting for saved raw errors", () => {
    const html = renderToStaticMarkup(<AssistantMessageList messages={[
      { role: "user", id: "q", at: 0, text: "**Review** this:\n- [Job](https://example.com/job)" },
      { role: "assistant", id: "e", at: 1, status: "error", text: "429 RESOURCE_EXHAUSTED" },
    ]} />);
    expect(html).toContain("<strong>Review</strong>");
    expect(html).toContain('href="https://example.com/job"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("AI quota reached");
    expect(html).toContain('href="https://aistudio.google.com/"');
    expect(html).not.toContain("RESOURCE_EXHAUSTED");
  });

  it.each(samples)("renders $kind with shared reply skeleton", ({ reply }) => {
    const html = renderToStaticMarkup(<SoarliReplyView reply={reply} />);
    expect(html).toContain('class="jw-reply');
    expect(html).toContain("jw-reply-lead");
    expect(html).toContain("jw-reply-foot");
    expect(skeleton(html)).toMatch(/jw-reply/);
  });
});
