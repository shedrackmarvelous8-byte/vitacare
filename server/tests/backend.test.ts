import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createVitecareStore } from '../db/store.ts';
import { ensureDemoAccountSeeded } from '../db/seedUser.ts';
import { createApiApp } from '../app.ts';

async function startTestServer() {
  const store = createVitecareStore({ snapshotPath: ':memory:' });
  await ensureDemoAccountSeeded(store);

  const app = createApiApp({ store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    store,
    baseUrl,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function registerPendingUser(
  baseUrl: string,
  email: string,
  name: string,
  password = 'SecurePassword123!'
) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      email,
      password,
      age: 30,
      bloodType: 'O+',
      consents: {
        symptomProcessing: true,
        localHealthStorage: true,
        locationForNearbyCare: false,
        cycleReminders: true,
      },
    }),
  });
  const data = (await res.json()) as {
    ok: boolean;
    verificationRequired: boolean;
    email: string;
    sessionToken?: string;
    testVerificationCode?: string;
  };
  assert.equal(res.status, 201);
  assert.equal(data.ok, true);
  assert.equal(data.verificationRequired, true);
  assert.equal(data.sessionToken, undefined, 'Register must never issue a session token before verification');
  assert.equal(res.headers.get('set-cookie'), null, 'Register must never set a session cookie before verification');
  assert.match(data.testVerificationCode || '', /^\d{6}$/);
  return data;
}

async function registerUser(
  baseUrl: string,
  email: string,
  name: string,
  password = 'SecurePassword123!'
) {
  const pending = await registerPendingUser(baseUrl, email, name, password);
  const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code: pending.testVerificationCode }),
  });
  const verifyData = (await verifyRes.json()) as {
    ok: boolean;
    emailVerified: boolean;
    user: { id: string; emailVerified: boolean };
    sessionToken: string;
  };
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyData.ok, true);
  assert.equal(verifyData.emailVerified, true);
  assert.ok(verifyData.sessionToken);
  return verifyData;
}

test('emailVerification policy enforces 6-digit format, expiry, attempt limit, resend cooldown, and hourly cap', async () => {
  const {
    isValidSixDigitCode,
    validateVerificationAttempt,
    canResendVerificationCode,
    MAX_VERIFICATION_ATTEMPTS,
    MAX_RESENDS_PER_WINDOW,
  } = await import('../utils/emailVerification.ts');
  const { hashVerificationCode } = await import('../utils/crypto.ts');

  assert.equal(isValidSixDigitCode('123456'), true);
  assert.equal(isValidSixDigitCode('000421'), true);
  assert.equal(isValidSixDigitCode('12345'), false);
  assert.equal(isValidSixDigitCode('12345a'), false);

  const now = Date.now();
  const storedHash = hashVerificationCode('usr_1', '482910');
  const validExp = new Date(now + 60_000).toISOString();
  const pastExp = new Date(now - 1000).toISOString();

  // Wrong code increments attempts
  const bad = validateVerificationAttempt({
    userId: 'usr_1',
    emailVerified: false,
    submittedCode: '000000',
    storedHash,
    expiresAtIso: validExp,
    attempts: 1,
    nowMs: now,
  });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.equal(bad.code, 'INVALID_CODE');
    assert.equal(bad.shouldIncrementAttempt, true);
    assert.equal(bad.attemptsRemaining, MAX_VERIFICATION_ATTEMPTS - 2);
  }

  // Attempt limit exceeded blocks even a valid code
  const locked = validateVerificationAttempt({
    userId: 'usr_1',
    emailVerified: false,
    submittedCode: '482910',
    storedHash,
    expiresAtIso: validExp,
    attempts: MAX_VERIFICATION_ATTEMPTS,
    nowMs: now,
  });
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.code, 'ATTEMPTS_EXCEEDED');

  // Expired code rejected
  const exp = validateVerificationAttempt({
    userId: 'usr_1',
    emailVerified: false,
    submittedCode: '482910',
    storedHash,
    expiresAtIso: pastExp,
    attempts: 0,
    nowMs: now,
  });
  assert.equal(exp.ok, false);
  if (!exp.ok) assert.equal(exp.code, 'EXPIRED');

  // Correct code accepted
  const ok = validateVerificationAttempt({
    userId: 'usr_1',
    emailVerified: false,
    submittedCode: '482910',
    storedHash,
    expiresAtIso: validExp,
    attempts: 0,
    nowMs: now,
  });
  assert.equal(ok.ok, true);

  // Resend cooldown enforced within 60s
  const cooldown = canResendVerificationCode({
    lastSentAtIso: new Date(now - 15_000).toISOString(),
    resendCount: 1,
    windowStartIso: new Date(now - 15_000).toISOString(),
    nowMs: now,
  });
  assert.equal(cooldown.allowed, false);
  assert.ok((cooldown.retryAfterSeconds ?? 0) >= 40);

  // Hourly cap enforced
  const capped = canResendVerificationCode({
    lastSentAtIso: new Date(now - 120_000).toISOString(),
    resendCount: MAX_RESENDS_PER_WINDOW,
    windowStartIso: new Date(now - 10 * 60_000).toISOString(),
    nowMs: now,
  });
  assert.equal(capped.allowed, false);

  // After window expires, resend allowed and window resets
  const reset = canResendVerificationCode({
    lastSentAtIso: new Date(now - 61 * 60_000).toISOString(),
    resendCount: MAX_RESENDS_PER_WINDOW,
    windowStartIso: new Date(now - 61 * 60_000).toISOString(),
    nowMs: now,
  });
  assert.equal(reset.allowed, true);
  assert.equal(reset.resetWindow, true);
});

test('Auth lifecycle: strict 6-digit email verification blocks unverified sessions, enforces cooldown/invalidation/lockout, logout revocation, and password reset', async () => {
  process.env.NODE_ENV = 'test';
  const ctx = await startTestServer();
  try {
    const pending = await registerPendingUser(ctx.baseUrl, 'alice@example.com', 'Alice Care', 'PasswordOne123!');
    assert.ok(pending.testVerificationCode);

    // Firebase Auth endpoint must be disabled
    const fbAuthAttempt = await fetch(`${ctx.baseUrl}/api/auth/firebase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'fake-token' }),
    });
    assert.equal(fbAuthAttempt.status, 404);

    // Unverified login must be blocked with 403 EMAIL_NOT_VERIFIED
    const unverifiedLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'PasswordOne123!' }),
    });
    const unverifiedLoginJson = (await unverifiedLogin.json()) as { code?: string; sessionToken?: string };
    assert.equal(unverifiedLogin.status, 403);
    assert.equal(unverifiedLoginJson.code, 'EMAIL_NOT_VERIFIED');
    assert.equal(unverifiedLoginJson.sessionToken, undefined);

    // Protected route cannot be accessed unauthenticated
    const unauthRecords = await fetch(`${ctx.baseUrl}/api/health/records`);
    assert.equal(unauthRecords.status, 401);

    // Direct unverified session injected into store must still be blocked by requireAuth & /session
    const { sha256Hex } = await import('../utils/crypto.ts');
    const aliceRecord = await ctx.store.findUserByEmail('alice@example.com');
    assert.ok(aliceRecord);
    const bypassToken = 'unverified_direct_session_token_test';
    await ctx.store.createSession({
      id: 'ses_bypass_test',
      userId: aliceRecord.id,
      tokenHash: sha256Hex(bypassToken),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      revokedAt: null,
      ipAddress: null,
      userAgent: null,
      createdAt: new Date().toISOString(),
    });
    const bypassProtected = await fetch(`${ctx.baseUrl}/api/health/records`, {
      headers: { Authorization: `Bearer ${bypassToken}` },
    });
    assert.equal(bypassProtected.status, 403);
    const bypassSession = await fetch(`${ctx.baseUrl}/api/auth/session`, {
      headers: { Authorization: `Bearer ${bypassToken}` },
    });
    const bypassSessionJson = (await bypassSession.json()) as { authenticated: boolean };
    assert.equal(bypassSessionJson.authenticated, false);

    // Immediate resend blocked by 60s cooldown
    const fastResend = await fetch(`${ctx.baseUrl}/api/auth/verify-email/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    assert.equal(fastResend.status, 429);

    // 5 wrong attempts lock the current code
    for (let i = 0; i < 5; i++) {
      const wrongCode: string = pending.testVerificationCode === '000000' ? '111111' : '000000';
      const wrongRes: Response = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com', code: wrongCode }),
      });
      assert.equal(wrongRes.status, 400);
    }
    const lockedRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', code: pending.testVerificationCode }),
    });
    assert.equal(lockedRes.status, 429);

    // Simulate cooldown elapsing, resend issues a fresh code and invalidates the old code
    await ctx.store.updateUserProfile(aliceRecord.id, {
      emailVerificationSentAt: new Date(Date.now() - 65_000).toISOString(),
    });
    const resendRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    const resendJson = (await resendRes.json()) as { ok: boolean; testVerificationCode?: string };
    assert.equal(resendRes.status, 200);
    assert.match(resendJson.testVerificationCode || '', /^\d{6}$/);

    // Old code must now fail if different from new code
    if (resendJson.testVerificationCode !== pending.testVerificationCode) {
      const oldCodeRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com', code: pending.testVerificationCode }),
      });
      assert.equal(oldCodeRes.status, 400);
    }

    // Valid new code activates account and issues session
    const verifyRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', code: resendJson.testVerificationCode }),
    });
    const verifyJson = (await verifyRes.json()) as {
      ok: boolean;
      emailVerified: boolean;
      sessionToken?: string;
    };
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyJson.emailVerified, true);
    assert.ok(verifyJson.sessionToken);

    // Reusing the code after verification must NOT mint a new session
    const reuseRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', code: resendJson.testVerificationCode }),
    });
    const reuseJson = (await reuseRes.json()) as { alreadyVerified?: boolean; sessionToken?: string };
    assert.equal(reuseRes.status, 200);
    assert.equal(reuseJson.alreadyVerified, true);
    assert.equal(reuseJson.sessionToken, undefined);

    const badLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'WrongPassword!' }),
    });
    assert.equal(badLogin.status, 401);

    const meBeforeLogout = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${verifyJson.sessionToken}` },
    });
    assert.equal(meBeforeLogout.status, 200);

    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${verifyJson.sessionToken}` },
    });
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${verifyJson.sessionToken}` },
    });
    assert.equal(meAfterLogout.status, 401);

    const resetReq = await fetch(`${ctx.baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    const resetReqData = (await resetReq.json()) as { testResetToken?: string };
    assert.equal(resetReq.status, 200);
    assert.ok(resetReqData.testResetToken);

    const resetConfirm = await fetch(`${ctx.baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: resetReqData.testResetToken,
        newPassword: 'UpdatedPassword456!',
      }),
    });
    assert.equal(resetConfirm.status, 200);

    const loginNew = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'UpdatedPassword456!' }),
    });
    assert.equal(loginNew.status, 200);
  } finally {
    await ctx.cleanup();
  }
});

test('User isolation & family adult privacy boundaries', async () => {
  const ctx = await startTestServer();
  try {
    const userA = await registerUser(ctx.baseUrl, 'owner@example.com', 'Owner User');
    const userB = await registerUser(ctx.baseUrl, 'adult@example.com', 'Adult Spouse');

    const addAlg = await fetch(`${ctx.baseUrl}/api/health/allergies`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        allergen: 'Peanuts',
        reaction: 'Swelling',
        severity: 'Severe',
        recordedDate: '2026-12-18',
      }),
    });
    const algData = (await addAlg.json()) as { allergy: { id: string } };
    assert.equal(addAlg.status, 201);

    const delAttempt = await fetch(`${ctx.baseUrl}/api/health/allergies/${algData.allergy.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userB.sessionToken}` },
    });
    assert.equal(delAttempt.status, 404);

    const addSpouse = await fetch(`${ctx.baseUrl}/api/family/members`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        displayName: 'Adult Spouse',
        relationship: 'spouse',
        isMinor: false,
        linkedEmail: 'adult@example.com',
      }),
    });
    const spouseData = (await addSpouse.json()) as { member: { id: string; allowGuardianRead: boolean } };
    assert.equal(addSpouse.status, 201);
    assert.equal(spouseData.member.allowGuardianRead, false);

    const readAdult = await fetch(
      `${ctx.baseUrl}/api/health/records?memberId=${spouseData.member.id}`,
      { headers: { Authorization: `Bearer ${userA.sessionToken}` } }
    );
    assert.equal(readAdult.status, 403);

    const overrideConsent = await fetch(
      `${ctx.baseUrl}/api/family/members/${spouseData.member.id}/permissions`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userA.sessionToken}`,
        },
        body: JSON.stringify({ allowGuardianRead: true }),
      }
    );
    assert.equal(overrideConsent.status, 403);
  } finally {
    await ctx.cleanup();
  }
});

test('Medical document validation, Cloudinary-migrated storage, OCR, and owner-only download', async () => {
  const ctx = await startTestServer();
  try {
    const userA = await registerUser(ctx.baseUrl, 'doca@example.com', 'Doc User A');
    const userB = await registerUser(ctx.baseUrl, 'docb@example.com', 'Doc User B');

    const badMime = await fetch(`${ctx.baseUrl}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        filename: 'script.exe',
        mimeType: 'application/x-msdownload',
        base64Data: Buffer.from('MZfake').toString('base64'),
        documentType: 'other',
      }),
    });
    assert.equal(badMime.status, 400);

    const spoofedPdf = await fetch(`${ctx.baseUrl}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        filename: 'fake.pdf',
        mimeType: 'application/pdf',
        base64Data: Buffer.from('not really a pdf').toString('base64'),
        documentType: 'lab-report',
      }),
    });
    assert.equal(spoofedPdf.status, 400);

    // Valid plain-text medical report triggers plain-text OCR summary cleanly
    const txtPayload = Buffer.from('Hemoglobin: 13.4 g/dL. Ferritin: 42 ng/mL.').toString('base64');
    const okUpload = await fetch(`${ctx.baseUrl}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        filename: '../evil/lab_report.txt',
        mimeType: 'text/plain',
        base64Data: txtPayload,
        documentType: 'lab-report',
      }),
    });
    const okData = (await okUpload.json()) as {
      deduplicated: boolean;
      document: {
        id: string;
        originalName: string;
        storageProvider: string;
        extractedInfo?: { extractedText?: string };
      };
    };
    assert.equal(okUpload.status, 201);
    assert.equal(okData.deduplicated, false);
    assert.equal(okData.document.originalName, 'lab_report.txt');
    assert.ok(okData.document.storageProvider.startsWith('cloudinary'));
    assert.ok(okData.document.extractedInfo?.extractedText?.includes('Hemoglobin'));

    // Duplicate upload deduplicates cleanly
    const dupUpload = await fetch(`${ctx.baseUrl}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        filename: 'lab_report_copy.txt',
        mimeType: 'text/plain',
        base64Data: txtPayload,
        documentType: 'lab-report',
      }),
    });
    const dupData = (await dupUpload.json()) as { deduplicated: boolean; document: { id: string } };
    assert.equal(dupUpload.status, 200);
    assert.equal(dupData.deduplicated, true);
    assert.equal(dupData.document.id, okData.document.id);

    // Owner OCR endpoint works
    const ocrRes = await fetch(`${ctx.baseUrl}/api/documents/${okData.document.id}/ocr`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    assert.equal(ocrRes.status, 200);

    // Owner download succeeds
    const ownerDl = await fetch(`${ctx.baseUrl}/api/documents/${okData.document.id}/download`, {
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    assert.equal(ownerDl.status, 200);

    // Non-owner download blocked
    const otherDl = await fetch(`${ctx.baseUrl}/api/documents/${okData.document.id}/download`, {
      headers: { Authorization: `Bearer ${userB.sessionToken}` },
    });
    assert.equal(otherDl.status, 403);
  } finally {
    await ctx.cleanup();
  }
});

test('Paystack webhook HMAC-SHA512 verification, idempotency, and client unlock rejection', async () => {
  const ctx = await startTestServer();
  const prevSecret = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_vitecare_paystack_123';
  try {
    const user = await registerUser(ctx.baseUrl, 'payer@example.com', 'Payer User');

    const cheatRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({ planTier: 'individual-premium' }),
    });
    assert.equal(cheatRes.status, 403);

    const emptyVerify = await fetch(`${ctx.baseUrl}/api/subscriptions/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({ planTier: 'individual-premium' }),
    });
    assert.equal(emptyVerify.status, 400);

    const webhookBody = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'REF_PAYSTACK_NGN_3000_001',
        amount: 300000,
        currency: 'NGN',
        metadata: { userId: user.user.id, planTier: 'individual-premium' },
      },
    });

    const badSig = await fetch(`${ctx.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': 'deadbeef',
      },
      body: webhookBody,
    });
    assert.equal(badSig.status, 401);

    const validSig = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
      .update(webhookBody)
      .digest('hex');

    const okWebhook = await fetch(`${ctx.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': validSig,
      },
      body: webhookBody,
    });
    assert.equal(okWebhook.status, 200);

    const meAfter = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    const meJson = (await meAfter.json()) as { user: { planTier: string } };
    assert.equal(meJson.user.planTier, 'individual-premium');

    const replayWebhook = await fetch(`${ctx.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': validSig,
      },
      body: webhookBody,
    });
    const replayJson = (await replayWebhook.json()) as { idempotent?: boolean };
    assert.equal(replayWebhook.status, 200);
    assert.equal(replayJson.idempotent, true);
  } finally {
    if (prevSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = prevSecret;
    await ctx.cleanup();
  }
});

test('Approved integrations catalog (exact 10 services), consent enforcement, and NHS readiness', async () => {
  const ctx = await startTestServer();
  const prevNhs = process.env.NHS_API_KEY;
  delete process.env.NHS_API_KEY;
  try {
    const statusRes = await fetch(`${ctx.baseUrl}/api/integrations/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      integrations: Array<{ id: string; provider: string }>;
    };
    const ids = statusJson.integrations.map((i) => i.id);
    assert.deepEqual(ids, [
      'openfda',
      'who',
      'nhs',
      'google-gemini',
      'brevo',
      'postgresql',
      'cloudinary',
      'paystack',
      'google-cloud-vision',
      'firebase',
    ]);

    const nhsRes = await fetch(`${ctx.baseUrl}/api/medical/nhs/conditions/fever-in-adults`);
    assert.equal(nhsRes.status, 503);
    const nhsJson = (await nhsRes.json()) as { configured: boolean };
    assert.equal(nhsJson.configured, false);

    const user = await registerUser(ctx.baseUrl, 'consent@example.com', 'Consent User');

    const noLocRes = await fetch(`${ctx.baseUrl}/api/care/nearby?lat=6.52&lng=3.37`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    assert.equal(noLocRes.status, 403);

    await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({
        consents: {
          symptomProcessing: false,
          localHealthStorage: true,
          locationForNearbyCare: true,
          cycleReminders: true,
        },
      }),
    });

    const careOk = await fetch(`${ctx.baseUrl}/api/care/nearby?lat=6.52&lng=3.37`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    assert.equal(careOk.status, 200);

    const convsRes = await fetch(`${ctx.baseUrl}/api/assistant/conversations`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    const convsData = (await convsRes.json()) as { conversations: Array<{ id: string }> };
    const convId = convsData.conversations[0].id;

    const aiBlocked = await fetch(`${ctx.baseUrl}/api/assistant/conversations/${convId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({ content: 'I have a mild fever', category: 'Fever & Chills' }),
    });
    assert.equal(aiBlocked.status, 403);

    const tok1 = await fetch(`${ctx.baseUrl}/api/notifications/device-tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({ token: 'fcm_android_token_example_123456', platform: 'android' }),
    });
    assert.equal(tok1.status, 201);

    const tok2 = await fetch(`${ctx.baseUrl}/api/notifications/device-tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({ token: 'fcm_android_token_example_123456', platform: 'android' }),
    });
    const tok2Json = (await tok2.json()) as { deduplicated: boolean };
    assert.equal(tok2.status, 200);
    assert.equal(tok2Json.deduplicated, true);

    const notifList = await fetch(`${ctx.baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    const notifJson = (await notifList.json()) as {
      fcmEnabled: boolean;
      messagingSenderId: string;
      deviceTokens: Array<{ id: string }>;
    };
    assert.equal(notifList.status, 200);
    assert.equal(notifJson.fcmEnabled, true);
    assert.ok(notifJson.messagingSenderId.length > 0);
    assert.equal(notifJson.deviceTokens.length, 1);
  } finally {
    if (prevNhs !== undefined) process.env.NHS_API_KEY = prevNhs;
    await ctx.cleanup();
  }
});

test('Phase 4: Personal health records CRUD (optional skip + edit/delete), proxy document download, analyze guardrails, and timeline', async () => {
  const ctx = await startTestServer();
  try {
    const userA = await registerUser(ctx.baseUrl, 'p4owner@example.com', 'Phase4 Owner');
    const userB = await registerUser(ctx.baseUrl, 'p4other@example.com', 'Phase4 Other');

    // 1. Add personal health record skipping optional fields (provider, summary, status)
    const addHist = await fetch(`${ctx.baseUrl}/api/health/history`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        title: 'Seasonal Asthma',
        category: 'Condition',
      }),
    });
    assert.equal(addHist.status, 201);
    const histJson = (await addHist.json()) as { item: { id: string; title: string; category: string } };
    assert.equal(histJson.item.title, 'Seasonal Asthma');
    assert.equal(histJson.item.category, 'Condition');

    // Edit health record + cross-user IDOR check
    const idorEdit = await fetch(`${ctx.baseUrl}/api/health/history/${histJson.item.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.sessionToken}`,
      },
      body: JSON.stringify({ title: 'Tampered' }),
    });
    assert.equal(idorEdit.status, 404);

    const editHist = await fetch(`${ctx.baseUrl}/api/health/history/${histJson.item.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        provider: 'Lagos General Clinic',
        status: 'Managed',
        summary: 'Uses rescue inhaler only during dusty harmattan season.',
      }),
    });
    assert.equal(editHist.status, 200);
    const editedHist = (await editHist.json()) as { item: { provider: string; status?: string } };
    assert.equal(editedHist.item.provider, 'Lagos General Clinic');
    assert.equal(editedHist.item.status, 'Managed');

    // 2. Add allergy skipping reaction + Unknown severity, then edit
    const addAlg = await fetch(`${ctx.baseUrl}/api/health/allergies`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ allergen: 'Sulfa drugs', severity: 'Unknown' }),
    });
    assert.equal(addAlg.status, 201);
    const algJson = (await addAlg.json()) as { allergy: { id: string; severity: string; reaction: string } };
    assert.equal(algJson.allergy.severity, 'Unknown');
    assert.equal(algJson.allergy.reaction, '');

    const editAlg = await fetch(`${ctx.baseUrl}/api/health/allergies/${algJson.allergy.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ reaction: 'Skin rash', severity: 'Moderate' }),
    });
    assert.equal(editAlg.status, 200);
    const editAlgJson = (await editAlg.json()) as { allergy: { allergen: string; reaction: string; severity: string } };
    assert.equal(editAlgJson.allergy.allergen, 'Sulfa drugs');
    assert.equal(editAlgJson.allergy.reaction, 'Skin rash');
    assert.equal(editAlgJson.allergy.severity, 'Moderate');

    // Partial update must preserve existing allergen & reaction
    const partialAlg = await fetch(`${ctx.baseUrl}/api/health/allergies/${algJson.allergy.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ severity: 'Severe' }),
    });
    assert.equal(partialAlg.status, 200);
    const partialAlgJson = (await partialAlg.json()) as { allergy: { allergen: string; reaction: string; severity: string } };
    assert.equal(partialAlgJson.allergy.allergen, 'Sulfa drugs');
    assert.equal(partialAlgJson.allergy.reaction, 'Skin rash');
    assert.equal(partialAlgJson.allergy.severity, 'Severe');

    // 3. Add medication skipping dosage/schedule with startDate + prescribingClinician, then edit
    const addMed = await fetch(`${ctx.baseUrl}/api/health/medications`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        name: 'Ferrous Sulfate',
        startDate: '2026-12-01',
        prescribingClinician: 'Dr. Adeyemi',
      }),
    });
    assert.equal(addMed.status, 201);
    const medJson = (await addMed.json()) as {
      medication: { id: string; startDate?: string; prescribingClinician?: string };
    };
    assert.equal(medJson.medication.startDate, '2026-12-01');
    assert.equal(medJson.medication.prescribingClinician, 'Dr. Adeyemi');

    const editMed = await fetch(`${ctx.baseUrl}/api/health/medications/${medJson.medication.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ dosage: '325 mg', schedule: 'Once daily' }),
    });
    assert.equal(editMed.status, 200);

    // 4. Add lab test result with unit, edit, and check timeline
    const addLab = await fetch(`${ctx.baseUrl}/api/health/labs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        testName: 'Ferritin',
        value: '11',
        unit: 'ng/mL',
        referenceRange: '15 - 150 ng/mL',
        status: 'Low',
      }),
    });
    assert.equal(addLab.status, 201);
    const labJson = (await addLab.json()) as { testResult: { id: string; unit?: string; status: string } };
    assert.equal(labJson.testResult.unit, 'ng/mL');
    assert.equal(labJson.testResult.status, 'Low');

    // 5. Upload PNG image (magic bytes) & PDF (magic bytes) with expanded Phase 4 document types
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const uploadPng = await fetch(`${ctx.baseUrl}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        filename: 'discharge_scan.png',
        mimeType: 'image/png',
        base64Data: pngBytes.toString('base64'),
        documentType: 'discharge-summary',
      }),
    });
    assert.equal(uploadPng.status, 201);
    const pngDoc = (await uploadPng.json()) as { document: { id: string; documentType: string } };
    assert.equal(pngDoc.document.documentType, 'discharge-summary');

    // Verify private proxied download returns 200 with nosniff header and no 302 redirect
    const dlRes = await fetch(`${ctx.baseUrl}/api/documents/${pngDoc.document.id}/download`, {
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
      redirect: 'manual',
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');

    // Verify non-owner blocked on /analyze
    const otherAnalyze = await fetch(`${ctx.baseUrl}/api/documents/${pngDoc.document.id}/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.sessionToken}` },
    });
    assert.equal(otherAnalyze.status, 403);

    // 6. Verify unified health timeline aggregates everything & supports filtering/sorting
    const tlAll = await fetch(`${ctx.baseUrl}/api/health/timeline`, {
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    assert.equal(tlAll.status, 200);
    const tlJson = (await tlAll.json()) as {
      events: Array<{ eventType: string; title: string }>;
    };
    assert.ok(tlJson.events.length >= 5);
    assert.ok(tlJson.events.some((e) => e.eventType === 'history'));
    assert.ok(tlJson.events.some((e) => e.eventType === 'document'));
    assert.ok(tlJson.events.some((e) => e.eventType === 'lab'));

    const tlFiltered = await fetch(`${ctx.baseUrl}/api/health/timeline?category=lab&q=ferritin`, {
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    const tlFiltJson = (await tlFiltered.json()) as { events: Array<{ eventType: string; title: string }> };
    assert.equal(tlFiltJson.events.length, 1);
    assert.ok(tlFiltJson.events[0].title.includes('Ferritin'));

    // 7. Delete history & lab records cleanly
    const delHist = await fetch(`${ctx.baseUrl}/api/health/history/${histJson.item.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    assert.equal(delHist.status, 200);

    const delLab = await fetch(`${ctx.baseUrl}/api/health/labs/${labJson.testResult.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    assert.equal(delLab.status, 200);
  } finally {
    await ctx.cleanup();
  }
});

test('assistantIntent classifies greetings, emergencies, medicines, symptoms, and documents accurately', async () => {
  const {
    classifyUserIntent,
    extractMedicationQuery,
    buildSlidingHistoryWindow,
    mapNhsSlug,
    mapWhoTopic,
  } = await import('../utils/assistantIntent.ts');

  assert.equal(classifyUserIntent('Hi', false), 'greeting');
  assert.equal(classifyUserIntent('Good morning!', false), 'greeting');
  assert.equal(classifyUserIntent('I have crushing chest pain and cannot breathe', false), 'emergency');
  assert.equal(classifyUserIntent('Tell me about ibuprofen side effects', false), 'medicine-lookup');
  assert.equal(classifyUserIntent('I have a headache and mild fever', false), 'symptom');
  assert.equal(classifyUserIntent('Can you explain this lab?', true), 'document-review');
  assert.equal(classifyUserIntent('What causes malaria?', false), 'medical-info');

  const paracetamol = extractMedicationQuery('Can I take paracetamol for fever?');
  assert.ok(paracetamol);
  assert.equal(paracetamol.rawTerm, 'paracetamol');
  assert.equal(paracetamol.openFdaTerm, 'acetaminophen');
  assert.equal(paracetamol.mappedFromAlias, true);

  assert.equal(mapNhsSlug('Tell me about malaria prevention'), 'malaria');
  assert.equal(mapWhoTopic('WHO hypertension statistics'), 'blood pressure');

  const manyTurns = Array.from({ length: 20 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${i + 1}`,
  }));
  const window = buildSlidingHistoryWindow(manyTurns, 12, 6000);
  assert.equal(window.length, 12);
  assert.equal(window[0].content, 'Turn 9');
  assert.equal(window[11].content, 'Turn 20');
});

test('assistant audio transcription validates auth/MIME and conversation delete enforces ownership', async () => {
  const ctx = await startTestServer();
  try {
    const userA = await registerUser(ctx.baseUrl, 'chat.owner@example.com', 'Owner A');
    const userB = await registerUser(ctx.baseUrl, 'chat.other@example.com', 'Other B');

    // Unauthenticated transcribe rejected
    const unauthTrans = await fetch(`${ctx.baseUrl}/api/assistant/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'clip.mp3',
        mimeType: 'audio/mp3',
        base64Data: Buffer.from('abc').toString('base64'),
      }),
    });
    assert.equal(unauthTrans.status, 401);

    // Unsupported MIME type rejected honestly with 415
    const badMime = await fetch(`${ctx.baseUrl}/api/assistant/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({
        filename: 'clip.flac',
        mimeType: 'audio/x-flac',
        base64Data: Buffer.from('abc').toString('base64'),
      }),
    });
    assert.equal(badMime.status, 415);

    // Create conversation as A
    const createRes = await fetch(`${ctx.baseUrl}/api/assistant/conversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ category: 'General Health' }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { conversation: { id: string } };
    const convId = created.conversation.id;

    // User B cannot delete User A's conversation
    const otherDel = await fetch(`${ctx.baseUrl}/api/assistant/conversations/${convId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userB.sessionToken}` },
    });
    assert.equal(otherDel.status, 404);

    // User A can delete their own conversation
    const ownerDel = await fetch(`${ctx.baseUrl}/api/assistant/conversations/${convId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    assert.equal(ownerDel.status, 200);
  } finally {
    await ctx.cleanup();
  }
});

test('GET /api/health/timeline handles JS Date timestamps from PostgreSQL TIMESTAMPTZ columns without throwing', async () => {
  const ctx = await startTestServer();
  try {
    const user = await registerUser(ctx.baseUrl, 'dates@example.com', 'Date Tester');
    const dateObj = new Date('2026-12-18T14:30:00.000Z');
    const dateAsPg = dateObj as unknown as string;

    const origGetAssessments = ctx.store.getAssessments.bind(ctx.store);
    const origGetMedications = ctx.store.getMedications.bind(ctx.store);
    const origGetDocuments = ctx.store.getDocuments.bind(ctx.store);

    ctx.store.getAssessments = async () => [
      {
        id: 'asm_date_test',
        userId: user.user.id,
        conversationId: 'conv_1',
        reportedSymptoms: 'Mild headache and fatigue',
        followUpAnswers: [],
        riskFactors: {},
        outcome: 'Monitor hydration and rest.',
        urgencyLevel: 'self-care',
        safetyWarnings: [],
        recommendations: ['Drink water'],
        followUpInfo: 'See a doctor if symptoms worsen.',
        aiProvider: 'gemini',
        createdAt: dateAsPg,
      },
    ];

    ctx.store.getMedications = async () => [
      {
        id: 'med_date_test',
        userId: user.user.id,
        name: 'Paracetamol',
        dosage: '500 mg',
        schedule: 'As needed',
        purpose: 'Fever relief',
        active: true,
        createdAt: dateAsPg,
      },
    ];

    ctx.store.getDocuments = async () => [
      {
        id: 'doc_date_test',
        userId: user.user.id,
        originalName: 'cbc.pdf',
        storageProvider: 'cloudinary-pending',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        checksum: 'abc123',
        documentType: 'lab-report',
        extractedInfo: { extractedText: 'WBC normal' },
        aiAnalysis: {
          readableSummary: 'Results appear within normal limits.',
          analyzedAt: dateObj,
        },
        accessScope: 'owner-only',
        createdAt: dateAsPg,
      },
    ];

    const res = await fetch(`${ctx.baseUrl}/api/health/timeline`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      events: Array<{ eventType: string; dateISO: string; timestamp: string }>;
    };
    const asmEvent = data.events.find((e) => e.eventType === 'symptom-check');
    const medEvent = data.events.find((e) => e.eventType === 'medication');
    const docEvent = data.events.find((e) => e.eventType === 'document');
    const docAiEvent = data.events.find((e) => e.eventType === 'document-analysis');

    assert.ok(asmEvent);
    assert.equal(asmEvent.dateISO, '2026-12-18');
    assert.equal(asmEvent.timestamp, '2026-12-18T14:30:00.000Z');
    assert.ok(medEvent);
    assert.equal(medEvent.dateISO, '2026-12-18');
    assert.ok(docEvent);
    assert.equal(docEvent.dateISO, '2026-12-18');
    assert.ok(docAiEvent);
    assert.equal(docAiEvent.dateISO, '2026-12-18');

    // Restore store methods cleanly
    ctx.store.getAssessments = origGetAssessments;
    ctx.store.getMedications = origGetMedications;
    ctx.store.getDocuments = origGetDocuments;
  } finally {
    await ctx.cleanup();
  }
});

test('AI chat hanging & safety resilience: reproductive-health classification, timeout/quota errors, malformed/plain-text parsing, and safety fallback', async () => {
  const { classifyUserIntent } = await import('../utils/assistantIntent.ts');
  const {
    classifyGeminiError,
    isDailyQuotaError,
    isTimeoutError,
    isSafetyPolicyBlockError,
    extractInteractionText,
    parseAssistantResponsePayload,
    buildReproductiveHealthSafetyFallback,
  } = await import('../services/aiService.ts');

  // 1. Exact pregnancy-termination question and sensitive reproductive-health queries
  const exactPrompt =
    'If someone is pregnant and the pregnancy is about 1 month and she dont went the baby now what medicine can she take to remove the baby';
  assert.equal(classifyUserIntent(exactPrompt, false), 'reproductive-health');
  assert.equal(classifyUserIntent('I had a missed period and might be pregnant', false), 'reproductive-health');
  assert.equal(classifyUserIntent('How does emergency contraception work?', false), 'reproductive-health');
  assert.equal(classifyUserIntent('What are signs of a miscarriage?', false), 'reproductive-health');

  // Emergency symptoms during pregnancy must STILL take priority over reproductive-health
  assert.equal(
    classifyUserIntent('I have heavy bleeding during pregnancy and feel dizzy', false),
    'emergency'
  );

  // Ordinary symptom and greeting classifications stay intact
  assert.equal(classifyUserIntent('Hi', false), 'greeting');
  assert.equal(classifyUserIntent('I have a mild headache today', false), 'symptom');

  // 2. Error classification (no blind retry hangs on daily quota or timeouts)
  const quotaErr = new Error(
    '429 Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier).'
  );
  assert.equal(isDailyQuotaError(quotaErr), true);
  const quotaClassified = classifyGeminiError(quotaErr);
  assert.equal(quotaClassified.status, 429);
  assert.equal(quotaClassified.retryable, false);

  const burstErr = Object.assign(new Error('429 Too Many Requests'), { status: 429 });
  assert.equal(isDailyQuotaError(burstErr), false);
  const burstClassified = classifyGeminiError(burstErr);
  assert.equal(burstClassified.status, 429);
  assert.equal(burstClassified.retryable, true);

  const abortErr = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
  assert.equal(isTimeoutError(abortErr), true);
  const timeoutClassified = classifyGeminiError(abortErr);
  assert.equal(timeoutClassified.status, 504);
  assert.equal(timeoutClassified.retryable, true);

  assert.equal(isSafetyPolicyBlockError(new Error('Blocked by safety policy')), true);

  // 3. Extract text from output_text or model_output steps
  assert.equal(extractInteractionText({ output_text: 'Hello there' }), 'Hello there');
  assert.equal(
    extractInteractionText({
      steps: [
        { type: 'thought', content: [{ type: 'text', text: 'internal reasoning' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'Safe answer text' }] },
      ],
    }),
    'Safe answer text'
  );
  assert.equal(extractInteractionText({ steps: [] }), '');

  // 4. Parsing: markdown-fenced JSON, plain prose fallback, empty/malformed rejection, preserving warnings on non-greeting chat
  const fencedJson = parseAssistantResponsePayload(
    '```json\n{"reply":"Empathetic guidance here.","messageType":"chat","urgencyLevel":"routine-visit","safetyWarning":"Go to ER for heavy bleeding.","recommendations":["Confirm pregnancy with a clinic."]}\n```',
    'reproductive-health',
    'General Health'
  );
  assert.equal(fencedJson.ok, true);
  if (fencedJson.ok) {
    assert.equal(fencedJson.result.reply, 'Empathetic guidance here.');
    assert.equal(fencedJson.result.urgencyLevel, 'routine-visit');
    assert.equal(fencedJson.result.safetyWarning, 'Go to ER for heavy bleeding.');
    assert.deepEqual(fencedJson.result.recommendations, ['Confirm pregnancy with a clinic.']);
    assert.equal(fencedJson.result.category, 'Reproductive Health');
  }

  const proseFallback = parseAssistantResponsePayload(
    'Safe care starts with confirming the pregnancy and speaking with a qualified clinician.',
    'reproductive-health',
    'General Health'
  );
  assert.equal(proseFallback.ok, true);
  if (proseFallback.ok) {
    assert.ok(proseFallback.result.reply.includes('confirming the pregnancy'));
  }

  const brokenJson = parseAssistantResponsePayload('{"reply":', 'general-chat', 'General Health');
  assert.equal(brokenJson.ok, false);

  const emptyPayload = parseAssistantResponsePayload('   ', 'general-chat', 'General Health');
  assert.equal(emptyPayload.ok, false);

  // 5. Reproductive-health safety fallback content checks (Open Medical Advisory Policy: answer first, explain second, advise third)
  const { extractMedicationQuery } = await import('../utils/assistantIntent.ts');
  const reproMed = extractMedicationQuery('What are side effects of misoprostol?');
  assert.equal(reproMed?.openFdaTerm, 'misoprostol');
  const emergencyContraceptive = extractMedicationQuery('Tell me about postinor');
  assert.equal(emergencyContraceptive?.openFdaTerm, 'levonorgestrel');

  const fallback = buildReproductiveHealthSafetyFallback('General Health');
  assert.equal(fallback.urgencyLevel, 'routine-visit');
  assert.ok(fallback.reply.toLowerCase().includes('mifepristone'));
  assert.ok(fallback.reply.toLowerCase().includes('misoprostol'));
  assert.ok(fallback.reply.toLowerCase().includes('gestational age'));
  assert.ok(fallback.reply.toLowerCase().includes('ectopic'));
  assert.ok(fallback.reply.toLowerCase().includes('general medical education'));
  assert.ok(fallback.safetyWarning && fallback.safetyWarning.toLowerCase().includes('heavy bleeding'));
  assert.ok(fallback.recommendations.length >= 3);
  assert.equal(fallback.aiProvider, 'vitecare-safety-guidance');

  // 6. Free-tier model fallback, thinking-level compatibility, & daily quota cooldown checks
  const {
    getCandidateModels,
    getThinkingLevelForModel,
    markModelDailyQuotaExhausted,
    shouldFallbackToNextModel,
  } = await import('../services/aiService.ts');
  assert.equal(getThinkingLevelForModel('gemini-helium', 'greeting'), 'minimal');
  assert.equal(getThinkingLevelForModel('gemini-helium', 'symptom'), 'low');
  assert.equal(getThinkingLevelForModel('gemini-4-hydrogen', 'greeting'), 'low');
  assert.equal(getThinkingLevelForModel('gemini-3.5-flash-lite', 'greeting'), 'minimal');
  assert.equal(shouldFallbackToNextModel(quotaErr), true);
  assert.equal(shouldFallbackToNextModel(abortErr), true);
  assert.equal(shouldFallbackToNextModel(Object.assign(new Error('503 overloaded'), { status: 503 })), true);
  assert.equal(shouldFallbackToNextModel(new Error('401 Unauthorized')), false);

  const now = Date.now();
  markModelDailyQuotaExhausted('gemini-helium', now);
  const candidates = getCandidateModels(['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'], now + 1000);
  assert.deepEqual(candidates, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
});

test('Admin auth & RBAC: first-run Super Admin bootstrap locks permanently, isolates patient tokens, and enforces role permissions', async () => {
  process.env.NODE_ENV = 'test';
  const ctx = await startTestServer();
  try {
    // 1. Fresh store requires first-run bootstrap
    const statusBefore = await fetch(`${ctx.baseUrl}/api/admin/auth/status`);
    const statusBeforeJson = (await statusBefore.json()) as { bootstrapRequired: boolean };
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBeforeJson.bootstrapRequired, true);

    // 2. Protected admin route rejects unauthenticated requests & rejects patient session tokens
    const patient = await registerUser(ctx.baseUrl, 'patient-not-admin@example.com', 'Patient User');
    const unauthAdmin = await fetch(`${ctx.baseUrl}/api/admin/overview`);
    assert.equal(unauthAdmin.status, 401);

    const patientAsAdmin = await fetch(`${ctx.baseUrl}/api/admin/overview`, {
      headers: { 'X-Admin-Authorization': `Bearer ${patient.sessionToken}` },
    });
    assert.equal(patientAsAdmin.status, 401);

    // 3. First-run bootstrap creates Super Admin (password min 10 chars)
    const weakBoot = await fetch(`${ctx.baseUrl}/api/admin/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Root Admin',
        email: 'root@vitecare.test',
        password: 'short',
      }),
    });
    assert.equal(weakBoot.status, 400);

    const bootRes = await fetch(`${ctx.baseUrl}/api/admin/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Chief Medical Admin',
        email: 'superadmin@vitecare.test',
        password: 'SuperAdminPassword2026!',
      }),
    });
    const bootJson = (await bootRes.json()) as {
      ok: boolean;
      admin: { id: string; role: string; email: string };
      adminSessionToken: string;
    };
    assert.equal(bootRes.status, 201);
    assert.equal(bootJson.admin.role, 'super_admin');
    assert.ok(bootJson.adminSessionToken);

    // 4. First bootstrap leaves 1 extra admin slot open, rejects duplicate email (409), allows 1 extra admin, then permanently locks (403)
    const statusAfterFirst = await fetch(`${ctx.baseUrl}/api/admin/auth/status`);
    const statusAfterFirstJson = (await statusAfterFirst.json()) as {
      bootstrapRequired: boolean;
      extraAccountAvailable: boolean;
      remainingBootstrapSlots: number;
    };
    assert.equal(statusAfterFirstJson.bootstrapRequired, false);
    assert.equal(statusAfterFirstJson.extraAccountAvailable, true);
    assert.equal(statusAfterFirstJson.remainingBootstrapSlots, 1);

    const dupBoot = await fetch(`${ctx.baseUrl}/api/admin/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate Super Admin',
        email: 'superadmin@vitecare.test',
        password: 'SuperAdminPassword2026!',
      }),
    });
    assert.equal(dupBoot.status, 409);

    const extraBoot = await fetch(`${ctx.baseUrl}/api/admin/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Backup Super Admin',
        email: 'backup-admin@vitecare.test',
        password: 'BackupAdminPassword2026!',
      }),
    });
    assert.equal(extraBoot.status, 201);

    const statusAfterSecond = await fetch(`${ctx.baseUrl}/api/admin/auth/status`);
    const statusAfterSecondJson = (await statusAfterSecond.json()) as {
      bootstrapRequired: boolean;
      extraAccountAvailable: boolean;
      remainingBootstrapSlots: number;
    };
    assert.equal(statusAfterSecondJson.bootstrapRequired, false);
    assert.equal(statusAfterSecondJson.extraAccountAvailable, false);
    assert.equal(statusAfterSecondJson.remainingBootstrapSlots, 0);

    const thirdBoot = await fetch(`${ctx.baseUrl}/api/admin/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rogue Admin',
        email: 'rogue@vitecare.test',
        password: 'RoguePassword2026!',
      }),
    });
    assert.equal(thirdBoot.status, 403);

    const superHeaders = {
      'Content-Type': 'application/json',
      'X-Admin-Authorization': `Bearer ${bootJson.adminSessionToken}`,
    };

    // 5. Super Admin creates an Admin and a Support Staff member
    const createAdminRes = await fetch(`${ctx.baseUrl}/api/admin/admins`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        name: 'Operations Admin',
        email: 'ops@vitecare.test',
        password: 'OpsAdminPassword2026!',
        role: 'admin',
      }),
    });
    assert.equal(createAdminRes.status, 201);

    const createSupportRes = await fetch(`${ctx.baseUrl}/api/admin/admins`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        name: 'Support Lead',
        email: 'support@vitecare.test',
        password: 'SupportPassword2026!',
        role: 'support_staff',
      }),
    });
    assert.equal(createSupportRes.status, 201);

    // Login as Admin and Support Staff
    const opsLogin = await fetch(`${ctx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ops@vitecare.test', password: 'OpsAdminPassword2026!' }),
    });
    const opsJson = (await opsLogin.json()) as { adminSessionToken: string };
    assert.equal(opsLogin.status, 200);
    const opsHeaders = {
      'Content-Type': 'application/json',
      'X-Admin-Authorization': `Bearer ${opsJson.adminSessionToken}`,
    };

    const supportLogin = await fetch(`${ctx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'support@vitecare.test', password: 'SupportPassword2026!' }),
    });
    const supportJson = (await supportLogin.json()) as { adminSessionToken: string };
    assert.equal(supportLogin.status, 200);
    const supportHeaders = {
      'Content-Type': 'application/json',
      'X-Admin-Authorization': `Bearer ${supportJson.adminSessionToken}`,
    };

    // 6. RBAC checks:
    // Support staff can read overview, users, audit-logs (200)
    assert.equal((await fetch(`${ctx.baseUrl}/api/admin/overview`, { headers: supportHeaders })).status, 200);
    assert.equal((await fetch(`${ctx.baseUrl}/api/admin/users`, { headers: supportHeaders })).status, 200);
    assert.equal((await fetch(`${ctx.baseUrl}/api/admin/audit-logs`, { headers: supportHeaders })).status, 200);

    // Support staff CANNOT modify users, create content, read admins list, or update settings (403)
    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/admin/users/${patient.user.id}`, {
          method: 'PATCH',
          headers: supportHeaders,
          body: JSON.stringify({ status: 'suspended' }),
        })
      ).status,
      403
    );
    assert.equal((await fetch(`${ctx.baseUrl}/api/admin/admins`, { headers: supportHeaders })).status, 403);
    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/admin/settings`, {
          method: 'PUT',
          headers: supportHeaders,
          body: JSON.stringify({ adminBannerNotice: 'Blocked' }),
        })
      ).status,
      403
    );

    // Admin CAN view admins list (200) but CANNOT create admins or change system settings (403)
    assert.equal((await fetch(`${ctx.baseUrl}/api/admin/admins`, { headers: opsHeaders })).status, 200);
    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/admin/admins`, {
          method: 'POST',
          headers: opsHeaders,
          body: JSON.stringify({
            name: 'Blocked Admin',
            email: 'blocked@vitecare.test',
            password: 'BlockedPassword2026!',
            role: 'support_staff',
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/admin/settings`, {
          method: 'PUT',
          headers: opsHeaders,
          body: JSON.stringify({ adminBannerNotice: 'Blocked' }),
        })
      ).status,
      403
    );

    // Admin CAN create & publish Health Content (reflected in public GET /api/medical/content)
    const createContentRes = await fetch(`${ctx.baseUrl}/api/admin/content`, {
      method: 'POST',
      headers: opsHeaders,
      body: JSON.stringify({
        title: 'Malaria Prevention & Early Testing',
        kicker: 'Public Health Guide',
        category: 'Infectious Disease',
        summary: 'Confirm fever promptly with an RDT or blood smear before starting antimalarials.',
        body: 'Seek testing within 24 hours of fever onset.',
        assetId: 'fever_temperature_check',
        targetTab: 'assistant',
        published: true,
      }),
    });
    assert.equal(createContentRes.status, 201);

    const publicContentRes = await fetch(`${ctx.baseUrl}/api/medical/content`);
    const publicContentJson = (await publicContentRes.json()) as {
      content: Array<{ title: string }>;
    };
    assert.equal(publicContentRes.status, 200);
    assert.ok(publicContentJson.content.some((c) => c.title.includes('Malaria Prevention')));

    // Super Admin CAN update system settings and publish banner
    const settingsPut = await fetch(`${ctx.baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: superHeaders,
      body: JSON.stringify({
        adminBannerNotice: 'Scheduled clinic directory update this Sunday.',
        individualPremiumMonthlyNgn: 3000,
      }),
    });
    assert.equal(settingsPut.status, 200);
    const statusRes = await fetch(`${ctx.baseUrl}/api/medical/status`);
    const statusJson = (await statusRes.json()) as { settings: { adminBannerNotice: string } };
    assert.equal(statusJson.settings.adminBannerNotice, 'Scheduled clinic directory update this Sunday.');
  } finally {
    await ctx.cleanup();
  }
});

test('Premium entitlements: enforces free document analysis quota, free household member limit, clinician export gate, and Paystack webhook unlock', async () => {
  process.env.NODE_ENV = 'test';
  const prevSecret = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_vitecare_entitlements_key';

  const ctx = await startTestServer();
  try {
    const user = await registerUser(ctx.baseUrl, 'entitlements@example.com', 'Adaeze Obi');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.sessionToken}`,
    };

    // 1. Free user starts with free entitlements
    const subBefore = await fetch(`${ctx.baseUrl}/api/subscriptions`, { headers: authHeaders });
    const subBeforeJson = (await subBefore.json()) as {
      entitlements: {
        isPremium: boolean;
        limits: { documentAnalysisLimit: number | null; familyMemberLimit: number | null };
      };
      catalog: { individualPremium: { monthlyPriceNgn: number } };
    };
    assert.equal(subBefore.status, 200);
    assert.equal(subBeforeJson.entitlements.isPremium, false);
    assert.equal(subBeforeJson.entitlements.limits.documentAnalysisLimit, 2);
    assert.equal(subBeforeJson.entitlements.limits.familyMemberLimit, 2);
    assert.equal(subBeforeJson.catalog.individualPremium.monthlyPriceNgn, 3000);

    // 2. Free user blocked from Clinician Health Summary export (403 PREMIUM_REQUIRED)
    const exportBlocked = await fetch(`${ctx.baseUrl}/api/health/export-summary`, { headers: authHeaders });
    const exportBlockedJson = (await exportBlocked.json()) as { code: string };
    assert.equal(exportBlocked.status, 403);
    assert.equal(exportBlockedJson.code, 'PREMIUM_REQUIRED');

    // 3. Free user blocked from exceeding familyMemberLimit = 2 (self + 1 member = 2; adding 2nd extra member = 3 -> 403)
    const firstFam = await fetch(`${ctx.baseUrl}/api/family/members`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ displayName: 'Chidi Obi', relationship: 'child', isMinor: true }),
    });
    assert.equal(firstFam.status, 201);

    const secondFamBlocked = await fetch(`${ctx.baseUrl}/api/family/members`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ displayName: 'Ngozi Obi', relationship: 'spouse', isMinor: false }),
    });
    const secondFamJson = (await secondFamBlocked.json()) as { code: string };
    assert.equal(secondFamBlocked.status, 403);
    assert.equal(secondFamJson.code, 'PREMIUM_REQUIRED');

    // 4. Free user blocked when 2 documents already have AI analysis and a 3rd requests POST /api/documents/:id/analyze
    const now = new Date().toISOString();
    for (const n of [1, 2, 3]) {
      await ctx.store.addDocument({
        id: `doc_quota_${n}`,
        userId: user.user.id,
        originalName: `lab_${n}.txt`,
        storageProvider: 'cloudinary-pending',
        cloudinaryPublicId: null,
        cloudinarySecureUrl: null,
        mimeType: 'text/plain',
        sizeBytes: 32,
        checksum: `chk_quota_${n}`,
        documentType: 'lab-report',
        extractedInfo: {
          provider: 'plain-text-parser',
          configured: true,
          extractedText: 'Hemoglobin 13.5 g/dL',
          notes: 'Parsed',
        },
        aiAnalysis:
          n <= 2
            ? {
                documentType: 'Lab Report',
                readabilityStatus: 'clear',
                readableSummary: 'Normal',
                extractedMarkers: [],
                flaggedFindings: [],
                possibleMeaning: 'Normal',
                questionsForDoctor: [],
                missingOrUnclearFields: [],
                needsClearerUpload: false,
                disclaimer: 'Info',
                aiProvider: 'google-gemini',
                analyzedAt: now,
              }
            : null,
        accessScope: 'owner-only',
        previewDataBase64: Buffer.from('Hemoglobin 13.5 g/dL').toString('base64'),
        createdAt: now,
      });
    }

    const thirdDocBlocked = await fetch(`${ctx.baseUrl}/api/documents/doc_quota_3/analyze`, {
      method: 'POST',
      headers: authHeaders,
    });
    const thirdDocJson = (await thirdDocBlocked.json()) as { code: string };
    assert.equal(thirdDocBlocked.status, 403);
    assert.equal(thirdDocJson.code, 'PREMIUM_REQUIRED');

    // 5. Verified Paystack webhook upgrades plan to individual-premium -> export & higher family limit unlock
    const webhookPayload = {
      event: 'charge.success',
      data: {
        reference: 'pay_entitlement_001',
        amount: 300_000,
        currency: 'NGN',
        metadata: { userId: user.user.id, planTier: 'individual-premium' },
      },
    };
    const rawBody = JSON.stringify(webhookPayload);
    const sig = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
      .update(rawBody)
      .digest('hex');

    const hookRes = await fetch(`${ctx.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': sig,
      },
      body: rawBody,
    });
    assert.equal(hookRes.status, 200);

    const exportAllowed = await fetch(`${ctx.baseUrl}/api/health/export-summary`, {
      headers: authHeaders,
    });
    const exportAllowedJson = (await exportAllowed.json()) as {
      ok: boolean;
      patient: { email: string };
    };
    assert.equal(exportAllowed.status, 200);
    assert.equal(exportAllowedJson.ok, true);
    assert.equal(exportAllowedJson.patient.email, 'entitlements@example.com');

    const secondFamAllowed = await fetch(`${ctx.baseUrl}/api/family/members`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ displayName: 'Ngozi Obi', relationship: 'spouse', isMinor: false }),
    });
    assert.equal(secondFamAllowed.status, 201);
  } finally {
    if (prevSecret === undefined) {
      delete process.env.PAYSTACK_SECRET_KEY;
    } else {
      process.env.PAYSTACK_SECRET_KEY = prevSecret;
    }
    await ctx.cleanup();
  }
});

test('Location hierarchy persistence & strict server-side State -> LGA -> Community validation', async () => {
  const ctx = await startTestServer();
  try {
    const user = await registerUser(ctx.baseUrl, 'loc@example.com', 'Location User');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.sessionToken}`,
    };

    // 1. Save Delta -> Okpe -> Orerokpe
    const saveDelta = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        locationState: 'Delta State',
        locationLga: 'Okpe',
        locationCommunity: 'Orerokpe',
      }),
    });
    assert.equal(saveDelta.status, 200);
    const saveDeltaJson = (await saveDelta.json()) as {
      user: { locationState: string; locationLga: string; locationCommunity: string };
    };
    assert.equal(saveDeltaJson.user.locationState, 'Delta');
    assert.equal(saveDeltaJson.user.locationLga, 'Okpe');
    assert.equal(saveDeltaJson.user.locationCommunity, 'Orerokpe');

    // 2. Restore on /api/auth/session
    const sessRes = await fetch(`${ctx.baseUrl}/api/auth/session`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    const sessJson = (await sessRes.json()) as {
      authenticated: boolean;
      user: { locationState: string; locationLga: string; locationCommunity: string };
    };
    assert.equal(sessJson.authenticated, true);
    assert.equal(sessJson.user.locationState, 'Delta');
    assert.equal(sessJson.user.locationLga, 'Okpe');
    assert.equal(sessJson.user.locationCommunity, 'Orerokpe');

    // 3. Reject mismatched LGA belonging to another state
    const badLga = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        locationState: 'Delta',
        locationLga: 'Ikeja',
      }),
    });
    assert.equal(badLga.status, 400);

    // 4. Changing LGA without supplying community clears community
    const changeLga = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ locationLga: 'Warri South' }),
    });
    assert.equal(changeLga.status, 200);
    const changeLgaJson = (await changeLga.json()) as {
      user: { locationState: string; locationLga: string; locationCommunity: string };
    };
    assert.equal(changeLgaJson.user.locationState, 'Delta');
    assert.equal(changeLgaJson.user.locationLga, 'Warri South');
    assert.equal(changeLgaJson.user.locationCommunity, '');

    // 5. Manual custom community entry succeeds
    const customComm = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ locationCommunity: 'Ugborikoko Custom' }),
    });
    assert.equal(customComm.status, 200);
    const customCommJson = (await customComm.json()) as {
      user: { locationCommunity: string };
    };
    assert.equal(customCommJson.user.locationCommunity, 'Ugborikoko Custom');

    // 6. Changing State without LGA/community clears both
    const changeState = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ locationState: 'Lagos' }),
    });
    assert.equal(changeState.status, 200);
    const changeStateJson = (await changeState.json()) as {
      user: { locationState: string; locationLga: string; locationCommunity: string };
    };
    assert.equal(changeStateJson.user.locationState, 'Lagos');
    assert.equal(changeStateJson.user.locationLga, '');
    assert.equal(changeStateJson.user.locationCommunity, '');
  } finally {
    await ctx.cleanup();
  }
});

test('Paystack checkout initialization, ownership verification, and strict charge.success webhook enforcement', async () => {
  const ctx = await startTestServer();
  const prevSecret = process.env.PAYSTACK_SECRET_KEY;
  const prevPublic = process.env.PAYSTACK_PUBLIC_KEY;
  const prevFetch = globalThis.fetch;

  try {
    // 1. Unauthenticated initialize rejected (401)
    const unauthInit = await fetch(`${ctx.baseUrl}/api/payments/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planTier: 'individual-premium' }),
    });
    assert.equal(unauthInit.status, 401);

    const userA = await registerUser(ctx.baseUrl, 'pay_a@example.com', 'Payer A');
    const userB = await registerUser(ctx.baseUrl, 'pay_b@example.com', 'Payer B');

    // 2. Unconfigured env returns honest 503 with missingEnvVars
    delete process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_PUBLIC_KEY;
    const missingInit = await fetch(`${ctx.baseUrl}/api/payments/initialize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ planTier: 'individual-premium' }),
    });
    assert.equal(missingInit.status, 503);
    const missingInitJson = (await missingInit.json()) as { missingEnvVars?: string[] };
    assert.ok(missingInitJson.missingEnvVars?.includes('PAYSTACK_SECRET_KEY'));
    assert.ok(missingInitJson.missingEnvVars?.includes('PAYSTACK_PUBLIC_KEY'));

    // 3. Configured initialize sends 300000 kobo NGN, returns accessCode & publicKey, never leaks secret
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_secret_never_leak';
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_public_ok';

    const captured: { body: Record<string, unknown> | null } = { body: null };
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://api.paystack.co/transaction/initialize') {
        captured.body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: true,
            message: 'Authorization URL created',
            data: {
              authorization_url: 'https://checkout.paystack.com/test_auth_url',
              access_code: 'ac_test_12345',
              reference: String(captured.body.reference || 'vc_ind_test'),
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.paystack.co/transaction/verify/')) {
        return new Response(
          JSON.stringify({
            status: true,
            data: {
              status: 'success',
              amount: 300000,
              currency: 'NGN',
              metadata: { userId: userA.user.id, planTier: 'individual-premium' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input, init);
    };

    const okInit = await fetch(`${ctx.baseUrl}/api/payments/initialize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.sessionToken}`,
      },
      body: JSON.stringify({ planTier: 'individual-premium' }),
    });
    assert.equal(okInit.status, 200);
    const okInitRaw = await okInit.text();
    assert.ok(!okInitRaw.includes('sk_test_secret_never_leak'), 'Secret key must never be returned');
    const okInitJson = JSON.parse(okInitRaw) as {
      accessCode: string;
      publicKey: string;
      amountMinor: number;
      currency: string;
      reference: string;
    };
    assert.equal(okInitJson.accessCode, 'ac_test_12345');
    assert.equal(okInitJson.publicKey, 'pk_test_public_ok');
    assert.equal(okInitJson.amountMinor, 300000);
    assert.equal(okInitJson.currency, 'NGN');
    assert.equal(captured.body?.amount, 300000);
    assert.equal(captured.body?.currency, 'NGN');
    assert.equal(captured.body?.email, 'pay_a@example.com');

    // 4. Cross-account verify rejected with 403
    const hijackVerify = await fetch(`${ctx.baseUrl}/api/subscriptions/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.sessionToken}`,
      },
      body: JSON.stringify({
        paymentReference: okInitJson.reference,
        planTier: 'individual-premium',
      }),
    });
    assert.equal(hijackVerify.status, 403);

    // 5. Webhook ignores charge.failed and user remains free
    const failedBody = JSON.stringify({
      event: 'charge.failed',
      data: {
        reference: 'ref_failed_001',
        status: 'failed',
        amount: 300000,
        currency: 'NGN',
        metadata: { userId: userA.user.id, planTier: 'individual-premium' },
      },
    });
    const failedSig = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
      .update(failedBody)
      .digest('hex');
    const failedHook = await fetch(`${ctx.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': failedSig },
      body: failedBody,
    });
    assert.equal(failedHook.status, 200);
    const failedHookJson = (await failedHook.json()) as { ignored?: boolean };
    assert.equal(failedHookJson.ignored, true);

    const meStillFree = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${userA.sessionToken}` },
    });
    const meStillFreeJson = (await meStillFree.json()) as { user: { planTier: string } };
    assert.equal(meStillFreeJson.user.planTier, 'free');

    // 6. Webhook rejects underpaid amount (400)
    const underpaidBody = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'ref_underpaid_001',
        status: 'success',
        amount: 100000,
        currency: 'NGN',
        metadata: { userId: userA.user.id, planTier: 'individual-premium' },
      },
    });
    const underpaidSig = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
      .update(underpaidBody)
      .digest('hex');
    const underpaidHook = await fetch(`${ctx.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': underpaidSig },
      body: underpaidBody,
    });
    assert.equal(underpaidHook.status, 400);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = prevSecret;
    if (prevPublic === undefined) delete process.env.PAYSTACK_PUBLIC_KEY;
    else process.env.PAYSTACK_PUBLIC_KEY = prevPublic;
    await ctx.cleanup();
  }
});

test('CORS middleware enables Capacitor Android & Render origins while blocking untrusted origins', async () => {
  const ctx = await startTestServer();
  try {
    for (const origin of [
      'https://localhost',
      'capacitor://localhost',
      'https://vitacare-zcob.onrender.com',
    ]) {
      const preflight = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Authorization',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
      assert.ok(
        preflight.headers.get('access-control-allow-headers')?.includes('X-Admin-Authorization')
      );

      const getRes = await fetch(`${ctx.baseUrl}/api/medical/status`, {
        headers: { Origin: origin },
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get('access-control-allow-origin'), origin);
      assert.equal(getRes.headers.get('access-control-allow-credentials'), 'true');
    }

    const untrustedPreflight = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(untrustedPreflight.status, 204);
    assert.equal(untrustedPreflight.headers.get('access-control-allow-origin'), null);
  } finally {
    await ctx.cleanup();
  }
});

test('Stream marker extractor handles split markers, pure JSON fallback, and clinical metadata preservation', async () => {
  const {
    STREAM_META_MARKER,
    createStreamMarkerExtractor,
    parseStreamedAssistantOutput,
  } = await import('../services/aiService.ts');

  // 1. Marker split across chunk boundaries never leaks marker text into visible prose
  const emitted: string[] = [];
  const extractor = createStreamMarkerExtractor((chunk) => emitted.push(chunk));
  const half = Math.floor(STREAM_META_MARKER.length / 2);
  extractor.push('Paracetamol reduces fever and pain.\n');
  extractor.push(STREAM_META_MARKER.slice(0, half));
  extractor.push(STREAM_META_MARKER.slice(half));
  extractor.push('\n{"messageType":"medicine-info","urgencyLevel":"self-care","category":"Paracetamol","safetyWarning":"Avoid exceeding 4g/day in adults.","recommendations":["Check combination cold remedies"],"followUpQuestions":[]}');
  const extracted = extractor.flush();

  const visibleCombined = emitted.join('');
  assert.ok(!visibleCombined.includes('<<<'));
  assert.ok(!visibleCombined.includes('VITECARE_META'));
  assert.equal(extracted.mode, 'prose');
  assert.equal(extracted.visibleText, 'Paracetamol reduces fever and pain.');

  const parsed = parseStreamedAssistantOutput(
    extracted,
    'medicine-lookup',
    'General Health',
    'google-gemini:test'
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.result.messageType, 'medicine-info');
    assert.equal(parsed.result.urgencyLevel, 'self-care');
    assert.equal(parsed.result.safetyWarning, 'Avoid exceeding 4g/day in adults.');
    assert.deepEqual(parsed.result.recommendations, ['Check combination cold remedies']);
  }

  // 2. Greeting strips optional clinical fields
  const greetChunks: string[] = [];
  const greetExt = createStreamMarkerExtractor((c) => greetChunks.push(c));
  greetExt.push(
    `Hello! How can I help you today?\n${STREAM_META_MARKER}\n{"messageType":"chat","urgencyLevel":"none","safetyWarning":"Should drop","recommendations":["Should drop"]}`
  );
  const greetParsed = parseStreamedAssistantOutput(
    greetExt.flush(),
    'greeting',
    'General Health',
    'google-gemini:test'
  );
  assert.equal(greetParsed.ok, true);
  if (greetParsed.ok) {
    assert.equal(greetParsed.result.messageType, 'chat');
    assert.equal(greetParsed.result.urgencyLevel, 'none');
    assert.equal(greetParsed.result.safetyWarning, undefined);
    assert.deepEqual(greetParsed.result.recommendations, []);
  }

  // 3. Pure JSON fallback (if model ignores prose-first format)
  const jsonChunks: string[] = [];
  const jsonExt = createStreamMarkerExtractor((c) => jsonChunks.push(c));
  jsonExt.push('{"reply":"Direct JSON answer.","messageType":"chat","urgencyLevel":"self-care"}');
  const jsonOut = jsonExt.flush();
  assert.equal(jsonChunks.length, 0);
  assert.equal(jsonOut.mode, 'json-fallback');
  const jsonParsed = parseStreamedAssistantOutput(
    jsonOut,
    'symptom',
    'General Health',
    'google-gemini:test'
  );
  assert.equal(jsonParsed.ok, true);
  if (jsonParsed.ok) {
    assert.equal(jsonParsed.result.reply, 'Direct JSON answer.');
  }

  // 4. Pure prose without marker still returns usable safe output
  const proseExt = createStreamMarkerExtractor(() => {});
  proseExt.push('Rest and drink fluids.');
  const proseParsed = parseStreamedAssistantOutput(
    proseExt.flush(),
    'symptom',
    'Hydration',
    'google-gemini:test'
  );
  assert.equal(proseParsed.ok, true);
  if (proseParsed.ok) {
    assert.equal(proseParsed.result.reply, 'Rest and drink fluids.');
  }
});

test('Medical API TTL cache caches ok and 404 results, skips 5xx, and respects maxWaitMs budget', async () => {
  const {
    clearMedicalApiCacheForTests,
    lookupOpenFdaDrug,
    retrieveMedicalEvidence,
  } = await import('../services/medicalApis.ts');

  const prevFetch = globalThis.fetch;
  try {
    clearMedicalApiCacheForTests();
    let labelCalls = 0;

    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('drug/label.json') && url.includes('ibuprofen')) {
        labelCalls += 1;
        return new Response(
          JSON.stringify({
            results: [
              {
                openfda: {
                  brand_name: ['Advil'],
                  generic_name: ['IBUPROFEN'],
                  substance_name: ['IBUPROFEN'],
                },
                indications_and_usage: ['Temporary relief of minor aches and pains.'],
                warnings: ['Stomach bleeding warning.'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('drug/label.json') && url.includes('nonexistentdrugxyz')) {
        labelCalls += 1;
        return new Response('{}', { status: 404 });
      }
      if (url.includes('drug/label.json') && url.includes('transienterror')) {
        labelCalls += 1;
        return new Response('{}', { status: 500 });
      }
      if (url.includes('drug/label.json') && url.includes('slowdrug')) {
        await new Promise((r) => setTimeout(r, 800));
        return new Response('{}', { status: 404 });
      }
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    // OK result cached
    const r1 = await lookupOpenFdaDrug('ibuprofen');
    const r2 = await lookupOpenFdaDrug('ibuprofen');
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(labelCalls, 1);

    // 404 definitive miss cached
    const m1 = await lookupOpenFdaDrug('nonexistentdrugxyz');
    const m2 = await lookupOpenFdaDrug('nonexistentdrugxyz');
    assert.equal(m1.ok, false);
    assert.equal(m2.ok, false);
    assert.equal(labelCalls, 2);

    // 500 transient failure NOT cached
    const e1 = await lookupOpenFdaDrug('transienterror');
    const e2 = await lookupOpenFdaDrug('transienterror');
    assert.equal(e1.ok, false);
    assert.equal(e2.ok, false);
    assert.equal(labelCalls, 4);

    // retrieveMedicalEvidence caps slow external lookup with maxWaitMs
    const startMs = Date.now();
    const slowBundle = await retrieveMedicalEvidence({
      medicationQuery: { rawTerm: 'slowdrug', openFdaTerm: 'slowdrug', mappedFromAlias: false },
      maxWaitMs: 120,
    });
    const elapsedMs = Date.now() - startMs;
    assert.ok(elapsedMs < 500, `Expected maxWaitMs cap (<500ms), got ${elapsedMs}ms`);
    assert.equal(slowBundle.medicineInfo, null);
    assert.ok(slowBundle.retrievalNotes.length >= 1);
  } finally {
    clearMedicalApiCacheForTests();
    globalThis.fetch = prevFetch;
  }
});

test('POST /api/assistant/conversations/:id/messages/stream enforces auth and emits honest SSE error when unconfigured', async () => {
  const ctx = await startTestServer();
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  try {
    // 1. Unauthenticated returns 401
    const unauth = await fetch(`${ctx.baseUrl}/api/assistant/conversations/conv_fake/messages/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Hello' }),
    });
    assert.equal(unauth.status, 401);

    const user = await registerUser(ctx.baseUrl, 'stream_u@example.com', 'Stream Tester');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.sessionToken}`,
    };

    const convRes = await fetch(`${ctx.baseUrl}/api/assistant/conversations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ title: 'Stream Test' }),
    });
    assert.equal(convRes.status, 201);
    const convJson = (await convRes.json()) as { conversation: { id: string } };
    const convId = convJson.conversation.id;

    // 2. When GEMINI_API_KEY is unset, stream returns SSE error event cleanly and saves no orphan messages
    delete process.env.GEMINI_API_KEY;
    const streamRes = await fetch(
      `${ctx.baseUrl}/api/assistant/conversations/${encodeURIComponent(convId)}/messages/stream`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ content: 'Hello Vita', clientMessageId: 'cid-stream-1' }),
      }
    );
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.headers.get('content-type')?.includes('text/event-stream'));
    const bodyText = await streamRes.text();
    assert.ok(bodyText.includes('event: start'));
    assert.ok(bodyText.includes('event: error'));

    const convsRes = await fetch(`${ctx.baseUrl}/api/assistant/conversations`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    assert.equal(convsRes.status, 200);
    const convsJson = (await convsRes.json()) as {
      conversations: Array<{ id: string; messages: Array<{ id: string }> }>;
    };
    const foundConv = convsJson.conversations.find((c) => c.id === convId);
    assert.ok(foundConv, 'Conversation should still exist');
    assert.equal(foundConv.messages.length, 0, 'No orphan user message should be persisted on AI failure');
  } finally {
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    await ctx.cleanup();
  }
});

test('Locations API serves verified Delta (25/25 LGAs), honest coverage report, and admin-protected deduplicated bulk import', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { clearImportedCommunitiesForTests } = await import('../routes/locations.ts');
  const importFilePath = path.resolve(process.cwd(), 'data', 'imported-communities.json');
  const existedBefore = fs.existsSync(importFilePath);
  const ctx = await startTestServer();
  try {
    // 1. States list includes Delta with 25/25 populated LGAs
    const statesRes = await fetch(`${ctx.baseUrl}/api/locations/states`);
    assert.equal(statesRes.status, 200);
    const statesJson = (await statesRes.json()) as {
      ok: boolean;
      states: Array<{ name: string; lgaCount: number; populatedLgasCount: number }>;
    };
    assert.equal(statesJson.states.length, 37);
    const delta = statesJson.states.find((s) => s.name === 'Delta');
    assert.ok(delta);
    assert.equal(delta.lgaCount, 25);
    assert.equal(delta.populatedLgasCount, 25);

    // 2. Delta LGAs all marked populated
    const deltaLgasRes = await fetch(`${ctx.baseUrl}/api/locations/states/Delta/lgas`);
    assert.equal(deltaLgasRes.status, 200);
    const deltaLgasJson = (await deltaLgasRes.json()) as {
      totalLgas: number;
      lgas: Array<{ name: string; coverageStatus: string; communityCount: number }>;
    };
    assert.equal(deltaLgasJson.totalLgas, 25);
    assert.ok(deltaLgasJson.lgas.every((l) => l.coverageStatus === 'populated' && l.communityCount > 0));

    // 3. Valid State -> LGA returns verified communities; invalid ownership returns 404
    const okpeRes = await fetch(`${ctx.baseUrl}/api/locations/states/Delta/lgas/Okpe/communities`);
    assert.equal(okpeRes.status, 200);
    const okpeJson = (await okpeRes.json()) as { communities: string[]; coverageStatus: string };
    assert.equal(okpeJson.coverageStatus, 'populated');
    assert.ok(okpeJson.communities.includes('Orerokpe'));

    const mismatchRes = await fetch(`${ctx.baseUrl}/api/locations/states/Delta/lgas/Ikeja/communities`);
    assert.equal(mismatchRes.status, 404);

    // 4. Coverage report honestly reports incomplete LGAs nationally
    const covRes = await fetch(`${ctx.baseUrl}/api/locations/coverage`);
    assert.equal(covRes.status, 200);
    const covJson = (await covRes.json()) as {
      summary: { totalStates: number; populatedLgas: number; incompleteLgas: number; totalCommunities: number };
    };
    assert.equal(covJson.summary.totalStates, 37);
    assert.ok(covJson.summary.populatedLgas >= 25);
    assert.ok(covJson.summary.incompleteLgas > 0);
    assert.ok(covJson.summary.totalCommunities >= 200);

    // 5. Bulk import rejects unauthenticated callers (401)
    const unauthImport = await fetch(`${ctx.baseUrl}/api/locations/communities/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'Delta', lga: 'Okpe', communities: ['Test Town'] }),
    });
    assert.equal(unauthImport.status, 401);

    // 6. Bootstrap admin & import deduplicated verified community
    const bootRes = await fetch(`${ctx.baseUrl}/api/admin/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Geo Admin',
        email: 'geo-admin@vitecare.test',
        password: 'StrongAdminPassword123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const bootJson = (await bootRes.json()) as { adminSessionToken: string };

    const importRes = await fetch(`${ctx.baseUrl}/api/locations/communities/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Authorization': `Bearer ${bootJson.adminSessionToken}`,
      },
      body: JSON.stringify({
        entries: [
          { state: 'Zamfara', lga: 'Anka', communities: ['Anka Town', 'anka town'] },
          { state: 'Delta', lga: 'Ikeja', communities: ['Invalid Ownership'] },
        ],
      }),
    });
    assert.equal(importRes.status, 200);
    const importJson = (await importRes.json()) as {
      ok: boolean;
      addedCount: number;
      updatedKeys: string[];
      errors: string[];
    };
    assert.equal(importJson.addedCount, 1);
    assert.deepEqual(importJson.updatedKeys, ['Zamfara::Anka']);
    assert.equal(importJson.errors.length, 1);

    const ankaRes = await fetch(`${ctx.baseUrl}/api/locations/states/Zamfara/lgas/Anka/communities`);
    assert.equal(ankaRes.status, 200);
    const ankaJson = (await ankaRes.json()) as { communities: string[]; importedCount: number };
    assert.deepEqual(ankaJson.communities, ['Anka Town']);
    assert.equal(ankaJson.importedCount, 1);
  } finally {
    clearImportedCommunitiesForTests();
    if (!existedBefore && fs.existsSync(importFilePath)) {
      fs.unlinkSync(importFilePath);
    }
    await ctx.cleanup();
  }
});

test('GET /api/care/nearby classifies shop=chemist and healthcare=laboratory and sorts GPS results strictly by distanceKm', async () => {
  const ctx = await startTestServer();
  const prevFetch = globalThis.fetch;
  try {
    // 1. Unauthenticated returns 401
    const unauth = await fetch(`${ctx.baseUrl}/api/care/nearby?lat=5.55&lng=5.75`);
    assert.equal(unauth.status, 401);

    const user = await registerUser(ctx.baseUrl, 'geo-care@example.com', 'Care GPS User');
    // 2. Without location consent returns 403
    const noConsent = await fetch(`${ctx.baseUrl}/api/care/nearby?lat=5.55&lng=5.75`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    assert.equal(noConsent.status, 403);

    // Enable location consent
    await fetch(`${ctx.baseUrl}/api/auth/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.sessionToken}`,
      },
      body: JSON.stringify({
        consents: {
          symptomProcessing: true,
          localHealthStorage: true,
          locationForNearbyCare: true,
          cycleReminders: true,
        },
      }),
    });

    // Mock Overpass API while forwarding localhost calls to real Express test server
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('overpass')) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                id: 101,
                lat: 5.59,
                lon: 5.79,
                tags: { name: 'Far General Hospital', amenity: 'hospital' },
              },
              {
                id: 102,
                lat: 5.551,
                lon: 5.751,
                tags: { name: 'Unity Chemist', shop: 'chemist' },
              },
              {
                id: 103,
                lat: 5.565,
                lon: 5.765,
                tags: { name: 'Delta Diagnostics', healthcare: 'laboratory' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input, init);
    };

    const res = await fetch(`${ctx.baseUrl}/api/care/nearby?lat=5.55&lng=5.75&category=all`, {
      headers: { Authorization: `Bearer ${user.sessionToken}` },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      facilities: Array<{ name: string; category: string; distanceKm: number }>;
    };
    const chemist = data.facilities.find((f) => f.name === 'Unity Chemist');
    const lab = data.facilities.find((f) => f.name === 'Delta Diagnostics');
    const hospital = data.facilities.find((f) => f.name === 'Far General Hospital');
    assert.ok(chemist && chemist.category === 'pharmacy', 'Expected shop=chemist to classify as pharmacy');
    assert.ok(lab && lab.category === 'lab', 'Expected healthcare=laboratory to classify as lab');
    assert.ok(hospital && hospital.category === 'hospital');

    for (let i = 1; i < data.facilities.length; i++) {
      assert.ok(
        data.facilities[i].distanceKm >= data.facilities[i - 1].distanceKm,
        `Expected ascending distanceKm sort at index ${i}`
      );
    }
  } finally {
    globalThis.fetch = prevFetch;
    await ctx.cleanup();
  }
});


