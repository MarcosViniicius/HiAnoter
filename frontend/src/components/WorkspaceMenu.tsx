import { useRef } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Home, LibraryBig, Moon, Plus, Settings, Sun, X } from "lucide-react";
import { Logomark } from "@/components/Logo";
import { useTheme } from "@/context/ThemeContext";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { APP_VERSION } from "@/lib/platform";
import { tr, useUiLanguage } from "@/lib/ui-language";
import { cn } from "@/lib/utils";

export function WorkspaceMenu({
  currentPage,
  onClose,
  onHome,
  onLibrary,
  onNewSession,
  onSettings,
}: {
  currentPage?: "home" | "library";
  onClose: () => void;
  onHome: () => void;
  onLibrary: () => void;
  onNewSession: () => void;
  onSettings: () => void;
}) {
  useUiLanguage();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, panelRef, onClose);
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const ThemeIcon = dark ? Moon : Sun;
  const destinations = [
    { id: "home", label: tr("Início"), Icon: Home, action: onHome },
    { id: "library", label: tr("Biblioteca"), Icon: LibraryBig, action: onLibrary },
    { id: "settings", label: tr("Configurações"), Icon: Settings, action: onSettings },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[55] flex">
      <div className="liquid-veil absolute inset-0" aria-hidden="true" onClick={onClose} />
      <div
        id="app-menu"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={tr("Menu principal")}
        className="workspace-menu relative flex w-80 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto overscroll-contain rounded-3xl border border-line bg-surface"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex min-w-0 items-center gap-3">
            <Logomark className="size-10 shrink-0" />
            <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">HiAnoter</h2>
          </div>
          <button
            type="button"
            data-autofocus
            aria-label={tr("Fechar menu")}
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-soft hover:bg-surface2 hover:text-ink"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>

        <div className="space-y-5 p-4">
          <button
            type="button"
            onClick={onNewSession}
            className="liquid-control flex min-h-12 w-full items-center gap-3 rounded-full bg-accent px-3.5 text-left text-sm font-semibold text-white hover:bg-accent-deep"
          >
            <Plus className="size-5" aria-hidden="true" />
            {tr("Nova sessão")}
          </button>

          <nav aria-label={tr("Menu principal")} className="space-y-1.5">
            {destinations.map(({ id, label, Icon, action }) => (
              <button
                key={id}
                type="button"
                onClick={action}
                aria-current={currentPage === id ? "page" : undefined}
                className={cn(
                  "liquid-control flex min-h-12 w-full items-center gap-3 rounded-xl px-3.5 text-left text-sm font-semibold",
                  currentPage === id ? "liquid-icon bg-accent-soft text-accent-ink" : "text-ink hover:bg-surface2",
                )}
              >
                <Icon className="size-5 shrink-0 text-accent-ink" aria-hidden="true" />
                <span className="flex-1">{label}</span>
                <ChevronRight className="size-4 text-ink-soft" aria-hidden="true" />
              </button>
            ))}
          </nav>
        </div>

        <footer className="mt-auto border-t border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            role="switch"
            aria-label={tr("Tema escuro")}
            aria-checked={dark}
            onClick={() => setTheme(dark ? "light" : "dark")}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-ink hover:bg-surface2"
          >
            <ThemeIcon className="size-5 text-accent-ink" aria-hidden="true" />
            <span className="flex-1">{tr("Tema escuro")}</span>
            <span
              aria-hidden="true"
              className={cn(
                "flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors",
                dark ? "border-accent bg-accent" : "border-line bg-subtle",
              )}
            >
              <span className={cn("size-[18px] rounded-full transition-[transform,background-color] duration-200", dark ? "translate-x-5 bg-white" : "bg-ink-soft")} />
            </span>
          </button>
          <p className="mt-1 px-3 font-mono text-xs text-ink-soft">
            {tr("Versão")} {APP_VERSION}
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
