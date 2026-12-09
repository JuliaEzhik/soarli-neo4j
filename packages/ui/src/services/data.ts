import { migrateApplicationsNotes, type Application, type FeedConfig, type Job } from "@soarli/core";
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type DocumentData,
  type Firestore,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

/** Avoid re-saving the same migrated note on every snapshot. */
const migratedNoteIds = new Set<string>();

function millis(v: unknown, fallback = Date.now()): number {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === "number") return v;
  return fallback;
}

function optionalMillis(v: unknown): number | undefined {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return undefined;
}

function toJob(d: QueryDocumentSnapshot<DocumentData>): Job {
  const data = d.data({ serverTimestamps: "estimate" });
  const publishedAt = optionalMillis(data.publishedAt);
  return {
    ...(data as Job),
    id: d.id,
    postedAt: millis(data.postedAt),
    createdAt: millis(data.createdAt),
    ...(publishedAt !== undefined ? { publishedAt } : {}),
  };
}

function strip<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/** Public postings (ingest, employer, seed). Newest first; `onAdded` fires for jobs that arrive after the first snapshot. */
export function subscribePublicJobs(db: Firestore, onJobs: (jobs: Job[]) => void, onAdded: (jobs: Job[]) => void, onError?: (e: Error) => void) {
  let first = true;
  return onSnapshot(
    query(collection(db, "jobs"), orderBy("createdAt", "desc"), limit(200)),
    (snap) => {
      if (!first) {
        const added = snap.docChanges().filter((c) => c.type === "added" && !c.doc.metadata.hasPendingWrites);
        if (added.length) onAdded(added.map((c) => toJob(c.doc)));
      }
      first = false;
      onJobs(snap.docs.map(toJob));
    },
    onError,
  );
}

/** Jobs the user added from LinkedIn/XING/any platform. Private to the user. */
export function subscribeUserJobs(db: Firestore, uid: string, onJobs: (jobs: Job[]) => void) {
  return onSnapshot(query(collection(db, "users", uid, "jobs"), orderBy("createdAt", "desc"), limit(200)), (snap) => onJobs(snap.docs.map(toJob)));
}

export async function saveUserJob(db: Firestore, uid: string, job: Job): Promise<void> {
  await setDoc(doc(db, "users", uid, "jobs", job.id), strip({ ...job, createdAt: serverTimestamp(), postedBy: "user" }));
}

export async function postPublicJob(db: Firestore, uid: string, job: Job): Promise<void> {
  await setDoc(doc(db, "jobs", job.id), strip({ ...job, createdBy: uid, createdAt: serverTimestamp() }));
}

export type DemoJobSeed = Job & { postedMinutesAgo?: number };

/** Recompute seed postedAt from relative offsets so demo ads always look “today”. */
export function freshenDemoJobDates(jobs: Job[], seeds: DemoJobSeed[], now = Date.now()): Job[] {
  if (!jobs.length || !seeds.length) return jobs;
  const offsets = new Map(seeds.map((s) => [s.id, s.postedMinutesAgo ?? 0]));
  return jobs.map((job) => {
    if (!offsets.has(job.id) && job.postedBy !== "seed") return job;
    const mins = offsets.get(job.id);
    if (mins == null && job.postedBy !== "seed") return job;
    const postedAt = now - (mins ?? 0) * 60_000;
    return postedAt === job.postedAt ? job : { ...job, postedAt };
  });
}

/**
 * Create missing demo jobs and always re-date existing seed posts from postedMinutesAgo.
 * Keeps the New positions board useful for demos every day without a manual --fresh seed.
 */
export async function seedPublicJobs(db: Firestore, uid: string, seeds: DemoJobSeed[]): Promise<{ created: number; refreshed: number }> {
  let created = 0;
  let refreshed = 0;
  const now = Date.now();
  for (const s of seeds) {
    const { postedMinutesAgo, ...job } = s;
    const postedAt = now - (postedMinutesAgo ?? 0) * 60_000;
    const ref = doc(db, "jobs", job.id);
    const exists = await getDoc(ref);
    if (!exists.exists()) {
      await postPublicJob(db, uid, { ...job, postedAt, postedBy: "seed" });
      created++;
      continue;
    }
    if (exists.get("postedBy") !== "seed" && exists.get("createdBy") !== uid) continue;
    const prev = millis(exists.get("postedAt"), 0);
    // Re-date when the stored stamp drifted off today's relative offset (new calendar day, or clock skew).
    if (Math.abs(prev - postedAt) < 60_000) continue;
    // Rules allow seed refresh only for postedAt / createdAt / createdBy.
    await updateDoc(ref, { postedAt, createdAt: serverTimestamp(), createdBy: uid });
    refreshed++;
  }
  return { created, refreshed };
}

export interface FeedDoc extends FeedConfig {
  subscribers?: string[];
}

export function subscribeFeeds(db: Firestore, onFeeds: (feeds: FeedDoc[]) => void) {
  return onSnapshot(collection(db, "feeds"), (snap) => onFeeds(snap.docs.map((d) => ({ ...(d.data() as FeedDoc), id: d.id }))));
}

/** Feeds are shared; if someone already added this one, just subscribe to it. */
export async function addFeed(db: Firestore, uid: string, feed: FeedConfig): Promise<void> {
  const ref = doc(db, "feeds", feed.id);
  if ((await getDoc(ref)).exists()) return setFeedSubscription(db, uid, feed.id, true);
  await setDoc(ref, strip({ ...feed, enabled: feed.enabled, subscribers: [uid], addedBy: uid, createdAt: serverTimestamp() }));
}

export async function setFeedSubscription(db: Firestore, uid: string, feedId: string, on: boolean): Promise<void> {
  await updateDoc(doc(db, "feeds", feedId), { subscribers: on ? arrayUnion(uid) : arrayRemove(uid) });
}

export function subscribeApplications(db: Firestore, uid: string, onApps: (apps: Application[]) => void) {
  return onSnapshot(query(collection(db, "users", uid, "applications"), orderBy("created_at", "desc")), (snap) => {
    const raw = snap.docs.map((d) => ({ ...(d.data() as Application), id: d.id }));
    const { apps, changed } = migrateApplicationsNotes(raw);
    onApps(apps);
    for (const app of changed) {
      if (migratedNoteIds.has(`${uid}:${app.id}:${app.notes}`)) continue;
      migratedNoteIds.add(`${uid}:${app.id}:${app.notes}`);
      void saveApplication(db, uid, app);
    }
  });
}

export async function saveApplication(db: Firestore, uid: string, app: Application): Promise<void> {
  const { id, ...data } = app;
  await setDoc(doc(db, "users", uid, "applications", id), JSON.parse(JSON.stringify({ ...data, updated_at: new Date().toISOString() })));
}

export async function createApplicationDoc(db: Firestore, uid: string, app: Omit<Application, "id">, id?: string): Promise<string> {
  const data = JSON.parse(JSON.stringify(app));
  if (id) {
    await setDoc(doc(db, "users", uid, "applications", id), data);
    return id;
  }
  return (await addDoc(collection(db, "users", uid, "applications"), data)).id;
}

export async function deleteApplication(db: Firestore, uid: string, id: string): Promise<void> {
  await deleteDoc(doc(db, "users", uid, "applications", id));
}

/** Optional employer "Direct apply": only what the candidate explicitly approved. */
export async function sendDirectApplication(db: Firestore, uid: string, jobId: string, payload: { note: string; cvText: string; contact: string }): Promise<void> {
  await addDoc(collection(db, "jobs", jobId, "directApplications"), { ...payload, uid, createdAt: serverTimestamp() });
}

export function subscribeDirectApplications(db: Firestore, jobId: string, cb: (rows: Array<{ id: string; note: string; cvText: string; contact: string }>) => void) {
  return onSnapshot(collection(db, "jobs", jobId, "directApplications"), (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as { note: string; cvText: string; contact: string }) }))));
}
