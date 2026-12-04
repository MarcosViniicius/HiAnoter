import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Ban } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "./ui/button";
import { useToast } from "./ui/toast";

/** Relógio decorrido (honesto) para operações sem progresso real. */
export function ElapsedClock({ className }: { className?: string }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return (
    <span className={className}>
      <span className="font-mono tabular-nums">
        {m}:{String(s).padStart(2, "0")}
      </span>{" "}
      decorrido
    </span>
  );
}

/** Barra indeterminada — nunca finge uma porcentagem que não existe. */
export function IndeterminateBar({ className }: { className?: string }) {
  return (
    <div className={`relative h-2.5 w-full overflow-hidden rounded-full bg-accent/20 ${className ?? ""}`}>
      <div className="absolute inset-y-0 w-1/3 rounded-full bg-accent animate-shimmer motion-reduce:animate-none" />
    </div>
  );
}

/** Botão para cancelar o resumo em andamento. */
export function CancelSummaryButton({ recordingId }: { recordingId: string }) {
  useUiLanguage();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const onClick = async () => {
    setBusy(true);
    try {
      await api.cancelSummary(recordingId);
      queryClient.invalidateQueries({ queryKey: ["recording", recordingId] });
      queryClient.invalidateQueries({ queryKey: ["recordings"] });
    } catch (err: any) {
      toast.error(tr("Não foi possível cancelar"), { description: err?.message || "Erro desconhecido" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="ghost" size="sm" loading={busy} onClick={() => void onClick()} className="text-ink-soft hover:text-ink">
      {!busy && <Ban className="mr-1 h-3.5 w-3.5" />}
      {tr("Cancelar")}
    </Button>
  );
}
