import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { fetchWhoIndicators } from '../services/medicalApis.ts';
import { discoverNearbyCareFacilities } from '../services/careDiscoveryService.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';

export function createCareRouter(store: VitecareStore): Router {
  const router = Router();

  // Allow guest browsing by State/LGA/Category while preserving strict auth + consent check when GPS lat/lng are supplied
  router.get('/nearby', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const hasCoords = req.query.lat !== undefined && req.query.lng !== undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const lga = typeof req.query.lga === 'string' ? req.query.lga : undefined;
    const community =
      typeof req.query.community === 'string'
        ? req.query.community.trim().slice(0, 100) || undefined
        : undefined;
    const searchQuery = typeof req.query.q === 'string' ? req.query.q : undefined;
    const category =
      req.query.category === 'hospital' ||
      req.query.category === 'clinic' ||
      req.query.category === 'pharmacy' ||
      req.query.category === 'lab'
        ? req.query.category
        : 'all';

    let userConsentVerified = false;

    if (hasCoords) {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          ok: false,
          error: 'Sign in and enable location consent to share precise GPS coordinates.',
        });
        return;
      }
      const token = authHeader.slice(7).trim();
      const session = await store.getSessionByTokenHash(await import('../utils/crypto.ts').then(m => m.sha256Hex(token)));
      if (!session || session.revokedAt || Date.parse(session.expiresAt) <= Date.now()) {
        res.status(401).json({ ok: false, error: 'Authentication session expired.' });
        return;
      }
      const user = await store.findUserById(session.userId);
      if (!user) {
        res.status(401).json({ ok: false, error: 'User account not found.' });
        return;
      }
      if (!user.consents.locationForNearbyCare) {
        await logSecurityEvent(store, {
          userId: user.id,
          eventType: 'care_location_without_consent',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({
          ok: false,
          error: 'Location consent is disabled. Enable "Approximate Location for Nearby Care" in Privacy Settings first.',
        });
        return;
      }
      userConsentVerified = true;
    }

    let latNum: number | undefined;
    let lngNum: number | undefined;
    if (hasCoords) {
      latNum = Number(req.query.lat);
      lngNum = Number(req.query.lng);
      if (!Number.isFinite(latNum) || !Number.isFinite(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
        res.status(400).json({ ok: false, error: 'Valid lat and lng query parameters are required.' });
        return;
      }
    }

    const [discovery, whoResult] = await Promise.all([
      discoverNearbyCareFacilities(
        { state, lga, community, category, lat: latNum, lng: lngNum, searchQuery },
        store
      ),
      fetchWhoIndicators('health'),
    ]);

    const locationLabel = [community, lga && lga !== 'All LGAs' ? lga : '', state && state !== 'All States' ? state : '']
      .filter(Boolean)
      .join(', ');

    const summaryText = locationLabel
      ? `Showing ${discovery.counts.verifiedPartners} verified Vitecare ${discovery.counts.verifiedPartners === 1 ? 'partner' : 'partners'} and ${discovery.counts.externalListings} real external listings in and around ${locationLabel}.`
      : 'Showing verified Vitecare partner facilities and real external healthcare listings across Nigeria.';

    res.json({
      ok: true,
      category,
      locationConsentVerified: userConsentVerified,
      source: discovery.source,
      facilities: discovery.facilities,
      counts: discovery.counts,
      message: hasCoords
        ? `Location consent verified. ${summaryText}`
        : summaryText,
      whoIndicators: whoResult.ok ? whoResult.indicators.slice(0, 4) : [],
    });
  }));

  return router;
}
