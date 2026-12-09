/**
 * Firestore application write + optional Relate mirror (tracker ↔ graph lockstep).
 * Graph sync is best-effort: Firestore always wins if Relate is unavailable or fails.
 */
import { syncUserApplications, type Application, type GraphSession, type GraphSyncResult } from "@soarli/core";
import type { Firestore } from "firebase/firestore";
import { saveApplication } from "../data.ts";

export interface PersistApplicationOpts {
  graph?: GraphSession | null;
  /** Full application list after this write (including `app`). */
  applications: Application[];
  userName?: string;
}

export async function persistApplication(
  db: Firestore,
  uid: string,
  app: Application,
  opts: PersistApplicationOpts,
): Promise<{ mirrored: boolean; sync: GraphSyncResult | null; error?: string }> {
  await saveApplication(db, uid, app);
  return mirrorApplicationsList(uid, opts);
}

/** Mirror after a write that already hit Firestore (e.g. createApplicationDoc). */
export async function mirrorApplicationsList(
  uid: string,
  opts: PersistApplicationOpts,
): Promise<{ mirrored: boolean; sync: GraphSyncResult | null; error?: string }> {
  if (!opts.graph) return { mirrored: false, sync: null };
  try {
    const sync = await syncUserApplications(opts.graph, {
      userId: uid,
      userName: opts.userName,
      applications: opts.applications.filter((a) => !a.archived),
      recompute: true,
    });
    return { mirrored: true, sync };
  } catch (e) {
    return { mirrored: false, sync: null, error: e instanceof Error ? e.message : String(e) };
  }
}
