import type { NextFunction, Request, Response } from 'express';
import type { StoredUserRecord, VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest, AuthenticatedUser } from '../types.ts';
import { sha256Hex } from '../utils/crypto.ts';
import { logSecurityEvent } from '../utils/audit.ts';

export const SESSION_COOKIE_NAME = 'vc_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function toAuthenticatedUser(record: StoredUserRecord): AuthenticatedUser {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    emailVerified: record.emailVerified,
    status: record.status,
    age: record.age,
    bloodType: record.bloodType,
    heightCm: record.heightCm,
    weightKg: record.weightKg,
    emergencyContactName: record.emergencyContactName,
    emergencyContactPhone: record.emergencyContactPhone,
    locationState: record.locationState || '',
    locationLga: record.locationLga || '',
    locationCommunity: record.locationCommunity || '',
    planTier: record.planTier,
    consents: record.consents,
    notifications: record.notifications,
    privacy: record.privacy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

export function extractRequestToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length).trim();
    if (token) return token;
  }
  return parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: Boolean(isHttps),
    partitioned: Boolean(isHttps),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: Boolean(isHttps),
    partitioned: Boolean(isHttps),
    path: '/',
  });
}

export function requireAuth(store: VitecareStore) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractRequestToken(req);
      if (!token) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }

      const tokenHash = sha256Hex(token);
      const joined = await store.getSessionAndUserByTokenHash(tokenHash);
      const session = joined?.session ?? null;

      if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
        await logSecurityEvent(store, {
          eventType: 'auth_session_rejected',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(401).json({ ok: false, error: 'Session is invalid or expired.' });
        return;
      }

      const userRecord = joined?.user ?? null;
      if (!userRecord || userRecord.status !== 'active') {
        await logSecurityEvent(store, {
          userId: session.userId,
          eventType: 'auth_inactive_account',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({ ok: false, error: 'Account is inactive or unavailable.' });
        return;
      }

      if (!userRecord.emailVerified) {
        await logSecurityEvent(store, {
          userId: userRecord.id,
          eventType: 'auth_unverified_account_blocked',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({
          ok: false,
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Please verify your email address before accessing your Vitecare account.',
        });
        return;
      }

      req.user = toAuthenticatedUser(userRecord);
      req.sessionId = session.id;
      next();
    } catch (err) {
      next(err);
    }
  };
}
