import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, CLEAR_SECRET, setAuthToken } from "@/lib/api";
import type { SettingItem } from "@/types";

export function useSettings() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: api.settings,
    staleTime: 30_000,
  });
}

export function useOpenRouterModels(enabled: boolean) {
  return useQuery({
    queryKey: ["openrouter-models"],
    queryFn: () => api.models(),
    enabled,
    staleTime: 15 * 60_000,
    retry: 1,
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: Record<string, unknown>) => api.updateSettings(values),
    onSuccess: async (_data, values) => {
      if (typeof values.auth_token === "string" && values.auth_token !== UNCHANGED) {
        setAuthToken(values.auth_token === CLEAR_SECRET ? "" : values.auth_token);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["health"] }),
        queryClient.invalidateQueries({ queryKey: ["openrouter-models"] }),
        queryClient.invalidateQueries({ queryKey: ["llm-models"] }),
      ]);
    },
  });
}

export function useResetSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.resetSettings(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["health"] }),
      ]);
    },
  });
}

export const UNCHANGED = "__unchanged__";

export function buildPatch(items: SettingItem[], values: Record<string, string>, touched: Set<string>) {
  const patch: Record<string, unknown> = {};
  if (touched.has("llm_provider") && !values.llm_api_key) patch.llm_api_key = CLEAR_SECRET;
  const itemsMap = new Map(items.map((it) => [it.key, it]));
  const allKeys = touched;

  for (const key of allKeys) {
    const item = itemsMap.get(key);
    const raw = values[key] ?? "";
    const isSecret = item ? item.secret : (key.endsWith("_key") || key.includes("secret") || key.includes("token"));

    if (isSecret) {
      if (touched.has(key)) {
        if (raw !== "") {
          patch[key] = raw;
        }
      } else {
        patch[key] = UNCHANGED;
      }
      continue;
    }

    if (!touched.has(key) && values[key] === undefined && item) {
      continue;
    }

    if (item?.type === "int") patch[key] = raw === "" ? null : Number(raw);
    else if (item?.type === "float") patch[key] = raw === "" ? null : Number(raw);
    else if (item?.type === "bool") patch[key] = raw === "1" || raw === "true";
    else patch[key] = raw;
  }
  return patch;
}
