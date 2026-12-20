import type { StoredDocument, StoredSubscription, StoredUserRecord } from '../db/store.ts';

export interface SystemSettingsPayload {
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  aiAssistantEnabled: boolean;
  freeDocumentAnalysisLimit: number;
  freeFamilyMemberLimit: number;
  individualPremiumMonthlyNgn: number;
  familyPremiumMonthlyNgn: number | null;
  familyPremiumMemberLimit: number | null;
  adminBannerNotice: string;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettingsPayload = {
  maintenanceMode: false,
  allowNewRegistrations: true,
  aiAssistantEnabled: true,
  freeDocumentAnalysisLimit: 2,
  freeFamilyMemberLimit: 2,
  individualPremiumMonthlyNgn: 3000,
  familyPremiumMonthlyNgn: null,
  familyPremiumMemberLimit: null,
  adminBannerNotice: '',
};

export interface UserEntitlementSummary {
  planTier: 'free' | 'individual-premium' | 'family-premium';
  isPremium: boolean;
  subscriptionStatus: StoredSubscription['status'] | 'inactive';
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  features: {
    unlimitedDocumentAnalysis: boolean;
    extendedCycleInsights: boolean;
    exportHealthSummary: boolean;
    unlimitedFamilyMembers: boolean;
    priorityPersonalContext: boolean;
  };
  limits: {
    documentAnalysisLimit: number | null;
    documentAnalysesUsed: number;
    familyMemberLimit: number | null;
  };
}

export function isSubscriptionActive(
  user: Pick<StoredUserRecord, 'planTier'>,
  subscription: StoredSubscription | null
): boolean {
  if (user.planTier === 'free') return false;
  if (!subscription) {
    // Allow if admin/webhook upgraded user.planTier directly
    return user.planTier === 'individual-premium' || user.planTier === 'family-premium';
  }
  if (subscription.status !== 'active') return false;
  if (subscription.currentPeriodEnd) {
    const endMs = new Date(subscription.currentPeriodEnd).getTime();
    if (Number.isFinite(endMs) && endMs <= Date.now()) {
      return false;
    }
  }
  return subscription.planTier !== 'free';
}

export function computeUserEntitlements(params: {
  user: Pick<StoredUserRecord, 'planTier'>;
  subscription: StoredSubscription | null;
  settings: SystemSettingsPayload;
  documents?: StoredDocument[];
}): UserEntitlementSummary {
  const { user, subscription, settings, documents = [] } = params;
  const premiumActive = isSubscriptionActive(user, subscription);
  const effectiveTier = premiumActive
    ? subscription?.planTier && subscription.planTier !== 'free'
      ? subscription.planTier
      : user.planTier
    : 'free';

  const analyzedCount = documents.filter((d) => Boolean(d.aiAnalysis)).length;

  return {
    planTier: effectiveTier,
    isPremium: premiumActive,
    subscriptionStatus: subscription?.status || (premiumActive ? 'active' : 'inactive'),
    currentPeriodStart: subscription?.currentPeriodStart || null,
    currentPeriodEnd: subscription?.currentPeriodEnd || null,
    features: {
      unlimitedDocumentAnalysis: premiumActive,
      extendedCycleInsights: premiumActive,
      exportHealthSummary: premiumActive,
      unlimitedFamilyMembers: effectiveTier === 'family-premium',
      priorityPersonalContext: premiumActive,
    },
    limits: {
      documentAnalysisLimit: premiumActive ? null : settings.freeDocumentAnalysisLimit,
      documentAnalysesUsed: analyzedCount,
      familyMemberLimit:
        effectiveTier === 'family-premium'
          ? settings.familyPremiumMemberLimit
          : effectiveTier === 'individual-premium'
            ? 4
            : settings.freeFamilyMemberLimit,
    },
  };
}
