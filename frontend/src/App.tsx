import { tr, useUiLanguage } from "@/lib/ui-language";
import { AsyncView } from "@/components/ui/async-view";
import { useQueryClient } from "@tanstack/react-query";
import { watchOfflineQueue } from "@/lib/offline-transcription";
import { UploadFlowModal } from "@/components/UploadFlowModal";
import { LiveRecordingStudio } from "@/components/LiveRecordingStudio";
import { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  CalendarDays,
  Check,
  Clock,
  FileAudio,
  FileText,
  HelpCircle,
  Menu,
  Pencil,
  Play,
  Plus,
  UploadCloud,
  User,
} from "lucide-react";
import { WorkspaceMenu } from "@/components/WorkspaceMenu";
import {
  RecordingLibrary,
  getLibraryViewState,
  presetLibraryFilter,
  updateLibraryScroll,
} from "@/components/RecordingLibrary";
import { Logomark } from "@/components/Logo";
import { GettingStarted } from "@/components/GettingStarted";
import { AdPlacement } from "@/components/AdPlacement";
import { GuidedTour } from "@/components/GuidedTour";
import { AuthGate } from "@/components/AuthGate";
import { LiveRecordingBar } from "@/components/LiveRecordingBar";
import { NewSessionModal } from "@/components/NewSessionModal";
import { StartupNotifications } from "@/components/TranscriptionNotifications";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { ConfirmProvider, useConfirm } from "@/components/ui/confirm-dialog";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { QuickScrollWidget } from "@/components/QuickScrollWidget";
import { RECORDINGS_PAGE_SIZE, useHealth, useRecordings } from "@/hooks/queries";
import { useGlobalLiveEvents } from "@/hooks/useRecordingLive";
import { LiveRecordingProvider, useLiveRecording } from "@/context/LiveRecordingContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { formatDate, formatDuration, formatTotalTime, stripMarkdownPreview } from "@/lib/format";
import { STATUS_META, isActive } from "@/lib/status";
import { isNativeApp } from "@/lib/native";
import { useUserName } from "@/lib/user-profile";
import {
  getDayPeriod,
  getGreetingLabel,
  getSessionGreetingSeed,
  pickGreetingPhrase,
} from "@/lib/greetings";
import { NativeBootGate } from "@/components/NativeBootGate";

const DetailView = lazy(() => import("@/components/DetailView").then((m) => ({ default: m.DetailView })));
const SettingsPage = lazy(() => import("@/components/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const MaterialsStudioModal = lazy(() => import("@/components/MaterialsStudioModal").then((m) => ({ default: m.MaterialsStudioModal })));
const OnboardingModal = lazy(() => import("@/components/OnboardingModal").then((m) => ({ default: m.OnboardingModal })));
const loadingView = <p role="status" className="p-4 text-sm text-ink-soft">{tr("Carregando…")}</p>;

const LIBRARY_HASH = "#/library";
const SETTINGS_HASH = "#/settings";

type SettingsSection = "engines" | "notion";
type SettingsOrigin = { hash: string; scrollTop: number };

function isSettingsHash(hash: string) {
  return hash === SETTINGS_HASH || hash.startsWith(`${SETTINGS_HASH}?`);
}

function recordingFromHash(hash: string): string | null {
  if (!hash) return null;
  const m = hash.match(/^#\/?recording\/([^/?#]+)/i);
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
}

const AUDIO_EXTENSIONS = ".mp3,.m4a,.wav,.ogg,.webm,.mp4,.flac,.aac,.wma";
const ACCEPT = "audio/*,video/*,audio/mp4,audio/x-m4a,audio/m4a,application/mp4," + AUDIO_EXTENSIONS;

function isAudioOrVideo(file: File) {
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  return /^(audio|video)\//.test(file.type) || AUDIO_EXTENSIONS.split(",").includes(extension);
}

export default function App() {
  useUiLanguage();
  return (
    <ThemeProvider>
      <ToastProvider>
        <ConfirmProvider>
          <LiveRecordingProvider>
            <NativeBootGate>
              <ErrorBoundary fallbackTitle={tr("Falha na interface")}>
                <AppContent />
              </ErrorBoundary>
              <AuthGate />
            </NativeBootGate>
          </LiveRecordingProvider>
        </ConfirmProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const queryClient = useQueryClient();
  useEffect(() => watchOfflineQueue((id) => {
    void queryClient.invalidateQueries({ queryKey: ["recordings"] });
    void queryClient.invalidateQueries({ queryKey: ["recording", id] });
    void queryClient.invalidateQueries({ queryKey: ["recordings_scoped"] });
  }), [queryClient]);
  useUiLanguage();
  const [hash, setHash] = useState(() => window.location.hash);
  const selectedId = recordingFromHash(hash);
  const libraryOpen = hash === LIBRARY_HASH;
  const settingsOpen = isSettingsHash(hash);
  const settingsSection = settingsOpen ? new URLSearchParams(hash.split("?")[1]).get("section") : null;
  const recordingOrigin = useRef("");
  const settingsOrigin = useRef<SettingsOrigin | null>(null);
  const settingsDirty = useRef(false);
  const confirmingSettingsExit = useRef(false);
  const previousHashRef = useRef(hash);
  const mainRef = useRef<HTMLElement>(null);
  const confirm = useConfirm();
  const [menuOpen, setMenuOpen] = useState(false);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    return localStorage.getItem("hinoter_onboarding_completed") !== "true";
  });
  const [windowDragging, setWindowDragging] = useState(false);
  const [uploadedAudio, setUploadedAudio] = useState<{ file: File; transcriptOnly: boolean } | null>(null);
  const [recordTranscriptOnly, setRecordTranscriptOnly] = useState(
    () => localStorage.getItem("hianoter_record_transcript_only") === "true",
  );
  const [materialsFiles, setMaterialsFiles] = useState<File[] | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const dragCounter = useRef(0);
  const { openStudio, closeStudio, isStudioOpen, status: liveRecordingStatus } = useLiveRecording();
  const showAdPlacements = liveRecordingStatus === "idle" && !isStudioOpen && !settingsOpen && !uploadedAudio && !materialsFiles && !onboardingOpen && !tourOpen && !menuOpen && !newSessionOpen;
  const [studioLoaded, setStudioLoaded] = useState(false);
  useEffect(() => { if (isStudioOpen) setStudioLoaded(true); }, [isStudioOpen]);

  const confirmSettingsExit = useCallback((leave: () => void) => {
    if (!settingsDirty.current) {
      leave();
      return;
    }
    if (confirmingSettingsExit.current) return;
    confirmingSettingsExit.current = true;
    void confirm({
      title: tr("Descartar alterações não salvas?"),
      description: tr("As mudanças feitas nesta tela serão perdidas."),
      tone: "danger",
      confirmLabel: tr("Descartar"),
      cancelLabel: tr("Cancelar"),
    }).then((accepted) => {
      confirmingSettingsExit.current = false;
      if (accepted) {
        settingsDirty.current = false;
        leave();
      }
    });
  }, [confirm]);

  const applyRoute = useCallback((nextHash: string) => {
    setMenuOpen(false);
    if (window.location.hash !== nextHash) window.location.hash = nextHash;
    setHash(nextHash);
  }, []);

  const navigate = useCallback((nextHash: string) => {
    if (isSettingsHash(window.location.hash) && !isSettingsHash(nextHash)) {
      setMenuOpen(false);
      confirmSettingsExit(() => applyRoute(nextHash));
    } else {
      applyRoute(nextHash);
    }
  }, [applyRoute, confirmSettingsExit]);

  const openSettings = useCallback((section?: SettingsSection) => {
    const currentHash = window.location.hash;
    const nextHash = section ? `${SETTINGS_HASH}?section=${section}` : SETTINGS_HASH;
    setMenuOpen(false);
    if (isSettingsHash(currentHash)) {
      if (section && currentHash !== nextHash) {
        window.history.replaceState(window.history.state, "", nextHash);
        setHash(nextHash);
      }
      return;
    }
    const origin: SettingsOrigin = { hash: currentHash, scrollTop: mainRef.current?.scrollTop ?? 0 };
    if (currentHash === LIBRARY_HASH) updateLibraryScroll(origin.scrollTop);
    window.history.pushState({ settingsOrigin: origin }, "", nextHash);
    setHash(nextHash);
  }, []);

  const leaveSettings = useCallback(() => {
    confirmSettingsExit(() => {
      if (settingsOrigin.current) {
        window.history.back();
      } else {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        setHash("");
      }
    });
  }, [confirmSettingsExit]);

  const setSettingsDirty = useCallback((dirty: boolean) => { settingsDirty.current = dirty; }, []);

  const select = (id: string) => {
    if (libraryOpen && mainRef.current) {
      updateLibraryScroll(mainRef.current.scrollTop);
    }
    if (!selectedId) recordingOrigin.current = libraryOpen ? LIBRARY_HASH : "";
    navigate("#/recording/" + encodeURIComponent(id));
  };

  const liveState = useGlobalLiveEvents(select);

  useEffect(() => {
    const onHash = (event: HashChangeEvent) => {
      const nextHash = window.location.hash;
      const previousHash = new URL(event.oldURL).hash;
      if (isSettingsHash(previousHash) && !isSettingsHash(nextHash) && settingsDirty.current) {
        // O navegador já mudou de entrada. Restaure a página enquanto a confirmação está aberta.
        window.history.pushState({ settingsOrigin: settingsOrigin.current }, "", event.oldURL);
        confirmSettingsExit(() => window.history.back());
        return;
      }
      const returningFromSettings = isSettingsHash(previousHash) && settingsOrigin.current?.hash === nextHash;
      if (recordingFromHash(nextHash) && !recordingFromHash(previousHash) && !returningFromSettings) {
        recordingOrigin.current = previousHash === LIBRARY_HASH ? LIBRARY_HASH : "";
      }
      setHash(nextHash);
      setMenuOpen(false);
    };
    const onServerChanged = () => {
      recordingOrigin.current = "";
      settingsDirty.current = false;
      applyRoute("");
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("hinoter:server-changed", onServerChanged);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("hinoter:server-changed", onServerChanged);
    };
  }, [applyRoute, confirmSettingsExit]);

  const returningToLibraryRef = useRef(false);

  useLayoutEffect(() => {
    const main = mainRef.current;
    const prevHash = previousHashRef.current;
    previousHashRef.current = hash;
    returningToLibraryRef.current = hash === LIBRARY_HASH && Boolean(recordingFromHash(prevHash));
    if (!main) return;
    if (isSettingsHash(hash)) {
      settingsOrigin.current = window.history.state?.settingsOrigin ?? null;
      if (!isSettingsHash(prevHash)) main.scrollTop = 0;
    } else if (isSettingsHash(prevHash) && settingsOrigin.current?.hash === hash) {
      main.scrollTop = settingsOrigin.current.scrollTop;
    } else {
      main.scrollTop = returningToLibraryRef.current ? getLibraryViewState().scrollTop : 0;
    }
  }, [hash]);

  // O foco vai em efeito passivo: roda depois de o menu devolver o foco ao gatilho.
  useEffect(() => {
    if (hash !== LIBRARY_HASH) return;
    const main = mainRef.current;
    const saved = getLibraryViewState();
    if (returningToLibraryRef.current && saved.lastSelectedId && main) {
      const frame = requestAnimationFrame(() => {
        const card = main.querySelector<HTMLButtonElement>(
          `[data-recording-id="${CSS.escape(saved.lastSelectedId as string)}"]`,
        );
        if (card) {
          card.focus({ preventScroll: true });
          const cardBounds = card.getBoundingClientRect();
          const viewport = main.getBoundingClientRect();
          if (cardBounds.top < viewport.top || cardBounds.bottom > viewport.bottom) {
            card.scrollIntoView({ block: "nearest" });
          }
        } else {
          document.getElementById("library-title")?.focus({ preventScroll: true });
        }
      });
      return () => cancelAnimationFrame(frame);
    }
    document.getElementById("library-title")?.focus({ preventScroll: true });
  }, [hash]);

  // Permite que qualquer erro/toast abra as Configurações diretamente na seção correspondente
  useEffect(() => {
    const handleOpenSettings = (event: Event) => {
      const custom = event as CustomEvent<{ focus?: SettingsSection } | undefined>;
      openSettings(custom.detail?.focus);
    };
    window.addEventListener("hinoter:open-settings", handleOpenSettings);
    return () => window.removeEventListener("hinoter:open-settings", handleOpenSettings);
  }, [openSettings]);

  // Tour guiado: NÃO abre junto com o onboarding (evita dois overlays).
  // Ele é disparado ao concluir o onboarding ou pelo botão "Ver tour".
  useEffect(() => {
    const start = () => setTourOpen(true);
    window.addEventListener("hinoter:start-tour", start);
    return () => window.removeEventListener("hinoter:start-tour", start);
  }, []);

  // Botão "voltar" do Android: fecha overlays antes de sair do app.
  useEffect(() => {
    if (!isNativeApp()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    let disposed = false;
    import("@capacitor/app")
      .then(({ App: CapApp }) =>
        CapApp.addListener("backButton", () => {
          if (disposed) return;
          // Overlays podem capturar o evento (cancelable) para se fecharem sozinhos.
          const backEvent = new CustomEvent("hinoter:back", { bubbles: true, cancelable: true });
          const handled = !document.dispatchEvent(backEvent);
          if (handled) return;
          void (async () => {
            if (isSettingsHash(window.location.hash)) {
              leaveSettings();
              return;
            }
            if (window.location.hash && window.location.hash !== "#/") {
              window.location.hash = recordingFromHash(window.location.hash) ? recordingOrigin.current : "";
              return;
            }
            await CapApp.minimizeApp();
          })();
        }),
      )
      .then((h) => {
        if (disposed) void h.remove();
        else handle = h;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, [leaveSettings]);

  const closeTour = () => {
    setTourOpen(false);
    try {
      localStorage.setItem("hinoter_tour_done", "true");
    } catch {
      /* ignore */
    }
  };

  const handleOnboardingClose = () => {
    setOnboardingOpen(false);
    try {
      localStorage.setItem("hinoter_onboarding_completed", "true");
    } catch {
      /* ignore */
    }
    // Encadeia o tour só depois que o onboarding some (e apenas uma vez)
    if (localStorage.getItem("hinoter_tour_done") !== "true") {
      window.setTimeout(() => setTourOpen(true), 450);
    }
  };

  const maxUploadMb = useHealth().data?.max_upload_mb ?? 300;
  const toast = useToast();
  const pickFiles = useCallback((files: File[], transcriptOnly = false) => {
    if (files.length === 0) return;
    if (files.length === 1 && isAudioOrVideo(files[0])) {
      if (files[0].size > maxUploadMb * 1024 * 1024) {
        toast.error(tr("Arquivo acima do limite de {0} MB.", { 0: maxUploadMb }));
        return;
      }
      setUploadedAudio({ file: files[0], transcriptOnly });
    } else if (transcriptOnly) {
      toast.error(tr("Selecione um arquivo de áudio ou vídeo."));
    } else {
      setMaterialsFiles(files);
    }
  }, [maxUploadMb, toast]);

  // Global window drag and drop
  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragCounter.current += 1;
      if (e.dataTransfer?.types?.includes("Files")) {
        setWindowDragging(true);
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounter.current -= 1;
      if (dragCounter.current <= 0) {
        setWindowDragging(false);
        dragCounter.current = 0;
      }
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
    };

    const handleDrop = (e: DragEvent) => {
      const handled = e.defaultPrevented;
      e.preventDefault();
      dragCounter.current = 0;
      setWindowDragging(false);
      if (handled) return;
      if (e.dataTransfer?.files) pickFiles(Array.from(e.dataTransfer.files));
    };

    window.addEventListener("dragenter", handleDragEnter);
    window.addEventListener("dragleave", handleDragLeave);
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("drop", handleDrop);

    return () => {
      window.removeEventListener("dragenter", handleDragEnter);
      window.removeEventListener("dragleave", handleDragLeave);
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("drop", handleDrop);
    };
  }, [pickFiles]);

  const onBackFromRecording = () => navigate(recordingOrigin.current);
  const openNewSession = () => {
    setMenuOpen(false);
    setNewSessionOpen(true);
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importTranscriptOnly = useRef(false);
  const openImportPicker = (allFiles = false, transcriptOnly = false) => {
    const input = fileInputRef.current;
    if (!input) return;
    importTranscriptOnly.current = transcriptOnly;
    input.accept = allFiles ? "*/*" : ACCEPT;
    input.multiple = allFiles && !transcriptOnly;
    input.value = "";
    input.click();
  };

  const openRecording = (transcriptOnly = false) => {
    if (liveRecordingStatus === "idle") {
      setRecordTranscriptOnly(transcriptOnly);
      localStorage.setItem("hianoter_record_transcript_only", String(transcriptOnly));
    }
    openStudio();
  };

  return (
    <div className="liquid-shell relative flex h-full min-h-[100dvh] w-full overflow-hidden bg-paper">

      <a href="#conteudo" className="skip-link" onClick={(event) => {
        event.preventDefault();
        mainRef.current?.focus();
      }}>
        {tr("Pular para o conteúdo")}
      </a>

      {/* Global Drag & Drop Overlay */}
      {windowDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md animate-fade-in">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent bg-paper/95 p-8 sm:p-12 text-center shadow-2xl animate-scale-in max-w-sm sm:max-w-md mx-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent text-white shadow-lg">
              <UploadCloud className="h-8 w-8 animate-pulse-soft motion-reduce:animate-none" />
            </div>
            <h3 className="text-lg sm:text-xl font-bold text-ink">{tr("Solte os arquivos aqui")}</h3>
            <p className="text-xs sm:text-sm text-ink-soft">
              {tr("Áudio, vídeo ou documentos")}
            </p>
          </div>
        </div>
      )}

      {/* Upload Flow Modal */}
      {uploadedAudio && (
        <AsyncView modal onDismiss={() => setUploadedAudio(null)} fallback={loadingView}>
        <UploadFlowModal
          file={uploadedAudio.file}
          transcriptOnly={uploadedAudio.transcriptOnly}
          onClose={() => setUploadedAudio(null)}
          onOpenSettings={() => openSettings()}
          onComplete={(id) => {
            setUploadedAudio(null);
            select(id);
          }}
          onQueued={() => {
            setUploadedAudio(null);
            navigate(LIBRARY_HASH);
          }}
        />
        </AsyncView>
      )}

      {materialsFiles && (
        <AsyncView modal onDismiss={() => setMaterialsFiles(null)} fallback={loadingView}>
          <MaterialsStudioModal
            open
            initialFiles={materialsFiles}
            onClose={() => setMaterialsFiles(null)}
            onCreated={(id) => {
              setMaterialsFiles(null);
              select(id);
            }}
          />
        </AsyncView>
      )}

      {/* Persistent Live Recording Bar (Sticky bottom) */}
      <LiveRecordingBar onFinalize={openStudio} />

      {/* Dedicated Live Recording Studio (Modal/Drawer) */}
      {(studioLoaded || isStudioOpen) && <AsyncView modal active={isStudioOpen} onDismiss={closeStudio} fallback={loadingView}><LiveRecordingStudio
        transcriptOnly={recordTranscriptOnly}
        onCompleted={(id) => select(id)}
        onQueued={() => navigate(LIBRARY_HASH)}
        onOpenSettings={() => openSettings()}
      /></AsyncView>}

      {/* Guided Tour (spotlight) */}
      <GuidedTour open={tourOpen} onClose={closeTour} />
      <StartupNotifications ready={showAdPlacements} />

      <input
        ref={fileInputRef}
        type="file"
        aria-label={tr("Selecionar arquivos")}
        className="sr-only"
        tabIndex={-1}
        accept={ACCEPT}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          pickFiles(files, importTranscriptOnly.current);
        }}
      />
      <NewSessionModal
        open={newSessionOpen}
        onClose={() => setNewSessionOpen(false)}
        maxUploadMb={maxUploadMb}
        onRecord={openRecording}
        onImport={openImportPicker}
        onCreateMaterials={() => setMaterialsFiles([])}
      />

      {menuOpen && (
        <WorkspaceMenu
          currentPage={settingsOpen ? "settings" : libraryOpen ? "library" : selectedId ? undefined : "home"}
          onClose={() => setMenuOpen(false)}
          onHome={() => navigate("")}
          onLibrary={() => navigate(LIBRARY_HASH)}
          onNewSession={openNewSession}
          onSettings={() => openSettings()}
        />
      )}

      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <header className="liquid-topbar z-10 shrink-0 border-b border-line">
          <div className="liquid-container liquid-topbar-inner flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              data-tour="menu"
              aria-label={tr("Abrir menu")}
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
              aria-controls={menuOpen ? "app-menu" : undefined}
              onClick={() => setMenuOpen(true)}
              className="liquid-control flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-subtle"
            >
              <Menu className="size-5" aria-hidden="true" />
            </button>

            <div className="flex items-center gap-2.5">
              <Logomark className="size-8 sm:size-9" />
              <span className="font-serif text-xl font-semibold tracking-tight text-ink sm:text-2xl">HiAnoter</span>
            </div>

            {settingsOpen ? (
              <Button variant="ghost" size="sm" onClick={leaveSettings} aria-label={tr("Voltar das configurações")} className="ml-auto min-h-11 gap-1.5 text-ink-soft">
                <ArrowLeft className="size-4" aria-hidden="true" />
                {tr("Voltar")}
              </Button>
            ) : selectedId && (
              <Button variant="ghost" size="sm" onClick={onBackFromRecording} className="ml-auto min-h-11 gap-1.5 text-ink-soft">
                <ArrowLeft className="size-4" aria-hidden="true" />
                {tr(recordingOrigin.current === LIBRARY_HASH ? "Biblioteca" : "Início")}
              </Button>
            )}
          </div>
        </header>

        {/* Content Body */}
        {liveState === "closed" && <p role="status" className="px-4 py-2 text-xs text-ink-soft">{tr("Reconectando ao servidor. Os dados serão atualizados automaticamente.")}</p>}
        <main id="conteudo" ref={mainRef} tabIndex={-1} className={`liquid-workspace min-w-0 flex-1 overflow-y-auto${settingsOpen ? " settings-workspace" : ""}`}>
          {settingsOpen ? (
            <AsyncView key="settings" fallback={loadingView} onDismiss={leaveSettings}>
              <SettingsPage
                initialFocusSection={settingsSection === "engines" || settingsSection === "notion" ? settingsSection : null}
                onDirtyChange={setSettingsDirty}
                onExit={leaveSettings}
              />
            </AsyncView>
          ) : selectedId ? (
            <AsyncView key="recording" fallback={loadingView}>
              <DetailView
                key={selectedId}
                recordingId={selectedId}
                onBack={onBackFromRecording}
                onOpenSettings={() => openSettings()}
              />
            </AsyncView>
          ) : libraryOpen ? (
            <div className="liquid-container liquid-page">
              <RecordingLibrary onSelect={select} showAdPlacement={showAdPlacements} />
            </div>
          ) : (
            <Welcome
              onSelectRecording={select}
              onOpenLibrary={() => navigate(LIBRARY_HASH)}
              onOpenFailedInLibrary={() => {
                presetLibraryFilter("FAILED");
                navigate(LIBRARY_HASH);
              }}
              onNewSession={openNewSession}
              showAdPlacement={showAdPlacements}
            />
          )}
        </main>
      </div>

      {selectedId && <QuickScrollWidget />}

      {/* Onboarding Automático na Primeira Utilização */}
      {onboardingOpen && <AsyncView modal onDismiss={handleOnboardingClose} fallback={loadingView}><OnboardingModal
        open={onboardingOpen}
        onClose={handleOnboardingClose}
        isReview={false}
      /></AsyncView>}
    </div>
  );
}

function Welcome({
  onSelectRecording,
  onOpenLibrary,
  onOpenFailedInLibrary,
  onNewSession,
  showAdPlacement,
}: {
  onSelectRecording: (id: string) => void;
  onOpenLibrary: () => void;
  onOpenFailedInLibrary: () => void;
  onNewSession: () => void;
  showAdPlacement: boolean;
}) {
  const locale = useUiLanguage();
  const { data: recordings } = useRecordings();
  const [userName, saveUserName] = useUserName();
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  const [now, setNow] = useState(() => new Date());
  const [greetingSeed] = useState(getSessionGreetingSeed);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(new Date());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const period = getDayPeriod(now.getHours());
  const greetingLabel = tr(getGreetingLabel(period));
  const motivationalPhrase = tr(pickGreetingPhrase(period, greetingSeed));
  const needsName = !userName;

  const totalCount = recordings?.length ?? 0;
  const summarizedCount = (recordings ?? []).filter((r) => Boolean(r.summary_preview?.trim())).length;
  const activeCount = (recordings ?? []).filter((r) => isActive(r.status)).length;
  const failedCount = (recordings ?? []).filter((r) => r.status === "FAILED").length;
  const totalDurationSeconds = useMemo(
    () => (recordings ?? []).reduce((acc, r) => acc + (r.duration_seconds > 0 ? r.duration_seconds : 0), 0),
    [recordings],
  );
  const hasSummary = summarizedCount > 0;
  const draft = recordings?.find((recording) => recording.status === "DRAFT");
  const recentResults = (recordings ?? []).filter((recording) =>
    recording.summary_preview?.trim() ||
    (recording.execution_mode !== "MATERIALS" &&
      (recording.status === "SUMMARIZING" || recording.status === "COMPLETED")),
  ).slice(0, 5);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = nameDraft.trim();
    if (!clean) return;
    saveUserName(clean);
    setEditingName(false);
    setNameDraft("");
  };

  return (
    <div className="liquid-container liquid-page liquid-home space-y-5 sm:space-y-6">
      {showAdPlacement && <AdPlacement placement="home" />}

      <section
        className="liquid-hero relative isolate overflow-hidden rounded-3xl"
        aria-labelledby="welcome-title"
      >
        <div className="liquid-hero-body relative">
          <div className="flex flex-col gap-4 sm:gap-6">
            <p className="liquid-hero-date flex items-center gap-2 text-xs font-medium sm:text-sm">
              <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
              <span className="first-letter:uppercase">{now.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}</span>
            </p>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h1
                id="welcome-title"
                aria-labelledby="welcome-label"
                className="liquid-hero-heading liquid-hero-title min-w-0 break-words font-serif font-semibold tracking-tight"
              >
                <span id="welcome-label">{userName ? `${greetingLabel}, ${userName}` : greetingLabel}</span>
                {userName && !editingName && (
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(userName);
                      setEditingName(true);
                    }}
                    title={tr("Alterar nome")}
                    aria-label={tr("Alterar nome")}
                    className="liquid-hero-edit liquid-control ml-1 inline-flex size-11 items-center justify-center rounded-full align-middle"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              </h1>

              <p className="liquid-hero-caption max-w-xl text-sm leading-relaxed sm:text-base">
                {motivationalPhrase}
              </p>
            </div>

            {/* Single Unified Primary Action Button */}
            <div className="shrink-0">
              <button
                type="button"
                data-tour="record"
                onClick={onNewSession}
                className="liquid-hero-action liquid-control group flex min-h-[3.25rem] max-w-full items-center justify-between gap-3 rounded-full px-4 py-2.5 text-left touch-tap"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Plus className="size-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm sm:text-[15px] font-semibold leading-tight">
                      {tr("Nova sessão")}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-tight">
                      {tr("Gravar, importar ou documentos")}
                    </span>
                  </span>
                </span>
                <ArrowUpRight
                  className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Compact invite when user has no name yet, expanding only on demand */}
          {needsName && !editingName && (
            <div className="mt-2.5">
              <button
                type="button"
                onClick={() => {
                  setNameDraft("");
                  setEditingName(true);
                }}
                className="liquid-hero-edit liquid-control inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium touch-tap"
              >
                <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tr("Personalizar saudação")}</span>
              </button>
            </div>
          )}
          {editingName && (
            <form
              onSubmit={handleSaveName}
              className="mt-3 flex max-w-md flex-col items-stretch gap-2 rounded-2xl border border-line bg-surface2 p-2.5 xs:flex-row xs:items-center sm:p-3"
            >
              <div className="flex flex-1 items-center gap-2 rounded-xl bg-surface border border-line/80 px-3 py-1.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
                <User className="h-3.5 w-3.5 shrink-0 text-accent-ink" aria-hidden="true" />
                <input
                  type="text"
                  autoFocus
                  maxLength={40}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  aria-label={tr("Como podemos te chamar?")}
                  placeholder={tr("Como podemos te chamar?")}
                  className="min-h-8 w-full bg-transparent text-xs sm:text-sm text-ink placeholder:text-ink-faint focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!nameDraft.trim()}
                  className="flex-1 xs:flex-initial justify-center min-h-9 px-3.5 text-xs"
                >
                  <Check className="h-3.5 w-3.5" />
                  {tr("Salvar")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditingName(false);
                    setNameDraft("");
                  }}
                  className="min-h-9 px-2.5 text-xs"
                >
                  {tr("Cancelar")}
                </Button>
              </div>
            </form>
          )}
        </div>
        <div className="liquid-hero-signal" aria-hidden="true">
          <Logomark className="liquid-hero-mark size-[4.25rem] sm:size-20" />
          <SignalBars count={60} />
          <div className="liquid-signal-ticks font-mono"><span>00:00</span><span>00:12</span><span>00:24</span><span>00:36</span></div>
        </div>
      </section>

      {totalCount > 0 && (
        <div className="liquid-surface liquid-metrics rounded-2xl border border-line bg-surface text-xs text-ink-soft">
          {totalCount >= RECORDINGS_PAGE_SIZE && (
            <span className="liquid-metrics-note">{tr("Estatísticas das sessões carregadas")}</span>
          )}
          <div className="liquid-metrics-grid">
            <div className="liquid-metric">
              <AudioLines className="size-4 text-accent-ink" aria-hidden="true" />
              <strong>{totalCount}</strong>
              <span>{totalCount === 1 ? tr("sessão") : tr("sessões")}</span>
            </div>
            <div className="liquid-metric">
              <FileText className="size-4 text-accent-ink" aria-hidden="true" />
              <strong>{summarizedCount}</strong>
              <span>{summarizedCount === 1 ? tr("resumo pronto") : tr("resumos prontos")}</span>
            </div>
            {totalDurationSeconds > 0 && (
              <div className="liquid-metric">
                <Clock className="size-4 text-accent-ink" aria-hidden="true" />
                <strong>{formatTotalTime(totalDurationSeconds)}</strong>
                <span>{tr("em áudio")}</span>
              </div>
            )}
          </div>
          {(activeCount > 0 || failedCount > 0) && <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 sm:px-5">
            {activeCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-ink">
                <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
                {activeCount} {tr("em andamento")}
              </span>
            )}
            {failedCount > 0 && (
              <button
                type="button"
                onClick={onOpenFailedInLibrary}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-danger-line bg-danger-bg px-3 text-xs font-semibold text-danger-fg transition-opacity hover:opacity-90 touch-tap"
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {failedCount} {failedCount === 1 ? tr("falha") : tr("falhas")}
              </button>
            )}
          </div>}
        </div>
      )}

      <div className={draft ? "liquid-home-grid" : undefined}>
        <section aria-labelledby="recent-title" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 id="recent-title" className="liquid-section-title">
              {tr("Resultados recentes")}
            </h2>
            <Button data-tour="library" variant="surface" onClick={onOpenLibrary} className="min-h-11 gap-2">
              {tr("Abrir biblioteca")}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
          {recentResults.length ? (
            <ul className="liquid-results divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {recentResults.map((recording) => {
                const summary = stripMarkdownPreview(recording.summary_preview);
                const Icon = summary ? FileText : AudioLines;
                return (
                  <li key={recording.id}>
                    <button
                      type="button"
                      onClick={() => onSelectRecording(recording.id)}
                      className="liquid-result-row liquid-control group grid min-h-[4.5rem] w-full items-center gap-2.5 p-3 text-left hover:bg-surface2 sm:gap-4 sm:px-4"
                    >
                      <span className="liquid-icon flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block [overflow-wrap:anywhere] text-sm font-semibold text-ink group-hover:text-accent-ink sm:text-base">{recording.title}</span>
                        <span className="mt-0.5 block [overflow-wrap:anywhere] text-sm leading-snug text-ink-soft">
                          {summary || tr("Transcrição")}
                        </span>
                        <span className="mt-1 block text-xs text-ink-soft">{formatDate(recording.created_at)}</span>
                      </span>
                      <span className="liquid-result-state flex items-center gap-2 justify-self-end">
                        <StatusBadge status={recording.status} />
                        <ArrowRight className="size-4 shrink-0 text-ink-soft group-hover:text-accent-ink" aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="liquid-surface rounded-2xl border border-line bg-surface p-4 text-sm text-ink-soft">
              {tr("As transcrições e os resumos prontos aparecem aqui.")}
            </p>
          )}
        </section>
        {draft && (
          <section aria-labelledby="draft-title" className="min-w-0 space-y-3">
            <h2 id="draft-title" className="liquid-section-title">{tr("Continuar sessão")}</h2>
            <div className="liquid-draft-card liquid-surface grid gap-3 rounded-2xl border border-line bg-surface p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="liquid-icon grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
                  <FileAudio className="size-5" aria-hidden="true" />
                </span>
                <StatusBadge status={draft.status} />
              </div>
              <h3 className="font-serif text-xl font-semibold leading-tight text-ink [overflow-wrap:anywhere]">{draft.title}</h3>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
                <span>{formatDate(draft.created_at)}</span>
                {draft.duration_seconds > 0 && <span>{formatDuration(draft.duration_seconds)}</span>}
                {Boolean(draft.documents_count) && <span>{draft.documents_count} {tr("anexo(s)")}</span>}
              </p>
              <SignalBars count={36} />
              <Button variant="surface" className="min-h-11" onClick={() => onSelectRecording(draft.id)}>
                <Play className="size-4" aria-hidden="true" /> {tr("Abrir rascunho salvo")} <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </section>
        )}
      </div>

      <GettingStarted hasRecordings={totalCount > 0} hasSummary={hasSummary} />

      <section
        className="liquid-surface rounded-2xl border border-line/80 bg-surface/75 p-4"
        aria-labelledby="workspace-help"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="workspace-help" className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-soft">
            <HelpCircle className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
            {tr("Ajuda")}
          </h2>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("hinoter:start-tour"))}
            className="text-xs font-semibold text-accent-ink hover:underline"
          >
            {tr("Ver tour")}
          </button>
        </div>
        <details className="mt-1.5 text-xs">
          <summary className="cursor-pointer py-1.5 text-ink-soft hover:text-ink transition-colors">
            {tr("O que significam os estados?")}
          </summary>
          <ul className="mt-2 space-y-2 pb-1">
            {(["DRAFT", "QUEUED", "TRANSCRIBING", "SUMMARIZING", "COMPLETED", "FAILED"] as const).map((s) => (
              <li key={s} className="flex items-start gap-2">
                <StatusBadge status={s} className="shrink-0" />
                <span className="leading-relaxed text-ink-faint">{STATUS_META[s].description}</span>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}

function SignalBars({ count }: { count: number }) {
  return (
    <div className="liquid-signal-bars" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => {
        const envelope = Math.pow(Math.sin(Math.PI * (index + 1) / (count + 1)), 0.4);
        const height = 10 + envelope * (30 * Math.abs(Math.sin(index * 0.66)) + 52 * Math.abs(Math.sin(index * 2.14)));
        return <i key={index} style={{ height: `${Math.round(height)}%`, animationDelay: `${index * 8}ms` }} />;
      })}
    </div>
  );
}
