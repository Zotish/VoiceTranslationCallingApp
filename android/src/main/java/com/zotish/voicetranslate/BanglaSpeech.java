package com.zotish.voicetranslate;

import android.app.Activity;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.nl.translate.Translator;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;

final class BanglaSpeech {
    private final Activity activity;
    private final WebView browser;
    private final BanglaPack pack;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    // Worker-confined, never retain a stream, prediction or callback across calls.
    private BanglaStream engine;
    private Translator translator;
    private ScheduledFuture<?> expiry;
    private volatile Session active;
    private volatile boolean destroyed;
    private boolean preloading;

    BanglaSpeech(Activity activity, WebView browser) {
        this.activity = activity;
        this.browser = browser;
        pack = new BanglaPack(activity.getNoBackupFilesDir());
    }

    @JavascriptInterface public boolean installed() { return pack.present(); }
    // Invoked only for calls after the user opted in. No download, audio
    // capture or translation of user data is allowed during preloading.
    @JavascriptInterface public synchronized void preload() {
        if (destroyed || active != null || preloading) return;
        preloading = true;
        worker.execute(() -> {
            try {
                if (destroyed) return;
                if (engine == null || translator == null) {
                    releaseModels();
                    if (!pack.verified()) return;
                    pack.vocabulary(activity.getAssets());
                    translator = BanglaTranslation.open(() -> destroyed, () -> {});
                    if (!destroyed) engine = new BanglaStream(pack, null);
                }
                keepWarm();
            } catch (Exception | LinkageError error) {
                // Preloading is optional. A real start will surface any failure.
                releaseModels();
            } finally {
                synchronized (BanglaSpeech.this) { preloading = false; }
            }
        });
    }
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
                if (active == session && session.ready) engine.accept(Base64.decode(data, Base64.NO_WRAP), capturedMs);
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
        worker.execute(this::releaseModels);
        worker.shutdown();
    }

    private void releaseModels() {
        if (expiry != null) expiry.cancel(false);
        expiry = null;
        if (engine != null) engine.close();
        if (translator != null) translator.close();
        translator = null;
        engine = null;
    }

    private synchronized void keepWarm() {
        if (destroyed) {
            releaseModels();
            return;
        }
        if (expiry != null) expiry.cancel(false);
        engine.reset(null);
        expiry = worker.schedule(this::releaseModels, 120, TimeUnit.SECONDS);
    }

    private final class Session {
        final String id;
        final AtomicInteger pending = new AtomicInteger();
        volatile boolean ready;
        BanglaSession speech;
        volatile boolean healthy;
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
            healthy = false;
            emit("error", message, "");
            activity.runOnUiThread(() -> stop(id));
        }

        void load(boolean setupOnly) {
            try {
                if (active != this) return;
                if (expiry != null) expiry.cancel(false);
                if (engine == null || translator == null || setupOnly) {
                    releaseModels();
                    if (setupOnly) {
                        BanglaTranslation.install(activity, () -> active != this, message -> emit("status", message, ""));
                    }
                    if (active != this) return;
                    emit("status", "Checking Bangla pack...", "");
                    if (setupOnly) {
                        pack.ensure(() -> active != this, pct -> emit("status", "Downloading Bangla speech: " + pct + "%", ""));
                    } else if (!pack.verified()) {
                        fail("Check Bangla speech in Settings before calling.");
                        return;
                    }
                    if (active != this) return;
                    pack.vocabulary(activity.getAssets());
                    emit("status", "Preparing English translation...", "");
                    translator = BanglaTranslation.open(() -> active != this,
                        () -> emit("status", "Starting offline translator. No download needed...", ""));
                    if (active != this) return;
                    emit("status", "Starting Bangla speech...", "");
                    engine = new BanglaStream(pack, this::translate);
                } else engine.reset(this::translate);
                if (active != this) return;
                speech = new BanglaSession(translator);
                healthy = true;
                ready = !setupOnly;
                emit("ready", "", "");
            } catch (java.util.concurrent.TimeoutException error) {
                fail(setupOnly ? "Setup is taking too long. Check Download Manager and retry on Wi-Fi."
                    : "Offline translation is slow to start. Close other apps and retry.");
            } catch (java.io.IOException error) {
                fail("Could not download or verify Bangla speech. Check storage and retry on Wi-Fi.");
            } catch (IllegalStateException error) {
                fail("Check the Bangla translation pack in Settings. Make sure Android Download Manager is enabled.");
            } catch (Exception | LinkageError error) {
                fail("Cannot start Bangla on this device. Try online translation.");
            }
        }

        void translate(String text, boolean complete) {
            if (active != this || !ready || text.isEmpty()) return;
            if (!complete) {
                speech.preview(text);
                return;
            }
            Task<String> task = speech.confirm(text);
            try {
                String translated = Tasks.await(task, 1, TimeUnit.SECONDS);
                if (translated == null || translated.trim().isEmpty()) throw new IllegalStateException();
                emit("phrase", translated.trim(), text);
            } catch (Exception error) { fail("Local translation paused. Please retry."); }
        }

        void close() {
            ready = false;
            speech = null;
            if (!healthy || worker.isShutdown()) {
                releaseModels();
                return;
            }
            keepWarm();
        }
    }
}
