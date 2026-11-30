import type { QueryClient } from "@tanstack/react-query";
import type { Recording, RecordingDocument } from "@/types";

export const DOCUMENT_WRITE_KEY = ["recording_document_write"];

export interface DocumentWriteContext {
  recordingId: string;
  added: RecordingDocument[];
  deleted: string[];
  removed?: RecordingDocument;
  settled?: boolean;
}

function pendingWrites(client: QueryClient, id: string): DocumentWriteContext[] {
  return client.getMutationCache().findAll({ mutationKey: DOCUMENT_WRITE_KEY, status: "pending" })
    .map((mutation) => mutation.state.context as DocumentWriteContext | undefined)
    .filter((context): context is DocumentWriteContext => Boolean(context && context.recordingId === id && !context.settled));
}

export function hasPendingDocumentWrites(client: QueryClient, id: string): boolean {
  return pendingWrites(client, id).length > 0;
}

function updateDocuments(client: QueryClient, id: string, update: (docs: RecordingDocument[]) => RecordingDocument[]) {
  const recording = client.getQueryData<Recording>(["recording", id]);
  const docs = update(client.getQueryData<RecordingDocument[]>(["recording_documents", id]) ?? recording?.documents ?? []);
  client.setQueryData(["recording_documents", id], docs);
  client.setQueryData<Recording>(["recording", id], (old) => old ? { ...old, documents: docs, documents_count: docs.length } : old);
}

export function beginDocumentWrite(client: QueryClient, context: DocumentWriteContext) {
  updateDocuments(client, context.recordingId, (docs) => [
    ...context.added, ...docs.filter((doc) => !context.deleted.includes(doc.id)),
  ]);
}

export function finishDocumentWrite(client: QueryClient, context: DocumentWriteContext, returned: RecordingDocument[] = [], rollback = false) {
  context.settled = true;
  const replacements = rollback ? (context.removed ? [context.removed] : []) : returned;
  const remove = new Set([...context.added.map((doc) => doc.id), ...replacements.map((doc) => doc.id), ...(rollback ? [] : context.deleted)]);
  updateDocuments(client, context.recordingId, (docs) => [...replacements, ...docs.filter((doc) => !remove.has(doc.id))]);
}

export function mergePendingDocuments(client: QueryClient, id: string, serverDocs: RecordingDocument[]): RecordingDocument[] {
  const pending = pendingWrites(client, id);
  if (!pending.length) return serverDocs;
  const deleted = new Set(pending.flatMap((write) => write.deleted));
  const added = pending.flatMap((write) => write.added);
  const addedIds = new Set(added.map((doc) => doc.id));
  return [...added, ...serverDocs.filter((doc) => !deleted.has(doc.id) && !addedIds.has(doc.id))];
}

export function mergePendingRecording(client: QueryClient, recording: Recording): Recording {
  if (!recording.documents || !hasPendingDocumentWrites(client, recording.id)) return recording;
  const documents = mergePendingDocuments(client, recording.id, recording.documents);
  return { ...recording, documents, documents_count: documents.length };
}
