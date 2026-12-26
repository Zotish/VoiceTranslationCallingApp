package com.zotish.voicetranslate;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

final class AppUpdates {
    private static final String BASE = "https://voicetranslate-14hb.onrender.com/api/android/";
    private static final int INSTALL_PERMISSION = 54;
    private static final int MAX_BYTES = 32 * 1024 * 1024;
    private final Activity activity;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean busy;
    private boolean active;
    private boolean inCall;
    private boolean waiting;
    private long lastCheck;
    private AlertDialog dialog;
    private JSONObject update;

    AppUpdates(Activity activity) { this.activity = activity; }

    void setInCall(boolean value) {
        inCall = value;
        if (value && dialog != null) dialog.dismiss();
    }

    void pause() { active = false; }

    void resume() {
        active = true;
        if (waiting || busy || inCall || (dialog != null && dialog.isShowing())) return;
        if (System.currentTimeMillis() - lastCheck < 60000) return;
        lastCheck = System.currentTimeMillis();
        busy = true;
        worker.execute(() -> {
            try {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                download("latest", bytes, 4096);
                JSONObject info = new JSONObject(bytes.toString("UTF-8"));
                PackageInfo installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                if (info.getInt("versionCode") <= installed.versionCode) return;
                String name = info.getString("versionName");
                if (!name.matches("[0-9]+\\.[0-9]+\\.[0-9]+")) return;
                activity.runOnUiThread(() -> {
                    if (!available()) return;
                    update = info;
                    dialog = new AlertDialog.Builder(activity)
                        .setTitle("VoiceTranslate " + name + " is available")
                        .setMessage("Download the signed update? Android will ask you to confirm installation.")
                        .setNegativeButton("Later", null)
                        .setPositiveButton("Update", (d, button) -> begin())
                        .show();
                });
            } catch (Exception ignored) {
                // A failed background check must not block calls or sign-in.
            } finally {
                activity.runOnUiThread(() -> busy = false);
            }
        });
    }

    private boolean available() {
        return active && !inCall && !activity.isDestroyed() && !activity.isFinishing();
    }

    private void begin() {
        if (busy || !available()) return;
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            waiting = true;
            try {
                activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())), INSTALL_PERMISSION);
            } catch (RuntimeException ex) {
                waiting = false;
                notifyUser("Allow installs from VoiceTranslate in Android settings.");
            }
            return;
        }
        install();
    }

    void permissionResult(int requestCode) {
        if (requestCode != INSTALL_PERMISSION || !waiting) return;
        waiting = false;
        if (activity.getPackageManager().canRequestPackageInstalls() && !inCall) install();
        else notifyUser("Update cancelled.");
    }

    private static byte[] download(String endpoint, OutputStream out, int limit) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(BASE + endpoint).openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(75000);
        connection.setUseCaches(false);
        connection.setInstanceFollowRedirects(false);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            if (connection.getResponseCode() != 200) throw new IOException();
            try (InputStream stream = connection.getInputStream()) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = stream.read(buffer)) != -1) {
                    limit -= count;
                    if (limit < 0 || Thread.currentThread().isInterrupted()) throw new IOException();
                    digest.update(buffer, 0, count);
                    out.write(buffer, 0, count);
                }
            }
            return digest.digest();
        } finally {
            connection.disconnect();
        }
    }

    private static Signature[] signers(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.signingInfo.getApkContentsSigners() : info.signatures;
    }

    private void install() {
        busy = true;
        notifyUser("Downloading update…");
        worker.execute(() -> {
            File temp = null;
            try {
                temp = File.createTempFile("download", ".apk", activity.getCacheDir());
                byte[] hash;
                try (FileOutputStream output = new FileOutputStream(temp)) {
                    hash = download("download", output, MAX_BYTES);
                }
                StringBuilder hex = new StringBuilder();
                for (byte value : hash) hex.append(String.format("%02x", value & 255));
                if (!hex.toString().equals(update.getString("sha256"))) throw new IOException();
                PackageManager pm = activity.getPackageManager();
                int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
                PackageInfo installed = pm.getPackageInfo(activity.getPackageName(), flags);
                PackageInfo apk = pm.getPackageArchiveInfo(temp.getPath(), flags);
                if (apk == null || !installed.packageName.equals(apk.packageName) ||
                    apk.versionCode <= installed.versionCode || apk.versionCode != update.getInt("versionCode") ||
                    !update.getString("versionName").equals(apk.versionName) ||
                    signers(installed).length == 0 || !Arrays.equals(signers(installed), signers(apk)) ||
                    !temp.renameTo(UpdateProvider.file(activity))) throw new IOException();
                activity.runOnUiThread(() -> {
                    if (!available()) return;
                    try {
                        activity.startActivity(new Intent(Intent.ACTION_VIEW)
                            .setDataAndType(UpdateProvider.URI, UpdateProvider.MIME)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } catch (RuntimeException ex) { notifyUser("Cannot open Android installer."); }
                });
            } catch (Exception ex) {
                activity.runOnUiThread(() -> notifyUser("Could not download or verify the update. Try again later."));
            } finally {
                if (temp != null) temp.delete();
                activity.runOnUiThread(() -> busy = false);
            }
        });
    }

    private void notifyUser(String message) {
        Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
    }

    void close() {
        worker.shutdownNow();
        if (dialog != null) dialog.dismiss();
    }
}
