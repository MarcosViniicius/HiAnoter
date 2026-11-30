import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { Button } from "./ui/button";

interface TourStep {
  target: string;
  title: string;
  description: string;
}

/** Passos do tour guiado (spotlight). Alvos ausentes são pulados automaticamente. */
export const TOUR_STEPS: TourStep[] = [
  {
    target: '[data-tour="upload"]',
    title: "Importe um áudio ou vídeo",
    description: "Comece por aqui: MP3, M4A, WAV, MP4… O arquivo é transcrito automaticamente.",
  },
  {
    target: '[data-tour="record"]',
    title: "Ou grave ao vivo",
    description: "Grave pelo microfone — inclusive do celular, pela rede local — com notas durante a gravação.",
  },
  {
    target: '[data-tour="materials"]',
    title: "Estude por documentos",
    description: "Crie uma sessão sem áudio a partir de PDFs, slides, imagens e notas.",
  },
  {
    target: '[data-tour="sidebar"]',
    title: "Sua biblioteca",
    description: "Todas as gravações ficam nesta barra, com busca por título, transcrição e resumo.",
  },
  {
    target: '[data-tour="settings"]',
    title: "Configurações",
    description: "Aqui você ajusta IA, transcrição, segurança e armazenamento. Use “Testar configuração” para validar tudo.",
  },
];

export function GuidedTour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const step = TOUR_STEPS[index];

  // Localiza o alvo, rola até ele e acompanha posição
  useEffect(() => {
    if (!open) return;
    const el = step ? document.querySelector<HTMLElement>(step.target) : null;
    if (!step) {
      onClose();
      return;
    }
    if (!el) {
      if (index < TOUR_STEPS.length - 1) setIndex((i) => i + 1);
      else onClose();
      return;
    }
    el.scrollIntoView({ block: "center", behavior: "smooth" });

    const update = () => {
      const r = el.getBoundingClientRect();
      const pad = 8;
      setBox({ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
    };
    update();
    const t = window.setTimeout(update, 400); // depois do scroll suave
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, index, step, onClose]);

  // Teclado
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, TOUR_STEPS.length - 1));
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Foco no cartão ao abrir/trocar de passo
  useLayoutEffect(() => {
    if (open) cardRef.current?.focus?.();
  }, [open, index]);

  if (!open || !step) return null;

  const CARD_W = 320;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;

  let cardTop = vh / 2 - 90;
  let cardLeft = (vw - CARD_W) / 2;
  if (box) {
    const below = box.top + box.height + 12;
    cardTop = below + 190 < vh ? below : Math.max(12, box.top - 200);
    cardLeft = Math.min(Math.max(12, box.left + box.width / 2 - CARD_W / 2), vw - CARD_W - 12);
  }

  const isLast = index === TOUR_STEPS.length - 1;

  return createPortal(
    <div className="fixed inset-0 z-[9998]" aria-live="polite">
      {/* Spotlight (não bloqueia cliques) */}
      {box ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-2xl ring-2 ring-accent transition-all duration-300"
          style={{
            top: box.top,
            left: box.left,
            width: box.width,
            height: box.height,
            boxShadow: "0 0 0 9999px rgba(15, 13, 10, 0.62)",
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-night/60" />
      )}

      {/* Cartão do passo */}
      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="false"
        aria-label={`Tour: ${step.title}`}
        className="fixed w-80 max-w-[calc(100vw-24px)] rounded-2xl border border-line bg-surface p-4 shadow-depth outline-none animate-scale-in"
        style={{ top: cardTop, left: cardLeft, width: CARD_W }}
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <span className="rounded-md bg-accent/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-accent">
            Passo {index + 1} de {TOUR_STEPS.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar tour"
            className="rounded-lg p-1 text-ink-faint transition-colors hover:bg-subtle hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <h3 className="font-serif text-base font-bold text-ink">{step.title}</h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-ink-soft">{step.description}</p>

        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] text-ink-faint transition-colors hover:text-ink"
          >
            Pular tour
          </button>
          <div className="flex items-center gap-1.5">
            {index > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setIndex((i) => Math.max(0, i - 1))}>
                <ArrowLeft className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => (isLast ? onClose() : setIndex((i) => Math.min(i + 1, TOUR_STEPS.length - 1)))}
            >
              {isLast ? "Concluir" : "Próximo"}
              {!isLast && <ArrowRight className="ml-1.5 h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
