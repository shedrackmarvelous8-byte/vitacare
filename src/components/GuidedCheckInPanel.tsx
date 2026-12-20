import { useState } from 'react';
import { Check, Stethoscope, X } from 'lucide-react';
import { SYMPTOM_CATEGORIES } from '../data/seedData';

interface GuidedCheckInPanelProps {
  onSubmit: (summaryText: string, categoryLabel: string) => void;
  onClose: () => void;
}

const DURATION_OPTIONS = [
  'Just started today',
  '1–3 days',
  '4–7 days',
  'More than a week',
  'On and off / chronic',
];

export function GuidedCheckInPanel({ onSubmit, onClose }: GuidedCheckInPanelProps) {
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [duration, setDuration] = useState('');
  const [severity, setSeverity] = useState<number>(4);
  const [notes, setNotes] = useState('');

  const toggleCategory = (label: string) => {
    setSelectedCategories((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen =
      selectedCategories.length > 0 ? selectedCategories.join(', ') : 'General symptoms';
    const parts = [
      `I would like a guided symptom check-in for: ${chosen}.`,
      duration ? `Duration: ${duration}.` : 'Duration: not specified.',
      `Severity: ${severity}/10.`,
      notes.trim() ? `Details: ${notes.trim()}` : '',
    ].filter(Boolean);

    onSubmit(parts.join(' '), selectedCategories[0] || 'Guided Check-In');
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl bg-white border border-[#EFE1DA] p-4 space-y-3.5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-lg bg-[#FCE9D9] text-[#C44736] flex items-center justify-center shrink-0">
            <Stethoscope className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-[14px] font-bold text-[#2A1F1D]">Guided Symptom Check-In</h3>
            <p className="text-[12px] text-[#7D6B67]">
              Select any areas below, or skip straight to chatting.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close symptom check-in"
          className="w-8 h-8 rounded-lg hover:bg-[#FFF9F6] text-[#7D6B67] flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Multi-symptom category selection */}
      <div className="space-y-1.5">
        <p className="text-[12px] font-semibold text-[#4A3A36]">What are you noticing?</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {SYMPTOM_CATEGORIES.map((cat) => {
            const active = selectedCategories.includes(cat.label);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => toggleCategory(cat.label)}
                className={`text-left px-2.5 py-2 rounded-xl border text-[12px] transition-colors flex items-start justify-between gap-1.5 ${
                  active
                    ? 'bg-[#FCE9D9] border-[#C44736] text-[#2A1F1D] font-semibold'
                    : 'bg-[#FFF9F6] border-[#EFE1DA] text-[#5C4B47] hover:border-[#D9B9AE]'
                }`}
              >
                <span className="leading-snug">{cat.label}</span>
                {active && <Check className="w-3.5 h-3.5 text-[#C44736] shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Duration selector */}
      <div className="space-y-1.5">
        <p className="text-[12px] font-semibold text-[#4A3A36]">How long has this lasted?</p>
        <div className="flex flex-wrap gap-1.5">
          {DURATION_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setDuration((prev) => (prev === opt ? '' : opt))}
              className={`px-2.5 py-1 rounded-lg border text-[12px] transition-colors ${
                duration === opt
                  ? 'bg-[#C44736] border-[#C44736] text-white font-medium'
                  : 'bg-white border-[#EFE1DA] text-[#5C4B47] hover:bg-[#FFF9F6]'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      {/* Severity slider */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[12px]">
          <label htmlFor="checkin-severity" className="font-semibold text-[#4A3A36]">
            Severity (1 = very mild, 10 = severe)
          </label>
          <span className="font-bold text-[#C44736]">{severity}/10</span>
        </div>
        <input
          id="checkin-severity"
          type="range"
          min={1}
          max={10}
          value={severity}
          onChange={(e) => setSeverity(Number(e.target.value))}
          className="w-full accent-[#C44736]"
        />
      </div>

      {/* Extra details */}
      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Any temperature, triggers, or extra context (optional)..."
        className="w-full rounded-xl bg-[#FFF9F6] border border-[#E5D5CD] px-3 py-2 text-[13px] text-[#2A1F1D] placeholder:text-[#8E7C77] focus:outline-none focus:ring-2 focus:ring-[#C44736]"
      />

      <div className="flex items-center justify-end gap-2 pt-0.5">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-2 rounded-xl text-[13px] font-medium text-[#5C4B47] hover:bg-[#FFF9F6]"
        >
          Skip
        </button>
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold"
        >
          Send check-in
        </button>
      </div>
    </form>
  );
}
