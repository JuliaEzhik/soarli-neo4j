import type { RejectionStage } from "../agents/rejectionStage.ts";
import type { GraphStageName } from "./types.ts";

/** Human label for a graph/stage insight key (never print raw ids like ats_screening). */
export function stageLabel(raw: string): string {
  const map: Record<string, string> = {
    ats_screening: "CV screening",
    recruiter: "recruiter / HR screen",
    hiring_manager: "hiring-manager round",
    technical: "a technical round",
    case_study: "a case study / take-home",
    final: "a final round",
    offer: "offer stage",
    cv_screen: "CV screening",
    hr_screen: "recruiter / HR screen",
    behavioural: "hiring-manager round",
  };
  return map[raw] ?? raw.replace(/_/g, " ");
}

/** Map tracker RejectionStage → Relate Stage.name (Part B vocabulary). */
export function rejectionStageToGraph(stage: RejectionStage): GraphStageName | null {
  switch (stage) {
    case "cv_screen":
      return "ats_screening";
    case "hr_screen":
      return "recruiter";
    case "technical":
      return "technical";
    case "behavioural":
      return "hiring_manager";
    default:
      return null;
  }
}

/** Stable Stage node id = stage name (one global node per funnel step). */
export function stageId(name: GraphStageName): string {
  return `stage_${name}`;
}
