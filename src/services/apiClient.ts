import type {
  AdminAuditLogItem,
  AdminManagedUser,
  AdminOverviewStats,
  AdminPaymentItem,
  AdminRole,
  AdminSubscriptionItem,
  AdminUserProfile,
  AllergyRecord,
  AssistantAttachment,
  AssistantMessage,
  ConsentPreferences,
  ConversationThread,
  CycleLogEntry,
  FamilyMemberItem,
  HealthContentItem,
  HealthTimelineEvent,
  IntegrationProbeItem,
  IntegrationReadinessItem,
  MedicalDocumentAiAnalysis,
  MedicalDocumentItem,
  MedicalDocumentOcrInfo,
  MedicalHistoryItem,
  MedicationRecord,
  NhsConditionGuide,
  NotificationSettings,
  OpenFdaDrugReport,
  PaymentTransactionSummary,
  PlatformSettingsSummary,
  PrivacySettings,
  SubscriptionPlanCatalog,
  SubscriptionStatusSummary,
  TestResultRecord,
  UserEntitlementsSummary,
  UserProfile,
  WhoIndicatorItem,
  WomensHealthState,
  CareFacility,
} from '../types/vitecare';
import {
  getConnectionStatus,
  getNativeBridge,
  isNativeCapacitorRuntime,
  isServerRecentlyConfirmed,
  markBrowserOffline,
  markServerHealthy,
  markServerUnreachable,
  markServerWaking,
  resolveApiUrl,
  shouldArmWakingBanner,
} from '../config/api';
import type { SafeOfflineSyncOp } from './offlineSync';

// Session token kept strictly in JS memory on web (never localStorage);
// native Capacitor Android also mirrors the opaque token in Android MODE_PRIVATE SharedPreferences.
let inMemorySessionToken: string | null = null;
let inMemoryAdminToken: string | null = null;

export function ensureNativeSessionTokenRestored(): boolean {
  if (inMemorySessionToken) return true;
  if (!isNativeCapacitorRuntime()) {
    return false;
  }
  try {
    const stored = getNativeBridge()?.getStoredSessionToken?.();
    if (stored && stored.trim().length > 0) {
      inMemorySessionToken = stored.trim();
      return true;
    }
  } catch {
    // Ignore bridge access errors
  }
  return Boolean(inMemorySessionToken);
}

export function setInMemorySessionToken(token: string | null): void {
  inMemorySessionToken = token;
  if (!isNativeCapacitorRuntime()) return;
  try {
    const bridge = getNativeBridge();
    if (token && token.trim()) {
      bridge?.setStoredSessionToken?.(token.trim());
    } else {
      bridge?.clearStoredSessionToken?.();
    }
  } catch {
    // Ignore bridge access errors
  }
}

export function setInMemoryAdminToken(token: string | null): void {
  inMemoryAdminToken = token;
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type HealthPingResult =
  | {
      ok: true;
      data: { ok: boolean; service: string; database: string; timestamp: string };
    }
  | {
      ok: false;
      status: number;
      error: string;
      offline?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      email?: string;
    };

let inFlightHealthPing: Promise<HealthPingResult> | null = null;

async function apiFetch<T>(
  path: string,
  options: RequestInit & {
    timeoutMs?: number;
    retryOnColdStart?: boolean;
    canIndicateWaking?: boolean;
  } = {}
): Promise<
  | { ok: true; data: T }
  | {
      ok: false;
      status: number;
      error: string;
      offline?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      email?: string;
    }
> {
  ensureNativeSessionTokenRestored();

  if (isBrowserOffline()) {
    const msg = 'You appear to be offline. Reconnect to sync with Vitecare.';
    markBrowserOffline(msg);
    return { ok: false, status: 0, offline: true, error: msg };
  }

  const method = (options.method || 'GET').toUpperCase();
  const canRetry =
    options.retryOnColdStart !== false && (method === 'GET' || method === 'HEAD');
  const maxAttempts = canRetry ? 2 : 1;
  const defaultTimeout = isNativeCapacitorRuntime() ? 45_000 : 35_000;
  const {
    timeoutMs = defaultTimeout,
    signal: callerSignal,
    retryOnColdStart: _retry,
    canIndicateWaking = false,
    ...fetchOptions
  } = options;

  const targetUrl = resolveApiUrl(path);
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    let didTimeout = false;
    const timer = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, timeoutMs);

    const wakingTimer = shouldArmWakingBanner({ canIndicateWaking })
      ? setTimeout(() => {
          if (shouldArmWakingBanner({ canIndicateWaking })) {
            markServerWaking();
          }
        }, 3_000)
      : null;

    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const response = await fetch(targetUrl, {
        ...fetchOptions,
        headers,
        credentials: 'include',
        signal: controller.signal,
      });

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const json = (isJson ? await response.json().catch(() => ({})) : {}) as {
        ok?: boolean;
        error?: string;
        code?: string;
        retryAfterSeconds?: number;
        email?: string;
      } & T;

      // Render cold-start gateway errors come back as non-JSON 502/503/504 from the proxy;
      // Express JSON error responses (even 503/504 from upstream Gemini/NHS) prove the server itself is awake.
      const isColdGatewayError =
        !isJson && (response.status === 502 || response.status === 503 || response.status === 504);

      if (isColdGatewayError && attempt < maxAttempts && !callerSignal?.aborted) {
        if (canIndicateWaking || !isServerRecentlyConfirmed()) {
          markServerWaking();
        }
        await waitMs(1_200);
        continue;
      }

      if (!response.ok || json.ok === false) {
        if (!isColdGatewayError) {
          markServerHealthy();
        } else {
          markServerUnreachable(`Server temporarily unreachable (${response.status})`);
        }
        return {
          ok: false,
          status: response.status,
          error: json.error || `Request failed (${response.status})`,
          ...(json.code ? { code: json.code } : {}),
          ...(typeof json.retryAfterSeconds === 'number'
            ? { retryAfterSeconds: json.retryAfterSeconds }
            : {}),
          ...(json.email ? { email: json.email } : {}),
        };
      }

      markServerHealthy();

      return { ok: true, data: json };
    } catch (err) {
      if (callerSignal?.aborted && !didTimeout) {
        return {
          ok: false,
          status: 0,
          error: 'Request cancelled.',
        };
      }

      if (attempt < maxAttempts && !didTimeout && !isBrowserOffline()) {
        if (canIndicateWaking || !isServerRecentlyConfirmed()) {
          markServerWaking();
        }
        await waitMs(1_200);
        continue;
      }

      const offlineNow = isBrowserOffline();
      const errorMsg = offlineNow
        ? 'You appear to be offline. Reconnect to sync with Vitecare.'
        : didTimeout
          ? 'Vitecare request took longer than expected. Please tap Retry to try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to reach the Vitecare server.';

      if (offlineNow) {
        markBrowserOffline(errorMsg);
      } else if (canIndicateWaking || !isServerRecentlyConfirmed()) {
        markServerUnreachable(errorMsg, false);
      }

      return {
        ok: false,
        status: didTimeout ? 504 : 0,
        offline: offlineNow,
        error: errorMsg,
      };
    } finally {
      clearTimeout(timer);
      if (wakingTimer) clearTimeout(wakingTimer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  return {
    ok: false,
    status: 0,
    error: 'Unable to reach the Vitecare server.',
  };
}

export interface ServerUserPayload {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  age: number;
  bloodType: string;
  heightCm: number;
  weightKg: number;
  emergencyContactName: string;
  emergencyContactPhone: string;
  locationState?: string;
  locationLga?: string;
  locationCommunity?: string;
  planTier: UserProfile['planTier'];
  consents: ConsentPreferences;
  notifications: NotificationSettings;
  privacy: PrivacySettings;
}

export function serverUserToProfile(u: ServerUserPayload): UserProfile {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    emailVerified: u.emailVerified,
    age: u.age,
    bloodType: u.bloodType,
    heightCm: u.heightCm,
    weightKg: u.weightKg,
    emergencyContactName: u.emergencyContactName,
    emergencyContactPhone: u.emergencyContactPhone,
    locationState: u.locationState || '',
    locationLga: u.locationLga || '',
    locationCommunity: u.locationCommunity || '',
    accountMode: 'signed-in',
    planTier: u.planTier,
    onboarded: true,
    consents: u.consents,
  };
}

export const vitecareApi = {
  register(payload: {
    name: string;
    email: string;
    password: string;
    age: number;
    bloodType: string;
    consents: ConsentPreferences;
  }) {
    return apiFetch<{
      verificationRequired: boolean;
      email: string;
      verificationEmailSent: boolean;
      emailError?: string;
      expiresInMinutes: number;
      cooldownSeconds: number;
      message: string;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: { email: string; password: string }) {
    return apiFetch<{ user: ServerUserPayload; sessionToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyEmail(email: string, code: string) {
    return apiFetch<{
      emailVerified: boolean;
      alreadyVerified?: boolean;
      message?: string;
      user?: ServerUserPayload;
      sessionToken?: string;
    }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    });
  },

  resendVerificationEmail(email: string) {
    return apiFetch<{
      verificationEmailSent: boolean;
      emailError?: string;
      expiresInMinutes?: number;
      cooldownSeconds?: number;
      message: string;
    }>('/api/auth/verify-email/resend', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  logout() {
    return apiFetch<{ ok: true }>('/api/auth/logout', { method: 'POST' });
  },

  getSession() {
    return apiFetch<{ authenticated: boolean; user: ServerUserPayload | null }>('/api/auth/session', {
      canIndicateWaking: true,
    });
  },

  getMe() {
    return apiFetch<{ user: ServerUserPayload }>('/api/auth/me');
  },

  updateMe(payload: {
    name?: string;
    age?: number;
    bloodType?: string;
    heightCm?: number;
    weightKg?: number;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    locationState?: string;
    locationLga?: string;
    locationCommunity?: string;
    consents?: ConsentPreferences;
    notifications?: NotificationSettings;
    privacy?: PrivacySettings;
  }) {
    return apiFetch<{ user: ServerUserPayload }>('/api/auth/me', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  requestPasswordReset(email: string) {
    return apiFetch<{ message: string }>('/api/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  getHealthRecords() {
    return apiFetch<{
      allergies: AllergyRecord[];
      medications: MedicationRecord[];
      history: MedicalHistoryItem[];
      testResults: TestResultRecord[];
    }>('/api/health/records');
  },

  getHealthTimeline(params?: { category?: string; q?: string; sort?: 'newest' | 'oldest' }) {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.q) qs.set('q', params.q);
    if (params?.sort) qs.set('sort', params.sort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ events: HealthTimelineEvent[] }>(`/api/health/timeline${suffix}`);
  },

  addAllergy(payload: {
    allergen: string;
    reaction?: string;
    severity?: AllergyRecord['severity'];
    recordedDate?: string;
  }) {
    return apiFetch<{ allergy: AllergyRecord }>('/api/health/allergies', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAllergy(
    id: string,
    payload: Partial<Pick<AllergyRecord, 'allergen' | 'reaction' | 'severity' | 'recordedDate'>>
  ) {
    return apiFetch<{ allergy: AllergyRecord }>(`/api/health/allergies/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteAllergy(id: string) {
    return apiFetch<{ ok: true }>(`/api/health/allergies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  addMedication(payload: {
    name: string;
    dosage?: string;
    schedule?: string;
    purpose?: string;
    startDate?: string;
    endDate?: string;
    prescribingClinician?: string;
  }) {
    return apiFetch<{ medication: MedicationRecord }>('/api/health/medications', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateMedication(
    id: string,
    payload: Partial<Omit<MedicationRecord, 'id'>>
  ) {
    return apiFetch<{ medication: MedicationRecord }>(
      `/api/health/medications/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  toggleMedication(id: string) {
    return apiFetch<{ id: string; active: boolean }>(
      `/api/health/medications/${encodeURIComponent(id)}/toggle`,
      { method: 'PATCH' }
    );
  },

  deleteMedication(id: string) {
    return apiFetch<{ ok: true }>(`/api/health/medications/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  addMedicalHistory(payload: Omit<MedicalHistoryItem, 'id'>) {
    return apiFetch<{ item: MedicalHistoryItem }>('/api/health/history', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateMedicalHistory(id: string, payload: Partial<Omit<MedicalHistoryItem, 'id'>>) {
    return apiFetch<{ item: MedicalHistoryItem }>(
      `/api/health/history/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteMedicalHistory(id: string) {
    return apiFetch<{ ok: true }>(`/api/health/history/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  addTestResult(payload: Omit<TestResultRecord, 'id'>) {
    return apiFetch<{ testResult: TestResultRecord }>('/api/health/labs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTestResult(id: string, payload: Partial<Omit<TestResultRecord, 'id'>>) {
    return apiFetch<{ testResult: TestResultRecord }>(
      `/api/health/labs/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteTestResult(id: string) {
    return apiFetch<{ ok: true }>(`/api/health/labs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  lookupOpenFdaDrug(query: string) {
    return apiFetch<{ report: OpenFdaDrugReport }>(
      `/api/medical/openfda/drug?q=${encodeURIComponent(query)}`
    );
  },

  getWhoIndicators(topic?: string) {
    const qs = topic ? `?topic=${encodeURIComponent(topic)}` : '';
    return apiFetch<{ indicators: WhoIndicatorItem[] }>(`/api/medical/who/indicators${qs}`);
  },

  getNhsCondition(slug: string) {
    return apiFetch<{ configured: boolean; guide: NhsConditionGuide }>(
      `/api/medical/nhs/conditions/${encodeURIComponent(slug)}`
    );
  },

  getWomensHealth() {
    return apiFetch<{ womensHealth: WomensHealthState }>('/api/womens-health');
  },

  updateWomensHealth(payload: Omit<WomensHealthState, 'logs'>) {
    return apiFetch<{ ok: true }>('/api/womens-health', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  saveCycleLog(entry: CycleLogEntry) {
    return apiFetch<{ entry: CycleLogEntry }>('/api/womens-health/logs', {
      method: 'POST',
      body: JSON.stringify(entry),
    });
  },

  getConversations() {
    return apiFetch<{ conversations: ConversationThread[] }>('/api/assistant/conversations');
  },

  createConversation(category: string, title?: string) {
    return apiFetch<{ conversation: ConversationThread }>('/api/assistant/conversations', {
      method: 'POST',
      body: JSON.stringify({ category, title }),
    });
  },

  deleteConversation(conversationId: string) {
    return apiFetch<{ ok: true }>(
      `/api/assistant/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE' }
    );
  },

  transcribeAudio(payload: { filename: string; mimeType: string; base64Data: string }) {
    return apiFetch<{ transcript: string; aiProvider: string }>('/api/assistant/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 40_000,
    });
  },

  sendMessage(
    conversationId: string,
    payload: {
      content: string;
      category: string;
      attachments?: AssistantAttachment[];
      usePersonalHealthContext?: boolean;
      clientMessageId?: string;
    }
  ) {
    return apiFetch<{
      title: string;
      assessmentId?: string;
      deduplicated?: boolean;
      personalContextUsed?: boolean;
      usedContextLabels?: string[];
      retrievalNotes?: string[];
      messages: AssistantMessage[];
    }>(`/api/assistant/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 42_000,
    });
  },

  async streamMessage(
    conversationId: string,
    payload: {
      content: string;
      category: string;
      attachments?: AssistantAttachment[];
      usePersonalHealthContext?: boolean;
      clientMessageId?: string;
    },
    handlers: {
      onMeta?: (meta: {
        userMessage?: AssistantMessage;
        intent?: string;
        urgencyLevel?: AssistantMessage['urgencyLevel'];
        messageType?: AssistantMessage['messageType'];
      }) => void;
      onDelta?: (deltaText: string) => void;
    } = {}
  ): Promise<
    | {
        ok: true;
        data: {
          title: string;
          assessmentId?: string;
          deduplicated?: boolean;
          personalContextUsed?: boolean;
          usedContextLabels?: string[];
          retrievalNotes?: string[];
          messages: AssistantMessage[];
        };
      }
    | {
        ok: false;
        status: number;
        error: string;
        offline?: boolean;
      }
  > {
    ensureNativeSessionTokenRestored();

    if (isBrowserOffline()) {
      const msg = 'You appear to be offline. Reconnect to sync with Vitecare.';
      markBrowserOffline(msg);
      return { ok: false, status: 0, offline: true, error: msg };
    }

    const controller = new AbortController();
    let didTimeout = false;
    const timer = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, 45_000);

    const headers = new Headers({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    });
    if (inMemorySessionToken) {
      headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
    }

    try {
      const response = await fetch(
        resolveApiUrl(`/api/assistant/conversations/${encodeURIComponent(conversationId)}/messages/stream`),
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          credentials: 'include',
          signal: controller.signal,
        }
      );

      const contentType = response.headers.get('content-type') || '';

      // Graceful fallback to standard POST /messages if proxy/server returns JSON or 404
      if (response.status === 404 || contentType.includes('application/json')) {
        if (response.status === 404) {
          return vitecareApi.sendMessage(conversationId, payload);
        }
        const json = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          title?: string;
          assessmentId?: string;
          deduplicated?: boolean;
          personalContextUsed?: boolean;
          usedContextLabels?: string[];
          retrievalNotes?: string[];
          messages?: AssistantMessage[];
        };
        markServerHealthy();
        if (!response.ok || json.ok === false) {
          return {
            ok: false,
            status: response.status,
            error: json.error || `Request failed (${response.status})`,
          };
        }
        return {
          ok: true,
          data: {
            title: json.title || 'Conversation',
            assessmentId: json.assessmentId,
            deduplicated: json.deduplicated,
            personalContextUsed: json.personalContextUsed,
            usedContextLabels: json.usedContextLabels,
            retrievalNotes: json.retrievalNotes,
            messages: json.messages || [],
          },
        };
      }

      if (!response.ok || !response.body) {
        return vitecareApi.sendMessage(conversationId, payload);
      }

      markServerHealthy();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let finalPayload: {
        title: string;
        assessmentId?: string;
        deduplicated?: boolean;
        personalContextUsed?: boolean;
        usedContextLabels?: string[];
        retrievalNotes?: string[];
        messages: AssistantMessage[];
      } | null = null;
      let streamError: { status: number; error: string } | null = null;

      const processEventBlock = (rawBlock: string) => {
        const lines = rawBlock.split(/\r?\n/);
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
        if (dataLines.length === 0) return;
        const dataStr = dataLines.join('\n');
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(dataStr) as Record<string, unknown>;
        } catch {
          return;
        }

        if (eventName === 'start') {
          handlers.onMeta?.({
            userMessage: parsed.userMessage as AssistantMessage | undefined,
            intent: typeof parsed.intent === 'string' ? parsed.intent : undefined,
            urgencyLevel: parsed.urgencyLevel as AssistantMessage['urgencyLevel'],
            messageType: parsed.messageType as AssistantMessage['messageType'],
          });
        } else if (eventName === 'delta') {
          const text = typeof parsed.text === 'string' ? parsed.text : '';
          if (text) handlers.onDelta?.(text);
        } else if (eventName === 'complete') {
          finalPayload = {
            title: String(parsed.title || 'Conversation'),
            assessmentId:
              typeof parsed.assessmentId === 'string' ? parsed.assessmentId : undefined,
            deduplicated: Boolean(parsed.deduplicated),
            personalContextUsed:
              typeof parsed.personalContextUsed === 'boolean'
                ? parsed.personalContextUsed
                : undefined,
            usedContextLabels: Array.isArray(parsed.usedContextLabels)
              ? (parsed.usedContextLabels as string[])
              : undefined,
            retrievalNotes: Array.isArray(parsed.retrievalNotes)
              ? (parsed.retrievalNotes as string[])
              : undefined,
            messages: Array.isArray(parsed.messages)
              ? (parsed.messages as AssistantMessage[])
              : [],
          };
        } else if (eventName === 'error') {
          streamError = {
            status: typeof parsed.status === 'number' ? parsed.status : 502,
            error:
              typeof parsed.error === 'string'
                ? parsed.error
                : 'Vitecare AI could not complete your request.',
          };
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        let separatorIndex = sseBuffer.search(/\r?\n\r?\n/);
        while (separatorIndex !== -1) {
          const match = sseBuffer.match(/\r?\n\r?\n/);
          const sepLen = match ? match[0].length : 2;
          const block = sseBuffer.slice(0, separatorIndex);
          sseBuffer = sseBuffer.slice(separatorIndex + sepLen);
          if (block.trim()) processEventBlock(block);
          separatorIndex = sseBuffer.search(/\r?\n\r?\n/);
        }
      }
      if (sseBuffer.trim()) {
        processEventBlock(sseBuffer);
      }

      if (streamError) {
        return {
          ok: false,
          status: (streamError as { status: number; error: string }).status,
          error: (streamError as { status: number; error: string }).error,
        };
      }
      if (!finalPayload) {
        return {
          ok: false,
          status: 502,
          error: 'Vitecare AI stream ended unexpectedly. Please tap Retry.',
        };
      }
      return { ok: true, data: finalPayload };
    } catch (err) {
      const offlineNow = isBrowserOffline();
      const errorMsg = offlineNow
        ? 'You appear to be offline. Reconnect to sync with Vitecare.'
        : didTimeout
          ? 'Vitecare AI took too long to respond. Please tap Retry to try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to reach the Vitecare server.';
      if (offlineNow) {
        markBrowserOffline(errorMsg);
      }
      return {
        ok: false,
        status: didTimeout ? 504 : 0,
        offline: offlineNow,
        error: errorMsg,
      };
    } finally {
      clearTimeout(timer);
    }
  },

  getDocuments() {
    return apiFetch<{
      cloudinaryConfigured: boolean;
      visionConfigured: boolean;
      documents: MedicalDocumentItem[];
    }>('/api/documents');
  },

  uploadDocument(payload: {
    filename: string;
    mimeType: string;
    base64Data: string;
    documentType: MedicalDocumentItem['documentType'];
  }) {
    return apiFetch<{ deduplicated: boolean; document: MedicalDocumentItem }>('/api/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runDocumentOcr(id: string) {
    return apiFetch<{ extractedInfo: MedicalDocumentOcrInfo }>(
      `/api/documents/${encodeURIComponent(id)}/ocr`,
      { method: 'POST' }
    );
  },

  analyzeDocument(id: string) {
    return apiFetch<{
      extractedInfo: MedicalDocumentOcrInfo | null;
      aiAnalysis: MedicalDocumentAiAnalysis;
    }>(`/api/documents/${encodeURIComponent(id)}/analyze`, {
      method: 'POST',
      timeoutMs: 50_000,
    });
  },

  deleteDocument(id: string) {
    return apiFetch<{ ok: true }>(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async downloadDocument(id: string, filename: string): Promise<{ ok: true } | { ok: false; error: string }> {
    ensureNativeSessionTokenRestored();
    if (isBrowserOffline()) {
      return { ok: false, error: 'You are offline. Reconnect to download this document.' };
    }
    const headers = new Headers();
    if (inMemorySessionToken) {
      headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
    }
    try {
      const response = await fetch(
        resolveApiUrl(`/api/documents/${encodeURIComponent(id)}/download`),
        {
          headers,
          credentials: 'include',
        }
      );
      if (!response.ok) {
        const errJson = (await response.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errJson.error || `Download failed (${response.status})` };
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename || 'medical-document';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to download document.',
      };
    }
  },

  getNearbyCare(params?: {
    lat?: number;
    lng?: number;
    category?: string;
    state?: string;
    lga?: string;
    community?: string;
    q?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.lat !== undefined) qs.set('lat', String(params.lat));
    if (params?.lng !== undefined) qs.set('lng', String(params.lng));
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.state && params.state !== 'All States') qs.set('state', params.state);
    if (params?.lga && params.lga !== 'All LGAs') qs.set('lga', params.lga);
    if (params?.community && params.community.trim()) qs.set('community', params.community.trim());
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{
      ok: boolean;
      category: string;
      locationConsentVerified: boolean;
      source: 'curated-directory' | 'openstreetmap' | 'hybrid';
      facilities: CareFacility[];
      message: string;
      whoIndicators: WhoIndicatorItem[];
    }>(`/api/care/nearby${suffix}`);
  },

  getFamily() {
    return apiFetch<{
      family: { id: string; familyName: string } | null;
      members: FamilyMemberItem[];
    }>('/api/family');
  },

  addFamilyMember(payload: {
    displayName: string;
    relationship: FamilyMemberItem['relationship'];
    isMinor: boolean;
    linkedEmail?: string;
  }) {
    return apiFetch<{ member: FamilyMemberItem }>('/api/family/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  removeFamilyMember(memberId: string) {
    return apiFetch<{ ok: true }>(`/api/family/members/${encodeURIComponent(memberId)}`, {
      method: 'DELETE',
    });
  },

  getHealthContent() {
    return apiFetch<{ content: HealthContentItem[] }>('/api/medical/content');
  },

  getPlatformStatus() {
    return apiFetch<{ settings: PlatformSettingsSummary }>('/api/medical/status');
  },

  exportHealthSummary() {
    return apiFetch<{
      generatedAt: string;
      patient: Record<string, unknown>;
      summary: Record<string, unknown>;
    }>('/api/health/export-summary');
  },

  getSubscriptions() {
    return apiFetch<{
      provider: 'paystack';
      providerConfigured: boolean;
      publicKeyConfigured?: boolean;
      missingEnvVars?: string[];
      subscription: SubscriptionStatusSummary;
      entitlements?: UserEntitlementsSummary;
      catalog?: SubscriptionPlanCatalog;
      transactions?: PaymentTransactionSummary[];
    }>('/api/subscriptions');
  },

  initializePaystackPayment(
    callbackUrl?: string,
    planTier: 'individual-premium' | 'family-premium' = 'individual-premium'
  ) {
    return apiFetch<{
      provider: 'paystack';
      authorizationUrl: string;
      reference: string;
      accessCode?: string | null;
      publicKey?: string | null;
      amountMinor?: number;
      currency?: string;
    }>('/api/payments/initialize', {
      method: 'POST',
      body: JSON.stringify({ planTier, callbackUrl }),
    });
  },

  verifySubscription(
    paymentReference: string,
    planTier: 'individual-premium' | 'family-premium' = 'individual-premium'
  ) {
    return apiFetch<{ status: string; planTier: string; currentPeriodEnd?: string }>(
      '/api/subscriptions/verify',
      {
        method: 'POST',
        body: JSON.stringify({ paymentReference, planTier }),
      }
    );
  },

  getIntegrationStatus() {
    return apiFetch<{ integrations: IntegrationReadinessItem[] }>('/api/integrations/status');
  },

  probeIntegrations() {
    return apiFetch<{ testedAt: string; checks: IntegrationProbeItem[] }>('/api/integrations/test');
  },

  getNotifications() {
    return apiFetch<{
      fcmEnabled: boolean;
      fcmConfigured: boolean;
      messagingSenderId: string;
      brevoConfigured: boolean;
      notifications: Array<{
        id: string;
        notificationType: string;
        title: string;
        body: string;
        scheduledFor: string;
        deliveryStatus: string;
        readAt: string | null;
        createdAt: string;
      }>;
      deviceTokens: Array<{
        id: string;
        platform: string;
        tokenPreview: string;
        active: boolean;
        lastSeenAt: string;
      }>;
    }>('/api/notifications');
  },

  registerDeviceToken(token: string, platform: 'android' | 'web' | 'ios' = 'web') {
    return apiFetch<{ deduplicated: boolean; tokenId: string }>('/api/notifications/device-tokens', {
      method: 'POST',
      body: JSON.stringify({ token, platform }),
    });
  },

  pingHealth(options?: { force?: boolean }): Promise<HealthPingResult> {
    const status = getConnectionStatus();
    const recentlyConfirmed =
      !options?.force &&
      isServerRecentlyConfirmed(Date.now()) &&
      status.lastHealthyAt !== null &&
      Date.now() - status.lastHealthyAt < 15_000;

    if (recentlyConfirmed) {
      return Promise.resolve({
        ok: true,
        data: {
          ok: true,
          service: 'vitecare-backend',
          database: 'postgresql',
          timestamp: new Date().toISOString(),
        },
      });
    }

    if (inFlightHealthPing) {
      return inFlightHealthPing;
    }

    inFlightHealthPing = apiFetch<{
      ok: boolean;
      service: string;
      database: string;
      timestamp: string;
    }>('/api/healthz', {
      timeoutMs: isNativeCapacitorRuntime() ? 45_000 : 30_000,
      canIndicateWaking: true,
    }).finally(() => {
      inFlightHealthPing = null;
    });

    return inFlightHealthPing;
  },

  replayOfflineSyncOp(op: SafeOfflineSyncOp) {
    return apiFetch<Record<string, unknown>>(op.endpoint, {
      method: op.method,
      body: JSON.stringify(op.payload),
    });
  },

  getLocationStates() {
    return apiFetch<{
      states: Array<{
        code: string;
        name: string;
        capital: string;
        zone: string;
        lgaCount: number;
        populatedLgasCount: number;
      }>;
    }>('/api/locations/states');
  },

  getLocationLgas(state: string) {
    return apiFetch<{
      state: string;
      code: string;
      totalLgas: number;
      lgas: Array<{
        name: string;
        communityCount: number;
        coverageStatus: 'populated' | 'incomplete';
      }>;
    }>(`/api/locations/states/${encodeURIComponent(state)}/lgas`);
  },

  getLocationCommunities(state: string, lga: string) {
    return apiFetch<{
      country: string;
      state: string;
      lga: string;
      communities: string[];
      totalCount: number;
      staticCount: number;
      importedCount: number;
      coverageStatus: 'populated' | 'incomplete';
      note: string;
    }>(
      `/api/locations/states/${encodeURIComponent(state)}/lgas/${encodeURIComponent(lga)}/communities`
    );
  },

  getLocationCoverage() {
    return apiFetch<{
      summary: {
        totalStates: number;
        totalLgas: number;
        populatedLgas: number;
        incompleteLgas: number;
        totalCommunities: number;
      };
      states: Array<{
        state: string;
        code: string;
        totalLgas: number;
        populatedLgas: number;
        incompleteLgasCount: number;
        communitiesCount: number;
        missingLgas: string[];
      }>;
    }>('/api/locations/coverage');
  },
};

async function adminApiFetch<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; code?: string }
> {
  if (isBrowserOffline()) {
    return {
      ok: false,
      status: 0,
      error: 'You appear to be offline. Reconnect to reach Vitecare Admin.',
    };
  }

  const defaultTimeout = isNativeCapacitorRuntime() ? 40_000 : 30_000;
  const { timeoutMs = defaultTimeout, signal: callerSignal, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAdminToken && !headers.has('X-Admin-Authorization')) {
    headers.set('X-Admin-Authorization', `Bearer ${inMemoryAdminToken}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    const response = await fetch(resolveApiUrl(path), {
      ...fetchOptions,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') || '';
    const json = (contentType.includes('application/json') ? await response.json().catch(() => ({})) : {}) as {
      ok?: boolean;
      error?: string;
      code?: string;
    } & T;

    if (!response.ok || json.ok === false) {
      return {
        ok: false,
        status: response.status,
        error: json.error || `Admin request failed (${response.status})`,
        ...(json.code ? { code: json.code } : {}),
      };
    }

    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error connecting to Vitecare Admin API.',
    };
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export const vitecareAdminApi = {
  getAuthStatus() {
    return adminApiFetch<{
      authenticated: boolean;
      admin: AdminUserProfile | null;
      bootstrapRequired: boolean;
      extraAccountAvailable?: boolean;
      remainingBootstrapSlots?: number;
      bootstrapSecretRequired: boolean;
    }>('/api/admin/auth/status');
  },

  bootstrapSuperAdmin(payload: {
    name: string;
    email: string;
    password: string;
    bootstrapSecret?: string;
  }) {
    return adminApiFetch<{ admin: AdminUserProfile; adminSessionToken: string }>(
      '/api/admin/auth/bootstrap',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  login(payload: { email: string; password: string }) {
    return adminApiFetch<{ admin: AdminUserProfile; adminSessionToken: string }>(
      '/api/admin/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  logout() {
    return adminApiFetch<{ ok: true }>('/api/admin/auth/logout', { method: 'POST' });
  },

  getMe() {
    return adminApiFetch<{ admin: AdminUserProfile }>('/api/admin/auth/me');
  },

  getOverview() {
    return adminApiFetch<{
      stats: AdminOverviewStats;
      databaseEngine: string;
      maintenanceMode: boolean;
    }>('/api/admin/overview');
  },

  listUsers(params?: { q?: string; status?: string; planTier?: string }) {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    if (params?.planTier) qs.set('planTier', params.planTier);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminApiFetch<{ users: AdminManagedUser[] }>(`/api/admin/users${suffix}`);
  },

  updateUser(
    userId: string,
    patch: { status?: 'active' | 'suspended'; planTier?: UserProfile['planTier']; emailVerified?: boolean }
  ) {
    return adminApiFetch<{ user: AdminManagedUser }>(
      `/api/admin/users/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  listSubscriptions() {
    return adminApiFetch<{
      subscriptions: AdminSubscriptionItem[];
      payments: AdminPaymentItem[];
    }>('/api/admin/subscriptions');
  },

  updateSubscription(
    userId: string,
    patch: { planTier: UserProfile['planTier']; status: string }
  ) {
    return adminApiFetch<{ subscription: AdminSubscriptionItem }>(
      `/api/admin/subscriptions/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  listContent() {
    return adminApiFetch<{ items: HealthContentItem[] }>('/api/admin/content');
  },

  createContent(payload: {
    title: string;
    kicker?: string;
    category: string;
    summary: string;
    body?: string;
    assetId?: string;
    targetTab?: 'home' | 'assistant' | 'health' | 'care';
    published?: boolean;
  }) {
    return adminApiFetch<{ item: HealthContentItem }>('/api/admin/content', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateContent(
    id: string,
    patch: Partial<
      Pick<
        HealthContentItem,
        'title' | 'kicker' | 'category' | 'summary' | 'body' | 'assetId' | 'published'
      >
    >
  ) {
    return adminApiFetch<{ item: HealthContentItem }>(
      `/api/admin/content/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      }
    );
  },

  deleteContent(id: string) {
    return adminApiFetch<{ ok: true }>(`/api/admin/content/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getIntegrations() {
    return adminApiFetch<{
      database: { ok: boolean; engine: string };
      integrations: IntegrationReadinessItem[];
      uptimeSeconds: number;
      nodeVersion: string;
    }>('/api/admin/integrations');
  },

  probeIntegrations() {
    return adminApiFetch<{ testedAt: string; checks: IntegrationProbeItem[] }>(
      '/api/admin/integrations/probe',
      { method: 'POST' }
    );
  },

  listAdmins() {
    return adminApiFetch<{ admins: AdminUserProfile[] }>('/api/admin/admins');
  },

  createAdmin(payload: { name: string; email: string; password: string; role: AdminRole }) {
    return adminApiFetch<{ admin: AdminUserProfile }>('/api/admin/admins', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdmin(
    adminId: string,
    patch: { role?: AdminRole; status?: 'active' | 'suspended' }
  ) {
    return adminApiFetch<{ admin: AdminUserProfile | null }>(
      `/api/admin/admins/${encodeURIComponent(adminId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  listAuditLogs(params?: { outcome?: string; q?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.outcome) qs.set('outcome', params.outcome);
    if (params?.q) qs.set('q', params.q);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminApiFetch<{ logs: AdminAuditLogItem[] }>(`/api/admin/audit-logs${suffix}`);
  },

  getSettings() {
    return adminApiFetch<{ settings: PlatformSettingsSummary }>('/api/admin/settings');
  },

  updateSettings(patch: Partial<PlatformSettingsSummary>) {
    return adminApiFetch<{ settings: PlatformSettingsSummary }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },
};
