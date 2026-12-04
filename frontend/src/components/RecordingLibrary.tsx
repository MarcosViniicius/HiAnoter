import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, FileAudio, ListChecks, Loader2, Search, X } from "lucide-react";
import { AdPlacement } from "@/components/AdPlacement";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  RECORDINGS_PAGE_SIZE,
  useDeleteAllRecordings,
  useDeleteRecordings,
  useLoadMoreRecordings,
  useRecordings,
  useRecordingSearch,
} from "@/hooks/queries";
import { formatDate, formatDuration, stripMarkdownPreview } from "@/lib/format";
import { isActive } from "@/lib/status";
import { tr, useUiLanguage } from "@/lib/ui-language";
import { cn } from "@/lib/utils";
import type { Recording } from "@/types";

const emptyRecordings: Recording[] = [];
const filters = {
  ALL: () => true,
  COMPLETED: (rec: Recording) => rec.status === "COMPLETED",
  ACTIVE: (rec: Recording) => isActive(rec.status),
  FAILED: (rec: Recording) => rec.status === "FAILED",
  MATERIALS: (rec: Recording) => rec.execution_mode === "MATERIALS",
  DRAFT: (rec: Recording) => rec.status === "DRAFT",
};
export type LibraryFilter = keyof typeof filters;

const LIBRARY_STATE_KEY = "hianoter_library_state";

interface PersistedLibraryState {
  search: string;
  filter: LibraryFilter;
  scrollTop: number;
  lastSelectedId: string | null;
}

let memoryLibraryState: PersistedLibraryState = (() => {
  try {
    const raw = sessionStorage.getItem(LIBRARY_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedLibraryState>;
      const validFilter = parsed.filter && parsed.filter in filters ? parsed.filter : "ALL";
      return {
        search: typeof parsed.search === "string" ? parsed.search : "",
        filter: validFilter,
        scrollTop: typeof parsed.scrollTop === "number" ? parsed.scrollTop : 0,
        lastSelectedId: typeof parsed.lastSelectedId === "string" ? parsed.lastSelectedId : null,
      };
    }
  } catch {
    /* ignore */
  }
  return { search: "", filter: "ALL", scrollTop: 0, lastSelectedId: null };
})();

function persistLibraryState(patch: Partial<PersistedLibraryState>) {
  memoryLibraryState = { ...memoryLibraryState, ...patch };
  try {
    sessionStorage.setItem(LIBRARY_STATE_KEY, JSON.stringify(memoryLibraryState));
  } catch {
    /* ignore */
  }
}

export function getLibraryViewState(): PersistedLibraryState {
  return memoryLibraryState;
}

export function updateLibraryScroll(scrollTop: number) {
  persistLibraryState({ scrollTop });
}

export function presetLibraryFilter(filter: LibraryFilter) {
  persistLibraryState({ filter, search: "", scrollTop: 0, lastSelectedId: null });
}

export function RecordingLibrary({
  onSelect,
  showAdPlacement,
}: {
  onSelect: (id: string) => void;
  showAdPlacement: boolean;
}) {
  useUiLanguage();
  const queryClient = useQueryClient();
  const recordingsQuery = useRecordings();
  const recordings = recordingsQuery.data ?? emptyRecordings;
  const [search, setSearchState] = useState(() => memoryLibraryState.search);
  const [filter, setFilterState] = useState<LibraryFilter>(() => memoryLibraryState.filter);
  const [managing, setManaging] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const setSearch = (next: string) => {
    setSearchState(next);
    persistLibraryState({ search: next, scrollTop: 0 });
  };
  const setFilter = (next: LibraryFilter) => {
    setFilterState(next);
    persistLibraryState({ filter: next, scrollTop: 0 });
  };

  useEffect(() => {
    setSearchState(memoryLibraryState.search);
    setFilterState(memoryLibraryState.filter);
  }, []);
  const term = search.trim().toLowerCase();
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const searchResults = useRecordingSearch(debouncedSearch);
  const listQuery = term.length >= 2 && debouncedSearch.length >= 2 ? searchResults : recordingsQuery;
  const filtered = (listQuery.data ?? emptyRecordings).filter((rec) =>
    filters[filter](rec) && (term.length !== 1 ||
      [rec.title, rec.original_filename, rec.summary_preview].some((value) => value?.toLowerCase().includes(term))),
  );
  const confirm = useConfirm();
  const toast = useToast();
  const deleteSelected = useDeleteRecordings();
  const deleteAll = useDeleteAllRecordings();
  const loadMore = useLoadMoreRecordings();
  const deleting = deleteSelected.isPending || deleteAll.isPending;
  const countMayBePartial = recordings.length >= RECORDINGS_PAGE_SIZE && (loadMore.data?.length ?? RECORDINGS_PAGE_SIZE) >= RECORDINGS_PAGE_SIZE;
  const canLoadMore = !term && countMayBePartial;

  const stopManaging = () => {
    setManaging(false);
    setChecked(new Set());
  };

  const toggleChecked = (id: string) => {
    if (deleting) return;
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const remove = async (all: boolean) => {
    const ids = [...checked];
    if (!all && ids.length === 0) return;
    const ok = await confirm(all ? {
      title: tr("Excluir todas as gravações?"),
      description: tr("Apaga áudio e transcrição de tudo. Esta ação não pode ser desfeita."),
      tone: "danger",
      confirmLabel: tr("Excluir todas"),
      requireText: "EXCLUIR",
    } : {
      title: tr("Excluir {0} gravação(ões)?", { 0: ids.length }),
      description: tr("Apaga o áudio e a transcrição. Esta ação não pode ser desfeita."),
      tone: "danger",
      confirmLabel: tr("Excluir"),
    });
    if (!ok) return;
    try {
      if (all) await deleteAll.mutateAsync();
      else await deleteSelected.mutateAsync(ids);
      await queryClient.invalidateQueries({ queryKey: ["recordings_search"] });
      stopManaging();
    } catch {
      toast.error(tr("Falha ao excluir gravações."));
    }
  };

  return (
    <section aria-labelledby="library-title" className="space-y-5">
      <header className="liquid-surface liquid-library-heading rounded-3xl border border-line bg-surface">
        <h1 id="library-title" tabIndex={-1} className="flex items-center gap-3 rounded-sm font-serif text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          {tr("Biblioteca")}
          {recordings.length > 0 && (
            <span className="rounded-full bg-accent-soft px-2.5 py-1 font-sans text-xs font-semibold tabular-nums text-accent-ink">
              {countMayBePartial ? tr("{0} carregadas", { 0: recordings.length }) : recordings.length}
            </span>
          )}
        </h1>
        <p className="mt-2 text-sm text-ink-soft">{tr("Busque pelo título, pela transcrição ou pelo resumo.")}</p>
      </header>
      {showAdPlacement && !managing && <AdPlacement placement="library" />}

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
          <div className="liquid-surface flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-surface px-3.5 focus-within:outline focus-within:outline-2 focus-within:outline-accent/60">
            <Search className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={tr("Buscar gravações")}
              placeholder={tr("Buscar gravações…")}
              className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none"
            />
            {term && (
              <button type="button" aria-label={tr("Limpar busca")} onClick={() => setSearch("")} className="flex size-8 items-center justify-center text-ink-soft hover:text-ink">
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {recordings.length > 0 && (
            <button
              type="button"
              aria-label={tr("Gerenciar gravações")}
              aria-pressed={managing}
              title={tr("Gerenciar gravações")}
              disabled={deleting}
              onClick={() => managing ? stopManaging() : setManaging(true)}
              className={cn(
                "flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink-soft hover:bg-subtle hover:text-ink",
                managing && "border-accent-line bg-accent-soft text-accent-ink",
              )}
            >
              <ListChecks className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {recordings.length > 0 && (
          <Select<LibraryFilter>
            ariaLabel={tr("Filtrar gravações")}
            value={filter}
            onChange={setFilter}
            className="sm:w-48"
            options={[
              { value: "ALL", label: tr("Todas") },
              { value: "COMPLETED", label: tr("Concluídas") },
              { value: "ACTIVE", label: tr("Em andamento") },
              { value: "FAILED", label: tr("Falhas") },
              { value: "MATERIALS", label: tr("Documentos") },
              { value: "DRAFT", label: tr("Rascunhos") },
            ]}
          />
        )}
      </div>

      {managing && recordings.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="danger" size="sm" disabled={!checked.size || deleting} onClick={() => void remove(false)}>
            {tr("Excluir ({0})", { 0: checked.size })}
          </Button>
          <Button variant="ghost" size="sm" disabled={deleting} onClick={() => void remove(true)}>
            {tr("Excluir todas")}
          </Button>
        </div>
      )}

      {listQuery.isFetching && filtered.length === 0 && (
        <p role="status" className="text-sm text-ink-soft">{tr("Carregando…")}</p>
      )}
      {listQuery.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-ink-soft">
          <p>{tr("Falha ao carregar gravações.")}</p>
          <Button variant="surface" size="sm" onClick={() => void listQuery.refetch()}>{tr("Tentar novamente")}</Button>
        </div>
      )}
      {!listQuery.isFetching && !listQuery.isError && filtered.length === 0 && (
        <p className="rounded-xl border border-line bg-surface px-4 py-5 text-sm text-ink-soft">
          {term
            ? tr('Nenhuma gravação encontrada com "{0}".', { 0: search })
            : recordings.length ? tr("Nenhuma sessão neste filtro.") : tr("Nenhuma gravação ainda.")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((rec) => {
          const cleanPreview = stripMarkdownPreview(rec.summary_preview);
          const isMaterials = rec.execution_mode === "MATERIALS";
          return (
            <button
              key={rec.id}
              type="button"
              data-recording-id={rec.id}
              aria-pressed={managing ? checked.has(rec.id) : undefined}
              onClick={() => {
                if (managing) {
                  toggleChecked(rec.id);
                } else {
                  persistLibraryState({ lastSelectedId: rec.id });
                  onSelect(rec.id);
                }
              }}
              className="liquid-surface liquid-control liquid-library-card group flex min-w-0 flex-col justify-between rounded-2xl border border-line bg-surface p-4 text-left hover:border-accent/45 touch-tap"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className="liquid-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink transition-colors group-hover:bg-accent group-hover:text-white">
                      {rec.icon ? (
                        <span className="text-base leading-none">{rec.icon}</span>
                      ) : isMaterials ? (
                        <BookOpen className="h-4 w-4" />
                      ) : (
                        <FileAudio className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-words text-sm sm:text-[15px] font-semibold leading-snug text-ink transition-colors group-hover:text-accent-ink">
                        {rec.title}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-ink-faint">
                        {isMaterials
                          ? tr("Sessão por Documentos")
                          : rec.original_filename || tr("Áudio")}
                      </p>
                    </div>
                  </div>
                  {managing ? (
                    <span className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-md border",
                      checked.has(rec.id) ? "border-accent bg-accent text-white" : "border-line bg-paper text-transparent",
                    )}>
                      <Check className="size-4" aria-hidden="true" />
                    </span>
                  ) : (
                    <StatusBadge status={rec.status} className="shrink-0" />
                  )}
                </div>

                {cleanPreview && (
                  <p className="line-clamp-2 text-xs leading-relaxed text-ink-soft">
                    {cleanPreview}
                  </p>
                )}
              </div>

              <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-[11px] text-ink-faint font-mono">
                <span>{formatDate(rec.created_at)}</span>
                <div className="flex items-center gap-2">
                  {(rec.documents_count ?? 0) > 0 && (
                    <span className="rounded-md bg-subtle px-1.5 py-0.5 text-[10px] font-sans font-medium text-ink-soft">
                      {rec.documents_count} {tr("anexo(s)")}
                    </span>
                  )}
                  <span>
                    {rec.duration_seconds > 0
                      ? formatDuration(rec.duration_seconds)
                      : isMaterials
                      ? tr("Documentos")
                      : "00:00"}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {canLoadMore && (
        <Button
          variant="surface"
          disabled={loadMore.isPending}
          onClick={() => loadMore.mutate(recordings.length, {
            onError: () => toast.error(tr("Falha ao carregar gravações.")),
          })}
        >
          {loadMore.isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
          {loadMore.isPending ? tr("Carregando…") : tr("Carregar mais")}
        </Button>
      )}
    </section>
  );
}
