/** Where an AI result was produced. Derived from `response.inferenceSource` or from local rules. */
export type Where = "LOCAL" | "CLOUD";

/** Which engine produced a result: Gemini Nano, the deterministic local fallback, or cloud Gemini. */
export type Engine = "nano" | "rules" | "cloud";

export type ContractType =
  | "permanent"
  | "fixed_term"
  | "freelance"
  | "internship"
  | "working_student"
  | "unknown";

export type GermanLevel = "none" | "A1" | "A2" | "B1" | "B2" | "C1" | "C2" | "native";

export type Seniority = "junior" | "mid" | "senior" | "staff" | "lead" | "unknown";

export type RemoteMode = "onsite" | "hybrid" | "remote" | "unknown";

export interface HrContact {
  name: string;
  role: string;
  url: string;
}

/** A job posting as stored in Firestore `jobs/`. Public data only. */
export interface Job {
  id: string;
  /** JobSource plugin id (greenhouse, lever, personio, rss, linkedin, xing, employer, ...). */
  sourceId: string;
  feedId?: string;
  externalId?: string;
  title: string;
  company: string;
  location: string;
  /** Link to the post on its platform. */
  url: string;
  /** Employer's application form when known. */
  applyUrl?: string;
  /** Plain-text description. */
  description: string;
  /** Feed ordering/display time; may be an ingestion fallback. Epoch ms. */
  postedAt: number;
  /** Source publication instant, never derived from feed ordering/display time. */
  publishedAt?: number;
  createdAt?: number;
  salaryText?: string;
  contractType?: ContractType;
  hrContact?: HrContact | null;
  postedBy?: "ingest" | "employer" | "user" | "seed";
  /** Auth uid of the employer/seeder that wrote the public doc. */
  createdBy?: string;
  salaryBand?: string;
  directApply?: boolean;
}

/** Structured JD extracted on-device (or by local rules). */
export interface ParsedJob {
  title: string;
  company: string;
  location: string;
  skills: string[];
  seniority: Seniority;
  contractType: ContractType;
  language: "en" | "de" | "other";
  germanLevel: GermanLevel;
  remote: RemoteMode;
  salaryMin: number;
  salaryMax: number;
  salaryCurrency: string;
  visaSponsorship: "yes" | "no" | "unknown";
  hrContact: HrContact | null;
}

/** How Soarli addresses you in the evening pep talk. Stored only locally. */
export type Gender = "woman" | "man" | "nonbinary" | "unspecified";

/** Preferred employer size. Empty list in prefs = any size. */
export type CompanySize = "startup" | "smb" | "mid" | "large";

/** Remote preference for matching. */
export type RemotePreference = "ok" | "only" | "no";

/** CEFR (or native) level for a language the candidate speaks. */
export interface LanguageSkill {
  /** BCP-ish short code: de, en, fr, … */
  code: string;
  level: GermanLevel;
}

/** Personal preferences. Stored only locally (IndexedDB / chrome.storage.local). */
export interface Preferences {
  salaryFloor: number;
  /** 0 = no ceiling. */
  salaryCeiling: number;
  permanentOnly: boolean;
  needsVisaSponsorship: boolean;
  /**
   * German CEFR level — kept for dealbreakers / older profiles.
   * Synced from `languages` when a German entry exists.
   */
  germanLevel: GermanLevel;
  /** Languages the candidate speaks (UI). German entry drives germanLevel. */
  languages: LanguageSkill[];
  /** ISO-ish country codes from SEARCH_COUNTRIES. Default: Germany. */
  countries: string[];
  cities: string[];
  /** If non-empty, only these companies are kept (substring match). */
  companiesInclude: string[];
  /** Always drop these companies (substring match). */
  companiesExclude: string[];
  /** Empty = any size. */
  companySizes: CompanySize[];
  /** ok = remote fine; only = must be remote; no = onsite/hybrid only. */
  remotePreference: RemotePreference;
  /** @deprecated Derived from remotePreference !== "no". Kept for older profiles. */
  remoteOk: boolean;
  /** Optional; used only for the evening gentle nudge. Default: unspecified. */
  gender: Gender;
}

export interface FitResult {
  score: number;
  /** Canonical JD skills present / not found in the CV, compared on-device. */
  matchedSkills?: string[];
  missingSkills?: string[];
  fitSummary: string;
  missing: string;
  cvTip: string;
  linkedinMessage: string;
}

export interface DealbreakerHit {
  rule: "salary" | "contract" | "visa" | "german" | "city" | "country" | "company" | "company_size" | "remote";
  reason: string;
}

export interface Analysis {
  jobId: string;
  cvHash: string;
  parsed: ParsedJob;
  parsedBy: Where;
  parseEngine: Engine;
  fit: FitResult;
  /** False for the no-CV placeholder; older cached analyses may not specify this. */
  hasFit?: boolean;
  fitBy: Where;
  fitEngine: Engine;
  messageBy: Where;
  dealbreakers: DealbreakerHit[];
  passes: boolean;
  analyzedAt: number;
}

/** Facts extracted from the CV on-device; the only input to the anonymized profile. */
export interface ProfileFacts {
  years: number;
  roleFamily: string;
  skills: string[];
  city: string;
}

/** Snapshot of the job card stored with a tracked application. */
export interface JobCardSnapshot {
  jobId: string;
  sourceId: string;
  title: string;
  url: string;
  company: string;
  location: string;
  /** e.g. "Posted ~2 h ago" — shown on the feed card face. */
  postedLabel: string;
  /**
   * Absolute job posted/display time (epoch ms) frozen when the card was saved.
   * Copied from Job.postedAt so My applications keeps the position's date even after the feed rotates.
   */
  postedAt?: number;
  summary: string;
  missing: string;
  cvTip: string;
  hrContact: HrContact | null;
  linkedinMessage: string;
  matchScore: number;
  hasFit?: boolean;
  /** Verified source publication instant when known; prefer over postedAt for exact timing. */
  publishedAt?: number;
  matchedSkills?: string[];
  missingSkills?: string[];
  matchBy: Where;
  applyUrl: string;
}
