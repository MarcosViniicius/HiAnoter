package com.hianoter.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "HiAnoterDocumentExport")
public final class DocumentExportPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private File stagedFile(PluginCall call) throws IOException {
        Uri uri = Uri.parse(call.getString("uri", ""));
        String path = uri.getPath();
        if (!"file".equals(uri.getScheme()) || path == null) throw new IOException("Invalid export URI");
        File root = new File(getContext().getCacheDir(), "hianoter-save").getCanonicalFile();
        File file = new File(path).getCanonicalFile();
        if (!file.getPath().startsWith(root.getPath() + File.separator) || !file.isFile()) {
            throw new IOException("Export file is unavailable");
        }
        return file;
    }

    @PluginMethod
    public void save(PluginCall call) {
        try {
            File file = stagedFile(call);
            String mimeType = call.getString("mimeType", "");
            Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            picker.addCategory(Intent.CATEGORY_OPENABLE);
            picker.setType(mimeType.isEmpty() ? "application/octet-stream" : mimeType);
            picker.putExtra(Intent.EXTRA_TITLE, file.getName());
            getActivity().runOnUiThread(() -> {
                try {
                    startActivityForResult(call, picker, "destinationSelected");
                } catch (ActivityNotFoundException | SecurityException error) {
                    call.reject("DOCUMENT_EXPORT_FAILED");
                }
            });
        } catch (IOException | SecurityException error) {
            call.reject("DOCUMENT_EXPORT_FAILED");
        }
    }

    @ActivityCallback
    private void destinationSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri destination = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }

        worker.execute(() -> {
            try (FileInputStream input = new FileInputStream(stagedFile(call));
                 OutputStream output = getContext().getContentResolver().openOutputStream(destination, "w")) {
                if (output == null) throw new IOException("Cannot open the selected file");
                byte[] buffer = new byte[65536];
                for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
            } catch (IOException | SecurityException error) {
                try { getContext().getContentResolver().delete(destination, null, null); }
                catch (RuntimeException ignored) { }
                call.reject("DOCUMENT_EXPORT_FAILED");
                return;
            }
            call.resolve(new JSObject().put("saved", true));
        });
    }

    @PluginMethod
    public void print(PluginCall call) {
        String title = call.getString("title", "HiAnoter");
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager manager = getActivity().getSystemService(PrintManager.class);
                if (manager == null) {
                    call.reject("DOCUMENT_PRINT_FAILED");
                    return;
                }
                manager.print(title, getBridge().getWebView().createPrintDocumentAdapter(title),
                        new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("DOCUMENT_PRINT_FAILED");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }
}
