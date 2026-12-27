package com.zotish.voicetranslate;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.res.AssetManager;
import android.os.Bundle;
import android.os.SystemClock;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.io.*;
import java.util.ArrayList;
import java.util.concurrent.TimeUnit;

// Run only on a disposable emulator with consented PCM fixtures in the test APK.
public class BanglaCheck extends Instrumentation {
    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        start();
    }

    private void report(String message) {
        Bundle bundle = new Bundle();
        bundle.putString("stream", message + "\n");
        sendStatus(1, bundle);
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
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
            ArrayList<String> results = new ArrayList<>();
            long start = SystemClock.elapsedRealtime();
            try (BanglaStream engine = new BanglaStream(pack, (text, last) -> {
                if (last) results.add(text);
            })) {
                report("ASR initialized in " + (SystemClock.elapsedRealtime() - start) + " ms");
                for (String name : files.list("")) {
                    if (!name.endsWith(".pcm")) continue;
                    try (InputStream in = files.open(name)) {
                        int before = results.size();
                        byte[] chunk = new byte[1280];
                        long frame = 0;
                        long startTime = SystemClock.elapsedRealtime();
                        int tail = 0;
                        while (tail < 16) {
                            int n = in.read(chunk);
                            if (n < 1280) {
                                java.util.Arrays.fill(chunk, Math.max(0, n), 1280, (byte)0);
                                tail++;
                            }
                            frame += 40;
                            SystemClock.sleep(Math.max(0, startTime + frame - SystemClock.elapsedRealtime()));
                            engine.accept(chunk, frame);
                            if (results.size() > before) {
                                report(name + " final after " + (long)(SystemClock.elapsedRealtime() - startTime -
                                    engine.lastVoiceMs) + " ms: " + results.get(before++));
                            }
                        }
                    }
                }
            }
            if (results.isEmpty()) throw new AssertionError("No final speech");
            report("ASR completed: " + results.size());
            try (Translator translator = Translation.getClient(new TranslatorOptions.Builder()
                    .setSourceLanguage("bn").setTargetLanguage("en").build())) {
                Tasks.await(translator.downloadModelIfNeeded(new DownloadConditions.Builder().build()), 120, TimeUnit.SECONDS);
                for (String text : results) {
                    long t = SystemClock.elapsedRealtime();
                    String english = Tasks.await(translator.translate(text), 10, TimeUnit.SECONDS);
                    report("ML Kit " + (SystemClock.elapsedRealtime() - t) + " ms: " + english);
                }
            }
            result.putString("stream", "Complete");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            result.putString("stream", "Failed: " + failure);
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
