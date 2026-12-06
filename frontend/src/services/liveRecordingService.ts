import { nativeAudioRecorder, recordingForeground } from "@/lib/platform";
import { RecordingBackup } from "@/lib/recording-backup";
import { RecordingNotifications, type RecordingNotificationPermission, type RecordingNotificationCommand } from "@/lib/recording-notifications";
import {
  getRecordingProfile,
  loadSavedRecordingProfile,
  saveRecordingProfile,
  type RecordingProfileId,
} from "@/lib/recording-profiles";

export type LiveRecordingStatus = "idle" | "starting" | "recording" | "paused" | "finishing" | "ready";
export interface LiveRecordingEventMap {
  statusChange: LiveRecordingStatus;
  durationChange: number;
  volumeChange: number;
  profileChange: RecordingProfileId;
  error: string;
  notificationChange: RecordingNotificationPermission;
  openStudio: undefined;
}

const MICROPHONE_TIMEOUT_MS = 30000;
const FINALIZE_TIMEOUT_MS = 5000;
const abortError = () => new DOMException("Gravação cancelada", "AbortError");

export class LiveRecordingService {
  private status: LiveRecordingStatus = "idle";
  private listeners: { [K in keyof LiveRecordingEventMap]?: Array<(data: any) => void> } = {};
  private generation = 0;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<File | null> | null = null;
  private cancelStart: (() => void) | null = null;
  private resolveStop: ((file: File | null) => void) | null = null;
  private finalizationTimer: number | null = null;
  private finalFile: File | null = null;
  private completedParts: File[] = [];
  private captureError: string | null = null;
  private profile: RecordingProfileId = loadSavedRecordingProfile();
  private usingNative = false;
  private nativeFilePath: string | null = null;
  private completedNativePaths: string[] = [];
  private nativeBaseName = "";
  private nativePartNumber = 0;
  private nativeListenerCleanups: Array<() => void> = [];
  private mediaStream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private animationFrameId: number | null = null;
  private volumeLevel = 0;
  private elapsedSeconds = 0;
  private accumulatedMs = 0;
  private segmentStart: number | null = null;
  private timerInterval: number | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private requestingWakeLock = false;
  private foregroundStarted = false;
  private backup = new RecordingBackup();
  private notifications = new RecordingNotifications();
  private recordingSessionId = "";
  private outputFilename = "";
  private backupWarningEmitted = false;
  private recoveryPending = typeof indexedDB !== "undefined" || nativeAudioRecorder.isAvailable();
  private recoveryTask: Promise<void>;

  constructor() {
    this.recoveryTask = this.restoreBackup().finally(() => { this.recoveryPending = false; });
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener("message", event => {
        const command = event.data as RecordingNotificationCommand;
        if (command?.type !== "hianoter-recording-command") return;
        const accepted = command.sessionId === this.recordingSessionId && this.status !== "idle";
        event.ports[0]?.postMessage({ accepted });
        if (!accepted) return;
        if (command.action === "pause") this.pause();
        if (command.action === "resume") this.resume();
        if (command.action === "stop") void this.stop();
        if (command.action === "open") this.emit("openStudio", undefined);
      });
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") {
          if (!this.usingNative) this.flushAudioChunk();
          return;
        }
        this.emit("notificationChange", this.notifications.permission());
        if (this.recordingSessionId && ["recording", "paused", "ready"].includes(this.status)) {
          this.notifications.update({ sessionId: this.recordingSessionId, status: this.status as "recording" | "paused" | "ready", durationSeconds: this.elapsedSeconds });
        }
        if (this.status === "recording") {
          this.updateDuration();
          if (!this.usingNative) {
            void this.requestWakeLock(this.generation);
            if (this.mediaRecorder?.state === "inactive" || this.mediaStream?.getAudioTracks().some(track => track.readyState === "ended")) void this.stop();
            else this.startVolumeMonitoring();
          }
        }
        if (this.status === "finishing" && !this.usingNative) this.scheduleFinalization(this.generation);
      });
      window.addEventListener("pagehide", () => { if (!this.usingNative) this.flushAudioChunk(); });
    }
  }

  public on<K extends keyof LiveRecordingEventMap>(event: K, cb: (data: LiveRecordingEventMap[K]) => void) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event]!.push(cb);
    return () => this.off(event, cb);
  }

  public off<K extends keyof LiveRecordingEventMap>(event: K, cb: (data: LiveRecordingEventMap[K]) => void) {
    this.listeners[event] = this.listeners[event]?.filter(fn => fn !== cb);
  }

  private emit<K extends keyof LiveRecordingEventMap>(event: K, data: LiveRecordingEventMap[K]) {
    if (event === "volumeChange") this.volumeLevel = data as number;
    this.listeners[event]?.forEach(fn => fn(data));
  }

  private setStatus(status: LiveRecordingStatus) {
    if (this.status === status) return;
    this.status = status;
    this.emit("statusChange", status);
    if (this.recordingSessionId && status !== "starting") {
      this.notifications.update({ sessionId: this.recordingSessionId, status, durationSeconds: this.elapsedSeconds });
    }
  }

  public getStatus() { return this.status; }
  public getDuration() { return this.elapsedSeconds; }
  public getVolumeLevel() { return this.volumeLevel; }
  public getProfile(): RecordingProfileId { return this.profile; }
  public isUsingNativeRecorder(): boolean { return nativeAudioRecorder.isAvailable(); }
  public getNotificationPermission() { return this.notifications.permission(); }

  public setProfile(profile: RecordingProfileId): void {
    const resolved = getRecordingProfile(profile).id;
    if (this.profile === resolved) return;
    this.profile = resolved;
    saveRecordingProfile(resolved);
    this.emit("profileChange", resolved);
  }

  public async enableNotifications() {
    const permission = await this.notifications.enable();
    this.emit("notificationChange", permission);
    return permission;
  }

  public start(deviceId?: string, profile?: RecordingProfileId): Promise<void> {
    if (this.recoveryPending) {
      return this.recoveryTask.then(() => this.status === "idle" ? this.start(deviceId, profile) : undefined);
    }
    return this.startCapture(deviceId, profile, false);
  }

  public continueRecording(deviceId?: string, profile?: RecordingProfileId): Promise<void> {
    return this.startCapture(deviceId, profile, true);
  }

  private startCapture(deviceId: string | undefined, profile: RecordingProfileId | undefined, continuing: boolean): Promise<void> {
    if (profile) this.setProfile(profile);
    if (this.status === "starting" && this.startPromise) return this.startPromise;
    if (continuing ? this.status !== "ready" || !this.finalFile : this.status !== "idle") return Promise.resolve();
    const id = ++this.generation;
    this.backup.cancelRecovery();
    if (continuing) {
      this.completedParts.push(this.finalFile!);
      if (this.nativeFilePath) this.completedNativePaths.push(this.nativeFilePath);
      this.accumulatedMs = Math.max(this.accumulatedMs, this.elapsedSeconds * 1000);
    } else {
      this.recordingSessionId = `recording-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      this.backupWarningEmitted = false;
      this.accumulatedMs = 0;
      this.elapsedSeconds = 0;
      this.nativeBaseName = `gravacao_ao_vivo_${this.recordingSessionId}`;
      this.nativePartNumber = 0;
      this.emit("durationChange", 0);
    }
    this.finalFile = null; this.stopPromise = null; this.captureError = null; this.chunks = [];
    this.usingNative = false; this.nativeFilePath = null;
    this.segmentStart = null;
    this.setStatus("starting");
    const task = nativeAudioRecorder.isAvailable()
      ? this.startNative(id)
      : this.startWeb(id, deviceId);
    this.startPromise = task.catch(error => {
      if (id !== this.generation || error?.name === "AbortError") return;
      this.releaseWebResources();
      this.releaseNativeListeners();
      this.usingNative = false;
      if (continuing) this.restoreLastPart();
      else {
        void this.backup.clear(this.recordingSessionId).catch(() => {});
        this.setStatus("idle");
      }
      const message = this.microphoneError(error);
      this.emit("error", message);
      throw new Error(message);
    }).finally(() => { if (id === this.generation) { this.startPromise = null; this.cancelStart = null; } });
    return this.startPromise;
  }

  private async startNative(id: number) {
    this.outputFilename = `${this.nativeBaseName}--parte-${++this.nativePartNumber}.m4a`;
    this.releaseNativeListeners();

    const volumeHandle = await nativeAudioRecorder.onVolume(level => {
      if (id !== this.generation || this.status !== "recording") return;
      this.emit("volumeChange", level);
    });
    const interruptHandle = await nativeAudioRecorder.onInterrupted(message => {
      if (id !== this.generation || !["recording", "paused"].includes(this.status)) return;
      this.captureError = message;
      void this.stop();
    });
    this.nativeListenerCleanups.push(
      () => { void volumeHandle.remove().catch(() => {}); },
      () => { void interruptHandle.remove().catch(() => {}); },
    );

    if (id !== this.generation) {
      this.releaseNativeListeners();
      return;
    }

    const started = await nativeAudioRecorder.start(this.profile, this.outputFilename);
    if (id !== this.generation) {
      this.releaseNativeListeners();
      void nativeAudioRecorder.cancel().catch(() => {});
      return;
    }

    this.usingNative = true;
    this.nativeFilePath = started.filePath;
    this.outputFilename = started.fileName || this.outputFilename;
    this.setStatus("recording");
    this.startTimer();
    this.setupMediaSession();
    void this.startForegroundNative(id);
  }

  private async startWeb(id: number, deviceId?: string) {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(typeof window !== "undefined" && window.isSecureContext === false
        ? "O microfone exige um endereço HTTPS ou localhost. No celular, abra o site por HTTPS; HTTP pelo IP da rede não permite gravar."
        : "Este navegador não disponibilizou o microfone. Confira a permissão do site e tente em um navegador atualizado.");
    }
    if (typeof MediaRecorder === "undefined") throw new Error("Este navegador não suporta gravação de áudio. Use um navegador atualizado.");
    // Ask during the click; a separate Permissions API query can stall before the actual prompt.
    const selectedProfile = getRecordingProfile(this.profile);
    const audioConstraints: MediaTrackConstraints = selectedProfile.webConstraints;
    const softConstraintNames = new Set([
      "OverconstrainedError",
      "ConstraintNotSatisfiedError",
      "NotFoundError",
      "DevicesNotFoundError",
    ]);
    let stream: MediaStream;
    try {
      stream = await this.requestMicrophone(
        id,
        deviceId
          ? { audio: { ...audioConstraints, deviceId: { ideal: deviceId } } }
          : { audio: audioConstraints },
      );
    } catch (error: any) {
      if (id !== this.generation || !softConstraintNames.has(error?.name)) throw error;
      stream = await this.requestMicrophone(id, { audio: true });
    }
    if (id !== this.generation) { stream.getTracks().forEach(track => track.stop()); return; }
    this.mediaStream = stream;
    let mimeType: string | undefined;
    for (const type of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm", "audio/aac"]) {
      try { if (MediaRecorder.isTypeSupported(type)) { mimeType = type; break; } } catch {}
    }
    let recorder: MediaRecorder;
    const optionsWithBitrate: MediaRecorderOptions = mimeType
      ? { mimeType, audioBitsPerSecond: selectedProfile.bitrateBps }
      : { audioBitsPerSecond: selectedProfile.bitrateBps };
    try {
      recorder = new MediaRecorder(stream, optionsWithBitrate);
    } catch {
      try { recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {}); }
      catch { recorder = new MediaRecorder(stream); }
    }
    this.mediaRecorder = recorder;
    const extension = this.fileExtension(recorder.mimeType);
    this.outputFilename = `gravacao_ao_vivo_${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
    if (this.completedParts.length) this.backup.beginContinuation(recorder.mimeType, this.outputFilename);
    else void this.backup.begin(this.recordingSessionId, recorder.mimeType, this.outputFilename).catch(() => { if (id === this.generation) this.warnBackup(); });
    recorder.ondataavailable = event => {
      if (id !== this.generation || !event.data?.size) return;
      this.updateDuration(); this.chunks.push(event.data);
      void this.backup.append(event.data, this.elapsedSeconds).catch(() => { if (id === this.generation) this.warnBackup(); });
    };
    recorder.onstop = () => this.finishWeb(id);
    recorder.onerror = () => {
      if (id !== this.generation) return;
      this.captureError = "O navegador interrompeu o microfone. O áudio capturado foi preservado.";
      void this.stop();
    };
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("mute", () => {
        if (id !== this.generation || this.status !== "recording") return;
        this.pause();
        this.emit("error", "O navegador suspendeu o microfone. A gravação foi pausada para evitar trechos sem áudio. Volte para esta aba e toque em Retomar Gravação.");
      });
      track.addEventListener("ended", () => {
        if (id !== this.generation || !["recording", "paused"].includes(this.status)) return;
        this.captureError = "O microfone foi desconectado ou interrompido pelo sistema. O áudio capturado foi preservado.";
        void this.stop();
      }, { once: true });
    }
    recorder.start(1000);
    this.setStatus("recording"); this.startTimer(); this.startAnalyser(stream); this.setupMediaSession();
    void this.requestWakeLock(id);
    void this.startForegroundNative(id);
  }

  private requestMicrophone(id: number, constraints: MediaStreamConstraints): Promise<MediaStream> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, stream?: MediaStream) => {
        if (settled) { stream?.getTracks().forEach(track => track.stop()); return; }
        settled = true; window.clearTimeout(timeout);
        if (id === this.generation) this.cancelStart = null;
        if (error) { stream?.getTracks().forEach(track => track.stop()); reject(error); } else resolve(stream!);
      };
      const timeout = window.setTimeout(() => finish(new Error("A autorização do microfone demorou demais. Permita o acesso no aviso do navegador e tente novamente. Você também pode cancelar e repetir a tentativa.")), MICROPHONE_TIMEOUT_MS);
      this.cancelStart = () => finish(abortError());
      try { navigator.mediaDevices.getUserMedia(constraints).then(stream => finish(id === this.generation ? undefined : abortError(), stream), error => finish(error)); }
      catch (error) { finish(error as Error); }
    });
  }

  public pause(): void {
    if (this.status !== "recording") return;
    if (this.usingNative) {
      this.stopTimer();
      this.setStatus("paused");
      this.emit("volumeChange", 0);
      this.setPlaybackState("paused");
      void nativeAudioRecorder.pause().catch(() => {
        this.emit("error", "Não foi possível pausar a gravação. Tente novamente ou finalize para salvar o áudio.");
      });
      void this.updateForegroundNative("Gravação pausada.");
      return;
    }
    try {
      this.mediaRecorder?.pause(); this.stopTimer(); this.setStatus("paused"); this.stopVolumeMonitoring();
      void this.backup.finish(this.elapsedSeconds).catch(() => this.warnBackup());
      void this.audioContext?.suspend().catch(() => {});
      this.releaseWakeLock(); this.setPlaybackState("paused");
      void this.updateForegroundNative("Gravação pausada.");
    } catch { this.emit("error", "Não foi possível pausar a gravação. Tente novamente ou finalize para salvar o áudio."); }
  }

  public resume(): void {
    if (this.status !== "paused") return;
    if (this.usingNative) {
      this.setStatus("recording");
      this.startTimer();
      this.setPlaybackState("playing");
      const generation = this.generation;
      void nativeAudioRecorder.resume().then(({ resumed }) => {
        if (!resumed) throw new Error("Microfone indisponível");
      }).catch(() => {
        if (generation !== this.generation || this.status !== "recording") return;
        this.captureError = "O microfone não pôde ser reaberto. O áudio capturado foi preservado.";
        void this.stop();
      });
      void this.updateForegroundNative("Sua gravação continua em segundo plano.");
      return;
    }
    if (this.mediaStream?.getAudioTracks().some(track => track.muted)) {
      this.emit("error", "O microfone ainda está suspenso pelo navegador. Mantenha esta aba aberta, confira a permissão e tente retomar novamente."); return;
    }
    try {
      this.mediaRecorder?.resume(); this.setStatus("recording"); this.startTimer();
      void this.audioContext?.resume().catch(() => {});
      this.startVolumeMonitoring(); void this.requestWakeLock(this.generation); this.setPlaybackState("playing");
      void this.updateForegroundNative("Sua gravação continua em segundo plano.");
    } catch { this.emit("error", "Não foi possível retomar o microfone. Finalize para salvar o áudio capturado."); }
  }

  public stop(): Promise<File | null> {
    if (this.finalFile) return Promise.resolve(this.finalFile);
    if (this.stopPromise) return this.stopPromise;
    if (this.status === "idle") return Promise.resolve(null);
    if (this.status === "starting") return Promise.resolve(null);
    const id = this.generation;
    this.setStatus("finishing"); this.stopTimer(); this.stopVolumeMonitoring();
    if (this.usingNative) {
      this.stopPromise = this.stopNative(id);
      return this.stopPromise;
    }
    const recorder = this.mediaRecorder;
    this.stopPromise = new Promise(resolve => { this.resolveStop = resolve; });
    this.scheduleFinalization(id);
    try { if (recorder && recorder.state !== "inactive") recorder.stop(); else if (!recorder) this.finishWeb(id); }
    catch { this.finishWeb(id); }
    return this.stopPromise;
  }

  private async stopNative(id: number): Promise<File | null> {
    try {
      const result = await nativeAudioRecorder.stop();
      if (id !== this.generation) return null;
      this.releaseNativeListeners();
      this.usingNative = false;
      void this.stopForegroundNative();
      this.setPlaybackState("none");
      for (const action of ["play", "pause", "stop"] as const) {
        try { navigator.mediaSession?.setActionHandler(action, null); } catch {}
      }

      if (result.warning) {
        this.captureError ??= result.warning;
      }
      if (result.durationSeconds && result.durationSeconds > 0) {
        const rounded = Math.round(result.durationSeconds);
        if (rounded > this.elapsedSeconds) {
          this.elapsedSeconds = rounded;
          this.emit("durationChange", rounded);
        }
      }

      if (result.filePath && result.sizeBytes > 0) {
        this.nativeFilePath = result.filePath;
        const fileName = result.fileName || this.outputFilename || "gravacao_ao_vivo.m4a";
        const mimeType = result.mimeType || "audio/mp4";
        this.finalFile = await nativeAudioRecorder.readAsFile(result.filePath, fileName, mimeType);
      } else {
        this.finalFile = null;
        this.nativeFilePath = null;
      }
      if (id !== this.generation) return null;
      if (!this.finalFile && this.completedParts.length) this.restoreLastPart();
      else this.setStatus(this.finalFile ? "ready" : "idle");
      if (this.captureError || !this.finalFile) {
        this.emit("error", this.captureError || "O microfone não produziu áudio. Confira a permissão e inicie uma nova gravação.");
      }
      return this.finalFile;
    } catch (error: any) {
      if (id !== this.generation) return null;
      this.releaseNativeListeners();
      this.usingNative = false;
      void this.stopForegroundNative();
      if (this.completedParts.length) this.restoreLastPart();
      else this.setStatus("idle");
      this.emit("error", error?.message || "Não foi possível finalizar a gravação nativa.");
      return null;
    }
  }

  private scheduleFinalization(id: number) {
    if (this.finalizationTimer !== null) window.clearTimeout(this.finalizationTimer);
    this.finalizationTimer = window.setTimeout(() => {
      this.finalizationTimer = null;
      // Mobile browsers can defer the final dataavailable event while the screen is locked.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      this.captureError ??= "O navegador demorou para finalizar o áudio. O trecho disponível foi preservado para você salvar.";
      this.finishWeb(id);
    }, FINALIZE_TIMEOUT_MS);
  }

  private finishWeb(id: number) {
    if (id !== this.generation || this.finalFile) return;
    const mime = this.mediaRecorder?.mimeType || this.chunks[0]?.type || "audio/webm";
    const blob = new Blob(this.chunks, { type: mime });
    this.finalFile = blob.size ? new File([blob], this.outputFilename, { type: mime }) : null;
    this.chunks = []; this.releaseWebResources();
    if (this.finalFile || this.completedParts.length) void this.backup.finish(this.elapsedSeconds).catch(() => this.warnBackup());
    else void this.backup.clear(this.recordingSessionId).catch(() => {});
    if (!this.finalFile && this.completedParts.length) this.restoreLastPart();
    else this.setStatus(this.finalFile ? "ready" : "idle");
    if (this.captureError || !this.finalFile) this.emit("error", this.captureError || "O microfone não produziu áudio. Confira a permissão e inicie uma nova gravação.");
    this.resolveStop?.(this.finalFile); this.resolveStop = null;
  }

  private restoreLastPart() {
    this.finalFile = this.completedParts.pop() ?? null;
    this.nativeFilePath = this.completedNativePaths.pop() ?? null;
    this.setStatus(this.finalFile ? "ready" : "idle");
  }

  public cancelContinuation(): boolean {
    if (this.status !== "starting" || !this.completedParts.length) return false;
    ++this.generation;
    this.cancelStart?.();
    this.cancelStart = null;
    this.startPromise = null;
    this.restoreLastPart();
    return true;
  }

  public async finalizeParts(): Promise<File[]> {
    const last = await this.stop();
    return last ? [...this.completedParts, last] : [];
  }

  /** Release a finished recording only after the resumable upload succeeds. */
  public async acknowledge(): Promise<void> {
    if (this.status !== "ready") return;
    const pendingPaths = [...this.completedNativePaths, this.nativeFilePath];
    this.nativeFilePath = null;
    this.completedNativePaths = [];
    await Promise.all(pendingPaths.map(path => path ? nativeAudioRecorder.deleteFile(path).catch(() => {}) : undefined));
    await this.backup.clear(this.recordingSessionId);
    this.resetSession();
  }

  public cancel(): void {
    this.backup.cancelRecovery();
    void this.backup.clear(this.recordingSessionId).catch(() => {});
    this.resetSession();
  }

  private resetSession() {
    ++this.generation; this.cancelStart?.(); this.cancelStart = null;
    this.resolveStop?.(null); this.resolveStop = null;
    const recorder = this.mediaRecorder;
    const wasNative = this.usingNative;
    const pendingPath = this.nativeFilePath;
    const earlierPaths = this.completedNativePaths;
    this.completedNativePaths = [];
    this.usingNative = false;
    this.nativeFilePath = null;
    this.releaseNativeListeners();
    this.releaseWebResources();
    if (wasNative && nativeAudioRecorder.isAvailable()) {
      void nativeAudioRecorder.cancel().catch(() => {});
    } else if (pendingPath && nativeAudioRecorder.isAvailable()) {
      void nativeAudioRecorder.deleteFile(pendingPath).catch(() => {});
    }
    for (const path of earlierPaths) void nativeAudioRecorder.deleteFile(path).catch(() => {});
    try { if (recorder && recorder.state !== "inactive") recorder.stop(); } catch {}
    this.startPromise = null; this.stopPromise = null; this.finalFile = null;
    this.chunks = [];
    this.completedParts = [];
    this.accumulatedMs = 0; this.segmentStart = null; this.elapsedSeconds = 0;
    this.emit("durationChange", 0); this.setStatus("idle");
    this.recordingSessionId = "";
  }

  private releaseNativeListeners() {
    const cleanups = this.nativeListenerCleanups.splice(0);
    for (const cleanup of cleanups) {
      try { cleanup(); } catch {}
    }
  }

  private fileExtension(mime: string) { return mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("aac") ? "aac" : "webm"; }

  private flushAudioChunk() {
    if (this.status !== "recording") return;
    try { this.mediaRecorder?.requestData(); } catch {}
  }

  private warnBackup() {
    if (this.backupWarningEmitted) return;
    this.backupWarningEmitted = true;
    this.emit("error", "Não foi possível atualizar a cópia local do áudio. A gravação continua; mantenha esta aba aberta e salve ao finalizar.");
  }

  private async restoreBackup() {
    try {
      if (nativeAudioRecorder.isAvailable()) {
        const pending = await nativeAudioRecorder.getPending();
        if (pending?.filePath && pending.sizeBytes > 0 && this.status === "idle") {
          const parts = pending.parts ?? [pending];
          const files = await Promise.all(parts.map(part => nativeAudioRecorder.readAsFile(
            part.filePath!, part.fileName || "gravacao_ao_vivo.m4a", part.mimeType || "audio/mp4",
          )));
          if (this.status !== "idle") return;
          this.finalFile = files.pop()!;
          this.completedParts = files;
          this.nativeFilePath = parts[parts.length - 1].filePath;
          this.completedNativePaths = parts.slice(0, -1).map(part => part.filePath!);
          this.outputFilename = this.finalFile.name;
          this.nativePartNumber = Number(this.outputFilename.match(/--parte-(\d+)\.(?:m4a|aac)$/i)?.[1] ?? 0);
          this.nativeBaseName = this.outputFilename.replace(/(?:--parte-\d+)?\.(?:m4a|aac)$/i, "");
          this.recordingSessionId = this.nativeBaseName;
          this.elapsedSeconds = Math.round(parts.reduce((duration, part) => duration + (part.durationSeconds ?? 0), 0));
          this.emit("durationChange", this.elapsedSeconds);
          this.setStatus("ready");
          this.emit("error", "Recuperamos a gravação salva no aparelho após uma interrupção.");
          return;
        }
      }
      const recovered = await this.backup.recover();
      if (!recovered || this.status !== "idle") return;
      this.finalFile = recovered.files.pop()!; this.outputFilename = this.finalFile.name;
      this.completedParts = recovered.files;
      this.recordingSessionId = recovered.id; this.elapsedSeconds = recovered.durationSeconds;
      this.emit("durationChange", this.elapsedSeconds); this.setStatus("ready");
      this.emit("error", "Recuperamos o áudio salvo neste navegador após uma interrupção.");
    } catch (error) { console.warn("[recording] Não foi possível recuperar a cópia local:", error); }
  }

  private microphoneError(error: any): string {
    if (error?.code === "PERMISSION_DENIED" || ["NotAllowedError", "PermissionDeniedError"].includes(error?.name)) {
      return "Acesso ao microfone negado. Permita o microfone nas configurações deste site ou do aplicativo e tente novamente.";
    }
    if (["NotFoundError", "DevicesNotFoundError"].includes(error?.name)) return "Nenhum microfone encontrado. Conecte ou habilite um microfone e tente novamente.";
    if (["NotReadableError", "TrackStartError"].includes(error?.name)) return "O microfone está ocupado ou indisponível. Feche outros aplicativos que usam áudio e tente novamente.";
    if (error?.name === "OverconstrainedError") return "O microfone selecionado está indisponível. Selecione outro dispositivo e tente novamente.";
    return error?.message || "Não foi possível iniciar a gravação. Confira a permissão do microfone e tente novamente.";
  }

  private startTimer() {
    this.stopTimer(); this.segmentStart = performance.now();
    this.timerInterval = window.setInterval(() => this.updateDuration(), 500);
  }

  private updateDuration() {
    const next = Math.floor((this.accumulatedMs + (this.segmentStart === null ? 0 : performance.now() - this.segmentStart)) / 1000);
    if (next !== this.elapsedSeconds) { this.elapsedSeconds = next; this.emit("durationChange", next); }
  }

  private stopTimer() {
    if (this.timerInterval !== null) window.clearInterval(this.timerInterval);
    this.timerInterval = null;
    if (this.segmentStart !== null) { this.accumulatedMs += performance.now() - this.segmentStart; this.segmentStart = null; this.updateDuration(); }
  }

  private startAnalyser(stream: MediaStream) {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const context: AudioContext = new AudioCtx(); this.audioContext = context;
      void context.resume().catch(() => {});
      this.analyser = context.createAnalyser(); this.analyser.fftSize = 64;
      context.createMediaStreamSource(stream).connect(this.analyser); this.startVolumeMonitoring();
    } catch { /* Meter failures must not prevent microphone capture. */ }
  }

  private startVolumeMonitoring() {
    this.stopVolumeMonitoring();
    if (!this.analyser) return;
    const values = new Uint8Array(this.analyser.frequencyBinCount);
    const update = () => {
      if (this.status !== "recording" || !this.analyser) return;
      this.analyser.getByteFrequencyData(values);
      this.emit("volumeChange", Math.min(100, Math.round(values.reduce((sum, value) => sum + value, 0) / values.length / 128 * 100)));
      this.animationFrameId = requestAnimationFrame(update);
    };
    this.animationFrameId = requestAnimationFrame(update);
  }

  private stopVolumeMonitoring() {
    if (this.animationFrameId !== null) cancelAnimationFrame(this.animationFrameId);
    this.animationFrameId = null; this.emit("volumeChange", 0);
  }

  private setupMediaSession() {
    if (!navigator.mediaSession) return;
    try { navigator.mediaSession.metadata = new MediaMetadata({ title: "Gravação ao vivo", artist: "HiAnoter" }); } catch {}
    for (const [action, handler] of [["pause", () => this.pause()], ["play", () => this.resume()], ["stop", () => { void this.stop(); }]] as const) {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch {}
    }
    this.setPlaybackState("playing");
  }

  private setPlaybackState(state: MediaSessionPlaybackState) {
    try { if (navigator.mediaSession) navigator.mediaSession.playbackState = state; } catch {}
  }

  private async requestWakeLock(id: number) {
    if (!navigator.wakeLock || this.wakeLock || this.requestingWakeLock) return;
    this.requestingWakeLock = true;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (id !== this.generation || this.status !== "recording") { await lock.release(); return; }
      this.wakeLock = lock;
      lock.addEventListener("release", () => { if (this.wakeLock === lock) this.wakeLock = null; }, { once: true });
    } catch {} finally { this.requestingWakeLock = false; }
  }

  private releaseWakeLock() {
    if (this.wakeLock) { void this.wakeLock.release().catch(() => {}); this.wakeLock = null; }
  }

  // Keep the existing optional shell integration; browser recording does not depend on it.
  private async startForegroundNative(id: number) {
    if (this.foregroundStarted) return;
    this.foregroundStarted = await recordingForeground.start(
      () => id === this.generation && this.status === "recording",
    );
  }

  private async updateForegroundNative(body: string) {
    if (!this.foregroundStarted) return;
    await recordingForeground.update(body);
  }

  private async stopForegroundNative() {
    if (!this.foregroundStarted) return;
    this.foregroundStarted = false;
    await recordingForeground.stop();
  }

  private releaseWebResources() {
    void this.stopForegroundNative();
    if (this.finalizationTimer !== null) window.clearTimeout(this.finalizationTimer);
    this.finalizationTimer = null; this.stopTimer(); this.stopVolumeMonitoring(); this.releaseWakeLock();
    if (this.mediaRecorder) { this.mediaRecorder.ondataavailable = null; this.mediaRecorder.onstop = null; this.mediaRecorder.onerror = null; }
    this.mediaStream?.getTracks().forEach(track => track.stop()); this.mediaStream = null; this.mediaRecorder = null;
    void this.audioContext?.close().catch(() => {}); this.audioContext = null; this.analyser = null;
    this.setPlaybackState("none");
    for (const action of ["play", "pause", "stop"] as const) { try { navigator.mediaSession?.setActionHandler(action, null); } catch {} }
  }
}

export const liveRecordingService = new LiveRecordingService();
