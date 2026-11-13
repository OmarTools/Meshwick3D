import { sanitizeAssets, type PrefabAsset } from "./assets";

const DB_NAME = "meshwick-asset-library";
const DB_VERSION = 1;
const STORE = "library";
const KEY = "assets";
const FALLBACK_KEY = "meshwick.assets.v1";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open the asset library"));
  });
  return dbPromise;
}

function readIndexed(): Promise<string | null> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
        request.onsuccess = () => resolve(typeof request.result === "string" ? request.result : null);
        request.onerror = () => reject(request.error ?? new Error("Could not read the asset library"));
      }),
  );
}

function writeIndexed(payload: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, "readwrite");
        transaction.objectStore(STORE).put(payload, KEY);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("Could not write the asset library"));
        transaction.onabort = () => reject(transaction.error ?? new Error("Asset library write was aborted"));
      }),
  );
}

/** Load prefabs from IndexedDB, falling back to localStorage when needed. */
export async function readAssetLibrary(): Promise<PrefabAsset[]> {
  let raw: string | null = null;
  try {
    if (typeof indexedDB !== "undefined") raw = await readIndexed();
  } catch {
    raw = null;
  }
  if (raw === null) {
    try {
      raw = localStorage.getItem(FALLBACK_KEY);
    } catch {
      raw = null;
    }
  }
  if (!raw) return [];
  try {
    return sanitizeAssets(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Persist prefabs locally. IndexedDB is preferred so large image maps fit. */
export async function writeAssetLibrary(assets: readonly PrefabAsset[]): Promise<void> {
  const payload = JSON.stringify(assets);
  let wrote = false;
  try {
    if (typeof indexedDB !== "undefined") {
      await writeIndexed(payload);
      wrote = true;
    }
  } catch {
    wrote = false;
  }
  if (!wrote) {
    try {
      localStorage.setItem(FALLBACK_KEY, payload);
    } catch {
      throw new Error("The local asset library could not be saved (storage is full).");
    }
    return;
  }
  try {
    localStorage.removeItem(FALLBACK_KEY);
  } catch {
    // A stale fallback is harmless; IndexedDB remains authoritative.
  }
}
