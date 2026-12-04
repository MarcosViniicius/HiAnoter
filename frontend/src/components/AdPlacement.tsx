import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useId, useRef, useState } from "react";
import { useSettings } from "@/hooks/useSettings";
import { prepareAdMob, retryAdMob, trackAdPlacement, useAdMobStatus } from "@/lib/admob";

export function AdPlacement({ placement }: { placement: "home" | "library" }) {
  useUiLanguage();
  const adStatus = useAdMobStatus();
  const { data } = useSettings();
  const preview = import.meta.env.VITE_ADS_PREVIEW === "true";
  const nativeBanner = adStatus[placement];
  const [height, setHeight] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (preview) return;
    void prepareAdMob()?.catch(() => {});
  }, [preview]);

  useEffect(() => {
    if (!preview && nativeBanner && bannerRef.current) return trackAdPlacement(bannerRef.current, id, placement, setHeight);
  }, [preview, nativeBanner, id, placement]);

  const showBlockedNotice =
    !preview &&
    placement === "home" &&
    data?.sponsored_available &&
    adStatus.supported &&
    !adStatus.working &&
    (adStatus.reason === "failed" || adStatus.reason === "consent_required");

  return (
    <aside
      data-ad-placement={placement}
      aria-label={preview || height > 0 || showBlockedNotice ? tr("Publicidade") : undefined}
      hidden={!preview && !nativeBanner && !showBlockedNotice}
      className={
        preview
          ? "mx-4 rounded-lg border border-line bg-surface px-3 py-2 text-ink-soft"
          : showBlockedNotice
            ? "mx-3 my-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-ink"
            : height > 0
              ? "relative mx-3 my-2"
              : "relative mx-3 h-0"
      }
    >
      {preview && (
        <div className="flex min-h-[50px] flex-col items-center justify-center gap-1 text-center">
          <span className="text-xs font-medium">{tr("Publicidade")}</span>
          <span className="text-[11px]">{tr("Prévia de posicionamento")}</span>
        </div>
      )}
      {showBlockedNotice && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="leading-snug text-ink-soft">
            {adStatus.reason === "consent_required"
              ? tr("Autorize os anúncios em Configurações → Opções de publicidade para liberar a API do HiAnoter.")
              : tr("Anúncios indisponíveis. A API do HiAnoter só libera transcrição e IA com os anúncios ativos.")}
          </p>
          <button
            type="button"
            disabled={retrying}
            onClick={async () => {
              setRetrying(true);
              try {
                await retryAdMob();
              } finally {
                setRetrying(false);
              }
            }}
            className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-accent disabled:opacity-60"
          >
            {retrying ? tr("Verificando…") : tr("Tentar novamente")}
          </button>
        </div>
      )}
      {nativeBanner && (
        <div
          ref={bannerRef}
          className={height === 0 ? "absolute inset-x-0 -top-0.5" : "w-full"}
          style={{ height: height || 2 }}
          aria-hidden="true"
        />
      )}
    </aside>
  );
}
