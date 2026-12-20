import { hashVerificationCode, timingSafeEqualHex } from './crypto.ts';

export const VERIFICATION_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_VERIFICATION_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const RESEND_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const MAX_RESENDS_PER_WINDOW = 5;

export function isValidSixDigitCode(raw: string): boolean {
  return /^\d{6}$/.test(raw.trim());
}

export type VerificationCheckResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      code:
        | 'ALREADY_VERIFIED'
        | 'MISSING_CODE'
        | 'INVALID_FORMAT'
        | 'ATTEMPTS_EXCEEDED'
        | 'EXPIRED'
        | 'INVALID_CODE';
      error: string;
      shouldIncrementAttempt?: boolean;
      attemptsRemaining?: number;
    };

export function validateVerificationAttempt(params: {
  userId: string;
  emailVerified: boolean;
  submittedCode: string;
  storedHash: string | null | undefined;
  expiresAtIso: string | null | undefined;
  attempts: number;
  nowMs?: number;
}): VerificationCheckResult {
  const nowMs = params.nowMs ?? Date.now();
  const cleanCode = params.submittedCode.trim();

  if (params.emailVerified) {
    return {
      ok: false,
      status: 200,
      code: 'ALREADY_VERIFIED',
      error: 'This account is already verified. Please sign in.',
    };
  }

  if (!isValidSixDigitCode(cleanCode)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FORMAT',
      error: 'Please enter the exact 6-digit numeric verification code.',
    };
  }

  if (!params.storedHash || !params.expiresAtIso) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_CODE',
      error: 'No active verification code found. Please request a new code.',
    };
  }

  if (params.attempts >= MAX_VERIFICATION_ATTEMPTS) {
    return {
      ok: false,
      status: 429,
      code: 'ATTEMPTS_EXCEEDED',
      error: 'Maximum verification attempts exceeded. Please request a new 6-digit code.',
    };
  }

  const expiresMs = new Date(params.expiresAtIso).getTime();
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return {
      ok: false,
      status: 400,
      code: 'EXPIRED',
      error: 'Your verification code has expired. Please request a new code.',
    };
  }

  const candidateHash = hashVerificationCode(params.userId, cleanCode);
  if (!timingSafeEqualHex(candidateHash, params.storedHash)) {
    const nextAttempts = params.attempts + 1;
    const remaining = Math.max(0, MAX_VERIFICATION_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CODE',
      error:
        remaining > 0
          ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Incorrect verification code. Maximum attempts reached—please request a new code.',
      shouldIncrementAttempt: true,
      attemptsRemaining: remaining,
    };
  }

  return { ok: true };
}

export function canResendVerificationCode(params: {
  lastSentAtIso: string | null | undefined;
  resendCount: number;
  windowStartIso: string | null | undefined;
  nowMs?: number;
}): {
  allowed: boolean;
  retryAfterSeconds?: number;
  error?: string;
  resetWindow: boolean;
} {
  const nowMs = params.nowMs ?? Date.now();

  // Check 60-second cooldown
  if (params.lastSentAtIso) {
    const lastSentMs = new Date(params.lastSentAtIso).getTime();
    if (Number.isFinite(lastSentMs)) {
      const elapsed = nowMs - lastSentMs;
      if (elapsed < RESEND_COOLDOWN_MS) {
        const retryAfterSeconds = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000));
        return {
          allowed: false,
          retryAfterSeconds,
          error: `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before requesting another code.`,
          resetWindow: false,
        };
      }
    }
  }

  // Check hourly resend cap
  const windowStartMs = params.windowStartIso ? new Date(params.windowStartIso).getTime() : NaN;
  const inActiveWindow = Number.isFinite(windowStartMs) && nowMs - windowStartMs < RESEND_WINDOW_MS;

  if (inActiveWindow && params.resendCount >= MAX_RESENDS_PER_WINDOW) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((RESEND_WINDOW_MS - (nowMs - windowStartMs)) / 1000)
    );
    return {
      allowed: false,
      retryAfterSeconds,
      error: 'Too many verification codes requested recently. Please wait before trying again.',
      resetWindow: false,
    };
  }

  return {
    allowed: true,
    resetWindow: !inActiveWindow,
  };
}
