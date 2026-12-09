import { clampIngestInterval, FEED_SOURCES, isEuropeOrRemote, truncate, type FeedConfig, type FetchText, type Job } from "../../../packages/core/src/index.ts";

export interface IngestFeed extends FeedConfig {
  subscribers?: string[];
}

/** Storage adapter: Admin SDK in Cloud Functions, client SDK in scripts/ingest-local.ts. */
export interface IngestStore {
  listFeeds(): Promise<IngestFeed[]>;
  existingIds(ids: string[]): Promise<Set<string>>;
  createJobs(jobs: Job[]): Promise<void>;
  lastRunAt(): Promise<number | null>;
  setLastRun(at: number, summary: IngestSummary): Promise<void>;
}

export interface IngestSummary {
  skipped?: "interval";
  feeds: number;
  fetched: number;
  created: number;
  errors: Array<{ feed: string; error: string }>;
}

export const MAX_JOBS_PER_FEED = 60;
const SLACK_MS = 2 * 60 * 1000;

/**
 * Polls official feeds (Greenhouse, Lever, Personio, RSS) and creates only jobs we haven't seen.
 * The interval comes from Remote Config and is clamped to ≥ 60 min; the schedule itself is hourly.
 */
export async function runIngest(opts: { store: IngestStore; fetchText: FetchText; intervalMinutes: number; now?: number; force?: boolean }): Promise<IngestSummary> {
  const now = opts.now ?? Date.now();
  const interval = clampIngestInterval(opts.intervalMinutes);
  const last = await opts.store.lastRunAt();
  if (!opts.force && last != null && now - last < interval * 60_000 - SLACK_MS) {
    return { skipped: "interval", feeds: 0, fetched: 0, created: 0, errors: [] };
  }

  const feeds = (await opts.store.listFeeds()).filter((f) => f.enabled || (f.subscribers?.length ?? 0) > 0);
  const summary: IngestSummary = { feeds: feeds.length, fetched: 0, created: 0, errors: [] };

  for (const feed of feeds) {
    const source = FEED_SOURCES.find((s) => s.id === feed.type);
    if (!source?.fetchNewJobs) continue;
    try {
      const jobs = (await source.fetchNewJobs(feed, opts.fetchText))
        .filter((j) => isEuropeOrRemote(j.location))
        .sort((a, b) => b.postedAt - a.postedAt)
        .slice(0, MAX_JOBS_PER_FEED)
        .map((j) => ({
          ...j,
          feedId: feed.id,
          title: truncate(j.title, 200),
          company: truncate(j.company, 160),
          location: truncate(j.location, 160),
          description: truncate(j.description, 20000),
          postedBy: "ingest" as const,
        }));
      summary.fetched += jobs.length;
      const seen = await opts.store.existingIds(jobs.map((j) => j.id));
      const fresh = jobs.filter((j) => !seen.has(j.id));
      if (fresh.length) await opts.store.createJobs(fresh);
      summary.created += fresh.length;
    } catch (e) {
      summary.errors.push({ feed: feed.id, error: e instanceof Error ? e.message : String(e) });
    }
  }

  await opts.store.setLastRun(now, summary);
  return summary;
}

export const fetchTextWithTimeout: FetchText = async (url) => {
  const res = await fetch(url, { headers: { "User-Agent": "SoarliIngest/0.1 (+https://github.com/)", Accept: "application/json, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
};
