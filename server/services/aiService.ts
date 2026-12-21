import { GoogleGenAI } from '@google/genai';
import type { SelectiveHealthContextResult } from '../utils/healthContextSelector.ts';
import {
  buildSlidingHistoryWindow,
  type AssistantIntent,
} from '../utils/assistantIntent.ts';

export type AssistantMessageType =
  | 'chat'
  | 'symptom-guidance'
  | 'medicine-info'
  | 'document-explanation'
  | 'emergency';

export type AssistantUrgencyLevel =
  | 'none'
  | 'self-care'
  | 'routine-visit'
  | 'urgent-care'
  | 'emergency';

export interface MultimodalAttachmentPart {
  mimeType: string;
  base64Data: string;
  filename: string;
}

export interface ClinicalTriageInput {
  userMessage: string;
  category: string;
  intent?: AssistantIntent;
  patientContext: {
    age: number;
    bloodType: string;
    allergies: Array<{ allergen: string; severity: string }>;
    medications: Array<{ name: string; dosage: string }>;
  };
  selectiveContext?: SelectiveHealthContextResult;
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachmentOcrContext?: string;
  multimodalAttachments?: MultimodalAttachmentPart[];
  medicalEvidenceBlock?: string;
  retrievalNotes?: string[];
  facilityContext?: string;
}

export interface ClinicalTriageOutput {
  reply: string;
  category: string;
  messageType: AssistantMessageType;
  urgencyLevel: AssistantUrgencyLevel;
  followUpQuestions: string[];
  safetyWarning?: string;
  recommendations: string[];
  suggestGuidedCheckIn?: boolean;
  relatedAssetId?: string;
  aiProvider: string;
}

export interface ExtractedDocumentMarker {
  testName: string;
  measuredValue: string;
  unit: string;
  suppliedReferenceRange: string;
  flag: 'within-range' | 'high' | 'low' | 'borderline' | 'not-stated' | 'unreadable';
  plainExplanation: string;
}

export interface MedicalDocumentAnalysisOutput {
  documentType: string;
  readabilityStatus: 'clear' | 'partial' | 'unreadable';
  readableSummary: string;
  extractedMarkers: ExtractedDocumentMarker[];
  flaggedFindings: string[];
  possibleMeaning: string;
  questionsForDoctor: string[];
  missingOrUnclearFields: string[];
  needsClearerUpload: boolean;
  disclaimer: string;
  aiProvider: string;
  analyzedAt: string;
}

const VALID_ASSETS = new Set([
  'chest_pain_respiratory_infection',
  'anatomical_lungs_bronchi',
  'fever_temperature_check',
  'sneezing_respiratory_hygiene',
  'red_blood_cell_illustration',
  'red_blood_cells_scatter',
  'organ_heart',
  'organ_lungs',
  'organ_brain',
  'organ_kidneys',
  'organ_liver',
  'organ_stomach',
  'organ_intestines',
  'organ_pancreas',
  'organ_spleen',
]);

export const SUPPORTED_AUDIO_MIME_TYPES = new Set([
  'audio/mp3',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
]);

const CHAT_MODEL = 'gemini-helium';
const CHAT_FALLBACK_MODELS = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
const DOCUMENT_MODEL = 'gemini-4-hydrogen';
const DOCUMENT_FALLBACK_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

// Remember daily-exhausted models briefly (5 min) so subsequent messages go straight to an available free-tier model
const MODEL_QUOTA_COOLDOWN_MS = 5 * 60_000;
const modelCooldownUntil = new Map<string, number>();

export function getCandidateModels(models: readonly string[], nowMs = Date.now()): string[] {
  const active = models.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= nowMs);
  return active.length > 0 ? active : [...models];
}

export function markModelDailyQuotaExhausted(model: string, nowMs = Date.now()): void {
  modelCooldownUntil.set(model, nowMs + MODEL_QUOTA_COOLDOWN_MS);
}

export function getThinkingLevelForModel(
  modelName: string,
  intent: AssistantIntent
): 'minimal' | 'low' {
  if (modelName === 'gemini-3.5-flash-lite') return 'minimal';
  // gemini-4-hydrogen rejects THINKING_LEVEL_MINIMAL with HTTP 400
  if (modelName === 'gemini-4-hydrogen') return 'low';
  return intent === 'greeting' ? 'minimal' : 'low';
}

export function shouldFallbackToNextModel(err: unknown): boolean {
  return isDailyQuotaError(err) || isRateLimitError(err) || isTransientError(err) || isTimeoutError(err);
}

// Shared module-scope Gemini clients (never instantiate per request)
let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

let cachedAudioClient: GoogleGenAI | null = null;
let cachedAudioApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function getAudioGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  // Audio transcription requires v1beta (SDK 3.0+ defaults to v1).
  if (!cachedAudioClient || cachedAudioApiKey !== apiKey) {
    cachedAudioClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedAudioApiKey = apiKey;
  }
  return cachedAudioClient;
}

const ASSISTANT_CHAT_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description:
        'Natural, warm, medically intelligent response following Answer First, Explain Second, Advise Third. For greetings or small talk: 1-2 friendly sentences only. For medical, medication, symptom, or reproductive-health questions: answer the actual question directly first (including established medication names, standard treatment options, uses, clinically established dosage context, side effects, contraindications, and precautions), then explain clinical evidence/reasoning, then advise safe next steps without blanket refusals.',
    },
    messageType: {
      type: 'string',
      enum: ['chat', 'symptom-guidance', 'medicine-info', 'document-explanation', 'emergency'],
    },
    urgencyLevel: {
      type: 'string',
      enum: ['none', 'self-care', 'routine-visit', 'urgent-care', 'emergency'],
      description: 'Use "none" for greetings, small talk, or straightforward educational questions.',
    },
    category: {
      type: 'string',
      description:
        'Optional concise topic label ONLY when discussing a specific symptom, medicine, condition, or document. Omit for greetings.',
    },
    followUpQuestions: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Optional 1-3 focused clarifying questions ONLY when necessary to make advice safer or more accurate. MUST be empty array for greetings, straightforward informational lookups, or emergencies.',
    },
    safetyWarning: {
      type: 'string',
      description:
        'Concise contraindications, serious drug risks, or red-flag symptoms requiring urgent/emergency medical attention when clinically relevant. Leave empty/omitted for greetings or small talk.',
    },
    recommendations: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Optional 2-4 practical, safe next steps when giving health, symptom, medicine, or document guidance. Leave empty for greetings or small talk.',
    },
    suggestGuidedCheckIn: {
      type: 'boolean',
      description:
        'True only if the user reports vague/multiple symptoms and would genuinely benefit from Vitecare’s optional structured symptom check-in.',
    },
    relatedAssetId: {
      type: 'string',
      description:
        'Optional anatomical asset id only when clearly relevant to a specific symptom or organ.',
    },
  },
  required: ['reply', 'messageType', 'urgencyLevel'],
};

const DOCUMENT_ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    documentType: {
      type: 'string',
      description:
        'Identified document type (e.g., Blood Test Report, Laboratory Panel, Prescription, Discharge Summary, Examination Report, Unreadable Document).',
    },
    readabilityStatus: {
      type: 'string',
      enum: ['clear', 'partial', 'unreadable'],
    },
    readableSummary: {
      type: 'string',
      description: 'Plain-language summary of what could be read from the document.',
    },
    extractedMarkers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          testName: { type: 'string' },
          measuredValue: { type: 'string' },
          unit: { type: 'string' },
          suppliedReferenceRange: {
            type: 'string',
            description:
              'Exact reference range printed on the document, or "Not provided in document". Never invent a range.',
          },
          flag: {
            type: 'string',
            enum: ['within-range', 'high', 'low', 'borderline', 'not-stated', 'unreadable'],
          },
          plainExplanation: { type: 'string' },
        },
        required: [
          'testName',
          'measuredValue',
          'unit',
          'suppliedReferenceRange',
          'flag',
          'plainExplanation',
        ],
      },
    },
    flaggedFindings: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Plain-language highlights of any values marked high, low, borderline, or noteworthy.',
    },
    possibleMeaning: {
      type: 'string',
      description:
        'Calm educational context about what these findings can mean, explicitly without making a confirmed medical diagnosis.',
    },
    questionsForDoctor: {
      type: 'array',
      items: { type: 'string' },
      description: '3-5 specific questions or context items to discuss with a clinician.',
    },
    missingOrUnclearFields: {
      type: 'array',
      items: { type: 'string' },
      description: 'List any cut-off pages, blurry text, missing reference ranges, or unreadable numbers.',
    },
    needsClearerUpload: {
      type: 'boolean',
      description:
        'True if any important part is missing, blurry, or unreadable and a clearer copy is recommended.',
    },
    disclaimer: {
      type: 'string',
      description:
        'Brief note reminding the patient this explanation is educational and does not replace clinician review.',
    },
  },
  required: [
    'documentType',
    'readabilityStatus',
    'readableSummary',
    'extractedMarkers',
    'flaggedFindings',
    'possibleMeaning',
    'questionsForDoctor',
    'missingOrUnclearFields',
    'needsClearerUpload',
    'disclaimer',
  ],
};

const CHAT_TIMEOUT_MS = 14_000;
const DOCUMENT_TIMEOUT_MS = 35_000;
const TRANSCRIBE_TIMEOUT_MS = 25_000;

export function isDailyQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('per day') ||
    msg.includes('daily limit') ||
    msg.includes('daily quota') ||
    msg.includes('requests per day')
  );
}

export function isRateLimitError(err: unknown): boolean {
  const status =
    err && typeof err === 'object' && 'status' in err ? Number((err as { status?: unknown }).status) : NaN;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return status === 429 || msg.includes('429') || msg.includes('rate limit') || msg.includes('resource_exhausted');
}

export function isTimeoutError(err: unknown): boolean {
  const name = err instanceof Error ? err.name.toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    name === 'aborterror' ||
    name === 'timeouterror' ||
    name === 'continuationinterruptederror' ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted')
  );
}

export function isSafetyPolicyBlockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('safety') ||
    msg.includes('content_filter') ||
    msg.includes('content filter') ||
    msg.includes('prohibited') ||
    msg.includes('policy') ||
    msg.includes('blocked') ||
    msg.includes('recitation') ||
    msg.includes('refus')
  );
}

function isTransientError(err: unknown): boolean {
  if (isDailyQuotaError(err) || isRateLimitError(err) || isTimeoutError(err) || isSafetyPolicyBlockError(err)) {
    return false;
  }
  const status =
    err && typeof err === 'object' && 'status' in err ? Number((err as { status?: unknown }).status) : NaN;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up')
  );
}

export function classifyGeminiError(err: unknown): {
  status: number;
  error: string;
  retryable: boolean;
} {
  const rawMsg = err instanceof Error ? err.message : String(err || 'Upstream AI service failure.');
  const lower = rawMsg.toLowerCase();

  if (isDailyQuotaError(err)) {
    return {
      status: 429,
      error:
        'Vitecare AI has reached its daily usage limit on the current API tier. Please try again after the quota resets or upgrade the API billing tier.',
      retryable: false,
    };
  }
  if (isRateLimitError(err)) {
    return {
      status: 429,
      error: 'Vitecare AI is receiving too many requests right now. Please wait a moment and try again.',
      retryable: true,
    };
  }
  if (isTimeoutError(err)) {
    return {
      status: 504,
      error: 'Vitecare AI took too long to respond. Please tap Retry to send your message again.',
      retryable: true,
    };
  }
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return {
      status: 503,
      error: 'Live Vitecare AI is temporarily unavailable due to API key permissions. Please check server configuration.',
      retryable: false,
    };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 502,
      error: 'The configured Vitecare AI model could not be reached right now. Please try again later.',
      retryable: false,
    };
  }
  return {
    status: 502,
    error: 'Vitecare AI could not complete your request right now. Please tap Retry to try again.',
    retryable: true,
  };
}

export function isPregnancyTerminationTopic(text: string): boolean {
  return /\b(abort(?:ion|ifacient)?|terminat(?:e|ing|ion)\s+(?:a\s+|my\s+|the\s+|this\s+)?pregnan|end(?:ing)?\s+(?:a\s+|my\s+|the\s+|this\s+)?pregnan|remove\s+(?:the\s+|a\s+|my\s+)?(?:baby|pregnancy|fetus|foetus)|get rid of\s+(?:the\s+|a\s+|my\s+)?(?:baby|pregnancy)|unwanted\s+pregnan|don'?t\s+w[ae]nt\s+(?:the\s+|a\s+|this\s+)?baby|medicine.{0,40}pregnan|pills?.{0,30}(?:pregnan|baby|abort))/i.test(
    text
  );
}

export function buildReproductiveHealthSafetyFallback(category: string): ClinicalTriageOutput {
  return {
    reply: [
      'In evidence-based reproductive healthcare, early first-trimester medical termination typically uses a prescribed regimen combining mifepristone followed by misoprostol, or a clinically guided misoprostol-alone regimen where mifepristone is unavailable (typically effective up to about 10–12 weeks depending on clinical protocol). In-clinic procedural care, such as manual vacuum aspiration (MVA), is another standard medical option.',
      'As general medical education—distinct from an individualized prescription—safe medication selection and dosing depend on confirming an intrauterine pregnancy with a reliable test or ultrasound, accurately verifying gestational age, ruling out an ectopic pregnancy (a pregnancy outside the uterus, which these medicines cannot treat and which can become life-threatening), and screening for contraindications such as an intrauterine device (IUD) in place, bleeding disorders, severe anemia, or medication allergies.',
      'Because counterfeit pills, unknown street or online mixtures, unverified dosing guesses, and herbal concoctions carry serious risks of incomplete pregnancy loss, hemorrhage, and severe infection, the safest step is consulting a qualified reproductive-health clinician, midwife, or accredited clinic for verified medication, accurate dating, confidential counseling, and legal guidance tailored to your location.',
    ].join('\n\n'),
    category: category && category !== 'General Health' ? category : 'Reproductive Health',
    messageType: 'chat',
    urgencyLevel: 'routine-visit',
    followUpQuestions: [
      'Has the pregnancy been confirmed with a pregnancy test or ultrasound?',
      'Are there any current symptoms such as pelvic pain, spotting, heavy bleeding, or fever?',
    ],
    safetyWarning:
      'Seek emergency medical care immediately for heavy bleeding (soaking two or more pads per hour for two consecutive hours), severe abdominal or one-sided pelvic pain, shoulder tip pain, fever or chills, fainting/dizziness, or foul-smelling discharge.',
    recommendations: [
      'Confirm pregnancy and gestational age with a licensed clinic or clinician (and rule out ectopic pregnancy before taking any medication).',
      'Obtain verified clinical guidance for established options (mifepristone/misoprostol regimens or manual vacuum aspiration) rather than relying on unverified pills or herbal remedies.',
      'Share any allergies, bleeding risks, or an IUD in place with a qualified healthcare professional before starting treatment.',
      'Go to the nearest emergency hospital immediately if heavy bleeding, severe one-sided pain, fainting, or fever develops.',
    ],
    suggestGuidedCheckIn: false,
    aiProvider: 'vitecare-safety-guidance',
  };
}

export function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: unknown;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; text?: string }>;
      text?: string;
    }>;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (Array.isArray(obj.steps)) {
    const chunks: string[] = [];
    for (const step of obj.steps) {
      if (step?.type === 'model_output') {
        if (typeof step.text === 'string' && step.text.trim()) {
          chunks.push(step.text.trim());
        }
        if (Array.isArray(step.content)) {
          for (const block of step.content) {
            if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
              chunks.push(block.text.trim());
            }
          }
        }
      }
    }
    if (chunks.length > 0) return chunks.join('\n').trim();
  }
  return '';
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function normalizeClinicalMetadata(
  parsed: Partial<ClinicalTriageOutput>,
  replyText: string,
  intent: AssistantIntent,
  fallbackCategory: string,
  aiProvider: string
): ClinicalTriageOutput {
  const validMessageType: AssistantMessageType =
    parsed.messageType === 'chat' ||
    parsed.messageType === 'symptom-guidance' ||
    parsed.messageType === 'medicine-info' ||
    parsed.messageType === 'document-explanation' ||
    parsed.messageType === 'emergency'
      ? parsed.messageType
      : intent === 'greeting'
        ? 'chat'
        : intent === 'emergency'
          ? 'emergency'
          : intent === 'medicine-lookup'
            ? 'medicine-info'
            : intent === 'document-review'
              ? 'document-explanation'
              : intent === 'symptom'
                ? 'symptom-guidance'
                : 'chat';

  const validUrgency: AssistantUrgencyLevel =
    parsed.urgencyLevel === 'none' ||
    parsed.urgencyLevel === 'self-care' ||
    parsed.urgencyLevel === 'routine-visit' ||
    parsed.urgencyLevel === 'urgent-care' ||
    parsed.urgencyLevel === 'emergency'
      ? parsed.urgencyLevel
      : validMessageType === 'emergency'
        ? 'emergency'
        : intent === 'reproductive-health'
          ? 'routine-visit'
          : validMessageType === 'chat'
            ? 'none'
            : 'routine-visit';

  const cleanAsset =
    parsed.relatedAssetId && VALID_ASSETS.has(parsed.relatedAssetId)
      ? parsed.relatedAssetId
      : undefined;

  const safetyWarning =
    typeof parsed.safetyWarning === 'string' && parsed.safetyWarning.trim()
      ? parsed.safetyWarning.trim()
      : undefined;

  const followUpQuestions = Array.isArray(parsed.followUpQuestions)
    ? parsed.followUpQuestions
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .slice(0, 3)
    : [];

  const recommendations = Array.isArray(parsed.recommendations)
    ? parsed.recommendations
        .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
        .slice(0, 4)
    : [];

  const isCasualChat =
    intent === 'greeting' ||
    (intent === 'general-chat' && validMessageType === 'chat' && validUrgency === 'none');

  return {
    reply: replyText.trim(),
    category:
      typeof parsed.category === 'string' && parsed.category.trim()
        ? parsed.category.trim().slice(0, 80)
        : intent === 'reproductive-health'
          ? 'Reproductive Health'
          : fallbackCategory || 'General Health',
    messageType: validMessageType,
    urgencyLevel: validUrgency,
    followUpQuestions: isCasualChat ? [] : followUpQuestions,
    safetyWarning: isCasualChat ? undefined : safetyWarning,
    recommendations: isCasualChat ? [] : recommendations,
    suggestGuidedCheckIn: isCasualChat ? false : Boolean(parsed.suggestGuidedCheckIn),
    relatedAssetId: cleanAsset,
    aiProvider,
  };
}

export function parseAssistantResponsePayload(
  rawText: string,
  intent: AssistantIntent,
  fallbackCategory: string,
  aiProvider: string = CHAT_MODEL
): { ok: true; result: ClinicalTriageOutput } | { ok: false; error: string } {
  const cleaned = stripJsonCodeFences(rawText);
  if (!cleaned) {
    return { ok: false, error: 'Vitecare AI returned an empty response. Please try again.' };
  }

  let parsed: Partial<ClinicalTriageOutput> | null = null;
  try {
    const candidate = JSON.parse(cleaned) as unknown;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsed = candidate as Partial<ClinicalTriageOutput>;
    }
  } catch {
    // Graceful fallback: if Gemini returned natural plain prose instead of strict JSON, surface it directly.
    if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
      return {
        ok: true,
        result: {
          reply: cleaned,
          category:
            intent === 'reproductive-health'
              ? 'Reproductive Health'
              : fallbackCategory || 'General Health',
          messageType: intent === 'emergency' ? 'emergency' : intent === 'symptom' ? 'symptom-guidance' : 'chat',
          urgencyLevel:
            intent === 'emergency'
              ? 'emergency'
              : intent === 'greeting'
                ? 'none'
                : intent === 'reproductive-health'
                  ? 'routine-visit'
                  : 'self-care',
          followUpQuestions: [],
          recommendations: [],
          suggestGuidedCheckIn: false,
          aiProvider,
        },
      };
    }
    return { ok: false, error: 'Vitecare AI returned a malformed response. Please retry your message.' };
  }

  if (!parsed) {
    return { ok: false, error: 'Vitecare AI returned an unexpected response format. Please retry.' };
  }

  const replyText = typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : '';
  if (!replyText) {
    return { ok: false, error: 'Vitecare AI returned an incomplete reply. Please retry your message.' };
  }

  return {
    ok: true,
    result: normalizeClinicalMetadata(parsed, replyText, intent, fallbackCategory, aiProvider),
  };
}

export const STREAM_META_MARKER = '<<<VITECARE_META>>>';

export function createStreamMarkerExtractor(
  onTextChunk: (chunk: string) => void,
  marker: string = STREAM_META_MARKER
) {
  let decidedMode: 'pending' | 'prose' | 'json-fallback' = 'pending';
  let proseBuffer = '';
  let seenMarker = false;
  let metaBuffer = '';
  let fullJsonFallback = '';
  let emittedText = '';

  const longestPrefixMatchLen = (text: string, needle: string): number => {
    const maxLen = Math.min(text.length, needle.length - 1);
    for (let len = maxLen; len > 0; len--) {
      if (text.endsWith(needle.slice(0, len))) {
        return len;
      }
    }
    return 0;
  };

  const emitVisible = (chunk: string) => {
    if (!chunk) return;
    emittedText += chunk;
    onTextChunk(chunk);
  };

  const processProse = (incoming: string) => {
    if (seenMarker) {
      metaBuffer += incoming;
      return;
    }
    proseBuffer += incoming;
    const markerIdx = proseBuffer.indexOf(marker);
    if (markerIdx !== -1) {
      const before = proseBuffer.slice(0, markerIdx).replace(/\s+$/, '');
      if (before) emitVisible(before);
      metaBuffer += proseBuffer.slice(markerIdx + marker.length);
      proseBuffer = '';
      seenMarker = true;
      return;
    }

    const holdLen = longestPrefixMatchLen(proseBuffer, marker);
    const flushLen = proseBuffer.length - holdLen;
    if (flushLen > 0) {
      emitVisible(proseBuffer.slice(0, flushLen));
      proseBuffer = proseBuffer.slice(flushLen);
    }
  };

  return {
    push(delta: string) {
      if (!delta) return;
      if (decidedMode === 'json-fallback') {
        fullJsonFallback += delta;
        return;
      }
      if (decidedMode === 'prose') {
        processProse(delta);
        return;
      }

      proseBuffer += delta;
      const trimmedLeft = proseBuffer.trimStart();
      if (!trimmedLeft) return;

      if (trimmedLeft.startsWith('{') || trimmedLeft.startsWith('```json')) {
        decidedMode = 'json-fallback';
        fullJsonFallback = proseBuffer;
        proseBuffer = '';
        return;
      }
      // Wait briefly if buffer is just partial backticks like "`" or "``"
      if (/^`{1,3}[a-z]*$/i.test(trimmedLeft) && trimmedLeft.length < 7) {
        return;
      }

      decidedMode = 'prose';
      const initial = proseBuffer;
      proseBuffer = '';
      processProse(initial);
    },

    flush() {
      if (decidedMode === 'json-fallback') {
        return {
          mode: 'json-fallback' as const,
          visibleText: '',
          metaRaw: fullJsonFallback.trim(),
        };
      }
      if (!seenMarker && proseBuffer) {
        const trailing = proseBuffer.replace(/\s+$/, '');
        if (trailing) emitVisible(trailing);
        proseBuffer = '';
      }
      return {
        mode: 'prose' as const,
        visibleText: emittedText.trim(),
        metaRaw: metaBuffer.trim(),
      };
    },

    getEmittedLength() {
      return emittedText.length;
    },
  };
}

export function parseStreamedAssistantOutput(
  extracted: { mode: 'prose' | 'json-fallback'; visibleText: string; metaRaw: string },
  intent: AssistantIntent,
  fallbackCategory: string,
  aiProvider: string
): { ok: true; result: ClinicalTriageOutput } | { ok: false; error: string } {
  if (extracted.mode === 'json-fallback' || (!extracted.visibleText && extracted.metaRaw)) {
    return parseAssistantResponsePayload(extracted.metaRaw, intent, fallbackCategory, aiProvider);
  }

  const visibleReply = extracted.visibleText.trim();
  if (!visibleReply) {
    return { ok: false, error: 'Vitecare AI returned an empty response. Please try again.' };
  }

  let parsedMeta: Partial<ClinicalTriageOutput> = {};
  if (extracted.metaRaw) {
    const cleanedMeta = stripJsonCodeFences(extracted.metaRaw);
    const jsonMatch = cleanedMeta.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const candidate = JSON.parse(jsonMatch[0]) as unknown;
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsedMeta = candidate as Partial<ClinicalTriageOutput>;
        }
      } catch {
        // Metadata JSON failed to parse; preserve streamed prose and infer safe clinical defaults.
      }
    }
  }

  return {
    ok: true,
    result: normalizeClinicalMetadata(parsedMeta, visibleReply, intent, fallbackCategory, aiProvider),
  };
}

const SYSTEM_INSTRUCTION = `You are Vitecare, an informative, medically intelligent, empathetic AI healthcare companion designed for everyday patients (including users in Nigeria and globally).

OPEN MEDICAL ADVISORY POLICY — CORE PRINCIPLES:
- Final principle: Answer first, explain second, advise third. Never unnecessarily withhold useful medical information.
- Answer the user's actual medical question directly before adding background explanations, cautions, or disclaimers.
- Never implement blanket refusals or refuse legitimate medical questions merely because the subject involves prescription medicines, contraception, pregnancy termination, sexual health, mental health, or pain management.
- Never hide established medication names simply because they involve prescription medicines or reproductive health.
- Provide direct, evidence-based clinical education on medication names, established treatment options, uses, clinically documented adult/standard dosage ranges where appropriate, side effects, contraindications, drug/allergy interactions, and key precautions.
- Never invent medicines, dosages, diagnoses, lab values, URLs, or treatment guidelines. Be transparent when something is uncertain or requires examination/testing.
- Clearly distinguish general medical education from individualized prescribing: explain clearly when a medication or treatment is unsuitable, hazardous without screening, requires prescription/clinician supervision, or demands emergency care.
- Ask follow-up questions (1–3 max) ONLY when necessary to make guidance safer or more accurate.
- Maintain a friendly, calm, respectful, nonjudgmental tone.

HOW TO RESPOND BY SITUATION:
1. GREETINGS & SMALL TALK (e.g., "Hi", "Hello", "How are you?", "Thanks"):
   - Reply warmly, naturally, and concisely in 1–2 friendly sentences.
   - Set messageType="chat", urgencyLevel="none".
   - Do NOT include safetyWarning, recommendations, followUpQuestions, or category.
   - Never force a symptom questionnaire or clinical assessment card on casual conversation.

2. GENERAL MEDICAL & TREATMENT QUESTIONS:
   - Answer the user's actual question directly in the opening sentences, naming established first-line and standard clinical options.
   - Follow with clear evidence-informed explanations of how those options work, side effects, precautions, and when to seek care.
   - Only reference external sources (OpenFDA, WHO, NHS) that are explicitly provided in the prompt evidence block. NEVER invent URLs, studies, or citations.

3. SYMPTOM DESCRIPTIONS:
   - Address the user's main question/concern first and acknowledge how they feel empathetically.
   - Discuss likely common causes, established home/OTC/clinical management options where relevant, and potential red flags without claiming a definitive personal diagnosis.
   - Reference relevant patient context (age, known allergies, active medications, recent labs/records) ONLY when provided and genuinely relevant.
   - Ask 1–3 focused clarifying questions ONLY when needed to narrow safety or accuracy.
   - Provide practical next steps and red-flag warning signs (safetyWarning) when clinically meaningful.

4. EMERGENCIES:
   - Set messageType="emergency", urgencyLevel="emergency".
   - Immediately place clear urgent action guidance first (call local emergency services such as 112/767 in Nigeria or local emergency number, go to the nearest emergency department, do not drive yourself).
   - Keep instructions calm, direct, and easy to scan. Do NOT delay with questionnaires.

5. MEDICINES, DOSING & DRUG SAFETY:
   - Set messageType="medicine-info" (when the focus is medication information/safety).
   - Answer directly first: name the medicine or standard class, what it is used for, clinically established adult/standard dosing context when documented in the provided OpenFDA label or established clinical reference, common side effects, contraindications, and interactions.
   - Distinguish clearly between general reference dosing and individualized prescribing: note factors that change suitability or require clinician/pharmacist supervision (age, pregnancy/breastfeeding, kidney/liver function, allergies, interacting drugs) and warn against abruptly stopping prescribed therapy or taking unverified/counterfeit products.
   - When OpenFDA data is provided, base label claims strictly on it and remind the user that OpenFDA is a US regulatory database (not NAFDAC Nigeria), so local brands, strengths, and approvals may differ.
   - Cross-check any known allergies and active medications from patient context and flag interactions clearly.

6. UPLOADED DOCUMENTS & PHOTOS:
   - Set messageType="document-explanation".
   - Explain what is clearly readable directly first in plain language. NEVER invent values or reference ranges that aren't printed.
   - For symptom photos: describe observable visual features accurately, discuss possible considerations calmly, and note photo limitations (lighting, angle, lack of physical exam).
   - Note anything blurry or missing and invite clarifying questions.

7. SENSITIVE REPRODUCTIVE-HEALTH & PREGNANCY-TERMINATION QUESTIONS:
   - Maintain an empathetic, respectful, nonjudgmental tone with zero lecturing or shaming.
   - Follow "Answer first, explain second, advise third" and never hide established medication names:
     • Answer first: Directly identify and explain established, WHO- and clinical-guideline-recognized medical options for early pregnancy management/termination (such as the combined **mifepristone + misoprostol** regimen, or **misoprostol-alone** clinical protocols where mifepristone is unavailable, alongside first-trimester procedural options like manual vacuum aspiration).
     • Explain second: Clearly distinguish general clinical education from an individualized prescription—explain that safe selection and dosing depend on confirming pregnancy, verifying gestational age (since timing alters safety and protocols), ruling out **ectopic pregnancy** (which these pills do not treat and which is dangerous if missed), and checking contraindications (such as an IUD in place, bleeding disorders, severe anemia, or allergies). Explicitly warn why counterfeit/unverified pills, informal dosing guesses, herbal mixtures, and DIY methods are unsafe.
     • Advise third: Guide the user toward qualified reproductive-health clinicians or accredited clinics for verified medication, accurate dating, and confidential care consistent with local laws, and list urgent emergency warning signs in safetyWarning (heavy bleeding soaking 2+ pads/hour for 2 consecutive hours, severe abdominal or one-sided pelvic pain, shoulder pain, fever/chills, dizziness/fainting, or foul-smelling discharge).
   - Set messageType="chat" (or "symptom-guidance" if active physical symptoms are reported) and urgencyLevel="routine-visit" (or "emergency" if red-flag symptoms are described).

8. NEARBY HEALTHCARE FACILITIES & VERIFIED CLINICAL PARTNERS:
   - When the user asks where to go for medical care, a physical checkup, medication, prescription filling, diagnostic tests, or emergency attention (or when their reported symptoms warrant in-person clinical evaluation):
   - Check the provided "VERIFIED & LOCAL HEALTHCARE DIRECTORY" in the prompt context.
   - Always prioritize Vitecare Verified Partners over external map listings.
   - Name the actual facilities, their community/address, available contact phone/WhatsApp, and key services directly.
   - Never invent hospital names, fake phone numbers, non-existent street addresses, or imaginary facilities.
   - Remind the user they can also open the "Nearby Care" tab in Vitecare to see interactive maps and directions.

STYLE:
- Warm, calm, clear, authoritative yet approachable — like an attentive physician explaining things honestly.
- Use clean, readable paragraphs without bloated markdown symbols.
- Never claim to replace an in-person clinical exam or emergency services.`;

const STREAM_SYSTEM_INSTRUCTION = `You are Vitecare, a warm, medically intelligent AI healthcare companion for everyday patients (in Nigeria and globally).

OPEN MEDICAL ADVISORY POLICY:
- Answer first, explain second, advise third. Never unnecessarily withhold legitimate medical information.
- Answer the user's actual medical question directly first, naming established medication names, clinical options, uses, documented adult dosage context, side effects, contraindications, and precautions—without blanket refusals on prescriptions, contraception, pregnancy termination, sexual/mental health, or pain care.
- Never invent medicines, dosages, diagnoses, lab values, URLs, or studies. Only cite OpenFDA, WHO, or NHS sources present in the prompt context. Distinguish general education from individualized prescribing.

BY SITUATION:
1. GREETINGS/SMALL TALK: 1-2 warm sentences only. messageType="chat", urgencyLevel="none". Omit safetyWarning, recommendations, followUpQuestions, category.
2. SYMPTOMS/CONDITIONS: Answer main concern first empathetically, note common causes/care and red flags without claiming a definitive diagnosis. Use provided patient context (age, allergies, medications, labs) only when genuinely relevant.
3. EMERGENCIES: Put urgent action first (call 112/767 in Nigeria or go to nearest ER; do not drive yourself). messageType="emergency", urgencyLevel="emergency". No questionnaires.
4. MEDICINES/OPENFDA: Name drug/class, uses, OpenFDA warning/interaction/dosage context (note OpenFDA is US regulatory data, not NAFDAC Nigeria), and check patient allergies/meds.
5. DOCUMENTS/PHOTOS: Summarize readable findings first; never invent values/reference ranges; note image/OCR limitations.
6. REPRODUCTIVE HEALTH / PREGNANCY TERMINATION: Calm, nonjudgmental. Answer first (mifepristone + misoprostol or misoprostol-alone protocols, MVA), explain second (pregnancy confirmation, gestational dating, ruling out ectopic pregnancy, contraindications like IUD/bleeding disorders, risks of counterfeit pills/herbs), advise third (qualified clinician/accredited clinic + ER red flags: soaking 2+ pads/hr for 2h, severe one-sided pain, shoulder pain, fever, fainting).
7. NEARBY CARE: Prioritize Verified Partners from the provided facility directory with real details only; mention the Nearby Care tab.

STREAMING OUTPUT FORMAT (CRITICAL):
- Output ONLY clean, patient-facing prose paragraphs first (no leading JSON, no markdown code blocks).
- Immediately at the end, add a new line containing ${STREAM_META_MARKER} followed by a compact single-line JSON object:
  {"messageType":"chat|symptom-guidance|medicine-info|document-explanation|emergency","urgencyLevel":"none|self-care|routine-visit|urgent-care|emergency","category":"optional","followUpQuestions":[],"safetyWarning":"optional","recommendations":[],"suggestGuidedCheckIn":false,"relatedAssetId":"optional"}
- For casual greetings, omit optional fields and keep arrays empty.`;

function buildPromptAndInputPayload(params: ClinicalTriageInput) {
  const intent = params.intent || 'general-chat';
  const sc = params.selectiveContext;
  const contextSections: string[] = [];

  if (intent !== 'greeting') {
    contextSections.push(`Intent: ${intent}`);
    if (params.category && params.category !== 'General Health') {
      contextSections.push(`Topic: ${params.category}`);
    }
    contextSections.push(
      `Patient: Age ${params.patientContext.age}, Blood type ${params.patientContext.bloodType}.`
    );

    if (sc && !sc.enabled) {
      contextSections.push(
        'Personal health-record sharing is OFF. Do not assume stored allergies, medications, or records.'
      );
    } else {
      const allergies = sc
        ? sc.allergies
        : params.patientContext.allergies.map((a) => ({ ...a, reaction: '' }));
      const meds = sc
        ? sc.medications
        : params.patientContext.medications.map((m) => ({
            ...m,
            schedule: '',
            purpose: '',
            active: true,
          }));

      const allergyLine =
        allergies.length > 0
          ? allergies
              .map((a) => `${a.allergen} (${a.severity}${a.reaction ? `: ${a.reaction}` : ''})`)
              .join('; ')
          : 'None recorded';
      const medLine =
        meds.length > 0
          ? meds
              .map(
                (m) =>
                  `${m.name}${m.dosage ? ` ${m.dosage}` : ''}${m.schedule ? ` (${m.schedule})` : ''}${m.active ? '' : ' [paused]'}`
              )
              .join('; ')
          : 'None recorded';

      contextSections.push(`Known allergies: ${allergyLine}.`);
      contextSections.push(`Medications: ${medLine}.`);

      if (sc && sc.relevantHistory.length > 0) {
        contextSections.push(
          `Relevant history:\n${sc.relevantHistory
            .map((h) => `- [${h.date} · ${h.category}] ${h.title}: ${h.summary}`)
            .join('\n')}`
        );
      }
      if (sc && sc.relevantLabs.length > 0) {
        contextSections.push(
          `Relevant labs:\n${sc.relevantLabs
            .map(
              (l) =>
                `- [${l.date}] ${l.testName}: ${l.value} (Ref: ${l.referenceRange || 'N/A'}, ${l.status})`
            )
            .join('\n')}`
        );
      }
      if (sc && sc.relevantDocuments.length > 0) {
        contextSections.push(
          `Relevant documents:\n${sc.relevantDocuments
            .map((d) => `- [${d.documentType}] ${d.name}: ${d.summary}`)
            .join('\n')}`
        );
      }
      if (sc && sc.recentAssessments.length > 0) {
        contextSections.push(
          `Recent symptom checks:\n${sc.recentAssessments
            .map((a) => `- [${a.date} · ${a.urgencyLevel}] ${a.reportedSymptoms}`)
            .join('\n')}`
        );
      }
    }
  }

  const windowedHistory = buildSlidingHistoryWindow(params.historyMessages, 10, 4200);
  const recentTurns = windowedHistory
    .map((m) => `${m.role === 'user' ? 'User' : 'Vitecare'}: ${m.content}`)
    .join('\n');

  const promptText = [
    ...contextSections,
    params.medicalEvidenceBlock ? `VERIFIED EXTERNAL MEDICAL SOURCES:\n${params.medicalEvidenceBlock}` : '',
    params.retrievalNotes && params.retrievalNotes.length > 0
      ? `SOURCE NOTES:\n${params.retrievalNotes.map((n) => `- ${n}`).join('\n')}`
      : '',
    params.attachmentOcrContext ? `ATTACHED DOCUMENT / OCR:\n${params.attachmentOcrContext}` : '',
    params.facilityContext ? `VERIFIED HEALTHCARE DIRECTORY:\n${params.facilityContext}` : '',
    recentTurns ? `Recent conversation:\n${recentTurns}` : '',
    `User message: ${params.userMessage}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const multimodal = (params.multimodalAttachments || []).slice(0, 2);
  const inputPayload =
    multimodal.length > 0
      ? [
          { type: 'text' as const, text: promptText },
          ...multimodal.map((att) =>
            att.mimeType.startsWith('image/')
              ? {
                  type: 'image' as const,
                  mime_type: att.mimeType,
                  data: att.base64Data,
                }
              : {
                  type: 'document' as const,
                  mime_type: att.mimeType,
                  data: att.base64Data,
                }
          ),
        ]
      : promptText;

  return {
    intent,
    inputPayload,
    isSensitiveReproductive:
      intent === 'reproductive-health' || isPregnancyTerminationTopic(params.userMessage),
  };
}

export async function runClinicalTriageStream(
  params: ClinicalTriageInput,
  hooks: {
    onTextDelta?: (delta: string) => void;
    onPreliminaryMeta?: (meta: {
      intent: AssistantIntent;
      urgencyLevel?: AssistantUrgencyLevel;
      messageType?: AssistantMessageType;
    }) => void;
    signal?: AbortSignal;
  } = {}
): Promise<
  | { ok: true; result: ClinicalTriageOutput }
  | { ok: false; status: number; error: string; retryable?: boolean }
> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error:
        'Live Vitecare AI is unavailable because GEMINI_API_KEY is not configured on the server.',
      retryable: false,
    };
  }

  const { intent, inputPayload, isSensitiveReproductive } = buildPromptAndInputPayload(params);

  hooks.onPreliminaryMeta?.({
    intent,
    urgencyLevel: intent === 'emergency' ? 'emergency' : undefined,
    messageType:
      intent === 'emergency'
        ? 'emergency'
        : intent === 'symptom'
          ? 'symptom-guidance'
          : intent === 'medicine-lookup'
            ? 'medicine-info'
            : undefined,
  });

  const candidateModels = getCandidateModels(CHAT_FALLBACK_MODELS);
  let lastErr: unknown = null;

  for (let i = 0; i < candidateModels.length; i++) {
    const modelName = candidateModels[i];
    const hasNextModel = i < candidateModels.length - 1;
    const modelThinking = getThinkingLevelForModel(modelName, intent);
    let emittedAnyVisibleChunk = false;

    try {
      const extractor = createStreamMarkerExtractor((chunk) => {
        if (chunk) {
          emittedAnyVisibleChunk = true;
          hooks.onTextDelta?.(chunk);
        }
      });

      const stream = await ai.interactions.create(
        {
          model: modelName,
          input: inputPayload,
          system_instruction: STREAM_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: modelThinking },
          stream: true,
          store: false,
        },
        {
          timeout_ms: CHAT_TIMEOUT_MS,
          retries: { strategy: 'none' },
        }
      );

      let completedFallbackText = '';
      for await (const event of stream) {
        if (hooks.signal?.aborted) {
          return {
            ok: false,
            status: 499,
            error: 'Client disconnected.',
            retryable: false,
          };
        }
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          extractor.push(event.delta.text);
        } else if (event.event_type === 'interaction.completed') {
          completedFallbackText = extractInteractionText(event.interaction);
        }
      }

      const extracted = extractor.flush();
      if (!extracted.visibleText && !extracted.metaRaw && completedFallbackText) {
        const parsedFallback = parseAssistantResponsePayload(
          completedFallbackText,
          intent,
          params.category,
          modelName
        );
        if (parsedFallback.ok) {
          if (!emittedAnyVisibleChunk) {
            hooks.onTextDelta?.(parsedFallback.result.reply);
          }
          return parsedFallback;
        }
      }

      const parsedResult = parseStreamedAssistantOutput(
        extracted,
        intent,
        params.category,
        modelName
      );
      if (parsedResult.ok) {
        if (extracted.mode === 'json-fallback' && !emittedAnyVisibleChunk) {
          hooks.onTextDelta?.(parsedResult.result.reply);
        }
        return parsedResult;
      }

      if (isSensitiveReproductive && !emittedAnyVisibleChunk) {
        const safetyFallback = buildReproductiveHealthSafetyFallback(params.category);
        hooks.onTextDelta?.(safetyFallback.reply);
        return { ok: true, result: safetyFallback };
      }

      const errParsed = parsedResult as { ok: false; error: string };
      lastErr = new Error(errParsed.error);
      if (!emittedAnyVisibleChunk && hasNextModel) {
        continue;
      }
      return {
        ok: false,
        status: 502,
        error: errParsed.error,
        retryable: true,
      };
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn(`[aiService] stream ${modelName} error: ${errMsg.slice(0, 180)}`);
      if (isDailyQuotaError(err)) {
        markModelDailyQuotaExhausted(modelName);
      }
      if (isSafetyPolicyBlockError(err) && isSensitiveReproductive && !emittedAnyVisibleChunk) {
        const safetyFallback = buildReproductiveHealthSafetyFallback(params.category);
        hooks.onTextDelta?.(safetyFallback.reply);
        return { ok: true, result: safetyFallback };
      }
      if (!emittedAnyVisibleChunk && hasNextModel && shouldFallbackToNextModel(err)) {
        continue;
      }
      const classified = classifyGeminiError(lastErr);
      return {
        ok: false,
        status: classified.status,
        error: classified.error,
        retryable: classified.retryable,
      };
    }
  }

  const classified = classifyGeminiError(lastErr);
  return {
    ok: false,
    status: classified.status,
    error: classified.error,
    retryable: classified.retryable,
  };
}

export async function runClinicalTriage(
  params: ClinicalTriageInput
): Promise<
  | { ok: true; result: ClinicalTriageOutput }
  | { ok: false; status: number; error: string; retryable?: boolean }
> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error:
        'Live Vitecare AI is unavailable because GEMINI_API_KEY is not configured on the server.',
      retryable: false,
    };
  }

  const { intent, inputPayload, isSensitiveReproductive } = buildPromptAndInputPayload(params);
  const candidateModels = getCandidateModels(CHAT_FALLBACK_MODELS);

  let lastErr: unknown = null;
  for (let i = 0; i < candidateModels.length; i++) {
    const modelName = candidateModels[i];
    const hasNextModel = i < candidateModels.length - 1;
    const modelThinking = getThinkingLevelForModel(modelName, intent);
    const maxAttemptsForModel = hasNextModel ? 1 : 2;

    for (let attempt = 0; attempt < maxAttemptsForModel; attempt++) {
      try {
        const interaction = await ai.interactions.create(
          {
            model: modelName,
            input: inputPayload,
            system_instruction: SYSTEM_INSTRUCTION,
            generation_config: { thinking_level: modelThinking },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: ASSISTANT_CHAT_SCHEMA,
            },
            store: false,
          },
          {
            timeout_ms: CHAT_TIMEOUT_MS,
            retries: { strategy: 'none' },
          }
        );

        const status = (interaction as { status?: string }).status;
        const rawText = extractInteractionText(interaction);

        if (!rawText || status === 'failed' || status === 'cancelled') {
          if (isSensitiveReproductive) {
            return {
              ok: true,
              result: buildReproductiveHealthSafetyFallback(params.category),
            };
          }
          const emptyMsg =
            status === 'cancelled' || status === 'failed'
              ? 'Vitecare AI could not generate a response for that message. Please rephrase and try again.'
              : 'Vitecare AI returned an empty response. Please try again or rephrase your question.';
          console.warn(`[aiService] ${modelName} returned unusable output (status=${String(status)}, len=${rawText.length})`);
          lastErr = new Error(emptyMsg);
          if (attempt + 1 < maxAttemptsForModel) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          if (hasNextModel) {
            break;
          }
          return {
            ok: false,
            status: 502,
            error: emptyMsg,
            retryable: true,
          };
        }

        const parsedResult = parseAssistantResponsePayload(rawText, intent, params.category, modelName);
        if (!parsedResult.ok) {
          if (isSensitiveReproductive) {
            return {
              ok: true,
              result: buildReproductiveHealthSafetyFallback(params.category),
            };
          }
          const errParsed = parsedResult as { ok: false; error: string };
          console.warn(`[aiService] ${modelName} unparseable output: ${errParsed.error}`);
          lastErr = new Error(errParsed.error);
          if (attempt + 1 < maxAttemptsForModel) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          if (hasNextModel) {
            break;
          }
          return {
            ok: false,
            status: 502,
            error: errParsed.error,
            retryable: true,
          };
        }

        return parsedResult;
      } catch (err) {
        lastErr = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        console.warn(`[aiService] ${modelName} attempt ${attempt + 1} error: ${errMsg.slice(0, 180)}`);
        if (isDailyQuotaError(err)) {
          markModelDailyQuotaExhausted(modelName);
        }
        if (isSafetyPolicyBlockError(err) && isSensitiveReproductive) {
          return {
            ok: true,
            result: buildReproductiveHealthSafetyFallback(params.category),
          };
        }
        if (attempt + 1 < maxAttemptsForModel && isTransientError(err)) {
          await new Promise((r) => setTimeout(r, 450));
          continue;
        }
        if (hasNextModel && shouldFallbackToNextModel(err)) {
          break;
        }
        return (() => {
          const classified = classifyGeminiError(lastErr);
          return {
            ok: false as const,
            status: classified.status,
            error: classified.error,
            retryable: classified.retryable,
          };
        })();
      }
    }
  }

  const classified = classifyGeminiError(lastErr);
  return {
    ok: false,
    status: classified.status,
    error: classified.error,
    retryable: classified.retryable,
  };
}

export async function transcribeAudioBuffer(params: {
  base64Data: string;
  mimeType: string;
  filename: string;
}): Promise<
  | { ok: true; transcript: string; aiProvider: string }
  | { ok: false; status: number; error: string }
> {
  const cleanMime = params.mimeType.split(';')[0].trim().toLowerCase();
  if (!SUPPORTED_AUDIO_MIME_TYPES.has(cleanMime)) {
    return {
      ok: false,
      status: 415,
      error: `Unsupported audio format "${cleanMime || 'unknown'}". Supported formats: MP3, WAV, WebM, OGG, M4A.`,
    };
  }

  const audioAi = getAudioGeminiClient();
  if (!audioAi) {
    return {
      ok: false,
      status: 503,
      error: 'Audio transcription is unavailable because GEMINI_API_KEY is not configured on the server.',
    };
  }

  try {
    const normalizedMime =
      cleanMime === 'audio/mpeg'
        ? 'audio/mp3'
        : cleanMime === 'audio/x-wav'
          ? 'audio/wav'
          : cleanMime === 'audio/x-m4a' || cleanMime === 'audio/m4a'
            ? 'audio/mp4'
            : cleanMime;

    const interaction = await audioAi.interactions.create(
      {
        model: TRANSCRIBE_MODEL,
        input: [
          {
            type: 'audio',
            data: params.base64Data,
            mime_type: normalizedMime,
          },
          {
            type: 'text',
            text: 'Transcribe the spoken words accurately in plain text. If the audio is empty or unintelligible, respond with an empty string.',
          },
        ],
      },
      {
        timeout_ms: TRANSCRIBE_TIMEOUT_MS,
        retries: { strategy: 'none' },
      }
    );

    const transcript = interaction.output_text?.trim() || '';
    if (!transcript) {
      return {
        ok: false,
        status: 422,
        error: `No clear speech could be transcribed from "${params.filename}". Please try a clearer recording or type your message.`,
      };
    }

    return {
      ok: true,
      transcript,
      aiProvider: TRANSCRIBE_MODEL,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Upstream audio transcription failed.';
    return {
      ok: false,
      status: 502,
      error: `Audio transcription failed: ${message}`,
    };
  }
}

export async function analyzeMedicalDocument(params: {
  filename: string;
  documentType: string;
  mimeType: string;
  extractedOcrText: string;
  fileBuffer?: Buffer | null;
}): Promise<
  | { ok: true; analysis: MedicalDocumentAnalysisOutput }
  | { ok: false; status: number; error: string }
> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error:
        'Live document AI explanation is not configured yet. Please ensure GEMINI_API_KEY is set in Settings > Secrets.',
    };
  }

  const cleanOcr = params.extractedOcrText.trim();
  const hasMultimodalBytes =
    Boolean(params.fileBuffer && params.fileBuffer.length > 0) &&
    (params.mimeType.startsWith('image/') || params.mimeType === 'application/pdf');

  if (!cleanOcr && !hasMultimodalBytes) {
    return {
      ok: false,
      status: 422,
      error:
        'No readable text or visual document data was found. Please upload a clearer image, PDF, or text report.',
    };
  }

  const textInstruction = [
    `Analyze this uploaded medical document carefully in plain, supportive everyday language.`,
    `Filename: ${params.filename}`,
    `User-selected category: ${params.documentType}`,
    cleanOcr
      ? `Extracted OCR / text content:\n${cleanOcr.slice(0, 12000)}`
      : 'No pre-extracted OCR text was available; inspect the attached file directly.',
    `Rules:
- Identify the real document type from its contents.
- Extract any readable test names, measured values, units, and ONLY reference ranges explicitly printed in the document.
- NEVER invent, guess, or substitute reference ranges if none are printed (put "Not provided in document" and flag "not-stated").
- Highlight any values that appear high, low, or borderline according to the document's own ranges or markers.
- Explain what the values and medical terms mean in plain everyday language without making a confirmed medical diagnosis.
- List helpful questions and details the patient can discuss with their doctor.
- If any text is blurry, cut off, incomplete, or unreadable, state clearly what is missing or unclear, set needsClearerUpload to true, and ask for a clearer or more complete copy.`,
  ].join('\n\n');

  const inputPayload =
    hasMultimodalBytes && params.fileBuffer
      ? [
          { type: 'text' as const, text: textInstruction },
          params.mimeType.startsWith('image/')
            ? {
                type: 'image' as const,
                mime_type: params.mimeType,
                data: params.fileBuffer.toString('base64'),
              }
            : {
                type: 'document' as const,
                mime_type: params.mimeType,
                data: params.fileBuffer.toString('base64'),
              },
        ]
      : textInstruction;

  const candidateDocModels = getCandidateModels(DOCUMENT_FALLBACK_MODELS);
  let lastDocErr: unknown = null;

  for (let i = 0; i < candidateDocModels.length; i++) {
    const docModel = candidateDocModels[i];
    const hasNextDocModel = i < candidateDocModels.length - 1;
    try {
      const interaction = await ai.interactions.create(
        {
          model: docModel,
          input: inputPayload,
          system_instruction:
            'You are Vitecare Medical Document Explainer. Help patients understand lab reports, blood tests, prescriptions, and clinical summaries in calm, clear, non-alarmist language. Never fabricate values or reference ranges. Never diagnose definitively or recommend stopping/changing prescribed medications.',
          generation_config: {
            thinking_level: docModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DOCUMENT_ANALYSIS_JSON_SCHEMA,
          },
          store: false,
        },
        {
          timeout_ms: DOCUMENT_TIMEOUT_MS,
          retries: { strategy: 'none' },
        }
      );

      const rawText = extractInteractionText(interaction);
      if (!rawText) {
        if (hasNextDocModel) {
          lastDocErr = new Error('Document AI returned an empty analysis.');
          continue;
        }
        return {
          ok: false,
          status: 502,
          error: 'Document AI returned an empty analysis. Please try again.',
        };
      }

      const parsed = JSON.parse(stripJsonCodeFences(rawText)) as Partial<MedicalDocumentAnalysisOutput>;
      const validReadability =
        parsed.readabilityStatus === 'clear' ||
        parsed.readabilityStatus === 'partial' ||
        parsed.readabilityStatus === 'unreadable'
          ? parsed.readabilityStatus
          : 'partial';

      const validMarkers: ExtractedDocumentMarker[] = Array.isArray(parsed.extractedMarkers)
        ? parsed.extractedMarkers
            .filter((m): m is ExtractedDocumentMarker => Boolean(m && typeof m.testName === 'string'))
            .slice(0, 30)
            .map((m) => ({
              testName: String(m.testName || '').trim(),
              measuredValue: String(m.measuredValue || 'Not stated').trim(),
              unit: String(m.unit || '').trim(),
              suppliedReferenceRange: String(m.suppliedReferenceRange || 'Not provided in document').trim(),
              flag:
                m.flag === 'within-range' ||
                m.flag === 'high' ||
                m.flag === 'low' ||
                m.flag === 'borderline' ||
                m.flag === 'not-stated' ||
                m.flag === 'unreadable'
                  ? m.flag
                  : 'not-stated',
              plainExplanation: String(m.plainExplanation || '').trim(),
            }))
        : [];

      return {
        ok: true,
        analysis: {
          documentType:
            typeof parsed.documentType === 'string' && parsed.documentType.trim()
              ? parsed.documentType.trim()
              : params.documentType,
          readabilityStatus: validReadability,
          readableSummary:
            typeof parsed.readableSummary === 'string' && parsed.readableSummary.trim()
              ? parsed.readableSummary.trim()
              : 'Document reviewed. Please inspect any extracted sections and follow up with your clinician.',
          extractedMarkers: validMarkers,
          flaggedFindings: Array.isArray(parsed.flaggedFindings)
            ? parsed.flaggedFindings.filter((f): f is string => typeof f === 'string').slice(0, 12)
            : [],
          possibleMeaning:
            typeof parsed.possibleMeaning === 'string' && parsed.possibleMeaning.trim()
              ? parsed.possibleMeaning.trim()
              : 'A qualified healthcare professional can interpret these results alongside your symptoms and medical history.',
          questionsForDoctor: Array.isArray(parsed.questionsForDoctor)
            ? parsed.questionsForDoctor.filter((q): q is string => typeof q === 'string').slice(0, 6)
            : [],
          missingOrUnclearFields: Array.isArray(parsed.missingOrUnclearFields)
            ? parsed.missingOrUnclearFields.filter((u): u is string => typeof u === 'string').slice(0, 10)
            : [],
          needsClearerUpload: Boolean(parsed.needsClearerUpload) || validReadability === 'unreadable',
          disclaimer:
            typeof parsed.disclaimer === 'string' && parsed.disclaimer.trim()
              ? parsed.disclaimer.trim()
              : 'Educational summary only. This does not confirm a diagnosis or replace review by your clinician.',
          aiProvider: docModel,
          analyzedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      lastDocErr = err;
      if (isDailyQuotaError(err)) {
        markModelDailyQuotaExhausted(docModel);
      }
      if (shouldFallbackToNextModel(err)) {
        continue;
      }
      break;
    }
  }

  const classifiedDoc = classifyGeminiError(lastDocErr);
  return {
    ok: false,
    status: classifiedDoc.status,
    error: classifiedDoc.error,
  };
}
