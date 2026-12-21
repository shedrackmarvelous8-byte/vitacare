import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarHeart,
  Check,
  Droplets,
  HeartPulse,
  KeyRound,
  MailCheck,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  Thermometer,
  WifiOff,
  Wind,
} from 'lucide-react';
import type { ConsentPreferences, UserProfile } from '../types/vitecare';
import { setInMemorySessionToken, vitecareApi } from '../services/apiClient';
import { ENABLE_TEMP_ADMIN_ENTRY } from '../config/adminEntry';

interface WelcomeOnboardingProps {
  profile: UserProfile;
  isOffline?: boolean;
  onRetryConnection?: () => void;
  onCompleteGuest: (updatedProfile: UserProfile) => void;
  onAuthenticated: () => Promise<void>;
  onOpenAdmin?: () => void;
}

type WelcomeStep = 'welcome' | 'account' | 'consent' | 'verify';

export function WelcomeOnboarding({
  profile,
  isOffline = false,
  onRetryConnection,
  onCompleteGuest,
  onAuthenticated,
  onOpenAdmin,
}: WelcomeOnboardingProps) {
  const [step, setStep] = useState<WelcomeStep>('welcome');
  const [accountMode, setAccountMode] = useState<'guest' | 'signed-in' | 'new-account'>('new-account');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState(String(profile.age));
  const [bloodType, setBloodType] = useState(profile.bloodType);
  const [consents, setConsents] = useState<ConsentPreferences>(profile.consents);
  const [pendingEmail, setPendingEmail] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [formError, setFormError] = useState('');
  const [resetNotice, setResetNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const handleContinueAsGuest = () => {
    onCompleteGuest({
      ...profile,
      accountMode: 'guest',
      onboarded: true,
    });
  };

  const handleAccountNext = async () => {
    setFormError('');
    setResetNotice('');

    if (accountMode === 'guest') {
      setStep('consent');
      return;
    }

    if (accountMode === 'new-account' && name.trim().length < 2) {
      setFormError('Please enter your full name to personalize your health profile.');
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      setFormError('Please enter a valid email address.');
      return;
    }

    if (password.length < 8) {
      setFormError('Please enter a password of at least 8 characters.');
      return;
    }

    if (accountMode === 'signed-in') {
      setSubmitting(true);
      const res = await vitecareApi.login({
        email: email.trim().toLowerCase(),
        password,
      });
      setSubmitting(false);

      if (!res.ok) {
        const errRes = res as { ok: false; error: string; code?: string; email?: string };
        if (errRes.code === 'EMAIL_NOT_VERIFIED') {
          const targetEmail = (errRes.email || email).trim().toLowerCase();
          setPendingEmail(targetEmail);
          setVerificationCode('');
          setVerifyNotice(errRes.error);
          setFormError('');
          setStep('verify');
          return;
        }
        setFormError(errRes.error);
        return;
      }

      setInMemorySessionToken(res.data.sessionToken);
      await onAuthenticated();
      return;
    }

    setStep('consent');
  };

  const handleDemoLogin = async () => {
    setFormError('');
    setResetNotice('');
    setSubmitting(true);
    const res = await vitecareApi.login({
      email: 'amara.okafor@example.com',
      password: 'VitecareDemo2026!',
    });
    setSubmitting(false);

    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setFormError(errRes.error);
      return;
    }

    setInMemorySessionToken(res.data.sessionToken);
    await onAuthenticated();
  };

  const handlePasswordResetRequest = async () => {
    setFormError('');
    setResetNotice('');
    if (!email.trim() || !email.includes('@')) {
      setFormError('Enter your account email above to request a password reset.');
      return;
    }
    const res = await vitecareApi.requestPasswordReset(email.trim());
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setFormError(errRes.error);
      return;
    }
    setResetNotice(res.data.message);
  };

  const handleFinishOnboarding = async () => {
    if (!consents.symptomProcessing || !consents.localHealthStorage) {
      setFormError(
        'Please accept the essential symptom guidance and health record storage permissions to continue.'
      );
      return;
    }
    setFormError('');

    if (accountMode === 'guest') {
      onCompleteGuest({
        ...profile,
        accountMode: 'guest',
        consents,
        onboarded: true,
      });
      return;
    }

    setSubmitting(true);
    const res = await vitecareApi.register({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
      age: Math.max(1, Math.min(120, Number(age) || 28)),
      bloodType,
      consents,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error);
      return;
    }

    setPendingEmail(res.data.email || email.trim().toLowerCase());
    setVerificationCode('');
    setResendCooldown(res.data.cooldownSeconds || 60);
    setVerifyNotice(
      res.data.verificationEmailSent
        ? `We sent a 6-digit verification code to ${res.data.email}. Enter it below to activate your account.`
        : res.data.emailError || 'Account created, but we could not send the email right now. Please tap Resend Code.'
    );
    setFormError('');
    setStep('verify');
  };

  const handleVerifyCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFormError('');
    const digits = verificationCode.replace(/\D/g, '');
    if (digits.length !== 6) {
      setFormError('Please enter the exact 6-digit verification code from your email.');
      return;
    }

    setSubmitting(true);
    const res = await vitecareApi.verifyEmail(pendingEmail, digits);
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error);
      return;
    }

    if (res.data.alreadyVerified || !res.data.sessionToken) {
      setVerifyNotice('This account is already verified. Please sign in with your password.');
      setAccountMode('signed-in');
      setStep('account');
      return;
    }

    setInMemorySessionToken(res.data.sessionToken);
    await onAuthenticated();
  };

  const handleResendCode = async () => {
    if (resendCooldown > 0 || submitting) return;
    setFormError('');
    setSubmitting(true);
    const res = await vitecareApi.resendVerificationEmail(pendingEmail);
    setSubmitting(false);

    if (!res.ok) {
      if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
        setResendCooldown(res.retryAfterSeconds);
      }
      setFormError(res.error);
      return;
    }

    setResendCooldown(res.data.cooldownSeconds || 60);
    setVerifyNotice(res.data.message);
    if (!res.data.verificationEmailSent && res.data.emailError) {
      setFormError(res.data.emailError);
    }
  };

  const toggleConsent = (key: keyof ConsentPreferences) => {
    setConsents((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="min-h-dvh bg-[#FFF9F6] text-[#2A1F1D] flex flex-col">
      {/* Minimal Brand Top Strip */}
      <header className="w-full max-w-6xl mx-auto px-5 sm:px-8 pt-6 pb-2 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span
            className="w-9 h-9 rounded-xl bg-[#C44736] text-white flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <HeartPulse className="w-5 h-5" />
          </span>
          <span className="text-xl font-bold tracking-tight text-[#2A1F1D]">Vitecare</span>
        </div>

        <div className="flex items-center gap-2">
          {ENABLE_TEMP_ADMIN_ENTRY && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="text-[14px] font-semibold text-[#2A1F1D] bg-[#F7EEDC] hover:bg-[#EFE2C8] border border-[#E5D5CD] rounded-xl min-h-[40px] px-3 whitespace-nowrap"
            >
              Admin
            </button>
          )}
          <button
            type="button"
            onClick={handleContinueAsGuest}
            className="text-[15px] font-medium text-[#5C4B47] hover:text-[#C44736] min-h-[44px] px-3 whitespace-nowrap"
          >
            Continue to Dashboard
          </button>
        </div>
      </header>

      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-6xl mx-auto px-5 sm:px-8 pt-2"
        >
          <div className="rounded-2xl bg-[#FBE8E8] border border-[#F0C6C6] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[14px] text-[#8E2416]">
            <span className="inline-flex items-center gap-2 font-medium">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                You appear to be offline. You can continue locally as a guest right now, or retry once internet returns to sign in.
              </span>
            </span>
            {onRetryConnection && (
              <button
                type="button"
                onClick={onRetryConnection}
                className="min-h-[36px] px-3.5 rounded-xl bg-white hover:bg-[#FFF9F6] border border-[#E5D5CD] text-[#2A1F1D] text-[13px] font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry Connection</span>
              </button>
            )}
          </div>
        </div>
      )}

      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-6 sm:py-10 flex items-center">
        {step === 'welcome' && (
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-[15px] font-medium text-[#C44736]">
                Personal Healthcare · Symptom Guidance · Family Care
              </p>

              <h1 className="text-[28px] sm:text-[40px] leading-[1.15] font-bold tracking-tight text-[#2A1F1D]">
                Calm, trustworthy health support for everyday care decisions.
              </h1>

              <p className="text-[18px] leading-relaxed text-[#5C4B47] max-w-2xl">
                Vitecare brings symptom guidance, your personal medical records, women’s cycle tracking, and nearby care discovery into one clear, reassuring space.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                <div className="rounded-2xl bg-[#FCE9D9]/70 p-4">
                  <Stethoscope className="w-5 h-5 text-[#C44736] mb-2" aria-hidden="true" />
                  <h2 className="text-[16px] font-semibold text-[#2A1F1D]">Symptom Assistant</h2>
                  <p className="text-[14px] text-[#5C4B47] mt-1">
                    Guided questions, red-flag warnings, and visual health context.
                  </p>
                </div>
                <div className="rounded-2xl bg-[#FBE8E8]/80 p-4">
                  <CalendarHeart className="w-5 h-5 text-[#C44736] mb-2" aria-hidden="true" />
                  <h2 className="text-[16px] font-semibold text-[#2A1F1D]">Women’s &amp; My Health</h2>
                  <p className="text-[14px] text-[#5C4B47] mt-1">
                    Cycle calendar, medications, allergies, and lab timelines.
                  </p>
                </div>
                <div className="rounded-2xl bg-[#F7EEDC] p-4">
                  <MapPin className="w-5 h-5 text-[#C44736] mb-2" aria-hidden="true" />
                  <h2 className="text-[16px] font-semibold text-[#2A1F1D]">Nearby Care</h2>
                  <p className="text-[14px] text-[#5C4B47] mt-1">
                    Hospitals, clinics, pharmacies, and diagnostic labs near you.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => setStep('account')}
                  className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[16px] font-semibold inline-flex items-center gap-2 shadow-sm transition-colors duration-150"
                >
                  <span>Get Started</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleContinueAsGuest}
                  className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[16px] font-semibold transition-colors duration-150"
                >
                  Continue as Guest
                </button>
              </div>

              <p className="text-[14px] text-[#7D6B67]">
                Vitecare supports personal health organization and educational guidance; it does not replace emergency services or clinical diagnosis.
              </p>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-3xl bg-gradient-to-br from-[#FBE8E8] via-[#FCE9D9] to-[#F7EEDC] p-6 sm:p-8 border border-[#EFE1DA] shadow-sm">
                <div className="grid grid-cols-2 gap-4 items-center">
                  <div className="rounded-2xl bg-[#FFF9F6] p-5 flex flex-col items-center text-center border border-[#EFE1DA]/70">
                    <div className="w-16 h-16 rounded-2xl bg-[#FBE8E8] text-[#C44736] flex items-center justify-center">
                      <Wind className="w-8 h-8" aria-hidden="true" />
                    </div>
                    <span className="text-[14px] font-semibold text-[#2A1F1D] mt-3">
                      Respiratory Clarity
                    </span>
                  </div>
                  <div className="rounded-2xl bg-[#FFF9F6] p-5 flex flex-col items-center text-center border border-[#EFE1DA]/70">
                    <div className="w-16 h-16 rounded-2xl bg-[#FCE9D9] text-[#C44736] flex items-center justify-center">
                      <Droplets className="w-8 h-8" aria-hidden="true" />
                    </div>
                    <span className="text-[14px] font-semibold text-[#2A1F1D] mt-3">
                      Lab &amp; Blood Insights
                    </span>
                  </div>
                </div>
                <div className="mt-4 rounded-2xl bg-[#FFF9F6] p-4 flex items-center gap-4 border border-[#EFE1DA]/70">
                  <div className="w-16 h-16 shrink-0 rounded-2xl bg-[#F7EEDC] text-[#C44736] flex items-center justify-center">
                    <Thermometer className="w-8 h-8" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-[16px] font-semibold text-[#2A1F1D]">
                      Clear First-Aid Guidance
                    </p>
                    <p className="text-[14px] text-[#5C4B47] mt-0.5">
                      Step-by-step care guidance for fever, seasonal allergies, and everyday symptoms.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {step === 'account' && (
          <div className="w-full max-w-2xl mx-auto rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 sm:p-8 shadow-sm space-y-6">
            <div>
              <p className="text-[14px] font-medium text-[#C44736]">Step 1 of 2 · Account Setup</p>
              <h1 className="text-[24px] sm:text-[28px] font-bold text-[#2A1F1D] mt-1">
                Choose how you’d like to use Vitecare
              </h1>
              <p className="text-[16px] text-[#5C4B47] mt-1">
                Create a secure account, sign into your existing profile, or continue privately as a guest.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1.5 rounded-2xl bg-[#F7EEDC]">
              {(
                [
                  { id: 'new-account', label: 'Create Account' },
                  { id: 'signed-in', label: 'Sign In' },
                  { id: 'guest', label: 'Guest Mode' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setAccountMode(tab.id);
                    setFormError('');
                    setResetNotice('');
                  }}
                  className={`min-h-[44px] rounded-xl text-[15px] font-semibold transition-colors ${
                    accountMode === tab.id
                      ? 'bg-[#FFF9F6] text-[#C44736] shadow-sm'
                      : 'text-[#5C4B47] hover:text-[#2A1F1D]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {accountMode === 'guest' ? (
              <div className="rounded-2xl bg-[#FCE9D9]/70 p-5 space-y-2">
                <h2 className="text-[18px] font-semibold text-[#2A1F1D]">
                  Local-Only Guest Profile
                </h2>
                <p className="text-[15px] text-[#5C4B47]">
                  Browse the interface locally without creating an account. Sign in anytime in Profile &amp; Settings to save medical records and access clinical AI.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {accountMode === 'new-account' && (
                  <div>
                    <label htmlFor="onb-name" className="block text-[15px] font-medium text-[#2A1F1D] mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="onb-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Amara Okafor"
                      className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] text-[#2A1F1D]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="onb-email" className="block text-[15px] font-medium text-[#2A1F1D] mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="onb-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] text-[#2A1F1D]"
                    />
                  </div>
                  <div>
                    <label htmlFor="onb-password" className="block text-[15px] font-medium text-[#2A1F1D] mb-1.5">
                      Password
                    </label>
                    <input
                      id="onb-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] text-[#2A1F1D]"
                    />
                  </div>
                </div>

                {accountMode === 'new-account' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="onb-age" className="block text-[15px] font-medium text-[#2A1F1D] mb-1.5">
                        Age (Years)
                      </label>
                      <input
                        id="onb-age"
                        type="number"
                        min={1}
                        max={120}
                        value={age}
                        onChange={(e) => setAge(e.target.value)}
                        className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] text-[#2A1F1D] tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-blood" className="block text-[15px] font-medium text-[#2A1F1D] mb-1.5">
                        Blood Type
                      </label>
                      <select
                        id="onb-blood"
                        value={bloodType}
                        onChange={(e) => setBloodType(e.target.value)}
                        className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] text-[#2A1F1D]"
                      >
                        {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'].map((bt) => (
                          <option key={bt} value={bt}>
                            {bt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <button
                      type="button"
                      onClick={handlePasswordResetRequest}
                      className="text-[14px] font-medium text-[#C44736] hover:underline inline-flex items-center gap-1.5"
                    >
                      <KeyRound className="w-4 h-4" aria-hidden="true" />
                      <span>Forgot password?</span>
                    </button>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleDemoLogin}
                        className="min-h-[40px] px-4 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[14px] font-semibold"
                      >
                        Sign In with Demo Profile
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {resetNotice && (
              <p className="text-[14px] text-[#2A1F1D] bg-[#FCE9D9] px-4 py-3 rounded-xl">
                {resetNotice}
              </p>
            )}

            {formError && (
              <p role="alert" className="text-[15px] font-medium text-[#B33524] bg-[#FBE8E8] px-4 py-3 rounded-xl">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-between gap-4 pt-2">
              <button
                type="button"
                onClick={() => setStep('welcome')}
                className="min-h-[46px] px-5 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D] text-[15px] font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleAccountNext}
                className="min-h-[46px] px-6 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-60 text-white text-[15px] font-semibold inline-flex items-center gap-2"
              >
                <span>
                  {submitting
                    ? 'Signing In…'
                    : accountMode === 'signed-in'
                      ? 'Sign In to Vitecare'
                      : 'Review Consent & Permissions'}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {step === 'consent' && (
          <div className="w-full max-w-2xl mx-auto rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 sm:p-8 shadow-sm space-y-6">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-7 h-7 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-[14px] font-medium text-[#C44736]">Step 2 of 2 · Privacy &amp; Permissions</p>
                <h1 className="text-[24px] sm:text-[28px] font-bold text-[#2A1F1D] mt-1">
                  Transparent control over your health data
                </h1>
                <p className="text-[16px] text-[#5C4B47] mt-1">
                  Review how Vitecare uses each permission. You can adjust any of these later in Profile &amp; Settings.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {(
                [
                  {
                    key: 'symptomProcessing' as const,
                    title: 'Symptom Guidance Processing (Required)',
                    desc: 'Allows the AI Assistant to evaluate symptom descriptions you submit and present educational guidance and safety warnings.',
                  },
                  {
                    key: 'localHealthStorage' as const,
                    title: 'Personal Health Record Storage (Required)',
                    desc: 'Stores your allergies, medications, lab summaries, and cycle logs securely for quick access.',
                  },
                  {
                    key: 'locationForNearbyCare' as const,
                    title: 'Approximate Location for Nearby Care (Optional)',
                    desc: 'Used only when opening Discover Care to sort nearby hospitals, clinics, pharmacies, and diagnostic labs.',
                  },
                  {
                    key: 'cycleReminders' as const,
                    title: 'Medication & Cycle Reminders (Optional)',
                    desc: 'Enables helpful reminders for scheduled medications and upcoming menstrual cycle dates.',
                  },
                  {
                    key: 'sharePersonalHealthContext' as const,
                    title: 'Use Relevant Personal Health Context in AI (Optional)',
                    desc: 'Allows the AI Assistant to consider matching allergies, medications, and records you save for safer guidance.',
                  },
                ]
              ).map((item) => {
                const checked = Boolean(consents[item.key]);
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => toggleConsent(item.key)}
                    className={`w-full text-left rounded-2xl p-4 border transition-colors flex items-start gap-3.5 ${
                      checked
                        ? 'bg-[#FCE9D9]/55 border-[#E06250]'
                        : 'bg-white border-[#EFE1DA] hover:bg-[#FFF9F6]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border ${
                        checked
                          ? 'bg-[#C44736] border-[#C44736] text-white'
                          : 'bg-white border-[#CBB9B0]'
                      }`}
                      aria-hidden="true"
                    >
                      {checked && <Check className="w-4 h-4" />}
                    </span>
                    <div>
                      <span className="block text-[16px] font-semibold text-[#2A1F1D]">
                        {item.title}
                      </span>
                      <span className="block text-[14px] text-[#5C4B47] mt-0.5">
                        {item.desc}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {formError && (
              <p role="alert" className="text-[15px] font-medium text-[#B33524] bg-[#FBE8E8] px-4 py-3 rounded-xl">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-between gap-4 pt-2">
              <button
                type="button"
                onClick={() => setStep('account')}
                className="min-h-[46px] px-5 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D] text-[15px] font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleFinishOnboarding}
                className="min-h-[48px] px-6 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-60 text-white text-[16px] font-semibold inline-flex items-center gap-2 shadow-sm"
              >
                <span>{submitting ? 'Creating Account…' : 'Create Account & Send Code'}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {step === 'verify' && (
          <form
            onSubmit={handleVerifyCode}
            className="w-full max-w-xl mx-auto rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-5 sm:p-8 shadow-sm space-y-5"
          >
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-2xl bg-[#FCE9D9] text-[#C44736] flex items-center justify-center shrink-0">
                  <MailCheck className="w-6 h-6" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[#C44736]">Email Verification Required</p>
                  <h1 className="text-[22px] sm:text-[26px] font-bold text-[#2A1F1D] mt-0.5 leading-tight">
                    Enter your 6-digit code
                  </h1>
                </div>
              </div>
              <p className="text-[14px] sm:text-[15px] text-[#5C4B47] leading-relaxed break-words">
                To protect your health records, confirm{' '}
                <span className="font-semibold text-[#2A1F1D] break-all">{pendingEmail}</span> before entering Vitecare.
              </p>
            </div>

            {verifyNotice && (
              <p className="text-[14px] leading-relaxed text-[#2A1F1D] bg-[#FCE9D9]/80 px-4 py-3 rounded-xl break-words">
                {verifyNotice}
              </p>
            )}

            <div>
              <label
                htmlFor="onb-verify-code"
                className="block text-[15px] font-medium text-[#2A1F1D] mb-2"
              >
                6-Digit Verification Code
              </label>
              <input
                id="onb-verify-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={verificationCode}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setVerificationCode(digits);
                  if (formError) setFormError('');
                }}
                placeholder="000000"
                className="w-full min-h-[54px] px-4 rounded-2xl bg-white border border-[#E5D5CD] text-[24px] font-bold tracking-[0.45em] text-center text-[#2A1F1D] tabular-nums focus:outline-none focus:border-[#C44736]"
              />
              <p className="text-[13px] text-[#7D6B67] mt-2">
                Codes expire after 10 minutes and can only be used once. Check your spam folder if it does not arrive within a minute.
              </p>
            </div>

            {formError && (
              <p
                role="alert"
                className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-4 py-3 rounded-xl"
              >
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || verificationCode.length !== 6}
              className="w-full min-h-[48px] px-6 rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-55 text-white text-[16px] font-semibold inline-flex items-center justify-center gap-2 shadow-sm"
            >
              <span>{submitting ? 'Verifying…' : 'Verify & Enter Vitecare'}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setFormError('');
                  setAccountMode('signed-in');
                  setStep('account');
                }}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D] text-[14px] font-semibold whitespace-nowrap"
              >
                Back to Sign In
              </button>

              <button
                type="button"
                disabled={submitting || resendCooldown > 0}
                onClick={handleResendCode}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] disabled:opacity-60 text-[#2A1F1D] text-[14px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>
                  {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : 'Resend code'}
                </span>
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
