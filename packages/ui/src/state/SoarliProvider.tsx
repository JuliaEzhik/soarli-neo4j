import { createDefaultRegistry, RC_DEFAULTS, type CloudPreview, type RoutingConfig, type SourceRegistry } from "@soarli/core";
import { onAuthStateChanged, type User } from "firebase/auth";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PrivacyModal } from "../components/PrivacyModal.tsx";
import { ToastHost, type ToastItem } from "../components/Toast.tsx";
import { loadRoutingConfig, type Services } from "../services/firebase.ts";
import { clearRuns } from "../services/agents/traceLog.ts";
import { EMPTY_PROFILE, loadProfile, saveProfile, type LocalProfile } from "../services/profile.ts";
import { deviceStatus, FirebaseRunner, type DeviceStatus } from "../services/runner.ts";

export interface SoarliContext {
  services: Services;
  user: User | null;
  authReady: boolean;
  profile: LocalProfile;
  profileReady: boolean;
  updateProfile(patch: Partial<LocalProfile> | ((p: LocalProfile) => LocalProfile)): Promise<void>;
  cfg: RoutingConfig;
  registry: SourceRegistry;
  runner: FirebaseRunner;
  device: DeviceStatus;
  downloadProgress: number | null;
  enableDevice(): void;
  online: boolean;
  /**
   * False in emulator mode without a real AI project/key, or when the API key is a placeholder.
   * Cloud chips and gate() stay off when this is false.
   */
  cloudAvailable: boolean;
  /** Shows the "This is all the cloud sees" modal; resolves true only if the user approves. */
  approve(preview: CloudPreview): Promise<boolean>;
  toast(text: string, kind?: ToastItem["kind"]): void;
}

const Ctx = createContext<SoarliContext | null>(null);

export function useSoarli(): SoarliContext {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSoarli must be used inside <SoarliProvider>");
  return c;
}

export function SoarliProvider({ services, children }: { services: Services; children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<LocalProfile>(EMPTY_PROFILE);
  const [profileReady, setProfileReady] = useState(false);
  const [cfg, setCfg] = useState<RoutingConfig>(RC_DEFAULTS);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const runner = useMemo(() => new FirebaseRunner(services.ai, () => cfgRef.current), [services.ai]);
  const [device, setDevice] = useState<DeviceStatus>("unavailable");
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const [pending, setPending] = useState<{ preview: CloudPreview; resolve: (ok: boolean) => void } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const initStarted = useRef(false);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  useEffect(() => onAuthStateChanged(services.auth, (u) => (setUser(u), setAuthReady(true))), [services.auth]);

  // Local CV / prefs / dismissals are per Auth uid — reload (or clear) whenever the signed-in user changes.
  useEffect(() => {
    let alive = true;
    setProfileReady(false);
    clearRuns();
    const uid = user?.uid;
    if (!uid) {
      setProfile(EMPTY_PROFILE);
      profileRef.current = EMPTY_PROFILE;
      setProfileReady(true);
      return;
    }
    loadProfile(services.local, uid).then((p) => {
      if (!alive) return;
      profileRef.current = p;
      setProfile(p);
      setProfileReady(true);
    });
    return () => {
      alive = false;
    };
  }, [services.local, user?.uid]);

  useEffect(() => {
    loadRoutingConfig(services.rc).then(setCfg);
  }, [services]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => (window.removeEventListener("online", up), window.removeEventListener("offline", down));
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = () => deviceStatus().then((s) => alive && setDevice(s));
    tick();
    const id = setInterval(tick, 4000);
    return () => ((alive = false), clearInterval(id));
  }, []);

  const enableDevice = useCallback(() => {
    if (initStarted.current) return;
    initStarted.current = true;
    runner
      .initializeDeviceModel((p) => setDownloadProgress(p))
      .then(() => deviceStatus().then(setDevice))
      .catch(() => (initStarted.current = false));
  }, [runner]);

  // initializeDeviceModel() needs user activation: hook the first click anywhere.
  useEffect(() => {
    const onFirst = () => enableDevice();
    window.addEventListener("pointerdown", onFirst, { once: true });
    return () => window.removeEventListener("pointerdown", onFirst);
  }, [enableDevice]);
  const updateProfile = useCallback(
    async (patch: Partial<LocalProfile> | ((p: LocalProfile) => LocalProfile)) => {
      const uid = user?.uid;
      if (!uid) return;
      const prev = profileRef.current;
      const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      profileRef.current = next;
      setProfile(next);
      await saveProfile(services.local, uid, next);
    },
    [services.local, user?.uid],
  );

  const registry = useMemo(() => createDefaultRegistry(profile.customSources), [profile.customSources]);

  const approve = useCallback((preview: CloudPreview) => new Promise<boolean>((resolve) => setPending({ preview, resolve })), []);

  const toast = useCallback((text: string, kind: ToastItem["kind"] = "info") => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const value: SoarliContext = {
    services,
    user,
    authReady,
    profile,
    profileReady,
    updateProfile,
    cfg,
    registry,
    runner,
    device,
    downloadProgress,
    enableDevice,
    online,
    cloudAvailable: services.cloudAvailable,
    approve,
    toast,
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      {pending && (
        <PrivacyModal
          preview={pending.preview}
          onDecision={(ok) => {
            pending.resolve(ok);
            setPending(null);
          }}
        />
      )}
      <ToastHost items={toasts} />
    </Ctx.Provider>
  );
}
