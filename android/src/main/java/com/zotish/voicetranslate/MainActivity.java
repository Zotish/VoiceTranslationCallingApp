package com.zotish.voicetranslate;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.Locale;
import android.webkit.*;
import java.io.IOException;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int MIC = 10;
    private WebView browser;
    private CallAlerts alerts;
    private PermissionRequest pending;
    private TextToSpeech speech;
    private boolean ready;
    private String preparedLanguage;
    private java.io.File warmFile;
    private AppUpdates updates;
    private DeviceSpeech deviceSpeech;
    private BanglaSpeech banglaSpeech;

    private void result(String id, boolean success) {
        if ("warm-en".equals(id)) {
            runOnUiThread(this::clearWarmFile);
            return;
        }
        if (id == null || !id.matches("[0-9]+")) return;
        runOnUiThread(() -> {
            if (!isDestroyed()) browser.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('vt-speech',{detail:{id:" + id +
                ",ok:" + success + "}}))", null);
        });
    }

    private void initializeSpeech() {
        speech = new TextToSpeech(this, status -> ready = status == TextToSpeech.SUCCESS);
        speech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {
                if (id == null || !id.matches("[0-9]+")) return;
                runOnUiThread(() -> {
                    if (!isDestroyed()) browser.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('vt-speech-start',{detail:" + id + "}))", null);
                });
            }
            @Override public void onDone(String id) { result(id, true); }
            @Override public void onError(String id) { result(id, false); }
        });
        browser.addJavascriptInterface(new Object() {
            @JavascriptInterface public void prepare(String language) {
                runOnUiThread(() -> {
                    if (ready && !isDestroyed() && language != null && language.matches("[a-z]{2}(-[A-Z]{2})?") &&
                            selectLanguage(language) && "en-US".equals(language) && warmFile == null &&
                            OfflineVoice.select(speech, Locale.US)) {
                        try {
                            // Warm the offline voice without playing or recording any call audio.
                            warmFile = java.io.File.createTempFile("vt-warm", ".wav", getCacheDir());
                            if (speech.synthesizeToFile("Ready", new Bundle(), warmFile, "warm-en") != TextToSpeech.SUCCESS)
                                clearWarmFile();
                        } catch (IOException ignored) { clearWarmFile(); }
                    }
                });
            }
            @JavascriptInterface public void play(String id, String language, String text) {
                speak(id, language, text, false);
            }
            @JavascriptInterface public void playOffline(String id, String language, String text) {
                speak(id, language, text, true);
            }
            private void speak(String id, String language, String text, boolean offline) {
                runOnUiThread(() -> {
                    if (isDestroyed() || !ready || text == null || text.length() > 4000 ||
                            language == null || !language.matches("[a-z]{2}(-[A-Z]{2})?") ||
                            !selectLanguage(language) || (offline && !OfflineVoice.select(speech, Locale.forLanguageTag(language))) ||
                            speech.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.ERROR) {
                        result(id, false);
                    }
                });
            }
            @JavascriptInterface public void stop() {
                runOnUiThread(() -> { if (!isDestroyed()) speech.stop(); });
            }
        }, "VoiceOutput");
    }

    private void clearWarmFile() {
        if (warmFile != null) warmFile.delete();
        warmFile = null;
    }

    private boolean selectLanguage(String language) {
        if (language.equals(preparedLanguage)) return true;
        preparedLanguage = null;
        Locale locale = Locale.forLanguageTag(language);
        if (speech.setLanguage(locale) < 0) return false;
        java.util.Set<android.speech.tts.Voice> voices = speech.getVoices();
        android.speech.tts.Voice localVoice = null;
        if (voices != null) {
            for (android.speech.tts.Voice voice : voices) {
                if (voice.isNetworkConnectionRequired() ||
                        !locale.getLanguage().equals(voice.getLocale().getLanguage()) ||
                        voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                localVoice = voice;
                if (locale.equals(voice.getLocale())) break;
            }
        }
        if (localVoice != null) speech.setVoice(localVoice);
        preparedLanguage = language;
        return true;
    }

    private boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority());
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        updates = new AppUpdates(this);
        browser = new WebView(this);
        browser.setBackgroundColor(0xfffafcf9);
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(0xfffafcf9);
        frame.addView(browser);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets pad = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                view.setPadding(pad.left, pad.top, pad.right, pad.bottom);
                return android.view.WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        browser.setWebViewClient(new WebViewClient() {
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                updates.setInCall("/call".equals(Uri.parse(url).getPath()));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !local(request.getUrl());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!local(uri)) return null;
                String file = request.isForMainFrame() ? "index.html" : uri.getPath().substring(1);
                if (!file.matches("[a-zA-Z0-9_./-]+") || file.contains("..")) {
                    return new WebResourceResponse("text/plain", "UTF-8", null);
                }
                String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(
                    MimeTypeMap.getFileExtensionFromUrl(file));
                if (file.endsWith(".js")) mime = "text/javascript";
                if (file.endsWith(".woff2")) mime = "font/woff2";
                try {
                    String policy = "default-src 'self'; connect-src https: wss:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'none'";
                    return new WebResourceResponse(mime, null, 200, "OK",
                        Collections.singletonMap("Content-Security-Policy", policy), getAssets().open(file));
                } catch (IOException ignored) {
                    return new WebResourceResponse("text/plain", "UTF-8", null);
                }
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                String[] resources = request.getResources();
                if (!local(request.getOrigin()) || pending != null || resources.length != 1 ||
                        !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0])) {
                    request.deny();
                } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(resources);
                } else {
                    pending = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pending == request) pending = null;
            }
        });
        initializeSpeech();
        banglaSpeech = new BanglaSpeech(this, browser);
        browser.addJavascriptInterface(banglaSpeech, "BanglaSpeech");
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
                android.speech.SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
            deviceSpeech = new DeviceSpeech(this, browser);
            browser.addJavascriptInterface(deviceSpeech, "DeviceSpeech");
        }
        alerts = new CallAlerts(this, browser);
        browser.addJavascriptInterface(alerts, "CallAlerts");
        browser.loadUrl("https://" + HOST + "/");
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == CallAlerts.PERMISSION) alerts.register();
        if (code != MIC || pending == null) return;
        PermissionRequest request = pending;
        pending = null;
        if (results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else request.deny();
    }

    @Override public void onBackPressed() {
        if (browser.canGoBack()) browser.goBack();
        else super.onBackPressed();
    }

    @Override protected void onResume() {
        super.onResume();
        CallApp.foreground = true;
        getSystemService(android.app.NotificationManager.class).cancel(1);
        updates.resume();
    }

    @Override protected void onPause() {
        updates.pause();
        CallApp.foreground = false;
        super.onPause();
    }

    @Override protected void onActivityResult(int request, int result, android.content.Intent data) {
        super.onActivityResult(request, result, data);
        updates.permissionResult(request);
    }

    @Override protected void onDestroy() {
        updates.close();
        if (deviceSpeech != null) deviceSpeech.destroy();
        if (banglaSpeech != null) banglaSpeech.destroy();
        if (pending != null) pending.deny();
        speech.stop();
        speech.shutdown();
        clearWarmFile();
        browser.destroy();
        super.onDestroy();
    }
}
