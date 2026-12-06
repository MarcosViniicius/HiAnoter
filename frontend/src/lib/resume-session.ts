import { resolveApiBase } from "./native";

type ReadingPosition = { segment: number; offset: number };
type SessionPosition = { audio?: number; reading?: ReadingPosition };

function key(id: string) {
  return `hianoter:position:${resolveApiBase()}:${id}`;
}

export function readSessionPosition(id: string): SessionPosition {
  try {
    const value = JSON.parse(localStorage.getItem(key(id)) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch { return {}; }
}

export function saveSessionPosition(id: string, next: SessionPosition) {
  try {
    localStorage.setItem(key(id), JSON.stringify({ ...readSessionPosition(id), ...next }));
  } catch { /* Storage can be unavailable in private browsing. */ }
}
