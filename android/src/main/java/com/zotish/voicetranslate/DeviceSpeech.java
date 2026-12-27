package com.zotish.voicetranslate;

import android.app.Activity;
import android.content.Intent;
import android.media.AudioFormat;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.RecognitionListener;
import android.speech.ModelDownloadListener;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import com.google.android.gms.tasks.Task;
import org.json.JSONObject;
import java.io.Closeable;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;

// API 33 lets recognition consume the same PCM as WebRTC without a second mic request.
final class DeviceSpeech {
    private final Activity activity;
    private final WebView browser;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile Session active;
    private boolean destroyed;

    DeviceSpeech(Activity activity, WebView browser) {
        this.activity = activity;
        this.browser = browser;
    }

    @JavascriptInterface public void start(String id, String from, String to) {
        begin(id, from, to, false);
    }

    @JavascriptInterface public void probe(String id, String from, String to) {
        begin(id, from, to, true);
    }

    private void begin(String id, String from, String to, boolean probing) {
        if (id == null || !id.matches("[a-f0-9-]{36}") ||
                !("bn".equals(from) && "en".equals(to) || "en".equals(from) && "bn".equals(to))) return;
        main.post(() -> {
            if (destroyed) return;
            if (probing && active != null && !active.probing) return;
            if (active != null) active.close();
            active = new Session(id, from, to, probing);
            active.prepare();
        });
    }

    @JavascriptInterface public void frame(String id, String data) {
        Session session = active;
        if (session == null || !session.id.equals(id) || data == null || data.length() > 4096) return;
        OutputStream sink = session.sink;
        if (sink == null) return;
        try {
            session.writer.execute(() -> {
                if (session.sink != sink) return;
                try {
                    sink.write(Base64.decode(data, Base64.NO_WRAP));
                } catch (IOException | IllegalArgumentException e) {
                    main.post(() -> {
                        if (session.sink == sink) session.fail("Offline speech input stopped. Try again.");
                    });
                }
            });
        } catch (RejectedExecutionException e) {
            main.post(() -> session.fail("Offline speech input is busy. Try again."));
        }
    }

    @JavascriptInterface public void stop(String id) {
        main.post(() -> {
            if (active != null && active.id.equals(id)) active.close();
        });
    }

    void destroy() {
        destroyed = true;
        if (active != null) active.close();
    }

    private static void release(Closeable resource) {
        if (resource == null) return;
        try { resource.close(); } catch (IOException ignored) {}
    }

    private final class Session {
        final String id, from, to;
        final boolean probing;
        final ThreadPoolExecutor writer = new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(16));
        final ArrayDeque<Runnable> deliveries = new ArrayDeque<>();
        Translator translator;
        SpeechRecognizer recognizer;
        volatile OutputStream sink;
        ParcelFileDescriptor input;
        String tag;
        String hypothesis;
        Task<String> prediction;
        int restarts;
        boolean ready;
        boolean requestedDownload;
        boolean preparingTranslator;
        boolean segmented = true;
        int idleRestarts;
        final Runnable checkAgain = this::checkLanguage;
        final Runnable timeout = () -> fail("Offline setup timed out. Check the language packs and try again.");

        Session(String id, String from, String to, boolean probing) {
            this.id = id;
            this.from = from;
            this.to = to;
            this.probing = probing;
        }

        boolean current() { return !destroyed && active == this; }

        void emit(String type, String value, String original) {
            if (!current()) return;
            JSONObject payload = new JSONObject();
            try {
                payload.put("id", id).put("type", type).put("value", value).put("original", original);
            } catch (org.json.JSONException ignored) { return; }
            browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('vt-local',{detail:" +
                payload.toString() + "}))", null);
        }

        void fail(String message) {
            if (!current()) return;
            if (probing) emit("support", "unavailable", "");
            else emit("error", message, "");
            close();
        }

        Intent languageIntent() {
            return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, tag)
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
        }

        String match(java.util.List<String> languages) {
            String match = null;
            for (String candidate : languages) {
                String normalized = candidate.replace('_', '-');
                if (tag.equalsIgnoreCase(normalized)) return normalized;
                if (Locale.forLanguageTag(normalized).getLanguage().equals(from)) match = normalized;
            }
            return match;
        }

        void prepare() {
            main.postDelayed(timeout, probing ? 4000 : 90000);
            tag = from.equals("bn") ? "bn-BD" : "en-US";
            try {
                recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(activity);
                checkLanguage();
            } catch (RuntimeException e) {
                fail("Offline recognition is unavailable on this phone.");
            }
        }

        String languageName() { return from.equals("bn") ? "Bangla" : "English"; }

        void checkLanguage() {
            if (!current() || preparingTranslator) return;
            try {
                recognizer.checkRecognitionSupport(languageIntent(), activity.getMainExecutor(), new RecognitionSupportCallback() {
                    @Override public void onError(int code) {
                        if (!current() || preparingTranslator) return;
                        // Some on-device engines can listen but cannot enumerate packs.
                        if (code == SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT && !probing) prepareTranslator();
                        else if (from.equals("bn") && tag.equals("bn-BD")) {
                            tag = "bn-IN";
                            checkLanguage();
                        }
                        else fail("Could not check offline " + languageName() + " (" + code + "). Retry or use cloud translation.");
                    }
                    @Override public void onSupportResult(RecognitionSupport support) {
                        if (!current() || preparingTranslator) return;
                        String installed = match(support.getInstalledOnDeviceLanguages());
                        String available = match(support.getSupportedOnDeviceLanguages());
                        String pending = match(support.getPendingOnDeviceLanguages());
                        // A probe must never record audio or trigger a model download.
                        if (probing && (installed != null || available != null || pending != null)) {
                            emit("support", "available", "");
                            close();
                            return;
                        }
                        if (installed != null) {
                            tag = installed;
                            prepareTranslator();
                        } else if (requestedDownload || pending != null) {
                            waitForPack();
                        } else {
                            if (available != null) {
                                tag = available;
                                downloadPack();
                            } else if (from.equals("bn") && tag.equals("bn-BD")) {
                                tag = "bn-IN";
                                checkLanguage();
                            } else {
                                fail("This Android speech service does not offer offline " + languageName()
                                    + ". Choose cloud translation or update your speech service.");
                            }
                        }
                    }
                });
            } catch (RuntimeException e) {
                fail("Could not check offline " + languageName() + ". Try cloud translation.");
            }
        }

        void waitForPack() {
            if (!current() || preparingTranslator) return;
            emit("status", "Waiting for Android to install offline " + languageName() + "…", "");
            main.removeCallbacks(checkAgain);
            main.postDelayed(checkAgain, 3000);
        }

        void downloadPack() {
            requestedDownload = true;
            emit("status", "Requesting offline " + languageName() + " from Android…", "");
            try {
                if (Build.VERSION.SDK_INT >= 34) {
                    recognizer.triggerModelDownload(languageIntent(), activity.getMainExecutor(), new ModelDownloadListener() {
                        @Override public void onProgress(int percent) {
                            if (!preparingTranslator) emit("status", "Downloading offline " + languageName() + " · " + percent + "%", "");
                        }
                        @Override public void onSuccess() { prepareTranslator(); }
                        @Override public void onScheduled() { waitForPack(); }
                        @Override public void onError(int code) {
                            if (!current() || preparingTranslator) return;
                            if (code == SpeechRecognizer.ERROR_CANNOT_LISTEN_TO_DOWNLOAD_EVENTS) {
                                requestWithoutListener();
                            } else {
                                fail("Android could not install offline " + languageName() + " (" + code
                                    + "). Check your connection or use cloud translation.");
                            }
                        }
                    });
                } else requestWithoutListener();
            } catch (RuntimeException e) {
                requestWithoutListener();
            }
        }

        void requestWithoutListener() {
            try {
                recognizer.triggerModelDownload(languageIntent());
                waitForPack();
            } catch (RuntimeException e) {
                fail("Android could not start the " + languageName() + " download. Try cloud translation.");
            }
        }

        void prepareTranslator() {
            if (!current() || preparingTranslator) return;
            preparingTranslator = true;
            main.removeCallbacks(checkAgain);
            main.removeCallbacks(timeout);
            main.postDelayed(timeout, 90000);
            emit("status", "Preparing offline translation model…", "");
            try {
                translator = Translation.getClient(new TranslatorOptions.Builder()
                    .setSourceLanguage(from).setTargetLanguage(to).build());
                translator.downloadModelIfNeeded(new DownloadConditions.Builder().build())
                    .addOnSuccessListener(unused -> {
                        if (!current()) return;
                        // Warm the model before the first phrase. This result never leaves the device.
                        translator.translate(from.equals("bn") ? "হ্যালো" : "Hello")
                            .addOnSuccessListener(value -> listen())
                            .addOnFailureListener(error -> fail("Could not load the offline translation model."));
                    })
                    .addOnFailureListener(error -> fail("Language download failed. Check your connection and retry."));
            } catch (RuntimeException e) { fail("This language pair is unavailable."); }
        }

        void listen() {
            if (!current()) return;
            try {
                ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
                input = pipe[0];
                sink = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]);
                recognizer.setRecognitionListener(new Listener());
                Intent request = languageIntent()
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, input);
                if (segmented) request.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE);
                recognizer.startListening(request);
                if (!ready) {
                    ready = true;
                    main.removeCallbacks(timeout);
                    emit("ready", "", "");
                }
            } catch (IOException | RuntimeException error) {
                fail("Could not connect the microphone to offline recognition.");
            }
        }

        void releasePipe() {
            OutputStream output = sink;
            sink = null;
            release(input);
            input = null;
            release(output);
        }

        final class Listener implements RecognitionListener {
            boolean ended;
            boolean receivedSegment;
            String nextPartial;
            String text(Bundle results) {
                ArrayList<String> list = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0).trim();
            }

            @Override public void onPartialResults(Bundle data) {
                if (!current() || ended) return;
                String value = text(data);
                // Coalesce changes while ML Kit is busy, never queue every interim word.
                nextPartial = value.isEmpty() || value.equals(hypothesis) || value.length() > 1000 ? null : value;
                predictLatest();
            }

            void predictLatest() {
                if (nextPartial == null || ended || !current() ||
                    (prediction != null && !prediction.isComplete())) return;
                String value = nextPartial;
                nextPartial = null;
                hypothesis = value;
                prediction = translator.translate(value);
                prediction.addOnCompleteListener(task -> {
                    if (task == prediction) predictLatest();
                });
            }

            @Override public void onSegmentResults(Bundle data) {
                if (!current() || ended) return;
                String value = text(data);
                if (value.isEmpty()) return;
                restarts = 0;
                idleRestarts = 0;
                receivedSegment = true;
                if (deliveries.size() >= 4 || value.length() > 1000) {
                    fail("Speech is arriving faster than this phone can translate.");
                    return;
                }
                nextPartial = null;
                Task<String> result = value.equals(hypothesis) && prediction != null &&
                    (!prediction.isComplete() || prediction.isSuccessful()) ? prediction : translator.translate(value);
                prediction = null;
                hypothesis = null;
                deliveries.add(() -> result.addOnCompleteListener(task -> {
                    if (!current()) return;
                    if (!task.isSuccessful() || task.getResult() == null || task.getResult().trim().isEmpty()) {
                        fail("Offline translation failed. Try again.");
                        return;
                    }
                    emit("phrase", task.getResult(), value);
                    deliveries.remove();
                    if (!deliveries.isEmpty()) deliveries.peek().run();
                }));
                if (deliveries.size() == 1) deliveries.peek().run();
            }

            void restart(boolean idle) {
                if (!current() || ended) return;
                ended = true;
                releasePipe();
                hypothesis = null;
                prediction = null;
                if (!idle && ++restarts > 3) fail("Offline speech stopped. Retry or use cloud translation.");
                else main.postDelayed(Session.this::listen, idle ? Math.min(1000, 150 * ++idleRestarts) : 250);
            }
            @Override public void onEndOfSegmentedSession() { restart(false); }
            @Override public void onResults(Bundle data) {
                if (!receivedSegment) onSegmentResults(data);
                restart(false);
            }
            @Override public void onError(int error) {
                if (ended || !current()) return;
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) restart(true);
                else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) restart(false);
                else if (error == SpeechRecognizer.ERROR_CLIENT && segmented) {
                    segmented = false;
                    restart(false);
                }
                else if (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) {
                    fail("Offline " + languageName() + " is not installed. Retry the download or use cloud translation.");
                }
                else if (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED) {
                    fail("Offline " + languageName() + " is unsupported on this phone. Try cloud translation.");
                }
                else fail("Offline recognition failed (" + error + "). Try cloud translation.");
            }
            @Override public void onReadyForSpeech(Bundle data) {}
            @Override public void onBeginningOfSpeech() {}
            @Override public void onRmsChanged(float rms) {}
            @Override public void onBufferReceived(byte[] audio) {}
            @Override public void onEndOfSpeech() {}
            @Override public void onEvent(int code, Bundle data) {}
        }

        void close() {
            if (active == this) active = null;
            main.removeCallbacks(checkAgain);
            main.removeCallbacks(timeout);
            releasePipe();
            writer.shutdownNow();
            if (recognizer != null) recognizer.destroy();
            if (translator != null) translator.close();
            deliveries.clear();
        }
    }
}
