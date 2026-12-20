import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const emailPart =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const key = `${options.keyPrefix}:${req.ip || 'unknown'}:${emailPart}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retrySeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySeconds));
      res.status(429).json({
        ok: false,
        error: 'Too many attempts. Please wait a moment before trying again.',
        retryAfterSeconds: retrySeconds,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}
