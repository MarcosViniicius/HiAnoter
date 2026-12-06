package com.hianoter.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaRecorder;
import android.media.audiofx.NoiseSuppressor;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Gravador de áudio 100% nativo para Android (AudioRecord + RecordingDsp + MediaCodec AAC/M4A).
 *
 * Evita o pipeline de chamada telefônica (VOICE_COMMUNICATION) do WebView, aplica perfis
 * acústicos reais em tempo real e grava direto em disco dentro de uma thread dedicada de áudio.
 */
@CapacitorPlugin(
        name = "HiAnoterAudioRecorder",
        permissions = {
                @Permission(
                        alias = "microphone",
                        strings = { Manifest.permission.RECORD_AUDIO }
                )
        }
)
public final class NativeAudioRecorderPlugin extends Plugin {
    private static final String TAG = "HiAnoterRecorder";
    private static final String RECORDINGS_DIR = "live-recordings";
    private static final int[] PREFERRED_SAMPLE_RATES = { 48_000, 44_100, 16_000 };
    private static final long VOLUME_EMIT_INTERVAL_MS = 75L;

    private final Object stateLock = new Object();
    private volatile RecorderSession activeSession;

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        startWithPermission(call);
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startWithPermission(call);
        } else {
            call.reject("Acesso ao microfone negado.", "PERMISSION_DENIED");
        }
    }

    private void startWithPermission(PluginCall call) {
        String profileId = call.getString("profile", RecordingProfile.CLASSROOM.id);
        String requestedName = call.getString("fileName", "");
        RecordingProfile profile = RecordingProfile.fromId(profileId);

        synchronized (stateLock) {
            if (activeSession != null && activeSession.isRunning()) {
                call.reject("Já existe uma gravação ativa.", "ALREADY_RECORDING");
                return;
            }
            try {
                File dir = recordingsDir();
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("Não foi possível preparar a pasta de gravação.", "STORAGE_ERROR");
                    return;
                }
                String safeName = sanitizeFileName(requestedName);
                File outputFile = new File(dir, safeName);
                RecorderSession session = new RecorderSession(getContext().getApplicationContext(), profile, outputFile);
                session.start();
                activeSession = session;

                JSObject result = new JSObject();
                result.put("filePath", outputFile.getAbsolutePath());
                result.put("fileName", safeName);
                result.put("mimeType", "audio/mp4");
                result.put("sampleRate", session.sampleRate);
                result.put("profile", profile.id);
                result.put("audioSource", audioSourceName(session.audioSource));
                call.resolve(result);
            } catch (SecurityException e) {
                call.reject("Acesso ao microfone negado.", "PERMISSION_DENIED", e);
            } catch (Exception e) {
                Log.e(TAG, "Falha ao iniciar gravador nativo", e);
                call.reject("Não foi possível iniciar o microfone nativo: " + e.getMessage(), "START_FAILED", e);
            }
        }
    }

    @PluginMethod
    public void pause(PluginCall call) {
        RecorderSession session = activeSession;
        if (session == null || !session.isRunning()) {
            call.resolve(new JSObject().put("paused", false));
            return;
        }
        session.setPaused(true);
        emitVolume(0);
        call.resolve(new JSObject().put("paused", true));
    }

    @PluginMethod
    public void resume(PluginCall call) {
        RecorderSession session = activeSession;
        if (session == null || !session.isRunning()) {
            call.resolve(new JSObject().put("resumed", false));
            return;
        }
        session.setPaused(false);
        call.resolve(new JSObject().put("resumed", true));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        final RecorderSession session;
        synchronized (stateLock) {
            session = activeSession;
            activeSession = null;
        }
        if (session == null) {
            call.resolve(new JSObject().put("filePath", JSObject.NULL).put("sizeBytes", 0));
            return;
        }
        new Thread(() -> {
            try {
                StopResult res = session.stopAndWait(false);
                emitVolume(0);
                JSObject payload = new JSObject();
                if (res.file != null && res.file.exists() && res.file.length() > 0) {
                    payload.put("filePath", res.file.getAbsolutePath());
                    payload.put("fileName", res.file.getName());
                    payload.put("mimeType", mimeType(res.file));
                    payload.put("sizeBytes", res.file.length());
                    payload.put("durationSeconds", res.durationSeconds);
                    if (res.errorMessage != null) {
                        payload.put("warning", res.errorMessage);
                    }
                } else {
                    payload.put("filePath", JSObject.NULL);
                    payload.put("sizeBytes", 0);
                    payload.put("durationSeconds", 0);
                    if (res.errorMessage != null) {
                        payload.put("warning", res.errorMessage);
                    }
                }
                call.resolve(payload);
            } catch (Exception e) {
                Log.e(TAG, "Erro ao finalizar gravador nativo", e);
                call.reject("Falha ao finalizar o arquivo de áudio.", "STOP_FAILED", e);
            }
        }, "hianoter-recorder-stop").start();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        final RecorderSession session;
        synchronized (stateLock) {
            session = activeSession;
            activeSession = null;
        }
        if (session == null) {
            emitVolume(0);
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        new Thread(() -> {
            session.stopAndWait(true);
            emitVolume(0);
            call.resolve(new JSObject().put("cancelled", true));
        }, "hianoter-recorder-cancel").start();
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        String rawPath = call.getString("filePath", "");
        boolean deleted = false;
        if (rawPath != null && !rawPath.isEmpty()) {
            try {
                File dir = recordingsDir().getCanonicalFile();
                File target = new File(rawPath).getCanonicalFile();
                if (target.getPath().startsWith(dir.getPath() + File.separator) && target.isFile()) {
                    deleted = target.delete();
                    if (target.getName().endsWith(".m4a")) recoveryFile(target).delete();
                    if (target.getName().endsWith(".aac")) {
                        new File(dir, target.getName().replaceFirst("\\.aac$", ".m4a")).delete();
                    }
                }
            } catch (IOException ignored) {
                deleted = false;
            }
        }
        call.resolve(new JSObject().put("deleted", deleted));
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        if (activeSession != null && activeSession.isRunning()) {
            call.resolve(new JSObject().put("filePath", JSObject.NULL));
            return;
        }
        File dir = recordingsDir();
        File[] files = dir.exists() ? dir.listFiles((d, name) -> name.endsWith(".m4a") || name.endsWith(".aac")) : null;
        if (files == null || files.length == 0) {
            call.resolve(new JSObject().put("filePath", JSObject.NULL));
            return;
        }
        Arrays.sort(files, Comparator.comparingLong(File::lastModified).reversed());
        for (File candidate : files) {
            if (candidate.length() > 1024) {
                double duration = AudioTools.durationSeconds(candidate.getAbsolutePath());
                if (duration <= 0.2 && candidate.getName().endsWith(".aac")) duration = recoveryDuration(candidate);
                if (duration > 0.2) {
                    JSObject res = new JSObject();
                    res.put("filePath", candidate.getAbsolutePath());
                    res.put("fileName", candidate.getName());
                    res.put("mimeType", mimeType(candidate));
                    res.put("sizeBytes", candidate.length());
                    res.put("durationSeconds", duration);
                    String sessionName = sessionName(candidate);
                    JSArray parts = new JSArray();
                    Set<Integer> recovered = new HashSet<>();
                    Arrays.sort(files, Comparator.comparingInt(NativeAudioRecorderPlugin::partNumber)
                            .thenComparing(file -> file.getName().endsWith(".aac")));
                    for (File part : files) {
                        if (!sessionName.equals(sessionName(part)) || part.length() <= 1024) continue;
                        int number = partNumber(part);
                        if (recovered.contains(number)) continue;
                        double seconds = AudioTools.durationSeconds(part.getAbsolutePath());
                        if (seconds <= 0.2 && part.getName().endsWith(".aac")) seconds = recoveryDuration(part);
                        if (seconds <= 0.2) continue;
                        recovered.add(number);
                        parts.put(new JSObject()
                                .put("filePath", part.getAbsolutePath())
                                .put("fileName", part.getName())
                                .put("mimeType", mimeType(part))
                                .put("sizeBytes", part.length())
                                .put("durationSeconds", seconds));
                    }
                    res.put("parts", parts);
                    call.resolve(res);
                    return;
                }
            }
        }
        call.resolve(new JSObject().put("filePath", JSObject.NULL));
    }

    private static String sessionName(File file) {
        return file.getName().replaceFirst("(?:--parte-[0-9]+)?\\.(m4a|aac)$", "");
    }

    private static File recoveryFile(File file) {
        return new File(file.getParentFile(), file.getName().replaceFirst("\\.m4a$", ".aac"));
    }

    private static String mimeType(File file) {
        return file.getName().endsWith(".aac") ? "audio/aac" : "audio/mp4";
    }

    private static double recoveryDuration(File file) {
        try (var input = new java.io.BufferedInputStream(new java.io.FileInputStream(file))) {
            byte[] header = new byte[7];
            int[] sampleRates = {96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000};
            int frames = 0;
            int rate = 0;
            while (input.read(header) == header.length && (header[0] & 0xff) == 0xff) {
                int index = (header[2] >> 2) & 15;
                int length = ((header[3] & 3) << 11) | ((header[4] & 0xff) << 3) | ((header[5] & 0xff) >> 5);
                if (index >= sampleRates.length || length <= header.length) break;
                if (input.skip(length - header.length) != length - header.length) break;
                rate = sampleRates[index];
                frames++;
            }
            return rate == 0 ? 0 : frames * 1024.0 / rate;
        } catch (IOException ignored) {
            return 0;
        }
    }

    private static int partNumber(File file) {
        String name = file.getName();
        int marker = name.lastIndexOf("--parte-");
        if (marker < 0) return 0;
        try {
            return Integer.parseInt(name.substring(marker + 8, name.length() - 4));
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    @PluginMethod
    public void getBatteryOptimizationStatus(PluginCall call) {
        boolean unrestricted = false;
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                unrestricted = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            }
        } catch (Exception ignored) {
            unrestricted = false;
        }
        call.resolve(new JSObject().put("unrestricted", unrestricted));
    }

    @PluginMethod
    public void openAppBatterySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("opened", false));
        }
    }

    @Override
    protected void handleOnDestroy() {
        RecorderSession session;
        synchronized (stateLock) {
            session = activeSession;
            activeSession = null;
        }
        if (session != null) {
            session.stopAndWait(false);
        }
        super.handleOnDestroy();
    }

    private File recordingsDir() {
        return new File(getContext().getFilesDir(), RECORDINGS_DIR);
    }

    private void emitVolume(int level) {
        int clamped = Math.max(0, Math.min(100, level));
        notifyListeners("volume", new JSObject().put("level", clamped));
    }

    private void emitInterrupted(String message) {
        notifyListeners("interrupted", new JSObject().put("message", message));
    }

    private static String sanitizeFileName(String requestedName) {
        String base = requestedName == null ? "" : requestedName.trim();
        base = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (base.isEmpty()) {
            base = "gravacao_ao_vivo_" + System.currentTimeMillis() + ".m4a";
        }
        if (base.endsWith(".webm") || base.endsWith(".ogg") || base.endsWith(".aac")) {
            int dot = base.lastIndexOf('.');
            base = base.substring(0, dot) + ".m4a";
        } else if (!base.endsWith(".m4a")) {
            base = base + ".m4a";
        }
        return base;
    }

    private static String audioSourceName(int source) {
        switch (source) {
            case MediaRecorder.AudioSource.UNPROCESSED: return "UNPROCESSED";
            case MediaRecorder.AudioSource.VOICE_RECOGNITION: return "VOICE_RECOGNITION";
            case MediaRecorder.AudioSource.CAMCORDER: return "CAMCORDER";
            case MediaRecorder.AudioSource.MIC: return "MIC";
            default: return "DEFAULT";
        }
    }

    private static final class StopResult {
        final File file;
        final double durationSeconds;
        final String errorMessage;

        StopResult(File file, double durationSeconds, String errorMessage) {
            this.file = file;
            this.durationSeconds = durationSeconds;
            this.errorMessage = errorMessage;
        }
    }

    private final class RecorderSession {
        private final Context appContext;
        private final RecordingProfile profile;
        private final File outputFile;
        private final AtomicBoolean running = new AtomicBoolean(false);
        private final AtomicBoolean stopRequested = new AtomicBoolean(false);
        private final AtomicBoolean discardOutput = new AtomicBoolean(false);
        private final AtomicBoolean paused = new AtomicBoolean(false);
        private final AtomicLong encodedSamples = new AtomicLong(0);
        private final AtomicInteger lastErrorCount = new AtomicInteger(0);
        private final CountDownLatch finishedLatch = new CountDownLatch(1);

        int sampleRate;
        int audioSource;
        private int bufferBytes;
        private AudioRecord audioRecord;
        private NoiseSuppressor noiseSuppressor;
        private MediaCodec encoder;
        private MediaMuxer muxer;
        private BufferedOutputStream recoveryStream;
        private final byte[] recoveryHeader = new byte[7];
        private byte[] recoveryBuffer = new byte[4096];
        private long recoveryFlushedAt;
        private int muxerTrackIndex = -1;
        private boolean muxerStarted = false;
        private PowerManager.WakeLock wakeLock;
        private Thread workerThread;
        private volatile String fatalError;

        RecorderSession(Context appContext, RecordingProfile profile, File outputFile) {
            this.appContext = appContext;
            this.profile = profile;
            this.outputFile = outputFile;
        }

        boolean isRunning() {
            return running.get();
        }

        void setPaused(boolean value) {
            paused.set(value);
            if (value) {
                releaseWakeLock();
            } else if (running.get()) {
                acquireWakeLock();
            }
        }

        void start() throws IOException {
            openAudioRecord();
            openEncoderAndMuxer();
            attachOptionalNoiseSuppressor();
            acquireWakeLock();
            audioRecord.startRecording();
            if (audioRecord.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                releaseResources(true);
                throw new IllegalStateException("Microfone ocupado ou indisponível.");
            }
            running.set(true);
            workerThread = new Thread(this::captureLoop, "hianoter-audio-capture");
            workerThread.start();
            Log.i(TAG, "Gravação nativa iniciada: profile=" + profile.id
                    + " source=" + audioSourceName(audioSource)
                    + " sr=" + sampleRate
                    + " bitrate=" + profile.bitrateBps);
        }

        StopResult stopAndWait(boolean discard) {
            discardOutput.set(discard);
            stopRequested.set(true);
            try {
                finishedLatch.await(8, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            double duration = sampleRate > 0 ? (double) encodedSamples.get() / sampleRate : 0.0;
            if (discard) {
                return new StopResult(null, 0.0, null);
            }
            File valid = outputFile;
            if (AudioTools.durationSeconds(outputFile.getAbsolutePath()) <= 0) {
                File recovery = recoveryFile(outputFile);
                double recovered = recoveryDuration(recovery);
                if (recovered > 0) {
                    valid = recovery;
                    duration = recovered;
                }
            }
            return new StopResult(valid, duration, fatalError);
        }

        @SuppressLint("MissingPermission")
        private void openAudioRecord() {
            AudioManager audioManager = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            boolean supportsUnprocessed = false;
            if (audioManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                supportsUnprocessed = "true".equalsIgnoreCase(
                        audioManager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED)
                );
            }

            for (int candidateSource : profile.audioSources) {
                if (candidateSource == MediaRecorder.AudioSource.UNPROCESSED && !supportsUnprocessed) {
                    continue;
                }
                for (int sr : PREFERRED_SAMPLE_RATES) {
                    int minBuf = AudioRecord.getMinBufferSize(
                            sr,
                            AudioFormat.CHANNEL_IN_MONO,
                            AudioFormat.ENCODING_PCM_16BIT
                    );
                    if (minBuf <= 0) continue;
                    int bufBytes = Math.max(minBuf * 4, sr); // >= 0.5s em 16-bit mono
                    AudioRecord candidate = null;
                    try {
                        candidate = new AudioRecord(
                                candidateSource,
                                sr,
                                AudioFormat.CHANNEL_IN_MONO,
                                AudioFormat.ENCODING_PCM_16BIT,
                                bufBytes
                        );
                        if (candidate.getState() == AudioRecord.STATE_INITIALIZED) {
                            this.audioRecord = candidate;
                            this.audioSource = candidateSource;
                            this.sampleRate = sr;
                            this.bufferBytes = bufBytes;
                            return;
                        }
                        candidate.release();
                    } catch (IllegalArgumentException e) {
                        if (candidate != null) {
                            try { candidate.release(); } catch (Exception ignored) {}
                        }
                    }
                }
            }
            throw new IllegalStateException("Nenhum microfone compatível pôde ser inicializado.");
        }

        private void attachOptionalNoiseSuppressor() {
            if (!profile.enableHardwareNoiseSuppressor || audioRecord == null) return;
            try {
                if (NoiseSuppressor.isAvailable()) {
                    noiseSuppressor = NoiseSuppressor.create(audioRecord.getAudioSessionId());
                    if (noiseSuppressor != null) {
                        noiseSuppressor.setEnabled(true);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "NoiseSuppressor opcional indisponível: " + e.getMessage());
            }
        }

        private void openEncoderAndMuxer() throws IOException {
            MediaFormat format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, 1);
            format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            format.setInteger(MediaFormat.KEY_BIT_RATE, profile.bitrateBps);
            format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, Math.max(32768, bufferBytes));

            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
            encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoder.start();
            try {
                recoveryStream = new BufferedOutputStream(new FileOutputStream(recoveryFile(outputFile)), 32768);
            } catch (IOException error) {
                Log.w(TAG, "Cópia local de recuperação indisponível", error);
            }

            muxer = new MediaMuxer(outputFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            muxerTrackIndex = -1;
            muxerStarted = false;
        }

        private void captureLoop() {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
            RecordingDsp dsp = new RecordingDsp(profile, sampleRate);
            int frameSamples = Math.max(320, sampleRate / 50); // blocos de 20 ms
            short[] pcmShorts = new short[frameSamples];
            byte[] pcmBytes = new byte[frameSamples * 2];
            MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();
            long lastVolumeEmit = 0L;

            try {
                while (!stopRequested.get()) {
                    int read = audioRecord.read(pcmShorts, 0, pcmShorts.length);
                    if (read < 0) {
                        int errs = lastErrorCount.incrementAndGet();
                        if (errs >= 5) {
                            fatalError = "O microfone foi interrompido pelo sistema. O trecho capturado foi preservado.";
                            emitInterrupted(fatalError);
                            break;
                        }
                        continue;
                    }
                    lastErrorCount.set(0);
                    if (read == 0) continue;

                    if (paused.get()) {
                        continue;
                    }

                    int meter = dsp.processBlock(pcmShorts, read);
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastVolumeEmit >= VOLUME_EMIT_INTERVAL_MS) {
                        lastVolumeEmit = now;
                        emitVolume(meter);
                    }

                    ByteBuffer.wrap(pcmBytes, 0, read * 2)
                            .order(ByteOrder.LITTLE_ENDIAN)
                            .asShortBuffer()
                            .put(pcmShorts, 0, read);

                    feedEncoder(pcmBytes, read * 2, read, bufferInfo);
                }

                if (!discardOutput.get()) {
                    finishEncoder(bufferInfo);
                }
            } catch (Exception e) {
                Log.e(TAG, "Erro durante captura nativa", e);
                fatalError = "A captura de áudio foi interrompida inesperadamente. O trecho gravado foi preservado.";
                emitInterrupted(fatalError);
            } finally {
                running.set(false);
                releaseResources(discardOutput.get());
                finishedLatch.countDown();
            }
        }

        private void feedEncoder(byte[] bytes, int byteLength, int sampleCount, MediaCodec.BufferInfo bufferInfo) {
            int offset = 0;
            while (offset < byteLength && !stopRequested.get()) {
                int inIndex = encoder.dequeueInputBuffer(10_000);
                if (inIndex >= 0) {
                    ByteBuffer inputBuffer = encoder.getInputBuffer(inIndex);
                    if (inputBuffer != null) {
                        inputBuffer.clear();
                        int chunk = Math.min(byteLength - offset, inputBuffer.remaining());
                        int chunkSamples = chunk / 2;
                        long ptsUs = (encodedSamples.get() * 1_000_000L) / sampleRate;
                        inputBuffer.put(bytes, offset, chunk);
                        encoder.queueInputBuffer(inIndex, 0, chunk, ptsUs, 0);
                        encodedSamples.addAndGet(chunkSamples);
                        offset += chunk;
                    }
                }
                drainEncoder(bufferInfo, false);
            }
        }

        private void finishEncoder(MediaCodec.BufferInfo bufferInfo) {
            long ptsUs = (encodedSamples.get() * 1_000_000L) / Math.max(1, sampleRate);
            for (int tries = 0; tries < 20; tries++) {
                int inIndex = encoder.dequeueInputBuffer(10_000);
                if (inIndex >= 0) {
                    encoder.queueInputBuffer(inIndex, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                    break;
                }
                drainEncoder(bufferInfo, false);
            }
            drainEncoder(bufferInfo, true);
        }

        private void drainEncoder(MediaCodec.BufferInfo bufferInfo, boolean endOfStream) {
            long deadline = SystemClock.elapsedRealtime() + (endOfStream ? 4000L : 50L);
            while (true) {
                int outIndex = encoder.dequeueOutputBuffer(bufferInfo, endOfStream ? 10_000 : 0);
                if (outIndex == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (!endOfStream || SystemClock.elapsedRealtime() >= deadline) break;
                } else if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (!muxerStarted) {
                        MediaFormat newFormat = encoder.getOutputFormat();
                        muxerTrackIndex = muxer.addTrack(newFormat);
                        muxer.start();
                        muxerStarted = true;
                    }
                } else if (outIndex >= 0) {
                    ByteBuffer encodedData = encoder.getOutputBuffer(outIndex);
                    if (encodedData != null && bufferInfo.size > 0
                            && (bufferInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0
                            && muxerStarted) {
                        encodedData.position(bufferInfo.offset);
                        encodedData.limit(bufferInfo.offset + bufferInfo.size);
                        writeRecoveryFrame(encodedData, bufferInfo.size);
                        muxer.writeSampleData(muxerTrackIndex, encodedData, bufferInfo);
                    }
                    encoder.releaseOutputBuffer(outIndex, false);
                    if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        break;
                    }
                }
            }
        }

        private void writeRecoveryFrame(ByteBuffer data, int size) {
            if (recoveryStream == null || size + 7 > 8191) return;
            int rateIndex = sampleRate == 48000 ? 3 : sampleRate == 44100 ? 4 : 8;
            int length = size + 7;
            recoveryHeader[0] = (byte) 0xff;
            recoveryHeader[1] = (byte) 0xf1;
            recoveryHeader[2] = (byte) (0x40 | rateIndex << 2);
            recoveryHeader[3] = (byte) (0x40 | length >> 11);
            recoveryHeader[4] = (byte) (length >> 3);
            recoveryHeader[5] = (byte) (((length & 7) << 5) | 0x1f);
            recoveryHeader[6] = (byte) 0xfc;
            if (recoveryBuffer.length < size) recoveryBuffer = new byte[size];
            data.duplicate().get(recoveryBuffer, 0, size);
            try {
                recoveryStream.write(recoveryHeader);
                recoveryStream.write(recoveryBuffer, 0, size);
                if (SystemClock.elapsedRealtime() - recoveryFlushedAt >= 1000) {
                    recoveryStream.flush();
                    recoveryFlushedAt = SystemClock.elapsedRealtime();
                }
            } catch (IOException error) {
                Log.w(TAG, "Falha ao atualizar cópia de recuperação", error);
                closeRecovery();
            }
        }

        private void closeRecovery() {
            if (recoveryStream == null) return;
            try { recoveryStream.close(); } catch (IOException ignored) {}
            recoveryStream = null;
        }

        private void acquireWakeLock() {
            if (wakeLock != null && wakeLock.isHeld()) return;
            try {
                PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HiAnoter:AudioRecorder");
                    wakeLock.setReferenceCounted(false);
                    wakeLock.acquire(4 * 60 * 60 * 1000L); // teto de segurança 4h
                }
            } catch (Exception ignored) {}
        }

        private void releaseWakeLock() {
            if (wakeLock != null) {
                try {
                    if (wakeLock.isHeld()) wakeLock.release();
                } catch (Exception ignored) {}
                wakeLock = null;
            }
        }

        private void releaseResources(boolean deleteFile) {
            closeRecovery();
            releaseWakeLock();
            if (noiseSuppressor != null) {
                try { noiseSuppressor.release(); } catch (Exception ignored) {}
                noiseSuppressor = null;
            }
            if (audioRecord != null) {
                try {
                    if (audioRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                        audioRecord.stop();
                    }
                } catch (Exception ignored) {}
                try { audioRecord.release(); } catch (Exception ignored) {}
                audioRecord = null;
            }
            if (encoder != null) {
                try { encoder.stop(); } catch (Exception ignored) {}
                try { encoder.release(); } catch (Exception ignored) {}
                encoder = null;
            }
            if (muxer != null) {
                try {
                    if (muxerStarted) muxer.stop();
                } catch (Exception ignored) {}
                try { muxer.release(); } catch (Exception ignored) {}
                muxer = null;
            }
            if ((deleteFile || !muxerStarted) && outputFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputFile.delete();
                recoveryFile(outputFile).delete();
            }
        }
    }
}
