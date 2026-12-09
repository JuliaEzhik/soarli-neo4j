import { analyzeJob, cvHash, type Analysis, type Job } from "@soarli/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadAnalysis, saveAnalysis } from "../services/profile.ts";
import { useSoarli } from "./SoarliProvider.tsx";

export interface AnalysesControls {
  analyses: Record<string, Analysis>;
  pending: number;
  running: boolean;
  /** True after Stop (queue cleared; nothing scores until Run). */
  paused: boolean;
  stop: () => void;
  run: () => void;
}

/**
 * Scores jobs one at a time on-device (Gemini Nano allows one prompt at a time per session)
 * and caches results locally keyed by CV + preferences hash.
 */
export function useAnalyses(jobs: Job[]): AnalysesControls {
  const ctx = useSoarli();
  const { profile, profileReady, services, runner, cfg, online, device, user } = ctx;
  const uid = user?.uid ?? "";
  const hash = useMemo(() => cvHash(profile.cvText, profile.prefs), [profile.cvText, profile.prefs]);
  const [analyses, setAnalyses] = useState<Record<string, Analysis>>({});
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [kick, setKick] = useState(0);
  const queued = useRef(new Set<string>());
  const queue = useRef<Job[]>([]);
  const gen = useRef(0);
  const pausedRef = useRef(false);
  const busyRef = useRef(false);
  const hashRef = useRef(hash);
  hashRef.current = hash;
  const live = useRef({ profile, cfg, online, runner, local: services.local, uid });
  live.current = { profile, cfg, online, runner, local: services.local, uid };
  const analysesRef = useRef(analyses);
  analysesRef.current = analyses;

  const nanoReady = device === "available";

  const stop = useCallback(() => {
    pausedRef.current = true;
    setPaused(true);
    queue.current = [];
    gen.current++;
    busyRef.current = false;
    setRunning(false);
  }, []);

  const run = useCallback(() => {
    pausedRef.current = false;
    setPaused(false);
    // Allow unscored jobs to be considered again.
    for (const j of jobs) {
      if (!analysesRef.current[j.id]) queued.current.delete(j.id);
    }
    setKick((k) => k + 1);
  }, [jobs]);

  useEffect(() => {
    gen.current++;
    queued.current.clear();
    queue.current = [];
    setAnalyses({});
    pausedRef.current = false;
    setPaused(false);
    busyRef.current = false;
    setRunning(false);
  }, [hash, nanoReady, uid]);

  useEffect(() => {
    if (!profileReady || !uid || pausedRef.current) return;
    const myGen = gen.current;
    const todo = jobs.filter((j) => !queued.current.has(j.id) && !analysesRef.current[j.id]);
    todo.forEach((j) => queued.current.add(j.id));
    if (!todo.length && !busyRef.current) return;

    (async () => {
      const misses: Job[] = [];
      for (const j of todo) {
        const cached = await loadAnalysis(live.current.local, live.current.uid, j.id, hash);
        if (gen.current !== myGen || pausedRef.current) return;
        const stale = cached && nanoReady && cached.fitEngine === "rules" && live.current.profile.cvText.length > 50;
        if (cached && !stale) setAnalyses((a) => ({ ...a, [j.id]: cached }));
        else misses.push(j);
      }
      queue.current.push(...misses.sort((a, b) => (b.createdAt ?? b.postedAt) - (a.createdAt ?? a.postedAt)));
      if (busyRef.current || pausedRef.current || gen.current !== myGen) return;
      busyRef.current = true;
      setRunning(true);
      try {
        while (queue.current.length && gen.current === myGen && !pausedRef.current) {
          const job = queue.current.shift()!;
          if (analysesRef.current[job.id]) continue;
          const { profile: p, cfg: c, online: o, runner: r, local, uid: u } = live.current;
          const analysis = await analyzeJob(job, {
            cvText: p.cvText,
            prefs: p.prefs,
            runner: r,
            cfg: c,
            allowCloudParse: p.allowCloudParse,
            online: o,
            dismissReasons: p.dismissals.map((d) => d.reason).filter(Boolean),
            skipTriage: job.postedBy === "user" || job.postedBy === "employer",
          });
          if (gen.current !== myGen || pausedRef.current) break;
          if (analysis.cvHash !== hashRef.current) continue;
          await saveAnalysis(local, u, analysis);
          setAnalyses((a) => ({ ...a, [job.id]: analysis }));
        }
      } finally {
        if (gen.current === myGen) {
          busyRef.current = false;
          setRunning(false);
        }
      }
    })();
  }, [jobs, hash, nanoReady, profileReady, kick, uid]);

  const pending = jobs.filter((j) => !analyses[j.id]).length;
  return { analyses, pending, running, paused, stop, run };
}
