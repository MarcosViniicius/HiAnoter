import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function useProjects(enabled = true) {
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects, enabled });
  const groups = useQuery({ queryKey: ["project_groups"], queryFn: api.projectGroups, enabled });
  return {
    projects: Array.isArray(projects.data) ? projects.data : [],
    groups: Array.isArray(groups.data) ? groups.data : [],
    error: projects.error || groups.error,
  };
}

export function useUpdateSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Parameters<typeof api.updateSession>[1] }) =>
      api.updateSession(id, values),
    onSuccess: (recording) => {
      client.setQueryData(["recording", recording.id], recording);
      void client.invalidateQueries({ queryKey: ["recordings"] });
      void client.invalidateQueries({ queryKey: ["recordings_search"] });
      void client.invalidateQueries({ queryKey: ["recordings_scoped"] });
    },
  });
}
