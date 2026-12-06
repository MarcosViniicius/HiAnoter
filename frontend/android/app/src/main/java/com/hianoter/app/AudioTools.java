package com.hianoter.app;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.os.SystemClock;
import android.util.Log;

import java.io.File;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.util.Arrays;

/**
 * Decodificação/codificação de áudio 100% nativa (MediaExtractor + MediaCodec),
 * substituindo o ffmpeg dentro do app Android.
 *
 * Tudo é normalizado para PCM mono 16 kHz — o formato esperado pelo Whisper.
 */
final class AudioTools {

    private static final String TAG = "HiAnoterAudio";
    private static final int TARGET_RATE = 16000;

    private AudioTools() {}

    // ------------------------------------------------------------------ duração

    static double durationSeconds(String path) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(path);
            String ms = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (ms == null) return 0.0;
            return Long.parseLong(ms) / 1000.0;
        } catch (Exception e) {
            Log.w(TAG, "durationSeconds falhou: " + e.getMessage());
            return 0.0;
        } finally {
            try { retriever.release(); } catch (Exception ignored) {}
        }
    }

    // ------------------------------------------------------------------ decodificação

    /** Decodifica qualquer container suportado para WAV 16 kHz mono 16-bit PCM. */
    static boolean decodeToWav16kMono(String input, String output) {
        return decodeToWav16kMono(input, output, Long.MAX_VALUE);
    }

    static boolean decodeToWav16kMono(String input, String output, long maxFrames) {
        return decodeToWav16kMono(input, output, maxFrames, 0, 0, null);
    }

    static boolean decodeToWav16kMono(String input, String output, java.util.function.BooleanSupplier cancelled) {
        return decodeToWav16kMono(input, output, Long.MAX_VALUE, 0, 0, cancelled);
    }

    private static boolean decodeToWav16kMono(String input, String output, long maxFrames, int startMs, int durationMs,
                                           java.util.function.BooleanSupplier cancelled) {
        long startFrame = Math.max(0, startMs) * (TARGET_RATE / 1000L);
        long endFrame = durationMs > 0 ? startFrame + durationMs * (TARGET_RATE / 1000L) : Long.MAX_VALUE;
        MediaExtractor extractor = null;
        MediaCodec codec = null;
        WavWriter wav = null;
        try {
            extractor = new MediaExtractor();
            extractor.setDataSource(input);
            Integer track = findAudioTrack(extractor);
            if (track == null) {
                Log.e(TAG, "nenhuma faixa de áudio em " + input);
                return false;
            }
            extractor.selectTrack(track);
            MediaFormat format = extractor.getTrackFormat(track);
            String mime = format.getString(MediaFormat.KEY_MIME);
            codec = MediaCodec.createDecoderByType(mime);
            codec.configure(format, null, null, 0);
            codec.start();

            int srcRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            int srcChannels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            wav = new WavWriter(output, TARGET_RATE, 1);
            Resampler resampler = new Resampler(srcRate, TARGET_RATE, srcChannels);

            boolean inputDone = false;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            long frames = 0;
            long written = 0;
            long lastOutput = SystemClock.elapsedRealtime();
            long deadline = maxFrames == Long.MAX_VALUE ? Long.MAX_VALUE : lastOutput + 90_000;
            while (true) {
                if (cancelled != null && cancelled.getAsBoolean()) return false;
                long now = SystemClock.elapsedRealtime();
                if (now > deadline || now - lastOutput > 30_000) {
                    throw new IllegalStateException("Limite de tempo da decodificação excedido");
                }
                if (!inputDone) {
                    int inIdx = codec.dequeueInputBuffer(10_000);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                        int size = extractor.readSampleData(inBuf, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(inIdx, 0, size, extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                    }
                }

                int outIdx = codec.dequeueOutputBuffer(info, 10_000);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outputFormat = codec.getOutputFormat();
                    resampler = new Resampler(outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE),
                            TARGET_RATE, outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
                    continue;
                }
                if (outIdx >= 0) {
                    if (info.size > 0) {
                        ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                        if (outBuf != null) {
                            outBuf.position(info.offset);
                            outBuf.limit(info.offset + info.size);
                            short[] pcm = new short[info.size / 2];
                            outBuf.order(ByteOrder.nativeOrder()).asShortBuffer().get(pcm);
                            short[] resampled = resampler.process(pcm);
                            long firstFrame = frames;
                            frames += resampled.length;
                            if (frames > maxFrames) {
                                throw new IllegalArgumentException("Limite de duração da decodificação excedido");
                            }
                            int first = (int) Math.min(resampled.length, Math.max(0L, startFrame - firstFrame));
                            int end = (int) Math.min(resampled.length, endFrame - firstFrame);
                            if (end > first) {
                                wav.write(first == 0 && end == resampled.length
                                        ? resampled : Arrays.copyOfRange(resampled, first, end));
                                written += end - first;
                            }
                            lastOutput = SystemClock.elapsedRealtime();
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if (frames >= endFrame || (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
                }
            }
            return written > 0;
        } catch (Exception e) {
            Log.e(TAG, "decodeToWav16kMono falhou: " + e, e);
            return false;
        } finally {
            if (wav != null) wav.close();
            if (codec != null) {
                try { codec.stop(); } catch (Exception ignored) {}
                try { codec.release(); } catch (Exception ignored) {}
            }
            if (extractor != null) extractor.release();
        }
    }

    /**
     * Reencoda um trecho (ou o arquivo inteiro) para AAC/M4A mono 16 kHz.
     * Retorna o caminho realmente gravado (com ".wav" se o encoder AAC falhar).
     */
    static String compressForApi(String input, String output, int startMs, int durationMs, int bitrateKbps) {
        File m4a = new File(output);
        try {
            boolean ok = encodeAac(input, m4a, startMs, durationMs, bitrateKbps);
            if (ok && m4a.exists() && m4a.length() > 0) return m4a.getAbsolutePath();
        } catch (Exception e) {
            Log.w(TAG, "encodeAac falhou (" + e.getMessage() + "); usando WAV");
        }
        // Fallback universal: WAV 16 kHz mono (aceito pelas APIs de transcrição).
        if (m4a.exists() && !m4a.delete()) Log.w(TAG, "Não foi possível remover o M4A incompleto");
        File wav = new File(output.endsWith(".m4a")
                ? output.substring(0, output.length() - 4) + ".wav"
                : output + ".wav");
        if (decodeToWav16kMono(input, wav.getAbsolutePath(), Long.MAX_VALUE, startMs, durationMs, null)) {
            return wav.getAbsolutePath();
        }
        if (wav.exists() && !wav.delete()) Log.w(TAG, "Não foi possível remover o WAV incompleto");
        return "";
    }

    // ------------------------------------------------------------------ AAC/M4A

    private static boolean encodeAac(String input, File output, int startMs, int durationMs, int bitrateKbps) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec decoder = null;
        MediaCodec encoder = null;
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        int trackIndex = -1;
        try {
            extractor.setDataSource(input);
            Integer track = findAudioTrack(extractor);
            if (track == null) return false;
            extractor.selectTrack(track);
            MediaFormat inFormat = extractor.getTrackFormat(track);
            String mime = inFormat.getString(MediaFormat.KEY_MIME);
            decoder = MediaCodec.createDecoderByType(mime);
            decoder.configure(inFormat, null, null, 0);
            decoder.start();

            int srcRate = inFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            int srcChannels = inFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT);

            MediaFormat encFormat = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, TARGET_RATE, 1);
            encFormat.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            encFormat.setInteger(MediaFormat.KEY_BIT_RATE, Math.max(16, bitrateKbps) * 1000);
            encFormat.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);
            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
            encoder.configure(encFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoder.start();

            muxer = new MediaMuxer(output.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

            Resampler resampler = new Resampler(srcRate, TARGET_RATE, srcChannels);
            long startUs = startMs * 1000L;
            long endUs = durationMs > 0 ? (startMs + durationMs) * 1000L : Long.MAX_VALUE;
            boolean inputDone = false;
            boolean decoderDone = false;
            boolean encoderEosSent = false;
            long samplesWritten = 0;
            short[] pendingPcm = null;
            int pendingOffset = 0;
            long lastOutput = SystemClock.elapsedRealtime();
            MediaCodec.BufferInfo decoded = new MediaCodec.BufferInfo();
            MediaCodec.BufferInfo encoded = new MediaCodec.BufferInfo();

            while (true) {
                if (SystemClock.elapsedRealtime() - lastOutput > 20_000) {
                    throw new IllegalStateException("A conversão AAC parou de produzir áudio");
                }
                if (!inputDone && pendingPcm == null) {
                    int inIdx = decoder.dequeueInputBuffer(10_000);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = decoder.getInputBuffer(inIdx);
                        // Pula amostras antes do início pedido (quando não usamos seek)
                        long sampleTime;
                        int size;
                        do {
                            size = extractor.readSampleData(inBuf, 0);
                            sampleTime = size >= 0 ? extractor.getSampleTime() : -1;
                            if (size >= 0 && sampleTime < startUs) {
                                extractor.advance();
                            } else {
                                break;
                            }
                        } while (true);

                        if (size < 0 || sampleTime > endUs) {
                            decoder.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            decoder.queueInputBuffer(inIdx, 0, size, sampleTime, 0);
                            extractor.advance();
                        }
                    }
                }

                if (!decoderDone && pendingPcm == null) {
                    int outIdx = decoder.dequeueOutputBuffer(decoded, 10_000);
                    if (outIdx >= 0) {
                        if (decoded.size > 0) {
                            ByteBuffer outBuf = decoder.getOutputBuffer(outIdx);
                            if (outBuf != null) {
                                outBuf.position(decoded.offset);
                                outBuf.limit(decoded.offset + decoded.size);
                                short[] pcm = new short[decoded.size / 2];
                                outBuf.order(ByteOrder.nativeOrder()).asShortBuffer().get(pcm);
                                short[] resampled = resampler.process(pcm);
                                if (resampled.length > 0) {
                                    pendingPcm = resampled;
                                    pendingOffset = 0;
                                }
                            }
                        }
                        decoder.releaseOutputBuffer(outIdx, false);
                        decoderDone = (decoded.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    }
                }

                // Intercale entrada e saída. Um bloco PCM pode exceder todos os buffers do encoder.
                if (pendingPcm != null || (decoderDone && !encoderEosSent)) {
                    int inIdx = encoder.dequeueInputBuffer(10_000);
                    if (inIdx >= 0) {
                        long ptsUs = samplesWritten * 1_000_000L / TARGET_RATE;
                        if (pendingPcm == null) {
                            encoder.queueInputBuffer(inIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            encoderEosSent = true;
                        } else {
                            ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                            if (inBuf == null || inBuf.capacity() < 2) {
                                throw new IllegalStateException("Buffer de entrada AAC indisponível");
                            }
                            inBuf.clear();
                            int count = Math.min(inBuf.remaining() / 2, pendingPcm.length - pendingOffset);
                            inBuf.order(ByteOrder.nativeOrder()).asShortBuffer().put(pendingPcm, pendingOffset, count);
                            encoder.queueInputBuffer(inIdx, 0, count * 2, ptsUs, 0);
                            samplesWritten += count;
                            pendingOffset += count;
                            if (pendingOffset == pendingPcm.length) pendingPcm = null;
                        }
                    }
                }

                int encIdx = encoder.dequeueOutputBuffer(encoded, decoderDone ? 10_000 : 0);
                if (encIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    trackIndex = muxer.addTrack(encoder.getOutputFormat());
                    muxer.start();
                    muxerStarted = true;
                    continue;
                }
                if (encIdx >= 0) {
                    ByteBuffer encBuf = encoder.getOutputBuffer(encIdx);
                    if (encBuf != null && encoded.size > 0
                            && (encoded.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && muxerStarted) {
                        muxer.writeSampleData(trackIndex, encBuf, encoded);
                        lastOutput = SystemClock.elapsedRealtime();
                    }
                    encoder.releaseOutputBuffer(encIdx, false);
                    if ((encoded.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
                }
            }
            if (!muxerStarted || samplesWritten == 0) return false;
            muxer.stop();
            muxerStarted = false;
            return true;
        } finally {
            if (muxer != null) {
                if (muxerStarted) {
                    try { muxer.stop(); } catch (Exception ignored) {}
                }
                try { muxer.release(); } catch (Exception ignored) {}
            }
            if (encoder != null) {
                try { encoder.stop(); } catch (Exception ignored) {}
                try { encoder.release(); } catch (Exception ignored) {}
            }
            if (decoder != null) {
                try { decoder.stop(); } catch (Exception ignored) {}
                try { decoder.release(); } catch (Exception ignored) {}
            }
            extractor.release();
        }
    }

    private static Integer findAudioTrack(MediaExtractor extractor) {
        for (int i = 0; i < extractor.getTrackCount(); i++) {
            MediaFormat format = extractor.getTrackFormat(i);
            String mime = format.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) return i;
        }
        return null;
    }

    // ------------------------------------------------------------------ resampler

    /** Reamostrador linear simples, com estado entre chunks (mono, 16 kHz alvo). */
    static final class Resampler {
        private final double ratio;
        private final int channels;
        private double nextPos = 0.0;
        private long frameIndex = -1; // índice global da última amostra recebida
        private float lastSample = 0f;
        private boolean hasLast = false;

        Resampler(int srcRate, int dstRate, int channels) {
            this.ratio = (double) srcRate / (double) dstRate;
            this.channels = Math.max(1, channels);
        }

        short[] process(short[] input) {
            int frames = input.length / channels;
            short[] out = new short[(int) Math.ceil(frames / ratio) + 4];
            int outCount = 0;

            for (int f = 0; f < frames; f++) {
                float cur = 0f;
                if (channels == 1) {
                    cur = input[f];
                } else {
                    int base = f * channels;
                    float sum = 0f;
                    for (int c = 0; c < channels; c++) sum += input[base + c];
                    cur = sum / channels;
                }
                long g = ++frameIndex;

                if (!hasLast) {
                    lastSample = cur;
                    hasLast = true;
                }

                while (nextPos <= g) {
                    double t = nextPos - (g - 1);
                    if (t < 0) t = 0;
                    if (t > 1) t = 1;
                    float value = (float) (lastSample + (cur - lastSample) * t);
                    out[outCount++] = (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, value));
                    nextPos += ratio;
                }
                lastSample = cur;
            }
            short[] result = new short[outCount];
            System.arraycopy(out, 0, result, 0, outCount);
            return result;
        }
    }

    // ------------------------------------------------------------------ WAV writer

    /** Escreve WAV PCM 16-bit mono com cabeçalho canônico de 44 bytes. */
    static final class WavWriter {
        private final RandomAccessFile raf;
        private final FileChannel channel;
        private long dataBytes = 0;
        private final int sampleRate;

        WavWriter(String path, int sampleRate, int channels) throws Exception {
            this.sampleRate = sampleRate;
            File file = new File(path);
            File parent = file.getParentFile();
            if (parent != null) parent.mkdirs();
            raf = new RandomAccessFile(file, "rw");
            raf.setLength(0);
            channel = raf.getChannel();
            writeHeader(0);
        }

        private void writeHeader(long dataLen) throws Exception {
            ByteBuffer buf = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
            buf.put("RIFF".getBytes("US-ASCII"));
            buf.putInt((int) (36 + dataLen));
            buf.put("WAVE".getBytes("US-ASCII"));
            buf.put("fmt ".getBytes("US-ASCII"));
            buf.putInt(16);
            buf.putShort((short) 1); // PCM
            buf.putShort((short) 1); // mono
            buf.putInt(sampleRate);
            buf.putInt(sampleRate * 2);
            buf.putShort((short) 2);
            buf.putShort((short) 16);
            buf.put("data".getBytes("US-ASCII"));
            buf.putInt((int) dataLen);
            buf.flip();
            raf.seek(0);
            channel.write(buf);
        }

        void write(short[] pcm) throws Exception {
            ByteBuffer buf = ByteBuffer.allocate(pcm.length * 2).order(ByteOrder.LITTLE_ENDIAN);
            for (short s : pcm) buf.putShort(s);
            buf.flip();
            raf.seek(44 + dataBytes);
            while (buf.hasRemaining()) channel.write(buf);
            dataBytes += pcm.length * 2L;
        }

        void close() {
            try {
                writeHeader(dataBytes);
            } catch (Exception ignored) {}
            try { raf.close(); } catch (Exception ignored) {}
        }
    }
}
