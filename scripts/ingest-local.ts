// Runs the same ingest as the scheduled Cloud Function, from your machine (useful on the free Spark plan).
//   npm run ingest:local   → skips if the last local run was less than 60 minutes ago
import { doc, getDoc, serverTimestamp, setDoc, collection, getDocs } from "firebase/firestore";
import { RC_DEFAULTS } from "../packages/core/src/index.ts";
import { fetchTextWithTimeout, runIngest, type IngestFeed, type IngestStore } from "../functions/src/ingest/run.ts";
import { connectAsDemoUser } from "./firebaseClient.ts";

const { db, user } = await connectAsDemoUser();

const store: IngestStore = {
  async listFeeds() {
    return (await getDocs(collection(db, "feeds"))).docs.map((d) => ({ ...(d.data() as IngestFeed), id: d.id }));
  },
  async existingIds(ids) {
    const snaps = await Promise.all(ids.map((id) => getDoc(doc(db, "jobs", id))));
    return new Set(snaps.filter((s) => s.exists()).map((s) => s.id));
  },
  async createJobs(jobs) {
    for (const j of jobs) await setDoc(doc(db, "jobs", j.id), { ...JSON.parse(JSON.stringify(j)), createdBy: user.uid, createdAt: serverTimestamp() });
  },
  async lastRunAt() {
    return ((await getDoc(doc(db, "meta", "ingestLocal"))).get("lastRunAt") as number | undefined) ?? null;
  },
  async setLastRun(at, summary) {
    await setDoc(doc(db, "meta", "ingestLocal"), { lastRunAt: at, summary });
  },
};

const summary = await runIngest({ store, fetchText: fetchTextWithTimeout, intervalMinutes: Number(process.env.INGEST_INTERVAL_MINUTES ?? RC_DEFAULTS.ingestIntervalMinutes) });
console.log(JSON.stringify(summary, null, 2));
process.exit(0);
