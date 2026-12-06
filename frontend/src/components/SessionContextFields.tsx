import { useId, useState } from "react";
import { useProjects } from "@/hooks/useProjects";
import { tr } from "@/lib/ui-language";
import type { SessionContext } from "@/types";
import { Select } from "./ui/select";

export const contextFieldClass = "min-h-11 w-full rounded-xl border border-line bg-surface2 px-3 py-2 text-sm text-ink placeholder:text-ink-faint";

export function SessionContextFields({ value, onChange, disabled, expanded = false }: {
  value: SessionContext;
  onChange: (value: SessionContext) => void;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const [open, setOpen] = useState(expanded);
  const { projects, groups } = useProjects(open);
  const id = useId();
  const project = projects.find((item) => item.id === value.project_id);
  const selection = projects.map((item) => ({
    value: item.id, label: item.name, description: groups.find((group) => group.id === item.group_id)?.name,
  }));
  if (value.project_id && !selection.some((item) => item.value === value.project_id)) {
    selection.push({ value: value.project_id, label: tr("Projeto vinculado"), description: undefined });
  }
  return (
    <details className="rounded-xl border border-line bg-surface px-3" open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-ink">
        {tr("Contexto da transcrição")}
      </summary>
      {open && <fieldset disabled={disabled} className="space-y-3 pb-3">
        <div>
          <label htmlFor={`${id}-project`} className="mb-1 block text-sm font-medium">{tr("Projeto")}</label>
          <Select id={`${id}-project`} value={value.project_id ?? ""} searchable
            options={[{ value: "", label: tr("Sem projeto") }, ...selection]}
            onChange={(next) => onChange({ ...value, project_id: next || null })} disabled={disabled} />
          {project?.glossary.length ? (
            <p className="mt-1 break-words text-xs text-ink-soft">{tr("Glossário do projeto")}{": "}{project.glossary.join(", ")}</p>
          ) : null}
        </div>
        <label className="block space-y-1 text-sm font-medium">
          <span>{tr("Descrição breve")}</span>
          <textarea maxLength={500} rows={2} className={contextFieldClass}
            placeholder={tr("Ex.: aula de biologia sobre divisão celular")}
            value={value.transcription_context ?? ""}
            onChange={(event) => onChange({ ...value, transcription_context: event.target.value })} />
        </label>
        <label className="block space-y-1 text-sm font-medium">
          <span>{tr("Nomes e termos da sessão")}</span>
          <input maxLength={500} className={contextFieldClass} placeholder={tr("Ex.: Ana, mitose, citocinese")}
            value={value.transcription_terms ?? ""}
            onChange={(event) => onChange({ ...value, transcription_terms: event.target.value })} />
        </label>
        <p className="text-xs text-ink-soft">{tr("Os motores compatíveis usam essas informações como referência para transcrever.")}</p>
      </fieldset>}
    </details>
  );
}
