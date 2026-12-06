package com.hianoter.app;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Ponte chamada pelo backend Python (Chaquopy) dentro do app:
 * transcrição Whisper nativa, processamento de áudio (MediaCodec) e PDF (PdfRenderer).
 */
public final class HianoterNative {

    private static final String TAG = "HiAnoterNative";
    private static final ScheduledExecutorService PROGRESS_EXECUTOR = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread worker = new Thread(task, "hinoter-whisper-progress");
        worker.setDaemon(true);
        return worker;
    });

    static {
        System.loadLibrary("hianoter_whisper");
    }

    /** Progresso 0–100 reportado de volta ao Python durante a transcrição. */
    public interface ProgressCallback {
        void onProgress(int pct);
        boolean isCancelled();
    }

    private HianoterNative() {}

    // ------------------------------------------------------------------ transcrição

    /**
     * Transcreve um arquivo de áudio usando whisper.cpp embarcado.
     *
     * @return JSON: {"text": "...", "duration": s, "segments": [{"start","end","text"}]}
     */
    public static String transcribe(
            String audioPath,
            String modelPath,
            String language,
            String prompt,
            int threads,
            String workDir,
            boolean pcm16kMono,
            ProgressCallback callback) {
        File wav = pcm16kMono ? new File(audioPath) : new File(workDir, "hianoter_decode_" + UUID.randomUUID() + ".wav");
        ScheduledFuture<?> updates = null;
        byte[] result;
        try {
            if (callback != null) callback.onProgress(0);
            if (!pcm16kMono && !AudioTools.decodeToWav16kMono(audioPath, wav.getAbsolutePath(),
                    () -> callback != null && callback.isCancelled())) {
                throw new IllegalStateException("falha ao decodificar o áudio");
            }
            ByteBuffer progress = ByteBuffer.allocateDirect(2 * Integer.BYTES);
            if (callback != null) {
                if (callback.isCancelled()) nativeCancel(progress);
                callback.onProgress(2);
                updates = PROGRESS_EXECUTOR.scheduleWithFixedDelay(new Runnable() {
                    private int lastReport = 2;

                    @Override
                    public void run() {
                        if (callback.isCancelled()) {
                            nativeCancel(progress);
                            return;
                        }
                        int current = nativeProgress(progress);
                        if (current > lastReport) {
                            lastReport = current;
                            callback.onProgress(current);
                        }
                    }
                }, 200, 200, TimeUnit.MILLISECONDS);
            }
            result = nativeTranscribe(
                    wav.getAbsolutePath(),
                    modelPath,
                    language == null ? "" : language,
                    prompt == null ? "" : prompt,
                    threads > 0 ? threads : 4,
                    progress);
        } finally {
            if (updates != null) updates.cancel(false);
            //noinspection ResultOfMethodCallIgnored
            if (!pcm16kMono) wav.delete();
        }
        if (callback != null) callback.onProgress(100);
        return new String(result, StandardCharsets.UTF_8);
    }

    private static native byte[] nativeTranscribe(
            String wavPath, String modelPath, String language, String prompt, int threads, ByteBuffer progress);

    private static native int nativeProgress(ByteBuffer progress);
    private static native void nativeCancel(ByteBuffer progress);

    // ------------------------------------------------------------------ áudio

    public static boolean decodeToWav16kMono(String input, String output) {
        return AudioTools.decodeToWav16kMono(input, output);
    }

    public static boolean decodeToWav16kMonoLimited(String input, String output, int maxFrames) {
        return AudioTools.decodeToWav16kMono(input, output, maxFrames);
    }

    /** @return caminho do arquivo realmente gravado ("." vazio em falha). */
    public static String compressForApi(String input, String output, int startMs, int durationMs, int bitrateKbps) {
        return AudioTools.compressForApi(input, output, startMs, durationMs, bitrateKbps);
    }

    public static double durationSeconds(String path) {
        return AudioTools.durationSeconds(path);
    }

    // ------------------------------------------------------------------ pdf

    public static int pdfPageCount(String path) {
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(
                new File(path), ParcelFileDescriptor.MODE_READ_ONLY);
             PdfRenderer renderer = new PdfRenderer(fd)) {
            return renderer.getPageCount();
        } catch (Exception e) {
            Log.e(TAG, "pdfPageCount falhou: " + e.getMessage());
            return 0;
        }
    }

    /** Renderiza uma página do PDF em PNG preservando a proporção (largura alvo em px). */
    public static boolean renderPdfPage(String path, int pageIndex, String outputPng, int targetWidth) {
        ParcelFileDescriptor fd = null;
        PdfRenderer renderer = null;
        PdfRenderer.Page page = null;
        Bitmap bitmap = null;
        try {
            fd = ParcelFileDescriptor.open(new File(path), ParcelFileDescriptor.MODE_READ_ONLY);
            renderer = new PdfRenderer(fd);
            if (pageIndex < 0 || pageIndex >= renderer.getPageCount()) return false;
            page = renderer.openPage(pageIndex);

            int width = Math.max(320, targetWidth);
            int height = Math.max(1, Math.round(page.getHeight() * (width / (float) page.getWidth())));
            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            bitmap.eraseColor(Color.WHITE);
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

            File out = new File(outputPng);
            File parent = out.getParentFile();
            if (parent != null) parent.mkdirs();
            try (OutputStream os = new FileOutputStream(out)) {
                bitmap.compress(Bitmap.CompressFormat.PNG, 92, os);
            }
            return out.exists() && out.length() > 0;
        } catch (Exception e) {
            Log.e(TAG, "renderPdfPage falhou: " + e.getMessage());
            return false;
        } finally {
            if (bitmap != null) bitmap.recycle();
            if (page != null) page.close();
            if (renderer != null) renderer.close();
            if (fd != null) {
                try { fd.close(); } catch (Exception ignored) {}
            }
        }
    }
}
