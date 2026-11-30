import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, ServerCrash } from "lucide-react";
import { Logomark, Wordmark } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { getServerUrlOverride, isNativeApp, probeHianoterServer, resolveApiBase, setServerUrlOverride } from "@/lib/native";

type BootState = "checking" | "ready" | "error";

const HEALTH_TIMEOUT_MS = 120_000;
const REMOTE_TIMEOUT_MS = 12_000;
const POLL_INTERVAL_MS = 700;

/**
 * No app Android, aguarda o backend embarcado (Python) subir antes de renderizar
 * a interface. Na web não interfere em nada (renderiza imediatamente).
 */
export function NativeBootGate({ children }: { children: React.ReactNode }) {
  const native = isNativeApp();
  const remote = native && Boolean(getServerUrlOverride());
  const [state, setState] = useState<BootState>(native ? "checking" : "ready");
  const [attempt, setAttempt] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  const retry = useCallback(() => {
    setElapsed(0);
    setState("checking");
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!native || state !== "checking") return;
    let cancelled = false;
    let controller: AbortController | undefined;
    let nextPoll: number | undefined;
    const startedAt = Date.now();
    const base = resolveApiBase();
    const deadline = startedAt + (remote ? REMOTE_TIMEOUT_MS : HEALTH_TIMEOUT_MS);

    const timer = window.setInterval(() => {
      if (!cancelled) setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    const poll = async () => {
      const probe = new AbortController();
      controller = probe;
      const timeout = window.setTimeout(() => probe.abort(), Math.min(4000, Math.max(0, deadline - Date.now())));
      try {
        await probeHianoterServer(base, probe.signal);
        if (!cancelled) setState("ready");
        return;
      } catch {
        if (cancelled) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) setState("error");
        else nextPoll = window.setTimeout(poll, Math.min(POLL_INTERVAL_MS, remaining));
      } finally {
        window.clearTimeout(timeout);
      }
    };
    void poll();

    return () => {
      cancelled = true;
      controller?.abort();
      window.clearTimeout(nextPoll);
      window.clearInterval(timer);
    };
  }, [native, remote, state, attempt]);

  const useLocalServer = () => {
    setServerUrlOverride("");
    retry();
  };

  if (state === "ready") return <>{children}</>;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-paper px-8 text-center">
      <div className="flex flex-col items-center gap-3">
        <Logomark className="h-14 w-14" />
        <Wordmark className="text-xl" />
      </div>

      {state === "checking" && (
        <div className="flex flex-col items-center gap-3">
          <div role="status" className="flex items-center gap-2 text-sm text-ink-soft">
            <Loader2 className="h-4 w-4 animate-spin" />
            {remote ? "Conectando ao servidor da rede…" : "Iniciando o motor local…"}
          </div>
          {!remote && elapsed > 6 && (
            <p className="max-w-xs text-xs text-ink-soft">
              A primeira abertura pode levar um pouco mais enquanto o aplicativo prepara o armazenamento.
            </p>
          )}
          {elapsed > 30 && (
            <p className="max-w-xs text-xs text-ink-soft">
              Ainda iniciando… ({elapsed}s)
            </p>
          )}
        </div>
      )}

      {state === "error" && (
        <div className="flex max-w-sm flex-col items-center gap-3">
          <div role="alert" className="flex items-center gap-2 text-sm font-medium text-danger-fg">
            <ServerCrash className="h-4 w-4" />
            {remote ? "Não foi possível conectar ao servidor da rede." : "Não foi possível iniciar o motor local."}
          </div>
          <p className="text-xs text-ink-soft">
            {remote
              ? "Verifique se o servidor está ligado e se o celular está na mesma rede."
              : "Se o problema persistir, confira o espaço livre e reabra o aplicativo."}
          </p>
          <Button variant="surface" size="sm" onClick={retry}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Tentar novamente
          </Button>
        </div>
      )}
      {remote && (
        <Button variant="surface" size="sm" onClick={useLocalServer}>
          Usar neste aparelho
        </Button>
      )}
    </div>
  );
}
