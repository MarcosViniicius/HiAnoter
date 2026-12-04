import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { tr } from "@/lib/ui-language";
import { Button } from "./ui/button";

export function PermissionPrompt({ icon, title, description, confirmLabel, onConfirm, onClose }: {
  icon: ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(true, panel, onClose);

  return createPortal(
    <div className="app-modal-overlay fixed inset-0 z-[100] flex items-end justify-center sm:items-center">
      <div className="liquid-veil absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
        className="app-modal-frame liquid-permission relative w-full max-w-sm overflow-y-auto rounded-3xl border border-line bg-paper">
        <div className="space-y-3 p-5 sm:p-6">
          <span className="liquid-icon grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-ink" aria-hidden="true">
            {icon}
          </span>
          <h2 id={titleId} className="font-serif text-2xl font-semibold leading-tight tracking-tight text-ink">{title}</h2>
          <p id={descriptionId} className="text-sm leading-relaxed text-ink-soft">{description}</p>
        </div>
        <div className="flex flex-wrap-reverse gap-2 border-t border-line p-3 sm:flex-nowrap">
          <Button variant="ghost" className="min-h-11 flex-1 px-3" onClick={onClose} data-autofocus>
            {tr("Agora não")}
          </Button>
          <Button className="min-h-11 flex-1 px-3" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
