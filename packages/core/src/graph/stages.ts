import type { RejectionStage } from "../agents/rejectionStage.ts";
import type { GraphStageName } from "./types.ts";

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
