/**
 * Fachada única de plataforma (Web/Desktop vs. Android nativo via Capacitor).
 *
 * Componentes e serviços de negócio devem consumir este módulo em vez de importar
 * plugins do Capacitor ou ramificar lógica nativa diretamente.
 */

import { Capacitor, registerPlugin, type PermissionState, type PluginListenerHandle } from "@capacitor/core";
import {
  ForegroundService,
  Importance,
  ServiceType,
} from "@capawesome-team/capacitor-android-foreground-service";
import { isNativeApp } from "@/lib/native";
import { safeExportName, saveBlobToDevice, shareFile, withStagedExport } from "@/lib/native-files";
import { transcriptionNotifications } from "@/lib/recording-notifications";
import type { RecordingProfileId } from "@/lib/recording-profiles";

export {
  LOCAL_SERVER_PORT,
  LOCAL_SERVER_URL,
  getServerUrlOverride,
  isEmbeddedServer,
  isNativeApp,
  normalizeServerUrl,
  probeHianoterServer,
  resolveApiBase,
  setServerUrlOverride,
} from "@/lib/native";
export { safeExportName } from "@/lib/native-files";

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "3.0.0";

const audioDownloadPlugin = registerPlugin<{
  save(options: { url: string }): Promise<{ saved: boolean }>;
}>("HiAnoterAudioDownload");

const documentExportPlugin = registerPlugin<{
  save(options: { uri: string; mimeType: string }): Promise<{ saved: boolean }>;
  print(options: { title: string }): Promise<void>;
}>("HiAnoterDocumentExport");

export async function downloadExportBlob(blob: Blob, filename: string, share = false): Promise<boolean> {
  if (isNativeApp()) {
    if (share) {
      const uri = await saveBlobToDevice(blob, filename);
      try {
        await shareFile(uri, filename);
        return true;
      } catch (error) {
        if (error instanceof Error && error.message === "Share canceled") return false;
        throw error;
      }
    }
    return withStagedExport(blob, filename, async (uri) =>
      (await documentExportPlugin.save({ uri, mimeType: blob.type.split(";")[0] })).saved);
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export async function printExport(title: string): Promise<void> {
  if (isNativeApp()) await documentExportPlugin.print({ title: safeExportName(title) });
  else window.print();
}

const interfaceLanguagePlugin = registerPlugin<{
  setLanguage(options: { language: "pt-BR" | "en" }): Promise<void>;
  setTheme(options: { theme: "system" | "dark" | "light" }): Promise<void>;
}>("HiAnoterInterfaceLanguage");

export interface NativeRecorderStartResult {
  filePath: string;
  fileName: string;
  mimeType: string;
  sampleRate: number;
  profile: RecordingProfileId;
  audioSource: string;
}

export interface NativeRecorderStopResult {
  filePath: string | null;
  fileName?: string;
  mimeType?: string;
  sizeBytes: number;
  durationSeconds?: number;
  warning?: string;
}

interface NativeAudioRecorderPlugin {
  checkPermissions(): Promise<{ microphone: PermissionState }>;
  start(options: { profile: RecordingProfileId; fileName: string }): Promise<NativeRecorderStartResult>;
  pause(): Promise<{ paused: boolean }>;
  resume(): Promise<{ resumed: boolean }>;
  stop(): Promise<NativeRecorderStopResult>;
  cancel(): Promise<{ cancelled: boolean }>;
  deleteFile(options: { filePath: string }): Promise<{ deleted: boolean }>;
  getPending(): Promise<NativeRecorderStopResult & { parts?: NativeRecorderStopResult[] }>;
  getBatteryOptimizationStatus(): Promise<{ unrestricted: boolean }>;
  openAppBatterySettings(): Promise<{ opened: boolean }>;
  addListener(event: "volume", cb: (data: { level: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: "interrupted", cb: (data: { message: string }) => void): Promise<PluginListenerHandle>;
}

const audioRecorderPlugin = registerPlugin<NativeAudioRecorderPlugin>("HiAnoterAudioRecorder");

export function isPluginAvailable(pluginName: string): boolean {
  try {
    return Capacitor.isPluginAvailable(pluginName);
  } catch {
    return false;
  }
}

export function isAndroidPluginAvailable(pluginName: string): boolean {
  try {
    return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable(pluginName);
  } catch {
    return false;
  }
}

export function syncNativeUiLanguage(language: "pt-BR" | "en"): void {
  if (isPluginAvailable("HiAnoterInterfaceLanguage")) {
    void interfaceLanguagePlugin.setLanguage({ language }).catch(() => {});
  }
}

export function syncNativeUiTheme(theme: "system" | "dark" | "light"): void {
  if (isPluginAvailable("HiAnoterInterfaceLanguage")) {
    void interfaceLanguagePlugin.setTheme({ theme }).catch(() => {});
  }
}

export async function saveAudioDownloadNative(url: string): Promise<{ saved: boolean }> {
  return audioDownloadPlugin.save({ url });
}

export const platformNotifications = {
  async getPermission(): Promise<string> {
    if (isNativeApp()) {
      return (await ForegroundService.checkPermissions()).display;
    }
    return transcriptionNotifications.permission();
  },

  async requestPermission(): Promise<string> {
    if (isNativeApp()) {
      return (await ForegroundService.requestPermissions()).display;
    }
    return transcriptionNotifications.enable();
  },

  announceTranscription(recordingId: string, success: boolean): void {
    // No Android, o Foreground Service nativo (TranscriptionService) envia a notificação.
    if (!isNativeApp() && typeof document !== "undefined" && document.hidden) {
      transcriptionNotifications.announceTranscription(recordingId, success);
    }
  },
};

export const recordingForeground = {
  async start(isStillActive: () => boolean): Promise<boolean> {
    if (!isNativeApp()) return false;
    try {
      if (!isStillActive()) return false;
      await ForegroundService.createNotificationChannel({
        id: "hianoter_recording",
        name: "Gravação em andamento",
        description: "Mantém a gravação ativa mesmo com a tela apagada.",
        importance: Importance.Low,
      });
      if (!isStillActive()) return false;
      await ForegroundService.startForegroundService({
        id: 4737,
        title: "HiAnoter — gravando",
        body: "Sua gravação continua em segundo plano.",
        smallIcon: "ic_stat_hianoter",
        serviceType: ServiceType.Microphone,
        notificationChannelId: "hianoter_recording",
      });
      if (!isStillActive()) {
        await recordingForeground.stop();
        return false;
      }
      return true;
    } catch {
      return false;
    }
  },

  async update(body: string): Promise<void> {
    if (!isNativeApp()) return;
    try {
      await ForegroundService.updateForegroundService({
        id: 4737,
        title: "HiAnoter — gravando",
        body,
        smallIcon: "ic_stat_hianoter",
        serviceType: ServiceType.Microphone,
        notificationChannelId: "hianoter_recording",
      });
    } catch {
      /* optional shell integration */
    }
  },

  async stop(): Promise<void> {
    try {
      await ForegroundService.stopForegroundService();
    } catch {
      /* optional shell integration */
    }
  },
};

export const nativeAudioRecorder = {
  isAvailable(): boolean {
    return isAndroidPluginAvailable("HiAnoterAudioRecorder");
  },

  async requiresMicrophonePermission(): Promise<boolean> {
    const { microphone } = await audioRecorderPlugin.checkPermissions();
    return microphone === "prompt" || microphone === "prompt-with-rationale";
  },

  start(profile: RecordingProfileId, fileName: string): Promise<NativeRecorderStartResult> {
    return audioRecorderPlugin.start({ profile, fileName });
  },

  pause(): Promise<{ paused: boolean }> {
    return audioRecorderPlugin.pause();
  },

  resume(): Promise<{ resumed: boolean }> {
    return audioRecorderPlugin.resume();
  },

  stop(): Promise<NativeRecorderStopResult> {
    return audioRecorderPlugin.stop();
  },

  cancel(): Promise<{ cancelled: boolean }> {
    return audioRecorderPlugin.cancel();
  },

  deleteFile(filePath: string): Promise<{ deleted: boolean }> {
    return audioRecorderPlugin.deleteFile({ filePath });
  },

  getPending() {
    return audioRecorderPlugin.getPending();
  },

  async isBatteryUnrestricted(): Promise<boolean> {
    if (!nativeAudioRecorder.isAvailable()) return false;
    try {
      const res = await audioRecorderPlugin.getBatteryOptimizationStatus();
      return Boolean(res?.unrestricted);
    } catch {
      return false;
    }
  },

  async openAppBatterySettings(): Promise<boolean> {
    if (!nativeAudioRecorder.isAvailable()) return false;
    try {
      const res = await audioRecorderPlugin.openAppBatterySettings();
      return Boolean(res?.opened);
    } catch {
      return false;
    }
  },

  onVolume(cb: (level: number) => void): Promise<PluginListenerHandle> {
    return audioRecorderPlugin.addListener("volume", (data) => cb(Number(data?.level ?? 0)));
  },

  onInterrupted(cb: (message: string) => void): Promise<PluginListenerHandle> {
    return audioRecorderPlugin.addListener("interrupted", (data) => {
      if (data?.message) cb(data.message);
    });
  },

  async readAsFile(filePath: string, fileName: string, mimeType = "audio/mp4"): Promise<File> {
    const webUrl = Capacitor.convertFileSrc(filePath);
    const response = await fetch(webUrl);
    if (!response.ok) {
      throw new Error("Não foi possível ler o arquivo de áudio gravado.");
    }
    const blob = await response.blob();
    return new File([blob], fileName, { type: blob.type || mimeType });
  },
};
