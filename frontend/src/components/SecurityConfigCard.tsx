import { tr, useUiLanguage } from "@/lib/ui-language";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import {
  api,
  CLEAR_SECRET,
  getLockOnStart,
  lockSession,
  setAuthToken,
  setLockOnStart,
} from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { useConfirm } from "./ui/confirm-dialog";

function randomHexToken(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Configurações → Segurança & Integrações.
 * Gerencia a senha de acesso (login), o token de API e os webhooks.
 */
export function SecurityConfigCard({
  values,
  onChange,
  settings,
  onLocked,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  settings?: { keys_status?: Record<string, { configured?: boolean }> };
  onLocked?: () => void;
}) {
  useUiLanguage();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const statusQuery = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.authStatus,
    staleTime: 10_000,
  });
  const passwordSet = Boolean(statusQuery.data?.password_set);
  const tokenConfigured = Boolean(settings?.keys_status?.["auth_token"]?.configured);

  const [revealPw, setRevealPw] = useState(false);
  const [copiedPw, setCopiedPw] = useState(false);
  const [revealToken, setRevealToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [tokenEditorOpen, setTokenEditorOpen] = useState(false);
  const [revealWebhookSecret, setRevealWebhookSecret] = useState(false);
  const [lockOnStart, setLockOnStartState] = useState(() => getLockOnStart());

  // --- senha ---
  const [pwOpen, setPwOpen] = useState(false);
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwNotice, setPwNotice] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const refreshAuth = () => {
    queryClient.invalidateQueries({ queryKey: ["auth-status"] });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const savePassword = async () => {
    setPwError(null);
    setPwNotice(null);
    if (pw1.length < 8) {
      setPwError(tr("A senha deve ter pelo menos 8 caracteres."));
      return;
    }
    if (pw1 !== pw2) {
      setPwError(tr("As senhas não coincidem."));
      return;
    }
    setPwBusy(true);
    try {
      await api.setPassword(pw1);
      // Renova a sessão local respeitando a preferência "pedir senha ao abrir"
      const { token } = await api.login(pw1);
      setAuthToken(token);
      setPw1("");
      setPw2("");
      setRevealPw(false);
      setPwOpen(false);
      setPwNotice(
        lockOnStart
          ? tr("Senha ativa! Ela será pedida sempre que você reabrir o app ou clicar em Bloquear.")
          : tr("Senha ativa! Clique em Bloquear quando quiser trancar o acesso neste aparelho."),
      );
      refreshAuth();
    } catch (err: any) {
      setPwError(err?.message || tr("Falha ao definir a senha."));
    } finally {
      setPwBusy(false);
    }
  };

  const removePassword = async () => {
    const ok = await confirm({
      title: tr("Remover senha de acesso?"),
      description: tr(
        "O servidor volta a ficar acessível sem senha. O token de API, se configurado, continua valendo.",
      ),
      tone: "danger",
      confirmLabel: tr("Remover senha"),
    });
    if (!ok) return;
    setPwError(null);
    setPwNotice(null);
    try {
      await api.clearPassword();
      setAuthToken("");
      setPwOpen(false);
      setPwNotice(tr("Senha de acesso removida."));
      refreshAuth();
    } catch (err: any) {
      setPwError(err?.message || tr("Falha ao remover a senha."));
    }
  };

  const generatePassword = () => {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    const pwd = Array.from(buf, (b) => b.toString(36).padStart(2, "0"))
      .join("")
      .slice(0, 16);
    setPw1(pwd);
    setPw2(pwd);
    setRevealPw(true);
    setPwOpen(true);
    setPwError(null);
  };

  const handleLockNow = () => {
    onLocked?.();
    lockSession();
  };

  // --- token de API (integrações e automações) ---
  const rawToken = values["auth_token"] ?? "";
  const tokenCleared = rawToken === CLEAR_SECRET;
  const hasDraftToken = Boolean(rawToken && !tokenCleared);
  const tokenActive = (tokenConfigured && !tokenCleared) || hasDraftToken;
  const showTokenField = tokenEditorOpen || tokenActive;

  const handleToggleToken = () => {
    if (tokenActive) {
      onChange("auth_token", tokenConfigured ? CLEAR_SECRET : "");
      setTokenEditorOpen(false);
      setRevealToken(false);
      return;
    }
    const generated = randomHexToken(24);
    onChange("auth_token", generated);
    setRevealToken(true);
    setTokenEditorOpen(true);
  };

  const handleCopyToken = async () => {
    if (!hasDraftToken) return;
    try {
      await copyText(rawToken);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      /* ignore clipboard error */
    }
  };

  const handleCopyPassword = async () => {
    if (!pw1) return;
    try {
      await copyText(pw1);
      setCopiedPw(true);
      window.setTimeout(() => setCopiedPw(false), 1800);
    } catch {
      /* ignore clipboard error */
    }
  };

  return (
    <div className="space-y-4">
      {/* Senha de acesso */}
      <div className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex items-center gap-2.5 pb-2 border-b border-line">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
            <Lock className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-ink">{tr("Senha de acesso (login)")}</h3>
            <p className="text-[11px] text-ink-soft leading-relaxed">
              {tr("Tranca a entrada no HiAnoter neste aparelho ou na rede local. Guardada como hash seguro — nunca em texto puro.")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            {passwordSet ? (
              <ShieldCheck className="h-4 w-4 text-success" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-ink-faint" />
            )}
            <p className="text-xs font-semibold text-ink">
              {passwordSet ? tr("Senha configurada") : tr("Sem senha")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {passwordSet && (
              <button
                type="button"
                onClick={handleLockNow}
                className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface2 px-3 py-1.5 text-[11px] font-semibold text-ink hover:border-accent hover:text-accent-ink transition-colors"
              >
                <LogOut className="h-3 w-3" />
                {tr("Bloquear agora")}
              </button>
            )}
            {passwordSet && (
              <button
                type="button"
                onClick={removePassword}
                className="rounded-xl border border-danger-line px-3 py-1.5 text-[11px] font-semibold text-danger-fg hover:bg-danger-bg transition-colors"
              >
                {tr("Remover")}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPwOpen((v) => !v);
                setPwError(null);
              }}
              className="rounded-xl border border-accent/40 px-3 py-1.5 text-[11px] font-semibold text-accent-ink hover:bg-accent hover:text-white transition-colors"
            >
              {passwordSet ? (pwOpen ? tr("Cancelar") : tr("Alterar senha")) : pwOpen ? tr("Cancelar") : tr("Definir senha")}
            </button>
          </div>
        </div>

        {passwordSet && (
          <label className="flex items-center gap-2 text-xs text-ink-soft cursor-pointer select-none">
            <input
              type="checkbox"
              checked={lockOnStart}
              onChange={(e) => {
                const next = e.target.checked;
                setLockOnStartState(next);
                setLockOnStart(next);
              }}
              className="h-4 w-4 shrink-0"
            />
            <span>{tr("Pedir senha sempre ao abrir o app ou uma nova aba")}</span>
          </label>
        )}

        {pwNotice && (
          <p role="status" className="rounded-lg border border-success-line bg-success-bg px-3 py-2 text-[11px] text-success-fg">
            {pwNotice}
          </p>
        )}

        {pwOpen && (
          <div className="space-y-2.5 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <input
                  type={revealPw ? "text" : "password"}
                  aria-label={tr("Nova senha")}
                  value={pw1}
                  onChange={(e) => setPw1(e.target.value)}
                  placeholder={tr("Nova senha (mín. 8)")}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                />
                <button
                  type="button"
                  onClick={() => setRevealPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
                  aria-label={revealPw ? tr("Ocultar senha") : tr("Mostrar senha")}
                >
                  {revealPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <input
                type={revealPw ? "text" : "password"}
                aria-label={tr("Confirmar senha")}
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void savePassword();
                }}
                placeholder={tr("Confirmar senha")}
                autoComplete="new-password"
                className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>
            {pwError && <p role="alert" className="text-[11px] text-danger-fg">{pwError}</p>}
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" size="sm" loading={pwBusy} onClick={() => void savePassword()}>
                {passwordSet ? tr("Alterar") : tr("Definir")}
              </Button>
              <button
                type="button"
                onClick={generatePassword}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                {tr("Gerar senha forte")}
              </button>
              {pw1 && (
                <button
                  type="button"
                  onClick={() => void handleCopyPassword()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-soft hover:text-ink"
                >
                  {copiedPw ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                  {copiedPw ? tr("Copiado!") : tr("Copiar senha")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Token de API + Webhooks */}
      <div className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex items-center gap-2.5 pb-2 border-b border-line">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-ink">{tr("Token de API & Integrações")}</h3>
            <p className="text-[11px] text-ink-soft leading-relaxed">
              {tr("Chave secreta para conectar automações (n8n, Zapier, scripts ou outros apps) à API do HiAnoter sem digitar a senha.")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-ink">
              {tokenCleared
                ? tr("Token será desativado ao salvar")
                : hasDraftToken
                ? tr("Novo token pronto — clique em Salvar Configurações")
                : tokenConfigured
                ? tr("Token de API ativo")
                : tr("Token de API desativado")}
            </p>
            <p className="text-[11px] text-ink-faint">
              {tr("Opcional — só precisa ativar se você integrar ferramentas externas.")}
            </p>
          </div>
          <button
            type="button"
            onClick={handleToggleToken}
            className={cn(
              "rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition-colors",
              tokenActive
                ? "border-danger-line text-danger-fg hover:bg-danger-bg"
                : "border-accent/40 text-accent-ink hover:bg-accent hover:text-white",
            )}
          >
            {tokenActive ? tr("Desativar") : tr("Ativar token")}
          </button>
        </div>

        {showTokenField && (
          <div className="space-y-2 rounded-xl border border-line/80 bg-surface2/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="security-api-token" className="text-[11px] font-bold uppercase tracking-wider text-ink-soft">
                {tr("Token de acesso")}
              </label>
              <div className="flex items-center gap-3">
                {hasDraftToken && (
                  <button
                    type="button"
                    onClick={() => void handleCopyToken()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-soft hover:text-ink"
                  >
                    {copiedToken ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                    {copiedToken ? tr("Copiado!") : tr("Copiar")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onChange("auth_token", randomHexToken(24));
                    setRevealToken(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline"
                >
                  <RefreshCw className="h-3 w-3" />
                  {tr("Gerar novo")}
                </button>
              </div>
            </div>
            <div className="relative">
              <input
                id="security-api-token"
                type={revealToken ? "text" : "password"}
                value={tokenCleared ? "" : rawToken}
                onChange={(e) => onChange("auth_token", e.target.value)}
                placeholder={tokenConfigured ? tr("•••••••• (Token salvo — clique em Gerar novo para trocar)") : tr("Novo token")}
                className="w-full rounded-xl border border-line bg-surface px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
              <button
                type="button"
                onClick={() => setRevealToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
                aria-label={revealToken ? tr("Ocultar token") : tr("Mostrar token")}
              >
                {revealToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="text-[11px] text-ink-faint leading-relaxed">
              {tr("Envie no cabeçalho")} <span className="font-mono text-ink-soft">X-Auth-Token</span> {tr("ou em")}{" "}
              <span className="font-mono text-ink-soft">?token=</span>. {tr("Clique em \"Salvar Configurações\" abaixo para aplicar.")}
            </p>
          </div>
        )}

        <div className="space-y-2 pt-3 border-t border-line/60">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-accent-ink" />
              <p className="text-xs font-semibold text-ink">{tr("Webhook de integração")}</p>
            </div>
            <p className="text-[11px] text-ink-faint">
              {tr("Endereço (URL) notificado automaticamente via POST assim que uma transcrição ou resumo fica pronto.")}
            </p>
          </div>
          <input
            id="security-webhook-url"
            aria-label={tr("Webhook de integração")}
            type="url"
            value={values["webhook_url"] || ""}
            onChange={(e) => onChange("webhook_url", e.target.value)}
            placeholder="https://seu-fluxo.exemplo/webhook"
            className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <div className="relative">
            <input
              id="security-webhook-secret"
              aria-label={tr("Segredo HMAC do webhook")}
              type={revealWebhookSecret ? "text" : "password"}
              value={values["webhook_secret"] || ""}
              onChange={(e) => onChange("webhook_secret", e.target.value)}
              placeholder={tr("Segredo HMAC (opcional — assina o corpo do webhook)")}
              className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <button
              type="button"
              onClick={() => setRevealWebhookSecret((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
              aria-label={revealWebhookSecret ? tr("Ocultar segredo") : tr("Mostrar segredo")}
            >
              {revealWebhookSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
