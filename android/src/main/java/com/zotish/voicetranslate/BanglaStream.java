package com.zotish.voicetranslate;

import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.function.BiConsumer;

// All recognizer objects are owned by one worker thread. Audio never goes to
// Android's speech service and partial hypotheses never leave the phone.
final class BanglaStream implements AutoCloseable {
    private final OnlineRecognizer recognizer;
    private final ArrayDeque<float[]> lead = new ArrayDeque<>();
    private BiConsumer<String, Boolean> result;
    // At most four seconds of this utterance for one speculative endpoint.
    private final ArrayList<float[]> replay = new ArrayList<>();
    private boolean previewed;
    private boolean tentative;
    private OnlineStream stream;
    private String partial = "";
    private int frames;
    private int quiet;
    private int voiced;
    private String candidate;
    private int boundary;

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
        model.setModelingUnit("bpe");
        model.setBpeVocab(pack.path("bn.vocab"));
        config.setHotwordsFile(pack.path("domain.txt"));
        config.setHotwordsScore(2.2f);
        config.setDecodingMethod("modified_beam_search");
        config.setMaxActivePaths(12);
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

    void reset(BiConsumer<String, Boolean> callback) {
        if (stream != null) stream.release();
        stream = null;
        result = callback;
        partial = "";
        candidate = null;
        frames = quiet = voiced = boundary = 0;
        lastVoiceMs = 0;
        previewed = tentative = false;
        replay.clear();
        lead.clear();
    }

    private static boolean nearSilence(float[] frame) {
        double energy = 0;
        for (float sample : frame) energy += sample * sample;
        return energy < frame.length * Math.pow(32.0 / 32768, 2);
    }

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
        if (tentative) {
            if (!speech) {
                replay.add(samples);
                if (++quiet >= boundary) commit();
                return;
            }
            // The pause was inside a sentence. Reconstruct the same decoder
            // state, including quiet frames but excluding synthetic lookahead.
            candidate = null;
            tentative = false;
            stream = recognizer.createStream("");
            for (float[] frame : replay) stream.acceptWaveform(frame, 16000);
            replay.clear();
        } else if (stream == null && candidate != null && !speech) {
            if (++quiet >= boundary) commit();
            return;
        }
        if (stream == null) {
            if (!speech) {
                if (lead.size() == 5) lead.removeFirst();
                lead.add(samples);
                return;
            }
            // Preserve soft consonants but do not let preceding digital
            // silence change how the transducer divides a new utterance.
            while (!lead.isEmpty() && nearSilence(lead.peek())) lead.removeFirst();
            stream = recognizer.createStream("");
            for (float[] frame : lead) {
                stream.acceptWaveform(frame, 16000);
                if (!previewed) replay.add(frame);
            }
            lead.clear();
        }
        frames++;
        if (speech) { voiced++; quiet = 0; lastVoiceMs = capturedMs; }
        else quiet++;
        stream.acceptWaveform(samples, 16000);
        if (!previewed) {
            if (frames <= 100) replay.add(samples);
            else { replay.clear(); previewed = true; }
        }
        boolean preview = !previewed && quiet == 2 && voiced >= 8;
        boolean end = preview || quiet >= 4 || frames >= 450;
        if (end) {
            // Flush model lookahead in memory, not by waiting another 640 ms.
            stream.acceptWaveform(new float[preview ? 15360 : 14080], 16000);
            stream.inputFinished();
        }
        if (!end && !recognizer.isReady(stream)) return;
        while (recognizer.isReady(stream)) recognizer.decode(stream);
        String text = recognizer.getResult(stream).getText().trim();
        if (candidate != null) text = (candidate + " " + text).trim();
        if (end) {
            stream.release();
            stream = null;
            candidate = voiced >= 4 ? BanglaWords.normalize(text) : null;
            previewed = true;
            tentative = preview && candidate != null && !candidate.isEmpty();
            if (preview && !tentative) {
                // No stable text yet. Continue from the real samples.
                stream = recognizer.createStream("");
                for (float[] frame : replay) stream.acceptWaveform(frame, 16000);
                replay.clear();
                candidate = null;
                return;
            }
            if (!tentative) replay.clear();
            if (candidate == null || candidate.isEmpty()) {
                frames = quiet = voiced = 0;
                partial = "";
                candidate = null;
                previewed = false;
                return;
            }
            // Start translation now, but hold open clauses in case the next
            // word changes the intent (especially a trailing Bangla negation).
            boundary = BanglaWords.endFrames(candidate);
            if (quiet >= boundary || frames >= 450) commit();
            else result.accept(candidate, false);
        } else if (!text.isEmpty() && !text.equals(partial)) {
            partial = text;
            result.accept(text, false);
        }
    }

    private void commit() {
        String text = candidate;
        replay.clear();
        previewed = tentative = false;
        candidate = null;
        partial = "";
        frames = quiet = voiced = 0;
        result.accept(text, true);
    }

    @Override public void close() {
        reset(null);
        recognizer.release();
    }
}
