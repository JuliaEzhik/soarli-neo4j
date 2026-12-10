---
name: soarli-reply-style
description: Use when changing how Soarli answers look or are structured — bubble width, lead/body/chips/scope/via slots, evidence pills, drafts, or SoarliReply / normalizeLegacyReply / SoarliReplyView. Not for routing or which data to load.
---

# Soarli reply style

Every assistant answer uses one structure and one bubble width. Data and routing stay unchanged; this skill is about shape and voice.

## Structure (always this order)
1. **Lead** — direct answer first (number, recommendation, or status), in regular body text. Emphasize a key term when helpful, not the whole opening sentence. No “Great question”, no restating the question. ≤ 220 characters.
2. **Body** — short plain paragraphs (≤ 3) and/or one list of parallel items (≥ 2). Never nested lists; never a one-item list.
3. **Next** — at most one next-step sentence.
4. **Chips** — 2–4 real follow-ups (max 6).
5. **Scope** — muted line: period · dates · N of M · “by the date you applied” / link-check date.
6. **Via** — muted `via Soarli` or specialist label (existing AgentChip logic). Never `**Agent**` headings or `---` inside the text.

## Voice
- Warm, plain wording. No developer words (stage ids, “graph”, agent names) in the prose.
- List lines: **bold term** then a short note. Evidence as a pill: `Observation · 1 of 1 rejection` / `Possible pattern · 2 of 22` / `Pattern · 7 of 22`. Label must match count (1 / 2 / 3+).
- Links: `[short label](https://…)`, never bare URLs.
- Drafts sit in a draft box; lead says “I only draft; nothing is sent”.

## Design
- One assistant width: `width: 100%; max-width: var(--soarli-reply-max)` (40rem). User: `fit-content`, max 28rem.
- Colors only from existing memoway tokens (`var(--…)` / `color-mix`). No new hex in `.jw-reply*`.
- Classes: `.jw-reply`, `.jw-reply-lead`, `.jw-reply-list`, `.jw-reply-ev`, `.jw-reply-draft`, `.jw-reply-scope`, `.jw-reply-foot`.

## Code
- Types / validate / markdown: `packages/core/src/reply/soarliReply.ts`
- Legacy chats: `packages/core/src/reply/normalizeLegacy.ts`
- Render: `packages/ui/src/components/assistant/SoarliReplyView.tsx` (wired from `AssistantMessageList`)
- Producers should return `reply?: SoarliReply` with `text = replyToMarkdown(reply)` (Phase 2+). Until then the UI normalizes legacy markdown.
