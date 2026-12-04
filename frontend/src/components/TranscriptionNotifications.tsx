import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useRef, useState } from "react";
import { Bell, BellOff, Check } from "lucide-react";
import { Button } from "./ui/button";
import { isNativeApp, platformNotifications } from "@/lib/platform";
import { PermissionPrompt } from "./PermissionPrompt";
import { useToast } from "./ui/toast";

const NATIVE_DESCRIPTION = "Receba avisos de progresso e resultado quando a transcrição roda neste aparelho.";
const WEB_DESCRIPTION = "Receba um aviso de conclusão ou falha ao usar outra aba. Mantenha a aba do HiAnoter aberta para receber o aviso.";
const STARTUP_PERMISSION_KEY = "hianoter_notification_intro_seen";

export function StartupNotifications({ ready }: { ready: boolean }) {
  useUiLanguage();
  const [offer, setOffer] = useState(false);
  const dismissed = useRef(false);
  const toast = useToast();

  useEffect(() => {
    if (!ready || dismissed.current || !isNativeApp()) return;
    try {
      if (localStorage.getItem(STARTUP_PERMISSION_KEY)) return;
    } catch { /* The prompt still works for the current session. */ }
    let active = true;
    const timer = window.setTimeout(() => {
      void platformNotifications.getPermission().then((permission) => {
        if (active && permission === "prompt") setOffer(true);
      }).catch(() => {});
    }, 600);
    return () => { active = false; window.clearTimeout(timer); };
  }, [ready]);

  if (!ready || !offer) return null;
  const dismiss = () => {
    dismissed.current = true;
    setOffer(false);
    try { localStorage.setItem(STARTUP_PERMISSION_KEY, "true"); } catch { /* optional persistence */ }
  };

  return <PermissionPrompt icon={<Bell className="size-6" />} title={tr("Ativar notificações")}
    description={tr(NATIVE_DESCRIPTION)} confirmLabel={tr("Permitir notificações")}
    onClose={dismiss} onConfirm={() => {
      dismiss();
      void platformNotifications.requestPermission().catch(() => {
        toast.error(tr("Não foi possível acessar a permissão de notificações."));
      });
    }} />;
}

export function TranscriptionNotifications() {
  useUiLanguage();
  const native = isNativeApp();
  const [permission, setPermission] = useState<string>("default");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const status = await platformNotifications.getPermission();
        if (active) setPermission(status);
      } catch {
        if (active) setPermission("unsupported");
      }
    };
    void check();
    window.addEventListener("focus", check);
    return () => { active = false; window.removeEventListener("focus", check); };
  }, [native]);

  if (permission === "unsupported") return null;
  const granted = permission === "granted";
  const denied = permission === "denied";
  const description = tr(native ? NATIVE_DESCRIPTION : WEB_DESCRIPTION);

  const enable = async () => {
    setPending(true);
    setError(false);
    try {
      setPermission(await platformNotifications.requestPermission());
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="liquid-surface rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="liquid-icon grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
          {denied ? <BellOff className="size-5" aria-hidden="true" /> : <Bell className="size-5" aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-[1_0_11rem] space-y-1">
          <h3 className="text-sm font-semibold text-ink">{tr("Notificações de transcrição")}</h3>
          <p className="text-xs leading-relaxed text-ink-soft">
            {denied ? tr("Permita notificações nas configurações do dispositivo ou do site.") : description}
          </p>
        </div>
        {granted && <p role="status" className="inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold text-accent-ink">
          <Check className="size-4" aria-hidden="true" />{tr("Notificações permitidas")}
        </p>}
        {!granted && !denied && (
          <Button variant="surface" size="sm" className="min-h-11" onClick={() => setPromptOpen(true)} loading={pending}>
            {tr("Permitir notificações")}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-danger-fg">{tr("Não foi possível acessar a permissão de notificações.")}</p>}
      {promptOpen && <PermissionPrompt icon={<Bell className="size-6" />} title={tr("Ativar notificações")}
        description={description} confirmLabel={tr("Permitir notificações")}
        onClose={() => setPromptOpen(false)} onConfirm={() => { setPromptOpen(false); void enable(); }} />}
    </section>
  );
}
