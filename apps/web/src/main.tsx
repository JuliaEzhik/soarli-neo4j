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

const services = initFirebase({
  platform: "web",
  firebaseConfig,
  useEmulators,
  appCheckProvider: !useEmulators && recaptchaKey && !debugToken ? new ReCaptchaEnterpriseProvider(recaptchaKey) : undefined,
  appCheckDebugToken: useEmulators ? undefined : debugToken,
  local: indexedDbStore(),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoarliProvider services={services}>
      <AppShell demo={demoEmail ? { email: demoEmail, password: import.meta.env.VITE_DEMO_PASSWORD ?? "" } : undefined} />
    </SoarliProvider>
  </StrictMode>,
);
