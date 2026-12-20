import { useMemo, useState } from 'react';
import { ArrowUpDown, CalendarClock, Search, X } from 'lucide-react';
import type { HealthTimelineEvent } from '../types/vitecare';

interface HealthTimelineSectionProps {
  events: HealthTimelineEvent[];
  loading?: boolean;
  error?: string;
}

const TIMELINE_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Events' },
  { id: 'history', label: 'Health Records' },
  { id: 'document', label: 'Documents' },
  { id: 'document-analysis', label: 'AI Doc Insights' },
  { id: 'lab', label: 'Test Results' },
  { id: 'medication', label: 'Medications' },
  { id: 'allergy', label: 'Allergies' },
  { id: 'symptom-check', label: 'Symptom Checks' },
];

function formatDetailKey(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

function formatDetailValue(val: unknown): string {
  if (Array.isArray(val)) {
    return val.length > 0 ? val.join(' · ') : 'None';
  }
  if (val === null || val === undefined || val === '') {
    return 'Not specified';
  }
  return String(val);
}

export function HealthTimelineSection({
  events,
  loading = false,
  error = '',
}: HealthTimelineSectionProps) {
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [selectedEvent, setSelectedEvent] = useState<HealthTimelineEvent | null>(null);

  const visibleEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events
      .filter((ev) => (categoryFilter === 'all' ? true : ev.eventType === categoryFilter))
      .filter((ev) => {
        if (!q) return true;
        return (
          ev.title.toLowerCase().includes(q) ||
          ev.subtitle.toLowerCase().includes(q) ||
          ev.summary.toLowerCase().includes(q) ||
          ev.categoryLabel.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        sortOrder === 'oldest'
          ? a.dateISO.localeCompare(b.dateISO) || a.timestamp.localeCompare(b.timestamp)
          : b.dateISO.localeCompare(a.dateISO) || b.timestamp.localeCompare(a.timestamp)
      );
  }, [events, categoryFilter, searchQuery, sortOrder]);

  return (
    <div className="space-y-5">
      <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
            <div>
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">Unified Health Timeline</h2>
              <p className="text-[14px] text-[#5C4B47]">
                Chronological view across records, documents, AI insights, medications, allergies, labs, and check-ins.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[14px] font-semibold inline-flex items-center gap-2"
          >
            <ArrowUpDown className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
            <span>{sortOrder === 'newest' ? 'Newest First' : 'Oldest First'}</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-[#7D6B67] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="timeline-search" className="sr-only">
              Search health timeline
            </label>
            <input
              id="timeline-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search conditions, medications, documents, or labs..."
              className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-white border border-[#E5D5CD] text-[15px] text-[#2A1F1D]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter timeline events">
          {TIMELINE_FILTERS.map((filter) => {
            const active = categoryFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryFilter(filter.id)}
                className={`min-h-[38px] px-3 rounded-xl text-[13px] font-semibold ${
                  active
                    ? 'bg-[#C44736] text-white'
                    : 'bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D]'
                }`}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        {error && (
          <p role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-4 py-2.5 rounded-xl">
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-[15px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
            Refreshing chronological health timeline…
          </p>
        ) : visibleEvents.length === 0 ? (
          <p className="text-[15px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
            No matching timeline events found. Try clearing the search filter or adding a health record.
          </p>
        ) : (
          <ol className="space-y-3">
            {visibleEvents.map((ev) => (
              <li key={ev.id}>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(ev)}
                  className="w-full text-left rounded-2xl bg-white hover:bg-[#FCE9D9]/45 border border-[#EFE1DA] p-4 transition-colors space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-md bg-[#FCE9D9] text-[#9B2F21]">
                      {ev.categoryLabel}
                    </span>
                    <span className="text-[13px] font-medium text-[#7D6B67] tabular-nums">
                      {ev.dateISO}
                    </span>
                  </div>
                  <h3 className="text-[17px] font-bold text-[#2A1F1D]">{ev.title}</h3>
                  {ev.subtitle && <p className="text-[13px] text-[#7D6B67]">{ev.subtitle}</p>}
                  <p className="text-[14px] text-[#5C4B47] line-clamp-2">{ev.summary}</p>
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>

      {selectedEvent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="timeline-detail-title"
          className="fixed inset-0 z-50 bg-[#2A1F1D]/45 p-4 flex items-center justify-center"
        >
          <div className="w-full max-w-lg rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-[#C44736] tabular-nums">
                  {selectedEvent.categoryLabel} · {selectedEvent.dateISO}
                </p>
                <h3
                  id="timeline-detail-title"
                  className="text-[20px] font-bold text-[#2A1F1D] mt-0.5"
                >
                  {selectedEvent.title}
                </h3>
                {selectedEvent.subtitle && (
                  <p className="text-[14px] text-[#5C4B47] mt-0.5">{selectedEvent.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close timeline event details"
                onClick={() => setSelectedEvent(null)}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl bg-white border border-[#EFE1DA] p-4 space-y-2">
              <p className="text-[15px] text-[#2A1F1D] leading-relaxed">{selectedEvent.summary}</p>
            </div>

            <dl className="divide-y divide-[#EFE1DA] rounded-2xl bg-[#F7EEDC]/60 border border-[#EFE1DA] px-4">
              {Object.entries(selectedEvent.details || {}).map(([k, v]) => (
                <div key={k} className="py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-4">
                  <dt className="text-[13px] font-semibold text-[#5C4B47]">{formatDetailKey(k)}</dt>
                  <dd className="text-[14px] text-[#2A1F1D] sm:text-right break-words">
                    {formatDetailValue(v)}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="min-h-[44px] px-5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
