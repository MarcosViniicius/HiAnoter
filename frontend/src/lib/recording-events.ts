import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { Recording } from "@/types";
import { mergePendingRecording } from "./document-cache";

type RecordingEvent = Partial<Recording> & {
  deleted?: string[];
  summary_updated?: boolean;
  mindmap_updated?: boolean;
  version_switched?: boolean;
};

export function resyncWorkspace(client: QueryClient) {
  for (const key of ["recordings", "recordings_scoped", "recording", "recording_history", "recording_documents"]) {
    void client.invalidateQueries({ queryKey: [key] });
  }
}

export function applyRecordingEvent(
  client: QueryClient,
  eventType: string,
  rawData: string,
  refreshList: () => void,
): RecordingEvent | null {
  let patch: RecordingEvent;
  try {
    const data: unknown = JSON.parse(rawData);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    patch = data as RecordingEvent;
  } catch {
    return null;
  }

  if (eventType === "deleted") {
    const ids = patch.deleted ?? (patch.id ? [patch.id] : []);
    client.setQueryData<Recording[]>(["recordings"], (list) => list?.filter((item) => !ids.includes(item.id)));
    for (const id of ids) {
      for (const key of ["recording", "recording_history", "recording_documents"]) {
        client.removeQueries({ queryKey: [key, id], type: "inactive" });
        void client.invalidateQueries({ queryKey: [key, id] });
      }
    }
    refreshList();
    return patch;
  }
  if (!patch.id) return null;
  const id = patch.id;
  const previous = client.getQueryData<Recording[]>(["recordings"])?.find((item) => item.id === id);
  if (!previous || (patch.status !== undefined && previous.status !== patch.status)) refreshList();

  // Só metadados no cache de listas: transcrições e versões podem ser muito grandes.
  const metadata: Partial<Recording> = {};
  const keys = ["title", "status", "progress_pct", "duration_seconds", "summary_style", "summary_preview",
    "documents_count", "queue_position", "error_message", "summary_error_message", "active_transcription_id",
    "active_summary_id", "notion_export_status", "notion_page_url", "notion_error_message", "mindmap_generating", "mindmap_error", "audio_preprocessing_stage"] as const;
  for (const key of keys) {
    if (patch[key] !== undefined) Object.assign(metadata, { [key]: patch[key] });
  }
  const merge = (item: Recording) => item.id === id ? { ...item, ...metadata } : item;
  client.setQueryData<Recording>(["recording", id], (old) => old ? mergePendingRecording(client, merge(old)) : old);
  client.setQueryData<Recording[]>(["recordings"], (old) => old?.map(merge));
  client.setQueriesData<InfiniteData<Recording[]>>({ queryKey: ["recordings_scoped"] }, (old) =>
    old && { ...old, pages: old.pages.map((page) => page.map(merge)) },
  );

  const terminal = eventType === "done" || eventType === "error" || eventType === "notion_updated";
  if (terminal || eventType === "document_updated") {
    void client.invalidateQueries({ queryKey: ["recording", id] });
    void client.invalidateQueries({ queryKey: ["recording_history", id] });
    void client.invalidateQueries({ queryKey: ["recording_documents", id] });
    refreshList();
  }
  return patch;
}
