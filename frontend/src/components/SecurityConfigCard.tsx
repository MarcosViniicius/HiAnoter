import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldAlert, ShieldCheck, Webhook } from "lucide-react";
import { api, CLEAR_SECRET, setAuthToken } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { useConfirm } from "./ui/confirm-dialog";

/**
 * Configurações → Segurança & Integrações.
 * Gerencia a senha de acesso (login), o token de API e os webhooks.
 */
export function SecurityConfigCard({
  values,
  onChange,
  settings,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  settings?: { keys_status?: Record<string, { configured?: boolean }> };
}) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const statusQuery = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.authStatus,
    staleTime: 10_000,
  });
  const passwordSet = Boolean(statusQuery.data?.password_set);
  const tokenConfigured = Boolean(settings?.keys_status?.["auth_token"]?.configured);

  const [revealToken, setRevealToken] = useState(false);
  const [revealWebhookSecret, setRevealWebhookSecret] = useState(false);

  // --- senha ---
  const [pwOpen, setPwOpen] = useState(false);
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const refreshAuth = () => {
    queryClient.invalidateQueries({ queryKey: ["auth-status"] });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const savePassword = async () => {
    setPwError(null);
    if (pw1.length < 8) {
      setPwError("A senha deve ter pelo menos 8 caracteres.");
      return;
    }
    if (pw1 !== pw2) {
      setPwError("As senhas não coincidem.");
      return;
    }
    setPwBusy(true);
    try {
      await api.setPassword(pw1);
      // Renova a sessão local (o token muda quando a senha muda)
      const { token } = await api.login(pw1);
      setAuthToken(token);
      setPw1("");
      setPw2("");
      setPwOpen(false);
      refreshAuth();
    } catch (err: any) {
      setPwError(err?.message || "Falha ao definir a senha.");
    } finally {
      setPwBusy(false);
    }
  };

  const removePassword = async () => {
    const ok = await confirm({
      title: "Remover senha de acesso?",
      description:
        "O servidor volta a ficar acessível sem senha. O token de API, se configurado, continua valendo.",
      tone: "danger",
      confirmLabel: "Remover senha",
    });
    if (!ok) return;
    try {
      await api.clearPassword();
      setAuthToken("");
      setPwOpen(false);
      refreshAuth();
    } catch (err: any) {
      setPwError(err?.message || "Falha ao remover a senha.");
    }
  };

  const generatePassword = () => {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    const pwd = Array.from(buf, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 16);
    setPw1(pwd);
    setPw2(pwd);
    setPwOpen(true);
  };

  // --- token de API (legado/avançado) ---
  const rawToken = values["auth_token"] || "";
  const tokenCleared = rawToken === CLEAR_SECRET;
  const tokenActive = tokenConfigured && !tokenCleared;

  return (
    <div className="space-y-4">
      {/* Senha de acesso */}
      <div className="rounded-2xl border border-accent/30 bg-surface p-4 sm:p-5 shadow-soft space-y-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-line">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
            <Lock className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-ink">Senha de acesso (login)</h3>
            <p className="text-[11px] text-ink-soft">
              Protege a entrada no app. Guardada como hash no banco — nunca em texto puro.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {passwordSet ? (
              <ShieldCheck className="h-4 w-4 text-success" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-ink-faint" />
            )}
            <p className="text-xs font-semibold text-ink">
              {passwordSet ? "Senha configurada" : "Sem senha"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {passwordSet && (
              <button
                type="button"
                onClick={removePassword}
                className="rounded-xl border border-danger-line px-3 py-1.5 text-[11px] font-semibold text-danger-fg hover:bg-danger-bg transition-colors"
              >
                Remover
              </button>
            )}
            <button
              type="button"
              onClick={() => setPwOpen((v) => !v)}
              className="rounded-xl border border-accent/40 px-3 py-1.5 text-[11px] font-semibold text-accent hover:bg-accent hover:text-white transition-colors"
            >
              {passwordSet ? (pwOpen ? "Cancelar" : "Alterar senha") : pwOpen ? "Cancelar" : "Definir senha"}
            </button>
          </div>
        </div>

        {pwOpen && (
          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="password"
                value={pw1}
                onChange={(e) => setPw1(e.target.value)}
                placeholder="Nova senha (mín. 8)"
                autoComplete="new-password"
                className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
              <input
                type="password"
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void savePassword();
                }}
                placeholder="Confirmar senha"
                autoComplete="new-password"
                className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>
            {pwError && <p className="text-[11px] text-danger-fg">{pwError}</p>}
            <div className="flex items-center gap-2">
              <Button variant="primary" size="sm" loading={pwBusy} onClick={() => void savePassword()}>
                {passwordSet ? "Alterar" : "Definir"}
              </Button>
              <button
                type="button"
                onClick={generatePassword}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                Gerar senha forte
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Token de API + Webhooks */}
      <div className="rounded-2xl border border-accent/30 bg-surface p-4 sm:p-5 shadow-soft space-y-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-line">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-ink">Token de API & Integrações</h3>
            <p className="text-[11px] text-ink-soft">
              Para acessos programáticos e webhooks. Independente da senha.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-ink">
            {tokenActive ? "Token de API ativo" : "Token de API desativado"}
          </p>
          <button
            type="button"
            onClick={() => onChange("auth_token", tokenActive ? CLEAR_SECRET : "")}
            className={cn(
              "rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition-colors",
              tokenActive
                ? "border-danger-line text-danger-fg hover:bg-danger-bg"
                : "border-accent/40 text-accent hover:bg-accent hover:text-white",
            )}
          >
            {tokenActive ? "Desativar" : "Ativar token"}
          </button>
        </div>

        {(tokenActive || (rawToken && !tokenCleared)) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-ink-soft">Token</label>
              <button
                type="button"
                onClick={() => {
                  const buf = new Uint8Array(24);
                  crypto.getRandomValues(buf);
                  onChange("auth_token", Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join(""));
                  setRevealToken(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                Gerar
              </button>
            </div>
            <div className="relative">
              <input
                type={revealToken ? "text" : "password"}
                value={rawToken}
                onChange={(e) => onChange("auth_token", e.target.value)}
                placeholder={tokenConfigured ? "•••••••• (Token salvo)" : "Novo token"}
                className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
              <button
                type="button"
                onClick={() => setRevealToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
                aria-label={revealToken ? "Ocultar token" : "Mostrar token"}
              >
                {revealToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="text-[10px] text-ink-faint">
              Aceito via header <span className="font-mono">X-Auth-Token</span> ou <span className="font-mono">?token=</span>.
              Salvo ao clicar em “Salvar Configurações”.
            </p>
          </div>
        )}

        <div className="space-y-2 pt-3 border-t border-line/60">
          <div className="flex items-center gap-2">
            <Webhook className="h-4 w-4 text-accent" />
            <p className="text-xs font-semibold text-ink">Webhook de integração</p>
          </div>
          <input
            type="url"
            value={values["webhook_url"] || ""}
            onChange={(e) => onChange("webhook_url", e.target.value)}
            placeholder="https://seu-fluxo.exemplo/webhook"
            className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <div className="relative">
            <input
              type={revealWebhookSecret ? "text" : "password"}
              value={values["webhook_secret"] || ""}
              onChange={(e) => onChange("webhook_secret", e.target.value)}
              placeholder="Segredo HMAC (opcional)"
              className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <button
              type="button"
              onClick={() => setRevealWebhookSecret((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
              aria-label={revealWebhookSecret ? "Ocultar segredo" : "Mostrar segredo"}
            >
              {revealWebhookSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
