import { useState } from 'react';
import {
  AlertCircle,
  Check,
  Crown,
  Download,
  FileText,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import type {
  PaymentTransactionSummary,
  SubscriptionPlanCatalog,
  SubscriptionStatusSummary,
  UserEntitlementsSummary,
  UserProfile,
} from '../types/vitecare';
import { vitecareApi } from '../services/apiClient';
import { openPaystackInlineCheckout } from '../services/paystackInline';

interface PremiumScreenProps {
  isAuthenticated: boolean;
  profile: UserProfile;
  subscription: SubscriptionStatusSummary | null;
  entitlements: UserEntitlementsSummary | null;
  catalog: SubscriptionPlanCatalog | null;
  transactions: PaymentTransactionSummary[];
  providerConfigured: boolean;
  publicKeyConfigured?: boolean;
  missingEnvVars?: string[];
  onOpenSignIn: () => void;
  onRefreshSubscription: () => Promise<void>;
  onVerifySubscription: (
    paymentReference: string,
    planTier: 'individual-premium' | 'family-premium'
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
}

const DEFAULT_CATALOG: SubscriptionPlanCatalog = {
  individualPremium: {
    planTier: 'individual-premium',
    name: 'Individual Premium',
    currency: 'NGN',
    monthlyPriceNgn: 3000,
    monthlyPriceMinor: 300_000,
    priceDisplay: '₦3,000 / month',
  },
  familyPremium: {
    planTier: 'family-premium',
    name: 'Family Premium',
    currency: 'NGN',
    monthlyPriceNgn: null,
    monthlyPriceMinor: null,
    memberLimit: null,
    priceDisplay: 'Pricing & limit managed by Vitecare Admin',
  },
};

function formatNairaFromMinor(amountMinor?: number | null): string {
  if (typeof amountMinor !== 'number' || !Number.isFinite(amountMinor)) return '—';
  return `₦${Math.round(amountMinor / 100).toLocaleString('en-NG')}`;
}

export function PremiumScreen({
  isAuthenticated,
  profile,
  subscription,
  entitlements,
  catalog,
  transactions,
  providerConfigured,
  publicKeyConfigured = false,
  missingEnvVars = [],
  onOpenSignIn,
  onRefreshSubscription,
  onVerifySubscription,
}: PremiumScreenProps) {
  const activeCatalog = catalog || DEFAULT_CATALOG;
  const activeTier = entitlements?.planTier || subscription?.planTier || profile.planTier || 'free';
  const isPremium = Boolean(entitlements?.isPremium || activeTier !== 'free');
  const isIndividualActive = activeTier === 'individual-premium' && isPremium;

  const displayMissingEnvVars =
    missingEnvVars.length > 0
      ? missingEnvVars
      : !providerConfigured
        ? ['PAYSTACK_SECRET_KEY', 'PAYSTACK_PUBLIC_KEY']
        : !publicKeyConfigured
          ? ['PAYSTACK_PUBLIC_KEY']
          : [];

  const [selectedTier, setSelectedTier] = useState<'individual-premium' | 'family-premium'>(
    'individual-premium'
  );
  const [paymentRef, setPaymentRef] = useState('');
  const [paystackAuthUrl, setPaystackAuthUrl] = useState('');
  const [busyAction, setBusyAction] = useState<'init' | 'verify' | 'refresh' | 'export' | null>(
    null
  );
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [exportedSummary, setExportedSummary] = useState<{
    generatedAt: string;
    patient: Record<string, unknown>;
    summary: Record<string, unknown>;
  } | null>(null);

  const docLimit = isPremium
    ? (entitlements?.limits.documentAnalysisLimit ?? null)
    : (entitlements?.limits.documentAnalysisLimit ?? 2);
  const docUsed = entitlements?.limits.documentAnalysesUsed ?? 0;
  const familyLimit = isPremium
    ? (entitlements?.limits.familyMemberLimit ?? null)
    : (entitlements?.limits.familyMemberLimit ?? 2);

  const familyConfigured =
    typeof activeCatalog.familyPremium.monthlyPriceNgn === 'number' &&
    activeCatalog.familyPremium.monthlyPriceNgn > 0;

  const verifyReferenceNow = async (
    referenceToVerify: string,
    tier: 'individual-premium' | 'family-premium'
  ) => {
    setBusyAction('verify');
    setNotice('Confirming your payment directly with Paystack…');
    setErrorMsg('');
    const res = await onVerifySubscription(referenceToVerify, tier);
    setBusyAction(null);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setErrorMsg(errRes.error);
      return;
    }
    setPaymentRef('');
    setPaystackAuthUrl('');
    setNotice(
      tier === 'individual-premium'
        ? 'Individual Premium verified via Paystack and activated on your account.'
        : 'Family Premium verified via Paystack and activated on your account.'
    );
  };

  const handleInitPaystack = async (tier: 'individual-premium' | 'family-premium') => {
    if (busyAction !== null) return;
    setSelectedTier(tier);
    setNotice('');
    setErrorMsg('');
    setPaystackAuthUrl('');
    if (!isAuthenticated) {
      setErrorMsg('Please sign in or create a verified Vitecare account to subscribe.');
      return;
    }
    if (!providerConfigured) {
      setErrorMsg(
        `Paystack checkout is not configured yet (missing ${displayMissingEnvVars.join(', ') || 'PAYSTACK_SECRET_KEY'}).`
      );
      return;
    }
    setBusyAction('init');
    const res = await vitecareApi.initializePaystackPayment(window.location.href, tier);
    setBusyAction(null);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setErrorMsg(errRes.error);
      return;
    }

    setPaystackAuthUrl(res.data.authorizationUrl);
    setPaymentRef(res.data.reference);

    if (res.data.accessCode) {
      const popupRes = await openPaystackInlineCheckout({
        accessCode: res.data.accessCode,
        reference: res.data.reference,
        onSuccess: (confirmedRef) => {
          setPaymentRef(confirmedRef);
          void verifyReferenceNow(confirmedRef, tier);
        },
        onCancel: () => {
          setNotice(
            'Paystack checkout was cancelled. No charge was unlocked — you can resume using the link below or try again anytime.'
          );
        },
        onError: (msg) => {
          setErrorMsg(msg || 'Paystack checkout encountered an error.');
        },
      });

      if (popupRes.opened) {
        setNotice(
          'Paystack checkout window opened. Once payment succeeds, Vitecare will verify it automatically on the server.'
        );
        return;
      }

      setNotice(
        `${popupRes.reason} Use the hosted Paystack Checkout link below, then verify reference ${res.data.reference}.`
      );
      return;
    }

    setNotice(
      'Paystack checkout session initialized. Open the hosted Paystack link below, complete payment, then verify the transaction reference.'
    );
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction !== null) return;
    setNotice('');
    setErrorMsg('');
    if (!isAuthenticated) {
      setErrorMsg('Sign in first to verify a subscription payment.');
      return;
    }
    if (!paymentRef.trim()) {
      setErrorMsg('Enter your Paystack transaction reference to verify server-side.');
      return;
    }
    await verifyReferenceNow(paymentRef.trim(), selectedTier);
  };

  const handleRefresh = async () => {
    setNotice('');
    setErrorMsg('');
    setBusyAction('refresh');
    await onRefreshSubscription();
    setBusyAction(null);
    setNotice('Subscription status and quotas refreshed from server.');
  };

  const handleExportHealthSummary = async () => {
    setNotice('');
    setErrorMsg('');
    if (!isAuthenticated) {
      setErrorMsg('Sign in with a verified account to export your clinician health summary.');
      return;
    }
    setBusyAction('export');
    const res = await vitecareApi.exportHealthSummary();
    setBusyAction(null);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setErrorMsg(errRes.error);
      return;
    }
    setExportedSummary(res.data);
    try {
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vitecare-health-summary-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Browser preview fallback keeps exportedSummary visible on screen
    }
    setNotice('Clinician health summary generated and ready below.');
  };

  return (
    <div className="space-y-6">
      {/* Header & Active Membership Summary */}
      <section className="rounded-3xl bg-gradient-to-br from-[#FCE9D9] via-[#FBE8E8] to-[#F7EEDC] border border-[#EFE1DA] p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <p className="text-[14px] font-semibold text-[#C44736] inline-flex items-center gap-1.5">
              <Crown className="w-4 h-4" aria-hidden="true" />
              <span>Vitecare Membership &amp; Clinical Tools</span>
            </p>
            <h1 className="text-[26px] sm:text-[32px] font-bold text-[#2A1F1D] leading-tight">
              Upgrade your personal &amp; family health toolkit
            </h1>
            <p className="text-[16px] text-[#5C4B47] leading-relaxed">
              Keep essential symptom guidance and medical record tracking free forever, or unlock unlimited AI lab document explanations, clinician health summary exports, and expanded household coverage.
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 min-w-[250px] space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-[#7D6B67]">Current Plan</span>
              <span
                className={`px-2.5 py-0.5 rounded-lg text-[12px] font-bold uppercase tracking-wide ${
                  isPremium
                    ? 'bg-[#C44736] text-white'
                    : 'bg-[#FCE9D9] text-[#9B2F21]'
                }`}
              >
                {activeTier.replace('-', ' ')}
              </span>
            </div>
            <p className="text-[14px] text-[#5C4B47]">
              Status:{' '}
              <strong className="text-[#2A1F1D] capitalize">
                {entitlements?.subscriptionStatus || subscription?.status || (isAuthenticated ? 'active' : 'guest preview')}
              </strong>
            </p>
            {(entitlements?.currentPeriodEnd || subscription?.currentPeriodEnd) && (
              <p className="text-[13px] text-[#7D6B67] tabular-nums">
                Renews / ends:{' '}
                {(entitlements?.currentPeriodEnd || subscription?.currentPeriodEnd || '').slice(0, 10)}
              </p>
            )}
            <div className="pt-1 flex flex-wrap gap-2">
              {isAuthenticated ? (
                <button
                  type="button"
                  disabled={busyAction === 'refresh'}
                  onClick={handleRefresh}
                  className="min-h-[36px] px-3 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D] text-[13px] font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{busyAction === 'refresh' ? 'Refreshing…' : 'Refresh Status'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold"
                >
                  Sign In to Manage Plan
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Live Quotas Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="rounded-2xl bg-[#FFF9F6]/90 border border-[#EFE1DA] p-4">
            <p className="text-[13px] font-medium text-[#7D6B67]">AI Document Explanations</p>
            <p className="text-[20px] font-bold text-[#2A1F1D] mt-1 tabular-nums">
              {docLimit === null
                ? 'Unlimited'
                : isAuthenticated
                  ? `${docUsed} / ${docLimit} used`
                  : `Up to ${docLimit} free`}
            </p>
            <p className="text-[13px] text-[#5C4B47] mt-0.5">
              {isPremium ? 'Full PDF & lab image breakdown unlocked' : 'Free plan limit enforced server-side'}
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFF9F6]/90 border border-[#EFE1DA] p-4">
            <p className="text-[13px] font-medium text-[#7D6B67]">Household Member Slots</p>
            <p className="text-[20px] font-bold text-[#2A1F1D] mt-1 tabular-nums">
              {familyLimit === null
                ? 'Custom / Unlimited'
                : `Up to ${familyLimit} members`}
            </p>
            <p className="text-[13px] text-[#5C4B47] mt-0.5">
              Includes guardian oversight &amp; adult privacy isolation
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFF9F6]/90 border border-[#EFE1DA] p-4">
            <p className="text-[13px] font-medium text-[#7D6B67]">Portable Clinician Export</p>
            <p className="text-[20px] font-bold text-[#2A1F1D] mt-1">
              {entitlements?.features.exportHealthSummary || isPremium ? 'Unlocked' : 'Premium Only'}
            </p>
            <p className="text-[13px] text-[#5C4B47] mt-0.5">
              Structured summary of allergies, meds, labs &amp; history
            </p>
          </div>
        </div>
      </section>

      {/* Plan Comparison Cards */}
      <section aria-labelledby="plan-comparison-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="plan-comparison-heading" className="text-[22px] font-bold text-[#2A1F1D]">
            Compare Vitecare Plans
          </h2>
          <span className="text-[14px] text-[#5C4B47]">
            Verified via Paystack before any Premium feature unlocks
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Free Plan */}
          <article
            className={`rounded-3xl bg-[#FFF9F6] border p-6 flex flex-col justify-between space-y-5 ${
              activeTier === 'free' ? 'border-[#C44736] ring-1 ring-[#C44736]/30' : 'border-[#EFE1DA]'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[#5C4B47]">Essential Care</span>
                {activeTier === 'free' && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#FCE9D9] text-[#9B2F21] text-[12px] font-bold">
                    Current Plan
                  </span>
                )}
              </div>
              <h3 className="text-[22px] font-bold text-[#2A1F1D]">Free</h3>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">
                ₦0 <span className="text-[14px] font-normal text-[#7D6B67]">/ month</span>
              </p>
              <ul className="space-y-2.5 text-[14px] text-[#5C4B47] pt-2">
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Interactive AI Symptom &amp; Medication Assistant</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Allergies, medications, labs &amp; Women’s cycle tracker</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Up to {docLimit ?? 2} AI medical document explanations</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Up to {familyLimit ?? 2} household member slots</span>
                </li>
              </ul>
            </div>
            <p className="text-[13px] text-[#7D6B67] pt-2 border-t border-[#EFE1DA]">
              Included automatically with every verified Vitecare account.
            </p>
          </article>

          {/* Individual Premium */}
          <article
            className={`rounded-3xl bg-gradient-to-b from-[#FFF9F6] to-[#FCE9D9]/50 border p-6 flex flex-col justify-between space-y-5 ${
              activeTier === 'individual-premium'
                ? 'border-[#C44736] ring-2 ring-[#C44736]'
                : 'border-[#E6C8BC]'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[#C44736] inline-flex items-center gap-1">
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>Most Popular</span>
                </span>
                {activeTier === 'individual-premium' && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#C44736] text-white text-[12px] font-bold">
                    Active
                  </span>
                )}
              </div>
              <h3 className="text-[22px] font-bold text-[#2A1F1D]">
                {activeCatalog.individualPremium.name}
              </h3>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">
                {activeCatalog.individualPremium.priceDisplay}
              </p>
              <ul className="space-y-2.5 text-[14px] text-[#5C4B47] pt-2">
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Unlimited AI medical document &amp; lab report explanations</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>One-click portable Clinician Health Summary export</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Extended Women’s cycle insights &amp; up to 4 household profiles</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Priority personal health context in symptom consultations</span>
                </li>
              </ul>
            </div>

            {isIndividualActive ? (
              <div
                role="status"
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-[#FCE9D9] border border-[#C44736]/40 text-[#9B2F21] text-[14px] font-semibold flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Individual Premium Active
                  {(entitlements?.currentPeriodEnd || subscription?.currentPeriodEnd)
                    ? ` · Until ${(entitlements?.currentPeriodEnd || subscription?.currentPeriodEnd || '').slice(0, 10)}`
                    : ''}
                </span>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  !isAuthenticated || !providerConfigured || busyAction !== null
                }
                onClick={() => handleInitPaystack('individual-premium')}
                className="w-full min-h-[46px] px-4 rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-55 text-white text-[15px] font-semibold"
              >
                {busyAction === 'init' && selectedTier === 'individual-premium'
                  ? 'Starting Paystack Checkout…'
                  : `Choose Individual Premium (${activeCatalog.individualPremium.priceDisplay})`}
              </button>
            )}
          </article>

          {/* Family Premium */}
          <article
            className={`rounded-3xl bg-[#FFF9F6] border p-6 flex flex-col justify-between space-y-5 ${
              activeTier === 'family-premium'
                ? 'border-[#C44736] ring-2 ring-[#C44736]'
                : 'border-[#EFE1DA]'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[#C44736] inline-flex items-center gap-1">
                  <Users className="w-4 h-4" aria-hidden="true" />
                  <span>Multi-Member Care</span>
                </span>
                {activeTier === 'family-premium' && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#C44736] text-white text-[12px] font-bold">
                    Active
                  </span>
                )}
              </div>
              <h3 className="text-[22px] font-bold text-[#2A1F1D]">
                {activeCatalog.familyPremium.name}
              </h3>
              <p className="text-[20px] font-bold text-[#2A1F1D] tabular-nums">
                {activeCatalog.familyPremium.priceDisplay}
              </p>
              <ul className="space-y-2.5 text-[14px] text-[#5C4B47] pt-2">
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Everything in Individual Premium for the primary account</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {activeCatalog.familyPremium.memberLimit
                      ? `Up to ${activeCatalog.familyPremium.memberLimit} shared household profiles`
                      : 'Expanded household profile slots configured by Vitecare Admin'}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Minor guardian care cards &amp; consent-protected adult privacy</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              disabled={
                !isAuthenticated ||
                !providerConfigured ||
                !familyConfigured ||
                busyAction !== null
              }
              onClick={() => handleInitPaystack('family-premium')}
              className="w-full min-h-[46px] px-4 rounded-2xl bg-[#FCE9D9] hover:bg-[#F7DEC8] disabled:opacity-55 text-[#2A1F1D] text-[15px] font-semibold border border-[#E5D5CD]"
            >
              {familyConfigured
                ? `Choose Family Premium (${activeCatalog.familyPremium.priceDisplay})`
                : 'Family Pricing Managed in Admin'}
            </button>
          </article>
        </div>
      </section>

      {/* Honest Paystack Checkout & Verification + Portable Health Summary Export */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                Paystack Payment &amp; Server Verification
              </h2>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[12px] font-semibold ${
                providerConfigured
                  ? 'bg-[#FCE9D9] text-[#9B2F21]'
                  : 'bg-[#FBE8E8] text-[#8E2416]'
              }`}
            >
              {providerConfigured ? 'Paystack Live' : 'Key Not Configured'}
            </span>
          </div>

          {!providerConfigured && (
            <div
              role="status"
              className="rounded-2xl bg-[#FBE8E8] border border-[#F0C6C6] p-4 flex items-start gap-3 text-[14px] text-[#8E2416]"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">Paystack online checkout is not configured yet</p>
                <p className="mt-0.5">
                  Missing server configuration:{' '}
                  <code className="font-mono font-semibold">
                    {displayMissingEnvVars.join(', ')}
                  </code>
                  . Payments are never faked—once an administrator configures these Paystack keys, live Individual Premium (₦3,000/month) checkout and server verification activate here.
                </p>
              </div>
            </div>
          )}

          {paystackAuthUrl && (
            <p className="text-[14px] text-[#2A1F1D] bg-[#F7EEDC] px-4 py-3 rounded-2xl break-all">
              Checkout session ready:{' '}
              <a
                href={paystackAuthUrl}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[#C44736] underline"
              >
                Open Paystack Payment Page
              </a>
            </p>
          )}

          <form onSubmit={handleVerify} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="prem-tier" className="block text-[13px] font-medium text-[#5C4B47] mb-1">
                  Plan Tier
                </label>
                <select
                  id="prem-tier"
                  value={selectedTier}
                  onChange={(e) =>
                    setSelectedTier(e.target.value as 'individual-premium' | 'family-premium')
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E5D5CD] text-[14px]"
                >
                  <option value="individual-premium">Individual Premium</option>
                  <option value="family-premium">Family Premium</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="prem-ref" className="block text-[13px] font-medium text-[#5C4B47] mb-1">
                  Paystack Transaction Reference
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="prem-ref"
                    type="text"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="e.g. vc_pay_..."
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[14px]"
                  />
                  <button
                    type="submit"
                    disabled={!isAuthenticated || !providerConfigured || busyAction === 'verify'}
                    className="min-h-[44px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-55 text-white text-[14px] font-semibold whitespace-nowrap"
                  >
                    {busyAction === 'verify' ? 'Verifying…' : 'Verify Reference'}
                  </button>
                </div>
              </div>
            </div>
          </form>

          {notice && (
            <p className="text-[14px] font-medium text-[#2A1F1D] bg-[#FCE9D9] px-4 py-2.5 rounded-xl">
              {notice}
            </p>
          )}
          {errorMsg && (
            <p
              role="alert"
              className="text-[14px] font-medium text-[#8E2416] bg-[#FBE8E8] px-4 py-2.5 rounded-xl"
            >
              {errorMsg}
            </p>
          )}
        </section>

        {/* Premium Feature: Clinician Health Summary Export */}
        <section className="lg:col-span-5 rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                Clinician Summary Export
              </h2>
            </div>
            {!isPremium && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#FCE9D9] text-[#9B2F21] text-[12px] font-bold">
                <Lock className="w-3 h-3" aria-hidden="true" />
                <span>Premium</span>
              </span>
            )}
          </div>

          <p className="text-[14px] text-[#5C4B47] leading-relaxed">
            Export a structured snapshot of your verified allergies, active medications, lab test results, and medical history to share at clinic or hospital visits.
          </p>

          <button
            type="button"
            disabled={busyAction === 'export'}
            onClick={handleExportHealthSummary}
            className="w-full min-h-[46px] px-4 rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-55 text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>
              {busyAction === 'export'
                ? 'Generating Summary…'
                : 'Export Clinician Health Summary'}
            </span>
          </button>

          {exportedSummary && (
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2 text-[13px] text-[#5C4B47]">
              <p className="font-bold text-[#2A1F1D]">
                Health Summary Generated ({exportedSummary.generatedAt.slice(0, 10)})
              </p>
              <p className="tabular-nums">
                Allergies:{' '}
                {Array.isArray(exportedSummary.summary.allergies)
                  ? exportedSummary.summary.allergies.length
                  : 0}{' '}
                · Medications:{' '}
                {Array.isArray(exportedSummary.summary.medications)
                  ? exportedSummary.summary.medications.length
                  : 0}{' '}
                · Lab results:{' '}
                {Array.isArray(exportedSummary.summary.testResults)
                  ? exportedSummary.summary.testResults.length
                  : 0}
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Payment Ledger */}
      <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
        <h2 className="text-[20px] font-bold text-[#2A1F1D]">Payment Verification History</h2>
        {transactions.length === 0 ? (
          <p className="text-[14px] text-[#5C4B47]">
            No Paystack payment transactions recorded on this account yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px] border-collapse">
              <thead>
                <tr className="border-b border-[#EFE1DA] text-[#7D6B67]">
                  <th className="py-2 pr-4 font-semibold">Reference</th>
                  <th className="py-2 pr-4 font-semibold">Plan</th>
                  <th className="py-2 pr-4 font-semibold">Amount</th>
                  <th className="py-2 pr-4 font-semibold">Status</th>
                  <th className="py-2 font-semibold">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE1DA]">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pr-4 font-mono text-[13px] text-[#2A1F1D]">
                      {tx.paymentReference}
                    </td>
                    <td className="py-2.5 pr-4 capitalize text-[#5C4B47]">
                      {tx.planTier.replace('-', ' ')}
                    </td>
                    <td className="py-2.5 pr-4 font-semibold tabular-nums text-[#2A1F1D]">
                      {formatNairaFromMinor(tx.amountMinor)}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="px-2 py-0.5 rounded bg-[#FCE9D9] text-[#9B2F21] text-[12px] font-semibold capitalize">
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-[#7D6B67] tabular-nums">
                      {(tx.verifiedAt || tx.createdAt || '').slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
