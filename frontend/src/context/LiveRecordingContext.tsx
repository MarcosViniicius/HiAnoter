import React, { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  liveRecordingService,
  type LiveRecordingStatus,
} from "@/services/liveRecordingService";
import {
  clearLiveSessionDraft,
  loadLiveSessionDraft,
  saveLiveSessionDraft,
} from "@/lib/live-session-storage";
import type { SessionContext, SummaryStyle } from "@/types";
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
  customTitle: string;
  selectedStyle: SummaryStyle;
  languageOverride: string | null;
  audioPreprocessing: boolean;
  transcriptionDetails: SessionContext;
  recordingProfile: RecordingProfileId;
  isNativeRecorder: boolean;
  isStudioOpen: boolean;
  errorMessage: string | null;
  draftBackupFailed: boolean;
  notificationPermission: RecordingNotificationPermission;
  enableNotifications: () => Promise<RecordingNotificationPermission>;

  startRecording: (deviceId?: string, profile?: RecordingProfileId, continuing?: boolean) => Promise<void>;
  setRecordingProfile: (profile: RecordingProfileId) => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopAndFinalize: () => Promise<{
    audioFile: File;
    continuationFiles: File[];
    documents: File[];
    notes: LiveNote[];
    summaryStyle: SummaryStyle;
    title: string;
    languageOverride: string | null;
    audioPreprocessing: boolean;
    transcriptionDetails: SessionContext;
  } | null>;
  cancelRecording: () => void;
  acknowledgeRecording: () => Promise<void>;

  addLiveNote: (text: string) => void;
  removeLiveNote: (id: string) => void;
  attachLiveDocument: (file: File) => void;
  removeLiveDocument: (id: string) => void;
  setCustomTitle: (title: string) => void;
  setSelectedStyle: (style: SummaryStyle) => void;
  setLanguageOverride: (language: string | null) => void;
  setAudioPreprocessing: (enabled: boolean) => void;
  setTranscriptionDetails: (details: SessionContext) => void;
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
  const [customTitle, setCustomTitle] = useState("");
  const [selectedStyle, setSelectedStyle] = useState<SummaryStyle>("ABSTRACT");
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [audioPreprocessing, setAudioPreprocessing] = useState(false);
  const [transcriptionDetails, setTranscriptionDetails] = useState<SessionContext>({});
  const [hydrated, setHydrated] = useState(false);
  const [draftBackupFailed, setDraftBackupFailed] = useState(false);
  const [recordingProfile, setRecordingProfileState] = useState<RecordingProfileId>(liveRecordingService.getProfile());
  const isNativeRecorder = liveRecordingService.isUsingNativeRecorder();
  const [isStudioOpen, setIsStudioOpen] = useState(liveRecordingService.getStatus() === "ready");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState(liveRecordingService.getNotificationPermission());

  const attachedDocumentsRef = useRef<LiveAttachedDocument[]>(attachedDocuments);
  attachedDocumentsRef.current = attachedDocuments;
  const sessionNotesRef = useRef<LiveNote[]>(sessionNotes);
  sessionNotesRef.current = sessionNotes;
  const selectedStyleRef = useRef<SummaryStyle>(selectedStyle);
  selectedStyleRef.current = selectedStyle;
  const sessionSettingsRef = useRef({ title: customTitle, languageOverride, audioPreprocessing, transcriptionDetails });
  sessionSettingsRef.current = { title: customTitle, languageOverride, audioPreprocessing, transcriptionDetails };
  const resetVersionRef = useRef(0);
  const hydrationPromiseRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const versionAtMount = resetVersionRef.current;
    const p = loadLiveSessionDraft()
      .then((restored) => {
        if (!restored || resetVersionRef.current !== versionAtMount) return;
        if (restored.documents.length > 0) {
          setAttachedDocuments((prev) => {
            const seen = new Set(prev.map((d) => d.id));
            const merged = [...restored.documents.filter((d) => !seen.has(d.id)), ...prev];
            attachedDocumentsRef.current = merged;
            return merged;
          });
        }
        if (restored.notes.length > 0) {
          setSessionNotes((prev) => {
            const seen = new Set(prev.map((n) => n.id));
            const merged = [...restored.notes.filter((n) => !seen.has(n.id)), ...prev];
            sessionNotesRef.current = merged;
            return merged;
          });
        }
        if (restored.customTitle) {
          setCustomTitle((prev) => prev || restored.customTitle);
        }
        if (restored.selectedStyle && restored.selectedStyle !== "ABSTRACT") {
          setSelectedStyle((prev) => {
            const next = prev === "ABSTRACT" ? restored.selectedStyle : prev;
            selectedStyleRef.current = next;
            return next;
          });
        }
        if (restored.languageOverride !== null) {
          setLanguageOverride((prev) => prev ?? restored.languageOverride);
        }
        if (restored.audioPreprocessing) {
          setAudioPreprocessing((prev) => prev || restored.audioPreprocessing);
        }
        if (restored.transcriptionDetails) {
          setTranscriptionDetails((current) => ({ ...restored.transcriptionDetails, ...current }));
        }
      })
      .finally(() => {
        setHydrated(true);
      });
    hydrationPromiseRef.current = p;
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    let current = true;
    void saveLiveSessionDraft({
      documents: attachedDocuments,
      notes: sessionNotes,
      customTitle,
      selectedStyle,
      languageOverride,
      audioPreprocessing,
      transcriptionDetails,
    }).then((saved) => {
      if (current) setDraftBackupFailed(!saved && (attachedDocuments.length > 0 || sessionNotes.length > 0));
    });
    return () => { current = false; };
  }, [hydrated, attachedDocuments, sessionNotes, customTitle, selectedStyle, languageOverride, audioPreprocessing, transcriptionDetails]);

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

  const startRecording = async (deviceId?: string, profile?: RecordingProfileId, continuing = false) => {
    try {
      setErrorMessage(null);
      setIsStudioOpen(true);
      if (continuing) await liveRecordingService.continueRecording(deviceId, profile ?? recordingProfile);
      else await liveRecordingService.start(deviceId, profile ?? recordingProfile);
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
    await hydrationPromiseRef.current;
    const [audioFile, ...continuationFiles] = await liveRecordingService.finalizeParts();
    if (!audioFile) return null;

    return {
      audioFile,
      continuationFiles,
      documents: attachedDocumentsRef.current.map((d) => d.file),
      notes: [...sessionNotesRef.current],
      summaryStyle: selectedStyleRef.current,
      ...sessionSettingsRef.current,
    };
  };

  const clearContextDraft = async () => {
    resetVersionRef.current += 1;
    attachedDocumentsRef.current = [];
    sessionNotesRef.current = [];
    selectedStyleRef.current = "ABSTRACT";
    setAttachedDocuments([]);
    setSessionNotes([]);
    setCustomTitle("");
    setSelectedStyle("ABSTRACT");
    setLanguageOverride(null);
    setAudioPreprocessing(false);
    setTranscriptionDetails({});
    await clearLiveSessionDraft();
  };

  const acknowledgeRecording = async () => {
    await liveRecordingService.acknowledge();
    await clearContextDraft();
    setErrorMessage(null);
  };

  const openStudio = () => {
    const current = liveRecordingService.getStatus();
    setStatus(current);
    setIsStudioOpen(true);
  };

  const closeStudio = () => {
    // Only cancel if we're in a starting state (waiting for mic permission)
    // If idle, recording, paused, or ready, keep attachments & recording intact
    const current = liveRecordingService.getStatus();
    if (current === "starting") {
      if (!liveRecordingService.cancelContinuation()) liveRecordingService.cancel();
    }
    setIsStudioOpen(false);
  };

  const cancelRecording = () => {
    if (liveRecordingService.cancelContinuation()) return;
    liveRecordingService.cancel();
    void clearContextDraft();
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
    setSessionNotes((prev) => {
      const next = [...prev, newNote];
      sessionNotesRef.current = next;
      return next;
    });
  };

  const removeLiveNote = (id: string) => {
    setSessionNotes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      sessionNotesRef.current = next;
      return next;
    });
  };

  const attachLiveDocument = (file: File) => {
    const ext = file.name.split(".").pop() || "doc";
    const newDoc: LiveAttachedDocument = {
      id: Math.random().toString(36).substring(2, 9),
      file,
      name: file.name,
      type: ext.toUpperCase(),
    };
    setAttachedDocuments((prev) => {
      const next = [...prev, newDoc];
      attachedDocumentsRef.current = next;
      return next;
    });
  };

  const removeLiveDocument = (id: string) => {
    setAttachedDocuments((prev) => {
      const next = prev.filter((d) => d.id !== id);
      attachedDocumentsRef.current = next;
      return next;
    });
  };

  const clearError = () => setErrorMessage(null);

  return (
    <LiveRecordingContext.Provider
      value={{
        status,
        durationSeconds,
        attachedDocuments,
        sessionNotes,
        customTitle,
        selectedStyle,
        languageOverride,
        audioPreprocessing,
        transcriptionDetails,
        recordingProfile,
        isNativeRecorder,
        isStudioOpen,
        errorMessage,
        draftBackupFailed,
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
        setCustomTitle,
        setSelectedStyle,
        setLanguageOverride,
        setAudioPreprocessing,
        setTranscriptionDetails,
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
