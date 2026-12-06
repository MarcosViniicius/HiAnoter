import * as React from "react";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { tr, useUiLanguage } from "@/lib/ui-language";

export interface TabDef {
  id: string;
  label: string;
  icon?: React.ReactNode;
}

function revealTab(list: HTMLDivElement | null, button: HTMLButtonElement, behavior: ScrollBehavior = "instant") {
  if (!list) return;
  const viewport = list.getBoundingClientRect();
  const tab = button.getBoundingClientRect();
  const left = tab.left < viewport.left ? tab.left - viewport.left : Math.max(0, tab.right - viewport.right);
  if (left) list.scrollBy({ left, behavior });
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
  useUiLanguage();
  const listId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const [overflow, setOverflow] = useState(false);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measureEdges = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const left = list.scrollLeft > 1;
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
    setEdges((previous) => previous.left === left && previous.right === right ? previous : { left, right });
  }, []);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    const row = rowRef.current;
    if (!frame || !row) return;
    const measure = () => {
      setOverflow(row.scrollWidth > frame.clientWidth + 1);
      const active = listRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (active) revealTab(listRef.current, active);
      measureEdges();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(row);
    measure();
    return () => observer.disconnect();
  }, [measureEdges]);

  useLayoutEffect(() => {
    const active = refs.current[tabs.findIndex((tab) => tab.id === value)];
    if (active) revealTab(listRef.current, active);
    measureEdges();
  }, [measureEdges, overflow, tabs, value]);

  const scrollTabs = (direction: -1 | 1) => {
    const list = listRef.current;
    if (!list || !(direction < 0 ? edges.left : edges.right)) return;
    const viewport = list.getBoundingClientRect();
    const candidates = direction < 0 ? [...refs.current].reverse() : refs.current;
    const target = candidates.find((button) => {
      if (!button) return false;
      const tab = button.getBoundingClientRect();
      return direction < 0 ? tab.left < viewport.left - 1 : tab.right > viewport.right + 1;
    });
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    if (target) revealTab(list, target, behavior);
    else list.scrollBy({ left: direction * list.clientWidth, behavior });
    if (behavior === "instant") measureEdges();
  };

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
    const button = refs.current[next];
    if (button) {
      button.focus({ preventScroll: true });
      revealTab(listRef.current, button);
    }
  };

  return (
    <div ref={frameRef} className={cn("liquid-tabbar grid min-w-0 items-center gap-1 border-b border-line pb-2 pt-1",
      overflow ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)]", className)}>
      {overflow && (
        <button type="button" className="liquid-tab-scroll liquid-control" aria-controls={listId}
          aria-label={tr("Rolar abas para a esquerda")} aria-disabled={!edges.left}
          tabIndex={edges.left ? undefined : -1} onClick={() => scrollTabs(-1)}>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
      )}
      <div ref={listRef} id={listId} role="tablist" aria-label={tr("Seções da gravação")}
        onKeyDown={handleKeyDown} onScroll={measureEdges} className="liquid-tab-strip min-w-0 overflow-x-auto overscroll-x-contain">
        <div ref={rowRef} className="flex w-max items-center gap-1">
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
                  revealTab(listRef.current, e.currentTarget);
                }}
                className={cn(
                  "liquid-control relative flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[13px] font-medium focus-visible:ring-inset md:gap-2 md:px-3 md:text-sm",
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
      </div>
      {overflow && (
        <button type="button" className="liquid-tab-scroll liquid-control" aria-controls={listId}
          aria-label={tr("Rolar abas para a direita")} aria-disabled={!edges.right}
          tabIndex={edges.right ? undefined : -1} onClick={() => scrollTabs(1)}>
          <ChevronRight className="size-5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
