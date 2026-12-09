import type { Application, Job } from "@soarli/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import seedJobs from "../../../../demo/jobs_seed.json";
import {
  freshenDemoJobDates,
  seedPublicJobs,
  subscribeApplications,
  subscribeFeeds,
  subscribePublicJobs,
  subscribeUserJobs,
  type DemoJobSeed,
  type FeedDoc,
} from "../services/data.ts";
import { useSoarli } from "./SoarliProvider.tsx";

const DEMO_SEEDS = seedJobs as DemoJobSeed[];
function demoFreshenKey(uid: string): string {
  return `soarli:demoJobs:freshenedDay:${uid}`;
}

function localDayKey(now = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

/** Live Firestore data for the signed-in user: public feed + private manual jobs + feeds + tracker. */
export function useSoarliData() {
  const { services, user, toast, updateProfile } = useSoarli();
  const [publicJobs, setPublicJobs] = useState<Job[]>([]);
  const [userJobs, setUserJobs] = useState<Job[]>([]);
  const [feeds, setFeeds] = useState<FeedDoc[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const uid = user?.uid;

  useEffect(() => {
    if (!uid) return;
    const unsubs = [
      subscribePublicJobs(
        services.db,
        setPublicJobs,
        (added) => {
          setNewIds((s) => new Set([...s, ...added.map((j) => j.id)]));
          toast(added.length === 1 ? `New position: ${added[0].title} at ${added[0].company}` : `${added.length} new positions`, "new");
        },
        (e) => toast(`Feed: ${e.message}`, "error"),
      ),
      subscribeUserJobs(services.db, uid, setUserJobs),
      subscribeFeeds(services.db, setFeeds),
      subscribeApplications(services.db, uid, setApplications),
    ];
    return () => unsubs.forEach((u) => u());
  }, [services.db, uid, toast]);

  const restoreDemoBoard = useCallback(async () => {
    const ids = DEMO_SEEDS.map((s) => s.id);
    const idSet = new Set(ids);
    await updateProfile((p) => ({
      ...p,
      // Bring demo ads back even after Applied / Not for me.
      dismissals: p.dismissals.filter((d) => !idSet.has(d.jobId)),
      boardJobIds: [...new Set([...(p.boardJobIds ?? []), ...ids])].slice(-500),
    }));
  }, [updateProfile]);

  // Once per local day: create/re-date demo jobs and put them back on the board.
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const day = localDayKey();
    try {
      if (localStorage.getItem(demoFreshenKey(uid)) === day) return;
    } catch {
      /* ignore */
    }
    void (async () => {
      try {
        await seedPublicJobs(services.db, uid, DEMO_SEEDS);
        if (cancelled) return;
        await restoreDemoBoard();
        try {
          localStorage.setItem(demoFreshenKey(uid), day);
        } catch {
          /* ignore */
        }
      } catch {
        /* offline / rules — still restore the local board so the UI has something to show */
        if (!cancelled) await restoreDemoBoard();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [services.db, uid, restoreDemoBoard]);

  const jobs = useMemo(() => {
    const subscribed = new Set(feeds.filter((f) => uid && f.subscribers?.includes(uid)).map((f) => f.id));
    const fromFeeds = (j: Job) => !j.feedId || subscribed.size === 0 || subscribed.has(j.feedId);
    const byId = new Map<string, Job>();
    [...userJobs, ...publicJobs.filter(fromFeeds)].forEach((j) => byId.has(j.id) || byId.set(j.id, j));
    // Always show demo ads as posted today (relative offsets from jobs_seed.json).
    return freshenDemoJobDates([...byId.values()], DEMO_SEEDS).sort((a, b) => b.postedAt - a.postedAt);
  }, [publicJobs, userJobs, feeds, uid]);

  const jobsById = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);

  const seed = useCallback(async () => {
    if (!uid) return;
    const { created, refreshed } = await seedPublicJobs(services.db, uid, DEMO_SEEDS);
    await restoreDemoBoard();
    try {
      localStorage.setItem(demoFreshenKey(uid), localDayKey());
    } catch {
      /* ignore */
    }
    if (created) toast(`Loaded ${created} demo jobs`, "success");
    else if (refreshed) toast(`Demo jobs refreshed for today (${refreshed})`, "success");
    else toast("Demo jobs are back on your board", "success");
  }, [services.db, uid, toast, restoreDemoBoard]);

  return { jobs, publicJobs, jobsById, feeds, applications, newIds, seed };
}
