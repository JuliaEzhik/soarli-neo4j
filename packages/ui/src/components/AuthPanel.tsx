import { createUserWithEmailAndPassword, signInAnonymously, signInWithEmailAndPassword, type Auth } from "firebase/auth";
import { useState } from "react";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { BrandMark } from "./BrandMark.tsx";

export interface DemoCredentials {
  email: string;
  password: string;
}

/** Sign in as the demo user; create the account in the Auth emulator if it isn't there yet. */
export async function signInDemoAccount(auth: Auth, email: string, password: string): Promise<void> {
  try {
    await signInWithEmailAndPassword(auth, email, password);
    return;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    // Emulator (and some Firebase versions) use user-not-found; others collapse to invalid-credential.
    if (!/user-not-found|invalid-credential|wrong-password|invalid-email/.test(code)) throw e;
  }
  try {
    await createUserWithEmailAndPassword(auth, email, password);
  } catch (e2) {
    const code = (e2 as { code?: string }).code ?? "";
    if (code.includes("email-already-in-use")) {
      await signInWithEmailAndPassword(auth, email, password);
      return;
    }
    throw e2;
  }
}

function friendlyAuthError(e: unknown): string {
  const code = (e as { code?: string }).code ?? "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "Wrong email or password. For the demo account, click “Use the demo account” (it creates the user in the local Auth emulator if needed).";
  }
  if (code.includes("email-already-in-use")) return "That email already has an account. Sign in instead.";
  if (code.includes("weak-password")) return "Use at least 6 characters.";
  return e instanceof Error ? e.message : String(e);
}

export function AuthPanel({ demo }: { demo?: DemoCredentials }) {
  const { services } = useSoarli();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setErr("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(friendlyAuthError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="jw-auth">
      <section className="panel jw-auth-card">
        <p className="jw-eyebrow">
          <span>
            <BrandMark />
          </span>
          <span>On-device AI</span>
          <span>Europe</span>
        </p>
        <h1 className="jw-display">
          Find the job.
          <br />
          Keep your data.
        </h1>
        <p className="panel-desc">Private-by-default job copilot. Your CV is analysed on your device with Gemini Nano; the cloud only sees what you approve.</p>
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => (mode === "in" ? signInWithEmailAndPassword(services.auth, email, password) : createUserWithEmailAndPassword(services.auth, email, password)));
          }}
        >
          <label className="field">
            <span className="field-label">Email</span>
            <input className="input" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input className="input" type="password" required minLength={6} autoComplete={mode === "in" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {err && <p className="form-error">{err}</p>}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {mode === "in" ? "Sign in" : "Create account"}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(mode === "in" ? "up" : "in")}>
              {mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}
            </button>
          </div>
        </form>
        <div className="jw-auth-alt">
          {demo?.email && demo.password && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => signInDemoAccount(services.auth, demo.email, demo.password))}>
              Use the demo account
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => signInAnonymously(services.auth))}>
            Continue as guest
          </button>
        </div>
        {demo?.email ? <p className="field-hint jw-auth-demo-hint">Demo: {demo.email} (created automatically in the local Auth emulator)</p> : null}
      </section>
    </div>
  );
}
