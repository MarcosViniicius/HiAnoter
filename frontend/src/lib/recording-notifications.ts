import { getUiLanguage } from "./ui-language";

export type RecordingNotificationPermission = NotificationPermission | "unsupported";
export interface RecordingNotificationSnapshot {
  sessionId: string;
  status: "recording" | "paused" | "ready" | "idle" | "finishing";
  durationSeconds: number;
}
export interface RecordingNotificationCommand {
  type: "hianoter-recording-command";
  sessionId: string;
  action: "pause" | "resume" | "stop" | "open";
}

export class RecordingNotifications {
  private registration: Promise<ServiceWorkerRegistration> | null = null;
  private latest: RecordingNotificationSnapshot | null = null;

  public permission(): RecordingNotificationPermission {
    return typeof Notification !== "undefined" && typeof navigator !== "undefined" && navigator.serviceWorker && !isInsecure()
      ? Notification.permission : "unsupported";
  }

  public async enable(): Promise<RecordingNotificationPermission> {
    if (this.permission() === "unsupported") return "unsupported";
    // Permission is requested by an explicit click, independently of the microphone prompt.
    const request = Notification.requestPermission();
    const permission = await new Promise<NotificationPermission>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error("Responda ao aviso de notificações do navegador e tente novamente. A gravação não depende dessa permissão.")), 30000);
      request.then(resolve, reject).finally(() => window.clearTimeout(timeout));
    });
    if (permission === "granted") { await this.prepare(); if (this.latest) this.update(this.latest); }
    return permission;
  }

  private prepare(): Promise<ServiceWorkerRegistration> {
    this.registration ??= navigator.serviceWorker.register("/recording-sw.js", { scope: "/", updateViaCache: "none" }).then(async registration => {
      if (registration.active) return registration;
      const worker = registration.installing || registration.waiting;
      if (!worker) throw new Error("Não foi possível ativar as notificações deste navegador.");
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => { worker.removeEventListener("statechange", changed); reject(new Error("As notificações demoraram para iniciar. Tente novamente.")); }, 8000);
        const changed = () => {
          if (worker.state === "activated" || worker.state === "redundant") {
            window.clearTimeout(timeout); worker.removeEventListener("statechange", changed);
            if (worker.state === "activated") resolve(); else reject(new Error("Não foi possível ativar as notificações."));
          }
        };
        worker.addEventListener("statechange", changed); changed();
      });
      return registration;
    }).catch(error => { this.registration = null; throw error; });
    return this.registration;
  }

  public update(snapshot: RecordingNotificationSnapshot) {
    this.latest = snapshot;
    if (this.permission() !== "granted") return;
    void this.prepare().then(registration => {
      // Read the current state after registration so slow installation cannot publish an obsolete state.
      registration.active?.postMessage({ type: "hianoter-recording-state", ...(snapshot.status === "idle" ? snapshot : this.latest), language: getUiLanguage() });
    }).catch(() => {});
  }

  public announceTranscription(recordingId: string, success: boolean) {
    if (this.permission() !== "granted") return;
    void this.prepare().then(registration => {
      registration.active?.postMessage({ type: "hianoter-transcription-result", recordingId, success, language: getUiLanguage() });
    }).catch(() => {});
  }
}

const isInsecure = () => typeof window !== "undefined" && window.isSecureContext === false;
export const transcriptionNotifications = new RecordingNotifications();
