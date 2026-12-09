import type { AssistantAction } from "./types.ts";

export interface ActionValidation {
  ok: boolean;
  error?: string;
}

export function validateAction(action: AssistantAction): ActionValidation {
  switch (action.type) {
    case "CREATE_APPLICATION":
      if (!action.company.trim() || !action.role.trim()) return { ok: false, error: "I need both company and role to create an application." };
      return { ok: true };
    case "UPDATE_APPLICATION_STATUS":
      if (!action.company && !action.role) return { ok: false, error: "Please mention the company or role for the status update." };
      return { ok: true };
    case "ADD_INTERVIEW":
      if (!action.company && !action.role) return { ok: false, error: "Please mention which application this interview belongs to." };
      return { ok: true };
    case "UPDATE_INTERVIEW_STEP":
      if (!action.applicationId || !action.stepId) return { ok: false, error: "I don’t know which interview to update." };
      if (!Object.keys(action.patch).length) return { ok: false, error: "I couldn’t find what to change." };
      return { ok: true };
    case "DELETE_INTERVIEW_STEP":
      if (!action.applicationId || !action.stepId) return { ok: false, error: "I don’t know which interview to delete." };
      return { ok: true };
    case "PROCESS_REJECTION_MESSAGE":
      if (!action.company && !action.role) return { ok: false, error: "I couldn't identify the company for this rejection. Please tell me the company." };
      return { ok: true };
    case "GET_APPLICATION_DETAILS":
      if (!action.company.trim()) return { ok: false, error: "Please tell me the company name." };
      return { ok: true };
    case "UPDATE_SEARCH_FILTERS":
      if (!Object.keys(action.patch).length) return { ok: false, error: "I couldn't find a concrete filter change in that request." };
      return { ok: true };
    default:
      return { ok: true };
  }
}

export function confirmationReason(action: AssistantAction): string | null {
  if (action.requiresConfirmation) {
    if (action.type === "ADD_INTERVIEW") return "This can change interview timeline data. Reply 'confirm' to proceed.";
    if (action.type === "DELETE_INTERVIEW_STEP") return "This will delete that interview step. Reply 'confirm' to proceed.";
    return "Please confirm this action.";
  }
  return null;
}
