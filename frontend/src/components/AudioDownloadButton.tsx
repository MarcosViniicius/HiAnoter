import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { api } from "@/lib/api";
import { isNativeApp, saveAudioDownloadNative } from "@/lib/platform";
import { buttonVariants, Button } from "./ui/button";
import { useToast } from "./ui/toast";
import { Select } from "./ui/select";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import type { AudioDownloadFormat } from "@/types";

const formats: Record<AudioDownloadFormat, { label: string; description: string }> = {
  original: { label: "Original", description: "Baixa o original quando disponível. Caso contrário, baixa a cópia armazenada." },
  stored: { label: "Formato armazenado", description: "Baixa a cópia usada pelo app, sem conversão." },
  wav: { label: "WAV", description: "Áudio sem compressão, ideal para edição. O arquivo pode ser maior." },
  mp3: { label: "MP3", description: "Formato compacto e compatível com a maioria dos aparelhos." },
  flac: { label: "FLAC", description: "Compactação sem perda adicional de qualidade." },
  opus: { label: "Opus (.ogg)", description: "Formato leve, otimizado para voz." },
  m4a: { label: "M4A (AAC)", description: "Formato compacto para ouvir e compartilhar." },
};

export function AudioDownloadButton({ recordingId }: { recordingId: string }) {
  useUiLanguage();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState<AudioDownloadFormat>("original");
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const title = useId();
  const description = useId();
  const toast = useToast();
  const available = useQuery({ queryKey: ["audio-formats"], queryFn: api.audioFormats, staleTime: 60_000, enabled: open, retry: false });
  const options = (available.data?.download_formats ?? ["original"] as const)
    .filter((format) => Object.prototype.hasOwnProperty.call(formats, format));
  const format = options.includes(selected) ? selected : "original";
  const url = api.audioDownloadUrl(recordingId, format);
  const label = tr("Baixar gravação");
  const close = () => { if (!pending) setOpen(false); };
  useFocusTrap(open, panel, close);

  const saveNative = async () => {
    setError("");
    setPending(true);
    try {
      if ((await saveAudioDownloadNative(url)).saved) {
        toast.success(tr("Gravação salva no aparelho."));
        setOpen(false);
      }
    } catch {
      setError(tr("Não foi possível baixar a gravação."));
    } finally {
      setPending(false);
    }
  };

  return <>
    <Button size="sm" variant="surface" onClick={() => { setSelected("original"); setError(""); setOpen(true); }}>
      <Download className="h-4 w-4" aria-hidden="true" /> {label}
    </Button>
    {open && createPortal(
      <div className="app-modal-overlay fixed inset-0 z-[100] flex items-end justify-center sm:items-center">
        <div className="liquid-veil absolute inset-0" onClick={close} aria-hidden="true" />
        <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={title}
          className="app-modal-frame liquid-sheet relative w-full max-w-md space-y-4 overflow-y-auto rounded-3xl border border-line bg-paper p-4 shadow-depth sm:p-6">
          <h2 id={title} className="font-serif text-xl font-semibold text-ink">{label}</h2>
          <div className="space-y-1.5">
            <Select value={format} onChange={(value) => { setSelected(value); setError(""); }}
              ariaLabel={tr("Formato do download")} describedBy={description}
              options={options.map((item) => ({ value: item, label: tr(formats[item].label), description: tr(formats[item].description) }))}
              disabled={pending || available.isPending} />
            <p id={description} className="text-sm text-ink-soft">{tr(formats[format].description)}</p>
            {available.isPending && <p role="status" className="text-sm text-ink-soft">{tr("Buscando formatos…")}</p>}
            {error && <p role="alert" className="text-sm text-danger-fg">{error}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" className="min-h-11" onClick={close} disabled={pending}>{tr("Cancelar")}</Button>
            {isNativeApp() ?
              <Button className="min-h-11" onClick={() => void saveNative()} loading={pending}>{tr("Baixar")}</Button> :
              <a className={buttonVariants({ className: "min-h-11" })} href={url} download onClick={close}>{tr("Baixar")}</a>}
          </div>
        </div>
      </div>,
      document.body,
    )}
  </>;
}
