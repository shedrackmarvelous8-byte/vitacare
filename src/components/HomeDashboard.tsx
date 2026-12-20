import {
  ArrowRight,
  BellRing,
  CalendarHeart,
  Crown,
  FileText,
  HeartPulse,
  Info,
  MapPin,
  MessageSquareHeart,
  Pill,
  ShieldAlert,
} from 'lucide-react';
import type {
  AppTab,
  HealthContentItem,
  MedicationRecord,
  PlatformSettingsSummary,
  TestResultRecord,
  UserEntitlementsSummary,
  UserProfile,
  WomensHealthState,
} from '../types/vitecare';
import { EDUCATION_SPOTLIGHTS } from '../data/seedData';
import { calculateCycleStatus } from '../utils/healthLogic';
import { MedicalIllustration } from './MedicalIllustration';

interface HomeDashboardProps {
  profile: UserProfile;
  medications: MedicationRecord[];
  testResults: TestResultRecord[];
  womensHealth: WomensHealthState;
  allergyCount: number;
  healthContent?: HealthContentItem[];
  platformStatus?: PlatformSettingsSummary | null;
  entitlements?: UserEntitlementsSummary | null;
  onNavigateTab: (tab: AppTab, prefillSymptom?: string) => void;
  onOpenWomensHealth: () => void;
}

export function HomeDashboard({
  profile,
  medications,
  testResults,
  womensHealth,
  allergyCount,
  healthContent,
  platformStatus,
  entitlements,
  onNavigateTab,
  onOpenWomensHealth,
}: HomeDashboardProps) {
  const firstName = profile.name.trim().split(' ')[0] || 'there';
  const activeMeds = medications.filter((m) => m.active);
  const cycleSummary = calculateCycleStatus(
    womensHealth.lastPeriodStartISO,
    womensHealth.averageCycleLength,
    womensHealth.averagePeriodLength,
    '2026-12-18'
  );

  const liveGuides =
    healthContent && healthContent.length > 0
      ? healthContent.map((item) => ({
          id: item.id,
          kicker: item.kicker || item.category,
          title: item.title,
          summary: item.summary,
          assetId: item.assetId || 'fever_temperature_check',
          targetTab: item.targetTab || 'assistant',
        }))
      : EDUCATION_SPOTLIGHTS;

  const isPremium = Boolean(entitlements?.isPremium || profile.planTier !== 'free');
  const individualPriceDisplay = platformStatus?.individualPremiumMonthlyNgn
    ? `₦${platformStatus.individualPremiumMonthlyNgn.toLocaleString('en-NG')} / mo`
    : '₦3,000 / mo';

  return (
    <div className="space-y-8">
      {platformStatus?.adminBannerNotice && (
        <div
          role="status"
          className="rounded-2xl bg-[#FCE9D9] border border-[#E6C8BC] px-4 py-3 flex items-start gap-3 text-[14px] text-[#2A1F1D]"
        >
          <Info className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-medium">{platformStatus.adminBannerNotice}</p>
        </div>
      )}

      {/* Section 1: Personalized Hero + Primary AI Assistant Access */}
      <section
        aria-label="Personal health welcome"
        className="rounded-3xl bg-gradient-to-br from-[#FCE9D9] via-[#FBE8E8] to-[#F7EEDC] border border-[#EFE1DA] p-6 sm:p-8"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-8 space-y-4">
            <p className="text-[15px] font-medium text-[#5C4B47]">
              Good morning, {firstName} · Blood type {profile.bloodType} · {activeMeds.length} active medications
            </p>
            <h1 className="text-[24px] sm:text-[32px] font-bold leading-tight text-[#2A1F1D]">
              How are you feeling today?
            </h1>
            <p className="text-[18px] leading-relaxed text-[#5C4B47] max-w-2xl">
              Describe a symptom, check fever or respiratory guidance, or attach a lab report for clear, structured health support.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigateTab('assistant')}
                className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[16px] font-semibold inline-flex items-center gap-2 shadow-sm transition-colors duration-150"
              >
                <MessageSquareHeart className="w-5 h-5" aria-hidden="true" />
                <span>Ask Vita — AI Health Companion</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('health')}
                className="min-h-[48px] px-5 py-3 rounded-2xl bg-[#FFF9F6] hover:bg-[#F7EEDC] text-[#2A1F1D] border border-[#E6D5CD] text-[16px] font-semibold inline-flex items-center gap-2 transition-colors duration-150"
              >
                <FileText className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                <span>Open My Health</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('premium')}
                className="min-h-[48px] px-5 py-3 rounded-2xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#9B2F21] border border-[#E6C8BC] text-[15px] font-semibold inline-flex items-center gap-2 transition-colors duration-150"
              >
                <Crown className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                <span>{isPremium ? 'Premium Active' : `Vitecare Premium (${individualPriceDisplay})`}</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-4 flex items-center justify-center">
            <div className="w-full max-w-[240px] rounded-2xl bg-[#FFF9F6]/90 p-5 border border-[#EFE1DA] flex flex-col items-center">
              <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#FBE8E8] to-[#FCE9D9] text-[#C44736] flex items-center justify-center border border-[#F0D5D1]">
                <HeartPulse className="w-10 h-10" aria-hidden="true" />
              </div>
              <span className="text-[15px] font-semibold text-[#2A1F1D] mt-3">
                Health Overview Ready
              </span>
              <span className="text-[14px] text-[#5C4B47] text-center mt-0.5">
                {testResults.length} recent lab results · {allergyCount} allergies logged
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Quick Health Actions */}
      <section aria-labelledby="quick-actions-heading" className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="quick-actions-heading" className="text-[22px] font-bold text-[#2A1F1D]">
            Quick Health Actions
          </h2>
          <span className="text-[14px] text-[#5C4B47]">Tap any action to continue</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigateTab('assistant', 'My thermometer reads 38.5°C and I feel feverish.')}
            className="text-left rounded-2xl bg-[#FFF9F6] hover:bg-[#FCE9D9]/60 border border-[#EFE1DA] p-5 transition-colors duration-150 flex items-start gap-4 min-h-[96px]"
          >
            <MedicalIllustration
              assetId="fever_temperature_check"
              alt="Fever temperature check guide"
              containerClassName="w-14 h-14 shrink-0 rounded-xl bg-[#FCE9D9]/60 p-1"
            />
            <div>
              <span className="block text-[16px] font-semibold text-[#2A1F1D]">Check a Fever</span>
              <span className="block text-[14px] text-[#5C4B47] mt-1">
                Guided triage &amp; safe cooling steps
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenWomensHealth}
            className="text-left rounded-2xl bg-[#FFF9F6] hover:bg-[#FBE8E8]/70 border border-[#EFE1DA] p-5 transition-colors duration-150 flex items-start gap-4 min-h-[96px]"
          >
            <span className="w-14 h-14 shrink-0 rounded-xl bg-[#FBE8E8] text-[#C44736] flex items-center justify-center">
              <CalendarHeart className="w-7 h-7" aria-hidden="true" />
            </span>
            <div>
              <span className="block text-[16px] font-semibold text-[#2A1F1D]">Women’s Health</span>
              <span className="block text-[14px] text-[#5C4B47] mt-1 tabular-nums">
                Cycle Day {cycleSummary.cycleDay} · {cycleSummary.phase}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('care')}
            className="text-left rounded-2xl bg-[#FFF9F6] hover:bg-[#F7EEDC] border border-[#EFE1DA] p-5 transition-colors duration-150 flex items-start gap-4 min-h-[96px]"
          >
            <span className="w-14 h-14 shrink-0 rounded-xl bg-[#F7EEDC] text-[#C44736] flex items-center justify-center">
              <MapPin className="w-7 h-7" aria-hidden="true" />
            </span>
            <div>
              <span className="block text-[16px] font-semibold text-[#2A1F1D]">Nearby Care</span>
              <span className="block text-[14px] text-[#5C4B47] mt-1">
                36 States &amp; FCT · 774 Nigerian LGAs
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('health')}
            className="text-left rounded-2xl bg-[#FFF9F6] hover:bg-[#FCE9D9]/50 border border-[#EFE1DA] p-5 transition-colors duration-150 flex items-start gap-4 min-h-[96px]"
          >
            <span className="w-14 h-14 shrink-0 rounded-xl bg-[#FCE9D9] text-[#C44736] flex items-center justify-center">
              <Pill className="w-7 h-7" aria-hidden="true" />
            </span>
            <div>
              <span className="block text-[16px] font-semibold text-[#2A1F1D]">Medications &amp; Labs</span>
              <span className="block text-[14px] text-[#5C4B47] mt-1 tabular-nums">
                {activeMeds.length} active · {testResults.length} test results
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* Section 3: Health Overview & Upcoming Reminders + Women's Health & Nearby Care Entry Points */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Upcoming Reminders & Medication Checklist */}
        <div className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[22px] font-bold text-[#2A1F1D]">Upcoming Reminders</h2>
            <button
              type="button"
              onClick={() => onNavigateTab('health')}
              className="text-[15px] font-semibold text-[#C44736] hover:underline whitespace-nowrap"
            >
              Manage Records
            </button>
          </div>

          <div className="divide-y divide-[#EFE1DA]">
            {activeMeds.slice(0, 3).map((med) => (
              <div key={med.id} className="py-3.5 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <BellRing className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-[16px] font-semibold text-[#2A1F1D]">
                      {med.name} · {med.dosage}
                    </p>
                    <p className="text-[14px] text-[#5C4B47]">
                      {med.schedule} · {med.purpose}
                    </p>
                  </div>
                </div>
                <span className="text-[14px] font-medium text-[#5C4B47] whitespace-nowrap">
                  Scheduled
                </span>
              </div>
            ))}
            <div className="pt-3.5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <CalendarHeart className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-[16px] font-semibold text-[#2A1F1D]">
                    Next Predicted Period Window
                  </p>
                  <p className="text-[14px] text-[#5C4B47] tabular-nums">
                    Starts around {cycleSummary.nextPeriodDateISO} · In {cycleSummary.daysUntilNextPeriod} days
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenWomensHealth}
                className="text-[15px] font-semibold text-[#C44736] hover:underline whitespace-nowrap"
              >
                View Cycle
              </button>
            </div>
          </div>
        </div>

        {/* Women's Health & Nearby Care Highlights */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-3xl bg-[#FBE8E8]/75 border border-[#EFE1DA] p-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">Women’s Health</h2>
              <span className="text-[14px] font-semibold text-[#C44736] tabular-nums">
                Day {cycleSummary.cycleDay} of {womensHealth.averageCycleLength}
              </span>
            </div>
            <p className="text-[16px] text-[#5C4B47]">
              Current phase: <strong className="text-[#2A1F1D]">{cycleSummary.phase}</strong>. {cycleSummary.phaseDescription}
            </p>
            <button
              type="button"
              onClick={onOpenWomensHealth}
              className="min-h-[44px] inline-flex items-center gap-2 text-[15px] font-semibold text-[#C44736] hover:underline"
            >
              <span>Open Cycle Calendar &amp; Symptom Log</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">Nearby Care</h2>
              <ShieldAlert className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
            </div>
            <p className="text-[16px] text-[#5C4B47]">
              Find hospitals, walk-in clinics, pharmacies, and blood labs across all 36 Nigerian states, FCT, and 774 LGAs.
            </p>
            <button
              type="button"
              onClick={() => onNavigateTab('care')}
              className="min-h-[44px] inline-flex items-center gap-2 text-[15px] font-semibold text-[#C44736] hover:underline"
            >
              <span>Explore Care Directory</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Section 4: Helpful Health Education Content (Admin CMS backed when published) */}
      <section aria-labelledby="education-heading" className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="education-heading" className="text-[22px] font-bold text-[#2A1F1D]">
            Health Education &amp; Symptom Guides
          </h2>
          <span className="text-[14px] text-[#5C4B47]">Evidence-based patient summaries</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {liveGuides.map((item) => (
            <article
              key={item.id}
              className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-5 sm:p-6 flex flex-col sm:flex-row gap-5 items-center"
            >
              <div className="w-32 h-32 shrink-0 rounded-2xl bg-[#FCE9D9]/55 p-3 flex items-center justify-center">
                <MedicalIllustration
                  assetId={item.assetId}
                  alt={item.title}
                  containerClassName="w-full h-full"
                />
              </div>
              <div className="flex-1 space-y-2">
                <p className="text-[14px] font-medium text-[#C44736]">{item.kicker}</p>
                <h3 className="text-[18px] font-bold text-[#2A1F1D]">{item.title}</h3>
                <p className="text-[15px] leading-relaxed text-[#5C4B47]">{item.summary}</p>
                <button
                  type="button"
                  onClick={() => onNavigateTab(item.targetTab, item.title)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#C44736] hover:underline pt-1"
                >
                  <span>Explore guide</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
