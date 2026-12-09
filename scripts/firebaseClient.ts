// Node helper for the seed / local-ingest scripts: Firebase client SDK signed in as the demo user.
// Uses the same gitignored root .env.local as the apps (run with `node --env-file=.env.local`).
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword, type User } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";

export async function connectAsDemoUser(): Promise<{ db: Firestore; user: User }> {
  const env = process.env;
  const missing = ["VITE_FIREBASE_API_KEY", "VITE_FIREBASE_PROJECT_ID", "VITE_FIREBASE_APP_ID", "VITE_DEMO_EMAIL", "VITE_DEMO_PASSWORD"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing in .env.local: ${missing.join(", ")} (see .env.example)`);

  const useEmulators = env.VITE_USE_EMULATORS === "true";
  const app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  });
  const auth = getAuth(app);
  const db = getFirestore(app);

  if (useEmulators) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8085);
    console.info("[soarli] seed/ingest → Auth + Firestore emulators");
  }

  const email = env.VITE_DEMO_EMAIL!;
  const password = env.VITE_DEMO_PASSWORD!;
  let user: User;
  try {
    user = (await signInWithEmailAndPassword(auth, email, password)).user;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (!/user-not-found|invalid-credential/.test(code)) throw e;
    try {
      user = (await createUserWithEmailAndPassword(auth, email, password)).user;
      console.log(`Created demo user ${email}`);
    } catch (e2) {
      if ((e2 as { code?: string }).code === "auth/email-already-in-use") throw new Error(`Demo user ${email} exists with a different password. Fix VITE_DEMO_PASSWORD.`);
      throw e2;
    }
  }
  return { db, user };
}
