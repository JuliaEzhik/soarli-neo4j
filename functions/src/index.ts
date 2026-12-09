import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getRemoteConfig } from "firebase-admin/remote-config";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { RC_DEFAULTS, type Job } from "../../packages/core/src/index.ts";
import { fetchTextWithTimeout, runIngest, type IngestFeed, type IngestStore } from "./ingest/run.ts";

initializeApp();
const db = getFirestore();

async function intervalFromRemoteConfig(): Promise<number> {
  try {
    const template = await getRemoteConfig().getTemplate();
    const param = template.parameters.ingestIntervalMinutes?.defaultValue;
    const value = param && "value" in param ? Number(param.value) : NaN;
    return Number.isFinite(value) ? value : RC_DEFAULTS.ingestIntervalMinutes;
  } catch (e) {
    logger.warn("Remote Config unavailable, using default ingest interval", e);
    return RC_DEFAULTS.ingestIntervalMinutes;
  }
}

const adminStore: IngestStore = {
  async listFeeds() {
    const snap = await db.collection("feeds").get();
    return snap.docs.map((d) => ({ ...(d.data() as IngestFeed), id: d.id }));
  },
  async existingIds(ids) {
    if (!ids.length) return new Set();
    const snaps = await db.getAll(...ids.map((id) => db.collection("jobs").doc(id)));
    return new Set(snaps.filter((s) => s.exists).map((s) => s.id));
  },
  async createJobs(jobs: Job[]) {
    const writer = db.bulkWriter();
    for (const j of jobs) {
      const clean = JSON.parse(JSON.stringify(j));
      writer.create(db.collection("jobs").doc(j.id), { ...clean, createdBy: "ingest", createdAt: FieldValue.serverTimestamp() }).catch(() => undefined);
    }
    await writer.close();
  },
  async lastRunAt() {
    const s = await db.doc("meta/ingest").get();
    return (s.get("lastRunAt") as number | undefined) ?? null;
  },
  async setLastRun(at, summary) {
    await db.doc("meta/ingest").set({ lastRunAt: at, summary });
  },
};

/** Hourly at most. Remote Config `ingestIntervalMinutes` (≥ 60) can make it run less often, never more. */
export const ingestJobs = onSchedule({ schedule: "every 60 minutes", region: "europe-west3", timeoutSeconds: 300, memory: "512MiB" }, async () => {
  const summary = await runIngest({ store: adminStore, fetchText: fetchTextWithTimeout, intervalMinutes: await intervalFromRemoteConfig() });
  logger.info("ingest", summary);
});
