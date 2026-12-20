import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { fetchNhsCondition, fetchWhoIndicators, lookupOpenFdaDrug } from '../services/medicalApis.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';

export function createMedicalRouter(store: VitecareStore): Router {
  const router = Router();
  const medicalRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: 'medical-api',
  });

  router.use(medicalRateLimit);

  router.get('/content', asyncRoute(async (_req, res) => {
    const items = await store.listHealthContent(true);
    res.json({ ok: true, content: items });
  }));

  router.get('/status', asyncRoute(async (_req, res) => {
    const settings = await store.getSystemSettings();
    res.json({
      ok: true,
      settings: {
        maintenanceMode: settings.maintenanceMode,
        allowNewRegistrations: settings.allowNewRegistrations,
        aiAssistantEnabled: settings.aiAssistantEnabled,
        freeDocumentAnalysisLimit: settings.freeDocumentAnalysisLimit,
        freeFamilyMemberLimit: settings.freeFamilyMemberLimit,
        individualPremiumMonthlyNgn: settings.individualPremiumMonthlyNgn,
        familyPremiumMonthlyNgn: settings.familyPremiumMonthlyNgn,
        familyPremiumMemberLimit: settings.familyPremiumMemberLimit,
        adminBannerNotice: settings.adminBannerNotice,
      },
    });
  }));

  router.get('/openfda/drug', asyncRoute(async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const result = await lookupOpenFdaDrug(query);
    if (!result.ok) {
      const errRes = result as { ok: false; status: number; error: string };
      res.status(errRes.status).json({ ok: false, error: errRes.error });
      return;
    }
    res.json({ ok: true, report: result.data });
  }));

  router.get('/who/indicators', asyncRoute(async (req, res) => {
    const topic = typeof req.query.topic === 'string' ? req.query.topic : '';
    const result = await fetchWhoIndicators(topic);
    if (!result.ok) {
      const errRes = result as { ok: false; status: number; error: string };
      res.status(errRes.status).json({ ok: false, error: errRes.error });
      return;
    }
    res.json({ ok: true, indicators: result.indicators });
  }));

  router.get('/nhs/conditions/:slug', asyncRoute(async (req, res) => {
    const slug = String(req.params.slug || 'fever-in-adults');
    const result = await fetchNhsCondition(slug);
    if (!result.ok) {
      const errRes = result as { ok: false; status: number; configured: boolean; error: string };
      res.status(errRes.status).json({
        ok: false,
        configured: errRes.configured,
        error: errRes.error,
      });
      return;
    }
    res.json({ ok: true, configured: true, guide: result.guide });
  }));

  return router;
}
