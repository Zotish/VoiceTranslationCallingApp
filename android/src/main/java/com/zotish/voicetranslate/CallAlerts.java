package com.zotish.voicetranslate;

import android.app.Activity;
import android.app.NotificationManager;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.UUID;
import org.json.JSONObject;

public final class CallAlerts {
    static final int PERMISSION = 415;
    private final Activity activity;
    private final CallApp app;
    private final WebView browser;
    private String config, user;
    private volatile int generation;
    private int permissionGeneration;

    CallAlerts(Activity activity, WebView browser) {
        this.activity = activity;
        this.browser = browser;
        this.app = (CallApp)activity.getApplication();
    }

    @JavascriptInterface public String account() { return app.prefs.getString("user", ""); }

    @JavascriptInterface public String disable() {
        synchronized (app) {
            generation++;
            String id = app.prefs.getString("installation", "");
            app.prefs.edit().clear().apply();
            app.getSystemService(NotificationManager.class).cancel(1);
            return id;
        }
    }

    @JavascriptInterface public void enable(String json, String account) {
        int request = generation;
        activity.runOnUiThread(() -> {
            if (request != generation || activity.isDestroyed()) return;
            config = json;
            permissionGeneration = request;
            user = account;
            if (Build.VERSION.SDK_INT >= 33 && account().isEmpty() &&
                !app.getSystemService(NotificationManager.class).areNotificationsEnabled()) {
                activity.requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, PERMISSION);
            } else register();
        });
    }

    void register() {
        int request = generation;
        try {
            if (user == null || permissionGeneration != request) return;
            app.configure(config);
            NotificationManager manager = app.getSystemService(NotificationManager.class);
            if (!manager.areNotificationsEnabled() ||
                manager.getNotificationChannel(CallApp.CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) {
                result(null);
                return;
            }
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                synchronized (app) {
                    if (generation != request || activity.isDestroyed()) return;
                    if (!task.isSuccessful()) { result(null); return; }
                    String id = app.prefs.getString("installation", UUID.randomUUID().toString());
                    app.prefs.edit().putString("config", config).putString("user", user)
                        .putString("installation", id).apply();
                    result(task.getResult());
                }
            });
        } catch (Exception invalid) { result(null); }
    }

    private void result(String token) {
        browser.evaluateJavascript("window.onCallRegistration?.(" + JSONObject.quote(user) + "," +
            JSONObject.quote(app.prefs.getString("installation", "")) + "," + JSONObject.quote(token) + ")", null);
    }
}
