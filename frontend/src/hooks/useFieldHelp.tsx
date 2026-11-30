import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { SettingItem } from "@/types";

const FieldHelpContext = createContext<Record<string, string>>({});

/** Disponibiliza os textos de `help` dos campos (vindos de /api/settings) para os cards. */
export function FieldHelpProvider({
  items,
  children,
}: {
  items: SettingItem[];
  children: ReactNode;
}) {
  const map = useMemo(() => {
    const out: Record<string, string> = {};
    for (const item of items) {
      if (item.help) out[item.key] = item.help;
    }
    return out;
  }, [items]);
  return <FieldHelpContext.Provider value={map}>{children}</FieldHelpContext.Provider>;
}

export function useFieldHelp(key: string): string | undefined {
  return useContext(FieldHelpContext)[key];
}
