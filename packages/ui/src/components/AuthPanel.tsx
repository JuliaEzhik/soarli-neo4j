import { createUserWithEmailAndPassword, signInAnonymously, signInWithEmailAndPassword } from "firebase/auth";
import { useState } from "react";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { BrandMark } from "./BrandMark.tsx";

export interface DemoCredentials {
  email: string;
  password: string;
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
      const code = (e as { code?: string }).code ?? "";
      setErr(
        code.includes("invalid-credential") || code.includes("wrong-password")
          ? "Wrong email or password."
          : code.includes("email-already-in-use")
            ? "That email already has an account. Sign in instead."
            : code.includes("weak-password")
              ? "Use at least 6 characters."
              : e instanceof Error
                ? e.message
                : String(e),
      );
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
          {demo?.email && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => signInWithEmailAndPassword(services.auth, demo.email, demo.password))}>
              Use the demo account
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => signInAnonymously(services.auth))}>
            Continue as guest
          </button>
        </div>
      </section>
    </div>
  );
}
