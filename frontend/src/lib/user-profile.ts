import { useEffect, useState } from "react";

const USER_NAME_KEY = "hinoter_user_name";
const USER_NAME_EVENT = "hinoter:user-name-changed";

export function normalizeUserName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 40);
}

export function getUserName(): string {
  if (typeof window === "undefined") return "";
  try {
    return normalizeUserName(localStorage.getItem(USER_NAME_KEY) || "");
  } catch {
    return "";
  }
}

export function setUserName(name: string): string {
  const clean = normalizeUserName(name);
  if (typeof window !== "undefined") {
    try {
      if (clean) localStorage.setItem(USER_NAME_KEY, clean);
      else localStorage.removeItem(USER_NAME_KEY);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(USER_NAME_EVENT, { detail: clean }));
  }
  return clean;
}

export function useUserName(): [string, (name: string) => void] {
  const [name, setNameState] = useState<string>(getUserName);

  useEffect(() => {
    const sync = () => setNameState(getUserName());
    window.addEventListener(USER_NAME_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(USER_NAME_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = (next: string) => {
    const clean = setUserName(next);
    setNameState(clean);
  };

  return [name, update];
}
