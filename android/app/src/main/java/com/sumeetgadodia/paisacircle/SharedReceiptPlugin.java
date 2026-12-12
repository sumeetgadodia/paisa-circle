package com.sumeetgadodia.paisacircle;

import android.content.Intent;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Base64;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;

@CapacitorPlugin(name = "SharedReceipt")
public class SharedReceiptPlugin extends Plugin {
    private static final int MAX_BYTES = 5 * 1024 * 1024;
    private static final long MAX_PIXELS = 50_000_000L;
    private static final long HOLD_MILLIS = 15 * 60 * 1000L;
    private PendingReceipt pending;

    private record PendingReceipt(String id, byte[] bytes, String type, String error, long expiresAt) {}

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        getBridge().execute(() -> {
            pending = receive(intent);
            notifyListeners("receiptReady", new JSObject());
        });
    }

    private PendingReceipt receive(Intent intent) {
        String id = UUID.randomUUID().toString();
        long expiresAt = SystemClock.elapsedRealtime() + HOLD_MILLIS;
        try {
            Uri uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() == 1) {
                uri = intent.getClipData().getItemAt(0).getUri();
            }
            if (uri == null || !"content".equals(uri.getScheme())
                    || (intent.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0
                    || (getContext().getPackageName() + ".fileprovider").equals(uri.getAuthority())) {
                throw new IOException("Share a photo from your camera or gallery.");
            }
            byte[] bytes = readImage(uri);
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            String type = bounds.outMimeType;
            if (!("image/jpeg".equals(type) || "image/png".equals(type) || "image/webp".equals(type))
                    || bounds.outWidth <= 0 || bounds.outHeight <= 0
                    || (long) bounds.outWidth * bounds.outHeight > MAX_PIXELS) {
                throw new IOException("Choose a JPG, PNG or WebP receipt with a lower resolution.");
            }
            return new PendingReceipt(id, bytes, type, null, expiresAt);
        } catch (IOException error) {
            return new PendingReceipt(id, null, null, error.getMessage(), expiresAt);
        } catch (RuntimeException error) {
            return new PendingReceipt(id, null, null, "Couldn’t open that photo. Try sharing it again.", expiresAt);
        }
    }

    private byte[] readImage(Uri uri) throws IOException {
        try (InputStream input = getContext().getContentResolver().openInputStream(uri);
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            if (input == null) throw new IOException("Couldn’t open that photo. Try sharing it again.");
            byte[] buffer = new byte[16 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > MAX_BYTES) throw new IOException("Choose a receipt photo smaller than 5 MB.");
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    private PendingReceipt current() {
        if (pending != null && SystemClock.elapsedRealtime() >= pending.expiresAt()) pending = null;
        return pending;
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        PendingReceipt receipt = current();
        JSObject result = new JSObject();
        if (receipt != null) {
            result.put("id", receipt.id());
            if (receipt.error() != null) result.put("error", receipt.error());
        }
        call.resolve(result);
    }

    @PluginMethod
    public void read(PluginCall call) {
        PendingReceipt receipt = current();
        if (receipt == null || receipt.bytes() == null || !receipt.id().equals(call.getString("id"))) {
            call.reject("Share the photo again to continue.");
            return;
        }
        JSObject result = new JSObject();
        result.put("mimeType", receipt.type());
        result.put("data", Base64.encodeToString(receipt.bytes(), Base64.NO_WRAP));
        call.resolve(result);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        if (pending != null && pending.id().equals(call.getString("id"))) pending = null;
        call.resolve();
    }
}
