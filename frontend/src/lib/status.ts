import type { NotionExportStatus, RecordingStatus } from "@/types";

export type StatusTone = "neutral" | "accent" | "success" | "danger" | "warn";

export interface StatusMeta {
  label: string;
  tone: StatusTone;
  pulse?: boolean;
  /** descrição curta de contexto para tooltips/aria */
  description?: string;
}

export const STATUS_META: Record<RecordingStatus, StatusMeta> = {
  DRAFT: { label: "Rascunho", tone: "neutral", description: "Salvo em rascunho — ainda não foi processado." },
  QUEUED: { label: "Na fila", tone: "warn", description: "Aguardando a vez na fila (um job por vez)." },
  TRANSCRIBING: { label: "Transcrevendo", tone: "accent", pulse: true, description: "Convertendo o áudio em texto." },
  SUMMARIZING: { label: "Resumindo", tone: "accent", pulse: true, description: "Gerando o resumo com IA." },
  COMPLETED: { label: "Concluída", tone: "success", description: "Áudio transcrito. Resumo pode estar pronto." },
  FAILED: { label: "Falha", tone: "danger", description: "Ocorreu um erro. Use 'Tentar novamente'." },
};

export const NOTION_STATUS_META: Record<NotionExportStatus, StatusMeta> = {
  NOT_EXPORTED: { label: "Não exportado", tone: "neutral", description: "Ainda não enviado ao Notion." },
  EXPORTING: { label: "Exportando", tone: "accent", pulse: true, description: "Enviando para o Notion…" },
  EXPORTED: { label: "Exportado", tone: "success", description: "Página criada no Notion." },
  FAILED: { label: "Exportação falhou", tone: "danger", description: "Não foi possível exportar." },
};

export const ACTIVE_STATUSES: RecordingStatus[] = ["QUEUED", "TRANSCRIBING", "SUMMARIZING"];

export function isActive(status: RecordingStatus | undefined): boolean {
  return !!status && ACTIVE_STATUSES.includes(status);
}