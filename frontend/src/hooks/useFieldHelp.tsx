import { createContext, useContext, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { SettingItem } from "@/types";

type ActiveHelp = { id: string; pinned: boolean } | null;
const FieldHelpContext = createContext<{
  fields: Record<string, Pick<SettingItem, "help" | "label">>;
  active: ActiveHelp;
  setActive: Dispatch<SetStateAction<ActiveHelp>>;
}>({ fields: {}, active: null, setActive: () => {} });

/** Disponibiliza os textos de `help` dos campos (vindos de /api/settings) para os cards. */
export function FieldHelpProvider({
  items,
  children,
}: {
  items: SettingItem[];
  children: ReactNode;
}) {
  const fields = useMemo(() => {
    const out: Record<string, Pick<SettingItem, "help" | "label">> = {};
    for (const item of items) {
      if (item.help) out[item.key] = item;
    }
    return out;
  }, [items]);
  const [active, setActive] = useState<ActiveHelp>(null);
  const value = useMemo(() => ({ fields, active, setActive }), [fields, active]);
  return <FieldHelpContext.Provider value={value}>{children}</FieldHelpContext.Provider>;
}

export function useFieldHelp(key: string) {
  const { fields, active, setActive } = useContext(FieldHelpContext);
  return { field: fields[key], active, setActive };
}
