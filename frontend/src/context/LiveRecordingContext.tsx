import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import {
  liveRecordingService,
  type LiveRecordingStatus,
} from "@/services/liveRecordingService";
import type { SummaryStyle } from "@/types";
import type { RecordingNotificationPermission } from "@/lib/recording-notifications";
import type { RecordingProfileId } from "@/lib/recording-profiles";

export interface LiveNote {
  id: string;
  timestamp: number;
  text: string;
}

export interface LiveAttachedDocument {
  id: string;
  file: File;
  name: string;
  type: string;
}

interface LiveRecordingContextValue {
  status: LiveRecordingStatus;
  durationSeconds: number;
  attachedDocuments: LiveAttachedDocument[];
  sessionNotes: LiveNote[];
  selectedStyle: SummaryStyle;
  recordingProfile: RecordingProfileId;
  isNativeRecorder: boolean;
  isStudioOpen: boolean;
  errorMessage: string | null;
  notificationPermission: RecordingNotificationPermission;
  enableNotifications: () => Promise<RecordingNotificationPermission>;

  startRecording: (deviceId?: string, profile?: RecordingProfileId) => Promise<void>;
  setRecordingProfile: (profile: RecordingProfileId) => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopAndFinalize: () => Promise<{
    audioFile: File;
    documents: File[];
    notes: LiveNote[];
    summaryStyle: SummaryStyle;
  } | null>;
  cancelRecording: () => void;
  acknowledgeRecording: () => Promise<void>;

  addLiveNote: (text: string) => void;
  removeLiveNote: (id: string) => void;
  attachLiveDocument: (file: File) => void;
  removeLiveDocument: (id: string) => void;
  setSelectedStyle: (style: SummaryStyle) => void;
  openStudio: () => void;
  closeStudio: () => void;
  clearError: () => void;
}

const LiveRecordingContext = createContext<LiveRecordingContextValue | null>(null);

export function LiveRecordingProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<LiveRecordingStatus>(liveRecordingService.getStatus());
  const [durationSeconds, setDurationSeconds] = useState(liveRecordingService.getDuration());
  const [attachedDocuments, setAttachedDocuments] = useState<LiveAttachedDocument[]>([]);
  const [sessionNotes, setSessionNotes] = useState<LiveNote[]>([]);
  const [selectedStyle, setSelectedStyle] = useState<SummaryStyle>("ABSTRACT");
  const [recordingProfile, setRecordingProfileState] = useState<RecordingProfileId>(liveRecordingService.getProfile());
  const isNativeRecorder = liveRecordingService.isUsingNativeRecorder();
  const [isStudioOpen, setIsStudioOpen] = useState(liveRecordingService.getStatus() === "ready");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState(liveRecordingService.getNotificationPermission());

  useEffect(() => {
    const unsubStatus = liveRecordingService.on("statusChange", (s) => {
      setStatus(s);
      if (s === "recording") {
        setErrorMessage(null);
      }
      if (s === "ready") setIsStudioOpen(true);
    });

    const unsubDuration = liveRecordingService.on("durationChange", (d) => {
      setDurationSeconds(d);
    });


    const unsubError = liveRecordingService.on("error", (err) => {
      setErrorMessage(err);
    });
    const unsubNotification = liveRecordingService.on("notificationChange", setNotificationPermission);
    const unsubProfile = liveRecordingService.on("profileChange", setRecordingProfileState);
    const unsubOpen = liveRecordingService.on("openStudio", () => setIsStudioOpen(true));

    setStatus(liveRecordingService.getStatus());
    setDurationSeconds(liveRecordingService.getDuration());
    setRecordingProfileState(liveRecordingService.getProfile());
    if (liveRecordingService.getStatus() === "ready") setIsStudioOpen(true);

    return () => {
      unsubStatus();
      unsubDuration();
      unsubError();
      unsubNotification();
      unsubProfile();
      unsubOpen();
    };
  }, []);

  const startRecording = async (deviceId?: string, profile?: RecordingProfileId) => {
    try {
      setErrorMessage(null);
      setIsStudioOpen(true);
      await liveRecordingService.start(deviceId, profile ?? recordingProfile);
    } catch (err: any) {
      setErrorMessage(err.message || "Erro ao iniciar gravação.");
      throw err;
    }
  };

  const setRecordingProfile = (profile: RecordingProfileId) => {
    liveRecordingService.setProfile(profile);
  };

  const pauseRecording = () => {
    liveRecordingService.pause();
  };

  const resumeRecording = () => {
    liveRecordingService.resume();
  };

  const stopAndFinalize = async () => {
    const audioFile = await liveRecordingService.stop();
    if (!audioFile) return null;

    const result = {
      audioFile,
      documents: attachedDocuments.map((d) => d.file),
      notes: [...sessionNotes],
      summaryStyle: selectedStyle,
    };

    return result;
  };

  const acknowledgeRecording = async () => {
    await liveRecordingService.acknowledge();
    setAttachedDocuments([]);
    setSessionNotes([]);
    setErrorMessage(null);
  };

  const openStudio = () => {
    const current = liveRecordingService.getStatus();
    setStatus(current);
    setIsStudioOpen(true);
  };

  const closeStudio = () => {
    // Only cancel if we're in a non-active state (idle/starting)
    // If recording or paused, just minimize (close the modal, keep recording)
    const current = liveRecordingService.getStatus();
    if (current === "starting") {
      liveRecordingService.cancel();
    }
    setIsStudioOpen(false);
  };

  const cancelRecording = () => {
    liveRecordingService.cancel();
    setAttachedDocuments([]);
    setSessionNotes([]);
    setStatus("idle");
    setIsStudioOpen(false);
  };

  const addLiveNote = (text: string) => {
    if (!text.trim()) return;
    const newNote: LiveNote = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: durationSeconds,
      text: text.trim(),
    };
    setSessionNotes((prev) => [...prev, newNote]);
  };

  const removeLiveNote = (id: string) => {
    setSessionNotes((prev) => prev.filter((n) => n.id !== id));
  };

  const attachLiveDocument = (file: File) => {
    const ext = file.name.split(".").pop() || "doc";
    const newDoc: LiveAttachedDocument = {
      id: Math.random().toString(36).substring(2, 9),
      file,
      name: file.name,
      type: ext.toUpperCase(),
    };
    setAttachedDocuments((prev) => [...prev, newDoc]);
  };

  const removeLiveDocument = (id: string) => {
    setAttachedDocuments((prev) => prev.filter((d) => d.id !== id));
  };

  const clearError = () => setErrorMessage(null);

  return (
    <LiveRecordingContext.Provider
      value={{
        status,
        durationSeconds,
        attachedDocuments,
        sessionNotes,
        selectedStyle,
        recordingProfile,
        isNativeRecorder,
        isStudioOpen,
        errorMessage,
        notificationPermission,
        enableNotifications: () => liveRecordingService.enableNotifications(),
        startRecording,
        setRecordingProfile,
        pauseRecording,
        resumeRecording,
        stopAndFinalize,
        cancelRecording,
        acknowledgeRecording,
        addLiveNote,
        removeLiveNote,
        attachLiveDocument,
        removeLiveDocument,
        setSelectedStyle,
        openStudio,
        closeStudio,
        clearError,
      }}
    >
      {children}
    </LiveRecordingContext.Provider>
  );
}

export function useLiveRecording() {
  const ctx = useContext(LiveRecordingContext);
  if (!ctx) {
    throw new Error("useLiveRecording must be used within a LiveRecordingProvider");
  }
  return ctx;
}

const subscribeVolume = (notify: () => void) => liveRecordingService.on("volumeChange", notify);
const getVolume = () => liveRecordingService.getVolumeLevel();

/** Só os medidores acompanham o áudio a cada quadro, sem atualizar toda a aplicação. */
export function useLiveVolume() {
  return useSyncExternalStore(subscribeVolume, getVolume, () => 0);
}
