import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const activeTraps: symbol[] = [];

/**
 * Prende o foco dentro de um modal/drawer, responde a Esc e ao Voltar do Android e devolve o foco
 * ao elemento anterior ao fechar. Use em containers com `role="dialog"`.
 */
export function useFocusTrap<T extends HTMLElement>(
  active: boolean,
  ref: RefObject<T | null>,
  onClose?: () => void,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) return;
    const panel = ref.current;
    if (!panel) return;
    const token = Symbol("focus-trap");
    activeTraps.push(token);

    const prevFocus = document.activeElement as HTMLElement | null;
    const initial =
      panel.querySelector<HTMLElement>("[data-autofocus]") ??
      panel.querySelector<HTMLElement>(FOCUSABLE) ??
      panel;
    initial.focus?.();

    const onBack = (event: Event) => {
      if (activeTraps[activeTraps.length - 1] !== token) return;
      event.preventDefault();
      onCloseRef.current?.();
    };

    const onKey = (e: KeyboardEvent) => {
      if (activeTraps[activeTraps.length - 1] !== token) return;
      if (e.key === "Escape") {
        onBack(e);
        e.stopImmediatePropagation();
        return;
      }
      if (e.key !== "Tab") return;
      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null && !el.matches(":disabled"),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey, true);
    window.addEventListener("hinoter:back", onBack);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("hinoter:back", onBack);
      const wasTop = activeTraps[activeTraps.length - 1] === token;
      const index = activeTraps.indexOf(token);
      if (index !== -1) activeTraps.splice(index, 1);
      if (wasTop && prevFocus?.isConnected && !prevFocus.matches(":disabled")) prevFocus.focus();
    };
  }, [active, ref]);
}
