import { getUiLanguage } from "./ui-language";

export function formatDuration(seconds: number): string {
  if (seconds == null || Number.isNaN(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatTimestamp(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  try {
    let dateStr = iso;
    if (typeof iso === "string") {
      const trimmed = iso.trim();
      if (!trimmed) return "—";
      // Se não possui indicador de timezone (Z ou +/-HH:MM), trata como UTC adicionando Z
      if (!trimmed.endsWith("Z") && !/[+-]\d{2}(:\d{2})?$/.test(trimmed)) {
        dateStr = `${trimmed}Z`;
      } else {
        dateStr = trimmed;
      }
    }
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString(getUiLanguage(), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export function formatCost(usd?: number | null): string | null {
  if (usd == null) return null;
  if (usd === 0 && getUiLanguage() === "pt-BR") return "US$ 0,00";
  return usd.toLocaleString(getUiLanguage(), {
    style: "currency",
    currency: "USD",
    maximumSignificantDigits: 3,
  });
}

export function formatBytes(bytes: number): string {
  if (bytes == null || Number.isNaN(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatTotalTime(totalSeconds: number): string {
  if (!totalSeconds || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0 min";
  const mins = Math.round(totalSeconds / 60);
  if (mins < 1) return "< 1 min";
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

/** Strips Markdown syntax from summary_preview so home cards show clean editorial prose. */
export function stripMarkdownPreview(raw?: string | null): string {
  if (!raw) return "";
  // Prefer the executive summary line after "> **Em resumo:**" if present
  const summaryMatch = raw.match(/>\s*\*{0,2}\s*Em resumo:?\s*\*{0,2}\s*(.+)/i);
  const source = summaryMatch?.[1] ? summaryMatch[1] : raw;

  return source
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/^\s*Em resumo:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}
