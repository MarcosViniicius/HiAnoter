package com.hianoter.app;

import android.media.MediaRecorder;

import java.util.Locale;

/**
 * Perfis acústicos pré-definidos para gravação nativa Android.
 *
 * Nenhum perfil usa VOICE_COMMUNICATION (que ativa noise gate agressivo de ligação
 * telefônica e destrói voz distante em sala de aula).
 */
public enum RecordingProfile {
    CLASSROOM(
            "classroom",
            new int[]{
                    MediaRecorder.AudioSource.UNPROCESSED,
                    MediaRecorder.AudioSource.MIC,
                    MediaRecorder.AudioSource.CAMCORDER,
                    MediaRecorder.AudioSource.DEFAULT
            },
            128_000,
            80.0,       // high-pass: corta ronco de ar-condicionado e mesa
            0.0,        // low-pass desativado
            0.0, 0.0,   // sem corte de médio-grave
            2800.0, 2.5, // realce suave de presença para consoantes à distância
            12.0,       // ganho suave para voz distante (sem gate de silêncio)
            -20.0,      // alvo RMS
            false       // sem NoiseSuppressor de hardware
    ),
    ECHO_ROOM(
            "echo_room",
            new int[]{
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    MediaRecorder.AudioSource.UNPROCESSED,
                    MediaRecorder.AudioSource.MIC,
                    MediaRecorder.AudioSource.DEFAULT
            },
            128_000,
            125.0,      // high-pass mais firme: remove cauda grave de reverberação
            7800.0,     // remove reflexões agudas excessivas fora da banda vocal
            320.0, -2.5, // reduz "embolamento" típico de sala reverberante
            3000.0, 3.2, // clareza de articulação para transcrição por IA
            9.0,
            -20.0,
            false
    ),
    CLEAN_ROOM(
            "clean_room",
            new int[]{
                    MediaRecorder.AudioSource.MIC,
                    MediaRecorder.AudioSource.UNPROCESSED,
                    MediaRecorder.AudioSource.DEFAULT
            },
            128_000,
            75.0,
            0.0,
            0.0, 0.0,
            2600.0, 1.2,
            6.0,
            -20.0,
            false
    ),
    STUDIO(
            "studio",
            new int[]{
                    MediaRecorder.AudioSource.UNPROCESSED,
                    MediaRecorder.AudioSource.MIC,
                    MediaRecorder.AudioSource.DEFAULT
            },
            160_000,
            55.0,       // apenas filtro subsônico muito discreto
            0.0,
            0.0, 0.0,
            0.0, 0.0,   // resposta plana, sem coloração
            0.0,        // sem ganho automático
            -18.0,
            false
    ),
    NOISY_ROOM(
            "noisy_room",
            new int[]{
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    MediaRecorder.AudioSource.MIC,
                    MediaRecorder.AudioSource.DEFAULT
            },
            128_000,
            145.0,      // corta ruído grave de trânsito/ventilador/corredor
            7400.0,     // foco na faixa principal da fala humana
            0.0, 0.0,
            2800.0, 2.0,
            8.0,
            -19.0,
            true        // habilita NoiseSuppressor nativo (suave, sem VOICE_COMMUNICATION)
    );

    public final String id;
    public final int[] audioSources;
    public final int bitrateBps;
    public final double highPassHz;
    public final double lowPassHz;
    public final double mudCutHz;
    public final double mudCutDb;
    public final double presenceHz;
    public final double presenceDb;
    public final double maxAutoGainDb;
    public final double targetRmsDbfs;
    public final boolean enableHardwareNoiseSuppressor;

    RecordingProfile(
            String id,
            int[] audioSources,
            int bitrateBps,
            double highPassHz,
            double lowPassHz,
            double mudCutHz,
            double mudCutDb,
            double presenceHz,
            double presenceDb,
            double maxAutoGainDb,
            double targetRmsDbfs,
            boolean enableHardwareNoiseSuppressor
    ) {
        this.id = id;
        this.audioSources = audioSources;
        this.bitrateBps = bitrateBps;
        this.highPassHz = highPassHz;
        this.lowPassHz = lowPassHz;
        this.mudCutHz = mudCutHz;
        this.mudCutDb = mudCutDb;
        this.presenceHz = presenceHz;
        this.presenceDb = presenceDb;
        this.maxAutoGainDb = maxAutoGainDb;
        this.targetRmsDbfs = targetRmsDbfs;
        this.enableHardwareNoiseSuppressor = enableHardwareNoiseSuppressor;
    }

    public static RecordingProfile fromId(String rawId) {
        if (rawId == null) return CLASSROOM;
        String normalized = rawId.trim().toLowerCase(Locale.ROOT);
        for (RecordingProfile profile : values()) {
            if (profile.id.equals(normalized)) {
                return profile;
            }
        }
        return CLASSROOM;
    }
}
