import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const isRealFirebaseConfig =
  Boolean(firebaseConfig?.projectId) && firebaseConfig.projectId !== 'remixed-project-id';

const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || '';
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim().replace(/\\n/g, '\n') || '';
const hasServiceAccount = Boolean(isRealFirebaseConfig && clientEmail && privateKey);

const fcmAdminApp = hasServiceAccount
  ? getApps().length
    ? getApp()
    : initializeApp({
        projectId: firebaseConfig.projectId,
        credential: cert({
          projectId: firebaseConfig.projectId,
          clientEmail,
          privateKey,
        }),
      })
  : null;

export const firebaseProjectConfig = {
  configured: isRealFirebaseConfig,
  fcmConfigured: Boolean(isRealFirebaseConfig && firebaseConfig.messagingSenderId),
  projectId: firebaseConfig.projectId,
  messagingSenderId: firebaseConfig.messagingSenderId || '',
  appId: firebaseConfig.appId || '',
};

export function isFcmServerPushConfigured(): boolean {
  return Boolean(fcmAdminApp);
}

export async function sendFcmPushNotifications(
  tokens: string[],
  payload: { title: string; body: string }
): Promise<{ sentCount: number; configured: boolean; error?: string }> {
  if (!fcmAdminApp) {
    return {
      sentCount: 0,
      configured: false,
      error: 'FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY are required for server-side FCM push dispatch.',
    };
  }
  const cleanTokens = tokens.map((t) => t.trim()).filter((t) => t.length >= 12);
  if (cleanTokens.length === 0) {
    return { sentCount: 0, configured: true };
  }

  try {
    const response = await getMessaging(fcmAdminApp).sendEachForMulticast({
      tokens: cleanTokens,
      notification: {
        title: payload.title.slice(0, 120),
        body: payload.body.slice(0, 400),
      },
    });
    return {
      sentCount: response.successCount,
      configured: true,
    };
  } catch (err) {
    return {
      sentCount: 0,
      configured: true,
      error: err instanceof Error ? err.message : 'FCM multicast send failed.',
    };
  }
}
