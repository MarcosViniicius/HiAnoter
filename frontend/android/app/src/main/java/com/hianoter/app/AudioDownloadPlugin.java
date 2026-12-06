package com.hianoter.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.util.Locale;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name = "HiAnoterAudioDownload")
public final class AudioDownloadPlugin extends Plugin {
    private static final int CONVERTED_READ_TIMEOUT_MS = 11 * 60 * 1000;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void save(PluginCall call) {
        worker.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = open(call, "HEAD");
                String encoded = connection.getHeaderField("X-HiAnoter-Filename");
                if (encoded != null) call.getData().put("expectedFilename", encoded);
                String filename = encoded == null ? "hianoter-audio" : URLDecoder.decode(encoded, "UTF-8");
                String contentType = connection.getContentType();
                int dot = filename.lastIndexOf('.');
                String extension = dot < 0 ? "" : filename.substring(dot + 1).toLowerCase(Locale.ROOT);
                String mappedType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                String pickerType = mappedType != null && contentType != null && mappedType.equalsIgnoreCase(contentType.split(";", 2)[0])
                        ? mappedType : "application/octet-stream";
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(pickerType);
                intent.putExtra(Intent.EXTRA_TITLE, filename);
                getActivity().runOnUiThread(() -> {
                    try { startActivityForResult(call, intent, "documentSelected"); }
                    catch (ActivityNotFoundException e) { call.reject("AUDIO_DOWNLOAD_FAILED"); }
                });
            } catch (IOException | SecurityException e) {
                call.reject("AUDIO_DOWNLOAD_FAILED");
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    @ActivityCallback
    private void documentSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri destination = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }

        worker.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = open(call, "GET");
                String expected = call.getString("expectedFilename", "");
                if (!expected.isEmpty() && !expected.equals(connection.getHeaderField("X-HiAnoter-Filename"))) {
                    throw new IOException("Audio export changed while choosing the destination");
                }
                try (InputStream in = connection.getInputStream();
                     OutputStream out = getContext().getContentResolver().openOutputStream(destination, "w")) {
                    if (out == null) throw new IOException("Cannot open selected file");
                    byte[] buffer = new byte[65536];
                    for (int count; (count = in.read(buffer)) != -1; ) out.write(buffer, 0, count);
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | SecurityException e) {
                try { getContext().getContentResolver().delete(destination, null, null); }
                catch (RuntimeException ignored) { }
                call.reject("AUDIO_DOWNLOAD_FAILED");
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    private static HttpURLConnection open(PluginCall call, String method) throws IOException {
        URL url = new URL(call.getString("url", ""));
        if (!url.getProtocol().equals("http") && !url.getProtocol().equals("https")) throw new IOException("Invalid URL");
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        try {
            connection.setConnectTimeout(10000);
            String format = Uri.parse(url.toString()).getQueryParameter("format");
            boolean converted = "GET".equals(method) && format != null && !format.isEmpty()
                    && !"original".equals(format) && !"stored".equals(format);
            connection.setReadTimeout(converted ? CONVERTED_READ_TIMEOUT_MS : 30000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method);
            if (connection.getResponseCode() != 200) throw new IOException("Audio unavailable");
            return connection;
        } catch (IOException e) {
            connection.disconnect();
            throw e;
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }
}
