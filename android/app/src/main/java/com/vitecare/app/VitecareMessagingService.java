package com.vitecare.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class VitecareMessagingService extends FirebaseMessagingService {
    private static final String TAG = "VitecareFCM";
    public static final String CHANNEL_ID = "vitecare_health_reminders";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        Log.d(TAG, "Refreshed FCM token received");
        getSharedPreferences(MainActivity.PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(MainActivity.KEY_FCM_TOKEN, token)
            .apply();
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();

        String title = remoteMessage.getNotification() != null && remoteMessage.getNotification().getTitle() != null
            ? remoteMessage.getNotification().getTitle()
            : data.getOrDefault("title", "Vitecare Health Update");
        String body = remoteMessage.getNotification() != null && remoteMessage.getNotification().getBody() != null
            ? remoteMessage.getNotification().getBody()
            : data.getOrDefault("body", "Open Vitecare to view your latest update.");
        String notificationType = data.getOrDefault("notificationType", "system");
        String route = data.getOrDefault("route", resolveRouteForType(notificationType));

        showNotification(title, body, notificationType, route);
    }

    private String resolveRouteForType(String notificationType) {
        if ("cycle".equals(notificationType)) {
            return "womens-health";
        }
        if ("appointment".equals(notificationType)) {
            return "care";
        }
        if ("medication".equals(notificationType)) {
            return "health";
        }
        return "home";
    }

    private void showNotification(String title, String body, String notificationType, String route) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Vitecare Health Reminders",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Medication reminders, cycle predictions, appointment alerts, and health updates");
            manager.createNotificationChannel(channel);
        }

        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.putExtra("notificationType", notificationType);
        intent.putExtra("route", route);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }

        int notificationId = (int) (System.currentTimeMillis() & 0x7fffffff);
        PendingIntent pendingIntent = PendingIntent.getActivity(this, notificationId, intent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_vitecare)
            .setColor(0xFFC44736)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        manager.notify(notificationId, builder.build());
    }
}
