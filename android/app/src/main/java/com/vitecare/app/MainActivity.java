package com.vitecare.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "VitecareMainActivity";
    private static final int REQUEST_CODE_POST_NOTIFICATIONS = 1001;
    public static final String PREFS_NAME = "vitecare_fcm_prefs";
    public static final String KEY_FCM_TOKEN = "fcm_token";

    private String pendingToken;
    private String pendingNotificationType;
    private String pendingNotificationRoute;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureNotificationChannel();
        requestNotificationPermissionIfNeeded();
        extractNotificationExtras(getIntent());
        fetchAndPublishFcmToken();
    }

    @Override
    public void onResume() {
        super.onResume();
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String savedToken = prefs.getString(KEY_FCM_TOKEN, null);
        if (savedToken != null && !savedToken.isEmpty()) {
            pendingToken = savedToken;
        }
        dispatchPendingEventsDelayed();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        extractNotificationExtras(intent);
        dispatchPendingEventsDelayed();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_CODE_POST_NOTIFICATIONS) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            dispatchPermissionStatusToWeb(granted);
            fetchAndPublishFcmToken();
        }
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                    VitecareMessagingService.CHANNEL_ID,
                    "Vitecare Health Reminders",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Medication reminders, cycle predictions, appointment alerts, and health updates");
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int status = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS);
            if (status != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    this,
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    REQUEST_CODE_POST_NOTIFICATIONS
                );
            }
        }
    }

    private void fetchAndPublishFcmToken() {
        try {
            FirebaseMessaging.getInstance()
                .getToken()
                .addOnCompleteListener(task -> {
                    if (!task.isSuccessful()) {
                        Log.w(TAG, "Fetching FCM registration token failed", task.getException());
                        return;
                    }
                    String token = task.getResult();
                    if (token == null || token.isEmpty()) {
                        return;
                    }
                    pendingToken = token;
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putString(KEY_FCM_TOKEN, token)
                        .apply();
                    dispatchTokenToWeb(token);
                });
        } catch (Exception ex) {
            Log.w(TAG, "Unable to initialize FirebaseMessaging token", ex);
        }
    }

    private void extractNotificationExtras(Intent intent) {
        if (intent == null) return;
        String type = intent.getStringExtra("notificationType");
        String route = intent.getStringExtra("route");
        if (type != null && !type.isEmpty()) {
            pendingNotificationType = type;
        }
        if (route != null && !route.isEmpty()) {
            pendingNotificationRoute = route;
        }
    }

    private void dispatchPendingEventsDelayed() {
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (pendingToken != null && !pendingToken.isEmpty()) {
                dispatchTokenToWeb(pendingToken);
            }
            if ((pendingNotificationType != null && !pendingNotificationType.isEmpty()) ||
                (pendingNotificationRoute != null && !pendingNotificationRoute.isEmpty())) {
                dispatchNotificationTapToWeb(pendingNotificationType, pendingNotificationRoute);
            }
        }, 700);
    }

    private void dispatchTokenToWeb(String token) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        final String quotedToken = JSONObject.quote(token);
        final String js = "(function(){" +
            "var t=" + quotedToken + ";" +
            "window.__VITECARE_NATIVE_FCM_TOKEN__=t;" +
            "window.dispatchEvent(new CustomEvent('vitecareFcmToken',{detail:{token:t,platform:'android'}}));" +
            "})();";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private void dispatchPermissionStatusToWeb(boolean granted) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        final String js = "window.dispatchEvent(new CustomEvent('vitecareNotificationPermission',{detail:{granted:" + granted + "}}));";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private void dispatchNotificationTapToWeb(String notificationType, String route) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        final String quotedType = JSONObject.quote(notificationType != null ? notificationType : "");
        final String quotedRoute = JSONObject.quote(route != null ? route : "");
        final String js = "(function(){" +
            "var d={notificationType:" + quotedType + ",route:" + quotedRoute + "};" +
            "window.__VITECARE_PENDING_NOTIFICATION__=d;" +
            "window.dispatchEvent(new CustomEvent('vitecareNotificationTap',{detail:d}));" +
            "})();";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
        pendingNotificationType = null;
        pendingNotificationRoute = null;
    }
}
