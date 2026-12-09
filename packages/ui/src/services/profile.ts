import { DEFAULT_PREFERENCES, normalizePreferences, type Analysis, type CustomSourceDef, type Preferences, type ProfileFacts } from "@soarli/core";
import type { LocalStore } from "./localStore.ts";

export interface Dismissal {
  jobId: string;
  title: string;
  company?: string;
  reason: string;
  at: number;
}

/** Everything personal. Lives only in IndexedDB / chrome.storage.local, keyed by Auth uid. */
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

/** Legacy unscoped key (pre multi-account). Migrated into profile:{uid} on first load. */
const LEGACY_PROFILE_KEY = "profile";

export function profileKey(uid: string): string {
  return `profile:${uid}`;
}

export function analysisKey(uid: string, jobId: string): string {
  return `analysis:${uid}:${jobId}`;
}

export async function loadProfile(local: LocalStore, uid: string): Promise<LocalProfile> {
  if (!uid) return { ...EMPTY_PROFILE, prefs: normalizePreferences(undefined) };
  const key = profileKey(uid);
  let p = await local.get<LocalProfile>(key);
  if (!p) {
    // One-time copy so an existing CV isn't lost after the per-user key change.
    const legacy = await local.get<LocalProfile>(LEGACY_PROFILE_KEY);
    if (legacy) {
      p = legacy;
      await local.set(key, legacy);
    }
  }
  return { ...EMPTY_PROFILE, ...(p ?? {}), prefs: normalizePreferences(p?.prefs) };
}

export async function saveProfile(local: LocalStore, uid: string, profile: LocalProfile): Promise<void> {
  if (!uid) return;
  await local.set(profileKey(uid), profile);
}

export async function loadAnalysis(local: LocalStore, uid: string, jobId: string, cvHash: string): Promise<Analysis | null> {
  if (!uid) return null;
  let a = await local.get<Analysis>(analysisKey(uid, jobId));
  if (!a) {
    // Legacy unscoped cache (same browser, older builds).
    a = await local.get<Analysis>(`analysis:${jobId}`);
  }
  return a && a.cvHash === cvHash ? a : null;
}

export async function saveAnalysis(local: LocalStore, uid: string, analysis: Analysis): Promise<void> {
  if (!uid) return;
  await local.set(analysisKey(uid, analysis.jobId), analysis);
}
