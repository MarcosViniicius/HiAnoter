import { useSyncExternalStore } from "react";
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { isAndroidPluginAvailable } from "@/lib/platform";

type Placement = "home" | "library";
type Configuration = Record<Placement, boolean> & {
  privacyRequired: boolean;
  working?: boolean;
  reason?: string;
};
type Position = { viewportWidth: number; x: number; y: number; width: number; height: number };

type NativeStatus = {
  working: boolean;
  initialized: boolean;
  consentGranted: boolean;
  loaded: boolean;
  reason: string;
};

export interface AdMobStatus extends NativeStatus, Record<Placement, boolean> {
  supported: boolean;
  privacyRequired: boolean;
}

const adMob = registerPlugin<{
  prepare(): Promise<Configuration>;
  getStatus(): Promise<NativeStatus>;
  retry(): Promise<NativeStatus>;
  showPrivacyOptions(): Promise<Configuration>;
  position(options: Partial<Position> & { id: string; placement: Placement }): Promise<void>;
  detach(options: { id: string }): Promise<void>;
  addListener(event: "bannerSize", listener: (result: { id: string; height: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: "adStatus", listener: (result: NativeStatus) => void): Promise<PluginListenerHandle>;
}>("HiAnoterAdMob");

let configuration: Promise<Configuration> | undefined;
let statusListenerAttached = false;
const statusListeners = new Set<() => void>();

let currentStatus: AdMobStatus = {
  supported: isAndroidPluginAvailable("HiAnoterAdMob"),
  home: false,
  library: false,
  privacyRequired: false,
  working: false,
  initialized: false,
  consentGranted: false,
  loaded: false,
  reason: isAndroidPluginAvailable("HiAnoterAdMob") ? "loading" : "unsupported",
};

function updateStatus(partial: Partial<AdMobStatus>) {
  const next: AdMobStatus = { ...currentStatus, ...partial };
  if (
    next.supported === currentStatus.supported &&
    next.home === currentStatus.home &&
    next.library === currentStatus.library &&
    next.privacyRequired === currentStatus.privacyRequired &&
    next.working === currentStatus.working &&
    next.initialized === currentStatus.initialized &&
    next.consentGranted === currentStatus.consentGranted &&
    next.loaded === currentStatus.loaded &&
    next.reason === currentStatus.reason
  ) {
    return;
  }
  currentStatus = next;
  statusListeners.forEach(listener => listener());
}

function updateConfiguration(config: Configuration) {
  updateStatus({
    supported: true,
    home: config.home,
    library: config.library,
    privacyRequired: config.privacyRequired,
    working: Boolean(config.working),
    reason: config.reason ?? currentStatus.reason,
  });
  return config;
}

function ensureStatusListener() {
  if (statusListenerAttached || !isAndroidPluginAvailable("HiAnoterAdMob")) return;
  statusListenerAttached = true;
  updateStatus({ supported: true });
  void adMob.addListener("adStatus", status => {
    updateStatus({ supported: true, ...status });
  }).catch(() => {});
  void adMob.getStatus().then(status => {
    updateStatus({ supported: true, ...status });
  }).catch(() => {});
}

export function getAdMobStatus(): AdMobStatus {
  return currentStatus;
}

export function useAdMobStatus(): AdMobStatus {
  ensureStatusListener();
  return useSyncExternalStore(
    listener => {
      statusListeners.add(listener);
      return () => { statusListeners.delete(listener); };
    },
    getAdMobStatus,
  );
}

export function prepareAdMob() {
  if (!isAndroidPluginAvailable("HiAnoterAdMob")) return undefined;
  ensureStatusListener();
  configuration ??= adMob.prepare().then(updateConfiguration).catch(error => {
    configuration = undefined;
    updateStatus({ supported: true, working: false, reason: "failed" });
    throw error;
  });
  return configuration;
}

export async function retryAdMob(): Promise<AdMobStatus> {
  if (!isAndroidPluginAvailable("HiAnoterAdMob")) return currentStatus;
  ensureStatusListener();
  updateStatus({ supported: true, reason: "loading" });
  try {
    const status = await adMob.retry();
    updateStatus({ supported: true, ...status });
    configuration = undefined;
    await prepareAdMob();
  } catch {
    updateStatus({ supported: true, working: false, reason: "failed" });
  }
  return currentStatus;
}

export async function showAdPrivacyOptions() {
  ensureStatusListener();
  const config = await adMob.showPrivacyOptions();
  configuration = Promise.resolve(config);
  return updateConfiguration(config);
}

export function trackAdPlacement(element: HTMLElement, id: string, placement: Placement, onHeight: (height: number) => void) {
  let frame = 0;
  let lastPosition = "";
  let disconnected = false;
  let listener: PluginListenerHandle | undefined;
  const update = () => {
    frame = 0;
    if (!listener) return;
    const rect = element.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const visible = !document.hidden && (window.visualViewport?.scale ?? 1) === 1
      && rect.width >= 200 && rect.height > 0
      && rect.left >= 0 && rect.top >= 0 && rect.right <= width && rect.bottom <= height
      && [[rect.left + 1, rect.top + 1], [rect.right - 1, rect.bottom - 1], [rect.left + rect.width / 2, rect.top + rect.height / 2]]
        .every(([x, y]) => element.contains(document.elementFromPoint(x, y)));
    const position = visible ? {
      viewportWidth: window.innerWidth,
      x: Math.ceil(rect.left),
      y: Math.ceil(rect.top),
      width: Math.floor(rect.right) - Math.ceil(rect.left),
      height: Math.floor(rect.bottom) - Math.ceil(rect.top),
    } : {};
    const current = JSON.stringify(position);
    if (current === lastPosition) return;
    lastPosition = current;
    void adMob.position({ id, placement, ...position }).catch(() => {});
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const resize = new ResizeObserver(schedule);
  const intersection = new IntersectionObserver(schedule, { threshold: [0, 1] });
  const dialogs = new MutationObserver(schedule);
  resize.observe(element);
  intersection.observe(element);
  dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-modal", "hidden"] });
  window.addEventListener("resize", schedule);
  window.addEventListener("scroll", schedule, true);
  window.visualViewport?.addEventListener("resize", schedule);
  document.addEventListener("visibilitychange", schedule);
  void adMob.addListener("bannerSize", event => {
    if (event.id === id && !disconnected) onHeight(event.height);
  }).then(async handle => {
    if (disconnected) await handle.remove();
    else { listener = handle; schedule(); }
  }).catch(() => {});
  return () => {
    disconnected = true;
    void listener?.remove();
    cancelAnimationFrame(frame);
    resize.disconnect();
    intersection.disconnect();
    dialogs.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    window.visualViewport?.removeEventListener("resize", schedule);
    document.removeEventListener("visibilitychange", schedule);
    void adMob.detach({ id }).catch(() => {});
  };
}
