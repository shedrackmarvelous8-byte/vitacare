import { useMemo, useRef, useState } from 'react';
import {
  Activity,
  CalendarHeart,
  ClipboardPlus,
  Download,
  FileSpreadsheet,
  FileText,
  Pencil,
  Pill,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AllergyRecord,
  HealthTimelineEvent,
  MedicalDocumentItem,
  MedicalHistoryCategory,
  MedicalHistoryItem,
  MedicationRecord,
  OpenFdaDrugReport,
  TestResultRecord,
  TestResultStatus,
  UserProfile,
} from '../types/vitecare';
import { ORGAN_GUIDE_ITEMS } from '../data/seedData';
import {
  buildAllergyRecord,
  buildHealthTimelineEvents,
  buildMedicationRecord,
  validateOptionalAllergyInput,
  validateOptionalMedicationInput,
} from '../utils/healthLogic';
import { vitecareApi } from '../services/apiClient';
import { MedicalIllustration } from './MedicalIllustration';
import { DocumentAnalysisPanel } from './DocumentAnalysisPanel';
import { HealthTimelineSection } from './HealthTimelineSection';

interface MyHealthScreenProps {
  isAuthenticated: boolean;
  profile: UserProfile;
  allergies: AllergyRecord[];
  medications: MedicationRecord[];
  history: MedicalHistoryItem[];
  testResults: TestResultRecord[];
  documents: MedicalDocumentItem[];
  timelineEvents?: HealthTimelineEvent[];
  onUpdateBloodType: (bloodType: string) => Promise<void> | void;
  onAddAllergy: (record: AllergyRecord) => Promise<boolean | void> | void;
  onUpdateAllergy: (
    id: string,
    patch: Partial<Pick<AllergyRecord, 'allergen' | 'reaction' | 'severity' | 'recordedDate'>>
  ) => Promise<boolean | void> | void;
  onRemoveAllergy: (id: string) => Promise<void> | void;
  onAddMedication: (record: MedicationRecord) => Promise<boolean | void> | void;
  onUpdateMedication: (
    id: string,
    patch: Partial<Omit<MedicationRecord, 'id'>>
  ) => Promise<boolean | void> | void;
  onToggleMedication: (id: string) => Promise<void> | void;
  onRemoveMedication: (id: string) => Promise<void> | void;
  onAddHistoryRecord: (record: Omit<MedicalHistoryItem, 'id'>) => Promise<boolean | void> | void;
  onUpdateHistoryRecord: (
    id: string,
    patch: Partial<Omit<MedicalHistoryItem, 'id'>>
  ) => Promise<boolean | void> | void;
  onDeleteHistoryRecord: (id: string) => Promise<void> | void;
  onAddTestResult: (record: Omit<TestResultRecord, 'id'>) => Promise<boolean | void> | void;
  onUpdateTestResult: (
    id: string,
    patch: Partial<Omit<TestResultRecord, 'id'>>
  ) => Promise<boolean | void> | void;
  onDeleteTestResult: (id: string) => Promise<void> | void;
  onUploadDocument?: (
    file: File,
    documentType: MedicalDocumentItem['documentType']
  ) => Promise<{ ok: true; document: MedicalDocumentItem } | { ok: false; error: string }>;
  onRunDocumentOcr?: (id: string) => Promise<void>;
  onAnalyzeDocument?: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDeleteDocument?: (id: string) => Promise<void>;
  onOpenWomensHealth: () => void;
  onOpenPremium?: () => void;
}

type HealthTab =
  | 'overview'
  | 'records'
  | 'timeline'
  | 'allergies'
  | 'medications'
  | 'labs'
  | 'documents'
  | 'anatomy';

const HISTORY_CATEGORIES: MedicalHistoryCategory[] = [
  'Condition',
  'Procedure',
  'Diagnosis',
  'Family History',
  'Health Note',
  'Consultation',
  'Vaccination',
];

const BLOOD_TYPES = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'];

const TEST_STATUSES: TestResultStatus[] = [
  'Within Range',
  'Borderline',
  'High',
  'Low',
  'Follow-up Recommended',
  'Unclear',
];

const DOCUMENT_TYPE_LABELS: Array<{ id: MedicalDocumentItem['documentType']; label: string }> = [
  { id: 'lab-report', label: 'Laboratory Test Result' },
  { id: 'blood-test', label: 'Blood Test Report' },
  { id: 'exam-report', label: 'Medical Examination Report' },
  { id: 'prescription', label: 'Prescription' },
  { id: 'discharge-summary', label: 'Hospital Discharge Summary' },
  { id: 'imaging', label: 'Scanned Document / Imaging' },
  { id: 'symptom-photo', label: 'Medical / Symptom Photo' },
  { id: 'other', label: 'Other Health Document' },
];

export function MyHealthScreen({
  isAuthenticated,
  profile,
  allergies,
  medications,
  history,
  testResults,
  documents,
  timelineEvents,
  onUpdateBloodType,
  onAddAllergy,
  onUpdateAllergy,
  onRemoveAllergy,
  onAddMedication,
  onUpdateMedication,
  onToggleMedication,
  onRemoveMedication,
  onAddHistoryRecord,
  onUpdateHistoryRecord,
  onDeleteHistoryRecord,
  onAddTestResult,
  onUpdateTestResult,
  onDeleteTestResult,
  onUploadDocument,
  onRunDocumentOcr,
  onAnalyzeDocument,
  onDeleteDocument,
  onOpenWomensHealth,
  onOpenPremium,
}: MyHealthScreenProps) {
  const [activeSubTab, setActiveSubTab] = useState<HealthTab>('overview');
  const [selectedOrganId, setSelectedOrganId] = useState<string>(ORGAN_GUIDE_ITEMS[0].id);

  // Blood group quick state notice
  const [bloodSavedMsg, setBloodSavedMsg] = useState('');

  // Personal Health Records form (Condition, Procedure, Diagnosis, Family History, Health Note, Consultation, Vaccination)
  const [editingHistoryId, setEditingHistoryId] = useState<string | null>(null);
  const [histTitle, setHistTitle] = useState('');
  const [histCategory, setHistCategory] = useState<MedicalHistoryCategory>('Condition');
  const [histDate, setHistDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [histProvider, setHistProvider] = useState('');
  const [histStatus, setHistStatus] = useState('');
  const [histSummary, setHistSummary] = useState('');
  const [histError, setHistError] = useState('');

  // Allergy form state (supports edit & optional reaction)
  const [editingAllergyId, setEditingAllergyId] = useState<string | null>(null);
  const [allergen, setAllergen] = useState('');
  const [reaction, setReaction] = useState('');
  const [severity, setSeverity] = useState<AllergyRecord['severity']>('Moderate');
  const [allergyError, setAllergyError] = useState('');

  // Medication form state (supports edit & optional fields) & OpenFDA lookup
  const [editingMedId, setEditingMedId] = useState<string | null>(null);
  const [medName, setMedName] = useState('');
  const [medDosage, setMedDosage] = useState('');
  const [medSchedule, setMedSchedule] = useState('');
  const [medPurpose, setMedPurpose] = useState('');
  const [medStartDate, setMedStartDate] = useState('');
  const [medEndDate, setMedEndDate] = useState('');
  const [medClinician, setMedClinician] = useState('');
  const [medError, setMedError] = useState('');
  const [fdaQuery, setFdaQuery] = useState('');
  const [fdaLoading, setFdaLoading] = useState(false);
  const [fdaError, setFdaError] = useState('');
  const [fdaReport, setFdaReport] = useState<OpenFdaDrugReport | null>(null);

  // Test Results form state (manual add/edit/delete)
  const [editingLabId, setEditingLabId] = useState<string | null>(null);
  const [labTestName, setLabTestName] = useState('');
  const [labValue, setLabValue] = useState('');
  const [labUnit, setLabUnit] = useState('');
  const [labRange, setLabRange] = useState('');
  const [labStatus, setLabStatus] = useState<TestResultStatus>('Within Range');
  const [labDate, setLabDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [labNotes, setLabNotes] = useState('');
  const [labError, setLabError] = useState('');

  // Document upload + AI explanation state
  const [docType, setDocType] = useState<MedicalDocumentItem['documentType']>('lab-report');
  const [docStatusMsg, setDocStatusMsg] = useState('');
  const [docError, setDocError] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [analyzingDocId, setAnalyzingDocId] = useState<string | null>(null);
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const docFileInputRef = useRef<HTMLInputElement>(null);

  const selectedOrgan =
    ORGAN_GUIDE_ITEMS.find((o) => o.id === selectedOrganId) || ORGAN_GUIDE_ITEMS[0];

  const computedTimelineEvents = useMemo(() => {
    if (timelineEvents && timelineEvents.length > 0) {
      return timelineEvents;
    }
    return buildHealthTimelineEvents({
      history,
      medications,
      allergies,
      testResults,
      documents,
    });
  }, [timelineEvents, history, medications, allergies, testResults, documents]);

  const activeMedCount = medications.filter((m) => m.active).length;

  const resetHistoryForm = () => {
    setEditingHistoryId(null);
    setHistTitle('');
    setHistCategory('Condition');
    setHistDate(new Date().toISOString().slice(0, 10));
    setHistProvider('');
    setHistStatus('');
    setHistSummary('');
    setHistError('');
  };

  const handleHistorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!histTitle.trim()) {
      setHistError('Please enter a title or name for this health record.');
      return;
    }
    setHistError('');
    const payload = {
      title: histTitle.trim(),
      category: histCategory,
      date: histDate || new Date().toISOString().slice(0, 10),
      provider: histProvider.trim(),
      status: histStatus.trim() || undefined,
      summary: histSummary.trim(),
    };

    const ok = editingHistoryId
      ? await onUpdateHistoryRecord(editingHistoryId, payload)
      : await onAddHistoryRecord(payload);
    if (ok === false) {
      setHistError('Unable to save health record right now. Please check your connection and try again.');
      return;
    }
    resetHistoryForm();
  };

  const startEditHistory = (item: MedicalHistoryItem) => {
    setEditingHistoryId(item.id);
    setHistTitle(item.title);
    setHistCategory(item.category);
    setHistDate(item.date);
    setHistProvider(item.provider || '');
    setHistStatus(item.status || '');
    setHistSummary(item.summary || '');
    setHistError('');
  };

  const resetAllergyForm = () => {
    setEditingAllergyId(null);
    setAllergen('');
    setReaction('');
    setSeverity('Moderate');
    setAllergyError('');
  };

  const handleAllergySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateOptionalAllergyInput(allergen);
    if (!check.valid) {
      setAllergyError(check.error || 'Please enter the allergen name.');
      return;
    }
    setAllergyError('');
    const ok = editingAllergyId
      ? await onUpdateAllergy(editingAllergyId, {
          allergen: allergen.trim(),
          reaction: reaction.trim(),
          severity,
        })
      : await onAddAllergy(
          buildAllergyRecord(
            allergen,
            reaction,
            severity,
            new Date().toISOString().slice(0, 10)
          )
        );
    if (ok === false) {
      setAllergyError('Unable to save allergy right now. Please check your connection and try again.');
      return;
    }
    resetAllergyForm();
  };

  const startEditAllergy = (item: AllergyRecord) => {
    setEditingAllergyId(item.id);
    setAllergen(item.allergen);
    setReaction(item.reaction || '');
    setSeverity(item.severity);
    setAllergyError('');
  };

  const resetMedForm = () => {
    setEditingMedId(null);
    setMedName('');
    setMedDosage('');
    setMedSchedule('');
    setMedPurpose('');
    setMedStartDate('');
    setMedEndDate('');
    setMedClinician('');
    setMedError('');
  };

  const handleMedicationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateOptionalMedicationInput(medName);
    if (!check.valid) {
      setMedError(check.error || 'Please enter the medication name.');
      return;
    }
    setMedError('');
    const ok = editingMedId
      ? await onUpdateMedication(editingMedId, {
          name: medName.trim(),
          dosage: medDosage.trim(),
          schedule: medSchedule.trim(),
          purpose: medPurpose.trim(),
          startDate: medStartDate.trim() || undefined,
          endDate: medEndDate.trim() || undefined,
          prescribingClinician: medClinician.trim() || undefined,
        })
      : await onAddMedication(
          buildMedicationRecord(medName, medDosage, medSchedule, medPurpose, {
            startDate: medStartDate,
            endDate: medEndDate,
            prescribingClinician: medClinician,
          })
        );
    if (ok === false) {
      setMedError('Unable to save medication right now. Please check your connection and try again.');
      return;
    }
    resetMedForm();
  };

  const startEditMedication = (med: MedicationRecord) => {
    setEditingMedId(med.id);
    setMedName(med.name);
    setMedDosage(med.dosage || '');
    setMedSchedule(med.schedule || '');
    setMedPurpose(med.purpose || '');
    setMedStartDate(med.startDate || '');
    setMedEndDate(med.endDate || '');
    setMedClinician(med.prescribingClinician || '');
    setMedError('');
  };

  const resetLabForm = () => {
    setEditingLabId(null);
    setLabTestName('');
    setLabValue('');
    setLabUnit('');
    setLabRange('');
    setLabStatus('Within Range');
    setLabDate(new Date().toISOString().slice(0, 10));
    setLabNotes('');
    setLabError('');
  };

  const handleLabSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labTestName.trim()) {
      setLabError('Please enter the lab or test name.');
      return;
    }
    setLabError('');
    const payload: Omit<TestResultRecord, 'id'> = {
      testName: labTestName.trim(),
      value: labValue.trim(),
      unit: labUnit.trim() || undefined,
      referenceRange: labRange.trim(),
      status: labStatus,
      date: labDate || new Date().toISOString().slice(0, 10),
      notes: labNotes.trim(),
    };
    const ok = editingLabId
      ? await onUpdateTestResult(editingLabId, payload)
      : await onAddTestResult(payload);
    if (ok === false) {
      setLabError('Unable to save test result right now. Please check your connection and try again.');
      return;
    }
    resetLabForm();
  };

  const startEditLab = (lab: TestResultRecord) => {
    setEditingLabId(lab.id);
    setLabTestName(lab.testName);
    setLabValue(lab.value || '');
    setLabUnit(lab.unit || '');
    setLabRange(lab.referenceRange || '');
    setLabStatus(lab.status);
    setLabDate(lab.date);
    setLabNotes(lab.notes || '');
    setLabError('');
  };

  const handleOpenFdaLookup = async (drugTerm: string) => {
    const clean = drugTerm.trim();
    if (!clean) return;
    setFdaQuery(clean);
    setFdaLoading(true);
    setFdaError('');
    setFdaReport(null);
    const res = await vitecareApi.lookupOpenFdaDrug(clean);
    setFdaLoading(false);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setFdaError(errRes.error);
      return;
    }
    setFdaReport(res.data.report);
  };

  const handleDocSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadDocument) return;
    setDocError('');
    setDocStatusMsg('');
    setUploadingDoc(true);
    const res = await onUploadDocument(file, docType);
    setUploadingDoc(false);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setDocError(errRes.error);
      return;
    }
    setDocStatusMsg(`Stored "${res.document.originalName}" (${res.document.storageProvider}).`);
  };

  const handleAnalyzeDoc = async (docId: string) => {
    if (!onAnalyzeDocument) return;
    setDocError('');
    setDocStatusMsg('');
    setAnalyzingDocId(docId);
    const res = await onAnalyzeDocument(docId);
    setAnalyzingDocId(null);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setDocError(errRes.error);
      return;
    }
    setDocStatusMsg('AI medical document explanation updated.');
  };

  const handleDownloadDoc = async (doc: MedicalDocumentItem) => {
    setDocError('');
    setDownloadingDocId(doc.id);
    const res = await vitecareApi.downloadDocument(doc.id, doc.originalName);
    setDownloadingDocId(null);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setDocError(errRes.error);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] sm:text-[28px] font-bold text-[#2A1F1D]">
            My Health Records
          </h1>
          <p className="text-[16px] text-[#5C4B47]">
            Personal health summary, medical history, timeline, medications, allergies, lab reports, and AI document explanations.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenWomensHealth}
          className="min-h-[46px] px-5 rounded-2xl bg-[#FBE8E8] hover:bg-[#F5D6D6] text-[#9B2F21] border border-[#EBC6C6] text-[15px] font-semibold inline-flex items-center gap-2"
        >
          <CalendarHeart className="w-5 h-5" aria-hidden="true" />
          <span>Open Women’s Health</span>
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div
        role="tablist"
        aria-label="My Health sections"
        className="flex flex-wrap gap-2 p-1.5 rounded-2xl bg-[#F7EEDC] border border-[#EFE1DA]"
      >
        {(
          [
            { id: 'overview', label: 'Health Overview' },
            { id: 'records', label: `Health Records (${history.length})` },
            { id: 'timeline', label: `Timeline (${computedTimelineEvents.length})` },
            { id: 'allergies', label: `Allergies (${allergies.length})` },
            { id: 'medications', label: `Medications (${medications.length})` },
            { id: 'labs', label: `Test Results (${testResults.length})` },
            { id: 'documents', label: `Documents (${documents.length})` },
            { id: 'anatomy', label: 'Anatomy & Organs (9)' },
          ] as const
        ).map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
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

      {/* Tab 1: Personal Health Overview Dashboard */}
      {activeSubTab === 'overview' && (
        <div className="space-y-6">
          <div className="rounded-3xl bg-gradient-to-r from-[#FCE9D9]/80 to-[#FBE8E8]/80 border border-[#EFE1DA] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                Personal Health Summary
              </h2>
              <p className="text-[15px] text-[#5C4B47]">
                Skip any details you do not know yet—update conditions, medications, allergies, and medical files anytime.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveSubTab('records')}
                className="min-h-[44px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold inline-flex items-center gap-2"
              >
                <ClipboardPlus className="w-4 h-4" aria-hidden="true" />
                <span>Add Health Record</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('documents')}
                className="min-h-[44px] px-4 rounded-xl bg-[#FFF9F6] hover:bg-[#FCE9D9] text-[#2A1F1D] border border-[#E5D5CD] text-[14px] font-semibold inline-flex items-center gap-2"
              >
                <Upload className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                <span>Upload Medical Document</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2">
              <p className="text-[13px] font-semibold text-[#5C4B47]">Conditions &amp; History</p>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">{history.length}</p>
              <button
                type="button"
                onClick={() => setActiveSubTab('records')}
                className="text-[13px] font-semibold text-[#C44736] hover:underline"
              >
                Manage records →
              </button>
            </div>
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2">
              <p className="text-[13px] font-semibold text-[#5C4B47]">Known Allergies</p>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">{allergies.length}</p>
              <button
                type="button"
                onClick={() => setActiveSubTab('allergies')}
                className="text-[13px] font-semibold text-[#C44736] hover:underline"
              >
                View allergies →
              </button>
            </div>
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2">
              <p className="text-[13px] font-semibold text-[#5C4B47]">Current Medications</p>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">{activeMedCount}</p>
              <button
                type="button"
                onClick={() => setActiveSubTab('medications')}
                className="text-[13px] font-semibold text-[#C44736] hover:underline"
              >
                Review meds →
              </button>
            </div>
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2">
              <p className="text-[13px] font-semibold text-[#5C4B47]">Recent Documents</p>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">{documents.length}</p>
              <button
                type="button"
                onClick={() => setActiveSubTab('documents')}
                className="text-[13px] font-semibold text-[#C44736] hover:underline"
              >
                Open vault →
              </button>
            </div>
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2">
              <p className="text-[13px] font-semibold text-[#5C4B47]">Recent Test Results</p>
              <p className="text-[26px] font-bold text-[#2A1F1D] tabular-nums">{testResults.length}</p>
              <button
                type="button"
                onClick={() => setActiveSubTab('labs')}
                className="text-[13px] font-semibold text-[#C44736] hover:underline"
              >
                View labs →
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-5 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
              <div className="flex items-center gap-3">
                <Activity className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">Health Profile</h2>
              </div>

              <dl className="divide-y divide-[#EFE1DA] text-[16px]">
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Full Name</dt>
                  <dd className="font-semibold text-[#2A1F1D]">{profile.name}</dd>
                </div>
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Age</dt>
                  <dd className="font-semibold text-[#2A1F1D] tabular-nums">{profile.age} years</dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-[#5C4B47]">
                    <label htmlFor="overview-blood-group">Blood Group</label>
                  </dt>
                  <dd className="flex items-center gap-2">
                    <select
                      id="overview-blood-group"
                      value={profile.bloodType || 'Unknown'}
                      onChange={async (e) => {
                        await onUpdateBloodType(e.target.value);
                        setBloodSavedMsg(`Blood group updated to ${e.target.value}`);
                      }}
                      className="min-h-[38px] px-3 rounded-xl bg-white border border-[#E5D5CD] text-[15px] font-semibold text-[#C44736]"
                    >
                      {BLOOD_TYPES.map((bt) => (
                        <option key={bt} value={bt}>
                          {bt}
                        </option>
                      ))}
                    </select>
                  </dd>
                </div>
                {bloodSavedMsg && (
                  <div className="py-2 text-[13px] font-medium text-[#2A1F1D]">{bloodSavedMsg}</div>
                )}
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Height &amp; Weight</dt>
                  <dd className="font-semibold text-[#2A1F1D] tabular-nums">
                    {profile.heightCm} cm · {profile.weightKg} kg
                  </dd>
                </div>
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-[#5C4B47]">Emergency Contact</dt>
                  <dd className="font-semibold text-[#2A1F1D] text-right">
                    {profile.emergencyContactName || 'Not set'}
                    <span className="block text-[14px] font-normal text-[#5C4B47] tabular-nums">
                      {profile.emergencyContactPhone || 'Add in Profile & Settings'}
                    </span>
                  </dd>
                </div>
              </dl>
            </section>

            <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">Recent Timeline Activity</h2>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('timeline')}
                  className="text-[14px] font-semibold text-[#C44736] hover:underline"
                >
                  Open Full Timeline →
                </button>
              </div>
              {computedTimelineEvents.length === 0 ? (
                <p className="text-[15px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
                  No health records or documents saved yet. Use the quick actions above to begin.
                </p>
              ) : (
                <div className="divide-y divide-[#EFE1DA]">
                  {computedTimelineEvents.slice(0, 5).map((item) => (
                    <article key={item.id} className="py-3.5 first:pt-1 last:pb-1 space-y-1">
                      <p className="text-[13px] font-semibold text-[#C44736] tabular-nums">
                        {item.dateISO} · {item.categoryLabel}
                      </p>
                      <h3 className="text-[17px] font-bold text-[#2A1F1D]">{item.title}</h3>
                      <p className="text-[14px] text-[#5C4B47] leading-relaxed">{item.summary}</p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Tab 2: Personal Health Records CRUD */}
      {activeSubTab === 'records' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">
              Conditions, Surgeries, Diagnoses &amp; Family History
            </h2>
            {history.length === 0 ? (
              <p className="text-[15px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
                No personal health records added yet. Add medical history, conditions, previous procedures, family history, or important health notes on the right.
              </p>
            ) : (
              <div className="divide-y divide-[#EFE1DA]">
                {history.map((item) => (
                  <article key={item.id} className="py-4 first:pt-1 last:pb-1 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-[13px] font-semibold text-[#C44736] tabular-nums">
                        {item.date} · {item.category}
                        {item.provider ? ` · ${item.provider}` : ''}
                        {item.status ? ` · ${item.status}` : ''}
                      </p>
                      <h3 className="text-[17px] font-bold text-[#2A1F1D]">{item.title}</h3>
                      {item.summary && (
                        <p className="text-[15px] text-[#5C4B47] leading-relaxed">{item.summary}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit health record ${item.title}`}
                        onClick={() => startEditHistory(item)}
                        className="min-w-[40px] min-h-[40px] rounded-xl text-[#5C4B47] hover:text-[#2A1F1D] hover:bg-[#FCE9D9] flex items-center justify-center"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete health record ${item.title}`}
                        onClick={() => onDeleteHistoryRecord(item.id)}
                        className="min-w-[40px] min-h-[40px] rounded-xl text-[#7D6B67] hover:text-[#B33524] hover:bg-[#FBE8E8] flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <form
            onSubmit={handleHistorySubmit}
            className="lg:col-span-5 rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                {editingHistoryId ? 'Edit Health Record' : 'Add Health Record'}
              </h2>
              {editingHistoryId && (
                <button
                  type="button"
                  onClick={resetHistoryForm}
                  className="text-[13px] font-semibold text-[#C44736] hover:underline"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="hist-cat" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                Record Category
              </label>
              <select
                id="hist-cat"
                value={histCategory}
                onChange={(e) => setHistCategory(e.target.value as MedicalHistoryCategory)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              >
                {HISTORY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="hist-title" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                Title / Condition / Procedure
              </label>
              <input
                id="hist-title"
                type="text"
                value={histTitle}
                onChange={(e) => setHistTitle(e.target.value)}
                placeholder="e.g. Appendectomy, Iron Deficiency, Maternal Hypertension"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="hist-date" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                  Date (Optional)
                </label>
                <input
                  id="hist-date"
                  type="date"
                  value={histDate}
                  onChange={(e) => setHistDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>
              <div>
                <label htmlFor="hist-status" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                  Status (Optional)
                </label>
                <input
                  id="hist-status"
                  type="text"
                  value={histStatus}
                  onChange={(e) => setHistStatus(e.target.value)}
                  placeholder="e.g. Ongoing, Resolved"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="hist-provider" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                Doctor / Hospital / Relationship (Optional)
              </label>
              <input
                id="hist-provider"
                type="text"
                value={histProvider}
                onChange={(e) => setHistProvider(e.target.value)}
                placeholder="Skip if unknown"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              />
            </div>

            <div>
              <label htmlFor="hist-summary" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                Important Health Notes / Treatment Details (Optional)
              </label>
              <textarea
                id="hist-summary"
                rows={3}
                value={histSummary}
                onChange={(e) => setHistSummary(e.target.value)}
                placeholder="Any notes, treatments, or details you remember..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              />
            </div>

            {histError && (
              <p role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-3.5 py-2.5 rounded-xl">
                {histError}
              </p>
            )}

            <button
              type="submit"
              className="w-full min-h-[46px] rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{editingHistoryId ? 'Update Health Record' : 'Save Health Record'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Tab 3: Unified Chronological Timeline */}
      {activeSubTab === 'timeline' && (
        <HealthTimelineSection events={computedTimelineEvents} />
      )}

      {/* Tab 4: Allergies */}
      {activeSubTab === 'allergies' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">Recorded Allergies</h2>
            </div>

            {allergies.length === 0 ? (
              <p className="text-[16px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
                No allergies recorded yet. Add medication, food, or environmental sensitivities on the right.
              </p>
            ) : (
              <div className="divide-y divide-[#EFE1DA]">
                {allergies.map((item) => (
                  <div key={item.id} className="py-4 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-[18px] font-bold text-[#2A1F1D]">
                        {item.allergen}{' '}
                        <span className="text-[14px] font-semibold text-[#C44736]">
                          · {item.severity}
                        </span>
                      </p>
                      <p className="text-[15px] text-[#5C4B47] mt-0.5">
                        Reaction: {item.reaction || 'Not specified'} · Recorded {item.recordedDate}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit allergy ${item.allergen}`}
                        onClick={() => startEditAllergy(item)}
                        className="min-w-[40px] min-h-[40px] rounded-xl text-[#5C4B47] hover:text-[#2A1F1D] hover:bg-[#FCE9D9] flex items-center justify-center"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove allergy ${item.allergen}`}
                        onClick={() => onRemoveAllergy(item.id)}
                        className="min-w-[40px] min-h-[40px] rounded-xl text-[#7D6B67] hover:text-[#B33524] hover:bg-[#FBE8E8] flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <form
            onSubmit={handleAllergySubmit}
            className="lg:col-span-5 rounded-3xl bg-[#FCE9D9]/60 border border-[#EFE1DA] p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                {editingAllergyId ? 'Edit Allergy' : 'Add Allergy'}
              </h2>
              {editingAllergyId && (
                <button
                  type="button"
                  onClick={resetAllergyForm}
                  className="text-[13px] font-semibold text-[#C44736] hover:underline"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="allergy-name" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                Allergen Name
              </label>
              <input
                id="allergy-name"
                type="text"
                value={allergen}
                onChange={(e) => setAllergen(e.target.value)}
                placeholder="e.g. Shellfish, Ibuprofen, Pollen"
                className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
              />
            </div>

            <div>
              <label htmlFor="allergy-reaction" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                Observed Reaction (Optional)
              </label>
              <input
                id="allergy-reaction"
                type="text"
                value={reaction}
                onChange={(e) => setReaction(e.target.value)}
                placeholder="Skip if unknown (e.g. Hives, sneezing)"
                className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
              />
            </div>

            <div>
              <label htmlFor="allergy-severity" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                Severity
              </label>
              <select
                id="allergy-severity"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as AllergyRecord['severity'])}
                className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
              >
                <option value="Mild">Mild</option>
                <option value="Moderate">Moderate</option>
                <option value="Severe">Severe</option>
                <option value="Unknown">Unknown</option>
              </select>
            </div>

            {allergyError && (
              <p role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-3.5 py-2.5 rounded-xl">
                {allergyError}
              </p>
            )}

            <button
              type="submit"
              className="w-full min-h-[46px] rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{editingAllergyId ? 'Update Allergy' : 'Save Allergy'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Tab 5: Medications */}
      {activeSubTab === 'medications' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <Pill className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">Medications &amp; Supplements</h2>
              </div>

              {medications.length === 0 ? (
                <p className="text-[16px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
                  No medications recorded yet. Add current or previous prescriptions and supplements on the right.
                </p>
              ) : (
                <div className="divide-y divide-[#EFE1DA]">
                  {medications.map((med) => (
                    <div key={med.id} className="py-4 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <p className="text-[18px] font-bold text-[#2A1F1D]">
                          {med.name}
                          {med.dosage ? ` · ${med.dosage}` : ''}
                        </p>
                        <p className="text-[15px] text-[#5C4B47]">
                          {[med.schedule || 'Schedule not set', med.purpose || 'General care']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {(med.startDate || med.endDate || med.prescribingClinician) && (
                          <p className="text-[13px] text-[#7D6B67]">
                            {[
                              med.startDate ? `Started ${med.startDate}` : null,
                              med.endDate ? `Ended ${med.endDate}` : null,
                              med.prescribingClinician ? `Clinician: ${med.prescribingClinician}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenFdaLookup(med.name.split('(')[0].trim())}
                          className="min-h-[40px] px-3 rounded-xl bg-[#FFF9F6] border border-[#E5D5CD] hover:bg-[#FCE9D9] text-[#2A1F1D] text-[13px] font-semibold"
                        >
                          FDA Safety
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleMedication(med.id)}
                          className={`min-h-[40px] px-3 rounded-xl text-[14px] font-semibold ${
                            med.active
                              ? 'bg-[#FCE9D9] text-[#9B2F21]'
                              : 'bg-[#F7EEDC] text-[#5C4B47]'
                          }`}
                        >
                          {med.active ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit medication ${med.name}`}
                          onClick={() => startEditMedication(med)}
                          className="min-w-[40px] min-h-[40px] rounded-xl text-[#5C4B47] hover:text-[#2A1F1D] hover:bg-[#FCE9D9] flex items-center justify-center"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove medication ${med.name}`}
                          onClick={() => onRemoveMedication(med.id)}
                          className="min-w-[40px] min-h-[40px] rounded-xl text-[#7D6B67] hover:text-[#B33524] hover:bg-[#FBE8E8] flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <form
              onSubmit={handleMedicationSubmit}
              className="lg:col-span-5 rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                  {editingMedId ? 'Edit Medication' : 'Add Medication'}
                </h2>
                {editingMedId && (
                  <button
                    type="button"
                    onClick={resetMedForm}
                    className="text-[13px] font-semibold text-[#C44736] hover:underline"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <div>
                <label htmlFor="med-name" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                  Medication Name
                </label>
                <input
                  id="med-name"
                  type="text"
                  value={medName}
                  onChange={(e) => setMedName(e.target.value)}
                  placeholder="e.g. Amoxicillin, Vitamin B12"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="med-dosage" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                    Dosage (Optional)
                  </label>
                  <input
                    id="med-dosage"
                    type="text"
                    value={medDosage}
                    onChange={(e) => setMedDosage(e.target.value)}
                    placeholder="Skip if unknown"
                    className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
                  />
                </div>
                <div>
                  <label htmlFor="med-schedule" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                    Schedule (Optional)
                  </label>
                  <input
                    id="med-schedule"
                    type="text"
                    value={medSchedule}
                    onChange={(e) => setMedSchedule(e.target.value)}
                    placeholder="e.g. Twice daily"
                    className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="med-start" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                    Start Date (Optional)
                  </label>
                  <input
                    id="med-start"
                    type="date"
                    value={medStartDate}
                    onChange={(e) => setMedStartDate(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                  />
                </div>
                <div>
                  <label htmlFor="med-end" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                    End Date (Optional)
                  </label>
                  <input
                    id="med-end"
                    type="date"
                    value={medEndDate}
                    onChange={(e) => setMedEndDate(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="med-clinician" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                  Prescribing Clinician (Optional)
                </label>
                <input
                  id="med-clinician"
                  type="text"
                  value={medClinician}
                  onChange={(e) => setMedClinician(e.target.value)}
                  placeholder="Skip if over-the-counter or unknown"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>

              <div>
                <label htmlFor="med-purpose" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                  Purpose (Optional)
                </label>
                <input
                  id="med-purpose"
                  type="text"
                  value={medPurpose}
                  onChange={(e) => setMedPurpose(e.target.value)}
                  placeholder="e.g. Iron support, seasonal relief"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
                />
              </div>

              {medError && (
                <p role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-3.5 py-2.5 rounded-xl">
                  {medError}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[46px] rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{editingMedId ? 'Update Medication' : 'Add Medication'}</span>
              </button>
            </form>
          </div>

          {/* OpenFDA Drug Safety, Recalls & Adverse Events Lookup */}
          <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                  OpenFDA Drug Label, Warnings &amp; Recall Lookup
                </h2>
                <p className="text-[14px] text-[#5C4B47]">
                  Verify official FDA indications, safety warnings, active recalls, and reported side effects for any medication.
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleOpenFdaLookup(fdaQuery);
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <label htmlFor="openfda-query" className="sr-only">
                Search OpenFDA medication name
              </label>
              <input
                id="openfda-query"
                type="text"
                value={fdaQuery}
                onChange={(e) => setFdaQuery(e.target.value)}
                placeholder="Search e.g. Cetirizine, Ibuprofen, Amoxicillin..."
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
              />
              <button
                type="submit"
                disabled={fdaLoading}
                className="min-h-[44px] px-5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold"
              >
                {fdaLoading ? 'Checking OpenFDA…' : 'Check OpenFDA'}
              </button>
            </form>

            {fdaError && (
              <p role="alert" className="text-[14px] text-[#B33524] bg-[#FBE8E8] px-4 py-2.5 rounded-xl">
                {fdaError}
              </p>
            )}

            {fdaReport && (
              <div className="rounded-2xl bg-[#FCE9D9]/45 border border-[#EFE1DA] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[18px] font-bold text-[#2A1F1D]">
                    {fdaReport.genericNames[0] || fdaReport.query}{' '}
                    {fdaReport.brandNames.length > 0 && (
                      <span className="text-[14px] font-medium text-[#5C4B47]">
                        ({fdaReport.brandNames.slice(0, 2).join(', ')})
                      </span>
                    )}
                  </h3>
                  <span className="text-[13px] font-semibold px-3 py-1 rounded-lg bg-[#FFF9F6] border border-[#EFE1DA] text-[#C44736]">
                    Recalls found: {fdaReport.activeRecallsCount}
                  </span>
                </div>
                <p className="text-[14px] text-[#2A1F1D]">
                  <strong>Indications:</strong> {fdaReport.indicationsAndUsage}
                </p>
                <p className="text-[14px] text-[#8E2416]">
                  <strong>FDA Warnings:</strong> {fdaReport.warnings}
                </p>
                {fdaReport.commonReportedReactions.length > 0 && (
                  <p className="text-[13px] text-[#5C4B47]">
                    <strong>Commonly reported reactions (FAERS):</strong>{' '}
                    {fdaReport.commonReportedReactions.join(', ')}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 6: Test Results & Blood Health Context */}
      {activeSubTab === 'labs' && (
        <div className="space-y-6">
          <div className="rounded-3xl bg-gradient-to-r from-[#FBE8E8] to-[#FCE9D9] border border-[#EFE1DA] p-6 flex flex-col md:flex-row items-center gap-6">
            <MedicalIllustration
              assetId="red_blood_cells_scatter"
              alt="Red blood cells (erythrocytes) illustration for CBC lab context"
              containerClassName="w-32 h-32 shrink-0 rounded-2xl bg-[#FFF9F6] p-2"
            />
            <div className="space-y-1.5">
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                Complete Blood Count &amp; Laboratory Summaries
              </h2>
              <p className="text-[16px] text-[#5C4B47] max-w-2xl">
                Track individual lab markers alongside printed reference ranges, or upload full lab reports under Documents for AI explanation.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 space-y-4">
              {testResults.length === 0 ? (
                <p className="text-[16px] text-[#5C4B47] bg-[#FFF9F6] border border-[#EFE1DA] rounded-3xl p-6">
                  No laboratory markers recorded yet. Add a marker on the right or upload lab PDFs/images under Documents.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {testResults.map((lab) => (
                    <article
                      key={lab.id}
                      className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-5 space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <FileSpreadsheet className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
                          <div className="flex items-center gap-1">
                            <span className="text-[13px] text-[#7D6B67] tabular-nums mr-1">
                              {lab.date}
                            </span>
                            <button
                              type="button"
                              aria-label={`Edit lab result ${lab.testName}`}
                              onClick={() => startEditLab(lab)}
                              className="min-w-[36px] min-h-[36px] rounded-lg text-[#5C4B47] hover:text-[#2A1F1D] hover:bg-[#FCE9D9] flex items-center justify-center"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete lab result ${lab.testName}`}
                              onClick={() => onDeleteTestResult(lab.id)}
                              className="min-w-[36px] min-h-[36px] rounded-lg text-[#7D6B67] hover:text-[#B33524] hover:bg-[#FBE8E8] flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        <h3 className="text-[18px] font-bold text-[#2A1F1D]">{lab.testName}</h3>
                        <p className="text-[22px] font-bold text-[#C44736] tabular-nums">
                          {lab.value || 'Not stated'}
                          {lab.value && lab.unit ? ` ${lab.unit}` : ''}
                        </p>
                        <p className="text-[14px] text-[#5C4B47] tabular-nums">
                          Reference: {lab.referenceRange || 'Not provided'} ·{' '}
                          <strong>{lab.status}</strong>
                        </p>
                        {lab.notes && <p className="text-[14px] text-[#5C4B47] pt-1">{lab.notes}</p>}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <form
              onSubmit={handleLabSubmit}
              className="lg:col-span-5 rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4 h-fit"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[20px] font-bold text-[#2A1F1D]">
                  {editingLabId ? 'Edit Test Result' : 'Add Test Result'}
                </h2>
                {editingLabId && (
                  <button
                    type="button"
                    onClick={resetLabForm}
                    className="text-[13px] font-semibold text-[#C44736] hover:underline"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <div>
                <label htmlFor="lab-name" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                  Test / Marker Name
                </label>
                <input
                  id="lab-name"
                  type="text"
                  value={labTestName}
                  onChange={(e) => setLabTestName(e.target.value)}
                  placeholder="e.g. Hemoglobin, Vitamin D, Fasting Glucose"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="lab-value" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                    Result Value (Optional)
                  </label>
                  <input
                    id="lab-value"
                    type="text"
                    value={labValue}
                    onChange={(e) => setLabValue(e.target.value)}
                    placeholder="e.g. 13.4"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                  />
                </div>
                <div>
                  <label htmlFor="lab-unit" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                    Unit (Optional)
                  </label>
                  <input
                    id="lab-unit"
                    type="text"
                    value={labUnit}
                    onChange={(e) => setLabUnit(e.target.value)}
                    placeholder="e.g. g/dL, ng/mL"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="lab-range" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                    Printed Range (Optional)
                  </label>
                  <input
                    id="lab-range"
                    type="text"
                    value={labRange}
                    onChange={(e) => setLabRange(e.target.value)}
                    placeholder="Skip if not on report"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                  />
                </div>
                <div>
                  <label htmlFor="lab-status" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                    Status
                  </label>
                  <select
                    id="lab-status"
                    value={labStatus}
                    onChange={(e) => setLabStatus(e.target.value as TestResultStatus)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                  >
                    {TEST_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="lab-date" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                  Test Date (Optional)
                </label>
                <input
                  id="lab-date"
                  type="date"
                  value={labDate}
                  onChange={(e) => setLabDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>

              <div>
                <label htmlFor="lab-notes" className="block text-[14px] font-medium text-[#2A1F1D] mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  id="lab-notes"
                  rows={2}
                  value={labNotes}
                  onChange={(e) => setLabNotes(e.target.value)}
                  placeholder="Doctor notes or context..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
                />
              </div>

              {labError && (
                <p role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-3.5 py-2.5 rounded-xl">
                  {labError}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[46px] rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{editingLabId ? 'Update Test Result' : 'Save Test Result'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Tab 7: Private Medical Documents Vault & AI Explanation */}
      {activeSubTab === 'documents' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <FileText className="w-6 h-6 text-[#C44736]" aria-hidden="true" />
              <h2 className="text-[20px] font-bold text-[#2A1F1D]">Private Medical Documents</h2>
            </div>

            {documents.length === 0 ? (
              <p className="text-[15px] text-[#5C4B47] bg-[#FCE9D9]/50 rounded-2xl p-5">
                {isAuthenticated
                  ? 'No uploaded medical PDFs or images yet. Upload a lab report, blood test, discharge summary, prescription, or symptom photo on the right.'
                  : 'Sign in or create an account in Profile & Settings to upload and store private medical documents.'}
              </p>
            ) : (
              <div className="divide-y divide-[#EFE1DA]">
                {documents.map((doc) => (
                  <div key={doc.id} className="py-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[16px] font-bold text-[#2A1F1D] truncate">
                          {doc.originalName}
                        </p>
                        <p className="text-[14px] text-[#5C4B47]">
                          {doc.documentType} · {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB ·{' '}
                          {doc.storageProvider} · {doc.accessScope}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {onAnalyzeDocument && (
                          <button
                            type="button"
                            disabled={analyzingDocId === doc.id}
                            onClick={() => handleAnalyzeDoc(doc.id)}
                            className="min-h-[40px] px-3 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-60 text-white text-[13px] font-semibold inline-flex items-center gap-1.5"
                          >
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {analyzingDocId === doc.id
                                ? 'Explaining…'
                                : doc.aiAnalysis
                                  ? 'Re-analyze AI'
                                  : 'Explain with AI'}
                            </span>
                          </button>
                        )}
                        {onRunDocumentOcr && (
                          <button
                            type="button"
                            onClick={() => onRunDocumentOcr(doc.id)}
                            className="min-h-[40px] px-3 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] text-[#2A1F1D] text-[13px] font-semibold"
                          >
                            Scan OCR
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={downloadingDocId === doc.id}
                          onClick={() => handleDownloadDoc(doc)}
                          aria-label={`Download document ${doc.originalName}`}
                          className="min-h-[40px] px-3 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[14px] font-semibold inline-flex items-center gap-1.5"
                        >
                          <Download className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                          <span>{downloadingDocId === doc.id ? 'Downloading…' : 'Download'}</span>
                        </button>
                        {onDeleteDocument && (
                          <button
                            type="button"
                            aria-label={`Delete document ${doc.originalName}`}
                            onClick={() => onDeleteDocument(doc.id)}
                            className="min-w-[40px] min-h-[40px] rounded-xl text-[#7D6B67] hover:text-[#B33524] hover:bg-[#FBE8E8] flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {doc.extractedInfo && (
                      <div className="rounded-xl bg-[#FCE9D9]/45 px-3.5 py-2.5 text-[13px] text-[#5C4B47]">
                        <strong className="text-[#2A1F1D]">
                          OCR ({doc.extractedInfo.provider}):
                        </strong>{' '}
                        {doc.extractedInfo.extractedText || doc.extractedInfo.notes}
                      </div>
                    )}

                    {doc.aiAnalysis && <DocumentAnalysisPanel analysis={doc.aiAnalysis} />}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="lg:col-span-5 rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4 h-fit">
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">Upload Medical File</h2>
            <p className="text-[14px] text-[#5C4B47]">
              Accepted formats: PDF, PNG, JPEG, WEBP, or plain text (up to 5 MB). Stored via Cloudinary authenticated storage with Google Cloud Vision OCR and Gemini document explanation.
            </p>

            <div>
              <label htmlFor="doc-category" className="block text-[15px] font-medium text-[#2A1F1D] mb-1">
                Document Category
              </label>
              <select
                id="doc-category"
                value={docType}
                onChange={(e) => setDocType(e.target.value as MedicalDocumentItem['documentType'])}
                className="w-full min-h-[46px] px-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
              >
                {DOCUMENT_TYPE_LABELS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <input
              ref={docFileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
              className="hidden"
              onChange={handleDocSelected}
            />

            <button
              type="button"
              disabled={!isAuthenticated || uploadingDoc}
              onClick={() => docFileInputRef.current?.click()}
              className="w-full min-h-[46px] rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-50 text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>{uploadingDoc ? 'Uploading Securely…' : 'Choose & Upload File'}</span>
            </button>

            {docStatusMsg && (
              <p className="text-[14px] font-medium text-[#2A1F1D] bg-[#FCE9D9] px-3.5 py-2.5 rounded-xl">
                {docStatusMsg}
              </p>
            )}
            {docError && (
              <div role="alert" className="text-[14px] font-medium text-[#B33524] bg-[#FBE8E8] px-3.5 py-2.5 rounded-xl space-y-1.5">
                <p>{docError}</p>
                {onOpenPremium && /premium|free plan/i.test(docError) && (
                  <button
                    type="button"
                    onClick={onOpenPremium}
                    className="text-[13px] font-semibold text-[#C44736] underline"
                  >
                    View Vitecare Premium Plans
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 8: Interactive Human Anatomy & Organ Health Guide */}
      {activeSubTab === 'anatomy' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 grid grid-cols-3 gap-3 sm:gap-4">
            {ORGAN_GUIDE_ITEMS.map((organ) => {
              const selected = organ.id === selectedOrgan.id;
              return (
                <button
                  key={organ.id}
                  type="button"
                  onClick={() => setSelectedOrganId(organ.id)}
                  aria-pressed={selected}
                  className={`rounded-2xl p-3 sm:p-4 border text-center flex flex-col items-center gap-2 ${
                    selected
                      ? 'bg-[#FCE9D9] border-[#C44736] shadow-sm'
                      : 'bg-[#FFF9F6] border-[#EFE1DA] hover:bg-[#FCE9D9]/45'
                  }`}
                >
                  <MedicalIllustration
                    assetId={organ.assetId}
                    alt={`${organ.name} anatomical illustration`}
                    containerClassName="w-16 h-16 sm:w-20 sm:h-20"
                  />
                  <span className="text-[15px] font-bold text-[#2A1F1D]">{organ.name}</span>
                </button>
              );
            })}
          </div>

          <aside className="lg:col-span-5 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-[#FCE9D9]/75 text-[#C44736] shrink-0 flex items-center justify-center border border-[#EED3BC]">
                <Activity className="w-8 h-8" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[14px] font-medium text-[#C44736]">{selectedOrgan.system}</p>
                <h2 className="text-[24px] font-bold text-[#2A1F1D]">{selectedOrgan.name}</h2>
              </div>
            </div>

            <p className="text-[16px] leading-relaxed text-[#5C4B47]">{selectedOrgan.summary}</p>

            <div className="space-y-2">
              <h3 className="text-[16px] font-bold text-[#2A1F1D]">Common Signals to Watch</h3>
              <ul className="list-disc pl-5 space-y-1 text-[15px] text-[#5C4B47]">
                {selectedOrgan.keySignals.map((sig) => (
                  <li key={sig}>{sig}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl bg-[#F7EEDC] p-4">
              <p className="text-[15px] font-semibold text-[#2A1F1D]">Everyday Care Tip</p>
              <p className="text-[14px] text-[#5C4B47] mt-1">{selectedOrgan.careTip}</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
