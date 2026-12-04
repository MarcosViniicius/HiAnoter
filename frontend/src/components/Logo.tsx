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

export function LiquidLogomark() {
  return (
    <div className="liquid-logomark" aria-hidden="true">
      <Logomark className="liquid-logomark-tile h-auto w-[72%]" />
    </div>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-serif text-lg font-semibold tracking-tight", className)}>HiAnoter</span>
  );
}
