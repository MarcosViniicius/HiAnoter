import { tr, useUiLanguage } from "@/lib/ui-language";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ServerCrash } from "lucide-react";
import { StartupBrand } from "@/components/LaunchAnimation";
import { Button } from "@/components/ui/button";
import { getServerUrlOverride, isNativeApp, probeHianoterServer, resolveApiBase, setServerUrlOverride } from "@/lib/native";

type BootState = "checking" | "ready" | "error";

const HEALTH_TIMEOUT_MS = 120_000;
const REMOTE_TIMEOUT_MS = 12_000;
const POLL_INTERVAL_MS = 700;

/**
 * No app Android, aguarda o backend embarcado (Python) subir antes de renderizar
 * a interface, exibindo uma animação fluida de ondas sonoras.
 * Na web não interfere em nada (renderiza imediatamente).
 */
export function NativeBootGate({ children }: { children: React.ReactNode }) {
  useUiLanguage();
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
    <div className="hianoter-startup hianoter-boot-stage" data-state={state}>
      <div className="startup-content">
        <StartupBrand />

        {state === "checking" && (
          <div className="startup-status">
            <p role="status">
              {remote ? tr("Conectando ao servidor da rede…") : tr("Preparando o HiAnoter…")}
            </p>
            {!remote && elapsed > 8 && (
              <p className="max-w-xs text-xs leading-relaxed">
                {tr("A primeira abertura prepara o armazenamento local do aparelho.")}
              </p>
            )}
            {elapsed > 30 && (
              <p className="font-mono text-[11px] tabular-nums">
                {elapsed}s
              </p>
            )}
          </div>
        )}

        {state === "error" && (
          <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-danger-line bg-surface p-5 shadow-soft">
            <div role="alert" className="flex items-center gap-2 text-sm font-medium text-danger-fg">
              <ServerCrash className="h-4 w-4" />
              {remote ? tr("Não foi possível conectar ao servidor da rede.") : tr("Não foi possível iniciar o aplicativo.")}
            </div>
            <p className="text-xs text-ink-soft leading-relaxed">
              {remote
                ? tr("Verifique se o servidor está ligado e se o celular está na mesma rede.")
                : tr("Se o problema persistir, confira o espaço livre e reabra o aplicativo.")}
            </p>
            <Button variant="surface" size="sm" onClick={retry}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              {tr("Tentar novamente")}
            </Button>
          </div>
        )}

        {remote && (
          <Button variant="surface" size="sm" className="border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white" onClick={useLocalServer}>
            {tr("Usar neste aparelho")}
          </Button>
        )}
      </div>
    </div>
  );
}
