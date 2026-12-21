package com.vitecare.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.WebViewListener;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "VitecareMainActivity";
    private static final int REQUEST_CODE_POST_NOTIFICATIONS = 1001;
    private static final int REQUEST_CODE_RECORD_AUDIO = 1002;
    private static final int REQUEST_CODE_LOCATION = 1003;

    public static final String PREFS_NAME = "vitecare_fcm_prefs";
    public static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String KEY_SESSION_TOKEN = "session_token";
    private static final String KEY_REQUESTED_MIC = "requested_record_audio";
    private static final String KEY_REQUESTED_LOCATION = "requested_location";

    private static final long MAX_CACHED_LOCATION_AGE_MS = 2 * 60 * 1000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String pendingToken;
    private String pendingNotificationType;
    private String pendingNotificationRoute;

    // Pending WebView permission callbacks
    private PermissionRequest pendingWebPermissionRequest;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private boolean pendingNativeLocationRequest = false;
    private int pendingNativeLocationTimeoutMs = 15000;
    private boolean pendingNativeSpeechAfterPermission = false;
    private String pendingNativeSpeechLang = "en-NG";

    // Native SpeechRecognizer
    private SpeechRecognizer speechRecognizer;
    private boolean isSpeechListening = false;

    // Native Location
    private LocationListener activeLocationListener;
    private CancellationSignal activeLocationCancellation;
    private Runnable locationTimeoutRunnable;

    // Native Android TextToSpeech
    private TextToSpeech textToSpeech;
    private boolean ttsInitialized = false;
    private boolean ttsInitFailed = false;
    private final AtomicInteger ttsSessionCounter = new AtomicInteger(0);
    private List<String> ttsChunks = new ArrayList<>();
    private int ttsChunkIndex = 0;
    private float ttsRate = 0.90f;
    private float ttsPitch = 0.94f;
    private float ttsVolume = 0.80f;
    private String ttsPreferredVoice = "";
    private boolean ttsPaused = false;
    private boolean ttsSpeaking = false;
    private Runnable pendingTtsStart;

    private String getPermissionStateInternal(String permission, String requestedPrefKey) {
        if (ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED) {
            return "granted";
        }
        boolean wasRequested = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean(requestedPrefKey, false);
        if (!wasRequested) {
            return "not_requested";
        }
        if (ActivityCompat.shouldShowRequestPermissionRationale(this, permission)) {
            return "denied";
        }
        return "permanently_denied";
    }

    private String getLocationPermissionStateInternal() {
        boolean fineGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        boolean coarseGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        if (fineGranted || coarseGranted) {
            return "granted";
        }
        boolean wasRequested = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean(KEY_REQUESTED_LOCATION, false);
        if (!wasRequested) {
            return "not_requested";
        }
        if (ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.ACCESS_FINE_LOCATION) ||
            ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.ACCESS_COARSE_LOCATION)) {
            return "denied";
        }
        return "permanently_denied";
    }

    private boolean isLocationServicesEnabledInternal() {
        try {
            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return lm.isLocationEnabled();
            }
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Throwable t) {
            return false;
        }
    }

    private void openAppSettingsInternal() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ex) {
            Log.w(TAG, "Unable to open Android application settings", ex);
        }
    }

    private void openLocationSettingsInternal() {
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ex) {
            Log.w(TAG, "Unable to open Android location settings", ex);
        }
    }

    private final class VitecareNativeBridge {
        @JavascriptInterface
        public String getStoredSessionToken() {
            String token = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_SESSION_TOKEN, "");
            return token != null ? token : "";
        }

        @JavascriptInterface
        public void setStoredSessionToken(String token) {
            String clean = token != null ? token.trim() : "";
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(KEY_SESSION_TOKEN, clean)
                .apply();
        }

        @JavascriptInterface
        public void clearStoredSessionToken() {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .remove(KEY_SESSION_TOKEN)
                .apply();
        }

        @JavascriptInterface
        public String getFcmToken() {
            if (pendingToken != null && !pendingToken.isEmpty()) {
                return pendingToken;
            }
            String saved = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_FCM_TOKEN, "");
            return saved != null ? saved : "";
        }

        @JavascriptInterface
        public String consumePendingNotificationJson() {
            if ((pendingNotificationType == null || pendingNotificationType.isEmpty()) &&
                (pendingNotificationRoute == null || pendingNotificationRoute.isEmpty())) {
                return "";
            }
            try {
                JSONObject json = new JSONObject();
                json.put("notificationType", pendingNotificationType != null ? pendingNotificationType : "");
                json.put("route", pendingNotificationRoute != null ? pendingNotificationRoute : "");
                pendingNotificationType = null;
                pendingNotificationRoute = null;
                return json.toString();
            } catch (Exception ex) {
                return "";
            }
        }

        @JavascriptInterface
        public void openExternalUrl(String rawUrl) {
            if (rawUrl == null || rawUrl.trim().isEmpty()) return;
            try {
                Uri uri = Uri.parse(rawUrl.trim());
                if (!"https".equalsIgnoreCase(uri.getScheme())) return;
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception ex) {
                Log.w(TAG, "Unable to open external URL", ex);
            }
        }

        @JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(MainActivity.this::openAppSettingsInternal);
        }

        @JavascriptInterface
        public void openLocationSettings() {
            runOnUiThread(MainActivity.this::openLocationSettingsInternal);
        }

        @JavascriptInterface
        public String getMicrophonePermissionState() {
            return getPermissionStateInternal(Manifest.permission.RECORD_AUDIO, KEY_REQUESTED_MIC);
        }

        @JavascriptInterface
        public void requestMicrophonePermission() {
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    dispatchMicPermissionEvent("granted", true);
                    return;
                }
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_REQUESTED_MIC, true)
                    .apply();
                ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[] { Manifest.permission.RECORD_AUDIO },
                    REQUEST_CODE_RECORD_AUDIO
                );
            });
        }

        @JavascriptInterface
        public boolean isSpeechRecognitionAvailable() {
            try {
                return SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
            } catch (Throwable t) {
                return false;
            }
        }

        @JavascriptInterface
        public void startSpeechRecognition(String lang) {
            final String chosenLang = (lang != null && !lang.trim().isEmpty()) ? lang.trim() : "en-NG";
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                    pendingNativeSpeechAfterPermission = true;
                    pendingNativeSpeechLang = chosenLang;
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_REQUESTED_MIC, true)
                        .apply();
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[] { Manifest.permission.RECORD_AUDIO },
                        REQUEST_CODE_RECORD_AUDIO
                    );
                    return;
                }
                beginNativeSpeechRecognition(chosenLang);
            });
        }

        @JavascriptInterface
        public void stopSpeechRecognition() {
            runOnUiThread(MainActivity.this::stopNativeSpeechRecognition);
        }

        @JavascriptInterface
        public String getLocationPermissionState() {
            return getLocationPermissionStateInternal();
        }

        @JavascriptInterface
        public boolean isLocationServicesEnabled() {
            return isLocationServicesEnabledInternal();
        }

        @JavascriptInterface
        public void requestLocationPermission() {
            runOnUiThread(() -> {
                if ("granted".equals(getLocationPermissionStateInternal())) {
                    dispatchLocationPermissionEvent("granted", true);
                    return;
                }
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_REQUESTED_LOCATION, true)
                    .apply();
                ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[] {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    },
                    REQUEST_CODE_LOCATION
                );
            });
        }

        @JavascriptInterface
        public void getCurrentLocation(int timeoutMs) {
            final int safeTimeout = Math.max(4000, Math.min(timeoutMs > 0 ? timeoutMs : 15000, 30000));
            runOnUiThread(() -> {
                if (!"granted".equals(getLocationPermissionStateInternal())) {
                    pendingNativeLocationRequest = true;
                    pendingNativeLocationTimeoutMs = safeTimeout;
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_REQUESTED_LOCATION, true)
                        .apply();
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[] {
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        },
                        REQUEST_CODE_LOCATION
                    );
                    return;
                }
                fetchCurrentLocationNative(safeTimeout);
            });
        }
    }

    private final class VitecareAndroidTtsBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return !ttsInitFailed;
        }

        @JavascriptInterface
        public String getVoicesJson() {
            JSONArray arr = new JSONArray();
            if (!ttsInitialized || textToSpeech == null) {
                return arr.toString();
            }
            try {
                Set<Voice> voices = textToSpeech.getVoices();
                if (voices != null) {
                    for (Voice v : voices) {
                        Locale loc = v.getLocale();
                        if (loc == null) continue;
                        String langTag = loc.toLanguageTag();
                        if (!langTag.toLowerCase(Locale.ROOT).startsWith("en")) continue;
                        JSONObject item = new JSONObject();
                        item.put("name", v.getName());
                        item.put("voiceURI", v.getName());
                        item.put("lang", langTag);
                        item.put("localService", !v.isNetworkConnectionRequired());
                        item.put("default", false);
                        arr.put(item);
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "Unable to list Android TTS voices", t);
            }
            return arr.toString();
        }

        @JavascriptInterface
        public void speak(String text, float rate, float pitch, float volume, String voiceName) {
            runOnUiThread(() -> startNativeTts(text, rate, pitch, volume, voiceName));
        }

        @JavascriptInterface
        public void pause() {
            runOnUiThread(MainActivity.this::pauseNativeTts);
        }

        @JavascriptInterface
        public void resume() {
            runOnUiThread(MainActivity.this::resumeNativeTts);
        }

        @JavascriptInterface
        public void stop() {
            runOnUiThread(MainActivity.this::stopNativeTts);
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        try {
            CookieManager.getInstance().setAcceptCookie(true);
        } catch (Throwable t) {
            Log.w(TAG, "Unable to pre-enable CookieManager", t);
        }
        super.onCreate(savedInstanceState);
        setTheme(R.style.AppTheme_NoActionBar);
        initNativeTts();
        configureWebViewAndCookies();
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
    public void onPause() {
        flushCookiesSafely();
        super.onPause();
    }

    @Override
    public void onStop() {
        flushCookiesSafely();
        super.onStop();
    }

    @Override
    public void onDestroy() {
        cancelPendingLocation();
        stopNativeSpeechRecognition();
        if (speechRecognizer != null) {
            try {
                speechRecognizer.destroy();
            } catch (Throwable ignored) {}
            speechRecognizer = null;
        }
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
                textToSpeech.shutdown();
            } catch (Throwable ignored) {}
            textToSpeech = null;
        }
        super.onDestroy();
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
            return;
        }

        if (requestCode == REQUEST_CODE_RECORD_AUDIO) {
            boolean granted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
            String state = getPermissionStateInternal(Manifest.permission.RECORD_AUDIO, KEY_REQUESTED_MIC);
            dispatchMicPermissionEvent(state, granted);

            if (pendingWebPermissionRequest != null) {
                PermissionRequest req = pendingWebPermissionRequest;
                pendingWebPermissionRequest = null;
                if (granted) {
                    req.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                } else {
                    req.deny();
                }
            }

            if (pendingNativeSpeechAfterPermission) {
                pendingNativeSpeechAfterPermission = false;
                String lang = pendingNativeSpeechLang;
                if (granted) {
                    beginNativeSpeechRecognition(lang);
                } else {
                    String errCode = "permanently_denied".equals(state) ? "permanently_denied" : "permission_denied";
                    String msg = "permanently_denied".equals(state)
                        ? "Microphone permission is permanently denied. Open App Settings to allow Microphone access."
                        : "Microphone permission was denied. Tap the microphone to try again or type your message.";
                    dispatchSpeechEvent("error", null, errCode, msg);
                }
            }
            return;
        }

        if (requestCode == REQUEST_CODE_LOCATION) {
            boolean granted = "granted".equals(getLocationPermissionStateInternal());
            String state = getLocationPermissionStateInternal();
            dispatchLocationPermissionEvent(state, granted);

            if (pendingGeoCallback != null && pendingGeoOrigin != null) {
                GeolocationPermissions.Callback cb = pendingGeoCallback;
                String origin = pendingGeoOrigin;
                pendingGeoCallback = null;
                pendingGeoOrigin = null;
                cb.invoke(origin, granted, false);
            }

            if (pendingNativeLocationRequest) {
                pendingNativeLocationRequest = false;
                if (granted) {
                    fetchCurrentLocationNative(pendingNativeLocationTimeoutMs);
                } else {
                    String errCode = "permanently_denied".equals(state) ? "PERMANENTLY_DENIED" : "PERMISSION_DENIED";
                    String msg = "permanently_denied".equals(state)
                        ? "Location permission is permanently denied. Open App Settings to enable Location access, or select your State and LGA manually."
                        : "Location permission was denied. Tap Use My Location to retry, or select your State and LGA manually.";
                    dispatchLocationResultError(errCode, msg);
                }
            }
        }
    }

    private void initNativeTts() {
        try {
            textToSpeech = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS && textToSpeech != null) {
                    int langResult = textToSpeech.setLanguage(Locale.UK);
                    if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
                        textToSpeech.setLanguage(Locale.ENGLISH);
                    }
                    textToSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override
                        public void onStart(String utteranceId) {
                            ttsSpeaking = true;
                            dispatchTtsEvent("start", null, utteranceId);
                        }

                        @Override
                        public void onDone(String utteranceId) {
                            mainHandler.post(() -> {
                                if (ttsPaused) return;
                                String[] parts = utteranceId != null ? utteranceId.split(":") : new String[0];
                                if (parts.length == 2) {
                                    int sess;
                                    int idx;
                                    try {
                                        sess = Integer.parseInt(parts[0]);
                                        idx = Integer.parseInt(parts[1]);
                                    } catch (NumberFormatException ex) {
                                        return;
                                    }
                                    if (sess != ttsSessionCounter.get()) return;
                                    if (idx + 1 < ttsChunks.size()) {
                                        ttsChunkIndex = idx + 1;
                                        speakNextTtsChunk(sess);
                                    } else {
                                        ttsSpeaking = false;
                                        ttsChunks.clear();
                                        ttsChunkIndex = 0;
                                        dispatchTtsEvent("done", null, utteranceId);
                                    }
                                }
                            });
                        }

                        @Override
                        @Deprecated
                        public void onError(String utteranceId) {
                            mainHandler.post(() -> {
                                ttsSpeaking = false;
                                dispatchTtsEvent("error", "Android Text-to-Speech could not play this message.", utteranceId);
                            });
                        }

                        @Override
                        public void onError(String utteranceId, int errorCode) {
                            mainHandler.post(() -> {
                                ttsSpeaking = false;
                                dispatchTtsEvent("error", "Android Text-to-Speech could not play this message (code " + errorCode + ").", utteranceId);
                            });
                        }
                    });
                    ttsInitialized = true;
                    ttsInitFailed = false;
                    dispatchTtsEvent("ready", null, null);
                    if (pendingTtsStart != null) {
                        Runnable task = pendingTtsStart;
                        pendingTtsStart = null;
                        mainHandler.post(task);
                    }
                } else {
                    ttsInitialized = false;
                    ttsInitFailed = true;
                    dispatchTtsEvent("error", "No Text-to-Speech engine is available on this device.", null);
                }
            });
        } catch (Throwable t) {
            ttsInitialized = false;
            ttsInitFailed = true;
            Log.w(TAG, "Unable to initialize Android TextToSpeech", t);
        }
    }

    private List<String> splitTextForTts(String text) {
        List<String> out = new ArrayList<>();
        if (text == null) return out;
        String normalized = text.replaceAll("\\s+", " ").trim();
        if (normalized.isEmpty()) return out;

        String[] sentences = normalized.split("(?<=[.!?])\\s+");
        StringBuilder current = new StringBuilder();
        for (String sentence : sentences) {
            String s = sentence.trim();
            if (s.isEmpty()) continue;
            if (current.length() + s.length() + 1 <= 260) {
                if (current.length() > 0) current.append(' ');
                current.append(s);
            } else {
                if (current.length() > 0) {
                    out.add(current.toString());
                    current.setLength(0);
                }
                while (s.length() > 260) {
                    int cut = s.lastIndexOf(' ', 260);
                    if (cut < 100) cut = 260;
                    out.add(s.substring(0, cut).trim());
                    s = s.substring(cut).trim();
                }
                if (!s.isEmpty()) current.append(s);
            }
        }
        if (current.length() > 0) {
            out.add(current.toString());
        }
        return out;
    }

    private void applyTtsVoiceIfSelected() {
        if (textToSpeech == null) return;
        try {
            if (ttsPreferredVoice != null && !ttsPreferredVoice.trim().isEmpty()) {
                Set<Voice> voices = textToSpeech.getVoices();
                if (voices != null) {
                    for (Voice v : voices) {
                        if (ttsPreferredVoice.equals(v.getName())) {
                            textToSpeech.setVoice(v);
                            return;
                        }
                    }
                }
            }
            // Prefer calm local English voice when auto
            Set<Voice> voices = textToSpeech.getVoices();
            if (voices != null) {
                Voice best = null;
                for (Voice v : voices) {
                    Locale loc = v.getLocale();
                    if (loc == null || !loc.toLanguageTag().toLowerCase(Locale.ROOT).startsWith("en")) continue;
                    String name = v.getName().toLowerCase(Locale.ROOT);
                    if (name.contains("male") || name.contains("en-gb-x-gbd") || name.contains("en-gb-x-rjs") || name.contains("en-us-x-tpd")) {
                        best = v;
                        break;
                    }
                    if (best == null && !v.isNetworkConnectionRequired()) {
                        best = v;
                    }
                }
                if (best != null) {
                    textToSpeech.setVoice(best);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Unable to apply TTS voice selection", t);
        }
    }

    private void startNativeTts(String text, float rate, float pitch, float volume, String voiceName) {
        if (ttsInitFailed) {
            dispatchTtsEvent("error", "Text-to-Speech is unavailable on this device. Install Google Speech Services to enable Listen.", null);
            return;
        }
        if (!ttsInitialized || textToSpeech == null) {
            pendingTtsStart = () -> startNativeTts(text, rate, pitch, volume, voiceName);
            return;
        }

        stopNativeTts();
        List<String> chunks = splitTextForTts(text);
        if (chunks.isEmpty()) {
            dispatchTtsEvent("error", "There is no readable text in this response.", null);
            return;
        }

        ttsRate = Math.max(0.70f, Math.min(rate, 1.35f));
        ttsPitch = Math.max(0.80f, Math.min(pitch, 1.15f));
        ttsVolume = Math.max(0.30f, Math.min(volume, 1.0f));
        ttsPreferredVoice = voiceName != null ? voiceName : "";
        ttsChunks = chunks;
        ttsChunkIndex = 0;
        ttsPaused = false;

        textToSpeech.setSpeechRate(ttsRate);
        textToSpeech.setPitch(ttsPitch);
        applyTtsVoiceIfSelected();

        int sessionId = ttsSessionCounter.incrementAndGet();
        speakNextTtsChunk(sessionId);
    }

    private void speakNextTtsChunk(int sessionId) {
        if (textToSpeech == null || !ttsInitialized || sessionId != ttsSessionCounter.get()) return;
        if (ttsChunkIndex >= ttsChunks.size()) {
            ttsSpeaking = false;
            ttsChunks.clear();
            ttsChunkIndex = 0;
            dispatchTtsEvent("done", null, null);
            return;
        }

        String chunkText = ttsChunks.get(ttsChunkIndex);
        Bundle params = new Bundle();
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, ttsVolume);
        String utteranceId = sessionId + ":" + ttsChunkIndex;
        int result = textToSpeech.speak(chunkText, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
        if (result == TextToSpeech.ERROR) {
            ttsSpeaking = false;
            dispatchTtsEvent("error", "Could not start voice playback on this device.", utteranceId);
        }
    }

    private void pauseNativeTts() {
        if (!ttsSpeaking && ttsChunks.isEmpty()) return;
        ttsPaused = true;
        ttsSpeaking = false;
        ttsSessionCounter.incrementAndGet();
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
            } catch (Throwable ignored) {}
        }
        dispatchTtsEvent("paused", null, null);
    }

    private void resumeNativeTts() {
        if (!ttsPaused || ttsChunks.isEmpty() || textToSpeech == null || !ttsInitialized) return;
        ttsPaused = false;
        textToSpeech.setSpeechRate(ttsRate);
        textToSpeech.setPitch(ttsPitch);
        int sessionId = ttsSessionCounter.incrementAndGet();
        speakNextTtsChunk(sessionId);
    }

    private void stopNativeTts() {
        pendingTtsStart = null;
        ttsPaused = false;
        ttsSpeaking = false;
        ttsChunks.clear();
        ttsChunkIndex = 0;
        ttsSessionCounter.incrementAndGet();
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
            } catch (Throwable ignored) {}
        }
        dispatchTtsEvent("stopped", null, null);
    }

    private void beginNativeSpeechRecognition(String lang) {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            dispatchSpeechEvent(
                "error",
                null,
                "unavailable",
                "Speech recognition service is unavailable on this device. Install Google Speech Services or attach an audio clip."
            );
            return;
        }
        try {
            stopNativeSpeechRecognition();
            if (speechRecognizer != null) {
                speechRecognizer.destroy();
                speechRecognizer = null;
            }
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    isSpeechListening = true;
                    dispatchSpeechEvent("listening", null, null, null);
                }

                @Override
                public void onBeginningOfSpeech() {}

                @Override
                public void onRmsChanged(float rmsdB) {}

                @Override
                public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {}

                @Override
                public void onError(int error) {
                    isSpeechListening = false;
                    String code;
                    String msg;
                    switch (error) {
                        case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                            code = "permission_denied";
                            msg = "Microphone permission is required for voice dictation.";
                            break;
                        case SpeechRecognizer.ERROR_NO_MATCH:
                        case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                            code = "no-speech";
                            msg = "No speech was detected. Tap the microphone and try speaking again.";
                            break;
                        case SpeechRecognizer.ERROR_NETWORK:
                        case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                            code = "network";
                            msg = "Voice recognition needs an internet connection. Check your connection or type your message.";
                            break;
                        case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                            code = "busy";
                            msg = "Voice recognizer is busy. Wait a moment and tap the microphone again.";
                            break;
                        case SpeechRecognizer.ERROR_AUDIO:
                            code = "audio";
                            msg = "Unable to record audio from your microphone. Check that no other app is using it.";
                            break;
                        default:
                            code = "speech_error_" + error;
                            msg = "Voice dictation could not complete. Tap the microphone to retry or type your message.";
                            break;
                    }
                    dispatchSpeechEvent("error", null, code, msg);
                }

                @Override
                public void onResults(Bundle results) {
                    isSpeechListening = false;
                    ArrayList<String> matches = results != null
                        ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        : null;
                    String transcript = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                    dispatchSpeechEvent("result", transcript, null, null);
                    dispatchSpeechEvent("end", null, null, null);
                }

                @Override
                public void onPartialResults(Bundle partialResults) {}

                @Override
                public void onEvent(int eventType, Bundle params) {}
            });

            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);

            isSpeechListening = true;
            speechRecognizer.startListening(intent);
        } catch (Throwable t) {
            isSpeechListening = false;
            Log.w(TAG, "Failed to start native SpeechRecognizer", t);
            dispatchSpeechEvent("error", null, "start_failed", "Unable to start Android voice dictation. Please type your message instead.");
        }
    }

    private void stopNativeSpeechRecognition() {
        if (speechRecognizer != null && isSpeechListening) {
            try {
                speechRecognizer.stopListening();
            } catch (Throwable ignored) {}
        }
        isSpeechListening = false;
    }

    private void cancelPendingLocation() {
        if (locationTimeoutRunnable != null) {
            mainHandler.removeCallbacks(locationTimeoutRunnable);
            locationTimeoutRunnable = null;
        }
        if (activeLocationCancellation != null) {
            try {
                activeLocationCancellation.cancel();
            } catch (Throwable ignored) {}
            activeLocationCancellation = null;
        }
        if (activeLocationListener != null) {
            try {
                LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm != null) lm.removeUpdates(activeLocationListener);
            } catch (Throwable ignored) {}
            activeLocationListener = null;
        }
    }

    @SuppressLint("MissingPermission")
    private void fetchCurrentLocationNative(int timeoutMs) {
        cancelPendingLocation();
        if (!"granted".equals(getLocationPermissionStateInternal())) {
            dispatchLocationResultError("PERMISSION_DENIED", "Location permission is required to find nearby care.");
            return;
        }

        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            dispatchLocationResultError("UNAVAILABLE", "Android location service is unavailable on this device.");
            return;
        }

        boolean gpsEnabled = false;
        boolean networkEnabled = false;
        try {
            gpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        } catch (Throwable ignored) {}
        try {
            networkEnabled = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Throwable ignored) {}

        if (!gpsEnabled && !networkEnabled) {
            dispatchLocationResultError(
                "GPS_DISABLED",
                "Device GPS / Location Services are turned off. Enable Location in your Android settings to find nearby hospitals, clinics, pharmacies, and chemists."
            );
            return;
        }

        final boolean finalNetworkEnabled = networkEnabled;
        final String primaryProvider = gpsEnabled ? LocationManager.GPS_PROVIDER : LocationManager.NETWORK_PROVIDER;
        final boolean[] resolved = { false };

        final LocationListener finishWithLocation = new LocationListener() {
            @Override
            public void onLocationChanged(Location loc) {
                if (resolved[0] || loc == null) return;
                resolved[0] = true;
                cancelPendingLocation();
                dispatchLocationResultSuccess(loc);
            }

            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String provider) {}

            @Override
            public void onProviderDisabled(String provider) {}
        };

        locationTimeoutRunnable = () -> {
            if (resolved[0]) return;
            // Only accept a recent genuine device fix (never hardcoded coordinates)
            Location recent = getRecentLastKnownLocation(lm);
            resolved[0] = true;
            cancelPendingLocation();
            if (recent != null) {
                dispatchLocationResultSuccess(recent);
            } else {
                dispatchLocationResultError(
                    "TIMEOUT",
                    "Could not get a GPS fix in time. Move closer to a window or open area, verify GPS is enabled, and retry — or select your State and LGA manually."
                );
            }
        };
        mainHandler.postDelayed(locationTimeoutRunnable, timeoutMs);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                CancellationSignal signal = new CancellationSignal();
                activeLocationCancellation = signal;
                lm.getCurrentLocation(
                    primaryProvider,
                    signal,
                    ContextCompat.getMainExecutor(this),
                    loc -> {
                        if (resolved[0]) return;
                        if (loc != null) {
                            resolved[0] = true;
                            cancelPendingLocation();
                            dispatchLocationResultSuccess(loc);
                        } else if (finalNetworkEnabled && !LocationManager.NETWORK_PROVIDER.equals(primaryProvider)) {
                            // Try network provider before timing out
                            try {
                                lm.getCurrentLocation(
                                    LocationManager.NETWORK_PROVIDER,
                                    new CancellationSignal(),
                                    ContextCompat.getMainExecutor(MainActivity.this),
                                    netLoc -> {
                                        if (resolved[0]) return;
                                        if (netLoc != null) {
                                            resolved[0] = true;
                                            cancelPendingLocation();
                                            dispatchLocationResultSuccess(netLoc);
                                        }
                                    }
                                );
                            } catch (Throwable ignored) {}
                        }
                    }
                );
                return;
            } catch (Throwable t) {
                Log.w(TAG, "getCurrentLocation fallback to requestLocationUpdates", t);
            }
        }

        try {
            activeLocationListener = finishWithLocation;
            if (gpsEnabled) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0L, 0f, finishWithLocation, Looper.getMainLooper());
            }
            if (networkEnabled) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0L, 0f, finishWithLocation, Looper.getMainLooper());
            }
        } catch (Throwable t) {
            resolved[0] = true;
            cancelPendingLocation();
            dispatchLocationResultError("UNAVAILABLE", "Unable to read GPS location on this device. Please select your State and LGA manually.");
        }
    }

    @SuppressLint("MissingPermission")
    private Location getRecentLastKnownLocation(LocationManager lm) {
        Location best = null;
        long now = System.currentTimeMillis();
        for (String provider : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            try {
                Location candidate = lm.getLastKnownLocation(provider);
                if (candidate == null) continue;
                if (now - candidate.getTime() > MAX_CACHED_LOCATION_AGE_MS) continue;
                if (best == null || candidate.getAccuracy() < best.getAccuracy()) {
                    best = candidate;
                }
            } catch (Throwable ignored) {}
        }
        return best;
    }

    private void configureWebViewAndCookies() {
        try {
            if (getBridge() == null) return;
            WebView webView = getBridge().getWebView();
            if (webView == null) return;

            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setGeolocationEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.addJavascriptInterface(new VitecareNativeBridge(), "VitecareNative");
            webView.addJavascriptInterface(new VitecareAndroidTtsBridge(), "VitecareAndroidTTS");

            // Handle WebView audio & geolocation permission callbacks while keeping Capacitor's BridgeWebChromeClient features
            webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                private void forwardPermissionRequest(PermissionRequest req) {
                    super.onPermissionRequest(req);
                }

                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> {
                        if (request == null) return;
                        String[] resources = request.getResources();
                        boolean wantsAudio = false;
                        if (resources != null) {
                            for (String res : resources) {
                                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                                    wantsAudio = true;
                                    break;
                                }
                            }
                        }
                        if (!wantsAudio) {
                            forwardPermissionRequest(request);
                            return;
                        }
                        if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                            == PackageManager.PERMISSION_GRANTED) {
                            request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                            return;
                        }
                        pendingWebPermissionRequest = request;
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                            .edit()
                            .putBoolean(KEY_REQUESTED_MIC, true)
                            .apply();
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[] { Manifest.permission.RECORD_AUDIO },
                            REQUEST_CODE_RECORD_AUDIO
                        );
                    });
                }

                @Override
                public void onGeolocationPermissionsShowPrompt(
                    final String origin,
                    final GeolocationPermissions.Callback callback
                ) {
                    runOnUiThread(() -> {
                        if ("granted".equals(getLocationPermissionStateInternal())) {
                            callback.invoke(origin, true, false);
                            return;
                        }
                        pendingGeoOrigin = origin;
                        pendingGeoCallback = callback;
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                            .edit()
                            .putBoolean(KEY_REQUESTED_LOCATION, true)
                            .apply();
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[] {
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            },
                            REQUEST_CODE_LOCATION
                        );
                    });
                }
            });

            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageLoaded(WebView view) {
                    runOnUiThread(() ->
                        view.evaluateJavascript("window.dispatchEvent(new CustomEvent('vitecareNativeReady'));", null)
                    );
                    if (pendingToken != null && !pendingToken.isEmpty()) {
                        dispatchTokenToWeb(pendingToken);
                    }
                    if ((pendingNotificationType != null && !pendingNotificationType.isEmpty()) ||
                        (pendingNotificationRoute != null && !pendingNotificationRoute.isEmpty())) {
                        dispatchNotificationTapToWeb(pendingNotificationType, pendingNotificationRoute);
                    }
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    Log.w(TAG, "WebView render process exited; reloading bridge URL");
                    runOnUiThread(() -> {
                        try {
                            if (getBridge() != null && getBridge().getAppUrl() != null) {
                                view.loadUrl(getBridge().getAppUrl());
                            }
                        } catch (Exception ex) {
                            Log.w(TAG, "Failed to reload after render process exit", ex);
                        }
                    });
                    return true;
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "Unable to configure WebView cookies or native bridge", t);
        }
    }

    private void flushCookiesSafely() {
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable t) {
            Log.w(TAG, "Unable to flush WebView cookies", t);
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
            if (FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp.initializeApp(this);
            }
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
        } catch (Throwable ex) {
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
        mainHandler.postDelayed(() -> {
            if (pendingToken != null && !pendingToken.isEmpty()) {
                dispatchTokenToWeb(pendingToken);
            }
            if ((pendingNotificationType != null && !pendingNotificationType.isEmpty()) ||
                (pendingNotificationRoute != null && !pendingNotificationRoute.isEmpty())) {
                dispatchNotificationTapToWeb(pendingNotificationType, pendingNotificationRoute);
            }
        }, 700);
    }

    private void dispatchJsEvent(String eventName, JSONObject detail) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        final String js = "window.dispatchEvent(new CustomEvent(" + JSONObject.quote(eventName) +
            ",{detail:" + detail.toString() + "}));";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private void dispatchMicPermissionEvent(String state, boolean granted) {
        try {
            JSONObject d = new JSONObject();
            d.put("state", state);
            d.put("granted", granted);
            dispatchJsEvent("vitecareMicPermission", d);
        } catch (Exception ignored) {}
    }

    private void dispatchSpeechEvent(String status, String transcript, String errorCode, String errorMessage) {
        try {
            JSONObject d = new JSONObject();
            d.put("status", status);
            if (transcript != null) d.put("transcript", transcript);
            if (errorCode != null) d.put("errorCode", errorCode);
            if (errorMessage != null) d.put("errorMessage", errorMessage);
            dispatchJsEvent("vitecareSpeechResult", d);
        } catch (Exception ignored) {}
    }

    private void dispatchLocationPermissionEvent(String state, boolean granted) {
        try {
            JSONObject d = new JSONObject();
            d.put("state", state);
            d.put("granted", granted);
            dispatchJsEvent("vitecareLocationPermission", d);
        } catch (Exception ignored) {}
    }

    private void dispatchLocationResultSuccess(Location loc) {
        try {
            JSONObject d = new JSONObject();
            d.put("ok", true);
            d.put("lat", loc.getLatitude());
            d.put("lng", loc.getLongitude());
            d.put("accuracy", loc.getAccuracy());
            d.put("provider", loc.getProvider() != null ? loc.getProvider() : "android");
            dispatchJsEvent("vitecareLocationResult", d);
        } catch (Exception ignored) {}
    }

    private void dispatchLocationResultError(String code, String message) {
        try {
            JSONObject d = new JSONObject();
            d.put("ok", false);
            d.put("code", code);
            d.put("message", message);
            dispatchJsEvent("vitecareLocationResult", d);
        } catch (Exception ignored) {}
    }

    private void dispatchTtsEvent(String type, String error, String utteranceId) {
        try {
            JSONObject d = new JSONObject();
            d.put("type", type);
            if (error != null) d.put("error", error);
            if (utteranceId != null) d.put("utteranceId", utteranceId);
            dispatchJsEvent("vitecareTtsEvent", d);
        } catch (Exception ignored) {}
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
