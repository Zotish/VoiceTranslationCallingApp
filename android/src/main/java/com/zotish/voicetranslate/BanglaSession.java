package com.zotish.voicetranslate;

import com.google.android.gms.tasks.Task;
import com.google.mlkit.nl.translate.Translator;

// One utterance at a time. Never expose speculative wording to a peer.
final class BanglaSession {
    private final Translator translator;
    private String hypothesis;
    private Task<String> prediction;

    BanglaSession(Translator translator) {
        this.translator = translator;
    }

    void preview(String text) {
        if (text.equals(hypothesis) || (prediction != null && !prediction.isComplete())) return;
        hypothesis = text;
        prediction = BanglaTranslation.translate(translator, text);
    }

    Task<String> confirm(String text) {
        Task<String> selected = text.equals(hypothesis) && prediction != null &&
            (!prediction.isComplete() || prediction.isSuccessful()) ? prediction : null;
        hypothesis = null;
        prediction = null;
        return selected != null ? selected : BanglaTranslation.translate(translator, text);
    }
}
