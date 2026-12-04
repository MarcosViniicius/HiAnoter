import * as React from "react";
import { useRef } from "react";
import { cn } from "@/lib/utils";

export interface TabDef {
  id: string;
  label: string;
  icon?: React.ReactNode;
}

export function Tabs({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: TabDef[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = tabs.findIndex((t) => t.id === value);
    if (idx < 0) return;
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Seções da gravação"
      onKeyDown={handleKeyDown}
      className={cn(
        "liquid-tabbar flex max-w-full min-w-0 items-center gap-1 overflow-x-auto no-scrollbar rounded-2xl border border-line bg-surface p-1 md:flex-wrap",
        className,
      )}
    >
      {tabs.map((tab, i) => {
        const active = value === tab.id;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            id={`recording-tab-${tab.id}`}
            aria-controls="recording-tab-panel"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={(e) => {
              onChange(tab.id);
              e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
            }}
            className={cn(
              "liquid-control relative flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-medium focus-visible:ring-inset md:gap-2 md:px-3 md:text-[13px]",
              active
                ? "bg-accent-soft font-semibold text-accent-ink"
                : "text-ink-soft hover:bg-subtle/80 hover:text-ink",
            )}
          >
            <span aria-hidden="true" className={cn("hidden shrink-0 xs:inline-flex", active ? "text-accent-ink" : "text-ink-faint")}>
              {tab.icon}
            </span>
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
