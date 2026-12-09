import { AGENT_COLLECTIONS, type AgentCollection, type AgentStore } from "@soarli/core";
import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, setDoc, type Firestore } from "firebase/firestore";

function clean<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** Agent outputs under users/{uid}/{collection}/{id}. Locally this is the Firestore emulator. */
export class FirestoreAgentStore implements AgentStore {
  constructor(
    private db: Firestore,
    private uid: string,
  ) {}

  private coll(name: AgentCollection) {
    if (!(Object.values(AGENT_COLLECTIONS) as string[]).includes(name)) throw new Error(`Unknown agent collection: ${name}`);
    return collection(this.db, "users", this.uid, name);
  }

  async put<T extends { id: string }>(name: AgentCollection, data: T): Promise<void> {
    const body = clean(data) as Record<string, unknown>;
    if ("cvText" in body || "prefs" in body) throw new Error("CV and preferences never go to Firestore.");
    await setDoc(doc(this.coll(name), data.id), body);
  }

  async get<T>(name: AgentCollection, id: string): Promise<T | null> {
    const snap = await getDoc(doc(this.coll(name), id));
    return snap.exists() ? ({ ...(snap.data() as T), id: snap.id } as T) : null;
  }

  async list<T>(name: AgentCollection, opts: { limit?: number } = {}): Promise<T[]> {
    const snap = await getDocs(query(this.coll(name), orderBy("createdAt", "desc"), limit(opts.limit ?? 200)));
    return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }) as T);
  }

  subscribe<T>(name: AgentCollection, cb: (rows: T[]) => void, max = 200): () => void {
    return onSnapshot(
      query(this.coll(name), orderBy("createdAt", "desc"), limit(max)),
      (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }) as T)),
      () => cb([]),
    );
  }
}
