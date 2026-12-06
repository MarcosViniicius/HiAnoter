import type { AudioAiProvider, SummaryAiProvider } from "@/lib/engine-choices";
import type { TranscriptionProvider } from "@/lib/transcription";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { DOCUMENT_WRITE_KEY, beginDocumentWrite, finishDocumentWrite, hasPendingDocumentWrites, mergePendingDocuments, mergePendingRecording, type DocumentWriteContext } from "@/lib/document-cache";
import type {
  CreateMaterialsSessionRequest,
  HistoryResponse,
  Recording,
  RecordingDocument,
  SessionContext,
  SummarizePayload,
} from "@/types";

/** Atualiza o item na lista de gravações no cache, se existir */
function updateListCache(queryClient: ReturnType<typeof useQueryClient>, data: Recording) {
  queryClient.setQueryData<Recording[]>(["recordings"], (list) => {
    if (!list) return list;
    return list.map((r) => (r.id === data.id ? { ...r, ...data } : r));
  });
}

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    staleTime: 60_000,
  });
}

/** Tamanho de página usado na lista (backend limita a 200). */
export const RECORDINGS_PAGE_SIZE = 200;

export function useRecordings() {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["recordings"],
    queryFn: async () => {
      const loaded = client.getQueryData<Recording[]>(["recordings"])?.length ?? 0;
      const pages = Math.max(1, Math.ceil(loaded / RECORDINGS_PAGE_SIZE));
      const results = await Promise.all(Array.from({ length: pages }, (_, page) =>
        api.recordings({ limit: RECORDINGS_PAGE_SIZE, offset: page * RECORDINGS_PAGE_SIZE }),
      ));
      return results.flat();
    },
    staleTime: 10_000,
    // SSE atualiza imediatamente; a consulta periódica recupera eventos perdidos.
    refetchInterval: (query) =>
      query.state.data?.some((r) =>
        ["QUEUED", "TRANSCRIBING", "SUMMARIZING"].includes(r.status),
      )
        ? 10_000
        : 30_000,
  });
}

/** Busca server-side (título, transcrição e resumo) com debounce no chamador. */
export function useRecordingSearch(rawQuery: string, enabled = true) {
  const q = rawQuery.trim();
  return useQuery({
    queryKey: ["recordings_search", q],
    queryFn: () => api.recordings({ q, limit: 80 }),
    enabled: enabled && q.length >= 2,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
}

/** Carrega a próxima página e concatena no cache de ["recordings"]. */
export function useLoadMoreRecordings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offset: number) => api.recordings({ limit: RECORDINGS_PAGE_SIZE, offset }),
    onSuccess: (data) => {
      queryClient.setQueryData<Recording[]>(["recordings"], (old) => {
        const base = old ?? [];
        const seen = new Set(base.map((r) => r.id));
        return [...base, ...data.filter((r) => !seen.has(r.id))];
      });
    },
  });
}

export function useRecording(id: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["recording", id],
    queryFn: async ({ signal }) => mergePendingRecording(queryClient, await api.recording(id!, signal)),
    enabled: Boolean(id),
    staleTime: 5_000,
    refetchInterval: (query) => {
      const rec = query?.state?.data;
      return rec && (rec.mindmap_generating || ["QUEUED", "TRANSCRIBING", "SUMMARIZING"].includes(rec.status))
        ? 10_000
        : false;
    },
  });
}

export function useUploadRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      file,
      title,
      deferred,
      summaryStyle,
      transcriptionProvider,
      llmProvider,
      whisperModel,
      language,
      audioPreprocessing,
      onProgress,
      sessionContext,
      continuationFiles,
    }: {
      file: File;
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
    }) =>
      api.upload(file, {
        title,
        deferred,
        summaryStyle,
        transcriptionProvider,
      llmProvider,
        whisperModel,
        language,
        audioPreprocessing,
        onProgress,
        sessionContext,
        continuationFiles,
      }),
    onSuccess: (data) => {
      // Insere a nova gravação no cache imediatamente, sem esperar SSE
      const partial: Recording = {
        id: data.id,
        project_id: data.project_id,
        title: data.title,
        original_filename: "",
        duration_seconds: 0,
        status: data.status,
        audio_preprocessing: data.audio_preprocessing,
        progress_pct: 0,
        retry_count: 0,
        created_at: new Date().toISOString(),
        summary_style: data.summary_style || "ABSTRACT",
        execution_mode: data.execution_mode || "IMMEDIATE",
        summary_preview: null,
        documents_count: 0,
        documents: [],
        error_message: null,
        raw_transcript: null,
        transcript_segments: null,
        summary_markdown: null,
        mindmap_json: null,
        icon: null,
        action_items: null,
        llm_cost_usd: null,
        summary_error_message: null,
        notion_page_id: null,
        notion_page_url: null,
        notion_export_status: null,
        notion_error_message: null,
        active_transcription_id: null,
        active_summary_id: null,
        transcription_versions: [],
        summary_versions: [],
        transcription_provider: data.transcription_provider ?? null,
        llm_provider: data.llm_provider,
        whisper_model: null,
        language: null,
      };
      queryClient.setQueryData(["recording", data.id], partial);
      queryClient.setQueryData<Recording[]>(["recordings"], (old) =>
        old ? [partial, ...old] : [partial],
      );
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useCreateMaterialsSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateMaterialsSessionRequest) =>
      api.createMaterialsSession(payload),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      // Insere na lista do cache também
      queryClient.setQueryData<Recording[]>(["recordings"], (old) => {
        if (!old) return [data];
        const exists = old.some((r) => r.id === data.id);
        if (exists) return old.map((r) => (r.id === data.id ? { ...r, ...data } : r));
        return [data, ...old];
      });
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recording_documents", data.id] });
    },
  });
}

export function useProcessRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      summaryStyle,
      transcriptionProvider,
      whisperModel,
      llmProvider,
      language,
      audioPreprocessing,
    }: {
      id: string;
      summaryStyle?: string;
      transcriptionProvider?: TranscriptionProvider;
      whisperModel?: string;
      llmProvider?: string;
      language?: string;
      audioPreprocessing?: boolean;
    }) =>
      api.process(id, {
        summary_style: summaryStyle,
        transcription_provider: transcriptionProvider,
        whisper_model: whisperModel,
        llm_provider: llmProvider,
        language,
        audio_preprocessing: audioPreprocessing,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recording_documents", data.id] });
    },
  });
}

export function useCancelTranscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.cancelTranscription,
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      void queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
    onError: (_error, id) => {
      void queryClient.invalidateQueries({ queryKey: ["recording", id] });
    },
  });
}

export function useRecordingHistory(id: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["recording_history", id],
    queryFn: () => api.history(id!),
    enabled: Boolean(id),
    staleTime: 10_000,
    refetchInterval: false,
    placeholderData: () => {
      if (!id) return undefined;
      const rec = queryClient.getQueryData<Recording>(["recording", id]);
      if (!rec || rec.id !== id) return undefined;
      return {
        transcriptions: rec.transcription_versions || [],
        summaries: rec.summary_versions || [],
        active_transcription_id: rec.active_transcription_id,
        active_summary_id: rec.active_summary_id,
      } as HistoryResponse;
    },
  });
}

export function useSummarizeRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...payload
    }: { id: string } & SummarizePayload) =>
      api.summarize(id, payload),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recording_documents", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useGenerateMindmap() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, provider }: { id: string; provider: SummaryAiProvider }) => api.generateMindmap(id, provider),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recording_documents", data.id] });
    },
  });
}

export function useRecordingChat() {
  return useMutation({
    mutationFn: ({
      id,
      messages,
    }: {
      id: string;
      messages: import("@/types").ChatMessage[];
    }) => api.chat(id, messages),
  });
}

export function useTranscribeRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      provider,
      llmProvider,
      whisperModel,
      language,
      audioPreprocessing,
    }: {
      id: string;
      provider?: TranscriptionProvider;
      llmProvider?: AudioAiProvider;
      whisperModel?: string;
      language?: string;
      audioPreprocessing?: boolean;
    }) => api.transcribe(id, { provider, llm_provider: llmProvider, whisper_model: whisperModel, language, audio_preprocessing: audioPreprocessing }),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useSelectVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      transcriptionId,
      summaryId,
    }: {
      id: string;
      transcriptionId?: string;
      summaryId?: string;
    }) => api.selectVersion(id, { transcription_id: transcriptionId, summary_id: summaryId }),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useRecordingDocuments(recordingId: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["recording_documents", recordingId],
    queryFn: async () => mergePendingDocuments(queryClient, recordingId!, await api.documents(recordingId!)),
    enabled: Boolean(recordingId),
    staleTime: 10_000,
    refetchInterval: false,
    placeholderData: () => {
      if (!recordingId) return undefined;
      const rec = queryClient.getQueryData<Recording>(["recording", recordingId]);
      if (!rec || rec.id !== recordingId) return undefined;
      return rec.documents;
    },
  });
}

// ---------------------------------------------------------------- document cache helpers

/** Documento otimista genérico enquanto o servidor processa o anexo. */
function makeOptimisticDoc(
  recordingId: string,
  filename: string,
  overrides: Partial<RecordingDocument> = {},
): RecordingDocument {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  const docType =
    ext === "pdf" ? "pdf" : ["png", "jpg", "jpeg", "webp", "gif"].includes(ext) ? "image" : "text";
  return {
    id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    recording_id: recordingId,
    doc_type: docType,
    filename,
    content_text: "Processando e indexando documento...",
    token_count: 0,
    pages_count: 1,
    created_at: new Date().toISOString(),
    is_optimistic: true,
    ...overrides,
  };
}

/**
 * Fábrica das mutações otimistas de documentos (upload único, lote e nota).
 * Centraliza o ciclo onMutate/onSuccess/onError/onSettled antes duplicado 3×.
 */
function useOptimisticDocumentMutation<
  TVars,
  TData extends RecordingDocument | RecordingDocument[],
>(config: {
  getRecordingId: (vars: TVars) => string;
  mutationFn: (vars: TVars) => Promise<TData>;
  buildOptimistic: (vars: TVars) => RecordingDocument[];
}) {
  const queryClient = useQueryClient();
  return useMutation<TData, Error, TVars, DocumentWriteContext>({
    mutationKey: DOCUMENT_WRITE_KEY,
    mutationFn: config.mutationFn,
    onMutate: async (vars) => {
      const recordingId = config.getRecordingId(vars);
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["recording_documents", recordingId] }),
        queryClient.cancelQueries({ queryKey: ["recording", recordingId] }),
      ]);
      const context: DocumentWriteContext = { recordingId, added: config.buildOptimistic(vars), deleted: [] };
      beginDocumentWrite(queryClient, context);
      return context;
    },
    onSuccess: async (data, _vars, context) => {
      if (!context) return;
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["recording_documents", context.recordingId] }),
        queryClient.cancelQueries({ queryKey: ["recording", context.recordingId] }),
      ]);
      finishDocumentWrite(queryClient, context, Array.isArray(data) ? data : data ? [data] : []);
    },
    onError: (_err, _vars, context) => {
      if (context) finishDocumentWrite(queryClient, context, [], true);
    },
    onSettled: (_data, _err, vars) => {
      const recordingId = config.getRecordingId(vars);
      if (hasPendingDocumentWrites(queryClient, recordingId)) return;
      void queryClient.invalidateQueries({ queryKey: ["recording_documents", recordingId] });
      void queryClient.invalidateQueries({ queryKey: ["recording", recordingId] });
      void queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useUploadDocument() {
  return useOptimisticDocumentMutation<{ recordingId: string; file: File }, RecordingDocument>({
    getRecordingId: (vars) => vars.recordingId,
    mutationFn: (vars) => api.uploadDocument(vars.recordingId, vars.file),
    buildOptimistic: (vars) => [makeOptimisticDoc(vars.recordingId, vars.file.name)],
  });
}

export function useUploadDocumentsBatch() {
  return useOptimisticDocumentMutation<{ recordingId: string; files: File[] }, RecordingDocument[]>({
    getRecordingId: (vars) => vars.recordingId,
    mutationFn: (vars) => api.uploadDocumentsBatch(vars.recordingId, vars.files),
    buildOptimistic: (vars) => vars.files.map((file) => makeOptimisticDoc(vars.recordingId, file.name)),
  });
}

export function useCreateDocumentNote() {
  return useOptimisticDocumentMutation<
    { recordingId: string; docType: string; filename: string; contentText: string },
    RecordingDocument
  >({
    getRecordingId: (vars) => vars.recordingId,
    mutationFn: (vars) =>
      api.createDocumentNote(vars.recordingId, {
        doc_type: vars.docType,
        filename: vars.filename,
        content_text: vars.contentText,
      }),
    buildOptimistic: (vars) => [
      makeOptimisticDoc(
        vars.recordingId,
        vars.filename || (vars.docType === "url" ? vars.contentText : "Nota"),
        {
          doc_type: vars.docType,
          content_text: vars.contentText,
          token_count: Math.max(1, Math.round(vars.contentText.length / 4)),
        },
      ),
    ],
  });
}

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, { recordingId: string; docId: string }, DocumentWriteContext>({
    mutationKey: DOCUMENT_WRITE_KEY,
    mutationFn: ({ recordingId, docId }) => api.deleteDocument(recordingId, docId),
    onMutate: async ({ recordingId, docId }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["recording_documents", recordingId] }),
        queryClient.cancelQueries({ queryKey: ["recording", recordingId] }),
      ]);
      const documents = queryClient.getQueryData<RecordingDocument[]>(["recording_documents", recordingId])
        ?? queryClient.getQueryData<Recording>(["recording", recordingId])?.documents ?? [];
      const context: DocumentWriteContext = { recordingId, added: [], deleted: [docId], removed: documents.find((doc) => doc.id === docId) };
      beginDocumentWrite(queryClient, context);
      return context;
    },
    onSuccess: async (_data, _vars, context) => {
      if (!context) return;
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["recording_documents", context.recordingId] }),
        queryClient.cancelQueries({ queryKey: ["recording", context.recordingId] }),
      ]);
      finishDocumentWrite(queryClient, context);
    },
    onError: (_err, _vars, context) => {
      if (context) finishDocumentWrite(queryClient, context, [], true);
    },
    onSettled: (_data, _err, { recordingId }) => {
      if (hasPendingDocumentWrites(queryClient, recordingId)) return;
      void queryClient.invalidateQueries({ queryKey: ["recording_documents", recordingId] });
      void queryClient.invalidateQueries({ queryKey: ["recording", recordingId] });
      void queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useRetryRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.retry(id),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
      queryClient.invalidateQueries({ queryKey: ["recording_documents", data.id] });
    },
  });
}

export function useExportNotion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.exportNotion(id),
    onSuccess: (data) => {
      queryClient.setQueryData(["recording", data.id], data);
      updateListCache(queryClient, data);
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
      queryClient.invalidateQueries({ queryKey: ["recording_history", data.id] });
    },
  });
}

export function useDeleteRecordings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.deleteRecordings(ids),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: ["recordings"] });
      const prevList = queryClient.getQueryData<Recording[]>(["recordings"]);
      queryClient.setQueryData<Recording[]>(["recordings"], (old) =>
        old ? old.filter((r) => !ids.includes(r.id)) : [],
      );
      for (const id of ids) {
        queryClient.removeQueries({ queryKey: ["recording", id] });
        queryClient.removeQueries({ queryKey: ["recording_documents", id] });
        queryClient.removeQueries({ queryKey: ["recording_history", id] });
      }
      return { prevList };
    },
    onError: (_err, _vars, context) => {
      if (context?.prevList) {
        queryClient.setQueryData(["recordings"], context.prevList);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}

export function useDeleteAllRecordings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.deleteAllRecordings(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["recordings"] });
      const prevList = queryClient.getQueryData<Recording[]>(["recordings"]);
      queryClient.setQueryData<Recording[]>(["recordings"], []);
      queryClient.removeQueries({ queryKey: ["recording"] });
      queryClient.removeQueries({ queryKey: ["recording_history"] });
      queryClient.removeQueries({ queryKey: ["recording_documents"] });
      return { prevList };
    },
    onError: (_err, _vars, context) => {
      if (context?.prevList) {
        queryClient.setQueryData(["recordings"], context.prevList);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    },
  });
}
