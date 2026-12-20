import type {
  StoredAllergy,
  StoredAssessment,
  StoredDocument,
  StoredMedicalHistory,
  StoredMedication,
  StoredTestResult,
} from '../db/store.ts';

export interface SelectiveHealthContextInput {
  query: string;
  category: string;
  consentGranted: boolean;
  age: number;
  bloodType: string;
  allergies: StoredAllergy[];
  medications: StoredMedication[];
  history: StoredMedicalHistory[];
  testResults: StoredTestResult[];
  documents: StoredDocument[];
  assessments: StoredAssessment[];
}

export interface SelectiveHealthContextResult {
  enabled: boolean;
  usedContextLabels: string[];
  allergies: Array<{ allergen: string; reaction: string; severity: string }>;
  medications: Array<{ name: string; dosage: string; schedule: string; purpose: string; active: boolean }>;
  relevantHistory: Array<{ date: string; category: string; title: string; summary: string }>;
  relevantLabs: Array<{ date: string; testName: string; value: string; referenceRange: string; status: string }>;
  relevantDocuments: Array<{ name: string; documentType: string; summary: string }>;
  recentAssessments: Array<{ date: string; reportedSymptoms: string; urgencyLevel: string }>;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'been',
  'feel', 'feeling', 'about', 'what', 'when', 'does', 'should', 'could', 'would',
  'since', 'yesterday', 'today', 'mild', 'some', 'more', 'very', 'help', 'please',
]);

const DOMAIN_SYNONYMS: Array<[RegExp, string[]]> = [
  [/fever|temp|chill|flu|infect|sweat/, ['fever', 'temperature', 'infection', 'influenza', 'vaccine', 'viral', 'chills']],
  [/breath|cough|chest|lung|wheez|asthma|respirat/, ['respiratory', 'lung', 'chest', 'asthma', 'bronch', 'cough', 'wheeze', 'pneumonia']],
  [/cbc|hemoglobin|ferritin|iron|anemia|fatigue|tired|dizzy|pale|blood health/, ['hemoglobin', 'ferritin', 'iron', 'rbc', 'cbc', 'anemia', 'fatigue', 'dizzy', 'blood test', 'blood count']],
  [/stomach|abdom|nausea|vomit|digest|bloat|acid|ulcer|bowel/, ['stomach', 'gastric', 'abdominal', 'digestive', 'reflux', 'nausea', 'liver', 'bowel']],
  [/head|migraine|dizzy|vision|focus|sleep|brain/, ['headache', 'migraine', 'neuro', 'sleep', 'dizziness']],
  [/allergy|rash|hives|itch|swell|sneez|sinus|penicillin/, ['allergy', 'allergic', 'rash', 'hives', 'sinus', 'histamine', 'cetirizine']],
  [/heart|bp|pressure|hypertension|palpitat|pulse|cardio/, ['heart', 'blood pressure', 'hypertension', 'cardiac', 'pulse', 'cholesterol', 'lipid']],
  [/kidney|urin|renal|diabetes|sugar|glucose|a1c/, ['kidney', 'renal', 'glucose', 'a1c', 'diabetes', 'insulin', 'urine']],
  [/report|lab|test|scan|pdf|result|prescription|discharge/, ['lab', 'blood test', 'test', 'report', 'prescription', 'scan', 'discharge']],
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function expandTerms(text: string): Set<string> {
  const lowered = text.toLowerCase();
  const terms = new Set(tokenize(lowered).filter((w) => w !== 'blood' && w !== 'health'));
  for (const [pattern, extras] of DOMAIN_SYNONYMS) {
    if (pattern.test(lowered)) {
      for (const ex of extras) terms.add(ex);
    }
  }
  return terms;
}

function scoreOverlap(queryTerms: Set<string>, candidateText: string): number {
  if (queryTerms.size === 0) return 0;
  const lowered = candidateText.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    if (lowered.includes(term)) {
      score += 1;
    }
  }
  return score;
}

export function selectRelevantHealthContext(
  input: SelectiveHealthContextInput
): SelectiveHealthContextResult {
  if (!input.consentGranted) {
    return {
      enabled: false,
      usedContextLabels: [],
      allergies: [],
      medications: [],
      relevantHistory: [],
      relevantLabs: [],
      relevantDocuments: [],
      recentAssessments: [],
    };
  }

  const combinedQuery = `${input.category} ${input.query}`.trim();
  const queryTerms = expandTerms(combinedQuery);
  const asksAboutReportOrLab = /lab|test|blood|report|result|document|prescription|scan|cbc|hemoglobin|ferritin|glucose|cholesterol/i.test(
    combinedQuery
  );

  // 1. Allergies: always include for medication/treatment safety (capped concisely)
  const selectedAllergies = input.allergies.slice(0, 8).map((a) => ({
    allergen: a.allergen,
    reaction: a.reaction,
    severity: a.severity,
  }));

  // 2. Medications: always include active medications for interaction safety + any relevant inactive meds
  const activeMeds = input.medications.filter((m) => m.active);
  const matchingInactiveMeds = input.medications
    .filter((m) => !m.active)
    .filter((m) => scoreOverlap(queryTerms, `${m.name} ${m.purpose}`) > 0)
    .slice(0, 2);

  const selectedMedications = [...activeMeds.slice(0, 8), ...matchingInactiveMeds].map((m) => ({
    name: m.name,
    dosage: m.dosage,
    schedule: m.schedule,
    purpose: m.purpose,
    active: m.active,
  }));

  // 3. History / Conditions / Surgeries / Family History / Health Notes: strictly relevance-filtered
  const scoredHistory = input.history
    .map((h) => ({
      item: h,
      score: scoreOverlap(queryTerms, `${h.category} ${h.title} ${h.summary} ${h.provider}`),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.item.date.localeCompare(a.item.date))
    .slice(0, 4)
    .map((entry) => ({
      date: entry.item.date,
      category: entry.item.category,
      title: entry.item.title,
      summary: entry.item.summary,
    }));

  // 4. Test results: include topic-matched labs, or flagged labs when asking about labs/fatigue/blood
  const scoredLabs = input.testResults
    .map((lab) => {
      let score = scoreOverlap(queryTerms, `${lab.testName} ${lab.notes} ${lab.status}`);
      const isAbnormal = lab.status !== 'Within Range';
      if (asksAboutReportOrLab && isAbnormal) {
        score += 1;
      }
      return { lab, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.lab.date.localeCompare(a.lab.date))
    .slice(0, 4)
    .map((entry) => ({
      date: entry.lab.date,
      testName: entry.lab.testName,
      value: entry.lab.unit ? `${entry.lab.value} ${entry.lab.unit}` : entry.lab.value,
      referenceRange: entry.lab.referenceRange,
      status: entry.lab.status,
    }));

  // 5. Uploaded Medical Documents & AI Analyses: only matching documents (up to 2)
  const scoredDocs = input.documents
    .map((doc) => {
      const analysisOverview =
        doc.aiAnalysis && typeof doc.aiAnalysis.readableSummary === 'string'
          ? doc.aiAnalysis.readableSummary
          : '';
      const ocrText =
        doc.extractedInfo && typeof doc.extractedInfo.extractedText === 'string'
          ? doc.extractedInfo.extractedText
          : '';
      const textPool = `${doc.originalName} ${doc.documentType} ${analysisOverview} ${ocrText}`;
      const score = scoreOverlap(queryTerms, textPool) + (asksAboutReportOrLab && analysisOverview ? 1 : 0);
      return {
        doc,
        score,
        summary: (analysisOverview || ocrText).trim().slice(0, 260),
      };
    })
    .filter((entry) => entry.score > 0 && entry.summary.length > 0)
    .sort((a, b) => {
      const toIso = (val: unknown) =>
        val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : String(val || '');
      return b.score - a.score || toIso(b.doc.createdAt).localeCompare(toIso(a.doc.createdAt));
    })
    .slice(0, 2)
    .map((entry) => ({
      name: entry.doc.originalName,
      documentType: entry.doc.documentType,
      summary: entry.summary,
    }));

  // 6. Prior symptom assessments: only relevant recent assessments (up to 2)
  const toIso = (val: unknown) =>
    val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : String(val || '');
  const scoredAssessments = input.assessments
    .map((asm) => ({
      asm,
      score: scoreOverlap(queryTerms, `${asm.reportedSymptoms} ${asm.outcome}`),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || toIso(b.asm.createdAt).localeCompare(toIso(a.asm.createdAt)))
    .slice(0, 2)
    .map((entry) => ({
      date: toIso(entry.asm.createdAt).slice(0, 10),
      reportedSymptoms: entry.asm.reportedSymptoms.slice(0, 160),
      urgencyLevel: entry.asm.urgencyLevel,
    }));

  const usedContextLabels: string[] = [];
  if (selectedAllergies.length > 0) {
    usedContextLabels.push(
      `${selectedAllergies.length} ${selectedAllergies.length === 1 ? 'allergy' : 'allergies'}`
    );
  }
  if (selectedMedications.length > 0) {
    usedContextLabels.push(
      `${selectedMedications.length} ${selectedMedications.length === 1 ? 'medication' : 'medications'}`
    );
  }
  if (scoredHistory.length > 0) {
    usedContextLabels.push(
      `${scoredHistory.length} matching ${scoredHistory.length === 1 ? 'health record' : 'health records'}`
    );
  }
  if (scoredLabs.length > 0) {
    usedContextLabels.push(
      `${scoredLabs.length} relevant ${scoredLabs.length === 1 ? 'lab result' : 'lab results'}`
    );
  }
  if (scoredDocs.length > 0) {
    usedContextLabels.push(
      `${scoredDocs.length} medical ${scoredDocs.length === 1 ? 'document' : 'documents'}`
    );
  }
  if (scoredAssessments.length > 0) {
    usedContextLabels.push(
      `${scoredAssessments.length} prior symptom ${scoredAssessments.length === 1 ? 'check' : 'checks'}`
    );
  }

  return {
    enabled: true,
    usedContextLabels,
    allergies: selectedAllergies,
    medications: selectedMedications,
    relevantHistory: scoredHistory,
    relevantLabs: scoredLabs,
    relevantDocuments: scoredDocs,
    recentAssessments: scoredAssessments,
  };
}
