import { tr, useUiLanguage } from "@/lib/ui-language";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, HardDriveDownload, Loader2, Server, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { switchApiServer } from "@/lib/api";
import {
  LOCAL_SERVER_URL,
  getServerUrlOverride,
  isNativeApp,
  normalizeServerUrl,
  probeHianoterServer,
} from "@/lib/native";

type TestState = { kind: "idle" | "testing" | "ok" | "error"; detail?: string };

/**
 * Cartão exibido apenas no app Android: mostra que o motor local está ativo e
 * permite (opcionalmente) apontar para um servidor HiAnoter na rede local.
 */
export function NativeServerCard() {
  useUiLanguage();
  const [override, setOverride] = useState(getServerUrlOverride());
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [urlInput, setUrlInput] = useState(override);
  const [test, setTest] = useState<TestState>({ kind: "idle" });

  if (!isNativeApp()) return null;

  const testConnection = async (url: string) => {
    const base = normalizeServerUrl(url);
    if (!base) {
      setTest({ kind: "error", detail: tr("Informe um endereço.") });
      return;
    }
    setTest({ kind: "testing" });
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      await probeHianoterServer(base, controller.signal);
      setTest({ kind: "ok", detail: tr("Servidor respondeu corretamente ({0}).", { 0: base }) });
    } catch (error) {
      setTest({
        kind: "error",
        detail: error instanceof Error && error.name === "Error" ? error.message :
          tr("Não foi possível conectar. Verifique se o HiAnoter está rodando no PC e se você está na mesma rede Wi-Fi."),
      });
    } finally {
      window.clearTimeout(timer);
    }
  };

  const save = async (url: string) => {
    await queryClient.cancelQueries();
    switchApiServer(url);
    setOverride(getServerUrlOverride());
    setEditing(false);
    queryClient.removeQueries({ type: "inactive" });
    window.dispatchEvent(new CustomEvent("hinoter:server-changed"));
    await queryClient.resetQueries();
  };

  return (
    <div className="rounded-2xl border border-accent/30 bg-surface p-4 sm:p-5 shadow-soft space-y-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-line">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
          <Server className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-ink">{tr("Conexão do aplicativo (Android)")}</h3>
          <p className="text-[11px] text-ink-soft">
            {tr("O motor local roda dentro do próprio aparelho. Opcionalmente, aponte para um HiAnoter rodando no seu PC.")}
          </p>
        </div>
      </div>

      {!editing && (
        <div className="space-y-2.5">
          {override ? (
            <p className="flex items-center gap-1.5 text-xs text-ink-soft">
              <Server className="h-3.5 w-3.5 shrink-0 text-accent" />
              {tr("Usando servidor da rede:")}{" "}<code className="rounded bg-surface2 px-1 font-mono">{override}</code>
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-ink-soft">
              <HardDriveDownload className="h-3.5 w-3.5 shrink-0 text-success-fg" />
              {tr("Motor local ativo — gravação, transcrição e dados rodam 100% neste aparelho.")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="surface" size="sm" onClick={() => {
              setUrlInput(override);
              setTest({ kind: "idle" });
              setEditing(true);
            }}>
              {override ? tr("Alterar servidor") : tr("Apontar para um servidor na rede (opcional)")}
            </Button>
            {override && (
              <Button variant="ghost" size="sm" onClick={() => save("")}>
                {tr("Voltar ao motor local do aparelho")}
              </Button>
            )}
            <span className="text-[11px] text-ink-faint">{tr("Motor local:")}{" "}{LOCAL_SERVER_URL}</span>
          </div>
        </div>
      )}

      {editing && (
        <div className="space-y-3">
          <p className="text-xs text-ink-soft">
            Ex.: <code className="rounded bg-surface2 px-1">http://192.168.1.10:8000</code>. Deixe
            vazio e salve para voltar ao motor local.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              className="h-9 min-w-[200px] flex-1 rounded-xl border border-line bg-surface2 px-3.5 font-mono text-xs text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              placeholder="http://192.168.1.10:8000"
              value={urlInput}
              disabled={test.kind === "testing"}
              onChange={(e) => {
                setUrlInput(e.target.value);
                setTest({ kind: "idle" });
              }}
            />
            <Button
              variant="surface"
              size="sm"
              onClick={() => void testConnection(urlInput)}
              disabled={test.kind === "testing"}
            >
              {test.kind === "testing" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              {tr("Testar")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => save(urlInput)}
              disabled={test.kind !== "ok"}
            >
              {tr("Salvar conexão")}
            </Button>
            <Button variant="ghost" size="sm" disabled={test.kind === "testing"} onClick={() => setEditing(false)}>
              {tr("Cancelar")}
            </Button>
          </div>

          {test.kind === "ok" && (
            <p className="flex items-center gap-1.5 text-xs text-success-fg">
              <CheckCircle2 className="h-3.5 w-3.5" /> {test.detail}
            </p>
          )}
          {test.kind === "error" && (
            <p className="flex items-start gap-1.5 text-xs text-danger-fg">
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.detail}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
