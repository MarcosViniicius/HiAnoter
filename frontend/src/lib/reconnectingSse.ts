/**
 * EventSource com reconexão e backoff exponencial.
 *
 * O EventSource nativo reconecta sozinho, mas sem backoff controlado e sem
 * sinalizar o estado — em queda longa de rede/restart do backend a UI ficava
 * congelada. Aqui fechamos e reconectamos manualmente, expondo o estado.
 */

export type SseState = "connecting" | "open" | "closed";

export interface ReconnectingSseOptions {
  url: string | (() => string);
  events: string[];
  onEvent: (eventType: string, rawData: string) => void;
  onStateChange?: (state: SseState) => void;
  maxDelayMs?: number;
}

export function createReconnectingSse(options: ReconnectingSseOptions): () => void {
  const { url, events, onEvent, onStateChange, maxDelayMs = 15_000 } = options;
  let closed = false;
  let source: EventSource | null = null;
  let timer: number | null = null;
  let attempt = 0;

  const connect = () => {
    if (closed) return;
    onStateChange?.("connecting");

    let es: EventSource;
    try {
      es = new EventSource(typeof url === "function" ? url() : url);
    } catch {
      onStateChange?.("closed");
      scheduleReconnect();
      return;
    }
    source = es;

    es.onopen = () => {
      if (closed || source !== es) return;
      attempt = 0;
      onStateChange?.("open");
    };

    for (const eventType of events) {
      es.addEventListener(eventType, (e) => {
        if (!closed && source === es) onEvent(eventType, (e as MessageEvent).data);
      });
    }

    es.onerror = (event) => {
      // "error" também é um evento da aplicação; só falhas de transporte reconectam.
      if (closed || source !== es || "data" in event) return;
      onStateChange?.("closed");
      try {
        es.close();
      } catch {
        /* ignore */
      }
      if (source === es) source = null;
      scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (closed) return;
    attempt += 1;
    const delay = Math.min(maxDelayMs, 1000 * 2 ** Math.min(attempt - 1, 4));
    if (timer != null) window.clearTimeout(timer);
    timer = window.setTimeout(connect, delay);
  };

  const reconnect = () => {
    if (closed) return;
    if (timer != null) window.clearTimeout(timer);
    source?.close();
    source = null;
    attempt = 0;
    connect();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") reconnect();
  };
  window.addEventListener("online", reconnect);
  window.addEventListener("hinoter:auth-changed", reconnect);
  window.addEventListener("hinoter:server-changed", reconnect);
  document.addEventListener("visibilitychange", onVisible);
  connect();

  return () => {
    closed = true;
    window.removeEventListener("online", reconnect);
    window.removeEventListener("hinoter:auth-changed", reconnect);
    window.removeEventListener("hinoter:server-changed", reconnect);
    document.removeEventListener("visibilitychange", onVisible);
    if (timer != null) window.clearTimeout(timer);
    try {
      source?.close();
    } catch {
      /* ignore */
    }
    source = null;
  };
}
