import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import {
  DEFAULT_CONSENTS,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_PRIVACY,
  initializeUserDefaults,
} from '../db/seedUser.ts';
import {
  clearSessionCookie,
  extractRequestToken,
  requireAuth,
  SESSION_TTL_MS,
  setSessionCookie,
  toAuthenticatedUser,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { sendBrevoEmail, sendVerificationCodeEmail } from '../services/brevoService.ts';
import {
  generateOpaqueToken,
  generateSixDigitCode,
  hashPassword,
  hashVerificationCode,
  newId,
  sha256Hex,
  verifyPassword,
} from '../utils/crypto.ts';
import {
  canResendVerificationCode,
  RESEND_COOLDOWN_MS,
  validateVerificationAttempt,
  VERIFICATION_CODE_TTL_MS,
} from '../utils/emailVerification.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { getNigeriaStateByName, isValidLgaForState } from '../../src/data/nigeriaLocations.ts';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function createAuthRouter(store: VitecareStore): Router {
  const router = Router();
  const authRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    keyPrefix: 'auth',
  });
  const resetRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 6,
    keyPrefix: 'pwd-reset',
  });
  const verifyRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 10,
    keyPrefix: 'verify-email',
  });

  router.post(
    '/register',
    authRateLimit,
    asyncRoute(async (req, res) => {
    try {
      const settings = await store.getSystemSettings();
      if (!settings.allowNewRegistrations) {
        await logSecurityEvent(store, {
          eventType: 'auth_register_disabled_by_admin',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({
          ok: false,
          code: 'REGISTRATIONS_DISABLED',
          error: 'New account registrations are temporarily paused by an administrator.',
        });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const ageRaw = Number(req.body?.age ?? 28);
      const bloodType =
        typeof req.body?.bloodType === 'string' && req.body.bloodType.trim()
          ? req.body.bloodType.trim()
          : 'Unknown';

      if (name.length < 2 || name.length > 100) {
        res.status(400).json({ ok: false, error: 'Please enter your full name (2–100 characters).' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res
          .status(400)
          .json({ ok: false, error: 'Password must be between 8 and 128 characters long.' });
        return;
      }

      const existing = await store.findUserByEmail(email);
      if (existing) {
        res.status(409).json({ ok: false, error: 'An account with this email already exists.' });
        return;
      }

      const consentsInput = req.body?.consents;
      const consents = {
        symptomProcessing: Boolean(consentsInput?.symptomProcessing ?? DEFAULT_CONSENTS.symptomProcessing),
        localHealthStorage: Boolean(consentsInput?.localHealthStorage ?? DEFAULT_CONSENTS.localHealthStorage),
        locationForNearbyCare: Boolean(
          consentsInput?.locationForNearbyCare ?? DEFAULT_CONSENTS.locationForNearbyCare
        ),
        cycleReminders: Boolean(consentsInput?.cycleReminders ?? DEFAULT_CONSENTS.cycleReminders),
        sharePersonalHealthContext: Boolean(
          consentsInput?.sharePersonalHealthContext ?? DEFAULT_CONSENTS.sharePersonalHealthContext
        ),
      };

      const userId = newId('usr');
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const passwordHash = await hashPassword(password);
      const verificationCode = generateSixDigitCode();
      const codeExpiresAt = new Date(nowMs + VERIFICATION_CODE_TTL_MS).toISOString();
      const safeAge = Number.isFinite(ageRaw) ? Math.min(120, Math.max(1, Math.round(ageRaw))) : 28;

      const userRecord = {
        id: userId,
        firebaseUid: null,
        name,
        email,
        passwordHash,
        emailVerified: false,
        emailVerificationTokenHash: hashVerificationCode(userId, verificationCode),
        emailVerificationCodeExpiresAt: codeExpiresAt,
        emailVerificationAttempts: 0,
        emailVerificationSentAt: now,
        emailVerificationResendCount: 1,
        emailVerificationResendWindowStart: now,
        status: 'active' as const,
        age: safeAge,
        bloodType,
        heightCm: 168,
        weightKg: 62,
        emergencyContactName: '',
        emergencyContactPhone: '',
        locationState: '',
        locationLga: '',
        locationCommunity: '',
        planTier: 'free' as const,
        consents,
        notifications: DEFAULT_NOTIFICATIONS,
        privacy: DEFAULT_PRIVACY,
        createdAt: now,
        updatedAt: now,
      };

      await store.createUser(userRecord);
      await initializeUserDefaults(store, userId, name);

      // IMPORTANT: Never create a session or set a cookie before email verification completes.
      const emailDelivery = await sendVerificationCodeEmail({
        toEmail: email,
        toName: name,
        code: verificationCode,
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_MS / 60_000),
      });

      await logSecurityEvent(store, {
        userId,
        eventType: 'auth_register_pending_verification',
        outcome: emailDelivery.sent ? 'allowed' : 'warning',
        ipAddress: req.ip,
        details: { verificationEmailSent: emailDelivery.sent },
      });

      res.status(201).json({
        ok: true,
        verificationRequired: true,
        email,
        verificationEmailSent: emailDelivery.sent,
        ...(emailDelivery.sent ? {} : { emailError: emailDelivery.error || 'Unable to send verification email right now.' }),
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_MS / 60_000),
        cooldownSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
        message: emailDelivery.sent
          ? 'Account created. Enter the 6-digit verification code sent to your email to activate your account.'
          : 'Account created, but we could not send the verification email. Please tap Resend Code to try again.',
        ...(process.env.NODE_ENV === 'test' ? { testVerificationCode: verificationCode } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete registration.';
      res.status(500).json({ ok: false, error: msg });
    }
    })
  );

  router.post(
    '/login',
    authRateLimit,
    asyncRoute(async (req, res) => {
    try {
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !password) {
        res.status(400).json({ ok: false, error: 'Email and password are required.' });
        return;
      }

      const userRecord = await store.findUserByEmail(email);
      if (!userRecord || !(await verifyPassword(password, userRecord.passwordHash))) {
        await logSecurityEvent(store, {
          userId: userRecord?.id ?? null,
          eventType: 'auth_login_failed',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(401).json({ ok: false, error: 'Invalid email or password.' });
        return;
      }

      if (userRecord.status !== 'active') {
        await logSecurityEvent(store, {
          userId: userRecord.id,
          eventType: 'auth_login_inactive',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({ ok: false, error: 'This account is inactive or suspended.' });
        return;
      }

      if (!userRecord.emailVerified) {
        await logSecurityEvent(store, {
          userId: userRecord.id,
          eventType: 'auth_login_unverified_blocked',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({
          ok: false,
          code: 'EMAIL_NOT_VERIFIED',
          email: userRecord.email,
          error: 'Please verify your email address with the 6-digit code we sent before signing in.',
        });
        return;
      }

      const now = new Date().toISOString();
      const sessionToken = generateOpaqueToken(32);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

      await store.createSession({
        id: newId('ses'),
        userId: userRecord.id,
        tokenHash: sha256Hex(sessionToken),
        expiresAt,
        revokedAt: null,
        ipAddress: req.ip || null,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        createdAt: now,
      });

      setSessionCookie(req, res, sessionToken);
      await logSecurityEvent(store, {
        userId: userRecord.id,
        eventType: 'auth_login_success',
        outcome: 'allowed',
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        user: toAuthenticatedUser(userRecord),
        sessionToken,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Sign-in could not complete.' });
    }
    })
  );

  router.post(
    '/logout',
    requireAuth(store),
    asyncRoute(async (req: AuthenticatedRequest, res) => {
    const now = new Date().toISOString();
    if (req.sessionId) {
      await store.revokeSession(req.sessionId, now);
    }
    clearSessionCookie(req, res);
    await logSecurityEvent(store, {
      userId: req.user?.id,
      eventType: 'auth_logout',
      outcome: 'allowed',
      ipAddress: req.ip,
    });
    res.json({ ok: true });
    })
  );

  router.get(
    '/session',
    asyncRoute(async (req, res) => {
    const token = extractRequestToken(req);
    if (!token) {
      res.json({ ok: true, authenticated: false, user: null });
      return;
    }

    const session = await store.getSessionByTokenHash(sha256Hex(token));
    if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
      res.json({ ok: true, authenticated: false, user: null });
      return;
    }

    const userRecord = await store.findUserById(session.userId);
    if (!userRecord || userRecord.status !== 'active' || !userRecord.emailVerified) {
      res.json({ ok: true, authenticated: false, user: null });
      return;
    }

    res.json({ ok: true, authenticated: true, user: toAuthenticatedUser(userRecord) });
    })
  );

  router.get('/me', requireAuth(store), (req: AuthenticatedRequest, res) => {
    res.json({ ok: true, user: req.user });
  });

  router.put(
    '/me',
    requireAuth(store),
    asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    if (typeof req.body?.planTier === 'string' && req.body.planTier !== user.planTier) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'plan_escalation_blocked',
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({
        ok: false,
        error: 'Membership tiers can only be updated after verified Paystack payment confirmation.',
      });
      return;
    }

    const name =
      typeof req.body?.name === 'string' && req.body.name.trim().length >= 2
        ? req.body.name.trim().slice(0, 100)
        : user.name;
    const ageRaw = Number(req.body?.age ?? user.age);
    const age = Number.isFinite(ageRaw) ? Math.min(120, Math.max(1, Math.round(ageRaw))) : user.age;
    const bloodType =
      typeof req.body?.bloodType === 'string' && req.body.bloodType.trim()
        ? req.body.bloodType.trim().slice(0, 16)
        : user.bloodType;
    const heightCmRaw = Number(req.body?.heightCm ?? user.heightCm);
    const heightCm = Number.isFinite(heightCmRaw)
      ? Math.min(250, Math.max(40, heightCmRaw))
      : user.heightCm;
    const weightKgRaw = Number(req.body?.weightKg ?? user.weightKg);
    const weightKg = Number.isFinite(weightKgRaw)
      ? Math.min(350, Math.max(2, weightKgRaw))
      : user.weightKg;
    const emergencyContactName =
      typeof req.body?.emergencyContactName === 'string'
        ? req.body.emergencyContactName.trim().slice(0, 100)
        : user.emergencyContactName;
    const emergencyContactPhone =
      typeof req.body?.emergencyContactPhone === 'string'
        ? req.body.emergencyContactPhone.trim().slice(0, 40)
        : user.emergencyContactPhone;

    // Validate Nigerian location hierarchy (State -> LGA -> Community)
    const hasStateField = req.body?.locationState !== undefined;
    const hasLgaField = req.body?.locationLga !== undefined;
    const hasCommunityField = req.body?.locationCommunity !== undefined;

    let locationState = user.locationState || '';
    let locationLga = user.locationLga || '';
    let locationCommunity = user.locationCommunity || '';

    if (hasStateField || hasLgaField || hasCommunityField) {
      const requestedStateRaw = hasStateField
        ? typeof req.body.locationState === 'string'
          ? req.body.locationState.trim()
          : ''
        : locationState;

      if (!requestedStateRaw) {
        locationState = '';
        locationLga = '';
        locationCommunity = '';
      } else {
        const stateObj = getNigeriaStateByName(requestedStateRaw);
        if (!stateObj) {
          res.status(400).json({
            ok: false,
            error: 'Please select a valid Nigerian state or Federal Capital Territory.',
          });
          return;
        }
        const stateChanged = stateObj.name !== (user.locationState || '');
        locationState = stateObj.name;

        const requestedLgaRaw = hasLgaField
          ? typeof req.body.locationLga === 'string'
            ? req.body.locationLga.trim()
            : ''
          : stateChanged
            ? ''
            : locationLga;

        if (!requestedLgaRaw) {
          locationLga = '';
          locationCommunity = '';
        } else {
          if (!isValidLgaForState(stateObj.name, requestedLgaRaw)) {
            res.status(400).json({
              ok: false,
              error: `Selected LGA "${requestedLgaRaw}" does not belong to ${stateObj.name}.`,
            });
            return;
          }
          const canonicalLga =
            stateObj.lgas.find((l) => l.toLowerCase() === requestedLgaRaw.toLowerCase()) ||
            requestedLgaRaw;
          const lgaChanged = stateChanged || canonicalLga !== (user.locationLga || '');
          locationLga = canonicalLga;

          const requestedCommunityRaw = hasCommunityField
            ? typeof req.body.locationCommunity === 'string'
              ? req.body.locationCommunity.trim().slice(0, 100)
              : ''
            : lgaChanged
              ? ''
              : locationCommunity;

          locationCommunity = requestedCommunityRaw;
        }
      }
    }

    const consents = req.body?.consents
      ? {
          symptomProcessing: Boolean(req.body.consents.symptomProcessing),
          localHealthStorage: Boolean(req.body.consents.localHealthStorage),
          locationForNearbyCare: Boolean(req.body.consents.locationForNearbyCare),
          cycleReminders: Boolean(req.body.consents.cycleReminders),
          sharePersonalHealthContext:
            req.body.consents.sharePersonalHealthContext === undefined
              ? (user.consents.sharePersonalHealthContext ?? true)
              : Boolean(req.body.consents.sharePersonalHealthContext),
        }
      : user.consents;

    const notifications = req.body?.notifications
      ? {
          medicationReminders: Boolean(req.body.notifications.medicationReminders),
          appointmentAlerts: Boolean(req.body.notifications.appointmentAlerts),
          cyclePredictions: Boolean(req.body.notifications.cyclePredictions),
          educationalDigest: Boolean(req.body.notifications.educationalDigest),
        }
      : user.notifications;

    const privacy = req.body?.privacy
      ? {
          shareAnonymizedInsights: Boolean(req.body.privacy.shareAnonymizedInsights),
          biometricAppLock: Boolean(req.body.privacy.biometricAppLock),
          autoClearChatAfter30Days: Boolean(req.body.privacy.autoClearChatAfter30Days),
        }
      : user.privacy;

    const updated = await store.updateUserProfile(user.id, {
      name,
      age,
      bloodType,
      heightCm,
      weightKg,
      emergencyContactName,
      emergencyContactPhone,
      locationState,
      locationLga,
      locationCommunity,
      consents,
      notifications,
      privacy,
      updatedAt: new Date().toISOString(),
    });

    if (!updated) {
      res.status(404).json({ ok: false, error: 'User profile not found.' });
      return;
    }

    res.json({ ok: true, user: toAuthenticatedUser(updated) });
    })
  );

  router.post(
    '/verify-email',
    verifyRateLimit,
    asyncRoute(async (req, res) => {
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const rawCode =
        typeof req.body?.code === 'string'
          ? req.body.code.trim()
          : typeof req.body?.token === 'string'
            ? req.body.token.trim()
            : '';

      if (!isValidEmail(email)) {
        res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
        return;
      }

      const record = await store.findUserByEmail(email);
      if (!record || record.status !== 'active') {
        res.status(400).json({ ok: false, error: 'Invalid email or verification code.' });
        return;
      }

      const check = validateVerificationAttempt({
        userId: record.id,
        emailVerified: record.emailVerified,
        submittedCode: rawCode,
        storedHash: record.emailVerificationTokenHash,
        expiresAtIso: record.emailVerificationCodeExpiresAt,
        attempts: record.emailVerificationAttempts ?? 0,
      });

      if (!check.ok) {
        if (check.code === 'ALREADY_VERIFIED') {
          res.status(200).json({
            ok: true,
            alreadyVerified: true,
            emailVerified: true,
            message: check.error,
          });
          return;
        }

        if (check.shouldIncrementAttempt) {
          await store.updateUserProfile(record.id, {
            emailVerificationAttempts: (record.emailVerificationAttempts ?? 0) + 1,
            updatedAt: new Date().toISOString(),
          });
        }

        await logSecurityEvent(store, {
          userId: record.id,
          eventType: `auth_email_verify_${check.code.toLowerCase()}`,
          outcome: 'denied',
          ipAddress: req.ip,
        });

        res.status(check.status).json({
          ok: false,
          code: check.code,
          error: check.error,
          ...(check.attemptsRemaining !== undefined
            ? { attemptsRemaining: check.attemptsRemaining }
            : {}),
        });
        return;
      }

      const now = new Date().toISOString();
      const updatedUser = await store.updateUserProfile(record.id, {
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationCodeExpiresAt: null,
        emailVerificationAttempts: 0,
        emailVerificationSentAt: null,
        emailVerificationResendCount: 0,
        emailVerificationResendWindowStart: null,
        updatedAt: now,
      });

      if (!updatedUser) {
        res.status(500).json({ ok: false, error: 'Unable to activate verified account.' });
        return;
      }

      // Create the first session strictly after verification succeeds
      const sessionToken = generateOpaqueToken(32);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
      await store.createSession({
        id: newId('ses'),
        userId: updatedUser.id,
        tokenHash: sha256Hex(sessionToken),
        expiresAt,
        revokedAt: null,
        ipAddress: req.ip || null,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        createdAt: now,
      });

      setSessionCookie(req, res, sessionToken);
      await logSecurityEvent(store, {
        userId: updatedUser.id,
        eventType: 'auth_email_verified',
        outcome: 'allowed',
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        emailVerified: true,
        user: toAuthenticatedUser(updatedUser),
        sessionToken,
      });
    })
  );

  router.post(
    '/verify-email/resend',
    resetRateLimit,
    asyncRoute(async (req, res) => {
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!isValidEmail(email)) {
        res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
        return;
      }

      const neutralResponse = {
        ok: true,
        verificationEmailSent: false,
        cooldownSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
        message: 'If an unverified account matches that email, a new 6-digit verification code has been sent.',
      };

      const record = await store.findUserByEmail(email);
      if (!record || record.status !== 'active' || record.emailVerified) {
        res.json(neutralResponse);
        return;
      }

      const resendCheck = canResendVerificationCode({
        lastSentAtIso: record.emailVerificationSentAt,
        resendCount: record.emailVerificationResendCount ?? 0,
        windowStartIso: record.emailVerificationResendWindowStart,
      });

      if (!resendCheck.allowed) {
        await logSecurityEvent(store, {
          userId: record.id,
          eventType: 'auth_email_verify_resend_throttled',
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(429).json({
          ok: false,
          code: 'RESEND_RATE_LIMITED',
          retryAfterSeconds: resendCheck.retryAfterSeconds,
          error: resendCheck.error,
        });
        return;
      }

      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const verificationCode = generateSixDigitCode();
      const codeExpiresAt = new Date(nowMs + VERIFICATION_CODE_TTL_MS).toISOString();
      const nextCount = resendCheck.resetWindow ? 1 : (record.emailVerificationResendCount ?? 0) + 1;
      const nextWindowStart = resendCheck.resetWindow
        ? now
        : record.emailVerificationResendWindowStart || now;

      await store.updateUserProfile(record.id, {
        emailVerificationTokenHash: hashVerificationCode(record.id, verificationCode),
        emailVerificationCodeExpiresAt: codeExpiresAt,
        emailVerificationAttempts: 0,
        emailVerificationSentAt: now,
        emailVerificationResendCount: nextCount,
        emailVerificationResendWindowStart: nextWindowStart,
        updatedAt: now,
      });

      const emailDelivery = await sendVerificationCodeEmail({
        toEmail: record.email,
        toName: record.name,
        code: verificationCode,
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_MS / 60_000),
      });

      await logSecurityEvent(store, {
        userId: record.id,
        eventType: 'auth_email_verify_resent',
        outcome: emailDelivery.sent ? 'allowed' : 'warning',
        ipAddress: req.ip,
        details: { verificationEmailSent: emailDelivery.sent },
      });

      res.json({
        ok: true,
        verificationEmailSent: emailDelivery.sent,
        ...(emailDelivery.sent ? {} : { emailError: emailDelivery.error || 'Unable to send verification email right now.' }),
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_MS / 60_000),
        cooldownSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
        message: emailDelivery.sent
          ? 'A new 6-digit verification code has been sent to your email. Previous codes are no longer valid.'
          : 'We could not dispatch the verification email right now. Please try again shortly.',
        ...(process.env.NODE_ENV === 'test' ? { testVerificationCode: verificationCode } : {}),
      });
    })
  );

  router.post(
    '/password-reset/request',
    resetRateLimit,
    asyncRoute(async (req, res) => {
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
      return;
    }

    const user = await store.findUserByEmail(email);
    let brevoSent = false;

    if (user && user.status === 'active') {
      const token = generateOpaqueToken(24);
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await store.createPasswordReset({
        id: newId('pwr'),
        userId: user.id,
        tokenHash: sha256Hex(token),
        expiresAt,
        usedAt: null,
        createdAt: now,
      });

      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'password_reset_requested',
        outcome: 'allowed',
        ipAddress: req.ip,
      });

      const emailRes = await sendBrevoEmail({
        toEmail: user.email,
        toName: user.name,
        subject: 'Vitecare Password Reset Code',
        textContent: `Hello ${user.name}, use this one-time password reset token within 30 minutes: ${token}`,
      });
      brevoSent = emailRes.sent;

      if (process.env.NODE_ENV === 'test') {
        res.json({
          ok: true,
          message: 'If an account matches that email, a password reset link has been prepared.',
          brevoSent,
          testResetToken: token,
        });
        return;
      }
    }

    res.json({
      ok: true,
      brevoSent,
      message: brevoSent
        ? 'If an account matches that email, a password reset email has been dispatched via Brevo.'
        : 'If an account matches that email, a password reset request was prepared (configure BREVO_API_KEY & BREVO_SENDER_EMAIL for email delivery).',
    });
    })
  );

  router.post(
    '/password-reset/confirm',
    resetRateLimit,
    asyncRoute(async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!token || newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({
        ok: false,
        error: 'A valid reset token and a new password (8–128 characters) are required.',
      });
      return;
    }

    const row = await store.getPasswordResetByTokenHash(sha256Hex(token));
    if (!row || row.usedAt || new Date(row.expiresAt).getTime() <= Date.now()) {
      res.status(400).json({ ok: false, error: 'Reset token is invalid or expired.' });
      return;
    }

    const now = new Date().toISOString();
    const passwordHash = await hashPassword(newPassword);

    await store.updateUserProfile(row.userId, {
      passwordHash,
      updatedAt: now,
    });
    await store.markPasswordResetUsed(row.id, now);
    await store.revokeAllUserSessions(row.userId, now);

    await logSecurityEvent(store, {
      userId: row.userId,
      eventType: 'password_reset_confirmed',
      outcome: 'allowed',
      ipAddress: req.ip,
    });

    res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' });
    })
  );

  return router;
}
