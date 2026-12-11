/**
 * Exportação de arquivos no app nativo (Android).
 *
 * No navegador, downloads usam <a download>. No WebView do Android isso não
 * funciona, então escrevemos o arquivo no cache do app e abrimos a folha de
 * compartilhamento do sistema (salvar em Downloads, enviar por WhatsApp etc.).
 */

import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Browser } from "@capacitor/browser";
import { getAuthToken } from "@/lib/api";
import { isNativeApp } from "@/lib/native";

/** Extrai um nome de arquivo plausível a partir da URL. */
export function filenameFromUrl(url: string, fallback = "hianoter_export"): string {
  try {
    const clean = url.split(/[?#]/)[0];
    const last = decodeURIComponent(clean.split("/").filter(Boolean).pop() || "");
    if (last && last.includes(".")) return last;
    return fallback;
  } catch {
    return fallback;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Falha ao ler o arquivo."));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : "");
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Baixa uma URL (com token, se aplicável), salva no cache do app e abre o
 * compartilhamento nativo. Retorna o URI do arquivo salvo.
 */
export async function saveUrlToDevice(url: string, filename?: string): Promise<string> {
  const headers: Record<string, string> = {};
  const token = getAuthToken();
  if (token) headers["X-Auth-Token"] = token;
  const resp = await fetch(url, { headers });
  if (!resp.ok) {
    throw new Error(`Falha ao baixar o arquivo (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  const name = filename || filenameFromUrl(url);
  return saveBlobToDevice(blob, name);
}

/** Salva um Blob no cache do app e abre o compartilhamento nativo. */
export async function saveBlobToDevice(blob: Blob, filename: string): Promise<string> {
  return writeCachedFile(blob, `hianoter-exports/${safeExportName(filename)}`);
}

export function safeExportName(name: string): string {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim().replace(/^\.+|[. ]+$/g, "") || "hianoter";
}

async function writeCachedFile(blob: Blob, path: string): Promise<string> {
  const data = await blobToBase64(blob);
  const written = await Filesystem.writeFile({
    path,
    data,
    directory: Directory.Cache,
    recursive: true,
  });
  return written.uri;
}

export async function withStagedExport<T>(blob: Blob, filename: string, save: (uri: string) => Promise<T>): Promise<T> {
  const directory = `hianoter-save/${crypto.randomUUID()}`;
  try {
    return await save(await writeCachedFile(blob, `${directory}/${safeExportName(filename)}`));
  } finally {
    await Filesystem.rmdir({ path: directory, directory: Directory.Cache, recursive: true }).catch(() => undefined);
  }
}

/** Abre a folha de compartilhamento para um arquivo já salvo no cache. */
export async function shareFile(uri: string, title?: string): Promise<void> {
  await Share.share({
    title: title,
    files: [uri],
    dialogTitle: title,
  });
}

/** Salva + compartilha em uma única chamada (fluxo padrão dos downloads). */
export async function downloadAndShare(url: string, filename?: string): Promise<void> {
  const uri = await saveUrlToDevice(url, filename);
  await shareFile(uri, filename || filenameFromUrl(url));
}

/** Abre uma URL externa no navegador do sistema (Custom Tab). */
export async function openExternal(url: string): Promise<void> {
  await Browser.open({ url });
}

/**
 * Instala o interceptador global de cliques para o app nativo:
 * - <a download> ou blob: -> baixa e compartilha via sistema;
 * - demais links http(s) -> abre no navegador externo.
 */
export function installNativeLinkHandler(): void {
  if (!isNativeApp()) return;

  document.addEventListener(
    "click",
    (ev) => {
      if (ev.defaultPrevented) return;
      const target = ev.target as HTMLElement | null;
      const anchor = target?.closest?.("a") as HTMLAnchorElement | null;
      if (!anchor) return;

      const rawHref = anchor.getAttribute("href") || "";
      if (!rawHref || rawHref.startsWith("#")) return;

      const absolute = anchor.href || rawHref;
      const isBlob = absolute.startsWith("blob:");
      const isHttp = /^https?:/i.test(absolute);
      if (!isBlob && !isHttp) return;

      const downloadName = anchor.getAttribute("download") || filenameFromUrl(absolute);
      const isDownload = anchor.hasAttribute("download") || isBlob;

      ev.preventDefault();

      if (isDownload) {
        if (isBlob) {
          fetch(absolute)
            .then((r) => r.blob())
            .then(async (blob) => {
              const uri = await saveBlobToDevice(blob, downloadName);
              await shareFile(uri, downloadName);
            })
            .catch((err) => console.warn("[native] falha ao exportar arquivo:", err));
        } else {
          downloadAndShare(absolute, downloadName).catch((err) =>
            console.warn("[native] falha ao exportar arquivo:", err),
          );
        }
        return;
      }

      // Navegação externa (Notion, docs, páginas de assets) -> navegador do sistema.
      openExternal(absolute).catch((err) => console.warn("[native] falha ao abrir link:", err));
    },
    true,
  );
}
