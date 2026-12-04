import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useState } from "react";
import { prepareAdMob, showAdPrivacyOptions, useAdMobStatus } from "@/lib/admob";
import { Button } from "./ui/button";

export function AdPrivacyOptions() {
  useUiLanguage();
  const { privacyRequired } = useAdMobStatus();
  const [error, setError] = useState(false);

  useEffect(() => {
    void prepareAdMob()?.catch(() => {});
  }, []);

  if (!privacyRequired) return null;
  return (
    <div>
      <Button variant="ghost" onClick={() => {
        setError(false);
        void showAdPrivacyOptions().catch(() => setError(true));
      }}>{tr("Opções de publicidade")}</Button>
      {error && <p role="alert" className="text-xs text-danger-fg">{tr("Não foi possível abrir as opções de publicidade.")}</p>}
    </div>
  );
}
