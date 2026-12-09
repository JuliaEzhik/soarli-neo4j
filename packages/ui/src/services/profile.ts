import { DEFAULT_PREFERENCES, normalizePreferences, type Analysis, type CustomSourceDef, type Preferences, type ProfileFacts } from "@soarli/core";
import type { LocalStore } from "./localStore.ts";

export interface Dismissal {
  jobId: string;
  title: string;
  company?: string;
  reason: string;
  at: number;
}

/** Everything personal. Lives only in IndexedDB / chrome.storage.local. */
export interface LocalProfile {
  cvText: string;
  cvFileName: string;
  prefs: Preferences;
  facts: ProfileFacts | null;
  factsEngine: "nano" | "rules" | null;
  /** User opted in to cloud fallback for parsing *public* job text when Nano is unavailable. */
  allowCloudParse: boolean;
  customSources: CustomSourceDef[];
  dismissals: Dismissal[];
  /** User closed the “import your CV” feed notice. */
  hideCvHint?: boolean;
  /**
   * Jobs that landed on New positions and stay until Applied / Not for me.
   * Ingest only admits today’s posts; once listed they remain across days.
   */
  boardJobIds?: string[];
}

export const EMPTY_PROFILE: LocalProfile = {
  cvText: "",
  cvFileName: "",
  prefs: DEFAULT_PREFERENCES,
  facts: null,
  factsEngine: null,
  allowCloudParse: false,
  customSources: [],
  dismissals: [],
  hideCvHint: false,
  boardJobIds: [],
};

const PROFILE_KEY = "profile";

export async function loadProfile(local: LocalStore): Promise<LocalProfile> {
  const p = await local.get<LocalProfile>(PROFILE_KEY);
  return { ...EMPTY_PROFILE, ...(p ?? {}), prefs: normalizePreferences(p?.prefs) };
}

export async function saveProfile(local: LocalStore, profile: LocalProfile): Promise<void> {
  await local.set(PROFILE_KEY, profile);
}

export async function loadAnalysis(local: LocalStore, jobId: string, cvHash: string): Promise<Analysis | null> {
  const a = await local.get<Analysis>(`analysis:${jobId}`);
  return a && a.cvHash === cvHash ? a : null;
}

export async function saveAnalysis(local: LocalStore, analysis: Analysis): Promise<void> {
  await local.set(`analysis:${analysis.jobId}`, analysis);
}
