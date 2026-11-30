import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle } from "lucide-react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { Button } from "./button";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  /** Se definido, o usuário precisa digitar exatamente este texto para confirmar. */
  requireText?: string;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/** Substitui window.confirm por um diálogo tematizado, acessível e assíncrono. */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used within a ConfirmProvider");
  return ctx;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ options: ConfirmOptions; resolve: (v: boolean) => void } | null>(null);
  const [typed, setTyped] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      setTyped("");
      setState({ options, resolve });
    });
  }, []);

  const close = useCallback((value: boolean) => {
    setState((prev) => {
      prev?.resolve(value);
      return null;
    });
  }, []);

  const options = state?.options;

  useFocusTrap(Boolean(state), panelRef, () => close(false));

  const canConfirm = !options?.requireText || typed === options.requireText;
  const isDanger = (options?.tone ?? "default") === "danger";

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && options && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-night/50 backdrop-blur-sm animate-fade-in"
            onClick={() => close(false)}
            aria-hidden="true"
          />
          <div
            ref={panelRef}
            tabIndex={-1}
            role="alertdialog"
            aria-modal="true"
            aria-label={options.title}
            className="relative w-full max-w-md rounded-3xl border border-line bg-surface p-5 sm:p-6 shadow-depth outline-none animate-scale-in"
          >
            <div className="flex items-start gap-3">
              {isDanger && (
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-danger-fg/10 text-danger-fg">
                  <AlertTriangle className="h-4 w-4" />
                </span>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <h2 className="font-serif text-base sm:text-lg font-bold text-ink">{options.title}</h2>
                {options.description && (
                  <p className="text-xs sm:text-[13px] leading-relaxed text-ink-soft">{options.description}</p>
                )}
              </div>
            </div>

            {options.requireText && (
              <div className="mt-4 space-y-1.5">
                <label className="text-[11px] text-ink-soft">
                  Digite <span className="font-mono font-bold text-ink">{options.requireText}</span> para confirmar:
                </label>
                <input
                  type="text"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  className="w-full rounded-xl border border-line bg-surface2 px-3 py-2 text-sm font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                  placeholder={options.requireText}
                />
              </div>
            )}

            <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <Button variant="surface" size="sm" onClick={() => close(false)}>
                {options.cancelLabel || "Cancelar"}
              </Button>
              <Button
                variant={isDanger ? "danger" : "primary"}
                size="sm"
                disabled={!canConfirm}
                onClick={() => close(true)}
                className="justify-center"
              >
                {options.confirmLabel || "Confirmar"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
