import type { VitecareStore } from '../db/store.ts';
import { isPostgresConfigured } from '../db/store.ts';
import { isBrevoConfigured } from './brevoService.ts';
import { isCloudinaryConfigured } from './cloudinaryService.ts';
import { firebaseProjectConfig, isFcmServerPushConfigured } from './firebaseService.ts';
import { getMissingPaystackEnvVars, isPaystackConfigured } from './paystackService.ts';
import { isGoogleVisionConfigured } from './visionService.ts';

export interface IntegrationHealthItem {
  id: string;
  service: string;
  provider: string;
  configured: boolean;
  status: 'Active' | 'Not Configured';
  requiredEnvVars: string[];
  missingEnvVars: string[];
  endpoint: string;
  notes: string;
}

function isRealEnv(value: string | undefined, placeholders: string[] = []): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !placeholders.includes(trimmed);
}

export function getIntegrationReadiness(): IntegrationHealthItem[] {
  const geminiSet = isRealEnv(process.env.GEMINI_API_KEY, ['MY_GEMINI_API_KEY']);
  const nhsSet = isRealEnv(process.env.NHS_API_KEY);
  const pgSet = isPostgresConfigured();
  const brevoSet = isBrevoConfigured();
  const cloudinarySet = isCloudinaryConfigured();
  const paystackSet = isPaystackConfigured();
  const visionSet = isGoogleVisionConfigured();

  const pgMissing = pgSet ? [] : ['DATABASE_URL (or PGHOST, PGDATABASE, PGUSER, PGPASSWORD)'];
  const brevoMissing = [
    !isRealEnv(process.env.BREVO_API_KEY) ? 'BREVO_API_KEY' : '',
    !isRealEnv(process.env.BREVO_SENDER_EMAIL) ? 'BREVO_SENDER_EMAIL' : '',
  ].filter(Boolean);
  const cloudinaryMissing = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'].filter(
    (k) => !isRealEnv(process.env[k])
  );
  const fcmMissing = isFcmServerPushConfigured()
    ? []
    : ['FIREBASE_CLIENT_EMAIL (optional for server FCM)', 'FIREBASE_PRIVATE_KEY (optional for server FCM)'];

  return [
    {
      id: 'openfda',
      service: 'Drug Labels, Interactions & Recalls',
      provider: 'OpenFDA API',
      configured: true,
      status: 'Active',
      requiredEnvVars: [],
      missingEnvVars: [],
      endpoint: 'GET /api/medical/openfda/drug',
      notes: isRealEnv(process.env.OPENFDA_API_KEY)
        ? 'Live OpenFDA endpoint active with higher-quota OPENFDA_API_KEY.'
        : 'Live OpenFDA public API active (optional OPENFDA_API_KEY supported).',
    },
    {
      id: 'who',
      service: 'Global Health Indicators & Disease Guidance',
      provider: 'WHO Global Health Observatory API',
      configured: true,
      status: 'Active',
      requiredEnvVars: [],
      missingEnvVars: [],
      endpoint: 'GET /api/medical/who/indicators',
      notes: 'Live WHO OData API active for public health benchmarks.',
    },
    {
      id: 'nhs',
      service: 'Clinical Condition & Symptom Reference',
      provider: 'NHS Website Content API',
      configured: nhsSet,
      status: nhsSet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['NHS_API_KEY'],
      missingEnvVars: nhsSet ? [] : ['NHS_API_KEY'],
      endpoint: 'GET /api/medical/nhs/conditions/:slug',
      notes: nhsSet
        ? 'Live NHS Website Content API active.'
        : 'Missing NHS_API_KEY; add NHS Digital subscription key to enable live NHS condition lookup.',
    },
    {
      id: 'google-gemini',
      service: 'AI Symptom Triage & Clinical Reasoning',
      provider: 'Google Gemini (@google/genai)',
      configured: geminiSet,
      status: geminiSet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['GEMINI_API_KEY'],
      missingEnvVars: geminiSet ? [] : ['GEMINI_API_KEY'],
      endpoint: 'POST /api/assistant/conversations/:id/messages',
      notes: geminiSet
        ? 'Live server-side Google Gemini clinical reasoning active.'
        : 'Set GEMINI_API_KEY in server secrets to enable live AI clinical reasoning.',
    },
    {
      id: 'brevo',
      service: 'Verification, Password Reset & Health Email Alerts',
      provider: 'Brevo Transactional Email API',
      configured: brevoSet,
      status: brevoSet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['BREVO_API_KEY', 'BREVO_SENDER_EMAIL'],
      missingEnvVars: brevoMissing,
      endpoint: 'POST /api/auth/password-reset/request',
      notes: brevoSet
        ? 'Live Brevo transactional email delivery active.'
        : 'Add BREVO_API_KEY and BREVO_SENDER_EMAIL to send live verification and reminder emails.',
    },
    {
      id: 'postgresql',
      service: 'Relational Health Records & Audit Database',
      provider: 'PostgreSQL (pg)',
      configured: pgSet,
      status: pgSet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['DATABASE_URL'],
      missingEnvVars: pgMissing,
      endpoint: 'GET /api/healthz',
      notes: pgSet
        ? 'Connected to PostgreSQL relational database.'
        : 'PostgreSQL schema ready with migrated records preserved; add DATABASE_URL or PG* credentials to connect external PostgreSQL.',
    },
    {
      id: 'cloudinary',
      service: 'Medical Document & Lab Image Storage',
      provider: 'Cloudinary',
      configured: cloudinarySet,
      status: cloudinarySet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
      missingEnvVars: cloudinaryMissing,
      endpoint: 'POST /api/documents',
      notes: cloudinarySet
        ? 'Signed Cloudinary authenticated medical storage active.'
        : 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET for remote Cloudinary asset storage.',
    },
    {
      id: 'paystack',
      service: 'Subscription Checkout & Webhook Verification',
      provider: 'Paystack',
      configured: paystackSet,
      status: paystackSet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['PAYSTACK_SECRET_KEY', 'PAYSTACK_PUBLIC_KEY'],
      missingEnvVars: getMissingPaystackEnvVars(),
      endpoint: 'POST /api/payments/webhook',
      notes: paystackSet
        ? getMissingPaystackEnvVars().length > 0
          ? 'PAYSTACK_SECRET_KEY active; add PAYSTACK_PUBLIC_KEY for Paystack Inline popup checkout (hosted redirect fallback available).'
          : 'Paystack Inline checkout, server verification, and x-paystack-signature HMAC-SHA512 validation active.'
        : 'Add PAYSTACK_SECRET_KEY and PAYSTACK_PUBLIC_KEY to enable live Paystack checkout and webhook verification.',
    },
    {
      id: 'google-cloud-vision',
      service: 'Lab Report & Prescription OCR Extraction',
      provider: 'Google Cloud Vision API',
      configured: visionSet,
      status: visionSet ? 'Active' : 'Not Configured',
      requiredEnvVars: ['GOOGLE_CLOUD_VISION_API_KEY'],
      missingEnvVars: visionSet ? [] : ['GOOGLE_CLOUD_VISION_API_KEY'],
      endpoint: 'POST /api/documents/:id/ocr',
      notes: visionSet
        ? 'Google Cloud Vision OCR active for scanned prescriptions and lab images.'
        : 'Add GOOGLE_CLOUD_VISION_API_KEY to enable OCR extraction on uploaded medical images.',
    },
    {
      id: 'firebase',
      service: 'Push Notifications (Firebase Cloud Messaging)',
      provider: 'Firebase Cloud Messaging (FCM)',
      configured: firebaseProjectConfig.fcmConfigured,
      status: firebaseProjectConfig.fcmConfigured ? 'Active' : 'Not Configured',
      requiredEnvVars: [],
      missingEnvVars: fcmMissing,
      endpoint: 'POST /api/notifications/device-tokens',
      notes: firebaseProjectConfig.fcmConfigured
        ? `Firebase Cloud Messaging active (${firebaseProjectConfig.projectId}). Firebase Auth & Storage are disabled (Vitecare backend + PostgreSQL + Brevo auth; Cloudinary storage).${
            fcmMissing.length > 0 ? ' Add FIREBASE_CLIENT_EMAIL & FIREBASE_PRIVATE_KEY for server-side FCM dispatch.' : ''
          }`
        : 'Firebase Cloud Messaging project configuration pending.',
    },
  ];
}

export async function probeApprovedIntegrations(store: VitecareStore) {
  const checks: Array<{ id: string; provider: string; status: 'operational' | 'needs-credentials' | 'error'; detail: string }> = [];

  // 1. OpenFDA
  try {
    const r = await fetch('https://api.fda.gov/drug/label.json?limit=1', {
      signal: AbortSignal.timeout(5000),
    });
    checks.push({
      id: 'openfda',
      provider: 'OpenFDA',
      status: r.ok ? 'operational' : 'error',
      detail: r.ok ? 'HTTP 200 live drug label endpoint' : `HTTP ${r.status}`,
    });
  } catch (e) {
    checks.push({
      id: 'openfda',
      provider: 'OpenFDA',
      status: 'error',
      detail: e instanceof Error ? e.message : 'Request failed',
    });
  }

  // 2. WHO
  try {
    const r = await fetch('https://ghoapi.azureedge.net/api/Indicator?$top=1', {
      signal: AbortSignal.timeout(5000),
    });
    checks.push({
      id: 'who',
      provider: 'WHO',
      status: r.ok ? 'operational' : 'error',
      detail: r.ok ? 'HTTP 200 live GHO indicator endpoint' : `HTTP ${r.status}`,
    });
  } catch (e) {
    checks.push({
      id: 'who',
      provider: 'WHO',
      status: 'error',
      detail: e instanceof Error ? e.message : 'Request failed',
    });
  }

  // 3. NHS
  if (!isRealEnv(process.env.NHS_API_KEY)) {
    checks.push({
      id: 'nhs',
      provider: 'NHS',
      status: 'needs-credentials',
      detail: 'Missing NHS_API_KEY',
    });
  } else {
    try {
      const r = await fetch(
        'https://int.api.service.nhs.uk/nhs-website-content/conditions/fever-in-adults',
        { headers: { apikey: process.env.NHS_API_KEY!.trim() }, signal: AbortSignal.timeout(5000) }
      );
      checks.push({
        id: 'nhs',
        provider: 'NHS',
        status: r.ok ? 'operational' : 'error',
        detail: `HTTP ${r.status}`,
      });
    } catch (e) {
      checks.push({
        id: 'nhs',
        provider: 'NHS',
        status: 'error',
        detail: e instanceof Error ? e.message : 'Request failed',
      });
    }
  }

  // 4. Google Gemini
  checks.push({
    id: 'google-gemini',
    provider: 'Google Gemini',
    status: isRealEnv(process.env.GEMINI_API_KEY, ['MY_GEMINI_API_KEY']) ? 'operational' : 'needs-credentials',
    detail: isRealEnv(process.env.GEMINI_API_KEY, ['MY_GEMINI_API_KEY'])
      ? 'GEMINI_API_KEY configured for @google/genai'
      : 'Missing GEMINI_API_KEY',
  });

  // 5. Brevo
  checks.push({
    id: 'brevo',
    provider: 'Brevo',
    status: isBrevoConfigured() ? 'operational' : 'needs-credentials',
    detail: isBrevoConfigured() ? 'Brevo API key and sender configured' : 'Missing BREVO_API_KEY / BREVO_SENDER_EMAIL',
  });

  // 6. PostgreSQL
  if (isPostgresConfigured()) {
    try {
      const h = await store.healthCheck();
      checks.push({
        id: 'postgresql',
        provider: 'PostgreSQL',
        status: h.ok ? 'operational' : 'error',
        detail: `Connected (${h.engine})`,
      });
    } catch (e) {
      checks.push({
        id: 'postgresql',
        provider: 'PostgreSQL',
        status: 'error',
        detail: e instanceof Error ? e.message : 'Connection failed',
      });
    }
  } else {
    checks.push({
      id: 'postgresql',
      provider: 'PostgreSQL',
      status: 'needs-credentials',
      detail: 'Missing DATABASE_URL / PGHOST (migrated records preserved in snapshot store)',
    });
  }

  // 7. Cloudinary
  checks.push({
    id: 'cloudinary',
    provider: 'Cloudinary',
    status: isCloudinaryConfigured() ? 'operational' : 'needs-credentials',
    detail: isCloudinaryConfigured()
      ? 'Cloudinary signed upload configured'
      : 'Missing CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET',
  });

  // 8. Paystack
  checks.push({
    id: 'paystack',
    provider: 'Paystack',
    status: isPaystackConfigured() ? 'operational' : 'needs-credentials',
    detail: isPaystackConfigured()
      ? getMissingPaystackEnvVars().length === 0
        ? 'PAYSTACK_SECRET_KEY and PAYSTACK_PUBLIC_KEY configured'
        : `PAYSTACK_SECRET_KEY configured (missing ${getMissingPaystackEnvVars().join(', ')} for inline popup)`
      : `Missing ${getMissingPaystackEnvVars().join(', ')}`,
  });

  // 9. Google Cloud Vision
  checks.push({
    id: 'google-cloud-vision',
    provider: 'Google Cloud Vision',
    status: isGoogleVisionConfigured() ? 'operational' : 'needs-credentials',
    detail: isGoogleVisionConfigured()
      ? 'GOOGLE_CLOUD_VISION_API_KEY configured'
      : 'Missing GOOGLE_CLOUD_VISION_API_KEY',
  });

  // 10. Firebase Cloud Messaging (FCM)
  checks.push({
    id: 'firebase',
    provider: 'Firebase Cloud Messaging (FCM)',
    status: firebaseProjectConfig.fcmConfigured ? 'operational' : 'needs-credentials',
    detail: firebaseProjectConfig.fcmConfigured
      ? `FCM enabled for project ${firebaseProjectConfig.projectId} (Auth & Storage disabled)`
      : 'Missing Firebase messagingSenderId / project configuration',
  });

  return checks;
}
