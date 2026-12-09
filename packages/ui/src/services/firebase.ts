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
  /** False when emulators have no real AI key/project, or the API key is a placeholder. */
  cloudAvailable: boolean;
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
  /**
   * Optional real Firebase AI Logic project while Auth/Firestore stay on emulators
   * (`VITE_AI_FIREBASE_API_KEY` / `VITE_AI_FIREBASE_PROJECT_ID`).
   */
  aiFirebaseConfig?: FirebaseOptions;
  local: LocalStore;
}

/** Placeholder / missing keys never talk to a real Gemini cloud project. */
export function isCloudAiConfigured(opts: {
  useEmulators?: boolean;
  apiKey?: string | null;
  aiApiKey?: string | null;
  aiProjectId?: string | null;
}): boolean {
  const key = String(opts.aiApiKey || opts.apiKey || "").trim();
  if (!key || key.length < 20 || /^(demo|test|placeholder|your[_-]?api[_-]?key|changeme)$/i.test(key)) {
    return false;
  }
  if (opts.useEmulators) {
    return Boolean(opts.aiApiKey && opts.aiProjectId);
  }
  return true;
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

  const aiConfig = opts.aiFirebaseConfig;
  const cloudAvailable = isCloudAiConfigured({
    useEmulators,
    apiKey: opts.firebaseConfig.apiKey,
    aiApiKey: aiConfig?.apiKey ?? (useEmulators ? null : opts.firebaseConfig.apiKey),
    aiProjectId: aiConfig?.projectId ?? (useEmulators ? null : opts.firebaseConfig.projectId),
  });

  // On-device Nano still needs an AI instance; cloud calls are gated by cloudAvailable.
  const aiApp =
    aiConfig?.apiKey && aiConfig.projectId && useEmulators
      ? initializeApp(aiConfig, "soarli-ai")
      : app;
  const ai = getAI(aiApp, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: !useEmulators });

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

  return { platform: opts.platform, app, auth, db, ai, rc, local: opts.local, cloudAvailable };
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
