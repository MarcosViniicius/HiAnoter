import { api, ApiError, getAuthToken } from "./api";
import { isEmbeddedServer, probeHianoterServer, resolveApiBase } from "./native";
import { tr } from "./ui-language";
import { getAdMobStatus } from "./admob";
import type { UploadNote } from "./upload-session";

type Capture = {
  audio: File;
  continuationFiles?: File[];
  title: string;
  files: File[];
  notes: UploadNote[];
  settings: Record<string, string | undefined>;
  process?: boolean;
};

type QueuedCapture = Capture & {
  id: string;
  server: string;
  createdAt: number;
  waitForNetwork: boolean;
  error?: string;
};

const listeners = new Set<() => void>();
let captures: QueuedCapture[] = [];
let sending: string | null = null;
let database: Promise<IDBDatabase> | undefined;

const notify = () => listeners.forEach((listener) => listener());

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("hianoter-offline-transcription", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("captures", { keyPath: "id" });
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Offline queue storage is blocked."));
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("captures", mode);
    const request = action(tx.objectStore("captures"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

async function refresh() {
  const base = resolveApiBase();
  const saved = await transaction<QueuedCapture[]>("readonly", (store) => store.getAll());
  if (base !== resolveApiBase()) return;
  captures = saved.filter((item) => item.server === base).sort((a, b) => a.createdAt - b.createdAt);
  notify();
}

function newCaptureId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export async function enqueueOfflineCapture(capture: Capture) {
  const item: QueuedCapture = {
    ...capture,
    id: newCaptureId(),
    server: resolveApiBase(),
    createdAt: Date.now(),
    waitForNetwork: !isEmbeddedServer() || capture.settings.transcription_provider !== "local" ||
      capture.settings.llm_provider !== "none" || capture.notes.some((note) => note.docType !== "text"),
  };
  try {
    await transaction("readwrite", (store) => store.add(item));
  } catch {
    throw new Error(tr("Não foi possível salvar na fila. Confira o espaço disponível e tente novamente."));
  }
  window.dispatchEvent(new Event("hianoter:offline-queue-changed"));
}

export function subscribeOfflineQueue(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getOfflineCaptures = () => captures;
export const getSendingCapture = () => sending;

export async function changeOfflineCapture(id: string, remove: boolean) {
  if (sending === id) return;
  const item = captures.find((capture) => capture.id === id && capture.server === resolveApiBase());
  if (!item) return;
  if (remove) await transaction("readwrite", (store) => store.delete(id));
  else await transaction("readwrite", (store) => store.put({ ...item, error: undefined }));
  window.dispatchEvent(new Event("hianoter:offline-queue-changed"));
}

export function watchOfflineQueue(onSent: (id: string) => void) {
  let running = false;
  let pending = false;
  let disposed = false;
  let rejectedAuth: { server: string; token: string } | undefined;

  const drain = async () => {
    if (disposed || running) return;
    running = true;
    try {
      await refresh();
      for (const item of captures) {
        if (disposed || item.server !== resolveApiBase()) break;
        if (item.error || (item.waitForNetwork && !navigator.onLine)) continue;
        let token = getAuthToken();
        if (rejectedAuth?.server === item.server && rejectedAuth.token === token) break;
        sending = item.id;
        notify();
        try {
          await probeHianoterServer(item.server, AbortSignal.timeout(4000));
        } catch {
          break;
        }
        if (item.server !== resolveApiBase() || disposed) break;
        const settings: Record<string, string> = {};
        for (const [key, value] of Object.entries(item.settings)) {
          if (value !== undefined) settings[key] = value;
        }
        const notes = item.notes.map((note) => ({
          filename: note.filename, doc_type: note.docType, content_text: note.contentText,
        }));
        try {
          token = getAuthToken();
          const uploaded = await api.uploadOfflineCapture(item.server, item.id, item.audio, item.files, notes, {
            ...settings, title: item.title,
          }, item.continuationFiles);
          if (item.server !== resolveApiBase() || disposed) break;
          if (uploaded.status === "DRAFT" && item.process !== false) {
            const ads = getAdMobStatus();
            const sponsored = settings.transcription_provider === "hianoter" || settings.llm_provider === "hianoter";
            if (!sponsored || !ads.supported || ads.working) {
              try {
                token = getAuthToken();
                await api.processOfflineCapture(item.server, item.id, settings);
              } catch (error) {
                if (!sponsored || !(error instanceof ApiError) || error.status !== 400 || !/anúncios/i.test(error.message)) throw error;
              }
            }
          }
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) {
            rejectedAuth = { server: item.server, token };
            break;
          }
          if (!(error instanceof ApiError) || error.status >= 500 || [408, 429].includes(error.status)) break;
          await transaction("readwrite", (store) => store.put({ ...item, error: error.message }));
          continue;
        }
        await transaction("readwrite", (store) => store.delete(item.id));
        if (!disposed && item.server === resolveApiBase()) onSent(item.id);
      }
    } finally {
      sending = null;
      try { if (!disposed) await refresh(); } finally { running = false; }
    }
  };

  const wake = () => {
    if (disposed) return;
    if (running) {
      pending = true;
      return;
    }
    const task = navigator.locks
      ? navigator.locks.request("hianoter-offline-queue", { ifAvailable: true }, (lock) => lock ? drain() : undefined)
      : drain();
    void task.catch(() => undefined).finally(() => {
      if (pending) {
        pending = false;
        wake();
      }
    });
  };
  const events = ["online", "focus", "hinoter:server-changed", "hinoter:auth-changed", "hianoter:offline-queue-changed"];
  events.forEach((event) => window.addEventListener(event, wake));
  const timer = window.setInterval(wake, 15000);
  wake();
  return () => {
    disposed = true;
    events.forEach((event) => window.removeEventListener(event, wake));
    window.clearInterval(timer);
  };
}
