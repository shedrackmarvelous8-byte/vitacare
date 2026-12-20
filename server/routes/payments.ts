import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  getMissingPaystackEnvVars,
  getPaystackPublicKey,
  getPaystackWebhookSecret,
  initializePaystackCheckout,
  isPaystackConfigured,
  verifyPaystackTransaction,
  verifyPaystackWebhookSignature,
} from '../services/paystackService.ts';
import { newId, sha256Hex } from '../utils/crypto.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import { computeUserEntitlements } from '../utils/entitlements.ts';

export const INDIVIDUAL_PREMIUM_PRICE_NGN = 3000;
export const INDIVIDUAL_PREMIUM_PRICE_MINOR = 300_000; // ₦3,000 in kobo

export function createPaymentsRouter(store: VitecareStore): Router {
  const router = Router();

  router.get('/subscriptions', requireAuth(store), asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const [sub, transactions, settings, documents] = await Promise.all([
      store.getSubscription(user.id),
      store.getPaymentTransactions(user.id),
      store.getSystemSettings(),
      store.getDocuments(user.id),
    ]);

    const entitlements = computeUserEntitlements({
      user,
      subscription: sub,
      settings,
      documents,
    });

    const indivPriceNgn = settings.individualPremiumMonthlyNgn || INDIVIDUAL_PREMIUM_PRICE_NGN;
    const indivPriceMinor = Math.round(indivPriceNgn * 100);
    const familyPriceNgn = settings.familyPremiumMonthlyNgn;
    const familyMemberLimit = settings.familyPremiumMemberLimit;
    const familyConfigured =
      typeof familyPriceNgn === 'number' &&
      familyPriceNgn > 0 &&
      typeof familyMemberLimit === 'number' &&
      familyMemberLimit > 0;

    res.json({
      ok: true,
      provider: 'paystack',
      providerConfigured: isPaystackConfigured(),
      publicKeyConfigured: Boolean(getPaystackPublicKey()),
      missingEnvVars: getMissingPaystackEnvVars(),
      subscription: sub || {
        planTier: user.planTier,
        status: entitlements.isPremium ? 'active' : 'inactive',
        billingCurrency: 'NGN',
        monthlyPriceMinor: entitlements.isPremium ? indivPriceMinor : 0,
        provider: 'paystack',
        currentPeriodStart: null,
        currentPeriodEnd: null,
      },
      entitlements,
      catalog: {
        individualPremium: {
          planTier: 'individual-premium',
          name: 'Individual Premium',
          currency: 'NGN',
          monthlyPriceNgn: indivPriceNgn,
          monthlyPriceMinor: indivPriceMinor,
          priceDisplay: `₦${indivPriceNgn.toLocaleString('en-NG')} / month`,
        },
        familyPremium: {
          planTier: 'family-premium',
          name: 'Family Premium',
          currency: 'NGN',
          monthlyPriceNgn: familyConfigured ? familyPriceNgn : null,
          monthlyPriceMinor: familyConfigured ? Math.round(familyPriceNgn! * 100) : null,
          memberLimit: familyConfigured ? familyMemberLimit : null,
          priceDisplay: familyConfigured
            ? `₦${familyPriceNgn!.toLocaleString('en-NG')} / month (up to ${familyMemberLimit} members)`
            : 'Pricing & household limit pending configuration',
        },
      },
      transactions: transactions.map((t) => ({
        id: t.id,
        paymentReference: t.paymentReference,
        provider: 'paystack',
        planTier: t.planTier,
        amountMinor: t.amountMinor,
        currency: t.currency,
        status: t.status,
        verifiedAt: t.verifiedAt,
        createdAt: t.createdAt,
      })),
    });
  }));

  // Start a Paystack transaction for Individual Premium (or configured Family Premium)
  router.post('/payments/initialize', requireAuth(store), asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const planTier = req.body?.planTier;
    const settings = await store.getSystemSettings();

    let amountMinor = Math.round((settings.individualPremiumMonthlyNgn || INDIVIDUAL_PREMIUM_PRICE_NGN) * 100);
    if (planTier === 'family-premium') {
      if (
        typeof settings.familyPremiumMonthlyNgn !== 'number' ||
        settings.familyPremiumMonthlyNgn <= 0 ||
        typeof settings.familyPremiumMemberLimit !== 'number' ||
        settings.familyPremiumMemberLimit <= 0
      ) {
        res.status(400).json({
          ok: false,
          error: 'Family Premium pricing and household member limit are not yet finalized.',
        });
        return;
      }
      amountMinor = Math.round(settings.familyPremiumMonthlyNgn * 100);
    } else if (planTier !== 'individual-premium') {
      res.status(400).json({
        ok: false,
        error: 'Invalid subscription tier.',
      });
      return;
    }

    const callbackUrl =
      typeof req.body?.callbackUrl === 'string' && req.body.callbackUrl.startsWith('http')
        ? req.body.callbackUrl
        : undefined;

    const init = await initializePaystackCheckout({
      email: user.email,
      amountMinor,
      currency: 'NGN',
      callbackUrl,
      metadata: {
        userId: user.id,
        planTier,
      },
    });

    if (!init.ok) {
      const errRes = init as {
        ok: false;
        status: number;
        error: string;
        missingEnvVars?: string[];
      };
      res.status(errRes.status).json({
        ok: false,
        error: errRes.error,
        ...(errRes.missingEnvVars ? { missingEnvVars: errRes.missingEnvVars } : {}),
      });
      return;
    }

    res.json({
      ok: true,
      provider: 'paystack',
      authorizationUrl: init.authorizationUrl,
      reference: init.reference,
      accessCode: init.accessCode,
      publicKey: init.publicKey,
      amountMinor,
      currency: 'NGN',
    });
  }));

  // Never trust client-supplied "unlock" flags; requires real Paystack reference verification
  router.post('/subscriptions/verify', requireAuth(store), asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const reference =
      typeof req.body?.paymentReference === 'string' ? req.body.paymentReference.trim() : '';
    const planTier = req.body?.planTier;
    const settings = await store.getSystemSettings();

    if (!reference) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'subscription_verify_missing_ref',
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(400).json({
        ok: false,
        error:
          'A valid Paystack paymentReference is required. Frontend-only plan unlocks are not permitted.',
      });
      return;
    }

    let expectedAmountMinor = Math.round(
      (settings.individualPremiumMonthlyNgn || INDIVIDUAL_PREMIUM_PRICE_NGN) * 100
    );
    if (planTier === 'family-premium') {
      if (
        typeof settings.familyPremiumMonthlyNgn !== 'number' ||
        settings.familyPremiumMonthlyNgn <= 0 ||
        typeof settings.familyPremiumMemberLimit !== 'number' ||
        settings.familyPremiumMemberLimit <= 0
      ) {
        res.status(400).json({
          ok: false,
          error: 'Family Premium pricing and member limits are not yet finalized for checkout.',
        });
        return;
      }
      expectedAmountMinor = Math.round(settings.familyPremiumMonthlyNgn * 100);
    } else if (planTier !== 'individual-premium') {
      res.status(400).json({
        ok: false,
        error: 'Invalid subscription tier.',
      });
      return;
    }

    const existingTx = await store.getPaymentByReference(reference);
    if (existingTx) {
      if (existingTx.userId !== user.id) {
        await logSecurityEvent(store, {
          userId: user.id,
          eventType: 'payment_reference_hijack_attempt',
          resourceId: reference,
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({ ok: false, error: 'Payment reference does not belong to this account.' });
        return;
      }
      if (existingTx.status === 'verified') {
        res.json({ ok: true, idempotent: true, status: 'verified', planTier: existingTx.planTier });
        return;
      }
    }

    const verification = await verifyPaystackTransaction({
      reference,
      expectedAmountMinor,
      expectedCurrency: 'NGN',
      expectedUserId: user.id,
      expectedPlanTier: planTier,
    });

    if (!verification.ok) {
      const errRes = verification as { ok: false; status: number; reason: string };
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'subscription_verify_failed',
        resourceId: reference,
        outcome: 'denied',
        ipAddress: req.ip,
        details: { reason: errRes.reason },
      });
      res.status(errRes.status).json({ ok: false, error: errRes.reason });
      return;
    }

    const now = new Date().toISOString();
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    await store.recordPaymentAndActivateSubscription({
      tx: {
        id: newId('pay'),
        userId: user.id,
        paymentReference: reference,
        provider: 'paystack',
        eventType: 'verify_api',
        planTier,
        amountMinor: verification.verifiedAmountMinor,
        currency: verification.currency,
        status: 'verified',
        signatureVerified: true,
        rawPayloadHash: sha256Hex(JSON.stringify(req.body || {})),
        verifiedAt: now,
        createdAt: now,
      },
      periodStart: now,
      periodEnd,
    });

    res.json({
      ok: true,
      provider: 'paystack',
      status: 'active',
      planTier,
      currentPeriodEnd: periodEnd,
    });
  }));

  // Exclusive Paystack webhook endpoint checking x-paystack-signature (HMAC-SHA512)
  router.post('/payments/webhook', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    if (!getPaystackWebhookSecret()) {
      res.status(503).json({
        ok: false,
        error: 'Paystack webhook verification key (PAYSTACK_SECRET_KEY) is not configured.',
      });
      return;
    }

    const signatureHeader = req.headers['x-paystack-signature'] as string | undefined;
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
    const sigValid = verifyPaystackWebhookSignature(rawBody, signatureHeader);

    if (!sigValid) {
      await logSecurityEvent(store, {
        eventType: 'payment_webhook_invalid_signature',
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(401).json({ ok: false, error: 'Invalid Paystack webhook signature.' });
      return;
    }

    const settings = await store.getSystemSettings();
    const payload = req.body || {};
    const eventType = typeof payload.event === 'string' ? payload.event.trim() : '';
    const data = payload.data || payload;
    const dataStatus = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';

    // Strictly only activate subscriptions for successful charge.success events
    if (eventType !== 'charge.success' || (dataStatus && dataStatus !== 'success')) {
      res.status(200).json({ ok: true, ignored: true, event: eventType || 'unknown', status: dataStatus || 'unknown' });
      return;
    }

    const reference = typeof data.reference === 'string' ? data.reference.trim() : '';
    const userId =
      typeof data.metadata?.userId === 'string'
        ? data.metadata.userId.trim()
        : typeof data.userId === 'string'
          ? data.userId.trim()
          : '';
    const amountMinor = Number(data.amount ?? 0);
    const currency = typeof data.currency === 'string' ? data.currency.trim().toUpperCase() : '';
    const requestedTier =
      data.metadata?.planTier === 'family-premium' &&
      typeof settings.familyPremiumMonthlyNgn === 'number' &&
      settings.familyPremiumMonthlyNgn > 0
        ? 'family-premium'
        : 'individual-premium';
    const minExpectedMinor =
      requestedTier === 'family-premium'
        ? Math.round((settings.familyPremiumMonthlyNgn || 0) * 100)
        : Math.round((settings.individualPremiumMonthlyNgn || INDIVIDUAL_PREMIUM_PRICE_NGN) * 100);

    if (!reference || !userId) {
      res.status(400).json({ ok: false, error: 'Paystack webhook missing reference or metadata.userId.' });
      return;
    }

    const existing = await store.getPaymentByReference(reference);
    if (existing) {
      res.status(200).json({ ok: true, idempotent: true, status: existing.status });
      return;
    }

    const userExists = await store.findUserById(userId);
    if (!userExists) {
      res.status(404).json({ ok: false, error: 'Referenced user account not found.' });
      return;
    }

    if (amountMinor < minExpectedMinor || currency !== 'NGN') {
      await logSecurityEvent(store, {
        userId,
        eventType: 'payment_webhook_amount_mismatch',
        resourceId: reference,
        outcome: 'denied',
        ipAddress: req.ip,
        details: { amountMinor, currency },
      });
      res.status(400).json({ ok: false, error: 'Paystack payment amount or currency mismatch.' });
      return;
    }

    const now = new Date().toISOString();
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    await store.recordPaymentAndActivateSubscription({
      tx: {
        id: newId('pay'),
        userId,
        paymentReference: reference,
        provider: 'paystack',
        eventType,
        planTier: requestedTier,
        amountMinor,
        currency,
        status: 'verified',
        signatureVerified: true,
        rawPayloadHash: sha256Hex(rawBody),
        verifiedAt: now,
        createdAt: now,
      },
      periodStart: now,
      periodEnd,
    });

    await logSecurityEvent(store, {
      userId,
      eventType: 'payment_webhook_verified',
      resourceType: 'subscription',
      resourceId: reference,
      outcome: 'allowed',
      ipAddress: req.ip,
    });

    res.status(200).json({ ok: true, provider: 'paystack', verified: true, planTier: requestedTier });
  }));

  return router;
}
