package com.zotish.voicetranslate;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.res.AssetManager;
import android.os.Bundle;
import android.os.SystemClock;
import com.google.android.gms.tasks.Tasks;
import android.net.ConnectivityManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.google.mlkit.nl.translate.Translator;
import java.io.*;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.TimeUnit;

// Run only on a disposable emulator with consented PCM fixtures in the test APK.
public class BanglaCheck extends Instrumentation {
    private String phase;
    private TextToSpeech tts;
    private Translator translator;
    private Translator open() throws Exception {
        long start = SystemClock.elapsedRealtime();
        Translator model = BanglaTranslation.open(() -> false, () -> report("Still warming translator"));
        report("Offline translator initialized in " + (SystemClock.elapsedRealtime() - start) + " ms");
        return model;
    }
    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        phase = args.getString("phase", "asr");
        start();
    }

    private void report(String message) {
        Bundle bundle = new Bundle();
        bundle.putString("stream", message + "\n");
        sendStatus(1, bundle);
    }

    private void offline() {
        ConnectivityManager cm = getTargetContext().getSystemService(ConnectivityManager.class);
        if (cm.getActiveNetwork() != null) throw new AssertionError("Disconnect test device from the network");
    }

    private void startVoice() throws Exception {
        offline();
        CompletableFuture<Integer> init = new CompletableFuture<>();
        tts = new TextToSpeech(getTargetContext(), init::complete);
        if (init.get(30, TimeUnit.SECONDS) != TextToSpeech.SUCCESS || !OfflineVoice.select(tts, Locale.US)) {
            throw new IllegalStateException("No offline English TTS voice");
        }
        report("Offline TTS: " + tts.getVoice().getName());
    }

    private void synthesize(String english, long end) throws Exception {
        offline();
        CompletableFuture<Boolean> done = new CompletableFuture<>();
        AtomicLong firstAudio = new AtomicLong();
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onAudioAvailable(String id, byte[] audio) {
                for (byte b : audio) if (b != 0) {
                    firstAudio.compareAndSet(0, SystemClock.elapsedRealtime());
                    break;
                }
            }
            @Override public void onDone(String id) { done.complete(true); }
            @Override public void onError(String id) { done.complete(false); }
        });
        File file = File.createTempFile("voice-check", ".wav", getTargetContext().getCacheDir());
        try {
            if (tts.synthesizeToFile(english, new Bundle(), file, "sample") != TextToSpeech.SUCCESS ||
                !done.get(30, TimeUnit.SECONDS) || file.length() < 128 || firstAudio.get() == 0) {
                throw new AssertionError("No synthesized audio");
            }
            offline();
            report("Offline first nonzero audio: " + (firstAudio.get() - end) + " ms, WAV bytes " + file.length());
        } finally { file.delete(); }
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if ("setup".equals(phase)) {
                report("Preparing Bengali ML Kit model");
                BanglaTranslation.install(getTargetContext(), () -> false, this::report);
                try (Translator model = open()) {
                    report("ML Kit warm translation: " + Tasks.await(model.translate("ধন্যবাদ"), 15, TimeUnit.SECONDS));
                }
                result.putString("stream", "Setup complete");
                finish(Activity.RESULT_OK, result);
                return;
            }
            if ("voice".equals(phase) || "translation".equals(phase)) {
                offline();
                translator = open();
            }
            if ("voice".equals(phase) || "tts".equals(phase)) {
                startVoice();
                report("Voice warm-up (not part of the sample measurements)");
                synthesize("Ready", SystemClock.elapsedRealtime());
            }
            if ("tts".equals(phase)) {
                synthesize("Hello", SystemClock.elapsedRealtime());
                finish(Activity.RESULT_OK, result);
                return;
            }
            AssetManager files = getContext().getAssets();
            BanglaPack pack = new BanglaPack(getTargetContext().getCacheDir());
            for (String name : new String[]{"tokens.txt", "decoder.onnx", "encoder.int8.onnx", "joiner.int8.onnx"}) {
                File target = new File(pack.path(name));
                target.getParentFile().mkdirs();
                try (InputStream in = files.open(name); OutputStream out = new FileOutputStream(target)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                }
            }
            pack.ensure(() -> false, percent -> {});
            pack.vocabulary(getTargetContext().getAssets());
            ArrayList<String> results = new ArrayList<>();
            BanglaSession session = translator == null ? null : new BanglaSession(translator);
            long start = SystemClock.elapsedRealtime();
            try (BanglaStream engine = new BanglaStream(pack, (text, last) -> {
                if (last) results.add(text);
                else if (session != null) session.preview(text);
            })) {
                report("ASR initialized in " + (SystemClock.elapsedRealtime() - start) + " ms");
                int count = 0;
                for (String name : files.list("")) {
                    if (!name.endsWith(".pcm")) continue;
                    count++;
                    try (InputStream in = files.open(name)) {
                        int before = results.size();
                        byte[] chunk = new byte[1280];
                        long frame = 0;
                        long startTime = SystemClock.elapsedRealtime();
                        int tail = 0;
                        while (tail < 16) {
                            int n = 0;
                            while (n < chunk.length) {
                                int read = in.read(chunk, n, chunk.length - n);
                                if (read < 0) break;
                                n += read;
                            }
                            if (n < 1280) {
                                java.util.Arrays.fill(chunk, Math.max(0, n), 1280, (byte)0);
                                tail++;
                            }
                            frame += 40;
                            SystemClock.sleep(Math.max(0, startTime + frame - SystemClock.elapsedRealtime()));
                            engine.accept(chunk, frame);
                            if (results.size() > before) {
                                long end = startTime + (long)engine.lastVoiceMs;
                                String text = results.get(before++);
                                report(name + " final after " + (SystemClock.elapsedRealtime() - end) + " ms: " + text);
                                if (translator != null) {
                                    String english = Tasks.await(session.confirm(text), 15, TimeUnit.SECONDS);
                                    report("Translation at " + (SystemClock.elapsedRealtime() - end) + " ms: " + english);
                                    if (tts != null) synthesize(english, end);
                                }
                            }
                        }
                    }
                }
                report("Input files: " + count + ", final phrases: " + results.size());
                // A discarded half utterance must never be replayed into the next call.
                int prior = results.size();
                byte[] tone = new byte[1280];
                java.util.Arrays.fill(tone, (byte)20);
                for (int i = 0; i < 12; i++) engine.accept(tone, 40 * i);
                engine.reset((text, last) -> { if (last) results.add(text); });
                for (int i = 0; i < 15; i++) engine.accept(new byte[1280], i * 40);
                if (results.size() != prior || engine.lastVoiceMs != 0) throw new AssertionError("Audio crossed sessions");
                report("Session isolation passed");
            }
            if (results.isEmpty()) throw new AssertionError("No final speech");
            report("ASR completed: " + results.size());
            result.putString("stream", "Complete");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            result.putString("stream", "Failed: " + failure + " cause: " + failure.getCause());
            finish(Activity.RESULT_CANCELED, result);
        } finally {
            if (translator != null) translator.close();
            if (tts != null) tts.shutdown();
        }
    }
}
