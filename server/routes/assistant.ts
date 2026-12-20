import { Router, type NextFunction, type Response } from 'express';
import type { VitecareStore, StoredDocument, StoredMessage } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  runClinicalTriage,
  transcribeAudioBuffer,
  SUPPORTED_AUDIO_MIME_TYPES,
  type MultimodalAttachmentPart,
} from '../services/aiService.ts';
import { retrieveMedicalEvidence } from '../services/medicalApis.ts';
import { discoverNearbyCareFacilities } from '../services/careDiscoveryService.ts';
import {
  classifyUserIntent,
  extractMedicationQuery,
  mapNhsSlug,
  mapWhoTopic,
} from '../utils/assistantIntent.ts';
import { selectRelevantHealthContext } from '../utils/healthContextSelector.ts';
import { newId } from '../utils/crypto.ts';
import { logSecurityEvent } from '../utils/audit.ts';

function asyncRoute(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB decoded
const MAX_CHAT_INLINE_DOC_BYTES = 3 * 1024 * 1024; // 3 MB per multimodal chat file

function formatTimeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function serializeMessage(m: StoredMessage) {
  const meta = (m.metadata && typeof m.metadata === 'object' ? m.metadata : {}) as Record<
    string,
    unknown
  >;
  return {
    id: m.id,
    role: m.role,
    timestamp: formatTimeLabel(m.createdAt),
    content: m.content,
    category: m.category || undefined,
    attachments: m.attachments || undefined,
    followUpQuestions: m.followUpQuestions || undefined,
    safetyWarning: m.safetyWarning || undefined,
    recommendations: m.recommendations || undefined,
    relatedAssetId: m.relatedAssetId || undefined,
    messageType: typeof meta.messageType === 'string' ? meta.messageType : undefined,
    urgencyLevel: typeof meta.urgencyLevel === 'string' ? meta.urgencyLevel : undefined,
    sources: Array.isArray(meta.sources) ? meta.sources : undefined,
    medicineInfo: meta.medicineInfo && typeof meta.medicineInfo === 'object' ? meta.medicineInfo : undefined,
    usedContextLabels: Array.isArray(meta.usedContextLabels) ? meta.usedContextLabels : undefined,
    aiProvider: typeof meta.aiProvider === 'string' ? meta.aiProvider : undefined,
    suggestGuidedCheckIn: Boolean(meta.suggestGuidedCheckIn) || undefined,
    clientMessageId: typeof meta.clientMessageId === 'string' ? meta.clientMessageId : undefined,
  };
}

async function readStoredDocBytes(doc: StoredDocument): Promise<Buffer | null> {
  if (doc.previewDataBase64) {
    return Buffer.from(doc.previewDataBase64, 'base64');
  }
  if (doc.cloudinarySecureUrl) {
    try {
      const resp = await fetch(doc.cloudinarySecureUrl, { signal: AbortSignal.timeout(8000) });
      if (resp.ok) {
        return Buffer.from(await resp.arrayBuffer());
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function createAssistantRouter(store: VitecareStore): Router {
  const router = Router();
  router.use(requireAuth(store));

  const messageRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'assistant-msg',
  });

  const transcribeRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    keyPrefix: 'assistant-audio',
  });

  router.get('/conversations', asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const convs = await store.getConversations(user.id);

    const conversations = await Promise.all(
      convs.map(async (c) => {
        const msgs = await store.getConversationMessages(c.id, user.id);
        return {
          id: c.id,
          title: c.title,
          category: c.category,
          updatedAt: new Date(c.updatedAt).toLocaleDateString([], {
            month: 'short',
            day: 'numeric',
          }),
          messages: msgs.map(serializeMessage),
        };
      })
    );

    res.json({ ok: true, conversations });
  }));

  router.post('/conversations', asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const category =
      typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim().slice(0, 80)
        : 'General Health';
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 120)
        : category === 'General Health'
          ? 'New Conversation'
          : `${category} Check-In`;

    const id = newId('conv');
    const now = new Date().toISOString();
    await store.createConversation({
      id,
      userId: user.id,
      title,
      category,
      updatedAt: now,
      createdAt: now,
    });

    res.status(201).json({
      ok: true,
      conversation: { id, title, category, updatedAt: 'Just now', messages: [] },
    });
  }));

  router.delete('/conversations/:id', asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const convId = String(req.params.id || '');
    const deleted = await store.deleteConversation(convId, user.id);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Conversation not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  router.post('/transcribe', transcribeRateLimit, asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    if (!user.consents.symptomProcessing) {
      res.status(403).json({
        ok: false,
        error: 'Symptom guidance consent must be enabled in Privacy Settings to transcribe audio.',
      });
      return;
    }

    const filename =
      typeof req.body?.filename === 'string' && req.body.filename.trim()
        ? req.body.filename.trim().slice(0, 120)
        : 'voice-recording';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : '';
    const baseMime = rawMime.split(';')[0].trim().toLowerCase();
    const rawData = typeof req.body?.base64Data === 'string' ? req.body.base64Data.trim() : '';

    if (!rawData) {
      res.status(400).json({ ok: false, error: 'Audio data is required.' });
      return;
    }

    if (!SUPPORTED_AUDIO_MIME_TYPES.has(baseMime)) {
      res.status(415).json({
        ok: false,
        error: `Unsupported audio format "${baseMime || 'unknown'}". Supported formats: MP3, WAV, WebM, OGG, M4A.`,
      });
      return;
    }

    const base64Payload = rawData.includes(',') ? rawData.split(',')[1] || '' : rawData;
    const buffer = Buffer.from(base64Payload, 'base64');
    if (buffer.length === 0) {
      res.status(400).json({ ok: false, error: 'Audio file appears to be empty.' });
      return;
    }
    if (buffer.length > MAX_AUDIO_BYTES) {
      res.status(413).json({
        ok: false,
        error: 'Audio recording exceeds the 10 MB limit. Please upload a shorter clip.',
      });
      return;
    }

    const transcribed = await transcribeAudioBuffer({
      base64Data: base64Payload,
      mimeType: baseMime,
      filename,
    });

    if (!transcribed.ok) {
      const errRes = transcribed as { ok: false; status: number; error: string };
      res.status(errRes.status).json({ ok: false, error: errRes.error });
      return;
    }

    res.json({
      ok: true,
      transcript: transcribed.transcript,
      aiProvider: transcribed.aiProvider,
    });
  }));

  router.post('/conversations/:id/messages', messageRateLimit, asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const convId = String(req.params.id || '');
    const conv = await store.getConversation(convId, user.id);

    if (!conv) {
      res.status(404).json({ ok: false, error: 'Conversation not found.' });
      return;
    }

    const settings = await store.getSystemSettings();
    if (!settings.aiAssistantEnabled) {
      res.status(503).json({
        ok: false,
        error: 'The Vitecare AI Health Assistant is temporarily paused for maintenance by an administrator.',
      });
      return;
    }

    if (!user.consents.symptomProcessing) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'ai_symptom_processing_without_consent',
        resourceType: 'conversation',
        resourceId: convId,
        outcome: 'denied',
        ipAddress: req.ip,
      });
      res.status(403).json({
        ok: false,
        error: 'Symptom guidance consent must be enabled in Privacy Settings before sending messages.',
      });
      return;
    }

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    const category =
      typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim().slice(0, 80)
        : conv.category || 'General Health';
    const clientMessageId =
      typeof req.body?.clientMessageId === 'string' && req.body.clientMessageId.trim()
        ? req.body.clientMessageId.trim().slice(0, 80)
        : undefined;
    const attachments = Array.isArray(req.body?.attachments)
      ? (req.body.attachments as Array<{
          id?: string;
          documentId?: string;
          name?: string;
          kind?: string;
          sizeLabel?: string;
          mimeType?: string;
        }>)
      : [];

    if (!content && attachments.length === 0) {
      res.status(400).json({ ok: false, error: 'Message content or attachment is required.' });
      return;
    }

    if (content.length > 6000) {
      res.status(400).json({ ok: false, error: 'Message is too long (maximum 6,000 characters).' });
      return;
    }

    const priorMessages = await store.getConversationMessages(convId, user.id);

    // Duplicate-submission guard via clientMessageId
    if (clientMessageId) {
      const existingUserIdx = priorMessages.findIndex(
        (m) =>
          m.role === 'user' &&
          m.metadata &&
          typeof m.metadata === 'object' &&
          (m.metadata as Record<string, unknown>).clientMessageId === clientMessageId
      );
      if (existingUserIdx >= 0) {
        const existingUser = priorMessages[existingUserIdx];
        const existingAssistant = priorMessages
          .slice(existingUserIdx + 1)
          .find((m) => m.role === 'assistant');
        if (existingAssistant) {
          res.json({
            ok: true,
            deduplicated: true,
            title: conv.title,
            messages: [serializeMessage(existingUser), serializeMessage(existingAssistant)],
          });
          return;
        }
      }
    }

    const finalContent =
      content || `Attached ${attachments.length} file(s) for review.`;

    // Collect OCR, AI summary, and optional inline multimodal bytes from attached documents owned by the caller
    const ocrSnippets: string[] = [];
    const multimodalAttachments: MultimodalAttachmentPart[] = [];
    for (const att of attachments.slice(0, 3)) {
      if (att.documentId) {
        const doc = await store.getDocumentById(att.documentId);
        if (doc && doc.userId === user.id) {
          const ocrText =
            doc.extractedInfo && typeof doc.extractedInfo.extractedText === 'string'
              ? doc.extractedInfo.extractedText.trim()
              : '';
          const analysisText =
            doc.aiAnalysis && typeof doc.aiAnalysis.readableSummary === 'string'
              ? doc.aiAnalysis.readableSummary.trim()
              : '';
          const combined = [
            analysisText ? `AI document summary: ${analysisText}` : '',
            ocrText ? `Extracted text: ${ocrText}` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          if (combined) {
            ocrSnippets.push(`[${doc.originalName}]: ${combined.slice(0, 1500)}`);
          }

          if (
            multimodalAttachments.length < 2 &&
            (doc.mimeType.startsWith('image/') || doc.mimeType === 'application/pdf')
          ) {
            const bytes = await readStoredDocBytes(doc);
            if (bytes && bytes.length > 0 && bytes.length <= MAX_CHAT_INLINE_DOC_BYTES) {
              multimodalAttachments.push({
                mimeType: doc.mimeType,
                base64Data: bytes.toString('base64'),
                filename: doc.originalName,
              });
            }
          }
        }
      }
    }

    // If user asks a follow-up question about a recently uploaded document in this thread, include its OCR context
    if (ocrSnippets.length === 0 && /\b(document|report|lab|test|result|pdf|image|photo|prescription|scan)\b/i.test(finalContent)) {
      const recentDocId = [...priorMessages]
        .reverse()
        .flatMap((m) =>
          Array.isArray(m.attachments)
            ? (m.attachments as Array<{ documentId?: string }>)
            : []
        )
        .find((a) => typeof a?.documentId === 'string')?.documentId;
      if (recentDocId) {
        const doc = await store.getDocumentById(recentDocId);
        if (doc && doc.userId === user.id) {
          const ocrText =
            doc.extractedInfo && typeof doc.extractedInfo.extractedText === 'string'
              ? doc.extractedInfo.extractedText.trim()
              : '';
          const analysisText =
            doc.aiAnalysis && typeof doc.aiAnalysis.readableSummary === 'string'
              ? doc.aiAnalysis.readableSummary.trim()
              : '';
          const combined = [
            analysisText ? `AI document summary: ${analysisText}` : '',
            ocrText ? `Extracted text: ${ocrText}` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          if (combined) {
            ocrSnippets.push(`[Earlier attachment — ${doc.originalName}]: ${combined.slice(0, 1500)}`);
          }
        }
      }
    }

    const intent = classifyUserIntent(finalContent, attachments.length > 0);

    const [allergies, medications, history, testResults, documents, assessments] =
      intent === 'greeting'
        ? [[], [], [], [], [], []]
        : await Promise.all([
            store.getAllergies(user.id),
            store.getMedications(user.id),
            store.getMedicalHistory(user.id),
            store.getTestResults(user.id),
            store.getDocuments(user.id),
            store.getAssessments(user.id),
          ]);

    const userContextConsent = user.consents.sharePersonalHealthContext !== false;
    const allowContextForMessage =
      intent !== 'greeting' &&
      userContextConsent &&
      req.body?.usePersonalHealthContext !== false;

    const selectiveContext = selectRelevantHealthContext({
      query: finalContent,
      category,
      consentGranted: allowContextForMessage,
      age: user.age,
      bloodType: user.bloodType,
      allergies,
      medications,
      history,
      testResults,
      documents,
      assessments,
    });

    // Retrieve external medical evidence when relevant (including named medicines on reproductive-health queries)
    let medicalEvidence: Awaited<ReturnType<typeof retrieveMedicalEvidence>> = {
      sources: [],
      medicineInfo: null,
      evidencePromptBlock: '',
      retrievalNotes: [],
    };
    if (intent !== 'greeting' && intent !== 'emergency') {
      const medicationQuery =
        intent === 'medicine-lookup' ||
        intent === 'symptom' ||
        intent === 'medical-info' ||
        intent === 'reproductive-health'
          ? extractMedicationQuery(finalContent)
          : null;
      const nhsSlug =
        intent === 'medical-info' || intent === 'symptom' ? mapNhsSlug(finalContent) : null;
      const whoTopic =
        intent === 'medical-info' ? mapWhoTopic(finalContent) : null;

      if (medicationQuery || nhsSlug || whoTopic) {
        medicalEvidence = await retrieveMedicalEvidence({
          medicationQuery,
          nhsSlug,
          whoTopic,
        });
      }
    }

    const aiResult = await runClinicalTriage({
      userMessage: finalContent,
      category,
      intent,
      patientContext: {
        age: user.age,
        bloodType: user.bloodType,
        allergies: selectiveContext.allergies.map((a) => ({
          allergen: a.allergen,
          severity: a.severity,
        })),
        medications: selectiveContext.medications.map((m) => ({
          name: m.name,
          dosage: m.dosage,
        })),
      },
      selectiveContext,
      historyMessages: priorMessages.map((m) => ({ role: m.role, content: m.content })),
      attachmentOcrContext: ocrSnippets.length > 0 ? ocrSnippets.join('\n') : undefined,
      multimodalAttachments: multimodalAttachments.length > 0 ? multimodalAttachments : undefined,
      medicalEvidenceBlock: medicalEvidence.evidencePromptBlock || undefined,
      retrievalNotes: medicalEvidence.retrievalNotes.length > 0 ? medicalEvidence.retrievalNotes : undefined,
    });

    if (!aiResult.ok) {
      const errorRes = aiResult as { ok: false; status: number; error: string; retryable?: boolean };
      res.status(errorRes.status).json({
        ok: false,
        error: errorRes.error,
        retryable:
          typeof errorRes.retryable === 'boolean'
            ? errorRes.retryable
            : errorRes.status >= 500 || errorRes.status === 429,
      });
      return;
    }

    const nowUser = new Date().toISOString();
    const nowAssistant = new Date(Date.now() + 2).toISOString();
    const userMsgId = newId('msg');
    const assistantMsgId = newId('msg');

    const userMsgRecord: StoredMessage = {
      id: userMsgId,
      conversationId: convId,
      userId: user.id,
      role: 'user',
      content: finalContent,
      category,
      attachments: attachments.length > 0 ? attachments : null,
      metadata: clientMessageId ? { clientMessageId } : null,
      createdAt: nowUser,
    };
    await store.addMessage(userMsgRecord);

    // Only record structured symptom assessments for actual symptom / emergency guidance
    let assessmentId: string | null = null;
    if (
      aiResult.result.messageType === 'symptom-guidance' ||
      aiResult.result.messageType === 'emergency'
    ) {
      assessmentId = newId('asm');
      const urgencyForTable =
        aiResult.result.urgencyLevel === 'none' ? 'routine-visit' : aiResult.result.urgencyLevel;
      await store.addAssessment({
        id: assessmentId,
        userId: user.id,
        conversationId: convId,
        reportedSymptoms: finalContent,
        followUpAnswers: [],
        riskFactors: {
          contextEnabled: selectiveContext.enabled,
          usedContextLabels: selectiveContext.usedContextLabels,
        },
        outcome: aiResult.result.reply,
        urgencyLevel: urgencyForTable,
        safetyWarnings: aiResult.result.safetyWarning ? [aiResult.result.safetyWarning] : [],
        recommendations: aiResult.result.recommendations,
        followUpInfo: aiResult.result.followUpQuestions.join(' | '),
        aiProvider: aiResult.result.aiProvider,
        createdAt: nowAssistant,
      });
    }

    const assistantMsgRecord: StoredMessage = {
      id: assistantMsgId,
      conversationId: convId,
      userId: user.id,
      role: 'assistant',
      content: aiResult.result.reply,
      category:
        aiResult.result.messageType === 'chat'
          ? conv.category
          : aiResult.result.category,
      followUpQuestions:
        aiResult.result.followUpQuestions.length > 0
          ? aiResult.result.followUpQuestions
          : null,
      safetyWarning: aiResult.result.safetyWarning || null,
      recommendations:
        aiResult.result.recommendations.length > 0
          ? aiResult.result.recommendations
          : null,
      relatedAssetId: aiResult.result.relatedAssetId || null,
      assessmentId,
      metadata: {
        messageType: aiResult.result.messageType,
        urgencyLevel: aiResult.result.urgencyLevel,
        sources: medicalEvidence.sources,
        medicineInfo: medicalEvidence.medicineInfo || undefined,
        usedContextLabels: selectiveContext.usedContextLabels,
        aiProvider: aiResult.result.aiProvider,
        suggestGuidedCheckIn: aiResult.result.suggestGuidedCheckIn || undefined,
      },
      createdAt: nowAssistant,
    };
    await store.addMessage(assistantMsgRecord);

    const newTitle =
      priorMessages.length === 0
        ? finalContent.length > 42
          ? `${finalContent.slice(0, 42)}…`
          : finalContent
        : conv.title;

    const updatedCategory =
      aiResult.result.messageType === 'chat'
        ? conv.category || 'General Health'
        : aiResult.result.category || conv.category || 'General Health';

    await store.updateConversation(convId, user.id, newTitle, updatedCategory, nowAssistant);

    res.status(201).json({
      ok: true,
      title: newTitle,
      assessmentId: assessmentId || undefined,
      personalContextUsed: selectiveContext.enabled,
      usedContextLabels: selectiveContext.usedContextLabels,
      sources: medicalEvidence.sources,
      retrievalNotes: medicalEvidence.retrievalNotes,
      messages: [serializeMessage(userMsgRecord), serializeMessage(assistantMsgRecord)],
    });
  }));

  router.get('/assessments', asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rows = await store.getAssessments(user.id);
    res.json({
      ok: true,
      assessments: rows.map((r) => ({
        id: r.id,
        conversationId: r.conversationId,
        reportedSymptoms: r.reportedSymptoms,
        outcome: r.outcome,
        urgencyLevel: r.urgencyLevel,
        safetyWarnings: r.safetyWarnings,
        recommendations: r.recommendations,
        aiProvider: r.aiProvider,
        createdAt: r.createdAt,
      })),
    });
  }));

  return router;
}
