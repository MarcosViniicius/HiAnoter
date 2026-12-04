import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { isNativeApp, platformNotifications } from "@/lib/platform";

export function TranscriptionNotifications() {
  useUiLanguage();
  const native = isNativeApp();
  const [permission, setPermission] = useState<string>("default");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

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
    <section className="space-y-2 rounded-2xl border border-line bg-surface p-4">
      <h3 className="text-sm font-semibold text-ink">{tr("Notificações de transcrição")}</h3>
      <p className="text-sm text-ink-soft">
        {permission === "denied"
          ? tr("Permita notificações nas configurações do dispositivo ou do site.")
          : native
            ? tr("Receba avisos de progresso e resultado quando a transcrição roda neste aparelho.")
            : tr("Receba um aviso de conclusão ou falha ao usar outra aba. Mantenha a aba do HiAnoter aberta para receber o aviso.")}
      </p>
      {permission === "granted"
        ? <p className="text-xs font-medium text-ink">{tr("Notificações permitidas")}</p>
        : <Button variant="surface" size="sm" onClick={() => void enable()} loading={pending}>{tr("Permitir notificações")}</Button>}
      {error && <p role="alert" className="text-xs text-danger-fg">{tr("Não foi possível acessar a permissão de notificações.")}</p>}
    </section>
  );
}
