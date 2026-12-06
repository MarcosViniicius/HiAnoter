import { cn } from "@/lib/utils";
import mark from "@/assets/hianoter-mark.webp";

export function Logomark({ className }: { className?: string }) {
  return (
    <img
      src={mark}
      className={cn("h-9 w-9", className)}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-serif text-lg font-semibold tracking-tight", className)}>HiAnoter</span>
  );
}
