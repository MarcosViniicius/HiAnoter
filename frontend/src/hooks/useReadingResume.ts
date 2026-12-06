import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { readSessionPosition, saveSessionPosition } from "@/lib/resume-session";

export function useReadingResume(
  key: string,
  rows: RefObject<Array<HTMLDivElement | null>>,
  text: RefObject<HTMLParagraphElement>,
  searching: boolean,
  showThrough: (index: number) => void,
) {
  const [saved, setSaved] = useState(() => readSessionPosition(key).reading);
  const [jump, setJump] = useState<typeof saved>();
  const last = useRef<typeof saved>();

  useEffect(() => {
    setSaved(readSessionPosition(key).reading);
    last.current = undefined;
    const main = document.querySelector("main");
    if (!main || searching) return;
    let frame = 0;
    let updated = 0;
    const persist = () => {
      if (last.current) saveSessionPosition(key, { reading: last.current });
    };
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const line = main.getBoundingClientRect().top + 72;
        const readRows = rows.current ?? [];
        const first = readRows[0]?.getBoundingClientRect();
        if (first && first.top <= line) {
          let low = 0;
          let high = readRows.length - 1;
          while (low < high) {
            const mid = Math.floor((low + high + 1) / 2);
            const top = readRows[mid]?.getBoundingClientRect().top;
            if (top !== undefined && top <= line) low = mid;
            else high = mid - 1;
          }
          const row = readRows[low]?.getBoundingClientRect();
          if (!row || row.bottom <= line) return;
          last.current = { segment: low, offset: 0 };
        } else if (text.current) {
          const bounds = text.current.getBoundingClientRect();
          if (line < bounds.top || line > bounds.bottom) return;
          last.current = { segment: -1, offset: line - bounds.top };
        } else return;
        if (Date.now() - updated > 3000) {
          updated = Date.now();
          persist();
        }
      });
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      main.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", persist);
      cancelAnimationFrame(frame);
      persist();
    };
  }, [key, searching, rows, text]);

  useLayoutEffect(() => {
    if (!jump) return;
    if (jump.segment >= 0) {
      rows.current?.[jump.segment]?.scrollIntoView({ block: "center" });
    } else if (text.current) {
      const main = document.querySelector("main");
      if (main) {
        const offset = text.current.getBoundingClientRect().top - main.getBoundingClientRect().top;
        main.scrollTop += offset + jump.offset - 72;
      }
    }
    setJump(undefined);
  }, [jump, rows, text]);

  return {
    canResume: !searching && Boolean(saved && (saved.segment > 0 || saved.offset > 20)),
    resume: () => {
      if (!saved) return;
      if (saved.segment >= 0) showThrough(saved.segment);
      setJump(saved);
    },
  };
}
