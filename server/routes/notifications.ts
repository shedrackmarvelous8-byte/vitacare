import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import { isBrevoConfigured, sendBrevoEmail } from '../services/brevoService.ts';
import {
  firebaseProjectConfig,
  isFcmServerPushConfigured,
  sendFcmPushNotifications,
} from '../services/firebaseService.ts';
import { newId } from '../utils/crypto.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';

export function createNotificationsRouter(store: VitecareStore): Router {
  const router = Router();
  router.use(requireAuth(store));

  router.get('/', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const [notifications, tokens] = await Promise.all([
      store.getNotifications(user.id),
      store.getDeviceTokens(user.id),
    ]);

    res.json({
      ok: true,
      fcmEnabled: firebaseProjectConfig.fcmConfigured,
      fcmConfigured: isFcmServerPushConfigured(),
      messagingSenderId: firebaseProjectConfig.messagingSenderId,
      brevoConfigured: isBrevoConfigured(),
      notifications: notifications.map((n) => ({
        id: n.id,
        notificationType: n.notificationType,
        title: n.title,
        body: n.body,
        scheduledFor: n.scheduledFor,
        deliveryStatus: n.deliveryStatus,
        readAt: n.readAt,
        createdAt: n.createdAt,
      })),
      deviceTokens: tokens.map((t) => ({
        id: t.id,
        platform: t.platform,
        tokenPreview: `${t.fcmToken.slice(0, 8)}…${t.fcmToken.slice(-4)}`,
        active: t.active,
        lastSeenAt: t.lastSeenAt,
      })),
    });
  }));

  router.post('/device-tokens', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const fcmToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const platform =
      req.body?.platform === 'android' || req.body?.platform === 'web' || req.body?.platform === 'ios'
        ? req.body.platform
        : 'android';

    if (fcmToken.length < 12 || fcmToken.length > 512) {
      res.status(400).json({ ok: false, error: 'A valid Firebase device push token is required.' });
      return;
    }

    const now = new Date().toISOString();
    const result = await store.upsertDeviceToken({
      id: newId('tok'),
      userId: user.id,
      platform,
      fcmToken,
      active: true,
      lastSeenAt: now,
      createdAt: now,
    });

    res.status(result.deduplicated ? 200 : 201).json({
      ok: true,
      deduplicated: result.deduplicated,
      tokenId: result.tokenId,
    });
  }));

  router.delete('/device-tokens/:id', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const deactivated = await store.deactivateDeviceToken(id, user.id);

    if (!deactivated) {
      res.status(404).json({ ok: false, error: 'Device token not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  router.post('/queue', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const notificationType =
      req.body?.notificationType === 'medication' ||
      req.body?.notificationType === 'cycle' ||
      req.body?.notificationType === 'appointment'
        ? req.body.notificationType
        : 'system';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    const scheduledFor =
      typeof req.body?.scheduledFor === 'string' ? req.body.scheduledFor : new Date().toISOString();
    const dedupeKey =
      typeof req.body?.dedupeKey === 'string' && req.body.dedupeKey.trim()
        ? req.body.dedupeKey.trim()
        : `${notificationType}:${scheduledFor.slice(0, 13)}:${title.slice(0, 40)}`;
    const sendEmail = Boolean(req.body?.sendEmail);

    if (!title || !body) {
      res.status(400).json({ ok: false, error: 'Title and body are required.' });
      return;
    }

    if (notificationType === 'medication' && !user.notifications.medicationReminders) {
      res.status(403).json({ ok: false, error: 'Medication reminders are disabled by user preference.' });
      return;
    }
    if (notificationType === 'cycle' && (!user.notifications.cyclePredictions || !user.consents.cycleReminders)) {
      res.status(403).json({ ok: false, error: 'Cycle reminders are disabled by user preference.' });
      return;
    }
    if (notificationType === 'appointment' && !user.notifications.appointmentAlerts) {
      res.status(403).json({ ok: false, error: 'Appointment alerts are disabled by user preference.' });
      return;
    }

    const existing = await store.findNotificationByDedupeKey(user.id, dedupeKey);
    if (existing) {
      res.status(200).json({ ok: true, deduplicated: true, notificationId: existing.id });
      return;
    }

    let deliveryStatus: 'pending' | 'sent' = 'pending';
    let brevoSent = false;
    let fcmSentCount = 0;

    if (sendEmail && isBrevoConfigured()) {
      const emailRes = await sendBrevoEmail({
        toEmail: user.email,
        toName: user.name,
        subject: `Vitecare Alert: ${title.slice(0, 80)}`,
        textContent: body.slice(0, 400),
      });
      if (emailRes.sent) {
        deliveryStatus = 'sent';
        brevoSent = true;
      }
    }

    if (isFcmServerPushConfigured()) {
      const activeTokens = (await store.getDeviceTokens(user.id))
        .filter((t) => t.active)
        .map((t) => t.fcmToken);
      if (activeTokens.length > 0) {
        const pushRes = await sendFcmPushNotifications(activeTokens, { title, body });
        fcmSentCount = pushRes.sentCount;
        if (fcmSentCount > 0) {
          deliveryStatus = 'sent';
        }
      }
    }

    const id = newId('ntf');
    await store.addNotification({
      id,
      userId: user.id,
      notificationType,
      title: title.slice(0, 120),
      body: body.slice(0, 400),
      scheduledFor,
      deliveryStatus,
      readAt: null,
      dedupeKey,
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      ok: true,
      deduplicated: false,
      notificationId: id,
      brevoSent,
      fcmSentCount,
    });
  }));

  router.patch('/:id/read', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const marked = await store.markNotificationRead(id, user.id, new Date().toISOString());

    if (!marked) {
      res.status(404).json({ ok: false, error: 'Notification not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  return router;
}
