package com.zotish.voicetranslate;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.SharedPreferences;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import org.json.JSONObject;

public final class CallApp extends Application {
    static final String CHANNEL = "incoming";
    static volatile boolean foreground;
    SharedPreferences prefs;

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("alerts", MODE_PRIVATE);
        if (prefs.contains("config")) {
            try { configure(prefs.getString("config", "")); }
            catch (Exception ignored) { prefs.edit().clear().apply(); }
        }
    }

    void configure(String json) throws Exception {
        JSONObject cfg = new JSONObject(json);
        FirebaseOptions options = new FirebaseOptions.Builder()
            .setApiKey(cfg.getString("apiKey")).setProjectId(cfg.getString("projectId"))
            .setApplicationId(cfg.getString("appId")).setGcmSenderId(cfg.getString("senderId")).build();
        FirebaseApp existing;
        try { existing = FirebaseApp.getInstance(); }
        catch (IllegalStateException missing) { existing = null; }
        if (existing != null && !existing.getOptions().equals(options)) {
            existing.delete();
            existing = null;
        }
        if (existing == null) FirebaseApp.initializeApp(this, options);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH));
    }
}
