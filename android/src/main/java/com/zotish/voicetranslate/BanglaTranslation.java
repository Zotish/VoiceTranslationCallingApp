package com.zotish.voicetranslate;

import android.app.DownloadManager;
import android.content.Context;
import android.database.Cursor;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.util.concurrent.CancellationException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

// Setup can use the network. A call must never wait on Android DownloadManager.
final class BanglaTranslation {
    private static final TranslateRemoteModel MODEL = new TranslateRemoteModel.Builder("bn").build();

    private static boolean installed(BooleanSupplier cancelled, Consumer<String> status) throws Exception {
        Task<Boolean> check = RemoteModelManager.getInstance().isModelDownloaded(MODEL);
        long started = System.nanoTime();
        boolean notified = false;
        while (!check.isComplete()) {
            if (cancelled.getAsBoolean()) throw new CancellationException();
            long seconds = TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - started);
            if (seconds >= 90) throw new TimeoutException("Android model service not responding");
            if (!notified && seconds >= 3) {
                status.accept("Waiting for the Android model service...");
                notified = true;
            }
            Thread.sleep(100);
        }
        return Tasks.await(check);
    }

    // DownloadManager only exposes this app's downloads. Read counters, never
    // the signed model URL. APK and ASR files use a separate HTTPS client.
    private static String progress(Context context) {
        DownloadManager downloads = context.getSystemService(DownloadManager.class);
        DownloadManager.Query query = new DownloadManager.Query().setFilterByStatus(
            DownloadManager.STATUS_RUNNING | DownloadManager.STATUS_PAUSED | DownloadManager.STATUS_PENDING);
        try (Cursor rows = downloads.query(query)) {
            if (rows == null || !rows.moveToFirst()) return "Checking translation pack...";
            int state = rows.getInt(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (state == DownloadManager.STATUS_PAUSED) return "Download paused. Stay on a stable network.";
            long bytes = rows.getLong(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long size = rows.getLong(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            if (size > 0) return "Translation pack: " + (bytes * 100 / size) + "%";
        } catch (RuntimeException ignored) { /* The model manager remains authoritative. */ }
        return "Waiting for Android Download Manager...";
    }

    static void install(Context context, BooleanSupplier cancelled, Consumer<String> status) throws Exception {
        if (installed(cancelled, status)) return;
        for (int attempt = 0; attempt < 2; attempt++) {
            if (cancelled.getAsBoolean()) throw new CancellationException();
            status.accept(attempt == 0 ? "Downloading translation pack..." : "Retrying translation pack...");
            Task<Void> job = RemoteModelManager.getInstance().download(MODEL, new DownloadConditions.Builder().build());
            long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(6);
            int tick = 0;
            String lastStatus = "";
            while (!job.isComplete()) {
                if (cancelled.getAsBoolean()) throw new CancellationException();
                if (++tick % 16 == 0) {
                    String message = progress(context);
                    if (!message.equals(lastStatus)) status.accept(message);
                    lastStatus = message;
                }
                if (System.nanoTime() >= deadline) {
                    if (installed(cancelled, status)) return;
                    throw new TimeoutException("Translation download pending");
                }
                Thread.sleep(250);
            }
            if (job.isSuccessful() || installed(cancelled, status)) return;
            if (attempt == 1) throw new IllegalStateException("Translation download failed", job.getException());
            Thread.sleep(1500);
        }
    }

    static Translator open(BooleanSupplier cancelled, Runnable slow) throws Exception {
        // The first translation is also the readiness check. Never request a
        // download when opening a call. Reuse the same task on slow devices.
        if (cancelled.getAsBoolean()) throw new CancellationException();
        Translator translator = Translation.getClient(new TranslatorOptions.Builder()
            .setSourceLanguage("bn").setTargetLanguage("en").build());
        try {
            Task<String> warm = translator.translate("হ্যালো");
            long started = System.nanoTime();
            boolean notified = false;
            while (!warm.isComplete()) {
                if (cancelled.getAsBoolean()) throw new CancellationException();
                long seconds = TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - started);
                if (seconds >= 55) throw new TimeoutException("Local translator startup");
                if (!notified && seconds >= 3) {
                    slow.run();
                    notified = true;
                }
                Thread.sleep(50);
            }
            if (!warm.isSuccessful() || warm.getResult() == null || warm.getResult().trim().isEmpty())
                throw new IllegalStateException("Offline translator unavailable", warm.getException());
            return translator;
        } catch (Exception error) {
            translator.close();
            throw error;
        }
    }

    static Task<String> translate(Translator translator, String text) {
        String parsed = BanglaIntent.translate(text);
        return parsed != null ? Tasks.forResult(parsed) : translator.translate(text);
    }
}
