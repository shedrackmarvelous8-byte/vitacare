import type { NextFunction, Request, Response } from 'express';
import type { AdminRole, StoredAdminUser, VitecareStore } from '../db/store.ts';
import type { AuthenticatedAdmin, AuthenticatedRequest } from '../types.ts';
import { sha256Hex } from '../utils/crypto.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { parseCookieValue } from './auth.ts';

export const ADMIN_SESSION_COOKIE_NAME = 'vc_admin_session';
export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function toAuthenticatedAdmin(record: StoredAdminUser): AuthenticatedAdmin {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role,
    status: record.status,
    lastLoginAt: record.lastLoginAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function extractAdminRequestToken(req: Request): string | null {
  const customHeader = req.headers['x-admin-authorization'];
  if (typeof customHeader === 'string' && customHeader.startsWith('Bearer ')) {
    const token = customHeader.slice('Bearer '.length).trim();
    if (token) return token;
  }
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length).trim();
    if (token) return token;
  }
  return parseCookieValue(req.headers.cookie, ADMIN_SESSION_COOKIE_NAME);
}

export function setAdminSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.cookie(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: Boolean(isHttps),
    partitioned: Boolean(isHttps),
    maxAge: ADMIN_SESSION_TTL_MS,
    path: '/',
  });
}

export function clearAdminSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  res.clearCookie(ADMIN_SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: Boolean(isHttps),
    partitioned: Boolean(isHttps),
    path: '/',
  });
}

export function requireAdminAuth(store: VitecareStore) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractAdminRequestToken(req);
      if (!token) {
        res.status(401).json({ ok: false, error: 'Administrator authentication required.' });
        return;
      }

      const tokenHash = sha256Hex(token);
      const session = await store.getAdminSessionByTokenHash(tokenHash);

      if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
        await logSecurityEvent(store, {
          eventType: 'admin_session_rejected',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(401).json({ ok: false, error: 'Admin session is invalid or expired.' });
        return;
      }

      const adminRecord = await store.findAdminById(session.adminId);
      if (!adminRecord || adminRecord.status !== 'active') {
        await logSecurityEvent(store, {
          userId: session.adminId,
          eventType: 'admin_inactive_blocked',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({ ok: false, error: 'Administrator account is suspended or unavailable.' });
        return;
      }

      req.admin = toAuthenticatedAdmin(adminRecord);
      req.adminSessionId = session.id;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAdminRole(store: VitecareStore, allowedRoles: AdminRole[]) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const admin = req.admin;
    if (!admin) {
      res.status(401).json({ ok: false, error: 'Administrator authentication required.' });
      return;
    }
    if (!allowedRoles.includes(admin.role)) {
      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_rbac_denied',
        resourceType: 'admin_endpoint',
        resourceId: req.path,
        outcome: 'denied',
        ipAddress: req.ip,
        details: { role: admin.role, requiredRoles: allowedRoles },
      });
      res.status(403).json({
        ok: false,
        code: 'INSUFFICIENT_ADMIN_ROLE',
        error: `Access denied for role "${admin.role}". Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
