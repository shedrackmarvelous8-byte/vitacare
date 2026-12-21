import { Router, type NextFunction, type Response } from 'express';
import type { VitecareStore, StoredDocument, StoredMessage } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  runClinicalTriage,
  runClinicalTriageStream,
  transcribeAudioBuffer,
  SUPPORTED_AUDIO_MIME_TYPES,
  type ClinicalTriageOutput,
  type MultimodalAttachmentPart,
} from '../services/aiService.ts';
import { retrieveMedicalEvidence, type MedicalEvidenceBundle } from '../services/medicalApis.ts';
import {
  classifyUserIntent,
  extractMedicationQuery,
  mapNhsSlug,
  mapWhoTopic,
  type AssistantIntent,
} from '../utils/assistantIntent.ts';
import {
  selectRelevantHealthContext,
  type SelectiveHealthContextResult,
} from '../utils/healthContextSelector.ts';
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
const CHAT_EVIDENCE_BUDGET_MS = 2200;

interface CompletedTurnPayload {
  ok: true;
  title: string;
  assessmentId?: string;
  deduplicated?: boolean;
  personalContextUsed: boolean;
  usedContextLabels: string[];
  sources: MedicalEvidenceBundle['sources'];
  retrievalNotes: string[];
  messages: ReturnType<typeof serializeMessage>[];
}

interface AttachmentPayload {
  id?: string;
  documentId?: string;
  name?: string;
  kind?: string;
  sizeLabel?: string;
  mimeType?: string;
}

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

function formatDocContextSnippet(doc: StoredDocument, prefix?: string): string {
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
  if (!combined) return '';
  const label = prefix ? `${prefix}${doc.originalName}` : doc.originalName;
  return `[${label}]: ${combined.slice(0, 1500)}`;
}

async function persistCompletedTurn(params: {
  store: VitecareStore;
  userId: string;
  convId: string;
  convTitle: string;
  convCategory: string;
  priorMessageCount: number;
  finalContent: string;
  category: string;
  attachments: AttachmentPayload[];
  clientMessageId?: string;
  aiResult: ClinicalTriageOutput;
  selectiveContext: SelectiveHealthContextResult;
  medicalEvidence: MedicalEvidenceBundle;
}): Promise<CompletedTurnPayload> {
  const {
    store,
    userId,
    convId,
    convTitle,
    convCategory,
    priorMessageCount,
    finalContent,
    category,
    attachments,
    clientMessageId,
    aiResult,
    selectiveContext,
    medicalEvidence,
  } = params;

  const nowUser = new Date().toISOString();
  const nowAssistant = new Date(Date.now() + 2).toISOString();
  const userMsgId = newId('msg');
  const assistantMsgId = newId('msg');

  const userMsgRecord: StoredMessage = {
    id: userMsgId,
    conversationId: convId,
    userId,
    role: 'user',
    content: finalContent,
    category,
    attachments: attachments.length > 0 ? attachments : null,
    metadata: clientMessageId ? { clientMessageId } : null,
    createdAt: nowUser,
  };

  let assessmentId: string | null = null;
  let assessmentPromise: Promise<void> | null = null;
  if (
    aiResult.messageType === 'symptom-guidance' ||
    aiResult.messageType === 'emergency'
  ) {
    assessmentId = newId('asm');
    const urgencyForTable =
      aiResult.urgencyLevel === 'none' ? 'routine-visit' : aiResult.urgencyLevel;
    assessmentPromise = store.addAssessment({
      id: assessmentId,
      userId,
      conversationId: convId,
      reportedSymptoms: finalContent,
      followUpAnswers: [],
      riskFactors: {
        contextEnabled: selectiveContext.enabled,
        usedContextLabels: selectiveContext.usedContextLabels,
      },
      outcome: aiResult.reply,
      urgencyLevel: urgencyForTable,
      safetyWarnings: aiResult.safetyWarning ? [aiResult.safetyWarning] : [],
      recommendations: aiResult.recommendations,
      followUpInfo: aiResult.followUpQuestions.join(' | '),
      aiProvider: aiResult.aiProvider,
      createdAt: nowAssistant,
    });
  }

  const assistantMsgRecord: StoredMessage = {
    id: assistantMsgId,
    conversationId: convId,
    userId,
    role: 'assistant',
    content: aiResult.reply,
    category: aiResult.messageType === 'chat' ? convCategory : aiResult.category,
    followUpQuestions:
      aiResult.followUpQuestions.length > 0 ? aiResult.followUpQuestions : null,
    safetyWarning: aiResult.safetyWarning || null,
    recommendations:
      aiResult.recommendations.length > 0 ? aiResult.recommendations : null,
    relatedAssetId: aiResult.relatedAssetId || null,
    assessmentId,
    metadata: {
      messageType: aiResult.messageType,
      urgencyLevel: aiResult.urgencyLevel,
      sources: medicalEvidence.sources,
      medicineInfo: medicalEvidence.medicineInfo || undefined,
      usedContextLabels: selectiveContext.usedContextLabels,
      aiProvider: aiResult.aiProvider,
      suggestGuidedCheckIn: aiResult.suggestGuidedCheckIn || undefined,
    },
    createdAt: nowAssistant,
  };

  const newTitle =
    priorMessageCount === 0
      ? finalContent.length > 42
        ? `${finalContent.slice(0, 42)}…`
        : finalContent
      : convTitle;

  const updatedCategory =
    aiResult.messageType === 'chat'
      ? convCategory || 'General Health'
      : aiResult.category || convCategory || 'General Health';

  // ai_messages.assessment_id has no FK constraint on symptom_assessments, so all 4 writes execute safely in parallel.
  const writeTasks: Promise<unknown>[] = [
    store.addMessage(userMsgRecord),
    store.addMessage(assistantMsgRecord),
    store.updateConversation(convId, userId, newTitle, updatedCategory, nowAssistant),
  ];
  if (assessmentPromise) {
    writeTasks.push(assessmentPromise);
  }
  await Promise.all(writeTasks);

  return {
    ok: true,
    title: newTitle,
    assessmentId: assessmentId || undefined,
    personalContextUsed: selectiveContext.enabled,
    usedContextLabels: selectiveContext.usedContextLabels,
    sources: medicalEvidence.sources,
    retrievalNotes: medicalEvidence.retrievalNotes,
    messages: [serializeMessage(userMsgRecord), serializeMessage(assistantMsgRecord)],
  };
}

interface PreparedTurnOk {
  ok: true;
  deduplicated?: CompletedTurnPayload;
  conv: NonNullable<Awaited<ReturnType<VitecareStore['getConversation']>>>;
  priorMessages: StoredMessage[];
  finalContent: string;
  category: string;
  attachments: AttachmentPayload[];
  clientMessageId?: string;
  intent: AssistantIntent;
  selectiveContext: SelectiveHealthContextResult;
  medicalEvidence: MedicalEvidenceBundle;
  ocrSnippets: string[];
  multimodalAttachments: MultimodalAttachmentPart[];
}

interface PreparedTurnErr {
  ok: false;
  status: number;
  error: string;
}

async function prepareAssistantTurn(
  store: VitecareStore,
  req: AuthenticatedRequest
): Promise<PreparedTurnOk | PreparedTurnErr> {
  const user = req.user!;
  const convId = String(req.params.id || '');

  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  const requestedCategory =
    typeof req.body?.category === 'string' && req.body.category.trim()
      ? req.body.category.trim().slice(0, 80)
      : '';
  const clientMessageId =
    typeof req.body?.clientMessageId === 'string' && req.body.clientMessageId.trim()
      ? req.body.clientMessageId.trim().slice(0, 80)
      : undefined;
  const attachments = Array.isArray(req.body?.attachments)
    ? (req.body.attachments as AttachmentPayload[])
    : [];

  if (!content && attachments.length === 0) {
    return { ok: false, status: 400, error: 'Message content or attachment is required.' };
  }
  if (content.length > 6000) {
    return { ok: false, status: 400, error: 'Message is too long (maximum 6,000 characters).' };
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
    return {
      ok: false,
      status: 403,
      error: 'Symptom guidance consent must be enabled in Privacy Settings before sending messages.',
    };
  }

  const finalContent = content || `Attached ${attachments.length} file(s) for review.`;
  const intent = classifyUserIntent(finalContent, attachments.length > 0);
  const userContextConsent = user.consents.sharePersonalHealthContext !== false;
  const allowContextForMessage =
    intent !== 'greeting' &&
    userContextConsent &&
    req.body?.usePersonalHealthContext !== false;

  // Determine external medical API queries up front so they run concurrently with DB reads.
  const medicationQuery =
    intent === 'medicine-lookup' ||
    intent === 'symptom' ||
    intent === 'medical-info' ||
    intent === 'reproductive-health'
      ? extractMedicationQuery(finalContent)
      : null;
  const nhsSlug =
    intent === 'medical-info' || intent === 'symptom' ? mapNhsSlug(finalContent) : null;
  const whoTopic = intent === 'medical-info' ? mapWhoTopic(finalContent) : null;

  const shouldFetchEvidence =
    intent !== 'greeting' &&
    intent !== 'emergency' &&
    Boolean(medicationQuery || nhsSlug || whoTopic);

  const attachedDocIds = attachments
    .slice(0, 3)
    .map((att) => att.documentId)
    .filter((id): id is string => Boolean(id));

  const emptyEvidence: MedicalEvidenceBundle = {
    sources: [],
    medicineInfo: null,
    evidencePromptBlock: '',
    retrievalNotes: [],
  };

  // Single parallel wave eliminates the former sequential waterfall before Gemini starts.
  const [
    conv,
    settings,
    priorMessages,
    fetchedDocs,
    healthRows,
    medicalEvidence,
  ] = await Promise.all([
    store.getConversation(convId, user.id),
    store.getSystemSettings(),
    store.getConversationMessages(convId, user.id),
    attachedDocIds.length > 0
      ? Promise.all(attachedDocIds.map((docId) => store.getDocumentById(docId)))
      : Promise.resolve([]),
    allowContextForMessage
      ? Promise.all([
          store.getAllergies(user.id),
          store.getMedications(user.id),
          store.getMedicalHistory(user.id),
          store.getTestResults(user.id),
          store.getDocuments(user.id),
          store.getAssessments(user.id),
        ])
      : Promise.resolve([[], [], [], [], [], []] as [
          Awaited<ReturnType<typeof store.getAllergies>>,
          Awaited<ReturnType<typeof store.getMedications>>,
          Awaited<ReturnType<typeof store.getMedicalHistory>>,
          Awaited<ReturnType<typeof store.getTestResults>>,
          Awaited<ReturnType<typeof store.getDocuments>>,
          Awaited<ReturnType<typeof store.getAssessments>>,
        ]),
    shouldFetchEvidence
      ? retrieveMedicalEvidence({
          medicationQuery,
          nhsSlug,
          whoTopic,
          maxWaitMs: CHAT_EVIDENCE_BUDGET_MS,
        })
      : Promise.resolve(emptyEvidence),
  ]);

  if (!conv) {
    return { ok: false, status: 404, error: 'Conversation not found.' };
  }
  if (!settings.aiAssistantEnabled) {
    return {
      ok: false,
      status: 503,
      error: 'The Vitecare AI Health Assistant is temporarily paused for maintenance by an administrator.',
    };
  }

  const category = requestedCategory || conv.category || 'General Health';

  // Duplicate-submission guard via clientMessageId (already persisted)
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
        return {
          ok: true,
          deduplicated: {
            ok: true,
            deduplicated: true,
            title: conv.title,
            personalContextUsed: allowContextForMessage,
            usedContextLabels: [],
            sources: [],
            retrievalNotes: [],
            messages: [serializeMessage(existingUser), serializeMessage(existingAssistant)],
          },
          conv,
          priorMessages,
          finalContent,
          category,
          attachments,
          clientMessageId,
          intent,
          selectiveContext: {
            enabled: false,
            allergies: [],
            medications: [],
            relevantHistory: [],
            relevantLabs: [],
            relevantDocuments: [],
            recentAssessments: [],
            usedContextLabels: [],
          },
          medicalEvidence: emptyEvidence,
          ocrSnippets: [],
          multimodalAttachments: [],
        };
      }
    }
  }

  const ocrSnippets: string[] = [];
  const multimodalAttachments: MultimodalAttachmentPart[] = [];
  const ownedDocs = fetchedDocs.filter((d): d is StoredDocument => Boolean(d && d.userId === user.id));

  const inlineDocs = ownedDocs
    .filter((doc) => doc.mimeType.startsWith('image/') || doc.mimeType === 'application/pdf')
    .slice(0, 2);

  const inlineBytesList =
    inlineDocs.length > 0
      ? await Promise.all(inlineDocs.map((doc) => readStoredDocBytes(doc)))
      : [];

  for (const doc of ownedDocs) {
    const snippet = formatDocContextSnippet(doc);
    if (snippet) ocrSnippets.push(snippet);
  }
  inlineDocs.forEach((doc, idx) => {
    const bytes = inlineBytesList[idx];
    if (bytes && bytes.length > 0 && bytes.length <= MAX_CHAT_INLINE_DOC_BYTES) {
      multimodalAttachments.push({
        mimeType: doc.mimeType,
        base64Data: bytes.toString('base64'),
        filename: doc.originalName,
      });
    }
  });

  // Follow-up reference to a recently attached document in this thread
  if (
    ocrSnippets.length === 0 &&
    /\b(document|report|lab|test|result|pdf|image|photo|prescription|scan)\b/i.test(finalContent)
  ) {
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
        const snippet = formatDocContextSnippet(doc, 'Earlier attachment — ');
        if (snippet) ocrSnippets.push(snippet);
      }
    }
  }

  const [allergies, medications, history, testResults, documents, assessments] = healthRows;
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

  return {
    ok: true,
    conv,
    priorMessages,
    finalContent,
    category,
    attachments,
    clientMessageId,
    intent,
    selectiveContext,
    medicalEvidence,
    ocrSnippets,
    multimodalAttachments,
  };
}

function writeSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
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

  // Deduplicates concurrent duplicate submissions carrying the same userId:convId:clientMessageId
  const inFlightTurns = new Map<string, Promise<CompletedTurnPayload | { ok: false; status: number; error: string; retryable?: boolean }>>();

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

  router.post('/conversations/:id/messages/stream', messageRateLimit, asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const convId = String(req.params.id || '');
    const bodyClientMessageId =
      typeof req.body?.clientMessageId === 'string' && req.body.clientMessageId.trim()
        ? req.body.clientMessageId.trim().slice(0, 80)
        : undefined;
    const dedupKey = bodyClientMessageId ? `${user.id}:${convId}:${bodyClientMessageId}` : null;

    if (dedupKey && inFlightTurns.has(dedupKey)) {
      const existingResult = await inFlightTurns.get(dedupKey)!;
      if (!existingResult.ok) {
        const err = existingResult as { ok: false; status: number; error: string; retryable?: boolean };
        res.status(err.status).json(err);
        return;
      }
      res.json({ ...existingResult, deduplicated: true });
      return;
    }

    const prepared = await prepareAssistantTurn(store, req);
    if (!prepared.ok) {
      const errRes = prepared as PreparedTurnErr;
      res.status(errRes.status).json({ ok: false, error: errRes.error });
      return;
    }

    if (prepared.deduplicated) {
      res.json(prepared.deduplicated);
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    req.on('close', onClose);

    writeSseEvent(res, 'start', {
      intent: prepared.intent,
      urgencyLevel: prepared.intent === 'emergency' ? 'emergency' : undefined,
      messageType:
        prepared.intent === 'emergency'
          ? 'emergency'
          : prepared.intent === 'symptom'
            ? 'symptom-guidance'
            : prepared.intent === 'medicine-lookup'
              ? 'medicine-info'
              : undefined,
    });

    const turnPromise = (async () => {
      const aiResult = await runClinicalTriageStream(
        {
          userMessage: prepared.finalContent,
          category: prepared.category,
          intent: prepared.intent,
          patientContext: {
            age: user.age,
            bloodType: user.bloodType,
            allergies: prepared.selectiveContext.allergies.map((a) => ({
              allergen: a.allergen,
              severity: a.severity,
            })),
            medications: prepared.selectiveContext.medications.map((m) => ({
              name: m.name,
              dosage: m.dosage,
            })),
          },
          selectiveContext: prepared.selectiveContext,
          historyMessages: prepared.priorMessages.map((m) => ({ role: m.role, content: m.content })),
          attachmentOcrContext: prepared.ocrSnippets.length > 0 ? prepared.ocrSnippets.join('\n') : undefined,
          multimodalAttachments:
            prepared.multimodalAttachments.length > 0 ? prepared.multimodalAttachments : undefined,
          medicalEvidenceBlock: prepared.medicalEvidence.evidencePromptBlock || undefined,
          retrievalNotes:
            prepared.medicalEvidence.retrievalNotes.length > 0
              ? prepared.medicalEvidence.retrievalNotes
              : undefined,
        },
        {
          signal: abortController.signal,
          onTextDelta: (delta) => {
            writeSseEvent(res, 'delta', { text: delta });
          },
        }
      );

      if (!aiResult.ok) {
        const errorRes = aiResult as { ok: false; status: number; error: string; retryable?: boolean };
        return {
          ok: false as const,
          status: errorRes.status,
          error: errorRes.error,
          retryable:
            typeof errorRes.retryable === 'boolean'
              ? errorRes.retryable
              : errorRes.status >= 500 || errorRes.status === 429,
        };
      }

      return persistCompletedTurn({
        store,
        userId: user.id,
        convId,
        convTitle: prepared.conv.title,
        convCategory: prepared.conv.category,
        priorMessageCount: prepared.priorMessages.length,
        finalContent: prepared.finalContent,
        category: prepared.category,
        attachments: prepared.attachments,
        clientMessageId: prepared.clientMessageId,
        aiResult: aiResult.result,
        selectiveContext: prepared.selectiveContext,
        medicalEvidence: prepared.medicalEvidence,
      });
    })();

    if (dedupKey) {
      inFlightTurns.set(dedupKey, turnPromise);
    }

    try {
      const outcome = await turnPromise;
      if (!outcome.ok) {
        const errOutcome = outcome as { ok: false; status: number; error: string; retryable?: boolean };
        writeSseEvent(res, 'error', {
          status: errOutcome.status,
          error: errOutcome.error,
          retryable: errOutcome.retryable,
        });
      } else {
        writeSseEvent(res, 'complete', outcome);
      }
    } finally {
      req.off('close', onClose);
      if (dedupKey && inFlightTurns.get(dedupKey) === turnPromise) {
        inFlightTurns.delete(dedupKey);
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  }));

  router.post('/conversations/:id/messages', messageRateLimit, asyncRoute(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const convId = String(req.params.id || '');
    const bodyClientMessageId =
      typeof req.body?.clientMessageId === 'string' && req.body.clientMessageId.trim()
        ? req.body.clientMessageId.trim().slice(0, 80)
        : undefined;
    const dedupKey = bodyClientMessageId ? `${user.id}:${convId}:${bodyClientMessageId}` : null;

    if (dedupKey && inFlightTurns.has(dedupKey)) {
      const existingResult = await inFlightTurns.get(dedupKey)!;
      if (!existingResult.ok) {
        const err = existingResult as { ok: false; status: number; error: string; retryable?: boolean };
        res.status(err.status).json(err);
        return;
      }
      res.status(200).json({ ...existingResult, deduplicated: true });
      return;
    }

    const prepared = await prepareAssistantTurn(store, req);
    if (!prepared.ok) {
      const errRes = prepared as PreparedTurnErr;
      res.status(errRes.status).json({ ok: false, error: errRes.error });
      return;
    }

    if (prepared.deduplicated) {
      res.json(prepared.deduplicated);
      return;
    }

    const turnPromise = (async () => {
      const aiResult = await runClinicalTriage({
        userMessage: prepared.finalContent,
        category: prepared.category,
        intent: prepared.intent,
        patientContext: {
          age: user.age,
          bloodType: user.bloodType,
          allergies: prepared.selectiveContext.allergies.map((a) => ({
            allergen: a.allergen,
            severity: a.severity,
          })),
          medications: prepared.selectiveContext.medications.map((m) => ({
            name: m.name,
            dosage: m.dosage,
          })),
        },
        selectiveContext: prepared.selectiveContext,
        historyMessages: prepared.priorMessages.map((m) => ({ role: m.role, content: m.content })),
        attachmentOcrContext: prepared.ocrSnippets.length > 0 ? prepared.ocrSnippets.join('\n') : undefined,
        multimodalAttachments:
          prepared.multimodalAttachments.length > 0 ? prepared.multimodalAttachments : undefined,
        medicalEvidenceBlock: prepared.medicalEvidence.evidencePromptBlock || undefined,
        retrievalNotes:
          prepared.medicalEvidence.retrievalNotes.length > 0
            ? prepared.medicalEvidence.retrievalNotes
            : undefined,
      });

      if (!aiResult.ok) {
        const errorRes = aiResult as { ok: false; status: number; error: string; retryable?: boolean };
        return {
          ok: false as const,
          status: errorRes.status,
          error: errorRes.error,
          retryable:
            typeof errorRes.retryable === 'boolean'
              ? errorRes.retryable
              : errorRes.status >= 500 || errorRes.status === 429,
        };
      }

      return persistCompletedTurn({
        store,
        userId: user.id,
        convId,
        convTitle: prepared.conv.title,
        convCategory: prepared.conv.category,
        priorMessageCount: prepared.priorMessages.length,
        finalContent: prepared.finalContent,
        category: prepared.category,
        attachments: prepared.attachments,
        clientMessageId: prepared.clientMessageId,
        aiResult: aiResult.result,
        selectiveContext: prepared.selectiveContext,
        medicalEvidence: prepared.medicalEvidence,
      });
    })();

    if (dedupKey) {
      inFlightTurns.set(dedupKey, turnPromise);
    }

    try {
      const outcome = await turnPromise;
      if (!outcome.ok) {
        const errOutcome = outcome as { ok: false; status: number; error: string; retryable?: boolean };
        res.status(errOutcome.status).json({
          ok: false,
          error: errOutcome.error,
          retryable: errOutcome.retryable,
        });
        return;
      }
      res.status(201).json(outcome);
    } finally {
      if (dedupKey && inFlightTurns.get(dedupKey) === turnPromise) {
        inFlightTurns.delete(dedupKey);
      }
    }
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
