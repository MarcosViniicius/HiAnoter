import type { AudioAiProvider, SummaryAiProvider } from "@/lib/engine-choices";
import type { TranscriptionProvider } from "@/lib/transcription";
import type {
  Health,
  ModelsResponse,
  Recording,
  RecordingDocument,
  SettingsResponse,
  SettingsUpdateResponse,
  SettingsTestResult,
  UploadResponse,
} from "@/types";
import { getServerUrlOverride, LOCAL_SERVER_URL, resolveApiBase, setServerUrlOverride } from "@/lib/native";
import type { ChartEntry, Flashcard, MindmapNode, Project, ProjectGroup, SessionContext } from "@/types";

const TOKEN_KEY = "hinoter_token";
const LOCK_ON_START_KEY = "hinoter_lock_on_start";

/** Sentinela aceita pelo backend para REMOVER um segredo salvo. */
export const CLEAR_SECRET = "__clear__";

export function getLockOnStart(): boolean {
  try {
    return localStorage.getItem(LOCK_ON_START_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setLockOnStart(enabled: boolean): void {
  const current = getAuthToken();
  try {
    localStorage.setItem(LOCK_ON_START_KEY, enabled ? "true" : "false");
  } catch {
    /* ignore */
  }
  if (current) {
    setAuthToken(current);
  }
}

export function getAuthToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setAuthToken(token: string, options?: { persist?: boolean }): void {
  const persist = options?.persist ?? !getLockOnStart();
  try {
    if (!token) {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } else if (persist) {
      localStorage.setItem(TOKEN_KEY, token);
      sessionStorage.removeItem(TOKEN_KEY);
    } else {
      sessionStorage.setItem(TOKEN_KEY, token);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent("hinoter:auth-changed"));
}

export function lockSession(): void {
  setAuthToken("");
  window.dispatchEvent(new CustomEvent("hinoter:unauthorized"));
}

export function switchApiServer(url: string): void {
  const previous = getServerUrlOverride() || LOCAL_SERVER_URL;
  setServerUrlOverride(url);
  const current = getServerUrlOverride() || LOCAL_SERVER_URL;
  if (current !== previous) setAuthToken("");
}

/** Acrescenta ?token= a URLs usadas por <audio>/<a>/EventSource (não aceitam header). */
export function withToken(url: string): string {
  const token = getAuthToken();
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

function mergeAuthHeaders(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers as HeadersInit | undefined);
  const token = getAuthToken();
  if (token) headers.set("X-Auth-Token", token);
  return { ...init, headers };
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function http<T>(url: string, init?: RequestInit, base = resolveApiBase()): Promise<T> {
  const resp = await fetch(`${base}${url}`, mergeAuthHeaders(init));
  if (resp.status === 401 && base === resolveApiBase()) {
    const interruptedUpload = init?.method === "POST" && init.body instanceof FormData && url.startsWith("/api/recordings/") &&
      !new URLSearchParams(url.split("?")[1]).has("offline_id");
    window.dispatchEvent(new CustomEvent("hinoter:unauthorized", { detail: { interruptedUpload } }));
  }
  if (resp.status === 204) return undefined as T;
  const contentType = resp.headers.get("content-type") ?? "";
  let body: unknown = null;
  if (contentType.includes("application/json")) {
    try {
      body = await resp.json();
    } catch {
      body = null;
    }
  }
  if (!resp.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : `Erro ${resp.status}`;
    throw new ApiError(resp.status, detail);
  }
  return body as T;
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export const api = {
  projects: () => http<Project[]>("/api/library/projects"),
  projectGroups: () => http<ProjectGroup[]>("/api/library/groups"),
  createProjectGroup: (name: string) => http<ProjectGroup>("/api/library/groups", jsonRequest("POST", { name })),
  saveProject: (id: string, project: Pick<Project, "name" | "group_id" | "glossary">) =>
    http<Project>(id ? `/api/library/projects/${id}` : "/api/library/projects", jsonRequest(id ? "PUT" : "POST", project)),
  updateSession: (id: string, values: SessionContext & { mindmap?: MindmapNode | null; chart?: ChartEntry[] | null }) =>
    http<Recording>(`/api/library/sessions/${id}`, jsonRequest("PATCH", values)),
  flashcards: (id: string) => http<Flashcard[]>(`/api/library/sessions/${id}/cards`),
  generateFlashcards: (id: string, llmProvider?: string) => http<Flashcard[]>(`/api/library/sessions/${id}/cards/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ llm_provider: llmProvider }),
  }),
  saveFlashcard: (recordingId: string, cardId: string, values: Pick<Flashcard, "front" | "back">) =>
    http<Flashcard>(cardId ? `/api/library/cards/${cardId}` : `/api/library/sessions/${recordingId}/cards`, jsonRequest(cardId ? "PUT" : "POST", values)),
  reviewFlashcard: (cardId: string, rating: "again" | "good" | "easy") =>
    http<Flashcard>(`/api/library/cards/${cardId}/review?rating=${rating}`, { method: "POST" }),
  deleteFlashcard: (cardId: string) => http<void>(`/api/library/cards/${cardId}`, { method: "DELETE" }),
  health: () => http<Health>("/api/health"),

  // ---------------------------------------------------------------- autenticação
  authStatus: () => http<import("@/types").AuthStatus>("/api/auth/status"),
  login: (password: string) =>
    http<{ token: string }>("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }),
  setPassword: (password: string) =>
    http<import("@/types").AuthStatus>("/api/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }),
  clearPassword: () =>
    http<import("@/types").AuthStatus>("/api/auth/password", { method: "DELETE" }),

  // ---------------------------------------------------------------- armazenamento
  storageUsage: () => http<import("@/types").StorageUsage>("/api/storage/usage"),
  audioFormats: () => http<import("@/types").AudioFormats>("/api/storage/audio-formats"),
  storageModels: () => http<{ models: import("@/types").StoredModel[] }>("/api/storage/models"),
  removeStoredModel: (key: string) =>
    http<{ key: string; freed_bytes: number }>(`/api/storage/models/${encodeURIComponent(key)}`, { method: "DELETE" }),
  storageCompact: (targetFormat?: string) =>
    http<import("@/types").StorageCompactResult>("/api/storage/compact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_format: targetFormat ?? null,
        remove_orphan_docs: true,
        clean_temp: true,
      }),
    }),

  recordings: (params?: { q?: string; limit?: number; offset?: number; project_id?: string; group_id?: string;
    start_date?: string; end_date?: string; status_filter?: string; active_only?: boolean; materials_only?: boolean }, signal?: AbortSignal) => {
    const query = new URLSearchParams();
    if (params?.q) query.set("q", params.q);
    if (params?.limit != null) query.set("limit", String(params.limit));
    if (params?.offset != null) query.set("offset", String(params.offset));
    for (const key of ["project_id", "group_id", "start_date", "end_date", "status_filter", "active_only", "materials_only"] as const) {
      if (params?.[key]) query.set(key, String(params[key]));
    }
    const qs = query.toString() ? `?${query.toString()}` : "";
    return http<Recording[]>(`/api/recordings${qs}`, { signal });
  },
  recording: (id: string, signal?: AbortSignal) => http<Recording>(`/api/recordings/${id}`, { signal }),
  audioUrl: (id: string) => withToken(`${resolveApiBase()}/api/recordings/${id}/audio`),
  audioDownloadUrl: (id: string, format: import("@/types").AudioDownloadFormat = "original") =>
    withToken(`${resolveApiBase()}/api/recordings/${id}/audio/download${format === "original" ? "" : `?format=${encodeURIComponent(format)}`}`),
  cancelTranscription: (id: string) => http<Recording>(`/api/recordings/${id}/transcription/cancel`, { method: "POST" }),
  streamUrl: (id: string) => withToken(`${resolveApiBase()}/api/recordings/${id}/stream`),
  eventsStreamUrl: () => withToken(`${resolveApiBase()}/api/recordings/events/stream`),
  search: (id: string, q: string) =>
    http<{ query: string; count: number; results: Array<{ source: string; label: string; text: string }> }>(
      `/api/recordings/${id}/search?q=${encodeURIComponent(q)}`,
    ),

  async upload(
    file: File,
    options?: {
      title?: string;
      deferred?: boolean;
      summaryStyle?: string;
      transcriptionProvider?: TranscriptionProvider;
      llmProvider?: AudioAiProvider;
      whisperModel?: string;
      language?: string;
      audioPreprocessing?: boolean;
      onProgress?: (pct: number, loaded: number, total: number) => void;
      sessionContext?: SessionContext;
      continuationFiles?: File[];
    },
  ): Promise<UploadResponse> {
    const form = new FormData();
    form.append("file", file);
    for (const part of options?.continuationFiles ?? []) form.append("audio_parts", part);

    const query = new URLSearchParams();
    if (options?.title) query.set("title", options.title);
    if (options?.deferred) query.set("deferred", "true");
    if (options?.summaryStyle) query.set("summary_style", options.summaryStyle);
    if (options?.transcriptionProvider) query.set("transcription_provider", options.transcriptionProvider);
    if (options?.llmProvider) query.set("llm_provider", options.llmProvider);
    if (options?.whisperModel) query.set("whisper_model", options.whisperModel);
    if (options?.language !== undefined) query.set("language", options.language);
    if (options?.audioPreprocessing) query.set("audio_preprocessing", "true");
    const context = options?.sessionContext;
    if (context?.project_id) query.set("project_id", context.project_id);
    if (context?.transcription_context) form.append("transcription_context", context.transcription_context);
    if (context?.transcription_terms) form.append("transcription_terms", context.transcription_terms);
    const queryString = query.toString() ? `?${query.toString()}` : "";
    const endpoint = `/api/recordings/upload${queryString}`;

    const onProgress = options?.onProgress;
    if (!onProgress) {
      return http<UploadResponse>(endpoint, { method: "POST", body: form });
    }
    return new Promise<UploadResponse>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const base = resolveApiBase();
      xhr.open("POST", `${base}${endpoint}`);
      const token = getAuthToken();
      if (token) xhr.setRequestHeader("X-Auth-Token", token);
      xhr.responseType = "json";
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          const pct = Math.round((e.loaded / e.total) * 100);
          onProgress(pct, e.loaded, e.total);
        }
      };
      xhr.onload = () => {
        if (xhr.status === 401 && base === resolveApiBase()) {
          window.dispatchEvent(new CustomEvent("hinoter:unauthorized", { detail: { interruptedUpload: true } }));
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100, file.size, file.size);
          resolve(xhr.response as UploadResponse);
        } else {
          const detail =
            xhr.response &&
            typeof xhr.response === "object" &&
            "detail" in xhr.response
              ? String(xhr.response.detail)
              : `Erro ${xhr.status}`;
          reject(new ApiError(xhr.status, detail));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, "Falha de rede no envio."));
      xhr.send(form);
    });
  },

  createMaterialsSession: (payload: import("@/types").CreateMaterialsSessionRequest) =>
    http<Recording>("/api/recordings/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  uploadOfflineCapture: (base: string, id: string, audio: File, attachments: File[],
    notes: Array<{ filename: string; doc_type: string; content_text: string }>, settings: Record<string, string>,
    continuationFiles: File[] = []) => {
    const { transcription_context, transcription_terms, ...parameters } = settings;
    const query = new URLSearchParams({ ...parameters, deferred: "true", offline_id: id });
    const body = new FormData();
    body.append("file", audio);
    for (const part of continuationFiles) body.append("audio_parts", part);
    for (const file of attachments) body.append("attachments", file);
    if (transcription_context) body.append("transcription_context", transcription_context);
    if (transcription_terms) body.append("transcription_terms", transcription_terms);
    body.append("notes_json", JSON.stringify(notes));
    return http<UploadResponse>(`/api/recordings/upload?${query}`, { method: "POST", body }, base);
  },

  processOfflineCapture: (base: string, id: string, {
    summary_style, transcription_provider, whisper_model, llm_provider, language, audio_preprocessing,
  }: Record<string, string>) =>
    http<Recording>(`/api/recordings/${id}/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        summary_style, transcription_provider, whisper_model, llm_provider, language, audio_preprocessing, only_draft: true,
      }),
    }, base),

  process: (id: string, payload?: { summary_style?: string; transcription_provider?: string; whisper_model?: string; llm_provider?: string; language?: string; audio_preprocessing?: boolean }) =>
    http<Recording>(`/api/recordings/${id}/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
    }),

  uploadDocument: async (recordingId: string, file: File): Promise<RecordingDocument> => {
    const form = new FormData();
    form.append("file", file);
    return http<RecordingDocument>(`/api/recordings/${recordingId}/documents/upload`, {
      method: "POST",
      body: form,
    });
  },

  uploadDocumentsBatch: async (recordingId: string, files: File[]): Promise<RecordingDocument[]> => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f);
    }
    return http<RecordingDocument[]>(`/api/recordings/${recordingId}/documents/batch`, {
      method: "POST",
      body: form,
    });
  },

  createDocumentNote: (
    recordingId: string,
    payload: { doc_type: string; filename: string; content_text: string },
  ) =>
    http<RecordingDocument>(`/api/recordings/${recordingId}/documents/note`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  documents: (recordingId: string) =>
    http<RecordingDocument[]>(`/api/recordings/${recordingId}/documents`),

  originalDocument: async (recordingId: string, docId: string) => {
    const url = `${resolveApiBase()}/api/recordings/${encodeURIComponent(recordingId)}/documents/${encodeURIComponent(docId)}/original`;
    const response = await fetch(url, mergeAuthHeaders());
    if (!response.ok) throw new ApiError(response.status, `HTTP ${response.status}`);
    return response.blob();
  },

  documentManifest: (recordingId: string, docId: string) =>
    http<import("@/types").DocumentManifest>(`/api/recordings/${recordingId}/documents/${docId}/manifest`),

  documentAssetUrl: (recordingId: string, docId: string, assetType: string, filename: string) =>
    withToken(`${resolveApiBase()}/api/recordings/${recordingId}/documents/${docId}/assets/${assetType}/${filename}`),

  deleteDocument: (recordingId: string, docId: string) =>
    http<{ ok: boolean; deleted: string }>(
      `/api/recordings/${recordingId}/documents/${docId}`,
      { method: "DELETE" },
    ),

  summarize: (id: string, payload: import("@/types").SummarizePayload | string) => {
    const body = typeof payload === "string" ? { style: payload } : payload;
    return http<Recording>(`/api/recordings/${id}/summarize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  },

  generateMindmap: (id: string, provider?: SummaryAiProvider) =>
    http<Recording>(`/api/recordings/${id}/mindmap`, {
      method: "POST",
      headers: provider ? { "Content-Type": "application/json" } : undefined,
      body: provider ? JSON.stringify({ llm_provider: provider }) : undefined,
    }),

  cancelSummary: (id: string) =>
    http<{ ok: boolean }>(`/api/recordings/${id}/summary/cancel`, { method: "POST" }),

  chat: (id: string, messages: import("@/types").ChatMessage[], signal?: AbortSignal, provider?: SummaryAiProvider) =>
    http<import("@/types").ChatResponse>(`/api/recordings/${id}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, llm_provider: provider }),
      signal,
    }),

  chatHistory: (id: string) =>
    http<import("@/types").ChatMessageRecord[]>(`/api/recordings/${id}/chat`),

  clearChat: (id: string) =>
    http<{ ok: boolean; deleted: number }>(`/api/recordings/${id}/chat`, { method: "DELETE" }),

  exportMarkdownUrl: (id: string, obsidian = false) =>
    withToken(`${resolveApiBase()}/api/recordings/${id}/export/markdown${obsidian ? "?obsidian=true" : ""}`),

  exportAnkiUrl: (id: string) => withToken(`${resolveApiBase()}/api/recordings/${id}/export/anki`),

  exportChatUrl: (id: string) => withToken(`${resolveApiBase()}/api/recordings/${id}/export/chat`),

  exportSrtUrl: (id: string) => withToken(`${resolveApiBase()}/api/recordings/${id}/export/srt`),

  exportVttUrl: (id: string) => withToken(`${resolveApiBase()}/api/recordings/${id}/export/vtt`),

  transcribe: (id: string, payload?: import("@/types").TranscribeRequest) =>
    http<Recording>(`/api/recordings/${id}/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
    }),

  history: (id: string) =>
    http<{
      transcriptions: import("@/types").TranscriptionVersion[];
      summaries: import("@/types").SummaryVersion[];
      active_transcription_id?: string | null;
      active_summary_id?: string | null;
    }>(`/api/recordings/${id}/history`),

  selectVersion: (
    id: string,
    payload: { transcription_id?: string; summary_id?: string },
  ) =>
    http<Recording>(`/api/recordings/${id}/select-version`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  retry: (id: string) =>
    http<Recording>(`/api/recordings/${id}/retry`, { method: "POST" }),

  deleteRecording: (id: string) =>
    http<{ ok: boolean; deleted: string[] }>(`/api/recordings/${id}`, { method: "DELETE" }),

  deleteRecordings: (ids: string[]) =>
    http<{ ok: boolean; removed: number }>("/api/recordings", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    }),

  deleteAllRecordings: () =>
    http<{ ok: boolean; removed: number }>("/api/recordings", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    }),

  exportNotion: (id: string) =>
    http<Recording>(`/api/recordings/${id}/export-notion`, { method: "POST" }),

  settings: () => http<SettingsResponse>("/api/settings"),

  updateSettings: (values: Record<string, unknown>) =>
    http<SettingsUpdateResponse>("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values }),
    }),

  resetSettings: () =>
    http<SettingsUpdateResponse>("/api/settings/reset", { method: "POST" }),

  testSettings: async (values: Record<string, unknown> = {}, signal?: AbortSignal): Promise<SettingsTestResult> => {
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    if (signal?.aborted) cancel();
    else signal?.addEventListener("abort", cancel, { once: true });
    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 25_000);
    try {
      const result = await http<SettingsTestResult | null>("/api/settings/test", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values }), signal: controller.signal,
      });
      if (!result || typeof result.ok !== "boolean" || !Array.isArray(result.checks) || !result.checks.length || result.checks.some(check =>
        !check || typeof check.id !== "string" || typeof check.label !== "string" || typeof check.ok !== "boolean" || typeof check.detail !== "string",
      )) throw new Error("O servidor retornou um resultado de teste inválido. Tente novamente.");
      return result;
    } catch (error) {
      if (timedOut) throw new Error("O teste demorou demais para responder. Confira a conexão e tente novamente.");
      throw error;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  },

  models: (options?: boolean | { provider?: string; purpose?: "text" | "transcription"; apiKey?: string; baseUrl?: string; force?: boolean; signal?: AbortSignal }) => {
    if (typeof options === "boolean") {
      return http<ModelsResponse>(`/api/settings/models${options ? "?force=1" : ""}`);
    }
    const query = new URLSearchParams();
    if (options?.provider) query.set("provider", options.provider);
    if (options?.purpose) query.set("purpose", options.purpose);
    if (options?.force) query.set("force", "1");
    const qs = query.toString() ? `?${query.toString()}` : "";
    const headers: Record<string, string> = {};
    if (options?.apiKey) headers["X-LLM-Api-Key"] = options.apiKey;
    if (options?.baseUrl) headers["X-LLM-Base-Url"] = options.baseUrl;
    return http<ModelsResponse>(`/api/settings/models${qs}`, { headers, signal: options?.signal });
  },

  freellmapiStatus: (signal?: AbortSignal) =>
    http<{
      active: boolean;
      mode: string;
      local_endpoint: string;
      healthy_routes: number;
      total_routes: number;
      providers: string[];
      routes: Array<{
        id: string;
        provider: string;
        provider_label: string;
        display_name: string;
        healthy: boolean;
        cooldown_seconds: number;
        successes: number;
        failures: number;
        avg_latency_ms: number | null;
        last_error: string | null;
        keyless: boolean;
      }>;
    }>("/api/freellmapi/status", { signal }),

  // ---------------------------------------------------------------- backup & restore
  exportSettingsUrl: (includeSecrets: boolean = false) =>
    withToken(`${resolveApiBase()}/api/backup/settings/export?include_secrets=${includeSecrets ? "true" : "false"}`),

  exportFullBackupUrl: () => withToken(`${resolveApiBase()}/api/backup/full/export`),

  validateSettingsBackup: (data: unknown) =>
    http<{
      valid: boolean;
      format: string;
      version: number;
      exportedAt?: string;
      totalSettings: number;
      settingsSummary: Array<{ category: string; key: string; value: unknown }>;
    }>("/api/backup/settings/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    }),

  importSettingsBackup: (data: unknown) =>
    http<{
      ok: boolean;
      updatedCount: number;
      updated: string[];
      requiresRestart: string[];
      notice: string;
    }>("/api/backup/settings/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    }),

  validateFullBackup: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`${resolveApiBase()}/api/backup/full/validate`, mergeAuthHeaders({
      method: "POST",
      body: formData,
    }));
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Falha na validação do backup" }));
      throw new Error(err.detail || "Falha na validação do backup");
    }
    return res.json() as Promise<{
      valid: boolean;
      format: string;
      version: number;
      exportedAt: string;
      stats: {
        recordingsCount: number;
        transcriptionsCount: number;
        summariesCount: number;
        documentsCount: number;
        audioFilesCount: number;
        docFilesCount: number;
        totalBinaryBytes: number;
      };
      recordingsPreview: Array<{ id: string; title: string; created_at: string }>;
      totalRecordings: number;
      hasSettings: boolean;
      existingConflictsCount: number;
      conflicts: Array<{ id: string; title: string }>;
      missingFilesCount: number;
    }>;
  },

  importFullBackup: async (
    file: File,
    conflictStrategy: "merge" | "clean" = "merge",
    restoreSettings: boolean = true,
  ) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("conflict_strategy", conflictStrategy);
    formData.append("restore_settings", String(restoreSettings));
    const res = await fetch(`${resolveApiBase()}/api/backup/full/import`, mergeAuthHeaders({
      method: "POST",
      body: formData,
    }));
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Falha na restauração do backup" }));
      throw new Error(err.detail || "Falha na restauração do backup");
    }
    return res.json() as Promise<{
      ok: boolean;
      recordingsRestored: number;
      transcriptionsRestored: number;
      summariesRestored: number;
      documentsRestored: number;
      filesExtracted: number;
      message: string;
    }>;
  },
};
