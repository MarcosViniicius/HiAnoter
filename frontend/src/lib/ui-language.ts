import { useSyncExternalStore } from "react";
import { syncNativeUiLanguage } from "./platform";
import { english } from "./translations.en";

export type UiLanguage = "pt-BR" | "en";
const key = "hianoter_interface_language";
const listeners = new Set<() => void>();
function storedLanguage(): UiLanguage {
  try { return localStorage.getItem(key) === "en" ? "en" : "pt-BR"; }
  catch { return "pt-BR"; }
}
let language = storedLanguage();
if (typeof document !== "undefined") document.documentElement.lang = language;
syncNativeUiLanguage(language);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getUiLanguage(): UiLanguage {
  return language;
}

export function setUiLanguage(value: UiLanguage) {
  if (value === language) return;
  language = value;
  try { localStorage.setItem(key, value); } catch { /* The selection still works for the current session. */ }
  document.documentElement.lang = value;
  syncNativeUiLanguage(value);
  listeners.forEach(listener => listener());
}

export function useUiLanguage() {
  return useSyncExternalStore(subscribe, getUiLanguage);
}

export function tr(message: string, values?: Record<string, unknown>) {
  const result = language === "en" && Object.prototype.hasOwnProperty.call(english, message)
    ? english[message] : message;
  return values ? result.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match)) : result;
}
