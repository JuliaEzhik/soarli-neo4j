import type { GraphStageName } from "./types.ts";

/** General stage tips for Observations — never claims *why* this user was rejected. */
export const STAGE_OBSERVATION_TIPS: Record<
  GraphStageName,
  { title: string; tip: string; actions: string[] }
> = {
  ats_screening: {
    title: "Rejected with little or no interview (ATS / CV screening)",
    tip: "At this stage, applications are often filtered on keyword match, layout simplicity, and title alignment with the posting — not a verdict on your overall fit.",
    actions: [
      "Compare your CV wording to the posting’s must-have skills (only rephrase what you already have).",
      "Keep a simple, ATS-friendly layout and a title that matches the role family.",
      "Use Top matches CV tips before the next apply in this family.",
    ],
  },
  recruiter: {
    title: "Rejected after recruiter / HR screen",
    tip: "Early human screens usually test clarity of motivation and a short, concrete self-introduction — still not enough alone to name a personal weakness.",
    actions: [
      "Prepare a 60-second pitch: target role → one proof point from your CV → why this company.",
      "Write down what was asked after each screen so later patterns can be evidenced.",
    ],
  },
  hiring_manager: {
    title: "Rejected after hiring-manager / behavioural round",
    tip: "These rounds often probe structured stories (STAR) and stakeholder judgment. One outcome is an observation, not a pattern.",
    actions: [
      "Draft three STAR stories from your CV (delivery, conflict, pushback).",
      "Add short interview notes after each round so shared topics can surface later.",
    ],
  },
  technical: {
    title: "Rejected after a technical round",
    tip: "Technical rounds surface tool depth and problem-solving. Without repeated evidence or notes, Soarli will not invent what went wrong.",
    actions: [
      "List topics that felt weak in your step notes (only what you wrote).",
      "Practise with verified resources once a possible pattern appears.",
    ],
  },
  case_study: {
    title: "Rejected after a case study / take-home",
    tip: "Case rounds test structure and communication of trade-offs as much as the answer itself.",
    actions: [
      "Save feedback or your own retrospective in interview notes.",
      "Reuse a clear case template: problem → options → choice → metric.",
    ],
  },
  final: {
    title: "Rejected at a final round",
    tip: "Final rounds mix fit, level, and competing candidates. One final-stage rejection stays an observation until more evidence connects.",
    actions: [
      "Capture what the panel focused on in notes.",
      "Compare with other late-stage outcomes before changing strategy.",
    ],
  },
  offer: {
    title: "Offer stage",
    tip: "Offer is a positive terminal stage — not used for rejection patterns.",
    actions: [],
  },
};
