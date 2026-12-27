package com.zotish.voicetranslate;

import android.app.Activity;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;

final class BanglaSpeech {
    private final Activity activity;
    private final WebView browser;
    private final BanglaPack pack;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Session active;
    private boolean destroyed;

    BanglaSpeech(Activity activity, WebView browser) {
        this.activity = activity;
        this.browser = browser;
        pack = new BanglaPack(activity.getNoBackupFilesDir());
    }

    @JavascriptInterface public boolean installed() { return pack.present(); }
    @JavascriptInterface public void prepare(String id) { begin(id, true); }
    @JavascriptInterface public void start(String id, String from, String to) {
        if ("bn".equals(from) && "en".equals(to)) begin(id, false);
    }

    private synchronized void begin(String id, boolean setupOnly) {
        if (destroyed || id == null || !id.matches("[a-f0-9-]{36}")) return;
        if (active != null) stop(active.id);
        Session session = new Session(id);
        active = session;
        worker.execute(() -> session.load(setupOnly));
    }

    @JavascriptInterface public synchronized void frame(String id, String data, double capturedMs) {
        Session session = active;
        if (session == null || !session.ready || !session.id.equals(id) || data == null || data.length() > 2048) return;
        if (session.pending.incrementAndGet() > 32) {
            session.fail("This phone cannot keep up with offline speech.");
            return;
        }
        worker.execute(() -> {
            try {
                if (active == session && session.ready) session.engine.accept(Base64.decode(data, Base64.NO_WRAP), capturedMs);
            } catch (RuntimeException | LinkageError error) {
                session.fail("Local speech stopped. Please retry.");
            } finally { session.pending.decrementAndGet(); }
        });
    }

    @JavascriptInterface public synchronized void stop(String id) {
        Session session = active;
        if (session == null || !session.id.equals(id)) return;
        active = null;
        // Release JNI handles only after outstanding decode operations have returned.
        worker.execute(session::close);
    }

    synchronized void destroy() {
        destroyed = true;
        if (active != null) stop(active.id);
        worker.shutdown();
    }

    private final class Session {
        final String id;
        final AtomicInteger pending = new AtomicInteger();
        volatile boolean ready;
        Translator translator;
        BanglaStream engine;
        String hypothesis;
        Task<String> prediction;
        Session(String id) { this.id = id; }

        void emit(String type, String value, String original) {
            double endMs = "phrase".equals(type) ? engine.lastVoiceMs : 0;
            activity.runOnUiThread(() -> {
                if (active != this || activity.isDestroyed()) return;
                browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('vt-local',{detail:{id:"
                    + JSONObject.quote(id) + ",type:" + JSONObject.quote(type) + ",value:"
                    + JSONObject.quote(value) + ",endMs:" + endMs + ",original:" + JSONObject.quote(original) + "}}))", null);
            });
        }

        void fail(String message) {
            ready = false;
            emit("error", message, "");
            activity.runOnUiThread(() -> stop(id));
        }

        void load(boolean setupOnly) {
            try {
                if (active != this) return;
                emit("status", pack.present() ? "Checking Bangla pack..." : "Downloading Bangla speech...", "");
                pack.ensure(() -> active != this, pct -> emit("status", "Downloading Bangla speech: " + pct + "%", ""));
                if (active != this) return;
                emit("status", "Preparing English translation...", "");
                translator = Translation.getClient(new TranslatorOptions.Builder()
                    .setSourceLanguage("bn").setTargetLanguage("en").build());
                Task<Void> download = translator.downloadModelIfNeeded(new DownloadConditions.Builder().build());
                for (int i = 0; i < 900 && !download.isComplete(); i++) {
                    if (active != this) return;
                    Thread.sleep(200);
                }
                if (active != this) return;
                if (!download.isSuccessful()) {
                    fail("English translation pack unavailable. Check your connection and retry.");
                    return;
                }
                emit("status", "Starting Bangla speech...", "");
                Task<String> warm = translator.translate("হ্যালো");
                engine = new BanglaStream(pack, this::translate);
                Tasks.await(warm, 15, TimeUnit.SECONDS);
                if (active != this) return;
                ready = !setupOnly;
                emit("ready", "", "");
            } catch (java.io.IOException error) {
                fail("Could not download or verify Bangla speech. Check storage and retry on Wi-Fi.");
            } catch (Exception | LinkageError error) {
                fail("Cannot start Bangla on this device. Try online translation.");
            }
        }

        void translate(String text, boolean complete) {
            if (active != this || !ready || text.isEmpty()) return;
            if (!complete) {
                if (prediction != null && !prediction.isComplete()) return;
                hypothesis = text;
                prediction = translator.translate(text);
                return;
            }
            // Only reuse a translation when the final transcript matches exactly.
            Task<String> task = text.equals(hypothesis) && prediction != null
                    && (!prediction.isComplete() || prediction.isSuccessful()) ? prediction : translator.translate(text);
            prediction = null;
            hypothesis = null;
            try {
                String translated = Tasks.await(task, 1, TimeUnit.SECONDS);
                if (translated == null || translated.trim().isEmpty()) throw new IllegalStateException();
                emit("phrase", translated.trim(), text);
            } catch (Exception error) { fail("Local translation paused. Please retry."); }
        }

        void close() {
            ready = false;
            if (engine != null) engine.close();
            if (translator != null) translator.close();
        }
    }
}
