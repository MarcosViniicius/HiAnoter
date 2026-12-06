interface BackupMetadata {
  id: string;
  owner: string;
  mime: string;
  filename: string;
  updatedAt: number;
  durationSeconds: number;
  segments?: Array<{ index: number; mime: string; filename: string }>;
}

const requestResult = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const transactionDone = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  const timeout = window.setTimeout(() => { try { transaction.abort(); } catch {} reject(new Error("O armazenamento do navegador demorou para responder. Tente salvar novamente.")); }, 5000);
  transaction.oncomplete = () => { window.clearTimeout(timeout); resolve(); };
  transaction.onabort = transaction.onerror = () => { window.clearTimeout(timeout); reject(transaction.error || new Error("Falha na cópia local do áudio.")); };
});
const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export class RecordingBackup {
  private database: Promise<IDBDatabase> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private metadata: BackupMetadata | null = null;
  private nextChunk = 0;
  private releaseLock: (() => void) | null = null;
  private owner = "";
  private recoveryVersion = 0;
  private writtenIds = new Set<string>();

  constructor() {
    try {
      this.owner = sessionStorage.getItem("hianoter_recording_tab") || crypto.randomUUID();
      sessionStorage.setItem("hianoter_recording_tab", this.owner);
    } catch { this.owner = `tab-${Date.now()}-${Math.random()}`; }
  }

  private open(): Promise<IDBDatabase> {
    if (this.database) return this.database;
    this.database = new Promise((resolve, reject) => {
      let settled = false;
      const timeout = window.setTimeout(() => { settled = true; reject(new Error("O armazenamento local demorou para responder.")); }, 5000);
      let request: IDBOpenDBRequest;
      try { request = indexedDB.open("hianoter-recording-backup", 1); }
      catch (error) { window.clearTimeout(timeout); reject(error); return; }
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("sessions", { keyPath: "id" });
        db.createObjectStore("chunks", { keyPath: ["sessionId", "index"] });
      };
      request.onsuccess = () => { window.clearTimeout(timeout); if (settled) request.result.close(); else { settled = true; resolve(request.result); } };
      request.onerror = request.onblocked = () => { window.clearTimeout(timeout); settled = true; reject(request.error || new Error("Armazenamento local indisponível.")); };
    });
    return this.database;
  }

  private enqueue(operation: (db: IDBDatabase) => Promise<void>): Promise<void> {
    if (typeof indexedDB === "undefined") return Promise.resolve();
    const pending = this.queue.then(async () => operation(await this.open()));
    this.queue = pending.catch(() => {});
    return pending;
  }

  public begin(id: string, mime: string, filename: string): Promise<void> {
    const metadata = { id, owner: this.owner, mime, filename, updatedAt: Date.now(), durationSeconds: 0 };
    this.metadata = metadata; this.nextChunk = 0;
    const acquired = typeof navigator !== "undefined" && navigator.locks ? new Promise<void>(resolve => {
      void navigator.locks.request(`hianoter-recording:${id}`, async () => {
        resolve();
        if (this.metadata?.id !== id) return;
        await new Promise<void>(release => { this.releaseLock = release; });
      }).catch(() => resolve());
    }) : Promise.resolve();
    return this.enqueue(async db => {
      await acquired;
      const tx = db.transaction("sessions", "readwrite"); tx.objectStore("sessions").put(metadata); await transactionDone(tx); this.writtenIds.add(id);
    });
  }

  public beginContinuation(mime: string, filename: string): void {
    if (!this.metadata) return;
    const index = this.nextChunk;
    const { segments, ...current } = this.metadata;
    this.metadata = {
      ...current,
      segments: [
        ...(segments ?? [{ index: 0, mime: current.mime, filename: current.filename }]).filter(part => part.index < index),
        { index, mime, filename },
      ],
    };
  }

  public append(blob: Blob, durationSeconds: number): Promise<void> {
    if (!this.metadata) return Promise.resolve();
    const metadata = { ...this.metadata, updatedAt: Date.now(), durationSeconds }, index = this.nextChunk++;
    this.metadata = metadata;
    return this.enqueue(async db => {
      const tx = db.transaction(["sessions", "chunks"], "readwrite");
      tx.objectStore("chunks").put({ sessionId: metadata.id, index, blob });
      tx.objectStore("sessions").put(metadata); await transactionDone(tx);
    });
  }

  public finish(durationSeconds: number): Promise<void> {
    if (!this.metadata) return Promise.resolve();
    const metadata = { ...this.metadata, updatedAt: Date.now(), durationSeconds }; this.metadata = metadata;
    return this.enqueue(async db => {
      const tx = db.transaction("sessions", "readwrite"); tx.objectStore("sessions").put(metadata); await transactionDone(tx);
    });
  }

  public cancelRecovery() { this.recoveryVersion++; }

  public async clear(expectedId?: string): Promise<void> {
    if (expectedId && this.metadata?.id !== expectedId) return;
    const metadata = this.metadata, id = metadata?.id;
    this.metadata = null;
    const release = this.releaseLock; this.releaseLock = null;
    try {
      await this.queue;
      if (!id || !this.writtenIds.has(id)) return;
      if (id) await this.enqueue(async db => {
        const tx = db.transaction(["sessions", "chunks"], "readwrite");
        tx.objectStore("sessions").delete(id); tx.objectStore("chunks").delete(chunkRange(id)); await transactionDone(tx);
        this.writtenIds.delete(id);
      });
    } catch (error) {
      if (!this.metadata) this.metadata = metadata;
      throw error;
    } finally { release?.(); }
  }

  public async recover(): Promise<{ files: File[]; id: string; durationSeconds: number } | null> {
    if (typeof indexedDB === "undefined" || this.metadata) return null;
    const version = this.recoveryVersion;
    const db = await this.open();
    const sessions = await requestResult<BackupMetadata[]>(db.transaction("sessions").objectStore("sessions").getAll());
    const requested = new URLSearchParams(window.location.search).get("recoverRecording");
    for (const metadata of sessions.filter(session => requested ? session.id === requested : session.owner === this.owner).sort((a, b) => b.updatedAt - a.updatedAt)) {
      const read = async () => {
        const chunks = await requestResult<Array<{ index: number; blob: Blob }>>(db.transaction("chunks").objectStore("chunks").getAll(chunkRange(metadata.id)));
        if (!chunks.length) return null;
        const segments = metadata.segments ?? [{ index: 0, mime: metadata.mime, filename: metadata.filename }];
        const files: File[] = [];
        let cursor = 0;
        for (const [position, part] of segments.entries()) {
          const blobs: Blob[] = [];
          const end = segments[position + 1]?.index ?? Infinity;
          while (cursor < chunks.length && chunks[cursor].index < end) blobs.push(chunks[cursor++].blob);
          if (blobs.length) files.push(new File(blobs, part.filename, { type: part.mime }));
        }
        if (!files.length) return null;
        if (this.metadata || version !== this.recoveryVersion) return null;
        this.metadata = metadata;
        this.nextChunk = chunks[chunks.length - 1].index + 1;
        this.writtenIds.add(metadata.id);
        return { files, id: metadata.id, durationSeconds: metadata.durationSeconds };
      };
      const result = !navigator.locks ? await read() : await new Promise<Awaited<ReturnType<typeof read>>>((resolve, reject) => {
        void navigator.locks.request(`hianoter-recording:${metadata.id}`, { ifAvailable: true }, async (lock) => {
          const recovered = lock ? await read() : null;
          if (!recovered) { resolve(null); return; }
          await new Promise<void>(release => {
            this.releaseLock = release;
            resolve(recovered);
          });
        }).catch(reject);
      });
      if (result) return result;
    }
    return null;
  }
}
