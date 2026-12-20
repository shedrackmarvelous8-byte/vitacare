import { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  Crown,
  HelpCircle,
  Lock,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import type {
  FamilyMemberItem,
  IntegrationProbeItem,
  IntegrationReadinessItem,
  NotificationSettings,
  PrivacySettings,
  SubscriptionStatusSummary,
  UserProfile,
} from '../types/vitecare';
import { IMAGE_ASSET_CATALOGUE } from '../data/assetCatalogue';
import { ENABLE_TEMP_ADMIN_ENTRY } from '../config/adminEntry';
import { getFcmClientStatus, requestFcmWebPushToken } from '../lib/firebase';
import { vitecareApi } from '../services/apiClient';
import { openPaystackInlineCheckout } from '../services/paystackInline';
import {
  NigeriaLocationFields,
  type NigeriaLocationValue,
} from './NigeriaLocationFields';
import { VitaVoiceSettingsPanel } from './VitaVoiceSettingsPanel';

interface ProfileSettingsScreenProps {
  isAuthenticated: boolean;
  profile: UserProfile;
  notifications: NotificationSettings;
  privacy: PrivacySettings;
  familyMembers: FamilyMemberItem[];
  integrations: IntegrationReadinessItem[];
  subscription: SubscriptionStatusSummary | null;
  onUpdateProfile: (next: UserProfile) => Promise<void> | void;
  onUpdateNotifications: (next: NotificationSettings) => Promise<void> | void;
  onUpdatePrivacy: (next: PrivacySettings) => Promise<void> | void;
  onAddFamilyMember: (payload: {
    displayName: string;
    relationship: FamilyMemberItem['relationship'];
    isMinor: boolean;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRemoveFamilyMember: (memberId: string) => Promise<void>;
  onVerifySubscription: (
    paymentReference: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRefreshSession?: () => Promise<void>;
  onLogout: () => Promise<void>;
  onReplayWelcome: () => void;
  onOpenPremium?: () => void;
  onOpenAdmin?: () => void;
}

export function ProfileSettingsScreen({
  isAuthenticated,
  profile,
  notifications,
  privacy,
  familyMembers,
  integrations,
  subscription,
  onUpdateProfile,
  onUpdateNotifications,
  onUpdatePrivacy,
  onAddFamilyMember,
  onRemoveFamilyMember,
  onVerifySubscription,
  onRefreshSession,
  onLogout,
  onReplayWelcome,
  onOpenPremium,
  onOpenAdmin,
}: ProfileSettingsScreenProps) {
  const [showSupportFaq, setShowSupportFaq] = useState(false);
  const [showTechnicalAudit, setShowTechnicalAudit] = useState(false);
  const [profileSavedNotice, setProfileSavedNotice] = useState('');
  const [probingIntegrations, setProbingIntegrations] = useState(false);
  const [probeResults, setProbeResults] = useState<IntegrationProbeItem[]>([]);

  // Email verification via Brevo
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');
  const [verifyError, setVerifyError] = useState('');

  // FCM push notification readiness
  const fcmClient = getFcmClientStatus();
  const [fcmDeviceCount, setFcmDeviceCount] = useState(0);
  const [fcmServerConfigured, setFcmServerConfigured] = useState(false);
  const [pushNotice, setPushNotice] = useState('');
  const [pushError, setPushError] = useState('');

  const [draftName, setDraftName] = useState(profile.name);
  const [draftEmergencyName, setDraftEmergencyName] = useState(profile.emergencyContactName);
  const [draftEmergencyPhone, setDraftEmergencyPhone] = useState(profile.emergencyContactPhone);
  const [draftLocation, setDraftLocation] = useState<NigeriaLocationValue>({
    state: profile.locationState || '',
    lga: profile.locationLga || '',
    community: profile.locationCommunity || '',
  });

  useEffect(() => {
    setDraftName(profile.name);
    setDraftEmergencyName(profile.emergencyContactName);
    setDraftEmergencyPhone(profile.emergencyContactPhone);
    setDraftLocation({
      state: profile.locationState || '',
      lga: profile.locationLga || '',
      community: profile.locationCommunity || '',
    });
  }, [
    profile.id,
    profile.name,
    profile.emergencyContactName,
    profile.emergencyContactPhone,
    profile.locationState,
    profile.locationLga,
    profile.locationCommunity,
  ]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    vitecareApi.getNotifications().then((res) => {
      if (!active || !res.ok) return;
      setFcmDeviceCount(res.data.deviceTokens.filter((t) => t.active).length);
      setFcmServerConfigured(res.data.fcmConfigured);
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  // Paystack payment initialization & verification input
  const [paymentRef, setPaymentRef] = useState('');
  const [paystackAuthUrl, setPaystackAuthUrl] = useState('');
  const [planNotice, setPlanNotice] = useState('');
  const [planError, setPlanError] = useState('');

  // Family member form
  const [memberName, setMemberName] = useState('');
  const [memberRel, setMemberRel] = useState<FamilyMemberItem['relationship']>('child');
  const [familyNotice, setFamilyNotice] = useState('');
  const [familyError, setFamilyError] = useState('');

  const [paystackBusy, setPaystackBusy] = useState(false);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSavedNotice('');
    await onUpdateProfile({
      ...profile,
      name: draftName.trim() || profile.name,
      emergencyContactName: draftEmergencyName.trim(),
      emergencyContactPhone: draftEmergencyPhone.trim(),
      locationState: draftLocation.state,
      locationLga: draftLocation.state ? draftLocation.lga : '',
      locationCommunity:
        draftLocation.state && draftLocation.lga ? draftLocation.community.trim() : '',
    });
    setProfileSavedNotice('Profile details saved.');
  };

  const handleVerifyEmail = async () => {
    setVerifyNotice('');
    setVerifyError('');
    if (!verifyCode.trim()) {
      setVerifyError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    const res = await vitecareApi.verifyEmail(profile.email, verifyCode.trim());
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setVerifyError(errRes.error);
      return;
    }
    setVerifyCode('');
    setVerifyNotice('Email address verified.');
    if (onRefreshSession) {
      await onRefreshSession();
    }
  };

  const handleResendVerification = async () => {
    setVerifyNotice('');
    setVerifyError('');
    const res = await vitecareApi.resendVerificationEmail(profile.email);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setVerifyError(errRes.error);
      return;
    }
    setVerifyNotice(res.data.message);
  };

  const handleEnablePushNotifications = async () => {
    setPushNotice('');
    setPushError('');
    const tokenRes = await requestFcmWebPushToken();
    if (!tokenRes.ok) {
      const errRes = tokenRes as { ok: false; error: string };
      setPushError(errRes.error);
      return;
    }
    const platform = tokenRes.platform || 'web';
    const regRes = await vitecareApi.registerDeviceToken(tokenRes.token, platform);
    if (!regRes.ok) {
      const errRes = regRes as { ok: false; error: string };
      setPushError(errRes.error);
      return;
    }
    setFcmDeviceCount((c) => (regRes.data.deduplicated ? c : c + 1));
    setPushNotice(
      platform === 'android'
        ? 'Firebase Cloud Messaging push token registered for this Android device.'
        : 'Firebase Cloud Messaging push token registered for this browser.'
    );
  };

  const handleStartPaystack = async () => {
    if (paystackBusy) return;
    setPlanNotice('');
    setPlanError('');
    setPaystackAuthUrl('');
    setPaystackBusy(true);
    const res = await vitecareApi.initializePaystackPayment(
      window.location.href,
      'individual-premium'
    );
    setPaystackBusy(false);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setPlanError(errRes.error);
      return;
    }
    setPaystackAuthUrl(res.data.authorizationUrl);
    setPaymentRef(res.data.reference);

    if (res.data.accessCode) {
      const popupRes = await openPaystackInlineCheckout({
        accessCode: res.data.accessCode,
        reference: res.data.reference,
        onSuccess: async (confirmedRef) => {
          setPaymentRef(confirmedRef);
          const verifyRes = await onVerifySubscription(confirmedRef);
          if (!verifyRes.ok) {
            setPlanError(verifyRes.error);
            return;
          }
          setPaymentRef('');
          setPaystackAuthUrl('');
          setPlanNotice('Individual Premium verified via Paystack and activated.');
        },
        onCancel: () => {
          setPlanNotice(
            'Paystack checkout cancelled. No plan changes were made.'
          );
        },
        onError: (msg) => {
          setPlanError(msg);
        },
      });
      if (popupRes.opened) {
        setPlanNotice('Paystack checkout opened. Verification runs automatically on success.');
        return;
      }
      setPlanNotice(
        `${popupRes.reason} Use the hosted Paystack Checkout link below and verify reference ${res.data.reference}.`
      );
      return;
    }

    setPlanNotice('Paystack checkout session initialized. Complete payment and verify the reference below.');
  };

  const handleVerifyPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanNotice('');
    setPlanError('');
    if (!paymentRef.trim()) {
      setPlanError('Enter your Paystack transaction reference to verify server-side.');
      return;
    }
    const res = await onVerifySubscription(paymentRef.trim());
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setPlanError(errRes.error);
      return;
    }
    setPaymentRef('');
    setPaystackAuthUrl('');
    setPlanNotice('Individual Premium verified via Paystack and activated.');
  };

  const handleProbeIntegrations = async () => {
    setProbingIntegrations(true);
    const res = await vitecareApi.probeIntegrations();
    setProbingIntegrations(false);
    if (res.ok) {
      setProbeResults(res.data.checks);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setFamilyNotice('');
    setFamilyError('');
    if (memberName.trim().length < 2) {
      setFamilyError('Please enter a family member name.');
      return;
    }
    const isMinor = memberRel === 'child';
    const res = await onAddFamilyMember({
      displayName: memberName.trim(),
      relationship: memberRel,
      isMinor,
    });
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setFamilyError(errRes.error);
      return;
    }
    setMemberName('');
    setFamilyNotice(
      isMinor
        ? 'Child profile added with verified guardian oversight.'
        : 'Adult family member added. Private medical records remain restricted until they grant consent.'
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] sm:text-[28px] font-bold text-[#2A1F1D]">
            Profile &amp; Settings
          </h1>
          <p className="text-[16px] text-[#5C4B47]">
            Account details, family household controls, privacy preferences, membership, and platform readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {ENABLE_TEMP_ADMIN_ENTRY && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="min-h-[44px] px-4 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] border border-[#E5D5CD] text-[#2A1F1D] text-[15px] font-semibold inline-flex items-center gap-2"
            >
              <ShieldCheck className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
              <span>Admin</span>
            </button>
          )}
          {isAuthenticated ? (
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] px-4 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[15px] font-semibold inline-flex items-center gap-2"
            >
              <LogOut className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onReplayWelcome}
              className="min-h-[44px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold inline-flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Sign In or Create Account</span>
            </button>
          )}
        </div>
      </div>

      {/* Account Information & Subscriptions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-5 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4"
        >
          <h2 className="text-[20px] font-bold text-[#2A1F1D]">Account Information</h2>
          <div className="space-y-3">
            <div>
              <label htmlFor="prof-name" className="block text-[14px] font-medium text-[#5C4B47] mb-1">
                Full Name
              </label>
              <input
                id="prof-name"
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
              />
            </div>
            <div>
              <label htmlFor="prof-email" className="block text-[14px] font-medium text-[#5C4B47] mb-1">
                Email Address
              </label>
              <input
                id="prof-email"
                type="email"
                value={profile.email}
                readOnly
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7EEDC]/60 border border-[#E5D5CD] text-[16px] text-[#5C4B47]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="prof-emg-name" className="block text-[14px] font-medium text-[#5C4B47] mb-1">
                  Emergency Contact
                </label>
                <input
                  id="prof-emg-name"
                  type="text"
                  value={draftEmergencyName}
                  onChange={(e) => setDraftEmergencyName(e.target.value)}
                  placeholder="Contact name"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>
              <div>
                <label htmlFor="prof-emg-phone" className="block text-[14px] font-medium text-[#5C4B47] mb-1">
                  Emergency Phone
                </label>
                <input
                  id="prof-emg-phone"
                  type="text"
                  value={draftEmergencyPhone}
                  onChange={(e) => setDraftEmergencyPhone(e.target.value)}
                  placeholder="+234 ..."
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#EFE1DA] space-y-2">
              <p className="text-[14px] font-semibold text-[#2A1F1D]">
                Home Location (Nigeria)
              </p>
              <NigeriaLocationFields
                value={draftLocation}
                onChange={(next) => setDraftLocation(next)}
                compact
              />
            </div>

            <p className="text-[14px] text-[#7D6B67]">
              Session mode: <strong className="text-[#2A1F1D]">{profile.accountMode}</strong> · Plan:{' '}
              <strong className="text-[#C44736]">{subscription?.planTier || profile.planTier}</strong> · Email:{' '}
              <strong className={profile.emailVerified ? 'text-[#2A1F1D]' : 'text-[#C44736]'}>
                {profile.emailVerified ? 'Verified' : 'Verification Pending'}
              </strong>
            </p>

            {isAuthenticated && !profile.emailVerified && (
              <div className="rounded-2xl bg-[#FCE9D9]/60 border border-[#EFE1DA] p-3.5 space-y-2.5">
                <p className="text-[13px] font-medium text-[#2A1F1D]">
                  Verify your email via Brevo transactional verification
                </p>
                <div className="flex flex-wrap gap-2">
                  <label htmlFor="prof-verify-code" className="sr-only">
                    Email verification code
                  </label>
                  <input
                    id="prof-verify-code"
                    type="text"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="Enter verification code"
                    className="flex-1 min-w-[160px] min-h-[38px] px-3 rounded-xl bg-white border border-[#E5D5CD] text-[14px]"
                  />
                  <button
                    type="button"
                    onClick={handleVerifyEmail}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold"
                  >
                    Verify Email
                  </button>
                  <button
                    type="button"
                    onClick={handleResendVerification}
                    className="min-h-[38px] px-3 rounded-xl bg-[#FFF9F6] border border-[#E5D5CD] text-[#2A1F1D] text-[13px] font-semibold"
                  >
                    Resend Code
                  </button>
                </div>
                {verifyNotice && <p className="text-[13px] text-[#2A1F1D]">{verifyNotice}</p>}
                {verifyError && (
                  <p role="alert" className="text-[13px] font-medium text-[#B33524]">
                    {verifyError}
                  </p>
                )}
              </div>
            )}

            {profileSavedNotice && (
              <p className="text-[14px] font-medium text-[#2A1F1D] bg-[#FCE9D9] px-3.5 py-2 rounded-xl">
                {profileSavedNotice}
              </p>
            )}

            <button
              type="submit"
              className="w-full min-h-[44px] rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold"
            >
              Save Profile Changes
            </button>
          </div>
        </form>

        {/* Membership Plans & Server-Verified Payment */}
        <section className="lg:col-span-7 rounded-3xl bg-gradient-to-br from-[#FCE9D9]/80 to-[#FBE8E8]/80 border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <Crown className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                Vitecare Membership Plans
              </h2>
            </div>
            {onOpenPremium && (
              <button
                type="button"
                onClick={onOpenPremium}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold"
              >
                Open Premium Center
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div
              className={`rounded-2xl bg-[#FFF9F6] p-5 border space-y-2 ${
                profile.planTier === 'individual-premium'
                  ? 'border-[#C44736] ring-1 ring-[#C44736]'
                  : 'border-[#EFE1DA]'
              }`}
            >
              <p className="text-[14px] font-semibold text-[#C44736]">₦3,000 / month</p>
              <h3 className="text-[19px] font-bold text-[#2A1F1D]">Individual Premium</h3>
              <p className="text-[15px] text-[#5C4B47]">
                Unlimited symptom check-ins, lab PDF insights, and smart medication reminders for one member.
              </p>
            </div>

            <div
              className={`rounded-2xl bg-[#FFF9F6] p-5 border space-y-2 ${
                profile.planTier === 'family-premium'
                  ? 'border-[#C44736] ring-1 ring-[#C44736]'
                  : 'border-[#EFE1DA]'
              }`}
            >
              <p className="text-[14px] font-semibold text-[#C44736] inline-flex items-center gap-1.5">
                <Users className="w-4 h-4" aria-hidden="true" />
                <span>Household Care (Price Pending)</span>
              </p>
              <h3 className="text-[19px] font-bold text-[#2A1F1D]">Family Premium</h3>
              <p className="text-[15px] text-[#5C4B47]">
                Shared pediatric logs and guardian emergency cards. Final household member limit and monthly fee are being finalized.
              </p>
            </div>
          </div>

          <form onSubmit={handleVerifyPayment} className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[14px] font-semibold text-[#2A1F1D]">
                Paystack Checkout &amp; Reference Verification
              </p>
              <button
                type="button"
                disabled={!isAuthenticated || paystackBusy}
                onClick={handleStartPaystack}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] disabled:opacity-50 text-[#2A1F1D] text-[13px] font-semibold"
              >
                {paystackBusy ? 'Starting Checkout…' : 'Initialize Paystack Checkout (₦3,000)'}
              </button>
            </div>
            {paystackAuthUrl && (
              <p className="text-[13px] text-[#2A1F1D] bg-[#F7EEDC] px-3 py-2 rounded-xl break-all">
                Paystack checkout URL ready:{' '}
                <a
                  href={paystackAuthUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-[#C44736] underline"
                >
                  Open Paystack Checkout
                </a>
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <label htmlFor="payment-ref" className="sr-only">
                Paystack Transaction Reference
              </label>
              <input
                id="payment-ref"
                type="text"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                placeholder="Enter Paystack transaction reference..."
                className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              />
              <button
                type="submit"
                disabled={!isAuthenticated}
                className="min-h-[42px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-50 text-white text-[14px] font-semibold whitespace-nowrap"
              >
                Verify via Paystack
              </button>
            </div>
            <p className="text-[13px] text-[#7D6B67]">
              Premium features unlock only after Paystack server verification or signed x-paystack-signature webhook confirmation.
            </p>
          </form>

          {planNotice && (
            <p className="text-[14px] font-medium text-[#2A1F1D] bg-[#FFF9F6] px-4 py-2.5 rounded-xl border border-[#EFE1DA]">
              {planNotice}
            </p>
          )}
          {planError && (
            <p role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-4 py-2.5 rounded-xl">
              {planError}
            </p>
          )}
        </section>
      </div>

      {/* Family Accounts & Access Controls */}
      <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Users className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
          <h2 className="text-[20px] font-bold text-[#2A1F1D]">Family Household &amp; Privacy Boundaries</h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-2.5">
            {!isAuthenticated || familyMembers.length === 0 ? (
              <p className="text-[15px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-4">
                {isAuthenticated
                  ? 'Only your own profile is currently in this household.'
                  : 'Sign in to manage household members and guardian permissions.'}
              </p>
            ) : (
              <div className="divide-y divide-[#EFE1DA] rounded-2xl border border-[#EFE1DA] bg-white px-4">
                {familyMembers.map((m) => (
                  <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[16px] font-bold text-[#2A1F1D]">
                        {m.displayName}{' '}
                        <span className="text-[13px] font-semibold text-[#C44736] capitalize">
                          · {m.relationship}
                        </span>
                      </p>
                      <p className="text-[13px] text-[#5C4B47]">
                        {m.isMinor
                          ? 'Minor profile · Guardian record access enabled'
                          : m.relationship === 'self'
                            ? 'Household Owner'
                            : m.allowGuardianRead
                              ? 'Adult · Explicit read consent granted'
                              : 'Adult · Private health records protected'}
                      </p>
                    </div>
                    {m.relationship !== 'self' && (
                      <button
                        type="button"
                        aria-label={`Remove family member ${m.displayName}`}
                        onClick={() => onRemoveFamilyMember(m.id)}
                        className="min-w-[40px] min-h-[40px] rounded-xl text-[#7D6B67] hover:text-[#B33524] hover:bg-[#FBE8E8] flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleAddMember} className="lg:col-span-5 rounded-2xl bg-[#FCE9D9]/55 border border-[#EFE1DA] p-4 space-y-3">
            <h3 className="text-[16px] font-bold text-[#2A1F1D]">Add Household Member</h3>
            <div>
              <label htmlFor="fam-name" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                Member Name
              </label>
              <input
                id="fam-name"
                type="text"
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="e.g. Chidi Okafor"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              />
            </div>
            <div>
              <label htmlFor="fam-rel" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                Relationship
              </label>
              <select
                id="fam-rel"
                value={memberRel}
                onChange={(e) => setMemberRel(e.target.value as FamilyMemberItem['relationship'])}
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              >
                <option value="child">Child (Minor · Guardian Access)</option>
                <option value="spouse">Spouse / Partner (Adult · Private by Default)</option>
                <option value="parent">Parent (Adult · Private by Default)</option>
                <option value="dependent">Dependent (Adult · Private by Default)</option>
              </select>
            </div>
            {familyNotice && <p className="text-[13px] text-[#2A1F1D]">{familyNotice}</p>}
            {familyError && (
              <div role="alert" className="text-[13px] font-medium text-[#B33524] space-y-1.5">
                <p>{familyError}</p>
                {onOpenPremium && /premium|free plan/i.test(familyError) && (
                  <button
                    type="button"
                    onClick={onOpenPremium}
                    className="underline font-semibold text-[#C44736]"
                  >
                    View Vitecare Premium Plans
                  </button>
                )}
              </div>
            )}
            <button
              type="submit"
              disabled={!isAuthenticated}
              className="w-full min-h-[42px] rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-50 text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Family Member</span>
            </button>
          </form>
        </div>
      </section>

      {/* Privacy & Notification Preferences */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Lock className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">Privacy &amp; Consents</h2>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              role="switch"
              aria-checked={profile.consents.locationForNearbyCare}
              onClick={() =>
                onUpdateProfile({
                  ...profile,
                  consents: {
                    ...profile.consents,
                    locationForNearbyCare: !profile.consents.locationForNearbyCare,
                  },
                })
              }
              className="w-full text-left rounded-2xl p-3.5 bg-white border border-[#EFE1DA] flex items-center justify-between gap-4"
            >
              <div>
                <span className="block text-[15px] font-semibold text-[#2A1F1D]">
                  Allow Approximate Location for Nearby Care
                </span>
                <span className="block text-[14px] text-[#5C4B47]">
                  Required before querying nearby clinics with GPS coordinates.
                </span>
              </div>
              <span
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  profile.consents.locationForNearbyCare
                    ? 'bg-[#C44736] text-white'
                    : 'bg-[#F7EEDC] text-transparent'
                }`}
                aria-hidden="true"
              >
                <Check className="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={profile.consents.sharePersonalHealthContext ?? true}
              onClick={() =>
                onUpdateProfile({
                  ...profile,
                  consents: {
                    ...profile.consents,
                    sharePersonalHealthContext: !(
                      profile.consents.sharePersonalHealthContext ?? true
                    ),
                  },
                })
              }
              className="w-full text-left rounded-2xl p-3.5 bg-white border border-[#EFE1DA] flex items-center justify-between gap-4"
            >
              <div>
                <span className="block text-[15px] font-semibold text-[#2A1F1D]">
                  Use Relevant Personal Health Records in AI Guidance
                </span>
                <span className="block text-[14px] text-[#5C4B47]">
                  Allows the AI Assistant to reference matching allergies, medications, conditions, and lab insights for safer answers.
                </span>
              </div>
              <span
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  (profile.consents.sharePersonalHealthContext ?? true)
                    ? 'bg-[#C44736] text-white'
                    : 'bg-[#F7EEDC] text-transparent'
                }`}
                aria-hidden="true"
              >
                <Check className="w-4 h-4" />
              </span>
            </button>

            {(
              [
                {
                  key: 'biometricAppLock' as const,
                  label: 'Require App Lock on Device Resume',
                  hint: 'Recommended on shared tablets or phones.',
                },
                {
                  key: 'autoClearChatAfter30Days' as const,
                  label: 'Auto-Archive Symptom Chats After 30 Days',
                  hint: 'Keeps recent assistant history concise.',
                },
                {
                  key: 'shareAnonymizedInsights' as const,
                  label: 'Share Anonymized Symptom Trends',
                  hint: 'Helps improve seasonal health guidance.',
                },
              ]
            ).map((item) => {
              const checked = privacy[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  onClick={() => onUpdatePrivacy({ ...privacy, [item.key]: !checked })}
                  className="w-full text-left rounded-2xl p-3.5 bg-white border border-[#EFE1DA] flex items-center justify-between gap-4"
                >
                  <div>
                    <span className="block text-[15px] font-semibold text-[#2A1F1D]">
                      {item.label}
                    </span>
                    <span className="block text-[14px] text-[#5C4B47]">{item.hint}</span>
                  </div>
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      checked ? 'bg-[#C44736] text-white' : 'bg-[#F7EEDC] text-transparent'
                    }`}
                    aria-hidden="true"
                  >
                    <Check className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Bell className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">Notification Preferences</h2>
          </div>

          <div className="space-y-3">
            {(
              [
                {
                  key: 'medicationReminders' as const,
                  label: 'Medication Dose Reminders',
                  hint: 'Daily timing prompts for active prescriptions.',
                },
                {
                  key: 'cyclePredictions' as const,
                  label: 'Women’s Health Cycle Alerts',
                  hint: 'Period start and fertile window notifications.',
                },
                {
                  key: 'appointmentAlerts' as const,
                  label: 'Care Visit & Lab Follow-Up Alerts',
                  hint: 'Reminders for upcoming clinic or lab visits.',
                },
                {
                  key: 'educationalDigest' as const,
                  label: 'Weekly Health Education Digest',
                  hint: 'Seasonal cold, allergy, and nutrition articles.',
                },
              ]
            ).map((item) => {
              const checked = notifications[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  onClick={() =>
                    onUpdateNotifications({ ...notifications, [item.key]: !checked })
                  }
                  className="w-full text-left rounded-2xl p-3.5 bg-white border border-[#EFE1DA] flex items-center justify-between gap-4"
                >
                  <div>
                    <span className="block text-[15px] font-semibold text-[#2A1F1D]">
                      {item.label}
                    </span>
                    <span className="block text-[14px] text-[#5C4B47]">{item.hint}</span>
                  </div>
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      checked ? 'bg-[#C44736] text-white' : 'bg-[#F7EEDC] text-transparent'
                    }`}
                    aria-hidden="true"
                  >
                    <Check className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl bg-[#FCE9D9]/50 border border-[#EFE1DA] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[14px] font-semibold text-[#2A1F1D]">
                  Firebase Cloud Messaging (Push Alerts)
                </p>
                <p className="text-[13px] text-[#5C4B47]">
                  {fcmClient.configured
                    ? `FCM enabled (${fcmClient.projectId}) · ${fcmDeviceCount} registered device${
                        fcmDeviceCount === 1 ? '' : 's'
                      }${fcmServerConfigured ? ' · Server dispatch active' : ''}`
                    : 'FCM client configuration pending'}
                </p>
              </div>
              <button
                type="button"
                disabled={!isAuthenticated || !fcmClient.configured}
                onClick={handleEnablePushNotifications}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#FFF9F6] border border-[#E5D5CD] hover:bg-[#FCE9D9] disabled:opacity-50 text-[#2A1F1D] text-[13px] font-semibold"
              >
                Enable Browser Push
              </button>
            </div>
            {pushNotice && <p className="text-[13px] text-[#2A1F1D]">{pushNotice}</p>}
            {pushError && <p className="text-[13px] text-[#8E2416]">{pushError}</p>}
          </div>
        </section>
      </div>

      {/* Vita Voice Preferences */}
      <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Volume2 className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
          <div>
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">Vita Voice Preferences</h2>
            <p className="text-[14px] text-[#5C4B47]">
              Choose Vita&apos;s preferred calm male voice, adjust speaking speed, and preview playback.
            </p>
          </div>
        </div>
        <div className="max-w-xl">
          <VitaVoiceSettingsPanel />
        </div>
      </section>

      {/* Help & Support + Live Platform Integration Status */}
      <section className="rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">Help &amp; Support</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowSupportFaq((v) => !v)}
              className="min-h-[42px] px-4 rounded-xl bg-[#FFF9F6] border border-[#EFE1DA] text-[14px] font-semibold text-[#2A1F1D]"
            >
              {showSupportFaq ? 'Hide Help Guide' : 'View Help & Safety FAQ'}
            </button>
            <button
              type="button"
              onClick={() => setShowTechnicalAudit((v) => !v)}
              className="min-h-[42px] px-4 rounded-xl bg-[#FCE9D9] text-[14px] font-semibold text-[#2A1F1D] inline-flex items-center gap-1.5"
            >
              <ShieldCheck className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
              <span>{showTechnicalAudit ? 'Hide Platform Readiness' : 'Platform Integration Status'}</span>
            </button>
          </div>
        </div>

        {showSupportFaq && (
          <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-3 text-[15px] text-[#5C4B47]">
            <p>
              <strong className="text-[#2A1F1D]">Is Vitecare a substitute for emergency care?</strong>{' '}
              No. If you or someone nearby experiences chest pain, severe trouble breathing, sudden confusion, or uncontrolled bleeding, call local emergency services right away.
            </p>
            <p>
              <strong className="text-[#2A1F1D]">How is my health information stored?</strong>{' '}
              Signed-in account profiles, medical records, uploaded documents, and cycle logs are stored on the Vitecare backend database protected by session authentication and owner-only permissions.
            </p>
          </div>
        )}

        {showTechnicalAudit && (
          <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[15px] font-semibold text-[#2A1F1D]">
                Approved Vitecare 2.0 Services ({integrations.length}) ·{' '}
                {IMAGE_ASSET_CATALOGUE.filter((a) => a.integrationStatus === 'Integrated').length}{' '}
                Verified Medical Assets Integrated
              </p>
              <button
                type="button"
                disabled={probingIntegrations}
                onClick={handleProbeIntegrations}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-50 text-white text-[13px] font-semibold"
              >
                {probingIntegrations ? 'Testing Connections…' : 'Test Approved Connections'}
              </button>
            </div>

            {probeResults.length > 0 && (
              <div className="rounded-xl bg-[#FCE9D9]/45 border border-[#EFE1DA] p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px]">
                {probeResults.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2A1F1D]">{p.provider}</span>
                    <span
                      className={`px-2 py-0.5 rounded font-semibold ${
                        p.status === 'operational'
                          ? 'bg-[#FCE9D9] text-[#9B2F21]'
                          : 'bg-[#FBE8E8] text-[#8E2416]'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="divide-y divide-[#EFE1DA] text-[14px]">
              {integrations.map((svc) => (
                <div
                  key={svc.id}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-[#2A1F1D]">{svc.service}</span>
                    <span className="text-[#5C4B47] block">
                      {svc.provider} · {svc.endpoint}
                    </span>
                    <span className="text-[#7D6B67] block">{svc.notes}</span>
                    {svc.missingEnvVars.length > 0 && (
                      <span className="text-[#8E2416] block">
                        Missing config: {svc.missingEnvVars.join(', ')}
                      </span>
                    )}
                  </div>
                  <span
                    className={`font-semibold shrink-0 px-2.5 py-1 rounded-lg ${
                      svc.configured
                        ? 'bg-[#FCE9D9] text-[#9B2F21]'
                        : 'bg-[#FBE8E8] text-[#8E2416]'
                    }`}
                  >
                    {svc.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
