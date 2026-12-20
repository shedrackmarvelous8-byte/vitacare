import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import { newId } from '../utils/crypto.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';

export function createWomensHealthRouter(store: VitecareStore): Router {
  const router = Router();
  router.use(requireAuth(store));

  router.get('/', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const [profile, logs] = await Promise.all([
      store.getWomensHealthProfile(user.id),
      store.getWomensHealthLogs(user.id),
    ]);

    res.json({
      ok: true,
      womensHealth: {
        lastPeriodStartISO: profile?.lastPeriodStartISO || '2026-12-01',
        averageCycleLength: profile?.averageCycleLength ?? 28,
        averagePeriodLength: profile?.averagePeriodLength ?? 5,
        cycleRegularity: profile?.cycleRegularity || 'Regular',
        remindersEnabled: profile?.remindersEnabled ?? true,
        reminderDaysBefore: profile?.reminderDaysBefore ?? 2,
        logs: logs.map((l) => ({
          dateISO: l.dateISO,
          flow: l.flow,
          symptoms: l.symptoms,
          notes: l.notes,
        })),
      },
    });
  }));

  router.put('/', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const lastPeriodStartISO =
      typeof req.body?.lastPeriodStartISO === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(req.body.lastPeriodStartISO)
        ? req.body.lastPeriodStartISO
        : '2026-12-01';
    const averageCycleLength = Math.min(
      45,
      Math.max(21, Math.round(Number(req.body?.averageCycleLength ?? 28)))
    );
    const averagePeriodLength = Math.min(
      10,
      Math.max(2, Math.round(Number(req.body?.averagePeriodLength ?? 5)))
    );
    const cycleRegularity =
      req.body?.cycleRegularity === 'Variable' || req.body?.cycleRegularity === 'Irregular'
        ? req.body.cycleRegularity
        : 'Regular';
    const remindersEnabled = req.body?.remindersEnabled !== false;
    const reminderDaysBefore = Math.min(
      7,
      Math.max(1, Math.round(Number(req.body?.reminderDaysBefore ?? 2)))
    );

    await store.upsertWomensHealthProfile({
      userId: user.id,
      lastPeriodStartISO,
      averageCycleLength,
      averagePeriodLength,
      cycleRegularity,
      remindersEnabled,
      reminderDaysBefore,
      updatedAt: new Date().toISOString(),
    });

    res.json({ ok: true });
  }));

  router.post('/logs', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const dateISO =
      typeof req.body?.dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.dateISO)
        ? req.body.dateISO
        : '';
    const flow =
      req.body?.flow === 'Light' ||
      req.body?.flow === 'Medium' ||
      req.body?.flow === 'Heavy' ||
      req.body?.flow === 'None'
        ? req.body.flow
        : 'None';
    const symptoms = Array.isArray(req.body?.symptoms)
      ? req.body.symptoms.filter((s: unknown): s is string => typeof s === 'string').slice(0, 15)
      : [];
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 600) : '';

    if (!dateISO) {
      res.status(400).json({ ok: false, error: 'A valid YYYY-MM-DD dateISO is required.' });
      return;
    }

    await store.upsertWomensHealthLog({
      id: newId('whl'),
      userId: user.id,
      dateISO,
      flow,
      symptoms,
      notes,
      updatedAt: new Date().toISOString(),
    });

    res.status(201).json({
      ok: true,
      entry: { dateISO, flow, symptoms, notes },
    });
  }));

  return router;
}
