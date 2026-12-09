// Removes the demo user's subscription to feeds that are off by default and deletes jobs it ingested from them.
import { arrayRemove, collection, deleteDoc, getDocs, query, updateDoc, where } from "firebase/firestore";
import { SEED_FEEDS } from "../packages/core/src/index.ts";
import { connectAsDemoUser } from "./firebaseClient.ts";

const { db, user } = await connectAsDemoUser();
const off = SEED_FEEDS.filter((f) => !f.enabled).map((f) => f.id);
let unsubscribed = 0;
for (const d of (await getDocs(collection(db, "feeds"))).docs) {
  if (off.includes(d.id) && (d.get("subscribers") ?? []).includes(user.uid)) {
    await updateDoc(d.ref, { subscribers: arrayRemove(user.uid) });
    unsubscribed++;
  }
}
let deleted = 0;
for (const feedId of off) {
  const snap = await getDocs(query(collection(db, "jobs"), where("feedId", "==", feedId), where("createdBy", "==", user.uid)));
  for (const d of snap.docs) {
    await deleteDoc(d.ref);
    deleted++;
  }
}
console.log(`Unsubscribed from ${unsubscribed} feeds, deleted ${deleted} jobs.`);
process.exit(0);
