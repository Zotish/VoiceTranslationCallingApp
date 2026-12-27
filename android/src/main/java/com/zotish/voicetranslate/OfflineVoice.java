package com.zotish.voicetranslate;

import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.Locale;
import java.util.Set;

final class OfflineVoice {
    static boolean select(TextToSpeech engine, Locale locale) {
        Voice current = engine.getVoice();
        if (current != null && locale.equals(current.getLocale()) && !current.isNetworkConnectionRequired() &&
                !current.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) return true;
        Set<Voice> voices = engine.getVoices();
        Voice best = null;
        if (voices != null) {
            for (Voice voice : voices) {
                if (voice.isNetworkConnectionRequired() ||
                        !locale.getLanguage().equals(voice.getLocale().getLanguage()) ||
                        voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                best = voice;
                if (locale.equals(voice.getLocale())) break;
            }
        }
        return best != null && engine.setVoice(best) == TextToSpeech.SUCCESS;
    }
}
