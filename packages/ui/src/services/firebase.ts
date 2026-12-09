import { RC_DEFAULTS, readRoutingConfig, type RoutingConfig } from "@soarli/core";
import { getAI, GoogleAIBackend, type AI } from "firebase/ai";
import { initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { CustomProvider, initializeAppCheck, type AppCheckOptions } from "firebase/app-check";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";
import { fetchAndActivate, getRemoteConfig, getValue, type RemoteConfig } from "firebase/remote-config";
import type { LocalStore } from "./localStore.ts";

export type Platform = "web" | "extension";

export interface Services {
  platform: Platform;
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  ai: AI;
  rc: RemoteConfig | null;
  local: LocalStore;
}

export interface InitOptions {
  platform: Platform;
  firebaseConfig: FirebaseOptions;
  /**
   * App Check attestation provider (web: ReCaptchaEnterpriseProvider). Omitted in the extension:
   * MV3 forbids loading the reCAPTCHA script, so it relies on the debug token.
   */
  appCheckProvider?: AppCheckOptions["provider"];
  /** App Check debug token (from a gitignored .env). `true` asks the SDK to generate one. */
  appCheckDebugToken?: string | boolean;
  /** Connect Auth / Firestore / Functions to the local Emulator Suite (never production). */
  useEmulators?: boolean;
  local: LocalStore;
}

export function initFirebase(opts: InitOptions): Services {
  const useEmulators = Boolean(opts.useEmulators);

  if (!useEmulators && (opts.appCheckDebugToken || !opts.appCheckProvider)) {
    // Must be set before initializeAppCheck. Register the token under App Check → Apps → Manage debug tokens.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = opts.appCheckDebugToken || true;
  }

  const app = initializeApp(opts.firebaseConfig);

  if (!useEmulators) {
    initializeAppCheck(app, {
      provider: opts.appCheckProvider ?? new CustomProvider({ getToken: () => Promise.reject(new Error("App Check: debug token only")) }),
      isTokenAutoRefreshEnabled: true,
    });
  }

  // Persistence + multi-tab cache can mix emulator and production data in IndexedDB — avoid when emulating.
  const db = initializeFirestore(
    app,
    useEmulators
      ? { localCache: memoryLocalCache() }
      : { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
  );

  const auth = getAuth(app);

  if (useEmulators) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8085);
    connectFunctionsEmulator(getFunctions(app), "127.0.0.1", 5001);
    console.info("[soarli] Firebase Auth/Firestore/Functions → Emulator Suite (127.0.0.1)");
  }

  const ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });

  let rc: RemoteConfig | null = null;
  if (!useEmulators) {
    try {
      rc = getRemoteConfig(app);
      rc.settings.minimumFetchIntervalMillis = 60 * 60 * 1000;
      rc.defaultConfig = { ...RC_DEFAULTS };
    } catch {
      rc = null;
    }
  }

  return { platform: opts.platform, app, auth, db, ai, rc, local: opts.local };
}

export async function loadRoutingConfig(rc: RemoteConfig | null): Promise<RoutingConfig> {
  if (!rc) return RC_DEFAULTS;
  try {
    await fetchAndActivate(rc);
  } catch {
    /* offline: cached or default values */
  }
  return readRoutingConfig((k) => {
    const v = getValue(rc, k);
    return v.getSource() === "static" ? undefined : v.asString();
  });
}
