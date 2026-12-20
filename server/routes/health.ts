import { Router } from 'express';
import type { StoredMedicalHistory, StoredTestResult, VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import { resolveHealthRecordAccess } from '../middleware/permissions.ts';
import { newId } from '../utils/crypto.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { isSubscriptionActive } from '../utils/entitlements.ts';

const VALID_HISTORY_CATEGORIES = new Set<StoredMedicalHistory['category']>([
  'Consultation',
  'Vaccination',
  'Condition',
  'Procedure',
  'Diagnosis',
  'Family History',
  'Health Note',
]);

const VALID_TEST_STATUSES = new Set<StoredTestResult['status']>([
  'Within Range',
  'Borderline',
  'Follow-up Recommended',
  'High',
  'Low',
  'Unclear',
]);

function normalizeSeverity(raw: unknown): 'Mild' | 'Moderate' | 'Severe' | 'Unknown' {
  if (raw === 'Mild' || raw === 'Moderate' || raw === 'Severe' || raw === 'Unknown') {
    return raw;
  }
  return 'Unknown';
}

function normalizeHistoryCategory(raw: unknown): StoredMedicalHistory['category'] {
  if (typeof raw === 'string' && VALID_HISTORY_CATEGORIES.has(raw as StoredMedicalHistory['category'])) {
    return raw as StoredMedicalHistory['category'];
  }
  return 'Condition';
}

function normalizeTestStatus(raw: unknown): StoredTestResult['status'] {
  if (typeof raw === 'string' && VALID_TEST_STATUSES.has(raw as StoredTestResult['status'])) {
    return raw as StoredTestResult['status'];
  }
  return 'Within Range';
}

function normalizeDateIso(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function cleanOptionalDate(raw: unknown): string | null {
  if (raw === null || raw === '') return null;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return null;
}

function toIsoTimestamp(raw: unknown): string {
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return new Date().toISOString();
}

export function createHealthRouter(store: VitecareStore): Router {
  const router = Router();
  router.use(requireAuth(store));

  router.get('/records', async (req: AuthenticatedRequest, res, next) => {
    try {
      const caller = req.user!;
      const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : undefined;
      const access = await resolveHealthRecordAccess(store, caller, memberId, req.ip);
      if (!access.allowed) {
        res.status(403).json({ ok: false, error: access.reason || 'Access denied.' });
        return;
      }

      const uid = access.targetUserId;
      const [allergies, medications, history, testResults] = await Promise.all([
        store.getAllergies(uid),
        store.getMedications(uid),
        store.getMedicalHistory(uid),
        store.getTestResults(uid),
      ]);

      res.json({
      ok: true,
      targetUserId: uid,
      allergies: allergies.map((a) => ({
        id: a.id,
        allergen: a.allergen,
        reaction: a.reaction,
        severity: a.severity,
        recordedDate: a.recordedDate,
      })),
      medications: medications.map((m) => ({
        id: m.id,
        name: m.name,
        dosage: m.dosage,
        schedule: m.schedule,
        purpose: m.purpose,
        startDate: m.startDate || undefined,
        endDate: m.endDate || undefined,
        prescribingClinician: m.prescribingClinician || undefined,
        active: m.active,
      })),
      history: history.map((h) => ({
        id: h.id,
        date: h.date,
        title: h.title,
        category: h.category,
        provider: h.provider,
        summary: h.summary,
        status: h.status || undefined,
      })),
      testResults: testResults.map((t) => ({
        id: t.id,
        date: t.date,
        testName: t.testName,
        value: t.value,
        unit: t.unit || undefined,
        referenceRange: t.referenceRange,
        status: t.status,
        notes: t.notes,
        relatedAssetId: t.relatedAssetId || undefined,
      })),
    });
    } catch (err) {
      next(err);
    }
  });

  router.get('/timeline', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const caller = req.user!;
    const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : undefined;
    const access = await resolveHealthRecordAccess(store, caller, memberId, req.ip);
    if (!access.allowed) {
      res.status(403).json({ ok: false, error: access.reason || 'Access denied.' });
      return;
    }

    const uid = access.targetUserId;
    const [allergies, medications, history, testResults, documents, assessments] = await Promise.all([
      store.getAllergies(uid),
      store.getMedications(uid),
      store.getMedicalHistory(uid),
      store.getTestResults(uid),
      store.getDocuments(uid),
      store.getAssessments(uid),
    ]);

    const events: Array<{
      id: string;
      sourceId: string;
      eventType:
        | 'history'
        | 'document'
        | 'document-analysis'
        | 'medication'
        | 'allergy'
        | 'lab'
        | 'symptom-check';
      categoryLabel: string;
      dateISO: string;
      timestamp: string;
      title: string;
      subtitle: string;
      summary: string;
      details: Record<string, unknown>;
    }> = [];

    for (const h of history) {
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

    for (const m of medications) {
      const createdAtIso = toIsoTimestamp(m.createdAt);
      const dateISO = m.startDate || createdAtIso.slice(0, 10);
      events.push({
        id: `tl-med-${m.id}`,
        sourceId: m.id,
        eventType: 'medication',
        categoryLabel: 'Medication',
        dateISO,
        timestamp: m.startDate ? `${m.startDate}T10:00:00.000Z` : createdAtIso,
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

    for (const a of allergies) {
      events.push({
        id: `tl-alg-${a.id}`,
        sourceId: a.id,
        eventType: 'allergy',
        categoryLabel: 'Allergy',
        dateISO: a.recordedDate,
        timestamp: `${a.recordedDate}T09:00:00.000Z`,
        title: `Allergy: ${a.allergen}`,
        subtitle: `Severity: ${a.severity}`,
        summary: a.reaction ? `Reaction: ${a.reaction}` : 'Recorded sensitivity (reaction not specified).',
        details: {
          allergen: a.allergen,
          severity: a.severity,
          reaction: a.reaction || 'Not specified',
          recordedDate: a.recordedDate,
        },
      });
    }

    for (const lab of testResults) {
      events.push({
        id: `tl-lab-${lab.id}`,
        sourceId: lab.id,
        eventType: 'lab',
        categoryLabel: 'Lab Result',
        dateISO: lab.date,
        timestamp: `${lab.date}T11:00:00.000Z`,
        title: `${lab.testName}${lab.value ? `: ${lab.value}${lab.unit ? ` ${lab.unit}` : ''}` : ''}`,
        subtitle: `${lab.status}${lab.referenceRange ? ` · Ref ${lab.referenceRange}` : ''}`,
        summary: lab.notes || 'Laboratory test summary recorded.',
        details: {
          value: lab.value ? `${lab.value}${lab.unit ? ` ${lab.unit}` : ''}` : 'Not specified',
          referenceRange: lab.referenceRange || 'Not provided',
          status: lab.status,
          notes: lab.notes || 'No notes recorded.',
        },
      });
    }

    for (const doc of documents) {
      const docCreatedIso = toIsoTimestamp(doc.createdAt);
      const dateISO = docCreatedIso.slice(0, 10);
      events.push({
        id: `tl-doc-${doc.id}`,
        sourceId: doc.id,
        eventType: 'document',
        categoryLabel: 'Medical Document',
        dateISO,
        timestamp: docCreatedIso,
        title: doc.originalName,
        subtitle: `${doc.documentType} · ${Math.max(1, Math.round(doc.sizeBytes / 1024))} KB`,
        summary:
          doc.extractedInfo && typeof doc.extractedInfo.extractedText === 'string' && doc.extractedInfo.extractedText.trim()
            ? doc.extractedInfo.extractedText.trim().slice(0, 220)
            : 'Uploaded medical document stored privately.',
        details: {
          documentType: doc.documentType,
          mimeType: doc.mimeType,
          ocrProvider: doc.extractedInfo?.provider || 'Not run',
          ocrExcerpt:
            typeof doc.extractedInfo?.extractedText === 'string'
              ? doc.extractedInfo.extractedText.slice(0, 500)
              : 'No text extracted yet.',
        },
      });

      if (doc.aiAnalysis && typeof doc.aiAnalysis.readableSummary === 'string') {
        const analyzedAt = toIsoTimestamp(
          typeof doc.aiAnalysis.analyzedAt === 'string' || doc.aiAnalysis.analyzedAt instanceof Date
            ? doc.aiAnalysis.analyzedAt
            : docCreatedIso
        );
        events.push({
          id: `tl-docai-${doc.id}`,
          sourceId: doc.id,
          eventType: 'document-analysis',
          categoryLabel: 'AI Document Insight',
          dateISO: analyzedAt.slice(0, 10),
          timestamp: analyzedAt,
          title: `AI Summary: ${doc.originalName}`,
          subtitle: `${String(doc.aiAnalysis.documentType || doc.documentType)} · Readability: ${String(
            doc.aiAnalysis.readabilityStatus || 'reviewed'
          )}`,
          summary: String(doc.aiAnalysis.readableSummary),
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

    for (const asm of assessments) {
      const asmCreatedIso = toIsoTimestamp(asm.createdAt);
      events.push({
        id: `tl-asm-${asm.id}`,
        sourceId: asm.id,
        eventType: 'symptom-check',
        categoryLabel: 'Symptom Check-In',
        dateISO: asmCreatedIso.slice(0, 10),
        timestamp: asmCreatedIso,
        title: asm.reportedSymptoms.slice(0, 80),
        subtitle: `Guidance urgency: ${asm.urgencyLevel}`,
        summary: asm.outcome,
        details: {
          urgencyLevel: asm.urgencyLevel,
          safetyWarnings: asm.safetyWarnings,
          recommendations: asm.recommendations,
        },
      });
    }

    const categoryFilter = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const searchQuery = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const sortDir = req.query.sort === 'oldest' ? 'oldest' : 'newest';

    const filtered = events
      .filter((ev) => (categoryFilter === 'all' ? true : ev.eventType === categoryFilter))
      .filter((ev) => {
        if (!searchQuery) return true;
        return (
          ev.title.toLowerCase().includes(searchQuery) ||
          ev.subtitle.toLowerCase().includes(searchQuery) ||
          ev.summary.toLowerCase().includes(searchQuery) ||
          ev.categoryLabel.toLowerCase().includes(searchQuery)
        );
      })
      .sort((a, b) =>
        sortDir === 'oldest'
          ? a.dateISO.localeCompare(b.dateISO) || a.timestamp.localeCompare(b.timestamp)
          : b.dateISO.localeCompare(a.dateISO) || b.timestamp.localeCompare(a.timestamp)
      );

    res.json({ ok: true, events: filtered });
  }));

  // --- Allergies CRUD ---
  router.post('/allergies', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const allergen = typeof req.body?.allergen === 'string' ? req.body.allergen.trim() : '';
    const reaction = typeof req.body?.reaction === 'string' ? req.body.reaction.trim() : '';
    const severity = normalizeSeverity(req.body?.severity);
    const recordedDate = normalizeDateIso(req.body?.recordedDate);

    if (!allergen) {
      res.status(400).json({ ok: false, error: 'Allergen name is required.' });
      return;
    }

    const id = newId('alg');
    const now = new Date().toISOString();
    await store.addAllergy({
      id,
      userId: user.id,
      allergen: allergen.slice(0, 120),
      reaction: reaction.slice(0, 300),
      severity,
      recordedDate,
      createdAt: now,
    });

    res.status(201).json({
      ok: true,
      allergy: { id, allergen: allergen.slice(0, 120), reaction: reaction.slice(0, 300), severity, recordedDate },
    });
  }));

  const updateAllergyHandler = asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const allergen =
      typeof req.body?.allergen === 'string' && req.body.allergen.trim()
        ? req.body.allergen.trim().slice(0, 120)
        : undefined;
    const reaction =
      typeof req.body?.reaction === 'string' ? req.body.reaction.trim().slice(0, 300) : undefined;
    const severity = req.body?.severity !== undefined ? normalizeSeverity(req.body.severity) : undefined;
    const recordedDate =
      typeof req.body?.recordedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.recordedDate)
        ? req.body.recordedDate
        : undefined;

    if (req.body?.allergen !== undefined && !allergen) {
      res.status(400).json({ ok: false, error: 'Allergen name cannot be empty.' });
      return;
    }

    const updated = await store.updateAllergy(id, user.id, {
      allergen,
      reaction,
      severity,
      recordedDate,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Allergy record not found.' });
      return;
    }
    res.json({
      ok: true,
      allergy: {
        id: updated.id,
        allergen: updated.allergen,
        reaction: updated.reaction,
        severity: updated.severity,
        recordedDate: updated.recordedDate,
      },
    });
  });
  router.put('/allergies/:id', updateAllergyHandler);
  router.patch('/allergies/:id', updateAllergyHandler);

  router.delete('/allergies/:id', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const deleted = await store.deleteAllergy(id, user.id);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Allergy record not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  // --- Medications CRUD ---
  router.post('/medications', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const dosage = typeof req.body?.dosage === 'string' ? req.body.dosage.trim() : '';
    const schedule = typeof req.body?.schedule === 'string' ? req.body.schedule.trim() : '';
    const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose.trim() : '';
    const startDate = cleanOptionalDate(req.body?.startDate);
    const endDate = cleanOptionalDate(req.body?.endDate);
    const prescribingClinician =
      typeof req.body?.prescribingClinician === 'string' && req.body.prescribingClinician.trim()
        ? req.body.prescribingClinician.trim().slice(0, 120)
        : null;
    const active = req.body?.active === undefined ? true : Boolean(req.body.active);

    if (!name) {
      res.status(400).json({ ok: false, error: 'Medication name is required.' });
      return;
    }

    const id = newId('med');
    const now = new Date().toISOString();
    const record = {
      id,
      userId: user.id,
      name: name.slice(0, 120),
      dosage: dosage.slice(0, 80),
      schedule: schedule.slice(0, 120),
      purpose: purpose.slice(0, 200),
      startDate,
      endDate,
      prescribingClinician,
      active,
      createdAt: now,
    };
    await store.addMedication(record);

    res.status(201).json({
      ok: true,
      medication: {
        id,
        name: record.name,
        dosage: record.dosage,
        schedule: record.schedule,
        purpose: record.purpose,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        prescribingClinician: prescribingClinician || undefined,
        active,
      },
    });
  }));

  const updateMedicationHandler = asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim().slice(0, 120)
        : undefined;
    if (req.body?.name !== undefined && !name) {
      res.status(400).json({ ok: false, error: 'Medication name cannot be empty.' });
      return;
    }

    const patch = {
      name,
      dosage: typeof req.body?.dosage === 'string' ? req.body.dosage.trim().slice(0, 80) : undefined,
      schedule: typeof req.body?.schedule === 'string' ? req.body.schedule.trim().slice(0, 120) : undefined,
      purpose: typeof req.body?.purpose === 'string' ? req.body.purpose.trim().slice(0, 200) : undefined,
      startDate: req.body?.startDate !== undefined ? cleanOptionalDate(req.body.startDate) : undefined,
      endDate: req.body?.endDate !== undefined ? cleanOptionalDate(req.body.endDate) : undefined,
      prescribingClinician:
        req.body?.prescribingClinician !== undefined
          ? typeof req.body.prescribingClinician === 'string' && req.body.prescribingClinician.trim()
            ? req.body.prescribingClinician.trim().slice(0, 120)
            : null
          : undefined,
      active: typeof req.body?.active === 'boolean' ? req.body.active : undefined,
    };

    const updated = await store.updateMedication(id, user.id, patch);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Medication record not found.' });
      return;
    }

    res.json({
      ok: true,
      medication: {
        id: updated.id,
        name: updated.name,
        dosage: updated.dosage,
        schedule: updated.schedule,
        purpose: updated.purpose,
        startDate: updated.startDate || undefined,
        endDate: updated.endDate || undefined,
        prescribingClinician: updated.prescribingClinician || undefined,
        active: updated.active,
      },
    });
  });
  router.put('/medications/:id', updateMedicationHandler);
  router.patch('/medications/:id', updateMedicationHandler);

  router.patch('/medications/:id/toggle', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const updated = await store.toggleMedication(id, user.id);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Medication record not found.' });
      return;
    }
    res.json({ ok: true, id, active: updated.active });
  }));

  router.delete('/medications/:id', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const deleted = await store.deleteMedication(id, user.id);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Medication record not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  // --- Personal Medical History & Health Records CRUD ---
  router.post('/history', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    const status =
      typeof req.body?.status === 'string' && req.body.status.trim()
        ? req.body.status.trim().slice(0, 60)
        : null;
    const date = normalizeDateIso(req.body?.date);
    const category = normalizeHistoryCategory(req.body?.category);

    if (!title) {
      res.status(400).json({ ok: false, error: 'Record title is required.' });
      return;
    }

    const id = newId('hist');
    await store.addMedicalHistory({
      id,
      userId: user.id,
      date,
      title: title.slice(0, 160),
      category,
      provider: provider.slice(0, 120),
      summary: summary.slice(0, 1200),
      status,
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      ok: true,
      item: {
        id,
        date,
        title: title.slice(0, 160),
        category,
        provider: provider.slice(0, 120),
        summary: summary.slice(0, 1200),
        status: status || undefined,
      },
    });
  }));

  const updateHistoryHandler = asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 160)
        : undefined;
    if (req.body?.title !== undefined && !title) {
      res.status(400).json({ ok: false, error: 'Record title cannot be empty.' });
      return;
    }

    const updated = await store.updateMedicalHistory(id, user.id, {
      title,
      category: req.body?.category !== undefined ? normalizeHistoryCategory(req.body.category) : undefined,
      date:
        typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
          ? req.body.date
          : undefined,
      provider: typeof req.body?.provider === 'string' ? req.body.provider.trim().slice(0, 120) : undefined,
      summary: typeof req.body?.summary === 'string' ? req.body.summary.trim().slice(0, 1200) : undefined,
      status:
        req.body?.status !== undefined
          ? typeof req.body.status === 'string' && req.body.status.trim()
            ? req.body.status.trim().slice(0, 60)
            : null
          : undefined,
    });

    if (!updated) {
      res.status(404).json({ ok: false, error: 'Health record not found.' });
      return;
    }

    res.json({
      ok: true,
      item: {
        id: updated.id,
        date: updated.date,
        title: updated.title,
        category: updated.category,
        provider: updated.provider,
        summary: updated.summary,
        status: updated.status || undefined,
      },
    });
  });
  router.put('/history/:id', updateHistoryHandler);
  router.patch('/history/:id', updateHistoryHandler);

  router.delete('/history/:id', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const deleted = await store.deleteMedicalHistory(id, user.id);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Health record not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  // --- Lab & Test Results CRUD ---
  router.post('/labs', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const testName = typeof req.body?.testName === 'string' ? req.body.testName.trim() : '';
    const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
    const unit =
      typeof req.body?.unit === 'string' && req.body.unit.trim() ? req.body.unit.trim().slice(0, 40) : null;
    const referenceRange =
      typeof req.body?.referenceRange === 'string' ? req.body.referenceRange.trim() : '';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const date = normalizeDateIso(req.body?.date);
    const status = normalizeTestStatus(req.body?.status);

    if (!testName) {
      res.status(400).json({ ok: false, error: 'Test name is required.' });
      return;
    }

    const id = newId('lab');
    await store.addTestResult({
      id,
      userId: user.id,
      date,
      testName: testName.slice(0, 140),
      value: value.slice(0, 80),
      unit,
      referenceRange: referenceRange.slice(0, 100),
      status,
      notes: notes.slice(0, 800),
      relatedAssetId: 'red_blood_cell_illustration',
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      ok: true,
      testResult: {
        id,
        date,
        testName: testName.slice(0, 140),
        value: value.slice(0, 80),
        unit: unit || undefined,
        referenceRange: referenceRange.slice(0, 100),
        status,
        notes: notes.slice(0, 800),
        relatedAssetId: 'red_blood_cell_illustration',
      },
    });
  }));

  const updateLabHandler = asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const testName =
      typeof req.body?.testName === 'string' && req.body.testName.trim()
        ? req.body.testName.trim().slice(0, 140)
        : undefined;
    if (req.body?.testName !== undefined && !testName) {
      res.status(400).json({ ok: false, error: 'Test name cannot be empty.' });
      return;
    }

    const updated = await store.updateTestResult(id, user.id, {
      testName,
      date:
        typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
          ? req.body.date
          : undefined,
      value: typeof req.body?.value === 'string' ? req.body.value.trim().slice(0, 80) : undefined,
      unit:
        req.body?.unit !== undefined
          ? typeof req.body.unit === 'string' && req.body.unit.trim()
            ? req.body.unit.trim().slice(0, 40)
            : null
          : undefined,
      referenceRange:
        typeof req.body?.referenceRange === 'string'
          ? req.body.referenceRange.trim().slice(0, 100)
          : undefined,
      status: req.body?.status !== undefined ? normalizeTestStatus(req.body.status) : undefined,
      notes: typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 800) : undefined,
    });

    if (!updated) {
      res.status(404).json({ ok: false, error: 'Test result not found.' });
      return;
    }

    res.json({
      ok: true,
      testResult: {
        id: updated.id,
        date: updated.date,
        testName: updated.testName,
        value: updated.value,
        unit: updated.unit || undefined,
        referenceRange: updated.referenceRange,
        status: updated.status,
        notes: updated.notes,
        relatedAssetId: updated.relatedAssetId || undefined,
      },
    });
  });
  router.put('/labs/:id', updateLabHandler);
  router.patch('/labs/:id', updateLabHandler);

  router.delete('/labs/:id', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const deleted = await store.deleteTestResult(id, user.id);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Test result not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  router.get('/export-summary', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const sub = await store.getSubscription(user.id);
    if (!isSubscriptionActive(user, sub)) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'health_export_premium_required',
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({
        ok: false,
        code: 'PREMIUM_REQUIRED',
        error: 'Exporting a portable clinician health summary requires an active Vitecare Premium subscription.',
      });
      return;
    }

    const [allergies, medications, history, testResults, documents] = await Promise.all([
      store.getAllergies(user.id),
      store.getMedications(user.id),
      store.getMedicalHistory(user.id),
      store.getTestResults(user.id),
      store.getDocuments(user.id),
    ]);

    await logSecurityEvent(store, {
      userId: user.id,
      eventType: 'health_summary_exported',
      outcome: 'allowed',
      ipAddress: req.ip,
    });

    res.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      patient: {
        name: user.name,
        email: user.email,
        age: user.age,
        bloodType: user.bloodType,
        heightCm: user.heightCm,
        weightKg: user.weightKg,
        emergencyContactName: user.emergencyContactName,
        emergencyContactPhone: user.emergencyContactPhone,
        planTier: user.planTier,
      },
      summary: {
        allergies: allergies.map((a) => ({
          allergen: a.allergen,
          reaction: a.reaction,
          severity: a.severity,
          recordedDate: a.recordedDate,
        })),
        medications: medications.map((m) => ({
          name: m.name,
          dosage: m.dosage,
          schedule: m.schedule,
          purpose: m.purpose,
          active: m.active,
        })),
        medicalHistory: history.map((h) => ({
          date: h.date,
          title: h.title,
          category: h.category,
          provider: h.provider,
          summary: h.summary,
          status: h.status || null,
        })),
        testResults: testResults.map((t) => ({
          date: t.date,
          testName: t.testName,
          value: t.value,
          unit: t.unit || null,
          referenceRange: t.referenceRange,
          status: t.status,
        })),
        documentsCount: documents.length,
        documentTitles: documents.map((d) => ({
          originalName: d.originalName,
          documentType: d.documentType,
          createdAt: d.createdAt,
        })),
      },
    });
  }));

  return router;
}
