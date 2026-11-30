/**
 * Detecção e configuração do modo nativo (app Android via Capacitor).
 *
 * No app Android o HiAnoter roda de forma 100% unificada: o próprio aparelho
 * embarca o backend Python (Whisper local, banco, pipeline) e o frontend fala
 * com ele via `http://127.0.0.1:8765`. Usuários avançados ainda podem apontar
 * para um servidor HiAnoter na rede (modo PC/servidor) pelas Configurações.
 */

import { Capacitor } from "@capacitor/core";

/** Porta fixa do backend embarcado no app Android (precisa casar com android_boot.py). */
export const LOCAL_SERVER_PORT = 8765;
export const LOCAL_SERVER_URL = `http://127.0.0.1:${LOCAL_SERVER_PORT}`;

const SERVER_URL_KEY = "hinoter_server_url";

/** True quando o app está rodando dentro do shell nativo (Android). */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** URL de servidor customizada (modo PC/servidor). Vazio = backend embarcado. */
export function getServerUrlOverride(): string {
  try {
    return localStorage.getItem(SERVER_URL_KEY) || "";
  } catch {
    return "";
  }
}

export function setServerUrlOverride(url: string): void {
  try {
    const clean = normalizeServerUrl(url);
    if (clean) localStorage.setItem(SERVER_URL_KEY, clean);
    else localStorage.removeItem(SERVER_URL_KEY);
  } catch {
    /* ignore */
  }
}

/** Normaliza o que o usuário digitou: adiciona esquema, remove barras finais. */
export function normalizeServerUrl(raw: string): string {
  let url = (raw || "").trim();
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url.replace(/\/+$/, "");
}

/**
 * Base da API efetiva:
 * - app nativo  -> servidor customizado (se houver) ou backend embarcado local;
 * - web (build) -> VITE_API_BASE ou mesma origem (comportamento atual).
 */
export function resolveApiBase(): string {
  if (isNativeApp()) {
    return getServerUrlOverride() || LOCAL_SERVER_URL;
  }
  return (import.meta.env.VITE_API_BASE as string | undefined) ?? "";
}

/** True quando a API resolve para o backend embarcado no próprio aparelho. */
export function isEmbeddedServer(): boolean {
  return isNativeApp() && !getServerUrlOverride();
}

export async function probeHianoterServer(base: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(`${base}/api/health`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`O servidor respondeu com HTTP ${response.status}.`);
  const health = await response.json().catch(() => null);
  if (health?.status !== "ok" || typeof health.version !== "string" || !health.device) {
    throw new Error("O endereço não respondeu como um servidor HiAnoter.");
  }
}
