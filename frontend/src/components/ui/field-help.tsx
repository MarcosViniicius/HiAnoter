import { useId, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { HelpCircle } from "lucide-react";
import { useFieldHelp } from "@/hooks/useFieldHelp";
import { tr } from "@/lib/ui-language";
import { cn } from "@/lib/utils";

export function FieldHelp({ k, className }: { k: string; className?: string }) {
  const { field, active, setActive } = useFieldHelp(k);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLSpanElement>(null);
  const open = active?.id === id && Boolean(field);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const popup = popupRef.current;
    if (!open || !trigger || !popup) return;
    const viewport = window.visualViewport;
    const close = () => setActive(current => current?.id === id ? null : current);
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? document.documentElement.clientWidth);
      const bottom = top + (viewport?.height ?? window.innerHeight);
      if (rect.bottom <= top || rect.top >= bottom || !trigger.getClientRects().length) {
        close();
        return;
      }
      const width = Math.max(0, Math.min(272, right - left - 16));
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(left + 8, Math.min(rect.left + (rect.width - width) / 2, right - width - 8))}px`;
      const height = popup.scrollHeight + 2;
      const above = Math.max(0, rect.top - top - 8);
      const below = Math.max(0, bottom - rect.bottom - 8);
      const opensAbove = below < height && above > below;
      const maxHeight = opensAbove ? above : below;
      popup.style.maxHeight = `${maxHeight}px`;
      popup.style.top = `${opensAbove ? rect.top - Math.min(height, maxHeight) : rect.bottom}px`;
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !trigger.contains(event.target) && !popup.contains(event.target)) close();
    };
    const dismiss = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss(event);
    };
    position();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("hinoter:back", dismiss, true);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    viewport?.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("hinoter:back", dismiss, true);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      viewport?.removeEventListener("resize", position);
    };
  }, [field?.help, id, open, setActive]);

  if (!field) return null;

  const showPreview = () => setActive(current => current?.id === id ? current : { id, pinned: false });
  const hidePreview = (event: ReactPointerEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && (triggerRef.current?.contains(next) || popupRef.current?.contains(next))) return;
    if (document.activeElement === triggerRef.current) return;
    setActive(current => current?.id === id && !current.pinned ? null : current);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={tr("Ajuda sobre {0}", { 0: tr(field.label) })}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) showPreview(); }}
        onPointerEnter={event => { if (event.pointerType === "mouse") showPreview(); }}
        onPointerLeave={hidePreview}
        onClick={() => {
          setActive(current => current?.id === id && current.pinned ? null : { id, pinned: true });
        }}
        className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-full align-middle text-ink-faint transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50", className)}
      >
        <HelpCircle className="size-3.5" aria-hidden="true" />
      </button>
      {open && createPortal(
        <span
          ref={popupRef}
          id={id}
          role="tooltip"
          onPointerLeave={hidePreview}
          className="fixed z-[80] block overflow-auto overscroll-contain rounded-xl border border-line bg-paper p-3 text-left font-sans text-xs font-normal normal-case leading-relaxed tracking-normal text-ink shadow-depth [overflow-wrap:anywhere]"
        >
          {field.help}
        </span>,
        document.body,
      )}
    </>
  );
}
