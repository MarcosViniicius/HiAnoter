import { useId, useState, useSyncExternalStore } from "react";
import { CloudOff } from "lucide-react";
import {
  changeOfflineCapture, getOfflineCaptures, getSendingCapture, subscribeOfflineQueue,
} from "@/lib/offline-transcription";
import { tr } from "@/lib/ui-language";
import { Button } from "./ui/button";
import { useConfirm } from "./ui/confirm-dialog";

export function OfflineTranscriptionQueue() {
  const captures = useSyncExternalStore(subscribeOfflineQueue, getOfflineCaptures);
  const sending = useSyncExternalStore(subscribeOfflineQueue, getSendingCapture);
  const [error, setError] = useState(false);
  const heading = useId();
  const confirm = useConfirm();
  if (!captures.length) return null;

  const change = async (id: string, remove: boolean) => {
    if (remove && !await confirm({
      title: tr("Excluir gravação da fila offline?"),
      description: tr("A cópia guardada neste aparelho será excluída."),
      confirmLabel: tr("Excluir"),
      tone: "danger",
    })) return;
    setError(false);
    try { await changeOfflineCapture(id, remove); }
    catch { setError(true); }
  };

  return (
    <section aria-labelledby={heading} className="liquid-surface space-y-3 rounded-2xl border border-line bg-surface p-4">
      <h2 id={heading} className="flex items-center gap-2 font-semibold text-ink">
        <CloudOff className="size-5 shrink-0 text-accent-ink" aria-hidden="true" />
        {tr("Fila offline")}
      </h2>
      <p className="text-sm text-ink-soft">
        {tr("Áudios e anexos ficam neste aparelho. O app retoma o envio quando a conexão estiver disponível.")}
      </p>
      {error && <p role="alert" className="text-sm text-danger-fg">{tr("Não foi possível alterar a fila offline.")}</p>}
      <ul className="divide-y divide-line">
        {captures.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
            <div className="min-w-0 flex-1 basis-40">
              <p className="break-words text-sm font-semibold text-ink">{item.title}</p>
              <p className="break-words text-xs text-ink-soft" role="status">
                {item.error || tr(sending === item.id ? "Enviando gravação…" : "Aguardando conexão")}
              </p>
            </div>
            {item.error && <Button variant="surface" size="sm" className="min-h-11" onClick={() => void change(item.id, false)}>
              {tr("Tentar novamente")}
            </Button>}
            <Button variant="ghost" size="sm" className="min-h-11" disabled={sending === item.id} onClick={() => void change(item.id, true)}>
              {tr("Excluir")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
