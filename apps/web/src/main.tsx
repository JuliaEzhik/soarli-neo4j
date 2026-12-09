import { AppShell, indexedDbStore, initFirebase, SoarliProvider } from "@soarli/ui";
import "@soarli/ui/styles.css";
import { ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { firebaseConfig } from "./config.ts";

// A debug token in a hosted bundle would let anyone bypass App Check. Reference env vars individually
// (not via `const env = import.meta.env`) so Vite drops this branch and the token from production builds.
const debugToken = import.meta.env.DEV ? import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || undefined : undefined;
const recaptchaKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY;
const demoEmail = import.meta.env.VITE_DEMO_EMAIL;

const useEmulators = import.meta.env.VITE_USE_EMULATORS === "true";
const aiApiKey = import.meta.env.VITE_AI_FIREBASE_API_KEY as string | undefined;
const aiProjectId = import.meta.env.VITE_AI_FIREBASE_PROJECT_ID as string | undefined;

const services = initFirebase({
  platform: "web",
  firebaseConfig,
  useEmulators,
  appCheckProvider: !useEmulators && recaptchaKey && !debugToken ? new ReCaptchaEnterpriseProvider(recaptchaKey) : undefined,
  appCheckDebugToken: useEmulators ? undefined : debugToken,
  aiFirebaseConfig:
    aiApiKey && aiProjectId
      ? { apiKey: aiApiKey, projectId: aiProjectId, appId: import.meta.env.VITE_AI_FIREBASE_APP_ID || "1:0:web:local" }
      : undefined,
  local: indexedDbStore(),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoarliProvider services={services}>
      <AppShell demo={demoEmail ? { email: demoEmail, password: import.meta.env.VITE_DEMO_PASSWORD ?? "" } : undefined} />
    </SoarliProvider>
  </StrictMode>,
);
