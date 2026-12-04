package com.hianoter.app;

/**
 * Cadeia DSP leve em tempo real para gravação nativa Android (PCM 16-bit mono).
 *
 * Princípios:
 * 1. Nunca aplica noise gate destrutivo (jamais zera trechos baixos de fala).
 * 2. Filtra ruído subsônico / reverberação grave e realça consoantes conforme o perfil.
 * 3. Aplica nivelamento suave para voz distante + limitador soft-knee anti-clipping.
 */
final class RecordingDsp {
    private static final double MIN_SPEECH_RMS = 0.00125; // ~ -58 dBFS (abaixo disso volta suavemente para 1.0x)
    private static final double LIMITER_THRESHOLD = 0.80;
    private static final double LIMITER_HEADROOM = 0.17; // teto assintótico ~0.97 (-0.26 dBFS)

    private final int sampleRate;
    private final Biquad highPass;
    private final Biquad lowPass;
    private final Biquad mudCut;
    private final Biquad presenceBoost;
    private final double maxGainLinear;
    private final double targetRmsLinear;
    private double currentGain = 1.0;

    RecordingDsp(RecordingProfile profile, int sampleRate) {
        this.sampleRate = Math.max(8000, sampleRate);
        this.highPass = profile.highPassHz > 0.0
                ? Biquad.highPass(this.sampleRate, profile.highPassHz, 0.7071)
                : null;
        this.lowPass = profile.lowPassHz > 0.0 && profile.lowPassHz < this.sampleRate * 0.45
                ? Biquad.lowPass(this.sampleRate, profile.lowPassHz, 0.7071)
                : null;
        this.mudCut = profile.mudCutHz > 0.0 && Math.abs(profile.mudCutDb) > 0.05
                ? Biquad.peaking(this.sampleRate, profile.mudCutHz, 0.9, profile.mudCutDb)
                : null;
        this.presenceBoost = profile.presenceHz > 0.0 && Math.abs(profile.presenceDb) > 0.05
                ? Biquad.peaking(this.sampleRate, profile.presenceHz, 1.05, profile.presenceDb)
                : null;
        this.maxGainLinear = profile.maxAutoGainDb > 0.05
                ? Math.pow(10.0, profile.maxAutoGainDb / 20.0)
                : 1.0;
        this.targetRmsLinear = Math.pow(10.0, profile.targetRmsDbfs / 20.0);
    }

    /**
     * Processa um bloco PCM in-place e retorna nível visual normalizado (0..100).
     */
    int processBlock(short[] samples, int count) {
        if (samples == null || count <= 0) return 0;
        int n = Math.min(count, samples.length);

        // 1. Filtros lineares (HPF, LPF, EQ) + medição de energia pré-nivelador.
        double[] work = new double[n];
        double sumSqPre = 0.0;
        for (int i = 0; i < n; i++) {
            double x = samples[i] / 32768.0;
            if (highPass != null) x = highPass.process(x);
            if (lowPass != null) x = lowPass.process(x);
            if (mudCut != null) x = mudCut.process(x);
            if (presenceBoost != null) x = presenceBoost.process(x);
            work[i] = x;
            sumSqPre += x * x;
        }

        // 2. Nivelador suave sem noise gate (ganho sempre >= 1.0 quando elevando voz baixa).
        double startGain = currentGain;
        double endGain = startGain;
        if (maxGainLinear > 1.01) {
            double blockRms = Math.sqrt(sumSqPre / n);
            double desiredGain;
            if (blockRms < MIN_SPEECH_RMS) {
                // Em silêncio real, relaxa suavemente para 1.0x sem amplificar piso de ruído nem mutar.
                desiredGain = 1.0;
            } else {
                desiredGain = targetRmsLinear / blockRms;
                if (desiredGain < 1.0) desiredGain = 1.0;
                if (desiredGain > maxGainLinear) desiredGain = maxGainLinear;
            }

            double blockSec = (double) n / sampleRate;
            // Ataque rápido quando sinal sobe (evita estourar picos), subida/descida suave para fala distante.
            double tauSec = desiredGain < currentGain ? 0.08 : (blockRms < MIN_SPEECH_RMS ? 1.8 : 0.45);
            double coeff = 1.0 - Math.exp(-blockSec / tauSec);
            endGain = startGain + (desiredGain - startGain) * coeff;
            currentGain = endGain;
        }

        // 3. Aplica ganho interpolado + limitador soft-knee e calcula nível visual pós-DSP.
        double gainStep = (endGain - startGain) / n;
        double gain = startGain;
        double sumSqPost = 0.0;
        for (int i = 0; i < n; i++) {
            double y = softLimit(work[i] * gain);
            gain += gainStep;
            sumSqPost += y * y;
            int pcm = (int) Math.round(y * 32767.0);
            if (pcm > 32767) pcm = 32767;
            else if (pcm < -32768) pcm = -32768;
            samples[i] = (short) pcm;
        }

        double postRms = Math.sqrt(sumSqPost / n);
        return rmsToMeterLevel(postRms);
    }

    double getCurrentGain() {
        return currentGain;
    }

    static double softLimit(double x) {
        double abs = Math.abs(x);
        if (abs <= LIMITER_THRESHOLD) return x;
        double excess = (abs - LIMITER_THRESHOLD) / LIMITER_HEADROOM;
        double shaped = LIMITER_THRESHOLD + LIMITER_HEADROOM * Math.tanh(excess);
        return x < 0.0 ? -shaped : shaped;
    }

    static int rmsToMeterLevel(double rms) {
        if (rms <= 1e-6) return 0;
        double dbfs = 20.0 * Math.log10(rms);
        // Mapeia -58 dBFS.. -8 dBFS para 0..100
        double normalized = (dbfs + 58.0) / 50.0;
        if (normalized <= 0.0) return 0;
        if (normalized >= 1.0) return 100;
        return (int) Math.round(normalized * 100.0);
    }

    private static final class Biquad {
        private final double b0, b1, b2, a1, a2;
        private double z1, z2;

        private Biquad(double b0, double b1, double b2, double a0, double a1, double a2) {
            this.b0 = b0 / a0;
            this.b1 = b1 / a0;
            this.b2 = b2 / a0;
            this.a1 = a1 / a0;
            this.a2 = a2 / a0;
        }

        double process(double x) {
            double y = b0 * x + z1;
            z1 = b1 * x - a1 * y + z2;
            z2 = b2 * x - a2 * y;
            return y;
        }

        static Biquad highPass(int sr, double fc, double q) {
            double w0 = 2.0 * Math.PI * fc / sr;
            double cos = Math.cos(w0);
            double alpha = Math.sin(w0) / (2.0 * q);
            return new Biquad(
                    (1.0 + cos) * 0.5,
                    -(1.0 + cos),
                    (1.0 + cos) * 0.5,
                    1.0 + alpha,
                    -2.0 * cos,
                    1.0 - alpha
            );
        }

        static Biquad lowPass(int sr, double fc, double q) {
            double w0 = 2.0 * Math.PI * fc / sr;
            double cos = Math.cos(w0);
            double alpha = Math.sin(w0) / (2.0 * q);
            return new Biquad(
                    (1.0 - cos) * 0.5,
                    1.0 - cos,
                    (1.0 - cos) * 0.5,
                    1.0 + alpha,
                    -2.0 * cos,
                    1.0 - alpha
            );
        }

        static Biquad peaking(int sr, double fc, double q, double gainDb) {
            double a = Math.pow(10.0, gainDb / 40.0);
            double w0 = 2.0 * Math.PI * fc / sr;
            double cos = Math.cos(w0);
            double alpha = Math.sin(w0) / (2.0 * q);
            return new Biquad(
                    1.0 + alpha * a,
                    -2.0 * cos,
                    1.0 - alpha * a,
                    1.0 + alpha / a,
                    -2.0 * cos,
                    1.0 - alpha / a
            );
        }
    }
}
