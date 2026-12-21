import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { VitecareStore } from './db/store.ts';
import type { AuthenticatedRequest } from './types.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createHealthRouter } from './routes/health.ts';
import { createWomensHealthRouter } from './routes/womensHealth.ts';
import { createAssistantRouter } from './routes/assistant.ts';
import { createDocumentsRouter } from './routes/documents.ts';
import { createCareRouter } from './routes/care.ts';
import { createNotificationsRouter } from './routes/notifications.ts';
import { createPaymentsRouter } from './routes/payments.ts';
import { createFamilyRouter } from './routes/family.ts';
import { createAdminRouter } from './routes/admin.ts';
import { createMedicalRouter } from './routes/medical.ts';
import { createLocationsRouter } from './routes/locations.ts';

const STATIC_ALLOWED_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'https://vitacare-zcob.onrender.com',
]);

function isOriginAllowed(origin: string): boolean {
  if (STATIC_ALLOWED_ORIGINS.has(origin)) {
    return true;
  }

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      if (new URL(appUrl).origin === origin) {
        return true;
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const extraOrigins = process.env.CORS_ALLOWED_ORIGINS?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extraOrigins?.includes(origin)) {
    return true;
  }

  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }

  if (/^https:\/\/[a-z0-9-]+\.(aistudio\.google\.com|run\.app|web\.app|onrender\.com)$/i.test(origin)) {
    return true;
  }

  return false;
}

export function createApiApp(options: { store: VitecareStore }): express.Express {
  const app = express();

  app.set('trust proxy', 1);

  // Baseline security headers & CORS for Capacitor Android WebView + Web origins
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.length > 0) {
      res.setHeader('Vary', 'Origin');
      if (isOriginAllowed(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Admin-Authorization, X-Requested-With'
        );
        res.setHeader('Access-Control-Max-Age', '86400');
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  // Capture raw body on Paystack webhook so HMAC-SHA512 signature verifies against exact bytes
  app.use(
    express.json({
      limit: '14mb',
      verify: (req: Request, _res: Response, buf: Buffer) => {
        if (req.originalUrl.startsWith('/api/payments/webhook')) {
          (req as AuthenticatedRequest).rawBody = buf;
        }
      },
    })
  );

  app.use('/api/auth', createAuthRouter(options.store));
  app.use('/api/health', createHealthRouter(options.store));
  app.use('/api/womens-health', createWomensHealthRouter(options.store));
  app.use('/api/assistant', createAssistantRouter(options.store));
  app.use('/api/documents', createDocumentsRouter(options.store));
  app.use('/api/care', createCareRouter(options.store));
  app.use('/api/notifications', createNotificationsRouter(options.store));
  app.use('/api/medical', createMedicalRouter(options.store));
  app.use('/api/locations', createLocationsRouter(options.store));
  app.use('/api', createPaymentsRouter(options.store));
  app.use('/api/family', createFamilyRouter(options.store));
  app.use('/api', createAdminRouter(options.store));

  // Unmatched /api/* JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  // Centralized error handler without leaking internal stack traces
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status || 500;
    if (status >= 500) {
      console.error('Server error:', err.message);
    }
    const safeMessage =
      status < 500 ? err.message : 'An unexpected server error occurred. Please try again.';
    res.status(status).json({ ok: false, error: safeMessage });
  });

  return app;
}
