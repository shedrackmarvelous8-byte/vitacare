import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import firebaseConfig from '../../firebase-applet-config.json';

// Firebase Cloud Messaging (FCM) configuration only.
// Firebase Authentication and Firebase Storage are intentionally disabled for Vitecare.
const fcmConfig = {
  apiKey: firebaseConfig.apiKey,
  projectId: firebaseConfig.projectId,
  messagingSenderId: firebaseConfig.messagingSenderId,
  appId: firebaseConfig.appId,
};

const isFcmConfigValid = Boolean(
  fcmConfig.projectId &&
    fcmConfig.projectId !== 'remixed-project-id' &&
    fcmConfig.messagingSenderId &&
    fcmConfig.apiKey
);

function getFcmApp(): FirebaseApp | null {
  if (!isFcmConfigValid) return null;
  return getApps().length > 0 ? getApps()[0] : initializeApp(fcmConfig);
}

export function getFcmClientStatus(): {
  configured: boolean;
  projectId: string;
  messagingSenderId: string;
} {
  return {
    configured: isFcmConfigValid,
    projectId: fcmConfig.projectId || '',
    messagingSenderId: fcmConfig.messagingSenderId || '',
  };
}

export async function isFcmWebPushSupported(): Promise<boolean> {
  if (!isFcmConfigValid || typeof window === 'undefined') return false;
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

export async function requestFcmWebPushToken(): Promise<
  { ok: true; token: string; platform?: 'android' | 'web' } | { ok: false; error: string }
> {
  if (typeof window !== 'undefined') {
    const nativeWin = window as Window & { __VITECARE_NATIVE_FCM_TOKEN__?: string };
    const nativeToken = nativeWin.__VITECARE_NATIVE_FCM_TOKEN__?.trim();
    if (nativeToken && nativeToken.length >= 12) {
      return { ok: true, token: nativeToken, platform: 'android' };
    }
  }

  const app = getFcmApp();
  if (!app) {
    return { ok: false, error: 'Firebase Cloud Messaging project config is unavailable.' };
  }
  const supported = await isFcmWebPushSupported();
  if (!supported || typeof Notification === 'undefined') {
    return {
      ok: false,
      error: 'Web push notifications are not supported in this browser session.',
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        error: 'Notification permission was not granted in the browser.',
      };
    }

    const vapidKey = (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_FIREBASE_VAPID_KEY;
    const messaging = getMessaging(app);
    const token = await getToken(messaging, vapidKey ? { vapidKey } : undefined);
    if (!token) {
      return {
        ok: false,
        error: 'Configure VITE_FIREBASE_VAPID_KEY and a messaging service worker to receive live browser FCM tokens.',
      };
    }
    return { ok: true, token };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to obtain Firebase Cloud Messaging token in this environment.',
    };
  }
}
