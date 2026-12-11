import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { createReconnectingSse, type SseState } from "@/lib/reconnectingSse";
import { applyRecordingEvent, resyncWorkspace } from "@/lib/recording-events";
import { useToast } from "@/components/ui/toast";
import { platformNotifications } from "@/lib/platform";

/** Uma única conexão mantém a lista e os detalhes sincronizados. */
export function useGlobalLiveEvents(onSelectRecording?: (id: string) => void) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [state, setState] = useState<SseState>("connecting");
  const onSelectRef = useRef(onSelectRecording);
  onSelectRef.current = onSelectRecording;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    let listRefreshTimer: number | undefined;
    const refreshList = () => {
      if (listRefreshTimer !== undefined) return;
      listRefreshTimer = window.setTimeout(() => {
        listRefreshTimer = undefined;
        void queryClient.invalidateQueries({ queryKey: ["recordings"] });
        void queryClient.invalidateQueries({ queryKey: ["recordings_scoped"] });
      }, 150);
    };
    const dispose = createReconnectingSse({
      url: api.eventsStreamUrl,
      events: ["progress", "done", "document_updated", "notion_updated", "error", "deleted"],
      onEvent: (eventType, rawData) => {
        const patch = applyRecordingEvent(queryClient, eventType, rawData, refreshList);
        if (eventType === "error" && patch?.mindmap_error) {
          toastRef.current.error("Não foi possível gerar o mapa mental", { description: patch.mindmap_error });
        }
        if (patch?.id && eventType === "error" && patch.status === "FAILED") {
          platformNotifications.announceTranscription(patch.id, false);
          toastRef.current.error("Não foi possível transcrever", { description: patch.error_message || "Abra a gravação para tentar novamente." });
        }
        if (!patch?.id || eventType !== "done") return;
        if (patch.summary_updated) {
          toastRef.current.success("Resumo gerado com sucesso!");
        } else if (patch.mindmap_updated) {
          toastRef.current.success("Mapa mental gerado com sucesso!");
        } else if (patch.status === "COMPLETED" && !patch.version_switched) {
          const id = patch.id;
          platformNotifications.announceTranscription(id, true);
          toastRef.current.success(`Transcrição concluída: ${patch.title || "Gravação"}`, {
            action: onSelectRef.current ? {
              label: "Ver transcrição",
              onClick: () => onSelectRef.current?.(id),
            } : undefined,
          });
        }
      },
      onStateChange: (next) => {
        setState(next);
        // SSE não reenvia eventos perdidos: recuperar o estado após cada conexão.
        if (next === "open") resyncWorkspace(queryClient);
      },
    });
    return () => {
      dispose();
      window.clearTimeout(listRefreshTimer);
    };
  }, [queryClient]);

  return state;
}
