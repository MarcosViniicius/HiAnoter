import { tr, useUiLanguage } from "@/lib/ui-language";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Lock, LogIn } from "lucide-react";
import { api, getAuthToken, setAuthToken } from "@/lib/api";
import { resolveApiBase } from "@/lib/native";
import { Button } from "./ui/button";
import { useFocusTrap } from "@/hooks/useFocusTrap";

/**
 * Tela de acesso exibida quando o backend responde 401.
 * Se houver senha configurada, faz login por senha (emite token de sessão);
 * senão, cai no modo token de API (legado).
 */
export function AuthGate() {
  useUiLanguage();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"password" | "token">("token");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [interruptedUpload, setInterruptedUpload] = useState(false);
  const queryClient = useQueryClient();
  const panelRef = useRef<HTMLElement | null>(null);
  useFocusTrap(open, panelRef);

  const statusQuery = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.authStatus,
    staleTime: 15_000,
  });

  useEffect(() => {
    if (statusQuery.data) {
      setMode(statusQuery.data.password_set ? "password" : "token");
    }
  }, [statusQuery.data]);

  useEffect(() => {
    const onUnauthorized = (event: Event) => {
      if ((event as CustomEvent<{ interruptedUpload?: boolean }>).detail?.interruptedUpload) {
        setInterruptedUpload(true);
      }
      if (!open) {
        setValue("");
        setError(null);
        void statusQuery.refetch();
        setOpen(true);
      }
    };
    window.addEventListener("hinoter:unauthorized", onUnauthorized);
    return () => window.removeEventListener("hinoter:unauthorized", onUnauthorized);
  }, [open, statusQuery]);

  const submit = useCallback(async () => {
    if (!value.trim()) {
      setError(tr("Informe a senha ou o token."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "password") {
        const { token } = await api.login(value);
        setAuthToken(token);
      } else {
        setAuthToken(value.trim());
      }
      // Valida o token antes de fechar a tela; mantém gravações locais em andamento.
      await api.settings();
      setOpen(false);
      setInterruptedUpload(false);
      setValue("");
      await queryClient.resetQueries();
    } catch (err: any) {
      setError(err?.message || "Falha na autenticação.");
    } finally {
      setBusy(false);
    }
  }, [mode, value, queryClient]);

  if (!open) return null;

  const isPassword = mode === "password";
  let serverAddress = window.location.origin;
  try {
    serverAddress = new URL(resolveApiBase(), window.location.href).origin;
  } catch {
    // A malformed override should never keep the sign-in form from opening.
  }

  return (
    <div className="app-modal-overlay fixed inset-0 z-[100000] flex items-center justify-center">
      <div className="absolute inset-0 bg-night/60" aria-hidden="true" />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={tr("Acesso protegido")}
        ref={panelRef}
        className="app-modal-frame relative w-full max-w-sm overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-depth sm:p-6"
      >
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent text-white">
            {isPassword ? <Lock className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
          </span>
          <div>
            <h2 className="font-serif text-lg font-bold text-ink">
              {isPassword ? tr("Senha de acesso") : tr("Token de acesso")}
            </h2>
            <p className="text-[11px] text-ink-faint">
              {isPassword
                ? tr("Este servidor está protegido por senha.")
                : tr("Este servidor exige um token de API.")}
            </p>
          </div>
        </div>

        {serverAddress && <p className="mb-3 break-all text-xs text-ink-soft">{tr("Servidor {0}", { 0: serverAddress })}</p>}
        {interruptedUpload && (
          <p className="mb-3 rounded-xl border border-accent-line bg-accent-soft p-3 text-xs text-ink">
            {tr("O envio foi interrompido. Entre para voltar à sessão e tentar enviar novamente.")}
          </p>
        )}

        <label htmlFor="auth-credential" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
          {isPassword ? tr("Senha") : "Token"}
        </label>
        <input
          id="auth-credential"
          type="password"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          placeholder={isPassword ? tr("Sua senha") : tr("Token de acesso")}
          className="w-full rounded-xl border border-line bg-surface2 px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
        />

        {error && (
          <p role="alert" className="mt-2 text-[12px] text-danger-fg">
            {error}
          </p>
        )}

        <Button
          variant="primary"
          size="md"
          className="mt-4 w-full justify-center"
          loading={busy}
          onClick={() => void submit()}
        >
          {!busy && <LogIn className="h-4 w-4 mr-1.5" />}
          {tr("Entrar")}
        </Button>

        <button
          type="button"
          onClick={() => {
            setMode(isPassword ? "token" : "password");
            setError(null);
            setValue(getAuthToken());
          }}
          className="mt-3 w-full text-center text-[11px] text-ink-faint hover:text-ink transition-colors"
        >
          {isPassword ? tr("Usar token de API") : tr("Usar senha")}
        </button>
      </section>
    </div>
  );
}
