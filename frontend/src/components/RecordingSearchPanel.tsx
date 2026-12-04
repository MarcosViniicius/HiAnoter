import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Loader2, Play, Search } from "lucide-react";
import { api } from "@/lib/api";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/lib/utils";
import type { Recording } from "@/types";

interface SearchResult {
  source: string;
  label: string;
  text: string;
}

function parseTimestamp(label: string): number | null {
  const m = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]/.exec(label);
  if (!m) return null;
  const parts = m[1].split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] * 60 + parts[1];
}

/** Busca lexical (transcrição + documentos) com salto para o trecho do áudio. */
export function RecordingSearchPanel({ recording }: { recording: Recording }) {
  useUiLanguage();
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 300);
  const trimmed = debounced.trim();
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [recording.id]);

  const searchQuery = useQuery({
    queryKey: ["recording_search", recording.id, trimmed],
    queryFn: () => api.search(recording.id, trimmed),
    enabled: trimmed.length >= 2,
    staleTime: 20_000,
  });

  const results: SearchResult[] = useMemo(
    () => (searchQuery.data?.results ?? []) as SearchResult[],
    [searchQuery.data],
  );

  const seek = (label: string) => {
    const seconds = parseTimestamp(label);
    if (seconds == null) return;
    const audio = document.querySelector<HTMLAudioElement>(
      'audio[data-player="main-recording-player"]',
    );
    if (audio) {
      audio.currentTime = seconds;
      void audio.play().catch(() => undefined);
    }
  };

  return (
    <article className="min-w-0 space-y-4 rounded-2xl border border-line bg-surface p-3.5 sm:p-5">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-faint" />
        {searchQuery.isFetching && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-ink-faint" />
        )}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Buscar na transcrição e nos documentos…")}
          className="w-full rounded-xl border border-line bg-surface pl-9 pr-9 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
        />
      </div>

      {trimmed.length < 2 && (
        <p className="text-center py-8 text-xs text-ink-faint">
          {tr("Digite ao menos 2 caracteres. A busca cobre a transcrição inteira e os materiais anexados.")}
        </p>
      )}

      {trimmed.length >= 2 && !searchQuery.isLoading && results.length === 0 && !searchQuery.isFetching && (
        <p className="text-center py-8 text-xs text-ink-faint italic">
          {tr("Nada encontrado para “")}{trimmed}”.
        </p>
      )}

      {results.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-ink-faint">
            {searchQuery.data?.count ?? results.length}{" "}{tr("trecho(s) relevante(s)")}
          </p>
          {results.map((r, i) => {
            const seconds = parseTimestamp(r.label);
            const isTranscript = r.source === "transcrição" || seconds != null;
            return (
              <div
                key={i}
                className="rounded-xl border border-line bg-surface px-3 py-2.5 transition-colors hover:border-accent/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold",
                      isTranscript ? "bg-accent-soft text-accent-deep" : "bg-subtle text-ink-soft",
                    )}
                  >
                    {isTranscript ? <Play className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                    {r.label}
                  </span>
                  {isTranscript && seconds != null && (
                    <button
                      type="button"
                      onClick={() => seek(r.label)}
                      className="rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent hover:text-white transition-colors"
                    >
                      {tr("Ouvir trecho")}
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft break-words">
                  {r.text}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
