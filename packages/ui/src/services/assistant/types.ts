import type { Application, AppStatus, InterviewStep, Preferences, RemotePreference, SoarliReply } from "@soarli/core";

export type AssistantRole = "user" | "assistant" | "system";

export interface FitCompareRichItem {
  rank: number;
  company: string;
  title: string;
  score: number;
  missing: string;
  summary: string;
}

export interface AssistantRichFitCompare {
  kind: "fitCompare";
  items: FitCompareRichItem[];
}

export interface AssistantChoiceOption {
  id: string;
  label: string;
  /** Submitted as the next user message when clicked. */
  value: string;
}

export interface AssistantRichChoices {
  kind: "choices";
  choices: AssistantChoiceOption[];
}

export interface AssistantRichError {
  kind: "error";
  title: string;
  body: string;
  helpUrl?: string;
  helpLabel?: string;
}

export type AssistantRichContent = AssistantRichFitCompare | AssistantRichChoices | AssistantRichError;

export interface AssistantMessage {
  id: string;
  role: AssistantRole;
  text: string;
  at: number;
  status?: "pending" | "done" | "error";
  rich?: AssistantRichContent;
  /** Structured reply (Phase 1+). When missing, UI normalizes from text/rich. */
  reply?: SoarliReply;
  /** Agents that produced this reply (Manager first), for the "via …" chip and the trace panel. */
  agents?: string[];
  runId?: string;
}

export type PendingRejectionStage =
  | "confirmIsRejection"
  | "confirmUpdate"
  | "chooseApp"
  | "askCreate"
  | "askCompany"
  | "askAppliedDate";

export interface PendingRejectionState {
  stage: PendingRejectionStage;
  sourceText: string;
  role: string;
  company: string;
  rejectionDate: string;
  candidates: Array<{ id: string; company: string; role: string }>;
  selectedAppId?: string;
}

export type PendingApplyConfirmStage = "confirmIsApplyConfirm" | "askCompany" | "askRole" | "askAppliedDate";

export interface PendingApplyConfirmState {
  stage: PendingApplyConfirmStage;
  sourceText: string;
  role: string;
  company: string;
}

export type PendingInterviewStage =
  | "confirmAdd"
  | "chooseApp"
  | "askCompany"
  | "askRole"
  | "askCreate"
  | "askAppliedDate";

export interface PendingInterviewState {
  stage: PendingInterviewStage;
  sourceText: string;
  company: string;
  role: string;
  stageName: string;
  scheduledAt: string;
  durationMinutes: number | null;
  meetingUrl: string;
  withPeople: string;
  notes: string;
  candidates: Array<{ id: string; company: string; role: string }>;
  selectedAppId?: string;
  /** Applied-on date when creating a missing application before the interview step. */
  appliedOn?: string;
  engine: "LOCAL" | "RULES";
}

export type AssistantActionType =
  | "GET_APPLICATIONS"
  | "GET_APPLICATION_DETAILS"
  | "GET_OPEN_POSITIONS"
  | "COMPARE_FIT_LOCAL"
  | "GET_NEXT_INTERVIEW"
  | "GET_INTERVIEWS"
  | "GET_SEARCH_FILTERS"
  | "UPDATE_SEARCH_FILTERS"
  | "RESET_SEARCH_FILTERS"
  | "CREATE_APPLICATION"
  | "UPDATE_APPLICATION_STATUS"
  | "ADD_INTERVIEW"
  | "UPDATE_INTERVIEW_STEP"
  | "DELETE_INTERVIEW_STEP"
  | "PROCESS_REJECTION_MESSAGE";

export interface AssistantActionBase {
  id: string;
  type: AssistantActionType;
  sourceText: string;
  requiresConfirmation: boolean;
}

export interface GetApplicationsAction extends AssistantActionBase {
  type: "GET_APPLICATIONS";
  filter?:
    | "pre_applied"
    | "applied"
    | "interviewing"
    | "offer"
    | "rejected"
    | "withdrawn"
    | "active"
    | "unanswered"
    | "overview"
    | "all";
}

export interface GetOpenPositionsAction extends AssistantActionBase {
  type: "GET_OPEN_POSITIONS";
}

export interface CompareFitLocalAction extends AssistantActionBase {
  type: "COMPARE_FIT_LOCAL";
}

export interface GetApplicationDetailsAction extends AssistantActionBase {
  type: "GET_APPLICATION_DETAILS";
  company: string;
}

export type InterviewQueryWindow = "next" | "upcoming" | "next_week" | "this_month" | "all";

export interface GetNextInterviewAction extends AssistantActionBase {
  type: "GET_NEXT_INTERVIEW";
  company?: string;
  stepNameHint?: string;
}

export interface GetInterviewsAction extends AssistantActionBase {
  type: "GET_INTERVIEWS";
  window?: InterviewQueryWindow;
  company?: string;
  stepNameHint?: string;
}

/** One row from the last local interview listing (for “first one” / prep follow-ups). */
export interface LastInterviewListItem {
  appId: string;
  company: string;
  role: string;
  stepId: string;
  stepName: string;
  scheduledAt: string | null;
}

/** Focused interview step after create/list — real DB ids only. */
export interface ActiveInterviewEntity {
  type: "interview";
  applicationId: string;
  stepId: string;
  company: string;
  position: string;
  stage: string;
  scheduledAt: string | null;
  durationMinutes: number | null;
  meetingUrl: string;
  format: string;
}

export interface InterviewStepPatch {
  /** Full local datetime YYYY-MM-DDTHH:mm:00 when date and/or time resolved. */
  scheduledAt?: string | null;
  durationMinutes?: number | null;
  stepName?: string;
  meetingUrl?: string;
  format?: string;
  /** Appended to existing notes. */
  notesAppend?: string;
}

export interface CreateApplicationAction extends AssistantActionBase {
  type: "CREATE_APPLICATION";
  company: string;
  role: string;
  appliedOn?: string | null;
  positionUrl?: string;
  location?: string;
  notes?: string;
}

export interface GetSearchFiltersAction extends AssistantActionBase {
  type: "GET_SEARCH_FILTERS";
}

export interface UpdateSearchFiltersAction extends AssistantActionBase {
  type: "UPDATE_SEARCH_FILTERS";
  temporary: boolean;
  patch: Partial<Preferences> & {
    remotePreference?: RemotePreference;
    cities?: string[];
    countries?: string[];
    companiesInclude?: string[];
    companiesExclude?: string[];
  };
}

export interface ResetSearchFiltersAction extends AssistantActionBase {
  type: "RESET_SEARCH_FILTERS";
  temporary: boolean;
}

export interface UpdateApplicationStatusAction extends AssistantActionBase {
  type: "UPDATE_APPLICATION_STATUS";
  company?: string;
  role?: string;
  status: AppStatus;
  result?: "pending" | "pass" | "fail";
  date?: string;
}

export interface AddInterviewAction extends AssistantActionBase {
  type: "ADD_INTERVIEW";
  company?: string;
  role?: string;
  stepName: string;
  scheduledAt?: string | null;
  durationMinutes?: number | null;
  meetingUrl?: string;
  withPeople?: string;
  notes?: string;
}

export interface UpdateInterviewStepAction extends AssistantActionBase {
  type: "UPDATE_INTERVIEW_STEP";
  applicationId: string;
  stepId: string;
  patch: InterviewStepPatch;
}

export interface DeleteInterviewStepAction extends AssistantActionBase {
  type: "DELETE_INTERVIEW_STEP";
  applicationId: string;
  stepId: string;
}

export interface ProcessRejectionMessageAction extends AssistantActionBase {
  type: "PROCESS_REJECTION_MESSAGE";
  company?: string;
  role?: string;
  date?: string;
  notes?: string;
}

export type AssistantAction =
  | GetApplicationsAction
  | GetOpenPositionsAction
  | CompareFitLocalAction
  | GetApplicationDetailsAction
  | GetNextInterviewAction
  | GetInterviewsAction
  | GetSearchFiltersAction
  | UpdateSearchFiltersAction
  | ResetSearchFiltersAction
  | CreateApplicationAction
  | UpdateApplicationStatusAction
  | AddInterviewAction
  | UpdateInterviewStepAction
  | DeleteInterviewStepAction
  | ProcessRejectionMessageAction;

export interface AssistantActionResult {
  ok: boolean;
  summary: string;
  details?: string;
  touchedApplicationId?: string;
  data?: unknown;
  reversible?: boolean;
}

export interface ParsedInterviewMessage {
  kind: "invite" | "rejection" | "reschedule" | "cancel" | "other";
  company?: string;
  role?: string;
  date?: string;
  time?: string;
  timezone?: string;
  meetingUrl?: string;
  format?: string;
  notes?: string;
}

export interface ActionAuditRecord {
  id: string;
  at: number;
  type: AssistantActionType;
  sourceText: string;
  success: boolean;
  summary: string;
  touchedApplicationId?: string;
  previousApp?: Application | null;
  nextApp?: Application | null;
  createdAppId?: string;
  previousPrefs?: Preferences | null;
  nextPrefs?: Preferences | null;
  confirmationObtained: boolean;
}

export interface ActionResolution {
  app: Application;
  ambiguous: Application[];
}

export interface NextInterviewInfo {
  app: Application;
  step: InterviewStep;
}
