import { useState, useRef, useLayoutEffect, useId, useMemo, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Plus, RefreshCw, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/ui-language";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  badge?: string;
  description?: string;
  icon?: React.ReactNode;
}

export interface SelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  allowCustom?: boolean;
  loading?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  triggerClassName?: string;
  dropdownClassName?: string;
  id?: string;
  name?: string;
  ariaLabel?: string;
  describedBy?: string;
}

export function Select<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = tr("Selecione uma opção…"),
  disabled = false,
  searchable = false,
  searchPlaceholder = tr("Buscar opção…"),
  allowCustom = false,
  loading = false,
  onOpenChange,
  className,
  triggerClassName,
  dropdownClassName,
  id,
  name,
  ariaLabel,
  describedBy,
}: SelectProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const listboxId = useId();
  const supportsPopover = typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";

  const selectedOption = options.find((opt) => opt.value === value);

  const toggleOpen = (next: boolean) => {
    setIsOpen(next);
    if (next) setSearchQuery("");
    onOpenChangeRef.current?.(next);
  };

  const closeAndFocus = () => {
    toggleOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const popup = popupRef.current;
    if (!isOpen || !trigger || !popup) return;
    const viewport = window.visualViewport;
    // The top layer keeps the menu visible above scrolling sheets and clipped cards.
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) {
        toggleOpen(false);
        return;
      }
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const left = viewport?.offsetLeft ?? 0;
      const right = left + (viewport?.width ?? window.innerWidth);
      const below = bottom - rect.bottom - 12;
      const above = rect.top - top - 12;
      const openAbove = below < 220 && above > below;
      const width = Math.min(Math.max(rect.width, 224), right - left - 16);
      popup.style.left = `${Math.max(left + 8, Math.min(rect.left, right - width - 8))}px`;
      popup.style.width = `${width}px`;
      popup.style.maxHeight = `${Math.max(60, Math.min(360, openAbove ? above : below))}px`;
      popup.style.top = openAbove ? "auto" : `${rect.bottom + 6}px`;
      popup.style.bottom = openAbove ? `${window.innerHeight - rect.top + 6}px` : "auto";
    };
    if (supportsPopover) {
      popup.setAttribute("popover", "manual");
      popup.showPopover();
    }
    position();
    if (searchable) searchInputRef.current?.focus({ preventScroll: true });
    else {
      const option = popup.querySelector<HTMLElement>('[aria-selected="true"]') ?? popup.querySelector<HTMLElement>('[role="option"]');
      option?.focus({ preventScroll: true });
      option?.scrollIntoView({ block: "nearest" });
    }

    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!containerRef.current?.contains(target) && !popup.contains(target)) toggleOpen(false);
    };
    const dismiss = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeAndFocus();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") dismiss(event);
    };
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && popup.contains(event.target))) position();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("hinoter:back", dismiss, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      if (supportsPopover && popup.matches(":popover-open")) popup.hidePopover();
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("hinoter:back", dismiss, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [isOpen, searchable, supportsPopover]);

  // Filtered options based on search query
  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q)) ||
        (opt.badge && opt.badge.toLowerCase().includes(q)),
    );
  }, [options, searchQuery]);

  const hasExactMatch = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return options.some((opt) => opt.value.toLowerCase() === q || opt.label.toLowerCase() === q);
  }, [options, searchQuery]);

  const handleSelect = (val: T) => {
    onChange(val);
    closeAndFocus();
  };

  const handleNavigation = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key, target } = event;
    if (key === "Tab" && isOpen) {
      closeAndFocus();
      return;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
    if (target === searchInputRef.current && (key === "Home" || key === "End")) return;
    event.preventDefault();
    if (!isOpen) {
      if (!triggerRef.current?.disabled) toggleOpen(true);
      return;
    }
    const rows = Array.from(popupRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
    const current = rows.indexOf(target as HTMLButtonElement);
    if (key === "ArrowUp" && current === 0 && searchInputRef.current) {
      searchInputRef.current.focus();
      return;
    }
    const index = key === "Home" ? 0 : key === "End" ? rows.length - 1 :
      key === "ArrowDown" ? Math.min(current + 1, rows.length - 1) : current < 0 ? rows.length - 1 : Math.max(0, current - 1);
    rows[index]?.focus({ preventScroll: true });
    rows[index]?.scrollIntoView({ block: "nearest" });
  };

  const dropdown = isOpen && (
    <div
      ref={popupRef}
      className={cn(
        "liquid-popover liquid-select-popover fixed z-[100000] flex max-h-80 flex-col overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink",
        dropdownClassName,
      )}
    >
      {/* Search Input Bar (when searchable is enabled) */}
      {searchable && (
        <div className="p-2 border-b border-line bg-surface2/40 shrink-0">
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 h-3.5 w-3.5 text-ink-faint pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              aria-label={searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (filteredOptions.length > 0) {
                    handleSelect(filteredOptions[0].value);
                  } else if (allowCustom && searchQuery.trim()) {
                    handleSelect(searchQuery.trim() as T);
                  }
                }
              }}
              placeholder={searchPlaceholder}
              className="min-h-11 w-full rounded-xl border border-line bg-surface py-1.5 pl-8 pr-9 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent sm:text-sm"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={tr("Limpar busca")}
                onClick={() => { setSearchQuery(""); searchInputRef.current?.focus(); }}
                className="absolute right-1 grid size-9 place-items-center rounded-lg text-ink-faint hover:bg-subtle hover:text-ink"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Options List */}
      <div id={listboxId} role="listbox" aria-label={ariaLabel || tr("Opções")}
        className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-1.5">
        {/* Custom option button if allowCustom is on and query doesn't match */}
        {allowCustom && searchQuery.trim() && !hasExactMatch && (
          <button
            type="button"
            role="option"
            aria-selected={false}
            tabIndex={-1}
            onClick={() => handleSelect(searchQuery.trim() as T)}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-accent hover:bg-accent-soft/40 transition-colors text-left"
          >
            <Plus className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="[overflow-wrap:anywhere]">
              {tr("Usar modelo manual")} <strong className="font-mono">{searchQuery.trim()}</strong>
            </span>
          </button>
        )}

        {filteredOptions.length === 0 && (!allowCustom || !searchQuery.trim()) && (
          <div className="py-6 text-center text-xs text-ink-faint">
            {tr(loading ? "Buscando modelos da API…" : "Nenhuma opção encontrada.")}
          </div>
        )}

        {filteredOptions.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={isSelected}
              tabIndex={-1}
              data-option-value={opt.value}
              onClick={() => handleSelect(opt.value)}
              className={cn(
                "flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent",
                isSelected
                  ? "bg-accent-soft font-semibold text-accent-ink"
                  : "text-ink hover:bg-surface2",
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                {opt.icon && (
                  <span className="shrink-0 text-accent-ink">
                    {opt.icon}
                  </span>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="[overflow-wrap:anywhere]">{opt.label}</span>
                    {opt.badge && (
                      <span
                        className={cn(
                          "shrink-0 rounded px-1 py-0.2 font-mono text-[9.5px]",
                          "bg-subtle text-ink-soft",
                        )}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {opt.description && (
                    <p
                      className={cn(
                        "mt-0.5 [overflow-wrap:anywhere] text-xs leading-tight text-ink-soft",
                      )}
                    >
                      {opt.description}
                    </p>
                  )}
                </div>
              </div>

              {isSelected && <Check className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div ref={containerRef} onKeyDown={handleNavigation} className={cn("relative min-w-0 w-full", className)}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        id={id}
        name={name}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        data-value={value}
        onClick={() => toggleOpen(!isOpen)}
        className={cn(
          "liquid-select-trigger liquid-control flex min-h-11 w-full items-center justify-between gap-2 rounded-2xl border border-line bg-surface2 px-3.5 py-2 text-sm text-ink",
          "hover:border-accent/60 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent",
          isOpen && "border-accent ring-1 ring-accent bg-surface",
          disabled && "opacity-50 cursor-not-allowed",
          triggerClassName,
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-left">
          {selectedOption?.icon && (
            <span className="shrink-0 text-accent">{selectedOption.icon}</span>
          )}
          <span className="[overflow-wrap:anywhere] font-medium">
            {selectedOption ? selectedOption.label : value ? value : placeholder}
          </span>
          {selectedOption?.badge && (
            <span className="shrink-0 rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink-faint">
              {selectedOption.badge}
            </span>
          )}
          {!selectedOption && value && allowCustom && (
            <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-accent">
              {tr("Personalizado")}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" />}
          <ChevronDown
            className={cn(
              "h-4 w-4 text-accent-ink transition-transform duration-200 motion-reduce:transition-none",
              isOpen && "rotate-180 text-accent",
            )}
          />
        </div>
      </button>

      {supportsPopover || !dropdown ? dropdown : createPortal(dropdown, document.body)}
    </div>
  );
}
