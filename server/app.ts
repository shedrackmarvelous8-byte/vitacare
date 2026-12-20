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

export function createApiApp(options: { store: VitecareStore }): express.Express {
  const app = express();

  app.set('trust proxy', 1);

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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
