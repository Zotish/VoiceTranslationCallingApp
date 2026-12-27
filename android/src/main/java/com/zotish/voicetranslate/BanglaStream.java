package com.zotish.voicetranslate;

import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import java.util.ArrayDeque;
import java.util.function.BiConsumer;

// All recognizer objects are owned by one worker thread. Audio never goes to
// Android's speech service and partial hypotheses never leave the phone.
final class BanglaStream implements AutoCloseable {
    private final OnlineRecognizer recognizer;
    private final ArrayDeque<float[]> lead = new ArrayDeque<>();
    private final BiConsumer<String, Boolean> result;
    private OnlineStream stream;
    private String partial = "";
    private int frames;
    private int quiet;
    private int voiced;

    BanglaStream(BanglaPack pack, BiConsumer<String, Boolean> result) {
        this.result = result;
        OnlineRecognizerConfig config = new OnlineRecognizerConfig();
        config.getFeatConfig().setSampleRate(16000);
        config.getFeatConfig().setFeatureDim(80);
        OnlineModelConfig model = config.getModelConfig();
        model.setModelType("zipformer2");
        model.setTokens(pack.path("tokens.txt"));
        model.setNumThreads(2);
        model.setProvider("cpu");
        model.getTransducer().setEncoder(pack.path("encoder.int8.onnx"));
        model.getTransducer().setDecoder(pack.path("decoder.onnx"));
        model.getTransducer().setJoiner(pack.path("joiner.int8.onnx"));
        config.setDecodingMethod("greedy_search");
        config.setEnableEndpoint(false);
        recognizer = new OnlineRecognizer(null, config);
        // Initialize the inference kernels outside the first spoken phrase.
        OnlineStream warm = recognizer.createStream("");
        try {
            warm.acceptWaveform(new float[16000], 16000);
            while (recognizer.isReady(warm)) recognizer.decode(warm);
        } finally { warm.release(); }
    }

    double lastVoiceMs;

    void accept(byte[] pcm, double capturedMs) {
        if (pcm.length != 1280) throw new IllegalArgumentException("Expected 40 ms PCM");
        float[] samples = new float[640];
        double energy = 0;
        for (int i = 0; i < samples.length; i++) {
            int value = (pcm[i * 2] & 255) | (pcm[i * 2 + 1] << 8);
            samples[i] = value / 32768f;
            energy += (double)value * value;
        }
        boolean speech = energy > 160.0 * 160 * samples.length;
        if (stream == null) {
            if (!speech) {
                if (lead.size() == 5) lead.removeFirst();
                lead.add(samples);
                return;
            }
            stream = recognizer.createStream("");
            for (float[] frame : lead) stream.acceptWaveform(frame, 16000);
            lead.clear();
        }
        frames++;
        if (speech) { voiced++; quiet = 0; lastVoiceMs = capturedMs; }
        else quiet++;
        stream.acceptWaveform(samples, 16000);
        boolean end = quiet >= 8 || (frames >= 250 && quiet >= 5) || frames >= 450;
        if (end) {
            // Flush model lookahead in memory, not by waiting another 640 ms.
            stream.acceptWaveform(new float[11520], 16000);
            stream.inputFinished();
        }
        if (!end && !recognizer.isReady(stream)) return;
        while (recognizer.isReady(stream)) recognizer.decode(stream);
        String text = recognizer.getResult(stream).getText().trim();
        if (end) {
            stream.release();
            stream = null;
            boolean valid = voiced >= 4 && !text.isEmpty();
            frames = quiet = voiced = 0;
            partial = "";
            if (valid) result.accept(text, true);
        } else if (!text.isEmpty() && !text.equals(partial)) {
            partial = text;
            result.accept(text, false);
        }
    }

    @Override public void close() {
        if (stream != null) stream.release();
        stream = null;
        recognizer.release();
    }
}
