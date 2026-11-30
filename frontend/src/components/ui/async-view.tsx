import { Suspense, type ReactNode } from "react";
import { ErrorBoundary } from "./error-boundary";
import { liveRecordingService } from "@/services/liveRecordingService";

export function AsyncView({ children, fallback, modal = false, active = true, onDismiss }: {
  children: ReactNode;
  fallback?: ReactNode;
  modal?: boolean;
  active?: boolean;
  onDismiss?: () => void;
}) {
  return (
    <ErrorBoundary fallbackTitle="Não foi possível abrir esta tela" modal={modal} active={active} onDismiss={onDismiss} canReload={liveRecordingService.getStatus() === "idle"}>
      <Suspense fallback={fallback ?? <p role="status" className="p-4 text-sm text-ink-soft">Carregando…</p>}>
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}
