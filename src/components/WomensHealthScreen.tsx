import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CalendarHeart,
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  HeartPulse,
  Info,
  Lock,
  Plus,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CycleLogEntry, WomensHealthState } from '../types/vitecare';
import {
  calculateCycleInsights,
  calculateCycleStatus,
  getCycleCalendarMonth,
} from '../utils/healthLogic';
import { MedicalIllustration } from './MedicalIllustration';

interface WomensHealthScreenProps {
  state: WomensHealthState;
  isPremium: boolean;
  onUpdateState: (next: WomensHealthState) => Promise<void> | void;
  onBack: () => void;
  onOpenPremium?: () => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SYMPTOM_OPTIONS = [
  'Mild cramps',
  'Severe cramps',
  'Lower back ache',
  'Fatigue',
  'Headache',
  'Bloating',
  'Breast tenderness',
  'Acne breakout',
  'Mood changes',
  'Heavy bleeding',
];

export function WomensHealthScreen({
  state,
  isPremium,
  onUpdateState,
  onBack,
  onOpenPremium,
}: WomensHealthScreenProps) {
  const todayISO = new Date().toISOString().slice(0, 10);
  const [viewYear, setViewYear] = useState(() => new Date().getUTCFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getUTCMonth());
  const [selectedDateISO, setSelectedDateISO] = useState(todayISO);
  const [activeTab, setActiveTab] = useState<'tracker' | 'phases' | 'insights'>('tracker');
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Cycle Setup form state
  const [draftLastPeriod, setDraftLastPeriod] = useState(state.lastPeriodStartISO);
  const [draftCycleLen, setDraftCycleLen] = useState(String(state.averageCycleLength));
  const [draftPeriodLen, setDraftPeriodLen] = useState(String(state.averagePeriodLength));
  const [draftRegularity, setDraftRegularity] = useState<WomensHealthState['cycleRegularity']>(
    state.cycleRegularity || 'Regular'
  );
  const [draftReminders, setDraftReminders] = useState(state.remindersEnabled);
  const [draftReminderDays, setDraftReminderDays] = useState(String(state.reminderDaysBefore));

  // Daily log state
  const existingLog = state.logs.find((l) => l.dateISO === selectedDateISO);
  const [flow, setFlow] = useState<CycleLogEntry['flow']>(existingLog?.flow || 'None');
  const [selectedSymptoms, setSelectedSymptoms] = useState<string[]>(
    existingLog?.symptoms || []
  );
  const [notes, setNotes] = useState(existingLog?.notes || '');
  const [savedFeedback, setSavedFeedback] = useState('');

  const summary = calculateCycleStatus(
    state.lastPeriodStartISO,
    state.averageCycleLength,
    state.averagePeriodLength,
    todayISO
  );

  const insights = calculateCycleInsights(state.logs, state);

  const cells = getCycleCalendarMonth(
    viewYear,
    viewMonth,
    state.lastPeriodStartISO,
    state.averageCycleLength,
    state.averagePeriodLength,
    todayISO
  );

  const handleSelectDay = (dateISO: string) => {
    setSelectedDateISO(dateISO);
    const log = state.logs.find((l) => l.dateISO === dateISO);
    setFlow(log?.flow || 'None');
    setSelectedSymptoms(log?.symptoms || []);
    setNotes(log?.notes || '');
    setSavedFeedback('');
  };

  const handleToggleSymptom = (sym: string) => {
    setSelectedSymptoms((prev) =>
      prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]
    );
  };

  const handleSaveLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const newEntry: CycleLogEntry = {
      dateISO: selectedDateISO,
      flow,
      symptoms: selectedSymptoms,
      notes: notes.trim(),
    };
    const filtered = state.logs.filter((l) => l.dateISO !== selectedDateISO);
    const nextState: WomensHealthState = {
      ...state,
      logs: [newEntry, ...filtered].sort((a, b) => b.dateISO.localeCompare(a.dateISO)),
    };
    await onUpdateState(nextState);
    setSavedFeedback(`Cycle log saved for ${selectedDateISO}.`);
  };

  const handleQuickPeriodStart = async () => {
    const nextState: WomensHealthState = {
      ...state,
      lastPeriodStartISO: todayISO,
    };
    const logEntry: CycleLogEntry = {
      dateISO: todayISO,
      flow: 'Heavy',
      symptoms: ['Mild cramps', 'Fatigue'],
      notes: 'Recorded via "My period has started" quick action.',
    };
    const filtered = state.logs.filter((l) => l.dateISO !== todayISO);
    nextState.logs = [logEntry, ...filtered].sort((a, b) => b.dateISO.localeCompare(a.dateISO));
    await onUpdateState(nextState);
    setSelectedDateISO(todayISO);
    setFlow('Heavy');
    setSavedFeedback('Period start recorded for today. Future estimates recalculated.');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextState: WomensHealthState = {
      ...state,
      lastPeriodStartISO: draftLastPeriod || state.lastPeriodStartISO,
      averageCycleLength: Math.min(45, Math.max(21, Number(draftCycleLen) || 28)),
      averagePeriodLength: Math.min(10, Math.max(2, Number(draftPeriodLen) || 5)),
      cycleRegularity: draftRegularity,
      remindersEnabled: draftReminders,
      reminderDaysBefore: Math.min(7, Math.max(1, Number(draftReminderDays) || 2)),
    };
    await onUpdateState(nextState);
    setShowSettingsModal(false);
    setSavedFeedback('Cycle settings updated successfully.');
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  };

  const hasSevereSymptoms = selectedSymptoms.some(
    (s) => /severe/i.test(s) || /heavy bleeding/i.test(s)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[15px] font-semibold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <div>
            <h1 className="text-[24px] sm:text-[28px] font-bold text-[#2A1F1D]">
              Women’s Health &amp; Cycle Tracker
            </h1>
            <p className="text-[16px] text-[#5C4B47]">
              Menstrual overview, calendar predictions, phase education, and symptom tracking.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleQuickPeriodStart}
            className="min-h-[44px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold inline-flex items-center gap-2 shadow-sm"
          >
            <HeartPulse className="w-4 h-4" aria-hidden="true" />
            <span>My Period Has Started</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            className="min-h-[44px] px-4 rounded-xl bg-[#FFF9F6] hover:bg-[#FCE9D9] text-[#2A1F1D] border border-[#E5D5CD] text-[15px] font-semibold inline-flex items-center gap-2"
          >
            <Settings className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
            <span>Cycle Setup</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div
        role="tablist"
        aria-label="Women's Health sections"
        className="flex flex-wrap gap-2 p-1.5 rounded-2xl bg-[#F7EEDC] border border-[#EFE1DA]"
      >
        {(
          [
            { id: 'tracker', label: 'Calendar & Symptom Log' },
            { id: 'phases', label: 'Four Cycle Phases Guide' },
            { id: 'insights', label: 'Personal Cycle Insights' },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[42px] px-4 py-2 rounded-xl text-[14px] font-semibold whitespace-nowrap ${
                active
                  ? 'bg-[#FFF9F6] text-[#C44736] shadow-sm'
                  : 'text-[#5C4B47] hover:text-[#2A1F1D]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'tracker' && (
        <div className="space-y-6">
          {/* Cycle Overview Banner */}
          <section className="rounded-3xl bg-gradient-to-br from-[#FBE8E8] via-[#FCE9D9] to-[#F7EEDC] border border-[#EFE1DA] p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            <div className="md:col-span-8 space-y-2.5">
              <p className="text-[15px] font-semibold text-[#C44736] flex items-center gap-2">
                <CalendarHeart className="w-5 h-5" aria-hidden="true" />
                <span>
                  Cycle Day {summary.cycleDay} of {state.averageCycleLength} · {summary.phase} Phase
                </span>
              </p>
              <h2 className="text-[22px] sm:text-[26px] font-bold text-[#2A1F1D]">
                Next period expected in {summary.daysUntilNextPeriod} days ({summary.nextPeriodDateISO})
              </h2>
              <p className="text-[16px] text-[#5C4B47] max-w-2xl">{summary.phaseDescription}</p>
              {state.cycleRegularity !== 'Regular' && (
                <p className="text-[13px] font-medium text-[#8E2416] bg-[#FBE8E8] px-3 py-1.5 rounded-xl inline-block">
                  Note: Cycle regularity is set to <strong>{state.cycleRegularity}</strong>. Estimation windows are wider and less deterministic.
                </p>
              )}
            </div>

            <div className="md:col-span-4 rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-semibold text-[#2A1F1D] flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                  <span>Cycle Reminders</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.remindersEnabled}
                  onClick={async () => {
                    await onUpdateState({ ...state, remindersEnabled: !state.remindersEnabled });
                  }}
                  className={`min-h-[36px] px-3.5 rounded-xl text-[14px] font-semibold transition-colors ${
                    state.remindersEnabled
                      ? 'bg-[#C44736] text-white'
                      : 'bg-[#F7EEDC] text-[#5C4B47]'
                  }`}
                >
                  {state.remindersEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <p className="text-[14px] text-[#5C4B47] tabular-nums">
                Notify {state.reminderDaysBefore} days before predicted start · Fertile window: Days{' '}
                {summary.fertileWindowStartDay}–{summary.fertileWindowEndDay}
              </p>
              <p className="text-[12px] text-[#7D6B67] flex items-center gap-1">
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Lock-screen privacy protects sensitive details by default.</span>
              </p>
            </div>
          </section>

          {/* Main Split: Calendar + Daily Symptom Log */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Interactive Cycle Calendar */}
            <section
              aria-label="Cycle calendar"
              className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Previous month"
                    onClick={() => shiftMonth(-1)}
                    className="min-w-[44px] min-h-[44px] rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] flex items-center justify-center"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next month"
                    onClick={() => shiftMonth(1)}
                    className="min-w-[44px] min-h-[44px] rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] flex items-center justify-center"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 text-center text-[14px] font-semibold text-[#7D6B67]">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {cells.map((cell) => {
                  const isSelected = cell.dateISO === selectedDateISO;
                  const hasLog = state.logs.some((l) => l.dateISO === cell.dateISO);

                  let bgClass = 'bg-white border-[#EFE1DA] text-[#2A1F1D]';
                  if (!cell.inCurrentMonth) {
                    bgClass = 'bg-[#FFF9F6] border-transparent text-[#A3938E]';
                  } else if (cell.isPredictedPeriod) {
                    bgClass = 'bg-[#FBE8E8] border-[#ECC5C5] text-[#8E2416]';
                  } else if (cell.phase === 'Ovulation') {
                    bgClass = 'bg-[#FCE9D9] border-[#F0CFAF] text-[#7B3D16]';
                  }

                  return (
                    <button
                      key={cell.dateISO}
                      type="button"
                      onClick={() => handleSelectDay(cell.dateISO)}
                      className={`min-h-[50px] rounded-xl border p-1.5 flex flex-col items-center justify-center transition-colors tabular-nums ${bgClass} ${
                        isSelected ? 'ring-2 ring-[#C44736] font-bold' : ''
                      }`}
                    >
                      <span className="text-[15px] leading-none">{cell.dayOfMonth}</span>
                      <span className="text-[12px] mt-1 opacity-80">
                        {hasLog ? 'Logged' : cell.isToday ? 'Today' : `D${cell.cycleDay}`}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Color Legend */}
              <div className="flex flex-wrap gap-4 pt-2 text-[14px] text-[#5C4B47]">
                <span className="inline-flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-[#FBE8E8] border border-[#ECC5C5]" aria-hidden="true" />
                  Predicted Period
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-[#FCE9D9] border border-[#F0CFAF]" aria-hidden="true" />
                  Ovulation Window
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded border-2 border-[#C44736]" aria-hidden="true" />
                  Selected Date
                </span>
              </div>
            </section>

            {/* Daily Symptom & Flow Logging Form */}
            <form
              onSubmit={handleSaveLog}
              className="lg:col-span-5 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[14px] font-medium text-[#C44736] tabular-nums">
                    Selected Day · {selectedDateISO}
                  </p>
                  <h2 className="text-[20px] font-bold text-[#2A1F1D] mt-0.5">
                    Symptom &amp; Flow Log
                  </h2>
                </div>
              </div>

              <div>
                <span className="block text-[15px] font-semibold text-[#2A1F1D] mb-2">
                  Flow Intensity
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {(['None', 'Light', 'Medium', 'Heavy'] as const).map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setFlow(level)}
                      className={`min-h-[42px] rounded-xl text-[14px] font-semibold transition-colors ${
                        flow === level
                          ? 'bg-[#C44736] text-white'
                          : 'bg-[#F7EEDC] text-[#2A1F1D] hover:bg-[#EFE2C8]'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-[15px] font-semibold text-[#2A1F1D] mb-2">
                  Symptoms Observed
                </span>
                <div className="flex flex-wrap gap-2">
                  {SYMPTOM_OPTIONS.map((sym) => {
                    const active = selectedSymptoms.includes(sym);
                    return (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => handleToggleSymptom(sym)}
                        className={`min-h-[40px] px-3 rounded-xl text-[14px] font-medium transition-colors inline-flex items-center gap-1.5 ${
                          active
                            ? 'bg-[#FCE9D9] border border-[#C44736] text-[#9B2F21] font-semibold'
                            : 'bg-white border border-[#EFE1DA] text-[#5C4B47]'
                        }`}
                      >
                        {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                        <span>{sym}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {hasSevereSymptoms && (
                <div role="alert" className="rounded-2xl bg-[#FBE8E8] border border-[#F0C6C6] p-4 flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-[#B33524] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="text-[15px] font-bold text-[#8E2416]">
                      When to Seek Urgent Medical Assessment
                    </p>
                    <p className="text-[14px] text-[#5C2620]">
                      Severe pelvic pain, fainting, dizziness, or unusually heavy bleeding (soaking through a pad/tampon every hour) should be evaluated promptly by a clinician or urgent care clinic.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="cycle-notes" className="block text-[15px] font-semibold text-[#2A1F1D] mb-1">
                  Personal Notes
                </label>
                <textarea
                  id="cycle-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Sleep quality, hydration, pain relief notes..."
                  className="w-full rounded-xl bg-white border border-[#E5D5CD] px-3.5 py-2.5 text-[15px]"
                />
              </div>

              {savedFeedback && (
                <p className="text-[14px] font-semibold text-[#2A1F1D] bg-[#FCE9D9] px-3.5 py-2.5 rounded-xl">
                  {savedFeedback}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[46px] rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold shadow-sm"
              >
                Save Cycle Entry
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Tab 2: Four Menstrual Cycle Phases Educational Guide */}
      {activeTab === 'phases' && (
        <div className="space-y-6">
          <div className="rounded-3xl bg-gradient-to-r from-[#FBE8E8] to-[#FCE9D9] border border-[#EFE1DA] p-6 space-y-2">
            <h2 className="text-[22px] font-bold text-[#2A1F1D]">
              Understanding the Four Menstrual Cycle Phases
            </h2>
            <p className="text-[16px] text-[#5C4B47] max-w-3xl">
              Each phase represents natural hormonal shifts throughout your cycle. Estimates are based on your usual averages and should not be used as exact medical predictions.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <article className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-3">
              <span className="text-[13px] font-bold px-3 py-1 rounded-lg bg-[#FBE8E8] text-[#8E2416]">
                Phase 1
              </span>
              <h3 className="text-[20px] font-bold text-[#2A1F1D]">Menstruation</h3>
              <p className="text-[15px] text-[#5C4B47] leading-relaxed">
                When menstrual bleeding occurs as the uterine lining is shed. Hormone levels (estrogen and progesterone) are at their lowest point.
              </p>
              <p className="text-[14px] font-semibold text-[#C44736]">
                Care focus: Hydration, gentle warmth, and iron-rich nutrition.
              </p>
            </article>

            <article className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-3">
              <span className="text-[13px] font-bold px-3 py-1 rounded-lg bg-[#F7EEDC] text-[#2A1F1D]">
                Phase 2
              </span>
              <h3 className="text-[20px] font-bold text-[#2A1F1D]">Follicular Phase</h3>
              <p className="text-[15px] text-[#5C4B47] leading-relaxed">
                Begins on the first day of menstruation and continues until ovulation. Estrogen rises gradually, fostering steady energy and follicular development.
              </p>
              <p className="text-[14px] font-semibold text-[#C44736]">
                Care focus: Energy building, balanced meals, and regular physical activity.
              </p>
            </article>

            <article className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-3">
              <span className="text-[13px] font-bold px-3 py-1 rounded-lg bg-[#FCE9D9] text-[#9B2F21]">
                Phase 3
              </span>
              <h3 className="text-[20px] font-bold text-[#2A1F1D]">Ovulation</h3>
              <p className="text-[15px] text-[#5C4B47] leading-relaxed">
                The estimated mid-cycle window when an egg is released from the ovary. Estrogen peaks and mild pelvic twinges can occasionally occur.
              </p>
              <p className="text-[14px] font-semibold text-[#C44736]">
                Care focus: Peak energy and hydration. (Note: Calendar estimates do not confirm ovulation or act as reliable contraception).
              </p>
            </article>

            <article className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-3">
              <span className="text-[13px] font-bold px-3 py-1 rounded-lg bg-[#F7EEDC] text-[#2A1F1D]">
                Phase 4
              </span>
              <h3 className="text-[20px] font-bold text-[#2A1F1D]">Luteal Phase</h3>
              <p className="text-[15px] text-[#5C4B47] leading-relaxed">
                Follows ovulation and continues until the next period begins. Progesterone rises to prepare the uterine lining, which can bring PMS symptoms in some individuals.
              </p>
              <p className="text-[14px] font-semibold text-[#C44736]">
                Care focus: Rest, magnesium-rich foods, and gentle self-care.
              </p>
            </article>
          </div>
        </div>
      )}

      {/* Tab 3: Personal Cycle Insights & Access */}
      {activeTab === 'insights' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                  Personal Cycle Summary &amp; Analytics
                </h2>
              </div>

              <dl className="divide-y divide-[#EFE1DA] text-[16px]">
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Average Cycle Length</dt>
                  <dd className="font-semibold text-[#2A1F1D] tabular-nums">
                    {insights.averageCycleLength} days
                  </dd>
                </div>
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Average Period Duration</dt>
                  <dd className="font-semibold text-[#2A1F1D] tabular-nums">
                    {insights.averagePeriodLength} days
                  </dd>
                </div>
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Cycle Regularity Setting</dt>
                  <dd className="font-semibold text-[#C44736]">{insights.cycleRegularity}</dd>
                </div>
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Total Days Logged</dt>
                  <dd className="font-semibold text-[#2A1F1D] tabular-nums">
                    {insights.totalLoggedDays} days
                  </dd>
                </div>
              </dl>

              {insights.commonSymptoms.length > 0 && (
                <div className="space-y-2 pt-2">
                  <h3 className="text-[16px] font-bold text-[#2A1F1D]">
                    Commonly Recorded Symptoms
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {insights.commonSymptoms.map((item) => (
                      <span
                        key={item.name}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#FCE9D9] text-[#2A1F1D] text-[14px] font-medium"
                      >
                        <span>{item.name}</span>
                        <span className="text-[#C44736] font-bold tabular-nums">({item.count})</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[14px] text-[#5C4B47] bg-[#F7EEDC] p-4 rounded-2xl">
                {insights.irregularityNote}
              </p>
            </section>

            {/* Free vs Premium Access Card */}
            <aside className="lg:col-span-5 rounded-3xl bg-gradient-to-br from-[#FFF9F6] to-[#FCE9D9]/70 border border-[#EFE1DA] p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <Crown className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">Membership Tiers</h2>
              </div>

              <div className="space-y-3">
                <div className="rounded-2xl bg-white border border-[#EFE1DA] p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[16px] font-bold text-[#2A1F1D]">Free Access</span>
                    <span className="text-[13px] font-semibold text-[#C44736] bg-[#FCE9D9] px-2.5 py-0.5 rounded-md">
                      Active
                    </span>
                  </div>
                  <p className="text-[14px] text-[#5C4B47]">
                    Includes basic cycle tracking, period recording, current phase view, calendar navigation, essential reminders, and daily symptom logging.
                  </p>
                </div>

                <div className="rounded-2xl bg-white border border-[#EFE1DA] p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[16px] font-bold text-[#2A1F1D]">Individual Premium</span>
                    <span
                      className={`text-[13px] font-semibold px-2.5 py-0.5 rounded-md ${
                        isPremium
                          ? 'bg-[#FCE9D9] text-[#9B2F21]'
                          : 'bg-[#F7EEDC] text-[#5C4B47]'
                      }`}
                    >
                      {isPremium ? 'Unlocked' : '₦3,000 / mo'}
                    </span>
                  </div>
                  <p className="text-[14px] text-[#5C4B47]">
                    Unlocks extended cycle history, advanced symptom frequency patterns, and enhanced personal health reports.
                  </p>
                  {onOpenPremium && (
                    <button
                      type="button"
                      onClick={onOpenPremium}
                      className="mt-2 min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold"
                    >
                      {isPremium ? 'Manage Premium Membership' : 'View & Upgrade to Premium'}
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-2xl bg-[#FBE8E8] border border-[#F0C6C6] p-4 text-[13px] text-[#8E2416] space-y-1">
                <p className="font-bold">Medical Disclaimer</p>
                <p>
                  Menstrual calendar predictions and fertile-window estimates are not reliable contraception or proof of pregnancy status.
                </p>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Cycle Setup Modal */}
      {showSettingsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cycle-setup-title"
          className="fixed inset-0 z-50 bg-[#2A1F1D]/45 p-4 flex items-center justify-center"
        >
          <div className="w-full max-w-lg rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 id="cycle-setup-title" className="text-[22px] font-bold text-[#2A1F1D]">
                Cycle Setup &amp; Preferences
              </h2>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] flex items-center justify-center font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div>
                <label htmlFor="setup-last-start" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                  First day of most recent period
                </label>
                <input
                  id="setup-last-start"
                  type="date"
                  value={draftLastPeriod}
                  onChange={(e) => setDraftLastPeriod(e.target.value)}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="setup-cycle-len" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                    Usual cycle length (Days)
                  </label>
                  <input
                    id="setup-cycle-len"
                    type="number"
                    min={21}
                    max={45}
                    value={draftCycleLen}
                    onChange={(e) => setDraftCycleLen(e.target.value)}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] tabular-nums"
                  />
                  <p className="text-[12px] text-[#7D6B67] mt-0.5">Start of one period to start of next (default 28)</p>
                </div>

                <div>
                  <label htmlFor="setup-period-len" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                    Bleeding duration (Days)
                  </label>
                  <input
                    id="setup-period-len"
                    type="number"
                    min={2}
                    max={10}
                    value={draftPeriodLen}
                    onChange={(e) => setDraftPeriodLen(e.target.value)}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px] tabular-nums"
                  />
                  <p className="text-[12px] text-[#7D6B67] mt-0.5">Average bleeding days (default 5)</p>
                </div>
              </div>

              <div>
                <label htmlFor="setup-regularity" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                  Cycle Regularity
                </label>
                <select
                  id="setup-regularity"
                  value={draftRegularity}
                  onChange={(e) =>
                    setDraftRegularity(e.target.value as WomensHealthState['cycleRegularity'])
                  }
                  className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
                >
                  <option value="Regular">Regular (Consistent timing)</option>
                  <option value="Variable">Variable (Slaughter variance)</option>
                  <option value="Irregular">Irregular (Wider estimation windows)</option>
                </select>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-[#F7EEDC] p-4">
                <div>
                  <span className="block text-[15px] font-semibold text-[#2A1F1D]">Phase Reminders</span>
                  <span className="block text-[13px] text-[#5C4B47]">
                    Notify {draftReminderDays} days before predicted start
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draftReminders}
                  onClick={() => setDraftReminders(!draftReminders)}
                  className={`min-h-[38px] px-4 rounded-xl text-[14px] font-semibold ${
                    draftReminders ? 'bg-[#C44736] text-white' : 'bg-white text-[#5C4B47]'
                  }`}
                >
                  {draftReminders ? 'Enabled' : 'Disabled'}
                </button>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D] text-[15px] font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-6 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold"
                >
                  Save Settings
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
