import { AppShell, chromeStorageStore, initFirebase, SoarliProvider } from "@soarli/ui";
import "@soarli/ui/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { firebaseConfig } from "../../web/src/config.ts";
import { AnalyzePage } from "./AnalyzePage.tsx";

const env = import.meta.env;

const useEmulators = env.VITE_USE_EMULATORS === "true";
const aiApiKey = env.VITE_AI_FIREBASE_API_KEY as string | undefined;
const aiProjectId = env.VITE_AI_FIREBASE_PROJECT_ID as string | undefined;

const services = initFirebase({
  platform: "extension",
  firebaseConfig,
  useEmulators,
  appCheckDebugToken: useEmulators ? undefined : env.VITE_APPCHECK_DEBUG_TOKEN || true,
  aiFirebaseConfig:
    aiApiKey && aiProjectId
      ? { apiKey: aiApiKey, projectId: aiProjectId, appId: env.VITE_AI_FIREBASE_APP_ID || "1:0:web:local" }
      : undefined,
  local: chromeStorageStore(),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoarliProvider services={services}>
      <AppShell
        compact
        demo={env.VITE_DEMO_EMAIL ? { email: env.VITE_DEMO_EMAIL, password: env.VITE_DEMO_PASSWORD ?? "" } : undefined}
        extraTabs={[{ id: "page", label: "This page", render: () => <AnalyzePage /> }]}
      />
    </SoarliProvider>
  </StrictMode>,
);
