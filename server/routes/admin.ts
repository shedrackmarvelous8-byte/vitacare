import { Router } from 'express';
import type { AdminRole, VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest, StoredHealthcareFacility, StoredFacilityOutreachLog, StoredFacilityStatusAudit, FacilityDetailedCategory, FacilityVerificationStatus, FacilityPartnershipStatus, FacilityRecruitmentStatus } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  ADMIN_SESSION_TTL_MS,
  clearAdminSessionCookie,
  extractAdminRequestToken,
  requireAdminAuth,
  requireAdminRole,
  setAdminSessionCookie,
  toAuthenticatedAdmin,
} from '../middleware/adminAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { getIntegrationReadiness, probeApprovedIntegrations } from '../services/integrations.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { generateOpaqueToken, hashPassword, newId, sha256Hex, verifyPassword } from '../utils/crypto.ts';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidAdminRole(role: unknown): role is AdminRole {
  return role === 'super_admin' || role === 'admin' || role === 'support_staff';
}

export function createAdminRouter(store: VitecareStore): Router {
  const router = Router();
  const adminLoginRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    keyPrefix: 'admin-auth',
  });

  // --- Existing public health & readiness endpoints ---
  router.get('/healthz', async (_req, res) => {
    try {
      const check = await store.healthCheck();
      res.json({
        ok: check.ok,
        service: 'vitecare-backend',
        database: check.engine,
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(500).json({ ok: false, database: 'error' });
    }
  });

  router.get('/integrations/status', (_req, res) => {
    res.json({
      ok: true,
      integrations: getIntegrationReadiness(),
    });
  });

  router.get('/integrations/test', asyncRoute(async (_req, res) => {
    const checks = await probeApprovedIntegrations(store);
    res.json({
      ok: true,
      testedAt: new Date().toISOString(),
      checks,
    });
  }));

  router.get('/audit/recent', requireAuth(store), asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const logs = await store.getRecentAuditLogs(user.id);
    res.json({
      ok: true,
      events: logs.map((l) => ({
        id: l.id,
        eventType: l.eventType,
        resourceType: l.resourceType,
        outcome: l.outcome,
        createdAt: l.createdAt,
      })),
    });
  }));

  // --- Dedicated Admin Authentication (Zero hardcoded credentials, no public registration) ---
  const MAX_BOOTSTRAP_ADMINS = 2;

  router.get('/admin/auth/status', asyncRoute(async (req, res) => {
    const adminCount = await store.countAdmins();
    const remainingBootstrapSlots = Math.max(0, MAX_BOOTSTRAP_ADMINS - adminCount);
    let authenticated = false;
    let adminProfile = null;
    const token = extractAdminRequestToken(req);
    if (token) {
      const ses = await store.getAdminSessionByTokenHash(sha256Hex(token));
      if (ses && !ses.revokedAt && Date.parse(ses.expiresAt) > Date.now()) {
        const adm = await store.findAdminById(ses.adminId);
        if (adm && adm.status === 'active') {
          authenticated = true;
          adminProfile = toAuthenticatedAdmin(adm);
        }
      }
    }
    res.json({
      ok: true,
      authenticated,
      admin: adminProfile,
      bootstrapRequired: adminCount === 0,
      extraAccountAvailable: adminCount === 1,
      remainingBootstrapSlots,
      bootstrapSecretRequired: Boolean(process.env.ADMIN_BOOTSTRAP_SECRET?.trim()),
    });
  }));

  // Initial Super Admin setup + 1 allowed extra admin slot (locks permanently once 2 admins exist)
  router.post('/admin/auth/bootstrap', adminLoginRateLimit, asyncRoute(async (req, res) => {
    const existingCount = await store.countAdmins();
    if (existingCount >= MAX_BOOTSTRAP_ADMINS) {
      await logSecurityEvent(store, {
        eventType: 'admin_bootstrap_blocked_already_initialized',
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({
        ok: false,
        error: 'Administrator initialization is permanently locked. Please sign in or ask a Super Admin to add your account.',
      });
      return;
    }

    const configuredSecret = process.env.ADMIN_BOOTSTRAP_SECRET?.trim();
    if (configuredSecret) {
      const providedSecret = typeof req.body?.bootstrapSecret === 'string' ? req.body.bootstrapSecret.trim() : '';
      if (providedSecret !== configuredSecret) {
        await logSecurityEvent(store, {
          eventType: 'admin_bootstrap_invalid_secret',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({ ok: false, error: 'Invalid admin bootstrap secret.' });
        return;
      }
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 100) {
      res.status(400).json({ ok: false, error: 'Administrator name must be between 2 and 100 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Please enter a valid administrator email address.' });
      return;
    }
    if (password.length < 10 || password.length > 128) {
      res.status(400).json({ ok: false, error: 'Super Admin password must be at least 10 characters.' });
      return;
    }

    const duplicate = await store.findAdminByEmail(email);
    if (duplicate) {
      res.status(409).json({ ok: false, error: 'An administrator with this email already exists.' });
      return;
    }

    const now = new Date().toISOString();
    const adminId = newId('adm');
    const passwordHash = await hashPassword(password);

    // Double-check race guard right before insert
    if ((await store.countAdmins()) >= MAX_BOOTSTRAP_ADMINS) {
      res.status(403).json({ ok: false, error: 'Administrator initialization is permanently locked.' });
      return;
    }

    const adminRecord = {
      id: adminId,
      name,
      email,
      passwordHash,
      role: 'super_admin' as const,
      status: 'active' as const,
      createdBy: 'first-run-bootstrap',
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    };

    await store.createAdmin(adminRecord);

    const sessionToken = generateOpaqueToken(32);
    await store.createAdminSession({
      id: newId('ases'),
      adminId,
      tokenHash: sha256Hex(sessionToken),
      expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_MS).toISOString(),
      revokedAt: null,
      ipAddress: req.ip || null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      createdAt: now,
    });

    setAdminSessionCookie(req, res, sessionToken);
    await logSecurityEvent(store, {
      userId: adminId,
      eventType: 'admin_bootstrap_super_admin',
      resourceType: 'admin_user',
      resourceId: adminId,
      outcome: 'allowed',
      ipAddress: req.ip,
      details: { email },
    });

    res.status(201).json({
      ok: true,
      admin: toAuthenticatedAdmin(adminRecord),
      adminSessionToken: sessionToken,
    });
  }));

  router.post('/admin/auth/login', adminLoginRateLimit, asyncRoute(async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ ok: false, error: 'Administrator email and password are required.' });
      return;
    }

    const adminRecord = await store.findAdminByEmail(email);
    if (!adminRecord || !(await verifyPassword(password, adminRecord.passwordHash))) {
      await logSecurityEvent(store, {
        userId: adminRecord?.id || null,
        eventType: 'admin_login_failed',
        outcome: 'denied',
        ipAddress: req.ip,
        details: { email },
      });
      res.status(401).json({ ok: false, error: 'Invalid administrator credentials.' });
      return;
    }

    if (adminRecord.status !== 'active') {
      await logSecurityEvent(store, {
        userId: adminRecord.id,
        eventType: 'admin_login_suspended_blocked',
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({ ok: false, error: 'This administrator account has been suspended.' });
      return;
    }

    const now = new Date().toISOString();
    const updated = (await store.updateAdmin(adminRecord.id, { lastLoginAt: now, updatedAt: now })) || adminRecord;
    const sessionToken = generateOpaqueToken(32);

    await store.createAdminSession({
      id: newId('ases'),
      adminId: adminRecord.id,
      tokenHash: sha256Hex(sessionToken),
      expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_MS).toISOString(),
      revokedAt: null,
      ipAddress: req.ip || null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      createdAt: now,
    });

    setAdminSessionCookie(req, res, sessionToken);
    await logSecurityEvent(store, {
      userId: adminRecord.id,
      eventType: 'admin_login_success',
      resourceType: 'admin_user',
      resourceId: adminRecord.id,
      outcome: 'allowed',
      ipAddress: req.ip,
      details: { role: adminRecord.role },
    });

    res.json({
      ok: true,
      admin: toAuthenticatedAdmin(updated),
      adminSessionToken: sessionToken,
    });
  }));

  router.post('/admin/auth/logout', asyncRoute(async (req, res) => {
    const token = extractAdminRequestToken(req);
    if (token) {
      const session = await store.getAdminSessionByTokenHash(sha256Hex(token));
      if (session && !session.revokedAt) {
        await store.revokeAdminSession(session.id, new Date().toISOString());
        await logSecurityEvent(store, {
          userId: session.adminId,
          eventType: 'admin_logout',
          outcome: 'allowed',
          ipAddress: req.ip,
        });
      }
    }
    clearAdminSessionCookie(req, res);
    res.json({ ok: true });
  }));

  router.get('/admin/auth/me', requireAdminAuth(store), (req: AuthenticatedRequest, res) => {
    res.json({ ok: true, admin: req.admin });
  });

  // --- Protected Admin Dashboard Endpoints ---
  const ALL_ADMIN_ROLES: AdminRole[] = ['super_admin', 'admin', 'support_staff'];
  const MANAGE_ROLES: AdminRole[] = ['super_admin', 'admin'];
  const SUPER_ADMIN_ONLY: AdminRole[] = ['super_admin'];

  // 1. Overview & real statistics
  router.get(
    '/admin/overview',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (_req, res) => {
      const [stats, settings] = await Promise.all([
        store.getAdminOverviewStats(),
        store.getSystemSettings(),
      ]);
      res.json({
        ok: true,
        stats,
        databaseEngine: store.backendType,
        maintenanceMode: settings.maintenanceMode,
      });
    })
  );

  // 2. User management
  router.get(
    '/admin/users',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const planTier = typeof req.query.planTier === 'string' ? req.query.planTier : undefined;
      const role = typeof req.query.role === 'string' ? req.query.role : undefined;
      const page = req.query.page ? Number(req.query.page) : 1;
      const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 20;

      const result = await store.listAllUsers({ q, status, planTier, role, page, pageSize });
      res.json({
        ok: true,
        users: result.users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          emailVerified: u.emailVerified,
          status: u.status,
          role: u.role,
          adminRole: u.adminRole,
          planTier: u.planTier,
          subscriptionStatus: u.subscriptionStatus,
          subscriptionPeriodEnd: u.subscriptionPeriodEnd,
          age: u.age,
          bloodType: u.bloodType,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
        })),
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        totalPages: result.totalPages,
      });
    })
  );

  router.get(
    '/admin/users/:userId',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const userId = String(req.params.userId || '');
      const detail = await store.getAdminUserDetail(userId);
      if (!detail) {
        res.status(404).json({ ok: false, error: 'User not found.' });
        return;
      }

      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_user_inspected',
        resourceType: 'user',
        resourceId: userId,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { adminRole: admin.role },
      });

      const u = detail.user;
      res.json({
        ok: true,
        user: {
          id: u.id,
          name: u.name,
          email: u.email,
          emailVerified: u.emailVerified,
          status: u.status,
          role: u.role,
          adminRole: u.adminRole,
          planTier: u.planTier,
          subscriptionStatus: u.subscriptionStatus,
          subscriptionPeriodEnd: u.subscriptionPeriodEnd,
          age: u.age,
          bloodType: u.bloodType,
          heightCm: u.heightCm,
          weightKg: u.weightKg,
          consents: u.consents,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
        },
        adminAccount: detail.adminAccount,
        subscription: detail.subscription,
        payments: detail.payments.map((p) => ({
          id: p.id,
          paymentReference: p.paymentReference,
          provider: p.provider,
          eventType: p.eventType,
          planTier: p.planTier,
          amountMinor: p.amountMinor,
          currency: p.currency,
          status: p.status,
          verifiedAt: p.verifiedAt,
          createdAt: p.createdAt,
        })),
        activity: detail.activity,
        recentAuditLogs: detail.recentAuditLogs,
      });
    })
  );

  router.patch(
    '/admin/users/:userId',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const userId = String(req.params.userId || '');
      const status = req.body?.status;
      const planTier = req.body?.planTier;
      const emailVerified = req.body?.emailVerified;

      const patch: {
        status?: 'active' | 'suspended';
        planTier?: 'free' | 'individual-premium' | 'family-premium';
        emailVerified?: boolean;
      } = {};

      if (status !== undefined) {
        if (status !== 'active' && status !== 'suspended') {
          res.status(400).json({ ok: false, error: 'Status must be "active" or "suspended".' });
          return;
        }
        patch.status = status;
      }

      if (planTier !== undefined) {
        if (planTier !== 'free' && planTier !== 'individual-premium' && planTier !== 'family-premium') {
          res.status(400).json({ ok: false, error: 'Invalid planTier.' });
          return;
        }
        patch.planTier = planTier;
      }

      if (emailVerified !== undefined) {
        patch.emailVerified = Boolean(emailVerified);
      }

      const updated = await store.adminUpdateUser(userId, patch);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'User not found.' });
        return;
      }

      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_user_updated',
        resourceType: 'user',
        resourceId: userId,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { patch, adminRole: admin.role },
      });

      res.json({
        ok: true,
        user: {
          id: updated.id,
          name: updated.name,
          email: updated.email,
          emailVerified: updated.emailVerified,
          status: updated.status,
          role: updated.role,
          adminRole: updated.adminRole,
          planTier: updated.planTier,
          subscriptionStatus: updated.subscriptionStatus,
          subscriptionPeriodEnd: updated.subscriptionPeriodEnd,
          age: updated.age,
          bloodType: updated.bloodType,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        },
      });
    })
  );

  // 3. Subscription & payment management
  router.get(
    '/admin/subscriptions',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (_req, res) => {
      const [subscriptions, payments] = await Promise.all([
        store.listAllSubscriptions(),
        store.listAllPayments(),
      ]);
      res.json({ ok: true, subscriptions, payments });
    })
  );

  router.patch(
    '/admin/subscriptions/:userId',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const userId = String(req.params.userId || '');
      const planTier = req.body?.planTier;
      const status = req.body?.status;

      if (planTier !== 'free' && planTier !== 'individual-premium' && planTier !== 'family-premium') {
        res.status(400).json({ ok: false, error: 'Invalid planTier.' });
        return;
      }
      if (
        status !== 'inactive' &&
        status !== 'pending_verification' &&
        status !== 'active' &&
        status !== 'past_due' &&
        status !== 'cancelled'
      ) {
        res.status(400).json({ ok: false, error: 'Invalid subscription status.' });
        return;
      }

      const periodEnd =
        status === 'active'
          ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
          : null;

      const updated = await store.adminUpdateSubscription(userId, {
        planTier,
        status,
        currentPeriodEnd: periodEnd,
      });

      if (!updated) {
        res.status(404).json({ ok: false, error: 'Target user not found.' });
        return;
      }

      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_subscription_updated',
        resourceType: 'subscription',
        resourceId: userId,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { planTier, status },
      });

      res.json({ ok: true, subscription: updated });
    })
  );

  // 4. Health-content management
  router.get(
    '/admin/content',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (_req, res) => {
      const items = await store.listHealthContent(false);
      res.json({ ok: true, items });
    })
  );

  router.post(
    '/admin/content',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
      const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
      const kicker = typeof req.body?.kicker === 'string' && req.body.kicker.trim() ? req.body.kicker.trim() : category;
      const assetId = typeof req.body?.assetId === 'string' && req.body.assetId.trim() ? req.body.assetId.trim() : 'organ_heart';
      const targetTab =
        req.body?.targetTab === 'assistant' ||
        req.body?.targetTab === 'care' ||
        req.body?.targetTab === 'home'
          ? req.body.targetTab
          : 'health';
      const published = req.body?.published === undefined ? true : Boolean(req.body.published);

      if (title.length < 3 || !category || summary.length < 10) {
        res.status(400).json({
          ok: false,
          error: 'Title (min 3 chars), category, and summary (min 10 chars) are required.',
        });
        return;
      }

      const now = new Date().toISOString();
      const item = {
        id: newId('hc'),
        title: title.slice(0, 140),
        kicker: kicker.slice(0, 60),
        category: category.slice(0, 60),
        summary: summary.slice(0, 400),
        body: body.slice(0, 4000),
        assetId,
        targetTab: targetTab as 'home' | 'assistant' | 'health' | 'care',
        published,
        authorAdminId: admin.id,
        createdAt: now,
        updatedAt: now,
      };

      await store.upsertHealthContent(item);
      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_content_created',
        resourceType: 'health_content',
        resourceId: item.id,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { title: item.title, published: item.published },
      });

      res.status(201).json({ ok: true, item });
    })
  );

  router.put(
    '/admin/content/:id',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const id = String(req.params.id || '');
      const existingList = await store.listHealthContent(false);
      const existing = existingList.find((c) => c.id === id);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Health content item not found.' });
        return;
      }

      const next = {
        ...existing,
        title: typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 140) : existing.title,
        kicker: typeof req.body?.kicker === 'string' && req.body.kicker.trim() ? req.body.kicker.trim().slice(0, 60) : existing.kicker,
        category: typeof req.body?.category === 'string' && req.body.category.trim() ? req.body.category.trim().slice(0, 60) : existing.category,
        summary: typeof req.body?.summary === 'string' && req.body.summary.trim() ? req.body.summary.trim().slice(0, 400) : existing.summary,
        body: typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : existing.body,
        assetId: typeof req.body?.assetId === 'string' && req.body.assetId.trim() ? req.body.assetId.trim() : existing.assetId,
        published: typeof req.body?.published === 'boolean' ? req.body.published : existing.published,
        updatedAt: new Date().toISOString(),
      };

      await store.upsertHealthContent(next);
      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_content_updated',
        resourceType: 'health_content',
        resourceId: id,
        outcome: 'allowed',
        ipAddress: req.ip,
      });

      res.json({ ok: true, item: next });
    })
  );

  router.delete(
    '/admin/content/:id',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const id = String(req.params.id || '');
      const deleted = await store.deleteHealthContent(id);
      if (!deleted) {
        res.status(404).json({ ok: false, error: 'Health content item not found.' });
        return;
      }

      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_content_deleted',
        resourceType: 'health_content',
        resourceId: id,
        outcome: 'allowed',
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  // 5. System and integration monitoring
  router.get(
    '/admin/integrations',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (_req, res) => {
      const dbCheck = await store.healthCheck();
      res.json({
        ok: true,
        database: dbCheck,
        integrations: getIntegrationReadiness(),
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
      });
    })
  );

  router.post(
    '/admin/integrations/probe',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const admin = req.admin!;
      const checks = await probeApprovedIntegrations(store);
      await logSecurityEvent(store, {
        userId: admin.id,
        eventType: 'admin_integration_probe',
        outcome: 'allowed',
        ipAddress: req.ip,
      });
      res.json({ ok: true, testedAt: new Date().toISOString(), checks });
    })
  );

  // 6. Administrator management (Viewable by admin/super_admin, mutable ONLY by super_admin)
  router.get(
    '/admin/admins',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute(async (_req, res) => {
      const admins = await store.listAdmins();
      res.json({
        ok: true,
        admins: admins.map(toAuthenticatedAdmin),
      });
    })
  );

  router.post(
    '/admin/admins',
    requireAdminAuth(store),
    requireAdminRole(store, SUPER_ADMIN_ONLY),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const role = req.body?.role;

      if (name.length < 2 || name.length > 100) {
        res.status(400).json({ ok: false, error: 'Name must be between 2 and 100 characters.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ ok: false, error: 'Valid email is required.' });
        return;
      }
      if (password.length < 10 || password.length > 128) {
        res.status(400).json({ ok: false, error: 'Password must be at least 10 characters.' });
        return;
      }
      if (!isValidAdminRole(role)) {
        res.status(400).json({ ok: false, error: 'Role must be super_admin, admin, or support_staff.' });
        return;
      }

      const existing = await store.findAdminByEmail(email);
      if (existing) {
        res.status(409).json({ ok: false, error: 'An administrator with this email already exists.' });
        return;
      }

      const now = new Date().toISOString();
      const record = {
        id: newId('adm'),
        name,
        email,
        passwordHash: await hashPassword(password),
        role,
        status: 'active' as const,
        createdBy: actor.id,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await store.createAdmin(record);

      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_account_created',
        resourceType: 'admin_user',
        resourceId: record.id,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { role, email },
      });

      res.status(201).json({ ok: true, admin: toAuthenticatedAdmin(record) });
    })
  );

  router.patch(
    '/admin/admins/:adminId',
    requireAdminAuth(store),
    requireAdminRole(store, SUPER_ADMIN_ONLY),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const adminId = String(req.params.adminId || '');
      const target = await store.findAdminById(adminId);
      if (!target) {
        res.status(404).json({ ok: false, error: 'Administrator account not found.' });
        return;
      }

      if (adminId === actor.id && (req.body?.status === 'suspended' || (req.body?.role && req.body.role !== 'super_admin'))) {
        res.status(400).json({
          ok: false,
          error: 'You cannot suspend yourself or downgrade your own Super Admin role.',
        });
        return;
      }

      const patch: { role?: AdminRole; status?: 'active' | 'suspended'; updatedAt: string } = {
        updatedAt: new Date().toISOString(),
      };
      if (req.body?.role !== undefined) {
        if (!isValidAdminRole(req.body.role)) {
          res.status(400).json({ ok: false, error: 'Invalid administrator role.' });
          return;
        }
        patch.role = req.body.role;
      }
      if (req.body?.status !== undefined) {
        if (req.body.status !== 'active' && req.body.status !== 'suspended') {
          res.status(400).json({ ok: false, error: 'Status must be active or suspended.' });
          return;
        }
        patch.status = req.body.status;
      }

      const updated = await store.updateAdmin(adminId, patch);
      if (patch.status === 'suspended') {
        await store.revokeAllAdminSessions(adminId, patch.updatedAt);
      }

      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_account_updated',
        resourceType: 'admin_user',
        resourceId: adminId,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { patch },
      });

      res.json({ ok: true, admin: updated ? toAuthenticatedAdmin(updated) : null });
    })
  );

  // 7. Audit logs
  router.get(
    '/admin/audit-logs',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (req, res) => {
      const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const logs = await store.listAuditLogs({ outcome, q, limit });
      res.json({ ok: true, logs });
    })
  );

  // 8. Admin settings
  router.get(
    '/admin/settings',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (_req, res) => {
      const settings = await store.getSystemSettings();
      res.json({ ok: true, settings });
    })
  );

  router.put(
    '/admin/settings',
    requireAdminAuth(store),
    requireAdminRole(store, SUPER_ADMIN_ONLY),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const body = req.body || {};
      const patch: Record<string, unknown> = {};

      if (typeof body.maintenanceMode === 'boolean') patch.maintenanceMode = body.maintenanceMode;
      if (typeof body.allowNewRegistrations === 'boolean') patch.allowNewRegistrations = body.allowNewRegistrations;
      if (typeof body.aiAssistantEnabled === 'boolean') patch.aiAssistantEnabled = body.aiAssistantEnabled;
      if (typeof body.freeDocumentAnalysisLimit === 'number' && body.freeDocumentAnalysisLimit >= 0 && body.freeDocumentAnalysisLimit <= 100) {
        patch.freeDocumentAnalysisLimit = Math.round(body.freeDocumentAnalysisLimit);
      }
      if (typeof body.freeFamilyMemberLimit === 'number' && body.freeFamilyMemberLimit >= 1 && body.freeFamilyMemberLimit <= 20) {
        patch.freeFamilyMemberLimit = Math.round(body.freeFamilyMemberLimit);
      }
      if (typeof body.individualPremiumMonthlyNgn === 'number' && body.individualPremiumMonthlyNgn >= 500 && body.individualPremiumMonthlyNgn <= 1_000_000) {
        patch.individualPremiumMonthlyNgn = Math.round(body.individualPremiumMonthlyNgn);
      }
      if (body.familyPremiumMonthlyNgn === null || (typeof body.familyPremiumMonthlyNgn === 'number' && body.familyPremiumMonthlyNgn >= 500)) {
        patch.familyPremiumMonthlyNgn = body.familyPremiumMonthlyNgn === null ? null : Math.round(body.familyPremiumMonthlyNgn);
      }
      if (body.familyPremiumMemberLimit === null || (typeof body.familyPremiumMemberLimit === 'number' && body.familyPremiumMemberLimit >= 2)) {
        patch.familyPremiumMemberLimit = body.familyPremiumMemberLimit === null ? null : Math.round(body.familyPremiumMemberLimit);
      }
      if (typeof body.adminBannerNotice === 'string') {
        patch.adminBannerNotice = body.adminBannerNotice.trim().slice(0, 300);
      }

      const settings = await store.updateSystemSettings(patch, actor.id);
      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_settings_updated',
        resourceType: 'system_settings',
        resourceId: 'platform_config',
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { updatedKeys: Object.keys(patch) },
      });

      res.json({ ok: true, settings });
    })
  );

  // 9. Healthcare Facilities & Partnerships Management
  router.get(
    '/admin/facilities',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const state = typeof req.query.state === 'string' ? req.query.state : undefined;
      const lga = typeof req.query.lga === 'string' ? req.query.lga : undefined;
      const community = typeof req.query.community === 'string' ? req.query.community : undefined;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const verificationStatus = typeof req.query.verificationStatus === 'string' ? (req.query.verificationStatus as FacilityVerificationStatus) : undefined;
      const partnershipStatus = typeof req.query.partnershipStatus === 'string' ? (req.query.partnershipStatus as FacilityPartnershipStatus) : undefined;
      const recruitmentStatus = typeof req.query.recruitmentStatus === 'string' ? (req.query.recruitmentStatus as FacilityRecruitmentStatus) : undefined;

      const facilities = await store.listFacilities({
        q,
        state,
        lga,
        community,
        category,
        verificationStatus,
        partnershipStatus,
        recruitmentStatus,
      });

      res.json({ ok: true, facilities, total: facilities.length });
    })
  );

  router.get(
    '/admin/facilities/stats',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (_req, res) => {
      const stats = await store.getFacilityOverviewStats();
      res.json({ ok: true, stats });
    })
  );

  router.get(
    '/admin/facilities/:id',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute(async (req, res) => {
      const id = req.params.id;
      const facility = await store.getFacilityById(id);
      if (!facility) {
        res.status(404).json({ ok: false, error: 'Healthcare facility not found.' });
        return;
      }

      const [outreachLogs, statusAudits] = await Promise.all([
        store.listOutreachLogs(id),
        store.listFacilityStatusAudits(id),
      ]);

      res.json({
        ok: true,
        facility,
        outreachLogs,
        statusAudits,
      });
    })
  );

  router.post(
    '/admin/facilities',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const body = req.body || {};

      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const detailedCategory = typeof body.detailedCategory === 'string' ? (body.detailedCategory as FacilityDetailedCategory) : 'clinic';
      const address = typeof body.address === 'string' ? body.address.trim() : '';
      const state = typeof body.state === 'string' ? body.state.trim() : '';
      const lga = typeof body.lga === 'string' ? body.lga.trim() : '';
      const community = typeof body.community === 'string' ? body.community.trim() : '';
      const phone = typeof body.phone === 'string' ? body.phone.trim() : '';

      if (!name) {
        res.status(400).json({ ok: false, error: 'Facility name is required.' });
        return;
      }
      if (!address || !state || !lga || !community) {
        res.status(400).json({ ok: false, error: 'Full location hierarchy (State, LGA, Community, Address) is required.' });
        return;
      }

      const now = new Date().toISOString();
      const facilityId = newId('fac');

      const facilityData: StoredHealthcareFacility = {
        id: facilityId,
        name,
        category: detailedCategory,
        description: typeof body.description === 'string' ? body.description.trim() : '',
        contactPersonName: typeof body.contactPersonName === 'string' ? body.contactPersonName.trim() : '',
        contactPersonRole: typeof body.contactPersonRole === 'string' ? body.contactPersonRole.trim() : '',
        phone,
        whatsapp: typeof body.whatsapp === 'string' ? body.whatsapp.trim() : '',
        email: typeof body.email === 'string' ? body.email.trim() : '',
        address,
        state,
        lga,
        community,
        lat: typeof body.lat === 'number' ? body.lat : 0,
        lng: typeof body.lng === 'number' ? body.lng : 0,
        operatingHours: body.operatingHours && typeof body.operatingHours === 'object' ? body.operatingHours : {
          is24Hours: Boolean(body.isOpen24Hours || body.is24Hours),
          openPublicHolidays: true,
          emergencyAvailable: Boolean(body.emergencyServices || body.hasEmergency),
        },
        is24Hours: Boolean(body.isOpen24Hours || body.is24Hours),
        openPublicHolidays: true,
        hasEmergency: Boolean(body.emergencyServices || body.hasEmergency),
        services: Array.isArray(body.services) ? body.services.filter(Boolean) : ['General Consultation'],
        specialties: Array.isArray(body.specialties) ? body.specialties.filter(Boolean) : [],
        diagnosticServices: Array.isArray(body.diagnosticCapabilities || body.diagnosticServices) ? (body.diagnosticCapabilities || body.diagnosticServices).filter(Boolean) : [],
        regulatoryBody: typeof body.regulatoryBody === 'string' ? body.regulatoryBody.trim() : '',
        licenseNumber: typeof body.licenseNumber === 'string' ? body.licenseNumber.trim() : '',
        licenseExpiryDate: null,
        documents: [],
        verificationStatus: 'pending',
        verificationNotes: typeof body.verifiedNotes === 'string' ? body.verifiedNotes.trim() : '',
        verifiedByAdminId: null,
        verifiedAt: null,
        partnershipStatus: 'none',
        recruitmentStatus: (body.recruitmentStatus as FacilityRecruitmentStatus) || 'not_contacted',
        assignedAdminId: actor.id,
        rating: 4.5,
        reviewsCount: 1,
        createdAt: now,
        updatedAt: now,
      };

      await store.createFacility(facilityData);
      const created = (await store.getFacilityById(facilityId)) || facilityData;

      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_facility_created',
        resourceType: 'healthcare_facility',
        resourceId: created.id,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { name: created.name, community: created.community, lga: created.lga, state: created.state },
      });

      res.status(201).json({ ok: true, facility: created });
    })
  );

  router.put(
    '/admin/facilities/:id',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const id = req.params.id;
      const existing = await store.getFacilityById(id);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Healthcare facility not found.' });
        return;
      }

      const body = req.body || {};
      const patch: Partial<StoredHealthcareFacility> = {};

      if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
      if (typeof body.detailedCategory === 'string') patch.category = body.detailedCategory as FacilityDetailedCategory;
      if (typeof body.description === 'string') patch.description = body.description.trim();
      if (typeof body.address === 'string') patch.address = body.address.trim();
      if (typeof body.state === 'string') patch.state = body.state.trim();
      if (typeof body.lga === 'string') patch.lga = body.lga.trim();
      if (typeof body.community === 'string') patch.community = body.community.trim();
      if (typeof body.phone === 'string') patch.phone = body.phone.trim();
      if (typeof body.email === 'string') patch.email = body.email.trim();
      if (typeof body.whatsapp === 'string') patch.whatsapp = body.whatsapp.trim();
      if (typeof body.lat === 'number') patch.lat = body.lat;
      if (typeof body.lng === 'number') patch.lng = body.lng;
      if (Array.isArray(body.services)) patch.services = body.services.filter(Boolean);
      if (Array.isArray(body.specialties)) patch.specialties = body.specialties.filter(Boolean);
      if (Array.isArray(body.diagnosticCapabilities || body.diagnosticServices)) {
        patch.diagnosticServices = (body.diagnosticCapabilities || body.diagnosticServices).filter(Boolean);
      }
      if (body.operatingHours && typeof body.operatingHours === 'object') patch.operatingHours = body.operatingHours;
      if (typeof body.isOpen24Hours === 'boolean' || typeof body.is24Hours === 'boolean') {
        patch.is24Hours = Boolean(body.isOpen24Hours || body.is24Hours);
      }
      if (typeof body.emergencyServices === 'boolean' || typeof body.hasEmergency === 'boolean') {
        patch.hasEmergency = Boolean(body.emergencyServices || body.hasEmergency);
      }
      if (typeof body.regulatoryBody === 'string') patch.regulatoryBody = body.regulatoryBody.trim();
      if (typeof body.licenseNumber === 'string') patch.licenseNumber = body.licenseNumber.trim();
      if (typeof body.verifiedNotes === 'string') patch.verificationNotes = body.verifiedNotes.trim();
      if (typeof body.contactPersonName === 'string') patch.contactPersonName = body.contactPersonName.trim();
      if (typeof body.contactPersonRole === 'string') patch.contactPersonRole = body.contactPersonRole.trim();

      const updated = await store.updateFacility(id, patch);

      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_facility_updated',
        resourceType: 'healthcare_facility',
        resourceId: id,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { updatedFields: Object.keys(patch) },
      });

      res.json({ ok: true, facility: updated });
    })
  );

  router.patch(
    '/admin/facilities/:id/status',
    requireAdminAuth(store),
    requireAdminRole(store, MANAGE_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const id = req.params.id;
      const existing = await store.getFacilityById(id);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Healthcare facility not found.' });
        return;
      }

      const body = req.body || {};
      const patch: Partial<StoredHealthcareFacility> = {};
      const previousVerificationStatus = existing.verificationStatus;
      const previousPartnershipStatus = existing.partnershipStatus;

      let statusChanged = false;

      if (body.verificationStatus && ['unverified', 'pending', 'under_verification', 'verified', 'rejected', 'suspended'].includes(body.verificationStatus)) {
        patch.verificationStatus = body.verificationStatus as FacilityVerificationStatus;
        if (body.verificationStatus === 'verified') {
          patch.partnershipStatus = 'verified_partner';
          patch.verifiedByAdminId = actor.id;
          patch.verifiedAt = new Date().toISOString();
        } else if (body.verificationStatus === 'suspended' || body.verificationStatus === 'rejected') {
          patch.partnershipStatus = 'suspended';
        }
        statusChanged = true;
      }

      if (body.partnershipStatus && ['none', 'pending', 'verified_partner', 'suspended'].includes(body.partnershipStatus)) {
        patch.partnershipStatus = body.partnershipStatus as FacilityPartnershipStatus;
        statusChanged = true;
      }

      if (body.recruitmentStatus && typeof body.recruitmentStatus === 'string') {
        patch.recruitmentStatus = body.recruitmentStatus as FacilityRecruitmentStatus;
      }

      if (typeof body.verifiedNotes === 'string') {
        patch.verificationNotes = body.verifiedNotes.trim();
      }

      const updated = await store.updateFacility(id, patch);

      if (statusChanged && updated) {
        await store.addFacilityStatusAudit({
          id: newId('fsa'),
          facilityId: id,
          adminId: actor.id,
          adminName: actor.name,
          previousStatus: `${previousVerificationStatus}/${previousPartnershipStatus}`,
          newStatus: `${updated.verificationStatus}/${updated.partnershipStatus}`,
          reasonOrNotes: typeof body.reason === 'string' ? body.reason.trim() : (typeof body.notes === 'string' ? body.notes.trim() : 'Status updated by admin'),
          createdAt: new Date().toISOString(),
        });

        await logSecurityEvent(store, {
          userId: actor.id,
          eventType: 'admin_facility_status_changed',
          resourceType: 'healthcare_facility',
          resourceId: id,
          outcome: 'allowed',
          ipAddress: req.ip,
          details: {
            previous: `${previousVerificationStatus}/${previousPartnershipStatus}`,
            current: `${updated.verificationStatus}/${updated.partnershipStatus}`,
            reason: body.reason,
          },
        });
      }

      res.json({ ok: true, facility: updated });
    })
  );

  router.post(
    '/admin/facilities/:id/outreach',
    requireAdminAuth(store),
    requireAdminRole(store, ALL_ADMIN_ROLES),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const id = req.params.id;
      const existing = await store.getFacilityById(id);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Healthcare facility not found.' });
        return;
      }

      const body = req.body || {};
      const contactMethod = body.contactMethod || 'Phone call';
      const wasReached = Boolean(body.wasReached);
      const isInterested = Boolean(body.isInterested);
      const conversationNotes = typeof body.conversationNotes === 'string' ? body.conversationNotes.trim() : '';
      const followUpDate = typeof body.followUpDate === 'string' ? body.followUpDate.trim() : undefined;

      if (!conversationNotes) {
        res.status(400).json({ ok: false, error: 'Outreach notes or conversation summary is required.' });
        return;
      }

      const outreachLog: StoredFacilityOutreachLog = {
        id: newId('fol'),
        facilityId: id,
        adminId: actor.id,
        adminName: actor.name,
        contactDate: new Date().toISOString(),
        contactMethod,
        wasReached,
        isInterested: isInterested ? 'yes' : (wasReached ? 'no' : 'pending'),
        conversationNotes,
        followUpDate: followUpDate || null,
        recruitmentStatus: isInterested ? 'interested' : (wasReached ? 'contacted' : 'not_contacted'),
        createdAt: new Date().toISOString(),
      };

      const createdLog = await store.addOutreachLog(outreachLog);

      let nextRecruitmentStatus: FacilityRecruitmentStatus | undefined = body.newRecruitmentStatus;
      if (!nextRecruitmentStatus) {
        if (isInterested) {
          nextRecruitmentStatus = 'interested';
        } else if (wasReached && !isInterested) {
          nextRecruitmentStatus = 'contacted';
        }
      }

      if (nextRecruitmentStatus) {
        await store.updateFacility(id, { recruitmentStatus: nextRecruitmentStatus });
      }

      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_facility_outreach_logged',
        resourceType: 'healthcare_facility',
        resourceId: id,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { contactMethod, wasReached, isInterested, adminName: actor.name },
      });

      res.status(201).json({ ok: true, log: createdLog });
    })
  );

  router.delete(
    '/admin/facilities/:id',
    requireAdminAuth(store),
    requireAdminRole(store, SUPER_ADMIN_ONLY),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const actor = req.admin!;
      const id = req.params.id;
      const existing = await store.getFacilityById(id);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Healthcare facility not found.' });
        return;
      }

      const deleted = await store.deleteFacility(id);

      await logSecurityEvent(store, {
        userId: actor.id,
        eventType: 'admin_facility_deleted',
        resourceType: 'healthcare_facility',
        resourceId: id,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { name: existing.name, state: existing.state, lga: existing.lga, community: existing.community },
      });

      res.json({ ok: true, deleted });
    })
  );

  return router;
}
