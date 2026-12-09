// Seeds the demo: creates the demo user, the German tech company feeds and the fictional jobs in demo/jobs_seed.json.
//   npm run seed            → add what's missing and always re-date demo jobs to "today"
//   npm run seed -- --fresh → same (kept for older scripts / README)
import { readFileSync } from "node:fs";
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { SEED_FEEDS, type Job } from "../packages/core/src/index.ts";
import { connectAsDemoUser } from "./firebaseClient.ts";

const seeds = JSON.parse(readFileSync(new URL("../demo/jobs_seed.json", import.meta.url), "utf8")) as Array<Job & { postedMinutesAgo?: number }>;

const { db, user } = await connectAsDemoUser();
console.log(`Signed in as ${user.email} (${user.uid})`);

let feeds = 0;
for (const f of SEED_FEEDS) {
  const ref = doc(db, "feeds", f.id);
  if ((await getDoc(ref)).exists()) continue;
  await setDoc(ref, { ...JSON.parse(JSON.stringify(f)), subscribers: f.enabled ? [user.uid] : [], addedBy: user.uid, createdAt: serverTimestamp() });
  feeds++;
}

let created = 0;
let redated = 0;
for (const s of seeds) {
  const { postedMinutesAgo = 0, ...job } = s;
  const ref = doc(db, "jobs", job.id);
  const postedAt = Date.now() - postedMinutesAgo * 60_000;
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, { ...JSON.parse(JSON.stringify(job)), postedAt, postedBy: "seed", createdBy: user.uid, createdAt: serverTimestamp() });
    created++;
  } else if (snap.get("createdBy") === user.uid || snap.get("postedBy") === "seed") {
    // Always re-date demo posts so the feed stays useful every day.
    await updateDoc(ref, { postedAt, createdAt: serverTimestamp(), createdBy: user.uid, postedBy: "seed" });
    redated++;
  }
}

console.log(`Feeds added: ${feeds}. Demo jobs added: ${created}, re-dated: ${redated}.`);
process.exit(0);
