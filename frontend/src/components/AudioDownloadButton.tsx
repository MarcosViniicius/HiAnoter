import { tr, useUiLanguage } from "@/lib/ui-language";
import { useState } from "react";
import { Download } from "lucide-react";
import { api } from "@/lib/api";
import { isNativeApp, saveAudioDownloadNative } from "@/lib/platform";
import { buttonVariants, Button } from "./ui/button";
import { useToast } from "./ui/toast";

export function AudioDownloadButton({ recordingId }: { recordingId: string }) {
  useUiLanguage();
  const [pending, setPending] = useState(false);
  const toast = useToast();
  const url = api.audioDownloadUrl(recordingId);
  const label = tr("Baixar gravação");

  if (!isNativeApp()) return (
    <a className={buttonVariants({ variant: "surface", size: "sm" })} href={url} download>
      <Download className="h-4 w-4" aria-hidden="true" /> {label}
    </a>
  );

  return (
    <Button size="sm" variant="surface" loading={pending} onClick={async () => {
      setPending(true);
      try {
        if ((await saveAudioDownloadNative(url)).saved) toast.success(tr("Gravação salva no aparelho."));
      } catch {
        toast.error(tr("Não foi possível baixar a gravação."));
      } finally {
        setPending(false);
      }
    }}>
      <Download className="h-4 w-4" aria-hidden="true" /> {label}
    </Button>
  );
}
