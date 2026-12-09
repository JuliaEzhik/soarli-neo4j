/**
 * Upsert Mira demo applications into the demo user's My applications (Firestore emulator).
 *   npm run seed:mira-apps
 */
import { doc, setDoc } from "firebase/firestore";
import { buildMiraApplications } from "../packages/core/src/graph/seed/miraStory.ts";
import { connectAsDemoUser } from "./firebaseClient.ts";

const { db, user } = await connectAsDemoUser();
const apps = buildMiraApplications();
for (const app of apps) {
  const { id, ...data } = app;
  await setDoc(doc(db, "users", user.uid, "applications", id), JSON.parse(JSON.stringify({ ...data, updated_at: new Date().toISOString() })));
}
console.log(`Wrote ${apps.length} Mira applications for ${user.email} (${user.uid}). Refresh My applications.`);
process.exit(0);
