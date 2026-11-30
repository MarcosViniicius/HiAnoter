import { Component, useRef, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "./button";
import { isAssetLoadError } from "@/lib/asset-errors";
import { useFocusTrap } from "@/hooks/useFocusTrap";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
  onReset?: () => void;
  modal?: boolean;
  active?: boolean;
  onDismiss?: () => void;
  canReload?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  public reset = () => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.modal && this.props.active === false) return null;
      const assetError = isAssetLoadError(this.state.error);
      const content = (
        <div className="rounded-2xl border border-danger-line bg-danger-bg/40 p-6 text-center shadow-soft animate-fade-in my-4">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-danger-bg text-danger-fg mb-3">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-danger-fg">
            {assetError ? "Não foi possível carregar esta tela" : this.props.fallbackTitle || "Ocorreu um erro ao exibir este conteúdo"}
          </h3>
          <p className="mt-1 text-xs text-ink-soft max-w-md mx-auto">
            {assetError ? "Esta aba pode estar usando uma versão anterior do aplicativo. Finalize seus envios ou gravações e carregue a versão atual para continuar." : this.props.fallbackMessage ||
              this.state.error?.message ||
              "Houve uma falha inesperada na renderização. Tente recarregar o componente."}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {this.props.onDismiss && <Button variant="ghost" size="sm" onClick={this.props.onDismiss}>Fechar aviso</Button>}
            <Button variant="surface" size="sm" disabled={assetError && this.props.canReload === false} onClick={assetError ? () => window.location.reload() : this.reset}>
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              {assetError ? "Carregar versão atual" : "Recarregar visualização"}
            </Button>
          </div>
        </div>
      );
      return this.props.modal ? <ErrorDialog onClose={this.props.onDismiss}>{content}</ErrorDialog> : content;
    }

    return this.props.children;
  }
}

function ErrorDialog({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useFocusTrap(true, ref, onClose);
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-night/50 p-4">
      <section ref={ref} role="alertdialog" aria-modal="true" aria-label="Falha ao abrir tela" className="w-full max-w-lg rounded-2xl bg-paper">
        {children}
      </section>
    </div>, document.body,
  );
}
