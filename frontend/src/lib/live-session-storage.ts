import type { SessionContext, SummaryStyle } from "@/types";
import type { LiveAttachedDocument, LiveNote } from "@/context/LiveRecordingContext";

export interface PersistedLiveSessionDraft {
  id: string;
  documents: LiveAttachedDocument[];
  notes: LiveNote[];
  customTitle: string;
  selectedStyle: SummaryStyle;
  languageOverride: string | null;
  audioPreprocessing: boolean;
  transcriptionDetails?: SessionContext;
  updatedAt: number;
}

const DB_NAME = "hianoter-live-session";
const STORE_NAME = "drafts";
const DRAFT_KEY = "active";

let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  const pending = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      resolve(db);
    };

    const timeout = window.setTimeout(() => finish(null), 3000);
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        window.clearTimeout(timeout);
        finish(request.result);
      };
      request.onerror = request.onblocked = () => {
        window.clearTimeout(timeout);
        finish(null);
      };
    } catch {
      window.clearTimeout(timeout);
      finish(null);
    }
  });

  dbPromise = pending.then((db) => {
    if (!db) dbPromise = null;
    if (db) {
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
    }
    return db;
  });
  return dbPromise;
}

function runTx<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<{ result: T } | null> {
  return openDatabase().then((db) => {
    if (!db) return null;
    return new Promise<{ result: T } | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, mode);
        const req = work(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => resolve({ result: req.result });
        tx.onerror = tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

function normalizeRestoredDoc(raw: unknown): LiveAttachedDocument | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<LiveAttachedDocument> & { blob?: Blob };
  const name = typeof item.name === "string" && item.name ? item.name : "anexo";
  const type = typeof item.type === "string" && item.type ? item.type : "DOC";
  const id = typeof item.id === "string" && item.id ? item.id : Math.random().toString(36).slice(2, 9);
  const source = item.file instanceof Blob ? item.file : item.blob instanceof Blob ? item.blob : null;
  if (!source) return null;
  const file = source instanceof File ? source : new File([source], name, { type: source.type || "application/octet-stream" });
  return { id, file, name, type };
}

export function loadLiveSessionDraft(): Promise<PersistedLiveSessionDraft | null> {
  return runTx<PersistedLiveSessionDraft | undefined>("readonly", (store) => store.get(DRAFT_KEY)).then((transaction) => {
    const record = transaction?.result;
    if (!record || typeof record !== "object") return null;
    const documents = Array.isArray(record.documents)
      ? record.documents.map(normalizeRestoredDoc).filter((d): d is LiveAttachedDocument => Boolean(d))
      : [];
    const notes = Array.isArray(record.notes)
      ? record.notes.filter(
          (n): n is LiveNote =>
            Boolean(n && typeof n.id === "string" && typeof n.text === "string" && typeof n.timestamp === "number"),
        )
      : [];
    return {
      id: DRAFT_KEY,
      documents,
      notes,
      customTitle: typeof record.customTitle === "string" ? record.customTitle : "",
      selectedStyle: record.selectedStyle || "ABSTRACT",
      languageOverride: typeof record.languageOverride === "string" ? record.languageOverride : null,
      audioPreprocessing: Boolean(record.audioPreprocessing),
      transcriptionDetails: record.transcriptionDetails,
      updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
    };
  });
}

export function saveLiveSessionDraft(
  draft: Omit<PersistedLiveSessionDraft, "id" | "updatedAt">,
): Promise<boolean> {
  const hasContent =
    draft.documents.length > 0 ||
    draft.notes.length > 0 ||
    Boolean(draft.customTitle.trim()) ||
    draft.selectedStyle !== "ABSTRACT" ||
    draft.languageOverride !== null ||
    draft.audioPreprocessing ||
    Object.values(draft.transcriptionDetails ?? {}).some(Boolean);

  const task = writeQueue.then(async () => {
    if (!hasContent) {
      return Boolean(await runTx("readwrite", (store) => store.delete(DRAFT_KEY)));
    }
    const payload: PersistedLiveSessionDraft = {
      ...draft,
      id: DRAFT_KEY,
      updatedAt: Date.now(),
    };
    return Boolean(await runTx("readwrite", (store) => store.put(payload)));
  });
  writeQueue = task.then(() => {}, () => {});
  return task.catch(() => false);
}

export function clearLiveSessionDraft(): Promise<void> {
  const task = writeQueue.then(async () => {
    await runTx("readwrite", (store) => store.delete(DRAFT_KEY));
  });
  writeQueue = task.catch(() => {});
  return writeQueue;
}
