export type RecordingProfileId =
  | "classroom"
  | "echo_room"
  | "clean_room"
  | "studio"
  | "noisy_room";

export interface RecordingProfileOption {
  id: RecordingProfileId;
  label: string;
  shortLabel: string;
  description: string;
  /** Dica técnica resumida exibida no estúdio. */
  detail: string;
  /** Bitrate alvo para gravação (bps). */
  bitrateBps: number;
  /** Constraints Web (navegador/desktop) alinhadas ao perfil acústico. */
  webConstraints: MediaTrackConstraints;
  /** Indica se a melhoria pós-gravação ajuda nesse ambiente. */
  recommendsPreprocessing: boolean;
}

const STORAGE_KEY = "hianoter:recording_profile";
export const DEFAULT_RECORDING_PROFILE: RecordingProfileId = "classroom";

export const RECORDING_PROFILES: readonly RecordingProfileOption[] = [
  {
    id: "classroom",
    label: "Voz distante (ambiente amplo)",
    shortLabel: "Voz distante",
    description: "Ideal quando quem fala está longe do microfone (reuniões grandes, palestras, auditórios ou aulas). Evita cortes de silêncio e preserva vozes baixas.",
    detail: "Sem supressor de ligação · corte de graves (80 Hz) · realce suave de voz",
    bitrateBps: 128_000,
    webConstraints: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
    recommendsPreprocessing: true,
  },
  {
    id: "echo_room",
    label: "Sala com eco",
    shortLabel: "Sala com eco",
    description: "Para salas amplas, auditórios ou paredes vazias com reverberação.",
    detail: "Reduz reverberação grave (125 Hz / 320 Hz) · reforça clareza de consoantes",
    bitrateBps: 128_000,
    webConstraints: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
    recommendsPreprocessing: true,
  },
  {
    id: "clean_room",
    label: "Sala sem eco / Reunião",
    shortLabel: "Sala sem eco",
    description: "Ambiente fechado e equilibrado, mesa de reunião, entrevista ou conversa em distância média.",
    detail: "Captação equilibrada · corte suave de graves (75 Hz) · nivelamento leve",
    bitrateBps: 128_000,
    webConstraints: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
    recommendsPreprocessing: false,
  },
  {
    id: "studio",
    label: "Estúdio / Voz próxima",
    shortLabel: "Estúdio",
    description: "Microfone próximo à boca ou externo. Som limpo, plano e fiel sem ganho automático.",
    detail: "Captação pura · 160 kbps · apenas proteção suave contra saturação",
    bitrateBps: 160_000,
    webConstraints: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
    recommendsPreprocessing: false,
  },
  {
    id: "noisy_room",
    label: "Ambiente barulhento",
    shortLabel: "Barulhento",
    description: "Cafés, escritórios abertos, corredores, ventiladores fortes ou conversas paralelas ao fundo.",
    detail: "Foco na faixa vocal (145 Hz – 7,4 kHz) · redução leve de ruído contínuo",
    bitrateBps: 128_000,
    webConstraints: {
      echoCancellation: false,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
    recommendsPreprocessing: false,
  },
];

export function isRecordingProfileId(value: unknown): value is RecordingProfileId {
  return typeof value === "string" && RECORDING_PROFILES.some((item) => item.id === value);
}

export function getRecordingProfile(id?: string | null): RecordingProfileOption {
  const found = RECORDING_PROFILES.find((item) => item.id === id);
  return found ?? RECORDING_PROFILES[0];
}

export function loadSavedRecordingProfile(): RecordingProfileId {
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    if (isRecordingProfileId(saved)) return saved;
  } catch {
    /* ignore storage errors */
  }
  return DEFAULT_RECORDING_PROFILE;
}

export function saveRecordingProfile(id: RecordingProfileId): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, id);
    }
  } catch {
    /* ignore storage errors */
  }
}
