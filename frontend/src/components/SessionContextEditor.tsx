import { useState } from "react";
import { useUpdateSession } from "@/hooks/useProjects";
import { tr } from "@/lib/ui-language";
import type { Recording, SessionContext } from "@/types";
import { SessionContextFields } from "./SessionContextFields";
import { Button } from "./ui/button";

export function SessionContextEditor({ recording }: { recording: Recording }) {
  const [editing, setEditing] = useState<SessionContext>();
  const update = useUpdateSession();
  if (!editing) return (
    <Button variant="surface" size="sm" className="min-h-11" onClick={() => setEditing({
      project_id: recording.project_id ?? null,
      transcription_context: recording.transcription_context ?? null,
      transcription_terms: recording.transcription_terms ?? null,
    })}>{tr("Editar projeto e contexto")}</Button>
  );
  return (
    <section className="min-w-0 space-y-3">
      <SessionContextFields value={editing} onChange={setEditing} disabled={update.isPending} expanded />
      {update.error && <p role="alert" className="text-sm text-danger-fg">{update.error.message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" className="min-h-11" disabled={update.isPending} onClick={() => setEditing(undefined)}>{tr("Cancelar")}</Button>
        <Button className="min-h-11" loading={update.isPending} onClick={() =>
          update.mutate({ id: recording.id, values: editing }, { onSuccess: () => setEditing(undefined) })}>{tr("Salvar")}</Button>
      </div>
    </section>
  );
}
