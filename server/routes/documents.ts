import path from 'node:path';
import { Router } from 'express';
import type { StoredDocument, StoredDocumentType, VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  deleteFromCloudinary,
  isCloudinaryConfigured,
  uploadToCloudinary,
} from '../services/cloudinaryService.ts';
import { extractDocumentText, isGoogleVisionConfigured } from '../services/visionService.ts';
import { analyzeMedicalDocument } from '../services/aiService.ts';
import { newId, sha256Hex } from '../utils/crypto.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import { isSubscriptionActive } from '../utils/entitlements.ts';

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

const VALID_DOCUMENT_TYPES = new Set<StoredDocumentType>([
  'lab-report',
  'blood-test',
  'exam-report',
  'prescription',
  'discharge-summary',
  'imaging',
  'symptom-photo',
  'other',
]);

function normalizeDocumentType(raw: unknown): StoredDocumentType {
  if (typeof raw === 'string' && VALID_DOCUMENT_TYPES.has(raw as StoredDocumentType)) {
    return raw as StoredDocumentType;
  }
  return 'other';
}

function sanitizeOriginalFilename(raw: string): string {
  const base = path.basename(raw || 'medical_document');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned || 'medical_document';
}

function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length === 0) return false;
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'text/plain') {
    return !buffer.includes(0x00);
  }
  return false;
}

async function resolveDocumentBytes(doc: StoredDocument): Promise<Buffer | null> {
  if (doc.previewDataBase64) {
    return Buffer.from(doc.previewDataBase64, 'base64');
  }
  if (doc.cloudinarySecureUrl) {
    try {
      const fetched = await fetch(doc.cloudinarySecureUrl, { signal: AbortSignal.timeout(10000) });
      if (fetched.ok) {
        return Buffer.from(await fetched.arrayBuffer());
      }
    } catch {
      return null;
    }
  }
  return null;
}

function serializeDocumentDto(d: StoredDocument) {
  return {
    id: d.id,
    originalName: d.originalName,
    storageProvider: d.storageProvider,
    cloudinaryPublicId: d.cloudinaryPublicId || undefined,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    checksum: d.checksum,
    documentType: d.documentType,
    extractedInfo: d.extractedInfo || null,
    aiAnalysis: d.aiAnalysis || null,
    accessScope: d.accessScope,
    createdAt: d.createdAt,
    downloadUrl: `/api/documents/${d.id}/download`,
  };
}

export function createDocumentsRouter(store: VitecareStore): Router {
  const router = Router();
  router.use(requireAuth(store));

  router.get('/', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const docs = await store.getDocuments(user.id);

    res.json({
      ok: true,
      cloudinaryConfigured: isCloudinaryConfigured(),
      visionConfigured: isGoogleVisionConfigured(),
      documents: docs.map(serializeDocumentDto),
    });
  }));

  router.post('/', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    try {
      const user = req.user!;
      const rawFilename =
        typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      const mimeType =
        typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
      const base64Data =
        typeof req.body?.base64Data === 'string' ? req.body.base64Data.trim() : '';
      const documentType = normalizeDocumentType(req.body?.documentType);

      if (!rawFilename || !mimeType || !base64Data) {
        res.status(400).json({
          ok: false,
          error: 'Filename, mimeType, and base64Data are required.',
        });
        return;
      }

      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        await logSecurityEvent(store, {
          userId: user.id,
          eventType: 'document_upload_rejected_mime',
          outcome: 'denied',
          ipAddress: req.ip,
          details: { mimeType },
        });
        res.status(400).json({
          ok: false,
          error: 'Unsupported file type. Allowed formats: PDF, PNG, JPEG, WEBP, or plain text.',
        });
        return;
      }

      const cleanedB64 = base64Data.replace(/^data:[^;]+;base64,/i, '');
      const buffer = Buffer.from(cleanedB64, 'base64');

      if (buffer.length === 0 || buffer.length > MAX_DOCUMENT_BYTES) {
        res.status(413).json({
          ok: false,
          error: 'File must be between 1 byte and 5 MB.',
        });
        return;
      }

      if (!verifyMagicBytes(buffer, mimeType)) {
        await logSecurityEvent(store, {
          userId: user.id,
          eventType: 'document_upload_rejected_magic_bytes',
          outcome: 'denied',
          ipAddress: req.ip,
          details: { mimeType },
        });
        res.status(400).json({
          ok: false,
          error: 'File contents do not match the declared file type.',
        });
        return;
      }

      const checksum = sha256Hex(buffer);
      const duplicate = await store.getDocumentByChecksum(user.id, checksum);

      if (duplicate) {
        res.status(200).json({
          ok: true,
          deduplicated: true,
          document: serializeDocumentDto(duplicate),
        });
        return;
      }

      const docId = newId('doc');
      const safeOriginal = sanitizeOriginalFilename(rawFilename);
      const now = new Date().toISOString();

      // Upload to Cloudinary (authenticated private delivery)
      const cloudRes = await uploadToCloudinary({
        buffer,
        filename: safeOriginal,
        mimeType,
        userId: user.id,
        docId,
      });

      if (!cloudRes.ok && cloudRes.configured) {
        res.status(502).json({ ok: false, error: (cloudRes as { error: string }).error });
        return;
      }

      // Run Google Cloud Vision OCR (or plain text extraction for .txt)
      const ocrResult = await extractDocumentText({ buffer, mimeType });
      const extractedInfo = {
        provider: ocrResult.provider,
        configured: ocrResult.configured,
        extractedText: ocrResult.extractedText,
        notes: ocrResult.notes,
        extractedAt: now,
      };

      const storageProvider = cloudRes.ok ? 'cloudinary' : 'cloudinary-pending';
      const storedRecord: StoredDocument = {
        id: docId,
        userId: user.id,
        originalName: safeOriginal,
        storageProvider,
        cloudinaryPublicId: cloudRes.ok ? cloudRes.publicId : null,
        cloudinarySecureUrl: cloudRes.ok ? cloudRes.secureUrl : null,
        mimeType,
        sizeBytes: buffer.length,
        checksum,
        documentType,
        extractedInfo,
        aiAnalysis: null,
        accessScope: 'owner-only',
        // Retain inline base64 only when Cloudinary env vars are not yet configured
        previewDataBase64: cloudRes.ok ? null : buffer.toString('base64'),
        createdAt: now,
      };

      await store.addDocument(storedRecord);

      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'document_uploaded',
        resourceType: 'medical_document',
        resourceId: docId,
        outcome: 'allowed',
        ipAddress: req.ip,
        details: { storageProvider, ocrProvider: ocrResult.provider },
      });

      res.status(201).json({
        ok: true,
        deduplicated: false,
        cloudinaryConfigured: isCloudinaryConfigured(),
        visionConfigured: isGoogleVisionConfigured(),
        document: serializeDocumentDto(storedRecord),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to upload medical document.';
      res.status(500).json({ ok: false, error: msg });
    }
  }));

  router.post('/:id/ocr', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const doc = await store.getDocumentById(id);

    if (!doc) {
      res.status(404).json({ ok: false, error: 'Document not found.' });
      return;
    }
    if (doc.userId !== user.id) {
      res.status(403).json({ ok: false, error: 'Access denied.' });
      return;
    }

    const buffer = await resolveDocumentBytes(doc);
    if (!buffer) {
      res.status(404).json({ ok: false, error: 'Document bytes unavailable for OCR extraction.' });
      return;
    }

    const ocrResult = await extractDocumentText({ buffer, mimeType: doc.mimeType });
    const extractedInfo = {
      provider: ocrResult.provider,
      configured: ocrResult.configured,
      extractedText: ocrResult.extractedText,
      notes: ocrResult.notes,
      extractedAt: new Date().toISOString(),
    };

    await store.updateDocumentOcr(id, user.id, extractedInfo);
    res.json({ ok: true, extractedInfo });
  }));

  router.post('/:id/analyze', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const doc = await store.getDocumentById(id);

    if (!doc) {
      res.status(404).json({ ok: false, error: 'Document not found.' });
      return;
    }
    if (doc.userId !== user.id) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'document_unauthorized_analyze',
        resourceType: 'medical_document',
        resourceId: id,
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({ ok: false, error: 'Access denied.' });
      return;
    }

    if (!doc.aiAnalysis) {
      const [settings, sub, allDocs] = await Promise.all([
        store.getSystemSettings(),
        store.getSubscription(user.id),
        store.getDocuments(user.id),
      ]);
      const analyzedCount = allDocs.filter((d) => Boolean(d.aiAnalysis)).length;
      if (!isSubscriptionActive(user, sub) && analyzedCount >= settings.freeDocumentAnalysisLimit) {
        await logSecurityEvent(store, {
          userId: user.id,
          eventType: 'document_analysis_quota_exceeded',
          resourceType: 'medical_document',
          resourceId: id,
          outcome: 'denied',
          ipAddress: req.ip,
          details: { analyzedCount, limit: settings.freeDocumentAnalysisLimit },
        });
        res.status(403).json({
          ok: false,
          code: 'PREMIUM_REQUIRED',
          error: `You have reached the Free plan limit of ${settings.freeDocumentAnalysisLimit} AI document analyses. Upgrade to Vitecare Premium for unlimited document insights.`,
        });
        return;
      }
    }

    const buffer = await resolveDocumentBytes(doc);
    let extractedInfo = doc.extractedInfo || null;
    let ocrText =
      extractedInfo && typeof extractedInfo.extractedText === 'string'
        ? extractedInfo.extractedText
        : '';

    if (!ocrText && buffer) {
      const ocrResult = await extractDocumentText({ buffer, mimeType: doc.mimeType });
      extractedInfo = {
        provider: ocrResult.provider,
        configured: ocrResult.configured,
        extractedText: ocrResult.extractedText,
        notes: ocrResult.notes,
        extractedAt: new Date().toISOString(),
      };
      ocrText = ocrResult.extractedText;
      await store.updateDocumentOcr(id, user.id, extractedInfo);
    }

    const analysisResult = await analyzeMedicalDocument({
      filename: doc.originalName,
      documentType: doc.documentType,
      mimeType: doc.mimeType,
      extractedOcrText: ocrText,
      fileBuffer: buffer,
    });

    if (!analysisResult.ok) {
      const errRes = analysisResult as { ok: false; status: number; error: string };
      res.status(errRes.status).json({ ok: false, error: errRes.error, extractedInfo });
      return;
    }

    const analysisRecord = analysisResult.analysis as unknown as Record<string, unknown>;
    await store.updateDocumentAnalysis(id, user.id, analysisRecord);

    await logSecurityEvent(store, {
      userId: user.id,
      eventType: 'document_ai_analyzed',
      resourceType: 'medical_document',
      resourceId: id,
      outcome: 'allowed',
      ipAddress: req.ip,
      details: { readabilityStatus: analysisResult.analysis.readabilityStatus },
    });

    res.json({
      ok: true,
      extractedInfo,
      aiAnalysis: analysisResult.analysis,
    });
  }));

  router.get('/:id/download', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const row = await store.getDocumentById(id);

    if (!row) {
      res.status(404).json({ ok: false, error: 'Document not found.' });
      return;
    }

    if (row.userId !== user.id) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'document_unauthorized_download',
        resourceType: 'medical_document',
        resourceId: id,
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({ ok: false, error: 'Access denied.' });
      return;
    }

    // Authenticated server-proxied file delivery (never redirects to raw third-party URLs)
    const buffer = await resolveDocumentBytes(row);
    if (!buffer) {
      res.status(404).json({ ok: false, error: 'Stored file bytes unavailable.' });
      return;
    }

    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${sanitizeOriginalFilename(row.originalName)}"`
    );
    res.send(buffer);
  }));

  router.delete('/:id', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const id = String(req.params.id || '');
    const row = await store.getDocumentById(id);

    if (!row || row.userId !== user.id) {
      res.status(404).json({ ok: false, error: 'Document not found.' });
      return;
    }

    if (row.cloudinaryPublicId) {
      await deleteFromCloudinary(row.cloudinaryPublicId);
    }

    await store.deleteDocument(id, user.id);
    res.json({ ok: true });
  }));

  return router;
}
