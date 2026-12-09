import type { Job } from "../types.ts";

export type FeedType = "greenhouse" | "lever" | "personio" | "rss";

/** An official job feed the ingest function polls (stored in Firestore `feeds/`). */
export interface FeedConfig {
  id: string;
  type: FeedType;
  /** Display name, e.g. "N26". */
  company: string;
  /** Board token / company slug for Greenhouse, Lever, Personio. */
  token?: string;
  /** Feed URL for RSS/Atom. */
  url?: string;
  city?: string;
  enabled: boolean;
}

export interface ParseInput {
  url?: string;
  text?: string;
  /** `document.title` of the page, when captured by the extension. */
  pageTitle?: string;
}

export type FetchText = (url: string) => Promise<string>;

/**
 * A job source plugin. Feed sources implement `fetchNewJobs` (used by the scheduled ingest);
 * platform sources (LinkedIn, XING, StepStone, …) only implement `parseJob` for user-added jobs.
 * The feed, card and tracker only ever look sources up through the registry.
 */
export interface JobSource {
  id: string;
  name: string;
  icon: string;
  kind: "feed" | "platform";
  domains: string[];
  matches(url: string): boolean;
  fetchNewJobs?(feed: FeedConfig, fetchText: FetchText): Promise<Job[]>;
  parseJob(input: ParseInput): Partial<Job>;
}

/** A user-defined platform added in Settings (no code needed). */
export interface CustomSourceDef {
  id: string;
  name: string;
  icon: string;
  domains: string[];
}
