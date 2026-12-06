import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { tr, useUiLanguage } from "@/lib/ui-language";
import type { Flashcard, Recording } from "@/types";
import { Button } from "./ui/button";
import { useConfirm } from "./ui/confirm-dialog";
import { contextFieldClass } from "./SessionContextFields";
import { AdPlacement } from "./AdPlacement";
import { useAdMobStatus } from "@/lib/admob";
import { EngineConfigurationDialog, GenerationEngineField, useProcessingEngines } from "./ProcessingEngineFields";

const ratings = [
  ["again", "Rever em 10 min"],
  ["good", "Lembrei"],
  ["easy", "Foi fácil"],
] as const;

export function FlashcardPanel({ recording }: { recording: Recording }) {
  useUiLanguage();
  const confirm = useConfirm();
  const client = useQueryClient();
  const key = ["flashcards", recording.id];
  const deck = useQuery({ queryKey: key, queryFn: () => api.flashcards(recording.id) });
  const cards = Array.isArray(deck.data) ? deck.data : [];
  const [form, setForm] = useState<{ id: string; front: string; back: string } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const engines = useProcessingEngines({ generation: recording.llm_provider }, false);
  const ads = useAdMobStatus();
  const provider = engines.generation?.id;
  const waitingForAds = provider === "hianoter" && ads.supported && !ads.working;
  const hasContent = Boolean(recording.summary_markdown?.trim() || recording.raw_transcript?.trim());
  const generate = useMutation({
    mutationFn: () => api.generateFlashcards(recording.id, provider),
    onSuccess: (saved) => client.setQueryData(key, saved),
  });
  const due = cards.filter((card) => Date.parse(card.due_at) <= Date.now());
  const active = due[0];
  const write = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });

  const remove = async (card: Flashcard) => {
    if (await confirm({ title: tr("Excluir este cartão?"), tone: "danger", confirmLabel: tr("Excluir") })) {
      write.mutate(() => api.deleteFlashcard(card.id));
    }
  };

  return (
    <section className="liquid-surface space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl font-semibold">Flashcards</h2>
          <p className="text-sm text-ink-soft">{tr("{0} para revisar agora", { 0: due.length })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!reviewing && <Button className="min-h-11" disabled={!due.length || write.isPending} onClick={() => {
            setForm(null); setRevealed(false); setReviewing(true);
          }}>{tr("Revisar")}</Button>}
          {reviewing && <Button variant="surface" className="min-h-11" onClick={() => setReviewing(false)}>{tr("Ver todos os cartões")}</Button>}
        </div>
      </div>
      {deck.isPending && <p role="status">{tr("Carregando…")}</p>}
      {(deck.error || write.error) && <p role="alert" className="text-sm text-danger-fg">{(deck.error || write.error)?.message}</p>}
      {generate.error && <p role="alert" className="text-sm text-danger-fg">{generate.error.message}</p>}
      {reviewing && (
        <div className="space-y-4 rounded-xl border border-line bg-surface2 p-4">
          {active ? (
            <>
              <p className="whitespace-pre-wrap break-words font-semibold">{active.front}</p>
              {revealed ? <>
                <p className="whitespace-pre-wrap break-words border-t border-line pt-3 text-sm">{active.back}</p>
                <div className="flex flex-wrap gap-2">
                  {ratings.map(([rating, label]) => <Button key={rating} variant="surface" className="min-h-11" disabled={write.isPending}
                    onClick={() => write.mutate(() => api.reviewFlashcard(active.id, rating), { onSuccess: () => setRevealed(false) })}>{tr(label)}</Button>)}
                </div>
              </> : <Button className="min-h-11" onClick={() => setRevealed(true)}>{tr("Mostrar resposta")}</Button>}
            </>
          ) : <p role="status">{tr("Você revisou todos os cartões disponíveis.")}</p>}
        </div>
      )}
      {!reviewing && <>
        {hasContent && <div className="space-y-3 rounded-xl border border-line bg-surface2 p-3 sm:p-4">
          <GenerationEngineField engines={engines} label={tr("IA para flashcards")} disabled={generate.isPending} />
          {provider === "hianoter" && ads.supported && <AdPlacement placement="home" />}
          {waitingForAds && <p role="status" className="text-sm text-ink-soft">{tr("Aguarde o anúncio ou escolha outro motor para gerar flashcards.")}</p>}
          <Button className="min-h-11" loading={generate.isPending} disabled={!provider || waitingForAds || engines.settings.isPending}
            onClick={() => generate.mutate()}><Sparkles className="size-4" />{tr("Gerar flashcards com IA")}</Button>
        </div>}
        <EngineConfigurationDialog engines={engines} />
        <div className="flex flex-wrap gap-2">
          <Button variant="surface" className="min-h-11" onClick={() => setForm({ id: "", front: "", back: "" })}>{tr("Novo cartão")}</Button>
        </div>
        {form && <form className="space-y-3 rounded-xl border border-line bg-surface2 p-3" onSubmit={(event) => {
          event.preventDefault();
          write.mutate(() => api.saveFlashcard(recording.id, form.id, { front: form.front, back: form.back }), { onSuccess: () => setForm(null) });
        }}>
          <label className="block text-sm">
            {tr("Pergunta")}
            <textarea className={contextFieldClass} maxLength={1000} required value={form.front}
              onChange={(event) => setForm({ ...form, front: event.target.value })} />
          </label>
          <label className="block text-sm">
            {tr("Resposta")}
            <textarea className={contextFieldClass} maxLength={3000} required value={form.back}
              onChange={(event) => setForm({ ...form, back: event.target.value })} />
          </label>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" disabled={write.isPending} onClick={() => setForm(null)}>{tr("Cancelar")}</Button>
            <Button type="submit" loading={write.isPending}>{tr("Salvar cartão")}</Button>
          </div>
        </form>}
        <ul className="divide-y divide-line">
          {cards.map((card) => <li key={card.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 flex-1 basis-40">
              <p className="break-words text-sm font-semibold">{card.front}</p>
              <p className="text-xs text-ink-soft">{tr("Próxima revisão")} · {formatDate(card.due_at)}</p>
            </div>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setForm(card)}>{tr("Editar")}</Button>
            <Button variant="ghost" size="sm" className="min-h-11" disabled={write.isPending} onClick={() => void remove(card)}>{tr("Excluir")}</Button>
          </li>)}
        </ul>
      </>}
    </section>
  );
}
