import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { tr } from "@/lib/ui-language";
import { useProjects } from "@/hooks/useProjects";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import { contextFieldClass } from "./SessionContextFields";

export type LibraryScope = { project_id?: string; group_id?: string; start_date?: string; end_date?: string };

export function LibraryProjects({ scope, onChange }: { scope: LibraryScope; onChange: (scope: LibraryScope) => void }) {
  const [mode, setMode] = useState<"filters" | "projects" | null>(() => Object.values(scope).some(Boolean) ? "filters" : null);
  const { projects, groups, error } = useProjects(Boolean(mode));
  const client = useQueryClient();
  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [newGroup, setNewGroup] = useState("");
  const [glossary, setGlossary] = useState("");
  const [projectSince, setProjectSince] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const groupOptions = groups.map((group) => ({ value: group.id, label: group.name }));

  const loadProject = (id: string) => {
    const project = projects.find((item) => item.id === id);
    setProjectId(id);
    setName(project?.name ?? "");
    setGroupId(project?.group_id ?? "");
    setGlossary(project?.glossary.join("\n") ?? "");
    setNewGroup("");
    setMessage("");
  };

  const save = async () => {
    if (busy || !name.trim()) return;
    const terms = [...new Set(glossary.split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean))];
    if (terms.length > 100 || terms.some((value) => value.length > 80)) {
      setMessage(tr("Use até 100 termos de até 80 caracteres."));
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      let destination = groupId;
      if (newGroup.trim()) {
        const existing = groups.find((group) => group.name.toLowerCase() === newGroup.trim().toLowerCase());
        destination = existing?.id ?? (await api.createProjectGroup(newGroup.trim())).id;
        setGroupId(destination);
        setNewGroup("");
        void client.invalidateQueries({ queryKey: ["project_groups"] });
      }
      const saved = await api.saveProject(projectId, { name: name.trim(), group_id: destination || null, glossary: terms });
      setProjectId(saved.id);
      setMessage(tr("Projeto salvo."));
      void client.invalidateQueries({ queryKey: ["projects"] });
      void client.invalidateQueries({ queryKey: ["recordings_scoped"] });
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : tr("Não foi possível salvar o projeto."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Button size="sm" variant="surface" className="min-h-11" aria-expanded={mode === "filters"}
          onClick={() => setMode(mode === "filters" ? null : "filters")}>{tr("Filtros")}</Button>
        <Button size="sm" variant="surface" className="min-h-11" aria-expanded={mode === "projects"}
          onClick={() => setMode(mode === "projects" ? null : "projects")}>{tr("Projetos")}</Button>
      </div>
      {mode === "filters" && (
        <section aria-label={tr("Filtros da Biblioteca")} className="liquid-surface space-y-3 rounded-2xl border border-line bg-surface p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select ariaLabel={tr("Filtrar por grupo")} value={scope.group_id ?? ""}
              options={[{ value: "", label: tr("Todos os grupos") }, ...groupOptions]}
              onChange={(group_id) => onChange({ ...scope, group_id, project_id: undefined })} />
            <Select ariaLabel={tr("Filtrar por projeto")} value={scope.project_id ?? ""} searchable
              options={[
                { value: "", label: tr("Todos os projetos") },
                ...(!scope.group_id ? [{ value: "unassigned", label: tr("Sem projeto") }] : []),
                ...projects.filter((project) => !scope.group_id || project.group_id === scope.group_id)
                  .map((project) => ({ value: project.id, label: project.name })),
              ]}
              onChange={(project_id) => onChange({ ...scope, project_id })} />
            <label className="text-xs font-semibold text-ink-soft">
              {tr("Gravadas a partir de")}
              <input type="date" className={contextFieldClass} value={scope.start_date ?? ""} max={scope.end_date || undefined}
                onChange={(event) => onChange({ ...scope, start_date: event.target.value })} />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              {tr("Gravadas até")}
              <input type="date" className={contextFieldClass} value={scope.end_date ?? ""} min={scope.start_date || undefined}
                onChange={(event) => onChange({ ...scope, end_date: event.target.value })} />
            </label>
          </div>
          {Object.values(scope).some(Boolean) && <Button size="sm" variant="ghost" onClick={() => onChange({})}>{tr("Limpar filtros")}</Button>}
        </section>
      )}
      {mode === "projects" && (
        <section aria-label={tr("Projetos")} className="liquid-surface grid gap-4 rounded-2xl border border-line bg-surface p-4 md:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <h2 className="font-semibold text-ink">{tr("Projetos")}</h2>
            <label className="block text-xs font-semibold text-ink-soft">
              {tr("Projetos criados a partir de")}
              <input type="date" className={contextFieldClass} value={projectSince} onChange={(event) => setProjectSince(event.target.value)} />
            </label>
            <ul className="max-h-60 divide-y divide-line overflow-y-auto">
              {projects.filter((project) => !projectSince || new Date(project.created_at) >= new Date(`${projectSince}T00:00`)).map((project) => (
                <li key={project.id}>
                  <button type="button" onClick={() => loadProject(project.id)} aria-pressed={project.id === projectId}
                    className="block min-h-11 w-full rounded-lg px-2 py-2 text-left hover:bg-surface2 aria-pressed:bg-accent-soft">
                    <span className="block break-words text-sm font-semibold">{project.name}</span>
                    <span className="block text-xs text-ink-soft">
                      {groups.find((group) => group.id === project.group_id)?.name ?? tr("Sem grupo")} · {formatDate(project.created_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Button size="sm" variant="surface" className="min-h-11" onClick={() => loadProject("")} disabled={busy}>{tr("Novo projeto")}</Button>
          </div>
          <form className="min-w-0 space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <fieldset disabled={busy} className="space-y-3">
              <label className="block text-sm">
                {tr("Nome do projeto")}
                <input className={contextFieldClass} value={name} maxLength={100} onChange={(event) => setName(event.target.value)} required />
              </label>
              <Select ariaLabel={tr("Grupo do projeto")} value={groupId}
                onChange={(next) => { setGroupId(next); setNewGroup(""); }}
                options={[{ value: "", label: tr("Sem grupo") }, ...groupOptions]} />
              <label className="block text-sm">
                {tr("Criar grupo para este projeto")}
                <input className={contextFieldClass} value={newGroup} maxLength={100} onChange={(event) => setNewGroup(event.target.value)} />
              </label>
              <label className="block text-sm">
                {tr("Glossário do projeto")}
                <textarea className={contextFieldClass} rows={4} value={glossary} onChange={(event) => setGlossary(event.target.value)}
                  placeholder={tr("Um termo por linha")} />
              </label>
            </fieldset>
            {message && <p role="status" className="text-sm text-ink-soft">{message}</p>}
            <Button type="submit" loading={busy} className="min-h-11">{tr("Salvar projeto")}</Button>
          </form>
        </section>
      )}
      {mode && error && <p role="alert" className="text-sm text-danger-fg">{tr("Não foi possível carregar projetos e grupos.")}</p>}
    </div>
  );
}
