import { clear, createStore, del, get, set } from "idb-keyval";

/**
 * Device-local storage for everything personal: CV, preferences, analyses, dismissals.
 * Web: IndexedDB. Extension: chrome.storage.local. Never synced to Firestore.
 */
export interface LocalStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  del(key: string): Promise<void>;
  clear(): Promise<void>;
}

export function indexedDbStore(name = "soarli-local"): LocalStore {
  const store = createStore(name, "kv");
  return {
    get: (key) => get(key, store),
    set: (key, value) => set(key, value, store),
    del: (key) => del(key, store),
    clear: () => clear(store),
  };
}

export function chromeStorageStore(): LocalStore {
  return {
    async get<T>(key: string) {
      const res = await chrome.storage.local.get(key);
      return res[key] as T | undefined;
    },
    async set<T>(key: string, value: T) {
      await chrome.storage.local.set({ [key]: value });
    },
    async del(key: string) {
      await chrome.storage.local.remove(key);
    },
    async clear() {
      await chrome.storage.local.clear();
    },
  };
}
