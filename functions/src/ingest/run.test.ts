import { describe, expect, it } from "vitest";
import type { Job } from "../../../packages/core/src/index.ts";
import { runIngest, type IngestFeed, type IngestStore, type IngestSummary } from "./run.ts";

const GREENHOUSE = JSON.stringify({
  jobs: [
    { id: 1, title: "Data Analyst", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", location: { name: "Berlin, Germany" }, updated_at: "2026-11-27T10:00:00Z", content: "&lt;p&gt;SQL and Python&lt;/p&gt;" },
    { id: 2, title: "Data Analyst US", absolute_url: "https://boards.greenhouse.io/acme/jobs/2", location: { name: "New York, NY" }, updated_at: "2026-11-27T10:00:00Z", content: "&lt;p&gt;SQL&lt;/p&gt;" },
  ],
});

function memoryStore(feeds: IngestFeed[], existing: string[] = [], lastRun: number | null = null) {
  const created: Job[] = [];
  let last = lastRun;
  let summary: IngestSummary | null = null;
  const store: IngestStore = {
    listFeeds: async () => feeds,
    existingIds: async (ids) => new Set(ids.filter((id) => existing.includes(id) || created.some((j) => j.id === id))),
    createJobs: async (jobs) => void created.push(...jobs),
    lastRunAt: async () => last,
    setLastRun: async (at, s) => void ((last = at), (summary = s)),
  };
  return { store, created, get summary() { return summary; } };
}

const feed: IngestFeed = { id: "greenhouse-acme", type: "greenhouse", company: "Acme", token: "acme", enabled: true };

describe("runIngest", () => {
  it("creates only new European/remote jobs", async () => {
    const m = memoryStore([feed]);
    const s = await runIngest({ store: m.store, fetchText: async () => GREENHOUSE, intervalMinutes: 60, now: 1_000_000_000 });
    expect(s.created).toBe(1);
    expect(m.created[0].feedId).toBe("greenhouse-acme");
    expect(m.created[0].postedBy).toBe("ingest");
    const again = await runIngest({ store: m.store, fetchText: async () => GREENHOUSE, intervalMinutes: 60, now: 1_000_000_000 + 61 * 60_000 });
    expect(again.created).toBe(0);
  });

  it("never runs more often than every 60 minutes, even if Remote Config says less", async () => {
    const now = 2_000_000_000;
    const m = memoryStore([feed], [], now - 30 * 60_000);
    const s = await runIngest({ store: m.store, fetchText: async () => GREENHOUSE, intervalMinutes: 5, now });
    expect(s.skipped).toBe("interval");
    expect(m.created).toHaveLength(0);
  });

  it("respects a longer interval from Remote Config", async () => {
    const now = 3_000_000_000;
    const m = memoryStore([feed], [], now - 90 * 60_000);
    const s = await runIngest({ store: m.store, fetchText: async () => GREENHOUSE, intervalMinutes: 180, now });
    expect(s.skipped).toBe("interval");
  });

  it("skips feeds nobody uses and reports fetch errors per feed", async () => {
    const off: IngestFeed = { ...feed, id: "greenhouse-off", token: "off", enabled: false, subscribers: [] };
    const bad: IngestFeed = { ...feed, id: "greenhouse-bad", token: "bad" };
    const m = memoryStore([off, bad]);
    const s = await runIngest({ store: m.store, fetchText: async () => { throw new Error("HTTP 404"); }, intervalMinutes: 60 });
    expect(s.feeds).toBe(1);
    expect(s.errors).toEqual([{ feed: "greenhouse-bad", error: "HTTP 404" }]);
  });
});
