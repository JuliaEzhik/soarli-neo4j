/**
 * Soarli local-vs-cloud teaching file
 * -----------------------------------
 * Edit this list (or tell the agent to edit it) to steer routing quickly.
 *
 * - localAction: handled from tracker/feed/CV analyses — never cloud
 * - onDeviceAi: Gemini Nano / local rules (CV stays on device)
 * - cloud: needs Firebase cloud Gemini (research, multi-turn career chat, etc.)
 *
 * Parser patterns in parser.ts should match these intents; this file is the
 * human-readable contract the assistant should follow.
 */

export type AssistantRouteKind = "localAction" | "onDeviceAi" | "cloud";

export interface RoutingHint {
  intent: string;
  kind: AssistantRouteKind;
  examples: string[];
  notes?: string;
}

export const ASSISTANT_ROUTING_HINTS: RoutingHint[] = [
  {
    intent: "List / filter applications",
    kind: "localAction",
    examples: ["Show my active applications", "Which companies haven't responded?"],
  },
  {
    intent: "Application status / interview timing",
    kind: "localAction",
    examples: [
      "Status for Kranich Delivery",
      "and status there? when interview?",
      "what is the applied date there?",
      "which I mentioned before",
    ],
    notes: "Uses last focused company from the chat when the message omits the name.",
  },
  {
    intent: "Open positions to apply",
    kind: "localAction",
    examples: ["Which positions are in my list to apply?"],
  },
  {
    intent: "Best fit + missing skills",
    kind: "onDeviceAi",
    examples: [
      "Which position fits me better?",
      "which positions suits me better",
      "overall",
      "Which skills are missing?",
    ],
    notes: "Uses on-device CV↔JD scoring / cached analyses over New positions. Never send CV to cloud.",
  },
  {
    intent: "Create / update applications, interviews, filters",
    kind: "localAction",
    examples: [
      "I applied here Spreeblick Energy",
      "this is the role Analytics Engineer (m/w/d)",
      "I just applied at Siemens",
      "Kranich rejected me, change status",
      "Only show remote today",
    ],
    notes:
      "Partial create stays local; next message supplies missing company/role. When the role matches a New positions card, create also links jobId and removes it from the board.",
  },
  {
    intent: "Pasted rejection email",
    kind: "localAction",
    examples: ["We regret to inform you… focusing on other candidates… position of Data Engineer"],
    notes:
      "Ask Yes/No that it is a rejection, then match tracker apps (1 → confirm reject, many → choose, 0 → create-to-track or skip).",
  },
  {
    intent: "Pasted application confirmation email",
    kind: "localAction",
    examples: ["Thank you for your application… please be patient… your LichtBlick career team"],
    notes:
      "Ask Yes/No confirmation, extract company/role when present, match existing apps or create a new tracker entry.",
  },
  {
    intent: "Company research / grounded search",
    kind: "cloud",
    examples: ["Research Deloitte before my interview", "What does this company do?"],
  },
  {
    intent: "Free-form career chat (no local action match)",
    kind: "onDeviceAi",
    examples: ["Help me prepare negotiation talking points"],
    notes: "assistantPlanner: PREFER_ON_DEVICE, privacy preview if cloud fallback may run.",
  },
];
