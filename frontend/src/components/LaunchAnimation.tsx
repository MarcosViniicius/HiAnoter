import { useEffect, useState } from "react";
import { Logomark, Wordmark } from "./Logo";
import { isNativeApp } from "@/lib/native";

const LAUNCH_DURATION = 1080;
const WAVE = [44, 70, 98, 58, 83, 53, 65, 38, 46, 25, 30, 16, 9, 5];

export function StartupBrand() {
  const bars = (delay: number) => WAVE.map((height, index) => (
    <span key={index} style={{ height, animationDelay: (delay + index * 19) + "ms" }} />
  ));

  return (
    <div className="startup-brand">
      <div className="startup-visual" aria-hidden="true">
        <span className="startup-wave startup-wave-left">{bars(80)}</span>
        <span className="startup-wave startup-wave-right">{bars(105)}</span>
        <div className="startup-emblem">
          <Logomark className="size-full" />
          <span className="startup-reflection"><span /></span>
        </div>
      </div>
      <Wordmark className="startup-title" />
    </div>
  );
}

export function LaunchAnimation() {
  const [visible, setVisible] = useState(
    () => typeof window !== "undefined" && !isNativeApp() && !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (!visible) return;
    const timeout = window.setTimeout(() => setVisible(false), LAUNCH_DURATION);
    return () => window.clearTimeout(timeout);
  }, [visible]);

  if (!visible) return null;
  return (
    <div className="hianoter-startup hianoter-launch" style={{ animationDuration: LAUNCH_DURATION + "ms" }} aria-hidden="true">
      <StartupBrand />
    </div>
  );
}
