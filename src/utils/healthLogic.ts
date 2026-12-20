import type {
  AllergyRecord,
  CareFacility,
  FacilityCategory,
  HealthTimelineEvent,
  MedicalDocumentItem,
  MedicalHistoryItem,
  MedicationRecord,
  TestResultRecord,
} from '../types/vitecare';

export type CyclePhase = 'Menstrual' | 'Follicular' | 'Ovulation' | 'Luteal';

export interface CycleStatusSummary {
  cycleDay: number;
  phase: CyclePhase;
  phaseDescription: string;
  daysUntilNextPeriod: number;
  nextPeriodDateISO: string;
  fertileWindowStartDay: number;
  fertileWindowEndDay: number;
}

export interface CycleCalendarCell {
  dateISO: string;
  dayOfMonth: number;
  inCurrentMonth: boolean;
  cycleDay: number | null;
  phase: CyclePhase | null;
  isPredictedPeriod: boolean;
  isToday: boolean;
}

export interface TriagePreviewResult {
  category: string;
  reply: string;
  followUpQuestions: string[];
  safetyWarning: string;
  recommendations: string[];
  relatedAssetId?: string;
}

function parseISODateUTC(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function formatISODateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCyclePhaseForDay(
  cycleDay: number,
  periodLength: number,
  cycleLength: number
): { phase: CyclePhase; description: string } {
  const ovulationDay = Math.max(periodLength + 4, cycleLength - 14);
  if (cycleDay <= periodLength) {
    return {
      phase: 'Menstrual',
      description: 'Menstrual shedding phase. Prioritize hydration, gentle warmth, and iron-rich foods.',
    };
  }
  if (cycleDay < ovulationDay - 1) {
    return {
      phase: 'Follicular',
      description: 'Follicular renewal phase. Estrogen rises gradually, supporting steady energy.',
    };
  }
  if (cycleDay <= ovulationDay + 1) {
    return {
      phase: 'Ovulation',
      description: 'Ovulatory window. Peak mid-cycle hormone shift; mild pelvic twinges can occur.',
    };
  }
  return {
    phase: 'Luteal',
    description: 'Luteal phase leading toward the next cycle. Rest, balanced magnesium, and hydration help.',
  };
}

export function calculateCycleStatus(
  lastPeriodStartISO: string,
  averageCycleLength: number,
  averagePeriodLength: number,
  referenceDateISO: string
): CycleStatusSummary {
  const safeCycle = Math.min(45, Math.max(21, Math.round(averageCycleLength)));
  const safePeriod = Math.min(10, Math.max(2, Math.round(averagePeriodLength)));

  const startMs = parseISODateUTC(lastPeriodStartISO).getTime();
  const refMs = parseISODateUTC(referenceDateISO).getTime();
  const diffDays = Math.floor((refMs - startMs) / 86_400_000);

  const normalizedOffset = ((diffDays % safeCycle) + safeCycle) % safeCycle;
  const cycleDay = normalizedOffset + 1;
  const daysUntilNextPeriod = safeCycle - normalizedOffset;

  const nextDate = new Date(refMs + daysUntilNextPeriod * 86_400_000);
  const { phase, description } = getCyclePhaseForDay(cycleDay, safePeriod, safeCycle);
  const ovulationDay = Math.max(safePeriod + 4, safeCycle - 14);

  return {
    cycleDay,
    phase,
    phaseDescription: description,
    daysUntilNextPeriod,
    nextPeriodDateISO: formatISODateUTC(nextDate),
    fertileWindowStartDay: Math.max(safePeriod + 1, ovulationDay - 4),
    fertileWindowEndDay: Math.min(safeCycle - 2, ovulationDay + 1),
  };
}

export function getCycleCalendarMonth(
  year: number,
  monthIndexZeroBased: number,
  lastPeriodStartISO: string,
  averageCycleLength: number,
  averagePeriodLength: number,
  todayISO: string
): CycleCalendarCell[] {
  const safeCycle = Math.min(45, Math.max(21, Math.round(averageCycleLength)));
  const safePeriod = Math.min(10, Math.max(2, Math.round(averagePeriodLength)));
  const startMs = parseISODateUTC(lastPeriodStartISO).getTime();

  const firstOfMonth = new Date(Date.UTC(year, monthIndexZeroBased, 1));
  const startWeekday = firstOfMonth.getUTCDay();
  const gridStart = new Date(Date.UTC(year, monthIndexZeroBased, 1 - startWeekday));

  const cells: CycleCalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(gridStart.getTime() + i * 86_400_000);
    const dateISO = formatISODateUTC(cellDate);
    const inCurrentMonth = cellDate.getUTCMonth() === monthIndexZeroBased;
    const diffDays = Math.floor((cellDate.getTime() - startMs) / 86_400_000);
    const normalized = ((diffDays % safeCycle) + safeCycle) % safeCycle;
    const cycleDay = normalized + 1;
    const { phase } = getCyclePhaseForDay(cycleDay, safePeriod, safeCycle);

    cells.push({
      dateISO,
      dayOfMonth: cellDate.getUTCDate(),
      inCurrentMonth,
      cycleDay,
      phase,
      isPredictedPeriod: cycleDay <= safePeriod,
      isToday: dateISO === todayISO,
    });
  }
  return cells;
}

export function calculateHaversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

function normalizeLocationLabel(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+state$/i, '');
}

export function filterCareFacilities(
  facilities: CareFacility[],
  category: FacilityCategory,
  searchQuery: string,
  walkInOnly: boolean,
  options?: {
    state?: string;
    lga?: string;
    referenceCoords?: { lat: number; lng: number } | null;
  }
): CareFacility[] {
  const q = searchQuery.trim().toLowerCase();
  const stateFilter = options?.state && options.state !== 'All States' ? normalizeLocationLabel(options.state) : '';
  const lgaFilter = options?.lga && options.lga !== 'All LGAs' ? options.lga.trim().toLowerCase() : '';
  const refCoords = options?.referenceCoords || null;

  return facilities
    .filter((f) => (category === 'all' ? true : f.category === category))
    .filter((f) => (walkInOnly ? f.acceptsWalkIns : true))
    .filter((f) => {
      if (!stateFilter) return true;
      return normalizeLocationLabel(f.state) === stateFilter;
    })
    .filter((f) => {
      if (!lgaFilter) return true;
      const facilityLga = (f.lga || f.city || '').trim().toLowerCase();
      return facilityLga === lgaFilter || f.address.toLowerCase().includes(lgaFilter);
    })
    .filter((f) => {
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.address.toLowerCase().includes(q) ||
        f.city.toLowerCase().includes(q) ||
        (f.lga || '').toLowerCase().includes(q) ||
        f.state.toLowerCase().includes(q) ||
        f.services.some((s) => s.toLowerCase().includes(q))
      );
    })
    .map((f) =>
      refCoords
        ? {
            ...f,
            distanceKm: calculateHaversineKm(refCoords.lat, refCoords.lng, f.lat, f.lng),
          }
        : f
    )
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export function validateAllergyInput(
  allergen: string,
  reaction: string
): { valid: boolean; error?: string } {
  if (!allergen.trim()) {
    return { valid: false, error: 'Please enter the allergen name.' };
  }
  if (!reaction.trim()) {
    return { valid: false, error: 'Please describe the reaction observed.' };
  }
  return { valid: true };
}

export function validateMedicationInput(
  name: string,
  dosage: string,
  schedule: string
): { valid: boolean; error?: string } {
  if (!name.trim()) {
    return { valid: false, error: 'Please enter the medication name.' };
  }
  if (!dosage.trim()) {
    return { valid: false, error: 'Please specify the dosage (e.g., 500 mg).' };
  }
  if (!schedule.trim()) {
    return { valid: false, error: 'Please specify how often it is taken.' };
  }
  return { valid: true };
}

export function validateOptionalAllergyInput(allergen: string): { valid: boolean; error?: string } {
  if (!allergen.trim()) {
    return { valid: false, error: 'Please enter the allergen name.' };
  }
  return { valid: true };
}

export function validateOptionalMedicationInput(name: string): { valid: boolean; error?: string } {
  if (!name.trim()) {
    return { valid: false, error: 'Please enter the medication name.' };
  }
  return { valid: true };
}

export function buildAllergyRecord(
  allergen: string,
  reaction: string,
  severity: AllergyRecord['severity'],
  recordedDate: string
): AllergyRecord {
  return {
    id: `alg-${Date.now()}`,
    allergen: allergen.trim(),
    reaction: reaction.trim(),
    severity,
    recordedDate: recordedDate || new Date().toISOString().slice(0, 10),
  };
}

export function buildMedicationRecord(
  name: string,
  dosage: string,
  schedule: string,
  purpose: string,
  extras?: {
    startDate?: string;
    endDate?: string;
    prescribingClinician?: string;
  }
): MedicationRecord {
  return {
    id: `med-${Date.now()}`,
    name: name.trim(),
    dosage: dosage.trim(),
    schedule: schedule.trim(),
    purpose: purpose.trim() || 'General care',
    startDate: extras?.startDate?.trim() || undefined,
    endDate: extras?.endDate?.trim() || undefined,
    prescribingClinician: extras?.prescribingClinician?.trim() || undefined,
    active: true,
  };
}

export function buildHealthTimelineEvents(params: {
  history: MedicalHistoryItem[];
  medications: MedicationRecord[];
  allergies: AllergyRecord[];
  testResults: TestResultRecord[];
  documents: MedicalDocumentItem[];
}): HealthTimelineEvent[] {
  const events: HealthTimelineEvent[] = [];

  for (const h of params.history) {
    events.push({
      id: `tl-hist-${h.id}`,
      sourceId: h.id,
      eventType: 'history',
      categoryLabel: h.category,
      dateISO: h.date,
      timestamp: `${h.date}T12:00:00.000Z`,
      title: h.title,
      subtitle: [h.category, h.provider || null, h.status || null].filter(Boolean).join(' · '),
      summary: h.summary || 'Saved personal health record.',
      details: {
        category: h.category,
        provider: h.provider || 'Not specified',
        status: h.status || 'Recorded',
        notes: h.summary || 'No additional notes added.',
      },
    });
  }

  for (const m of params.medications) {
    const dateISO = m.startDate || '2026-12-01';
    events.push({
      id: `tl-med-${m.id}`,
      sourceId: m.id,
      eventType: 'medication',
      categoryLabel: 'Medication',
      dateISO,
      timestamp: `${dateISO}T10:00:00.000Z`,
      title: `${m.name}${m.dosage ? ` (${m.dosage})` : ''}`,
      subtitle: `${m.active ? 'Active' : 'Paused'}${m.schedule ? ` · ${m.schedule}` : ''}`,
      summary: m.purpose || 'Recorded medication or supplement.',
      details: {
        dosage: m.dosage || 'Not specified',
        schedule: m.schedule || 'Not specified',
        prescribingClinician: m.prescribingClinician || 'Not specified',
        startDate: m.startDate || 'Not specified',
        endDate: m.endDate || (m.active ? 'Ongoing' : 'Paused'),
        purpose: m.purpose || 'Not specified',
      },
    });
  }

  for (const a of params.allergies) {
    events.push({
      id: `tl-alg-${a.id}`,
      sourceId: a.id,
      eventType: 'allergy',
      categoryLabel: 'Allergy',
      dateISO: a.recordedDate,
      timestamp: `${a.recordedDate}T09:00:00.000Z`,
      title: `Allergy: ${a.allergen}`,
      subtitle: `Severity: ${a.severity}`,
      summary: a.reaction ? `Reaction: ${a.reaction}` : 'Recorded sensitivity.',
      details: {
        allergen: a.allergen,
        severity: a.severity,
        reaction: a.reaction || 'Not specified',
        recordedDate: a.recordedDate,
      },
    });
  }

  for (const lab of params.testResults) {
    events.push({
      id: `tl-lab-${lab.id}`,
      sourceId: lab.id,
      eventType: 'lab',
      categoryLabel: 'Lab Result',
      dateISO: lab.date,
      timestamp: `${lab.date}T11:00:00.000Z`,
      title: `${lab.testName}${lab.value ? `: ${lab.value}${lab.unit ? ` ${lab.unit}` : ''}` : ''}`,
      subtitle: `${lab.status}${lab.referenceRange ? ` · Ref ${lab.referenceRange}` : ''}`,
      summary: lab.notes || 'Laboratory test result.',
      details: {
        value: lab.value ? `${lab.value}${lab.unit ? ` ${lab.unit}` : ''}` : 'Not specified',
        referenceRange: lab.referenceRange || 'Not provided',
        status: lab.status,
        notes: lab.notes || 'No notes recorded.',
      },
    });
  }

  for (const doc of params.documents) {
    const dateISO = doc.createdAt.slice(0, 10);
    events.push({
      id: `tl-doc-${doc.id}`,
      sourceId: doc.id,
      eventType: 'document',
      categoryLabel: 'Medical Document',
      dateISO,
      timestamp: doc.createdAt,
      title: doc.originalName,
      subtitle: `${doc.documentType} · ${Math.max(1, Math.round(doc.sizeBytes / 1024))} KB`,
      summary: doc.extractedInfo?.extractedText
        ? doc.extractedInfo.extractedText.slice(0, 220)
        : 'Uploaded medical document stored privately.',
      details: {
        documentType: doc.documentType,
        mimeType: doc.mimeType,
        ocrProvider: doc.extractedInfo?.provider || 'Not run',
        ocrExcerpt: doc.extractedInfo?.extractedText || 'No text extracted yet.',
      },
    });

    if (doc.aiAnalysis) {
      events.push({
        id: `tl-docai-${doc.id}`,
        sourceId: doc.id,
        eventType: 'document-analysis',
        categoryLabel: 'AI Document Insight',
        dateISO: (doc.aiAnalysis.analyzedAt || doc.createdAt).slice(0, 10),
        timestamp: doc.aiAnalysis.analyzedAt || doc.createdAt,
        title: `AI Summary: ${doc.originalName}`,
        subtitle: `${doc.aiAnalysis.documentType} · Readability: ${doc.aiAnalysis.readabilityStatus}`,
        summary: doc.aiAnalysis.readableSummary,
        details: {
          documentType: doc.aiAnalysis.documentType,
          possibleMeaning: doc.aiAnalysis.possibleMeaning,
          flaggedFindings: doc.aiAnalysis.flaggedFindings,
          questionsForDoctor: doc.aiAnalysis.questionsForDoctor,
          missingOrUnclearFields: doc.aiAnalysis.missingOrUnclearFields,
        },
      });
    }
  }

  return events.sort(
    (a, b) => b.dateISO.localeCompare(a.dateISO) || b.timestamp.localeCompare(a.timestamp)
  );
}

export function calculateCycleInsights(
  logs: Array<{ dateISO: string; flow: string; symptoms: string[]; notes: string }>,
  profile: { averageCycleLength: number; averagePeriodLength: number; cycleRegularity?: string }
) {
  const periodDaysCount = logs.filter((l) => l.flow && l.flow !== 'None').length;
  const symptomCounts: Record<string, number> = {};
  for (const log of logs) {
    for (const sym of log.symptoms || []) {
      symptomCounts[sym] = (symptomCounts[sym] || 0) + 1;
    }
  }

  const sortedSymptoms = Object.entries(symptomCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));

  const irregularityNote =
    profile.cycleRegularity === 'Irregular' || profile.cycleRegularity === 'Variable'
      ? 'Cycles are recorded as variable or irregular; prediction windows are wider and estimates may be less reliable.'
      : 'Cycles are generally regular based on your setup.';

  return {
    averageCycleLength: profile.averageCycleLength,
    averagePeriodLength: profile.averagePeriodLength,
    cycleRegularity: profile.cycleRegularity || 'Regular',
    totalLoggedDays: logs.length,
    recordedPeriodDays: periodDaysCount,
    commonSymptoms: sortedSymptoms,
    irregularityNote,
  };
}

export function mapSymptomCategoryAsset(
  userInput: string,
  selectedCategory?: string
): { category: string; relatedAssetId: string } {
  const text = `${selectedCategory || ''} ${userInput}`.toLowerCase();

  if (/chest|breath|breathing|shortness|wheez|lung/.test(text)) {
    return {
      category: 'Respiratory & Chest',
      relatedAssetId: 'chest_pain_respiratory_infection',
    };
  }
  if (/fever|temperature|38|39|chill|hot|sweat/.test(text)) {
    return {
      category: 'Fever & Temperature',
      relatedAssetId: 'fever_temperature_check',
    };
  }
  if (/sneez|cold|allergy|runny|nose|sinus|cough/.test(text)) {
    return {
      category: 'Cold, Allergies & Sinus',
      relatedAssetId: 'sneezing_respiratory_hygiene',
    };
  }
  if (/blood|cbc|hemoglobin|anemia|fatigue|dizzy|iron/.test(text)) {
    return {
      category: 'Blood Health & Fatigue',
      relatedAssetId: 'red_blood_cell_illustration',
    };
  }
  return {
    category: selectedCategory || 'General Health',
    relatedAssetId: 'organ_heart',
  };
}

