import { tr, useUiLanguage } from "@/lib/ui-language";
import { readSessionPosition, saveSessionPosition } from "@/lib/resume-session";
import { useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Gauge,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

const PLAYBACK_SPEEDS = [0.8, 1, 1.25, 1.5, 1.75, 2];

export function Player({
  recordingId,
  duration,
}: {
  recordingId: string;
  duration: number;
}) {
  useUiLanguage();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [resumeAt, setResumeAt] = useState(0);
  const [totalDuration, setTotalDuration] = useState(duration || 0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const speedMenuRef = useRef<HTMLDivElement | null>(null);
  const source = api.audioUrl(recordingId);

  // Atalho global de Espaço (ignora quando o usuário está digitando ou num botão)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowSpeedMenu(false);
        return;
      }
      if (e.code !== "Space" || e.repeat || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.isContentEditable || target?.closest(
        "input, textarea, select, button, a[href], [role=button], [role=tab], [role=option], [role=dialog], [role=alertdialog]",
      )) return;
      const audio = audioRef.current;
      if (!audio) return;
      e.preventDefault();
      if (audio.paused) void audio.play().catch(() => undefined);
      else audio.pause();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Fecha o menu de velocidade ao clicar fora
  useEffect(() => {
    if (!showSpeedMenu) return;
    const onDown = (e: MouseEvent) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(e.target as Node)) {
        setShowSpeedMenu(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showSpeedMenu]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.getAttribute("src") !== source) audio.setAttribute("src", source);
    const saved = readSessionPosition(recordingId).audio;
    const usablePosition = Number.isFinite(saved) && (saved ?? 0) >= 3 ? saved! : 0;
    let lastWrite = 0;
    let touched = false;

    const storePosition = () => {
      if (!touched) return;
      const time = audio.currentTime;
      if (Number.isFinite(time)) saveSessionPosition(recordingId, { audio: audio.ended ? 0 : time });
    };
    const onPlay = () => { touched = true; setIsPlaying(true); setResumeAt(0); };
    const onPause = () => { setIsPlaying(false); storePosition(); };
    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
      if (Date.now() - lastWrite >= 4000) {
        lastWrite = Date.now();
        storePosition();
      }
    };
    const onSeek = () => { touched = true; setResumeAt(0); storePosition(); };
    const onLoadedMetadata = () => {
      if (audio.duration && Number.isFinite(audio.duration)) {
        setTotalDuration(audio.duration);
        if (usablePosition && usablePosition < audio.duration - 1) setResumeAt(usablePosition);
      }
    };
    const onEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
      saveSessionPosition(recordingId, { audio: 0 });
    };

    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("seeked", onSeek);
    window.addEventListener("pagehide", storePosition);
    if (audio.readyState >= 1) onLoadedMetadata();

    return () => {
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("seeked", onSeek);
      window.removeEventListener("pagehide", storePosition);
      storePosition();
      try {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {}
    };
  }, [recordingId, source]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
    } else {
      void audio.play().catch(() => undefined);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = Number(e.target.value);
    setCurrentTime(newTime);
    if (audioRef.current) {
      audioRef.current.currentTime = newTime;
    }
  };

  const skipSeconds = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = Math.max(0, Math.min(totalDuration, audio.currentTime + seconds));
    audio.currentTime = target;
    setCurrentTime(target);
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackRate(speed);
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
    setShowSpeedMenu(false);
  };

  const toggleMute = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const nextMute = !isMuted;
    setIsMuted(nextMute);
    audio.muted = nextMute;
  };

  const progressPct = totalDuration > 0 ? (currentTime / totalDuration) * 100 : 0;

  return (
    <div className="liquid-surface flex flex-col gap-2 rounded-2xl border border-line bg-surface px-3 py-2.5 sm:px-5 sm:py-3">
      <audio
        ref={audioRef}
        preload="metadata"
        data-player="main-recording-player"
        src={source}
      />
      {resumeAt > 0 && (
        <button type="button" className="self-start min-h-11 rounded-xl px-3 text-sm font-semibold text-accent-ink hover:bg-accent-soft"
          onClick={() => {
            const audio = audioRef.current;
            if (!audio) return;
            audio.currentTime = resumeAt;
            void audio.play().catch(() => undefined);
          }}>
          {tr("Retomar áudio em {0}", { 0: formatDuration(resumeAt) })}
        </button>
      )}

      {/* Scrubber track */}
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
        <span className="shrink-0 font-mono text-[11px] sm:text-xs tabular-nums text-ink-soft min-w-[38px] sm:min-w-[42px]">
          {formatDuration(currentTime)}
        </span>

        <div className="relative flex-1 flex items-center h-5">
          <input
            type="range"
            min={0}
            max={totalDuration || 1}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            aria-label={tr("Controle de tempo da gravação")}
          />
          {/* Visual Track */}
          <div className="w-full h-2 rounded-full bg-subtle overflow-hidden relative transition-shadow peer-focus-visible:ring-2 peer-focus-visible:ring-accent/70 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-paper">
            <div
              className="h-full bg-accent transition-all duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {/* Thumb indicator */}
          <div
            className="absolute h-3.5 w-3.5 rounded-full bg-accent border-2 border-white dark:border-paper shadow-sm pointer-events-none transition-all duration-75"
            style={{ left: `calc(${progressPct}% - 7px)` }}
          />
        </div>

        <span className="shrink-0 font-mono text-[11px] sm:text-xs tabular-nums text-ink-faint min-w-[38px] sm:min-w-[42px] text-right">
          {formatDuration(totalDuration || duration)}
        </span>
      </div>

      {/* Control buttons */}
      <div className="flex items-center justify-between gap-2">
        {/* Left controls: Skip -10, Play/Pause, Skip +10 */}
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => skipSeconds(-10)}
            className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl p-2 text-ink-soft hover:bg-subtle hover:text-ink transition-colors touch-tap active:scale-95"
            title={tr("Voltar 10 segundos")}
            aria-label={tr("Voltar 10 segundos")}
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            className="liquid-action liquid-control flex size-11 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-deep touch-tap"
            title={isPlaying ? tr("Pausar (Espaço)") : tr("Reproduzir (Espaço)")}
            aria-label={isPlaying ? tr("Pausar") : tr("Reproduzir")}
          >
            {isPlaying ? (
              <Pause className="h-5 w-5 fill-current" />
            ) : (
              <Play className="h-5 w-5 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => skipSeconds(10)}
            className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl p-2 text-ink-soft hover:bg-subtle hover:text-ink transition-colors touch-tap active:scale-95"
            title={tr("Avançar 10 segundos")}
            aria-label={tr("Avançar 10 segundos")}
          >
            <RotateCw className="h-4 w-4" />
          </button>
        </div>

        {/* Right controls: Speed, Mute / Volume */}
        <div className="flex items-center gap-1.5 sm:gap-2 relative">
          {/* Speed Selector */}
          <div className="relative" ref={speedMenuRef}>
            <button
              type="button"
              onClick={() => setShowSpeedMenu((v) => !v)}
              className="flex min-h-11 sm:min-h-9 items-center gap-1 rounded-xl border border-line bg-surface2 px-2.5 py-1.5 font-mono text-xs font-semibold text-ink hover:bg-surface2/80 transition-colors touch-tap"
              title={tr("Velocidade de reprodução")}
              aria-label={tr("Velocidade de reprodução: {0}x", { 0: playbackRate })}
              aria-haspopup="menu"
              aria-expanded={showSpeedMenu}
            >
              <Gauge className="h-3.5 w-3.5 text-accent-ink" />
              <span>{playbackRate}x</span>
            </button>

            {showSpeedMenu && (
              <div className="liquid-popover absolute bottom-full right-0 z-20 mb-2 flex min-w-[90px] flex-col rounded-xl border border-line bg-paper p-1">
                {PLAYBACK_SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleSpeedChange(s)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-left font-mono text-xs transition-colors",
                      playbackRate === s
                        ? "bg-accent text-white font-semibold"
                        : "text-ink-soft hover:bg-subtle hover:text-ink",
                    )}
                  >
                    {s}x
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Volume Control (desktop/tablet; mobile uses hardware volume) */}
          <div className="hidden xs:flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              className="flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-xl p-2 text-ink-soft hover:bg-subtle hover:text-ink transition-colors touch-tap"
              title={isMuted ? tr("Desmutar") : tr("Mutar")}
              aria-label={isMuted ? tr("Desmutar") : tr("Mutar")}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-danger-fg" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                const newVol = Number(e.target.value);
                setVolume(newVol);
                setIsMuted(newVol === 0);
                if (audioRef.current) {
                  audioRef.current.volume = newVol;
                  audioRef.current.muted = newVol === 0;
                }
              }}
              className="hidden sm:block h-1.5 w-20 cursor-pointer rounded-full bg-subtle accent-accent"
              title={tr("Volume")}
              aria-label={tr("Volume")}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
