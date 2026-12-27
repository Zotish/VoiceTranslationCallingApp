package com.zotish.voicetranslate;

import android.app.*;
import android.content.Intent;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class CallMessaging extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String,String> data = message.getData();
        String id = data.get("id");
        CallApp app = (CallApp)getApplication();
        long left;
        try { left = Long.parseLong(data.get("expires")) - System.currentTimeMillis(); }
        catch (NumberFormatException invalid) { return; }
        synchronized (app) {
            if (id == null || left <= 0 || !app.prefs.getString("installation", "").equals(data.get("installation"))) return;
            NotificationManager manager = getSystemService(NotificationManager.class);
            if ("cancel".equals(data.get("event"))) {
                app.prefs.edit().putString("cancelled", id).apply();
                if (id.equals(app.prefs.getString("ring", ""))) manager.cancel(1);
                return;
            }
            if (CallApp.foreground || !"ring".equals(data.get("event")) ||
                id.equals(app.prefs.getString("cancelled", "")) || !manager.areNotificationsEnabled()) return;
            app.prefs.edit().putString("ring", id).apply();
            PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            manager.notify(1, new Notification.Builder(this, CallApp.CHANNEL)
                .setSmallIcon(R.drawable.mark).setCategory(Notification.CATEGORY_CALL)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setContentTitle("Incoming voice call")
                .setContentText("Tap to open VoiceTranslate").setContentIntent(open)
                .setTimeoutAfter(Math.min(35000, left)).setAutoCancel(true).build());
        }
    }
}
