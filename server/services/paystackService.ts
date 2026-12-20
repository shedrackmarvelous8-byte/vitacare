import crypto from 'node:crypto';
import { verifyHmacSignature } from '../utils/crypto.ts';

export function getPaystackPublicKey(): string | null {
  return (
    process.env.PAYSTACK_PUBLIC_KEY?.trim() ||
    process.env.VITE_PAYSTACK_PUBLIC_KEY?.trim() ||
    null
  );
}

export function getMissingPaystackEnvVars(): string[] {
  const missing: string[] = [];
  if (!process.env.PAYSTACK_SECRET_KEY?.trim()) missing.push('PAYSTACK_SECRET_KEY');
  if (!getPaystackPublicKey()) missing.push('PAYSTACK_PUBLIC_KEY');
  return missing;
}

export function isPaystackConfigured(): boolean {
  return Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
}

export function getPaystackWebhookSecret(): string | null {
  return (
    process.env.PAYSTACK_WEBHOOK_SECRET?.trim() ||
    process.env.PAYSTACK_SECRET_KEY?.trim() ||
    null
  );
}

export function generatePaystackReference(planTier: string): string {
  const prefix = planTier === 'family-premium' ? 'vc_fam' : 'vc_ind';
  return `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
}

export async function initializePaystackCheckout(params: {
  email: string;
  amountMinor: number;
  currency: string;
  reference?: string;
  metadata: Record<string, unknown>;
  callbackUrl?: string;
}): Promise<
  | {
      ok: true;
      authorizationUrl: string;
      reference: string;
      accessCode: string | null;
      publicKey: string | null;
    }
  | { ok: false; status: number; error: string; missingEnvVars?: string[] }
> {
  const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  const publicKey = getPaystackPublicKey();
  if (!secretKey) {
    return {
      ok: false,
      status: 503,
      error: `Paystack is not configured yet (missing ${getMissingPaystackEnvVars().join(', ')}).`,
      missingEnvVars: getMissingPaystackEnvVars(),
    };
  }

  const planTier = typeof params.metadata?.planTier === 'string' ? params.metadata.planTier : 'individual-premium';
  const reference = params.reference?.trim() || generatePaystackReference(planTier);

  try {
    const resp = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: params.email,
        amount: params.amountMinor,
        currency: params.currency,
        reference,
        metadata: params.metadata,
        ...(params.callbackUrl ? { callback_url: params.callbackUrl } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });

    const json = (await resp.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string; access_code?: string; reference?: string };
    };

    if (!resp.ok || !json.status || !json.data?.authorization_url || !json.data?.reference) {
      return {
        ok: false,
        status: 502,
        error: json.message || `Paystack initialization failed (HTTP ${resp.status}).`,
      };
    }

    return {
      ok: true,
      authorizationUrl: json.data.authorization_url,
      reference: json.data.reference,
      accessCode: json.data.access_code || null,
      publicKey,
    };
  } catch (err) {
    return {
      ok: false,
      status: 504,
      error: err instanceof Error ? err.message : 'Unable to reach Paystack API.',
    };
  }
}

export async function verifyPaystackTransaction(params: {
  reference: string;
  expectedAmountMinor: number;
  expectedCurrency: string;
  expectedUserId?: string;
  expectedPlanTier?: string;
}): Promise<
  | {
      ok: true;
      verifiedAmountMinor: number;
      currency: string;
      metadata: Record<string, unknown>;
    }
  | { ok: false; status: number; reason: string }
> {
  const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!secretKey) {
    return {
      ok: false,
      status: 503,
      reason: 'Paystack verification is not configured yet (missing PAYSTACK_SECRET_KEY).',
    };
  }

  try {
    const resp = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(params.reference)}`,
      {
        headers: { Authorization: `Bearer ${secretKey}` },
        signal: AbortSignal.timeout(10000),
      }
    );

    const json = (await resp.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: {
        status?: string;
        amount?: number;
        currency?: string;
        metadata?: Record<string, unknown> | string | null;
      };
    };

    if (!resp.ok || !json.status || json.data?.status !== 'success') {
      return {
        ok: false,
        status: 402,
        reason: json.message || 'Transaction is not settled on Paystack.',
      };
    }

    const amt = Number(json.data.amount || 0);
    const cur = (json.data.currency || '').toUpperCase();
    if (amt < params.expectedAmountMinor || cur !== params.expectedCurrency.toUpperCase()) {
      return {
        ok: false,
        status: 400,
        reason: 'Paystack transaction amount or currency mismatch.',
      };
    }

    let metadata: Record<string, unknown> = {};
    if (json.data.metadata && typeof json.data.metadata === 'object') {
      metadata = json.data.metadata;
    } else if (typeof json.data.metadata === 'string') {
      try {
        const parsed = JSON.parse(json.data.metadata);
        if (parsed && typeof parsed === 'object') metadata = parsed as Record<string, unknown>;
      } catch {
        metadata = {};
      }
    }

    const metaUserId = typeof metadata.userId === 'string' ? metadata.userId.trim() : '';
    const metaPlanTier = typeof metadata.planTier === 'string' ? metadata.planTier.trim() : '';

    if (params.expectedUserId && metaUserId && metaUserId !== params.expectedUserId) {
      return {
        ok: false,
        status: 403,
        reason: 'Paystack transaction metadata does not belong to this account.',
      };
    }

    if (params.expectedPlanTier && metaPlanTier && metaPlanTier !== params.expectedPlanTier) {
      return {
        ok: false,
        status: 400,
        reason: 'Paystack transaction plan tier does not match the selected subscription.',
      };
    }

    return { ok: true, verifiedAmountMinor: amt, currency: cur, metadata };
  } catch (err) {
    return {
      ok: false,
      status: 504,
      reason: err instanceof Error ? err.message : 'Unable to verify transaction with Paystack.',
    };
  }
}

export function verifyPaystackWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined
): boolean {
  const secret = getPaystackWebhookSecret();
  if (!secret) return false;
  return verifyHmacSignature(rawBody, signatureHeader, secret, 'sha512');
}
