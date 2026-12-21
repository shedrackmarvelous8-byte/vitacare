import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminUserProfile,
  AllergyRecord,
  AppTab,
  AssistantAttachment,
  ConversationThread,
  FamilyMemberItem,
  HealthContentItem,
  HealthTimelineEvent,
  IntegrationReadinessItem,
  MedicalDocumentItem,
  MedicalHistoryItem,
  MedicationRecord,
  NotificationSettings,
  PaymentTransactionSummary,
  PlatformSettingsSummary,
  PrivacySettings,
  SubscriptionPlanCatalog,
  SubscriptionStatusSummary,
  SubView,
  TestResultRecord,
  UserEntitlementsSummary,
  UserProfile,
  WomensHealthState,
} from './types/vitecare';
import {
  DEFAULT_USER_PROFILE,
  INITIAL_ALLERGIES,
  INITIAL_CONVERSATIONS,
  INITIAL_MEDICAL_HISTORY,
  INITIAL_MEDICATIONS,
  INITIAL_TEST_RESULTS,
  INITIAL_WOMENS_HEALTH,
} from './data/seedData';
import { NavigationShell } from './components/NavigationShell';
import { WelcomeOnboarding } from './components/WelcomeOnboarding';
import { HomeDashboard } from './components/HomeDashboard';
import { AIAssistantScreen } from './components/AIAssistantScreen';
import { MyHealthScreen } from './components/MyHealthScreen';
import { WomensHealthScreen } from './components/WomensHealthScreen';
import { NearbyCareScreen } from './components/NearbyCareScreen';
import { ProfileSettingsScreen } from './components/ProfileSettingsScreen';
import { PremiumScreen } from './components/PremiumScreen';
import { AdminLoginScreen } from './components/AdminLoginScreen';
import { AdminDashboardScreen } from './components/AdminDashboardScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  getConnectionStatus,
  getNativeBridge,
  markBrowserOffline,
  updateConnectionStatus,
  type VitecareConnectionStatus,
} from './config/api';
import {
  clearSafeOfflineSyncQueue,
  enqueueSafeOfflineSyncOp,
  flushSafeOfflineSyncQueue,
  getPendingOfflineSyncCount,
} from './services/offlineSync';
import {
  ensureNativeSessionTokenRestored,
  serverUserToProfile,
  setInMemoryAdminToken,
  setInMemorySessionToken,
  vitecareAdminApi,
  vitecareApi,
} from './services/apiClient';

interface AppState {
  profile: UserProfile;
  conversations: ConversationThread[];
  allergies: AllergyRecord[];
  medications: MedicationRecord[];
  history: MedicalHistoryItem[];
  testResults: TestResultRecord[];
  documents: MedicalDocumentItem[];
  timelineEvents: HealthTimelineEvent[];
  womensHealth: WomensHealthState;
  notifications: NotificationSettings;
  privacy: PrivacySettings;
  familyMembers: FamilyMemberItem[];
  integrations: IntegrationReadinessItem[];
  subscription: SubscriptionStatusSummary | null;
  entitlements: UserEntitlementsSummary | null;
  subscriptionCatalog: SubscriptionPlanCatalog | null;
  paymentTransactions: PaymentTransactionSummary[];
  paystackConfigured: boolean;
  paystackPublicKeyConfigured: boolean;
  paystackMissingEnvVars: string[];
  healthContent: HealthContentItem[];
  platformStatus: PlatformSettingsSummary | null;
}

function buildGuestFallbackState(onboarded: boolean): AppState {
  return {
    profile: {
      ...DEFAULT_USER_PROFILE,
      accountMode: 'guest',
      onboarded,
    },
    conversations: INITIAL_CONVERSATIONS,
    allergies: INITIAL_ALLERGIES,
    medications: INITIAL_MEDICATIONS,
    history: INITIAL_MEDICAL_HISTORY,
    testResults: INITIAL_TEST_RESULTS,
    documents: [],
    timelineEvents: [],
    womensHealth: INITIAL_WOMENS_HEALTH,
    notifications: {
      medicationReminders: true,
      appointmentAlerts: true,
      cyclePredictions: true,
      educationalDigest: false,
    },
    privacy: {
      shareAnonymizedInsights: false,
      biometricAppLock: false,
      autoClearChatAfter30Days: true,
    },
    familyMembers: [],
    integrations: [],
    subscription: null,
    entitlements: null,
    subscriptionCatalog: null,
    paymentTransactions: [],
    paystackConfigured: false,
    paystackPublicKeyConfigured: false,
    paystackMissingEnvVars: ['PAYSTACK_SECRET_KEY', 'PAYSTACK_PUBLIC_KEY'],
    healthContent: [],
    platformStatus: null,
  };
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Unable to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');
  });
  const [adminProfile, setAdminProfile] = useState<AdminUserProfile | null>(null);
  const [adminBooting, setAdminBooting] = useState<boolean>(true);

  const [state, setState] = useState<AppState>(() => buildGuestFallbackState(autostart));
  const [booting, setBooting] = useState(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }
    return true;
  });
  const [slowBoot, setSlowBoot] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<VitecareConnectionStatus>(() =>
    getConnectionStatus()
  );
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() =>
    getPendingOfflineSyncCount()
  );
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [subView, setSubView] = useState<SubView>('none');
  const [activeThreadId, setActiveThreadId] = useState<string>(
    () => INITIAL_CONVERSATIONS[0]?.id || 'thread-1'
  );
  const [assistantPrefill, setAssistantPrefill] = useState<string | undefined>(undefined);
  const [globalError, setGlobalError] = useState('');
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const lastAuthHydrateAtRef = useRef<number>(0);

  const isAuthenticated = state.profile.accountMode === 'signed-in';

  const refreshPublicPlatformData = useCallback(async () => {
    const [contentRes, statusRes] = await Promise.all([
      vitecareApi.getHealthContent(),
      vitecareApi.getPlatformStatus(),
    ]);
    setState((prev) => ({
      ...prev,
      healthContent: contentRes.ok ? contentRes.data.content : prev.healthContent,
      platformStatus: statusRes.ok ? statusRes.data.settings : prev.platformStatus,
    }));
  }, []);

  const refreshSubscriptionState = useCallback(async () => {
    if (!isAuthenticated) return;
    const subRes = await vitecareApi.getSubscriptions();
    if (subRes.ok) {
      setState((prev) => ({
        ...prev,
        subscription: subRes.data.subscription,
        entitlements: subRes.data.entitlements || null,
        subscriptionCatalog: subRes.data.catalog || null,
        paymentTransactions: subRes.data.transactions || [],
        paystackConfigured: Boolean(subRes.data.providerConfigured),
        paystackPublicKeyConfigured: Boolean(subRes.data.publicKeyConfigured),
        paystackMissingEnvVars: subRes.data.missingEnvVars || [],
        profile: subRes.data.subscription?.planTier
          ? { ...prev.profile, planTier: subRes.data.subscription.planTier }
          : prev.profile,
      }));
    }
  }, [isAuthenticated]);

  const hydrateAuthenticatedSession = useCallback(async () => {
    const sessRes = await vitecareApi.getSession();
    if (!sessRes.ok || !sessRes.data.authenticated || !sessRes.data.user) {
      return false;
    }

    const [
      healthRes,
      whRes,
      convRes,
      docsRes,
      timelineRes,
      famRes,
      subRes,
      intRes,
      contentRes,
      statusRes,
    ] = await Promise.all([
      vitecareApi.getHealthRecords(),
      vitecareApi.getWomensHealth(),
      vitecareApi.getConversations(),
      vitecareApi.getDocuments(),
      vitecareApi.getHealthTimeline(),
      vitecareApi.getFamily(),
      vitecareApi.getSubscriptions(),
      vitecareApi.getIntegrationStatus(),
      vitecareApi.getHealthContent(),
      vitecareApi.getPlatformStatus(),
    ]);

    const userPayload = sessRes.data.user;
    const conversations = convRes.ok ? convRes.data.conversations : [];

    setState({
      profile: serverUserToProfile(userPayload),
      notifications: userPayload.notifications,
      privacy: userPayload.privacy,
      allergies: healthRes.ok ? healthRes.data.allergies : [],
      medications: healthRes.ok ? healthRes.data.medications : [],
      history: healthRes.ok ? healthRes.data.history : [],
      testResults: healthRes.ok ? healthRes.data.testResults : [],
      womensHealth: whRes.ok ? whRes.data.womensHealth : INITIAL_WOMENS_HEALTH,
      conversations,
      documents: docsRes.ok ? docsRes.data.documents : [],
      timelineEvents: timelineRes.ok ? timelineRes.data.events : [],
      familyMembers: famRes.ok ? famRes.data.members : [],
      subscription: subRes.ok ? subRes.data.subscription : null,
      entitlements: subRes.ok ? subRes.data.entitlements || null : null,
      subscriptionCatalog: subRes.ok ? subRes.data.catalog || null : null,
      paymentTransactions: subRes.ok ? subRes.data.transactions || [] : [],
      paystackConfigured: subRes.ok ? Boolean(subRes.data.providerConfigured) : false,
      paystackPublicKeyConfigured: subRes.ok ? Boolean(subRes.data.publicKeyConfigured) : false,
      paystackMissingEnvVars: subRes.ok ? subRes.data.missingEnvVars || [] : [],
      integrations: intRes.ok ? intRes.data.integrations : [],
      healthContent: contentRes.ok ? contentRes.data.content : [],
      platformStatus: statusRes.ok ? statusRes.data.settings : null,
    });

    if (conversations[0]?.id) {
      setActiveThreadId(conversations[0].id);
    } else {
      setActiveThreadId('');
    }
    lastAuthHydrateAtRef.current = Date.now();
    return true;
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const path = window.location.pathname;
      setIsAdminRoute(path === '/admin' || path.startsWith('/admin/'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const syncPendingAndRefresh = useCallback(
    async (options?: { forcePing?: boolean }) => {
      if (syncInFlightRef.current && !options?.forcePing) {
        return syncInFlightRef.current;
      }

      const task = (async () => {
        const health = await vitecareApi.pingHealth({ force: Boolean(options?.forcePing) });
        if (!health.ok) return;

        if (getPendingOfflineSyncCount() > 0) {
          await flushSafeOfflineSyncQueue((op) => vitecareApi.replayOfflineSyncOp(op));
          setPendingSyncCount(getPendingOfflineSyncCount());
        }

        const signedIn = await hydrateAuthenticatedSession();
        if (!signedIn) {
          await refreshPublicPlatformData();
        }
      })().finally(() => {
        if (syncInFlightRef.current === task) {
          syncInFlightRef.current = null;
        }
      });

      syncInFlightRef.current = task;
      return task;
    },
    [hydrateAuthenticatedSession, refreshPublicPlatformData]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      updateConnectionStatus({ online: true, lastError: null });
      void syncPendingAndRefresh({ forcePing: true });
    };
    const onOffline = () => {
      markBrowserOffline();
      setBooting(false);
    };
    const onConnChange = (event: Event) => {
      const detail = (event as CustomEvent<VitecareConnectionStatus>).detail;
      if (detail) setConnectionStatus(detail);
    };
    const onQueueChange = (event: Event) => {
      const detail = (event as CustomEvent<{ pendingCount?: number }>).detail;
      setPendingSyncCount(detail?.pendingCount ?? getPendingOfflineSyncCount());
    };
    const onNativeReady = () => {
      const restored = ensureNativeSessionTokenRestored();
      const recentlyHydrated = Date.now() - lastAuthHydrateAtRef.current < 15_000;
      if (restored && navigator.onLine !== false && !recentlyHydrated) {
        void syncPendingAndRefresh();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('vitecare:connection', onConnChange);
    window.addEventListener('vitecare:syncQueueChanged', onQueueChange);
    window.addEventListener('vitecareNativeReady', onNativeReady);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('vitecare:connection', onConnChange);
      window.removeEventListener('vitecare:syncQueueChanged', onQueueChange);
      window.removeEventListener('vitecareNativeReady', onNativeReady);
    };
  }, [syncPendingAndRefresh]);

  useEffect(() => {
    let active = true;
    const slowTimer = window.setTimeout(() => {
      if (active) setSlowBoot(true);
    }, 3500);

    (async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (active) setBooting(false);
        return;
      }

      const signedIn = await hydrateAuthenticatedSession();
      if (!active) return;
      if (signedIn && getPendingOfflineSyncCount() > 0) {
        await flushSafeOfflineSyncQueue((op) => vitecareApi.replayOfflineSyncOp(op));
        if (active) {
          setPendingSyncCount(getPendingOfflineSyncCount());
          await hydrateAuthenticatedSession();
        }
      }
      if (!signedIn) {
        const [intRes, contentRes, statusRes] = await Promise.all([
          vitecareApi.getIntegrationStatus(),
          vitecareApi.getHealthContent(),
          vitecareApi.getPlatformStatus(),
        ]);
        if (active) {
          const paystackInt = intRes.ok
            ? intRes.data.integrations.find((i) => i.id === 'paystack')
            : undefined;
          setState((prev) => ({
            ...prev,
            integrations: intRes.ok ? intRes.data.integrations : prev.integrations,
            paystackConfigured: paystackInt ? paystackInt.configured : prev.paystackConfigured,
            paystackMissingEnvVars: paystackInt
              ? paystackInt.missingEnvVars
              : prev.paystackMissingEnvVars,
            paystackPublicKeyConfigured: paystackInt
              ? !paystackInt.missingEnvVars.includes('PAYSTACK_PUBLIC_KEY')
              : prev.paystackPublicKeyConfigured,
            healthContent: contentRes.ok ? contentRes.data.content : prev.healthContent,
            platformStatus: statusRes.ok ? statusRes.data.settings : prev.platformStatus,
          }));
        }
      }
      if (active) setBooting(false);
    })();
    return () => {
      active = false;
      window.clearTimeout(slowTimer);
    };
  }, [hydrateAuthenticatedSession]);

  useEffect(() => {
    if (!isAdminRoute) {
      setAdminBooting(false);
      return;
    }
    let active = true;
    setAdminBooting(true);
    vitecareAdminApi.getAuthStatus().then((res) => {
      if (!active) return;
      if (res.ok && res.data.authenticated && res.data.admin) {
        setAdminProfile(res.data.admin);
      } else {
        setAdminProfile(null);
      }
      setAdminBooting(false);
    });
    return () => {
      active = false;
    };
  }, [isAdminRoute]);

  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    const registerNativeToken = (token?: string) => {
      const clean = token?.trim();
      if (!clean || clean.length < 12) return;
      void vitecareApi.registerDeviceToken(clean, 'android');
    };

    const nativeWin = window as Window & { __VITECARE_NATIVE_FCM_TOKEN__?: string };
    const bridgeToken = getNativeBridge()?.getFcmToken?.();
    registerNativeToken(nativeWin.__VITECARE_NATIVE_FCM_TOKEN__ || bridgeToken);

    const onNativeFcmToken = (event: Event) => {
      const custom = event as CustomEvent<{ token?: string }>;
      registerNativeToken(custom.detail?.token);
    };
    window.addEventListener('vitecareFcmToken', onNativeFcmToken);
    return () => window.removeEventListener('vitecareFcmToken', onNativeFcmToken);
  }, [isAuthenticated]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const applyNotificationRoute = (detail?: { notificationType?: string; route?: string }) => {
      if (!detail) return;
      const target = detail.route || detail.notificationType || '';
      if (!target) return;
      if (target === 'womens-health' || target === 'cycle') {
        setActiveTab('health');
        setSubView('womens-health');
      } else if (target === 'health' || target === 'medication') {
        setActiveTab('health');
        setSubView('none');
      } else if (target === 'care' || target === 'appointment') {
        setActiveTab('care');
        setSubView('none');
      } else if (target === 'assistant') {
        setActiveTab('assistant');
        setSubView('none');
      } else if (target === 'profile') {
        setActiveTab('profile');
        setSubView('none');
      } else if (target === 'premium') {
        setActiveTab('premium');
        setSubView('none');
      } else if (target === 'home') {
        setActiveTab('home');
        setSubView('none');
      }
    };

    const nativeWin = window as Window & {
      __VITECARE_PENDING_NOTIFICATION__?: { notificationType?: string; route?: string };
    };
    if (nativeWin.__VITECARE_PENDING_NOTIFICATION__) {
      applyNotificationRoute(nativeWin.__VITECARE_PENDING_NOTIFICATION__);
      delete nativeWin.__VITECARE_PENDING_NOTIFICATION__;
    }

    const pendingJson = getNativeBridge()?.consumePendingNotificationJson?.();
    if (pendingJson) {
      try {
        applyNotificationRoute(
          JSON.parse(pendingJson) as { notificationType?: string; route?: string }
        );
      } catch {
        // Ignore malformed bridge notification payload
      }
    }

    const onNotificationTap = (event: Event) => {
      const custom = event as CustomEvent<{ notificationType?: string; route?: string }>;
      applyNotificationRoute(custom.detail);
    };
    window.addEventListener('vitecareNotificationTap', onNotificationTap);
    return () => window.removeEventListener('vitecareNotificationTap', onNotificationTap);
  }, []);

  const handleOpenAdmin = () => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/admin') {
      window.history.pushState({}, '', '/admin');
    }
    setIsAdminRoute(true);
  };

  const handleExitAdminToApp = () => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      window.history.pushState({}, '', '/');
    }
    setIsAdminRoute(false);
    void refreshPublicPlatformData();
  };

  const handleSelectTab = (tab: AppTab, prefillSymptom?: string) => {
    setActiveTab(tab);
    setSubView('none');
    setGlobalError('');
    if (prefillSymptom) {
      setAssistantPrefill(prefillSymptom);
    }
  };

  const handleOpenWomensHealth = () => {
    setActiveTab('health');
    setSubView('womens-health');
  };

  const handleCreateThread = async (categoryLabel: string, title?: string): Promise<string | void> => {
    if (isAuthenticated) {
      const res = await vitecareApi.createConversation(categoryLabel, title);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
      setState((prev) => ({
        ...prev,
        conversations: [res.data.conversation, ...prev.conversations],
      }));
      setActiveThreadId(res.data.conversation.id);
      return res.data.conversation.id;
    }

    const id = `thread-${Date.now()}`;
    const newThread: ConversationThread = {
      id,
      title: title || `New ${categoryLabel}`,
      updatedAt: 'Just now',
      category: categoryLabel,
      messages: [],
    };
    setState((prev) => ({
      ...prev,
      conversations: [newThread, ...prev.conversations],
    }));
    setActiveThreadId(id);
    return id;
  };

  const handleDeleteThread = async (id: string) => {
    if (isAuthenticated) {
      const res = await vitecareApi.deleteConversation(id);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
    }
    setState((prev) => {
      const remaining = prev.conversations.filter((c) => c.id !== id);
      if (activeThreadId === id) {
        setActiveThreadId(remaining[0]?.id || '');
      }
      return {
        ...prev,
        conversations: remaining,
      };
    });
  };

  const refreshTimelineIfSignedIn = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await vitecareApi.getHealthTimeline();
    if (res.ok) {
      setState((prev) => ({ ...prev, timelineEvents: res.data.events }));
    }
  }, [isAuthenticated]);

  const handleSendMessageLive = async (
    threadId: string,
    content: string,
    category: string,
    attachments: AssistantAttachment[],
    usePersonalHealthContext?: boolean,
    clientMessageId?: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const opKey = clientMessageId || `cm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tempUserId = `temp-user-${opKey}`;
    const tempAssistantId = `temp-assistant-${opKey}`;
    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const tempUserMsg = {
      id: tempUserId,
      role: 'user' as const,
      timestamp: nowLabel,
      content,
      category,
      attachments: attachments.length > 0 ? attachments : undefined,
      clientMessageId: opKey,
      status: 'sent' as const,
    };

    // Show user's message immediately without waiting for network or AI completion.
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((thread) =>
        thread.id === threadId
          ? {
              ...thread,
              updatedAt: 'Just now',
              messages: thread.messages.some((m) => m.id === tempUserId || (m.role === 'user' && m.clientMessageId === opKey))
                ? thread.messages
                : [...thread.messages, tempUserMsg],
            }
          : thread
      ),
    }));

    const res = await vitecareApi.streamMessage(
      threadId,
      {
        content,
        category,
        attachments,
        usePersonalHealthContext,
        clientMessageId: opKey,
      },
      {
        onMeta: (meta) => {
          if (meta.urgencyLevel === 'emergency' || meta.messageType === 'emergency') {
            setState((prev) => ({
              ...prev,
              conversations: prev.conversations.map((thread) => {
                if (thread.id !== threadId) return thread;
                const exists = thread.messages.some((m) => m.id === tempAssistantId);
                if (exists) {
                  return {
                    ...thread,
                    messages: thread.messages.map((m) =>
                      m.id === tempAssistantId
                        ? {
                            ...m,
                            urgencyLevel: meta.urgencyLevel ?? m.urgencyLevel,
                            messageType: meta.messageType ?? m.messageType,
                          }
                        : m
                    ),
                  };
                }
                return {
                  ...thread,
                  messages: [
                    ...thread.messages,
                    {
                      id: tempAssistantId,
                      role: 'assistant' as const,
                      timestamp: nowLabel,
                      content: '',
                      category,
                      urgencyLevel: meta.urgencyLevel,
                      messageType: meta.messageType,
                      status: 'streaming' as const,
                    },
                  ],
                };
              }),
            }));
          }
        },
        onDelta: (deltaText) => {
          if (!deltaText) return;
          setState((prev) => ({
            ...prev,
            conversations: prev.conversations.map((thread) => {
              if (thread.id !== threadId) return thread;
              const hasPlaceholder = thread.messages.some((m) => m.id === tempAssistantId);
              if (hasPlaceholder) {
                return {
                  ...thread,
                  messages: thread.messages.map((m) =>
                    m.id === tempAssistantId
                      ? { ...m, content: `${m.content}${deltaText}`, status: 'streaming' as const }
                      : m
                  ),
                };
              }
              return {
                ...thread,
                messages: [
                  ...thread.messages,
                  {
                    id: tempAssistantId,
                    role: 'assistant' as const,
                    timestamp: nowLabel,
                    content: deltaText,
                    category,
                    status: 'streaming' as const,
                  },
                ],
              };
            }),
          }));
        },
      }
    );

    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((thread) =>
          thread.id === threadId
            ? {
                ...thread,
                messages: thread.messages.filter(
                  (m) => m.id !== tempUserId && m.id !== tempAssistantId
                ),
              }
            : thread
        ),
      }));
      return { ok: false, error: errRes.error };
    }

    const taggedMessages = res.data.messages.map((msg) =>
      msg.role === 'assistant' && res.data.usedContextLabels?.length
        ? { ...msg, usedContextLabels: res.data.usedContextLabels, status: 'sent' as const }
        : { ...msg, status: 'sent' as const }
    );
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((thread) => {
        if (thread.id !== threadId) return thread;
        const cleaned = thread.messages.filter(
          (m) => m.id !== tempUserId && m.id !== tempAssistantId
        );
        return {
          ...thread,
          title: res.data.title || thread.title,
          updatedAt: 'Just now',
          messages: [
            ...cleaned,
            ...taggedMessages.filter(
              (nm) => !cleaned.some((existing) => existing.id === nm.id)
            ),
          ],
        };
      }),
    }));
    void refreshTimelineIfSignedIn().catch(() => {
      // Non-blocking background refresh
    });
    return { ok: true };
  };

  const handleUploadDocument = async (
    file: File,
    documentType: MedicalDocumentItem['documentType']
  ): Promise<{ ok: true; document: MedicalDocumentItem } | { ok: false; error: string }> => {
    if (file.size > 5 * 1024 * 1024) {
      return { ok: false, error: 'Selected file exceeds the 5 MB limit.' };
    }
    const base64Data = await readFileAsBase64(file);
    const res = await vitecareApi.uploadDocument({
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      base64Data,
      documentType,
    });
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      return { ok: false, error: errRes.error };
    }
    setState((prev) => {
      const exists = prev.documents.some((d) => d.id === res.data.document.id);
      return {
        ...prev,
        documents: exists ? prev.documents : [res.data.document, ...prev.documents],
      };
    });
    await refreshTimelineIfSignedIn();
    return { ok: true, document: res.data.document };
  };

  const handleRunDocumentOcr = async (id: string) => {
    const res = await vitecareApi.runDocumentOcr(id);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setGlobalError(errRes.error);
      return;
    }
    setState((prev) => ({
      ...prev,
      documents: prev.documents.map((d) =>
        d.id === id ? { ...d, extractedInfo: res.data.extractedInfo } : d
      ),
    }));
    await refreshTimelineIfSignedIn();
  };

  const handleAnalyzeDocument = async (
    id: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!isAuthenticated) {
      return { ok: false, error: 'Sign in to run AI document explanation.' };
    }
    const res = await vitecareApi.analyzeDocument(id);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      return { ok: false, error: errRes.error };
    }
    setState((prev) => ({
      ...prev,
      documents: prev.documents.map((d) =>
        d.id === id
          ? {
              ...d,
              extractedInfo: res.data.extractedInfo ?? d.extractedInfo,
              aiAnalysis: res.data.aiAnalysis,
            }
          : d
      ),
    }));
    void refreshTimelineIfSignedIn().catch(() => {
      // Non-blocking background refresh
    });
    return { ok: true };
  };

  const handleDeleteDocument = async (id: string) => {
    const res = await vitecareApi.deleteDocument(id);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setGlobalError(errRes.error);
      return;
    }
    setState((prev) => ({
      ...prev,
      documents: prev.documents.filter((d) => d.id !== id),
    }));
    await refreshTimelineIfSignedIn();
  };

  const handleAddAllergy = async (record: AllergyRecord): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.addAllergy(record);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({ ...prev, allergies: [res.data.allergy, ...prev.allergies] }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({ ...prev, allergies: [record, ...prev.allergies] }));
    return true;
  };

  const handleUpdateAllergy = async (
    id: string,
    patch: Partial<Pick<AllergyRecord, 'allergen' | 'reaction' | 'severity' | 'recordedDate'>>
  ): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.updateAllergy(id, patch);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({
        ...prev,
        allergies: prev.allergies.map((a) => (a.id === id ? res.data.allergy : a)),
      }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({
      ...prev,
      allergies: prev.allergies.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    }));
    return true;
  };

  const handleRemoveAllergy = async (id: string) => {
    if (isAuthenticated) {
      const res = await vitecareApi.deleteAllergy(id);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
    }
    setState((prev) => ({ ...prev, allergies: prev.allergies.filter((a) => a.id !== id) }));
    await refreshTimelineIfSignedIn();
  };

  const handleAddMedication = async (record: MedicationRecord): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.addMedication(record);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({
        ...prev,
        medications: [res.data.medication, ...prev.medications],
      }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({ ...prev, medications: [record, ...prev.medications] }));
    return true;
  };

  const handleUpdateMedication = async (
    id: string,
    patch: Partial<Omit<MedicationRecord, 'id'>>
  ): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.updateMedication(id, patch);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({
        ...prev,
        medications: prev.medications.map((m) => (m.id === id ? res.data.medication : m)),
      }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({
      ...prev,
      medications: prev.medications.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    }));
    return true;
  };

  const handleToggleMedication = async (id: string) => {
    if (isAuthenticated) {
      const res = await vitecareApi.toggleMedication(id);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
      setState((prev) => ({
        ...prev,
        medications: prev.medications.map((m) =>
          m.id === id ? { ...m, active: res.data.active } : m
        ),
      }));
      await refreshTimelineIfSignedIn();
      return;
    }
    setState((prev) => ({
      ...prev,
      medications: prev.medications.map((m) => (m.id === id ? { ...m, active: !m.active } : m)),
    }));
  };

  const handleRemoveMedication = async (id: string) => {
    if (isAuthenticated) {
      const res = await vitecareApi.deleteMedication(id);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
    }
    setState((prev) => ({
      ...prev,
      medications: prev.medications.filter((m) => m.id !== id),
    }));
    await refreshTimelineIfSignedIn();
  };

  const handleAddHistoryRecord = async (record: Omit<MedicalHistoryItem, 'id'>): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.addMedicalHistory(record);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({ ...prev, history: [res.data.item, ...prev.history] }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({
      ...prev,
      history: [{ id: `hist-${Date.now()}`, ...record }, ...prev.history],
    }));
    return true;
  };

  const handleUpdateHistoryRecord = async (
    id: string,
    patch: Partial<Omit<MedicalHistoryItem, 'id'>>
  ): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.updateMedicalHistory(id, patch);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({
        ...prev,
        history: prev.history.map((h) => (h.id === id ? res.data.item : h)),
      }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({
      ...prev,
      history: prev.history.map((h) => (h.id === id ? { ...h, ...patch } : h)),
    }));
    return true;
  };

  const handleDeleteHistoryRecord = async (id: string) => {
    if (isAuthenticated) {
      const res = await vitecareApi.deleteMedicalHistory(id);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
    }
    setState((prev) => ({ ...prev, history: prev.history.filter((h) => h.id !== id) }));
    await refreshTimelineIfSignedIn();
  };

  const handleAddTestResult = async (record: Omit<TestResultRecord, 'id'>): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.addTestResult(record);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({ ...prev, testResults: [res.data.testResult, ...prev.testResults] }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({
      ...prev,
      testResults: [{ id: `lab-${Date.now()}`, ...record }, ...prev.testResults],
    }));
    return true;
  };

  const handleUpdateTestResult = async (
    id: string,
    patch: Partial<Omit<TestResultRecord, 'id'>>
  ): Promise<boolean> => {
    if (isAuthenticated) {
      const res = await vitecareApi.updateTestResult(id, patch);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return false;
      }
      setGlobalError('');
      setState((prev) => ({
        ...prev,
        testResults: prev.testResults.map((t) => (t.id === id ? res.data.testResult : t)),
      }));
      await refreshTimelineIfSignedIn();
      return true;
    }
    setState((prev) => ({
      ...prev,
      testResults: prev.testResults.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
    return true;
  };

  const handleDeleteTestResult = async (id: string) => {
    if (isAuthenticated) {
      const res = await vitecareApi.deleteTestResult(id);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setGlobalError(errRes.error);
        return;
      }
    }
    setState((prev) => ({
      ...prev,
      testResults: prev.testResults.filter((t) => t.id !== id),
    }));
    await refreshTimelineIfSignedIn();
  };

  const handleUpdateWomensHealth = async (next: WomensHealthState) => {
    setState((prev) => ({ ...prev, womensHealth: next }));
    if (!isAuthenticated) return;

    const payload = {
      lastPeriodStartISO: next.lastPeriodStartISO,
      averageCycleLength: next.averageCycleLength,
      averagePeriodLength: next.averagePeriodLength,
      cycleRegularity: next.cycleRegularity,
      remindersEnabled: next.remindersEnabled,
      reminderDaysBefore: next.reminderDaysBefore,
    };

    const res = await vitecareApi.updateWomensHealth(payload);
    if (!res.ok && (res.offline || res.status === 0)) {
      enqueueSafeOfflineSyncOp({
        key: 'womens_health_update',
        endpoint: '/api/womens-health',
        method: 'PUT',
        payload,
      });
      return;
    }

    if (next.logs[0]) {
      await vitecareApi.saveCycleLog(next.logs[0]);
    }
  };

  const handleUpdateProfile = async (next: UserProfile) => {
    setState((prev) => ({ ...prev, profile: next }));
    if (!isAuthenticated) return;
    const payload = {
      name: next.name,
      age: next.age,
      bloodType: next.bloodType,
      heightCm: next.heightCm,
      weightKg: next.weightKg,
      emergencyContactName: next.emergencyContactName,
      emergencyContactPhone: next.emergencyContactPhone,
      locationState: next.locationState ?? '',
      locationLga: next.locationLga ?? '',
      locationCommunity: next.locationCommunity ?? '',
      consents: next.consents,
    };
    const res = await vitecareApi.updateMe(payload);
    if (res.ok) {
      setState((prev) => ({ ...prev, profile: serverUserToProfile(res.data.user) }));
    } else if (res.offline || res.status === 0) {
      enqueueSafeOfflineSyncOp({
        key: 'profile_update',
        endpoint: '/api/auth/me',
        method: 'PUT',
        payload,
      });
    }
  };

  const handleSaveLocation = async (next: {
    state: string;
    lga: string;
    community: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const cleanState = next.state.trim();
    const cleanLga = cleanState ? next.lga.trim() : '';
    const cleanCommunity = cleanState && cleanLga ? next.community.trim() : '';
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        locationState: cleanState,
        locationLga: cleanLga,
        locationCommunity: cleanCommunity,
      },
    }));
    if (!isAuthenticated) return { ok: true };
    const payload = {
      locationState: cleanState,
      locationLga: cleanLga,
      locationCommunity: cleanCommunity,
    };
    const res = await vitecareApi.updateMe(payload);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string; offline?: boolean; status: number };
      if (errRes.offline || errRes.status === 0) {
        enqueueSafeOfflineSyncOp({
          key: 'location_update',
          endpoint: '/api/auth/me',
          method: 'PUT',
          payload,
        });
        return { ok: true };
      }
      return { ok: false, error: errRes.error };
    }
    setState((prev) => ({ ...prev, profile: serverUserToProfile(res.data.user) }));
    return { ok: true };
  };

  const handleUpdateNotifications = async (notifications: NotificationSettings) => {
    setState((prev) => ({ ...prev, notifications }));
    if (!isAuthenticated) return;
    const res = await vitecareApi.updateMe({ notifications });
    if (!res.ok && (res.offline || res.status === 0)) {
      enqueueSafeOfflineSyncOp({
        key: 'notifications_update',
        endpoint: '/api/auth/me',
        method: 'PUT',
        payload: { notifications },
      });
    }
  };

  const handleUpdatePrivacy = async (privacy: PrivacySettings) => {
    setState((prev) => ({ ...prev, privacy }));
    if (!isAuthenticated) return;
    const res = await vitecareApi.updateMe({ privacy });
    if (!res.ok && (res.offline || res.status === 0)) {
      enqueueSafeOfflineSyncOp({
        key: 'privacy_update',
        endpoint: '/api/auth/me',
        method: 'PUT',
        payload: { privacy },
      });
    }
  };

  const handleLogout = async () => {
    clearSafeOfflineSyncQueue();
    setPendingSyncCount(0);
    await vitecareApi.logout();
    setInMemorySessionToken(null);
    const [intRes, contentRes, statusRes] = await Promise.all([
      vitecareApi.getIntegrationStatus(),
      vitecareApi.getHealthContent(),
      vitecareApi.getPlatformStatus(),
    ]);
    const guest = buildGuestFallbackState(false);
    if (intRes.ok) {
      guest.integrations = intRes.data.integrations;
    }
    if (contentRes.ok) {
      guest.healthContent = contentRes.data.content;
    }
    if (statusRes.ok) {
      guest.platformStatus = statusRes.data.settings;
    }
    setState(guest);
    setActiveTab('home');
    setSubView('none');
  };

  if (isAdminRoute) {
    if (adminBooting) {
      return (
        <div className="min-h-dvh bg-[#FFF9F6] text-[#2A1F1D] flex items-center justify-center">
          <p className="text-[16px] font-medium text-[#5C4B47]">Loading Vitecare Admin…</p>
        </div>
      );
    }
    if (adminProfile) {
      return (
        <ErrorBoundary>
          <AdminDashboardScreen
            admin={adminProfile}
            onLoggedOut={() => {
              setInMemoryAdminToken(null);
              setAdminProfile(null);
            }}
            onExitToApp={handleExitAdminToApp}
          />
        </ErrorBoundary>
      );
    }
    return (
      <ErrorBoundary>
        <AdminLoginScreen
          onAuthenticated={(admin) => setAdminProfile(admin)}
          onExitToApp={handleExitAdminToApp}
        />
      </ErrorBoundary>
    );
  }

  if (booting) {
    return (
      <div className="min-h-dvh bg-[#FFF9F6] text-[#2A1F1D] flex items-center justify-center p-6">
        <div className="max-w-sm w-full text-center space-y-4">
          <img
            src="/icon-192.png"
            alt="Vitecare"
            className="w-16 h-16 mx-auto rounded-2xl shadow-xs bg-white object-contain"
          />
          <p className="text-[16px] font-semibold text-[#2A1F1D]">
            {slowBoot || connectionStatus.wakingServer
              ? 'Waking Vitecare server…'
              : 'Loading Vitecare…'}
          </p>
          {slowBoot && (
            <div className="space-y-3">
              <p className="text-[14px] text-[#5C4B47]">
                Our server is starting up from standby. This usually takes a few seconds.
              </p>
              <button
                type="button"
                onClick={() => setBooting(false)}
                className="min-h-[42px] px-4 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] border border-[#EFE1DA] text-[#9B2F21] text-[14px] font-semibold"
              >
                Continue Offline for Now
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!state.profile.onboarded) {
    return (
      <ErrorBoundary>
        <WelcomeOnboarding
          profile={state.profile}
          isOffline={!connectionStatus.online || (!connectionStatus.serverReachable && !connectionStatus.wakingServer)}
          onRetryConnection={() => void syncPendingAndRefresh({ forcePing: true })}
          onCompleteGuest={(updatedProfile) =>
            setState((prev) => ({ ...prev, profile: updatedProfile }))
          }
          onAuthenticated={async () => {
            await hydrateAuthenticatedSession();
            setActiveTab('home');
          }}
          onOpenAdmin={handleOpenAdmin}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
    <NavigationShell
      activeTab={activeTab}
      subView={subView}
      onSelectTab={(tab) => handleSelectTab(tab)}
      onOpenAssistant={() => handleSelectTab('assistant')}
      onOpenAdmin={handleOpenAdmin}
      userName={state.profile.name}
      isOffline={!connectionStatus.online || (!connectionStatus.serverReachable && !connectionStatus.wakingServer)}
      isWakingServer={connectionStatus.wakingServer}
      pendingSyncCount={pendingSyncCount}
      onRetryConnection={() => void syncPendingAndRefresh({ forcePing: true })}
    >
      {globalError && (
        <div
          role="alert"
          className="mb-4 rounded-2xl bg-[#FBE8E8] border border-[#F0C6C6] px-4 py-3 text-[14px] font-medium text-[#8E2416]"
        >
          {globalError}
        </div>
      )}

      {activeTab === 'home' && (
        <HomeDashboard
          profile={state.profile}
          medications={state.medications}
          testResults={state.testResults}
          womensHealth={state.womensHealth}
          allergyCount={state.allergies.length}
          healthContent={state.healthContent}
          platformStatus={state.platformStatus}
          entitlements={state.entitlements}
          onNavigateTab={handleSelectTab}
          onOpenWomensHealth={handleOpenWomensHealth}
        />
      )}

      {activeTab === 'assistant' && (
        <AIAssistantScreen
          isAuthenticated={isAuthenticated}
          sharePersonalHealthContext={state.profile.consents.sharePersonalHealthContext ?? true}
          onTogglePersonalHealthContext={(nextVal) =>
            handleUpdateProfile({
              ...state.profile,
              consents: {
                ...state.profile.consents,
                sharePersonalHealthContext: nextVal,
              },
            })
          }
          conversations={state.conversations}
          activeThreadId={activeThreadId}
          prefillPrompt={assistantPrefill}
          onConsumePrefill={() => setAssistantPrefill(undefined)}
          onSelectThread={setActiveThreadId}
          onCreateThread={handleCreateThread}
          onDeleteThread={handleDeleteThread}
          onSendMessageLive={handleSendMessageLive}
          onUploadDocument={handleUploadDocument}
          onOpenSignIn={() => handleSelectTab('profile')}
        />
      )}

      {activeTab === 'health' && subView === 'womens-health' && (
        <WomensHealthScreen
          state={state.womensHealth}
          isPremium={state.profile.planTier !== 'free'}
          onUpdateState={handleUpdateWomensHealth}
          onBack={() => setSubView('none')}
          onOpenPremium={() => handleSelectTab('premium')}
        />
      )}

      {activeTab === 'health' && subView === 'none' && (
        <MyHealthScreen
          isAuthenticated={isAuthenticated}
          profile={state.profile}
          allergies={state.allergies}
          medications={state.medications}
          history={state.history}
          testResults={state.testResults}
          documents={state.documents}
          timelineEvents={state.timelineEvents}
          onUpdateBloodType={(bloodType) =>
            handleUpdateProfile({ ...state.profile, bloodType })
          }
          onAddAllergy={handleAddAllergy}
          onUpdateAllergy={handleUpdateAllergy}
          onRemoveAllergy={handleRemoveAllergy}
          onAddMedication={handleAddMedication}
          onUpdateMedication={handleUpdateMedication}
          onToggleMedication={handleToggleMedication}
          onRemoveMedication={handleRemoveMedication}
          onAddHistoryRecord={handleAddHistoryRecord}
          onUpdateHistoryRecord={handleUpdateHistoryRecord}
          onDeleteHistoryRecord={handleDeleteHistoryRecord}
          onAddTestResult={handleAddTestResult}
          onUpdateTestResult={handleUpdateTestResult}
          onDeleteTestResult={handleDeleteTestResult}
          onUploadDocument={handleUploadDocument}
          onRunDocumentOcr={handleRunDocumentOcr}
          onAnalyzeDocument={handleAnalyzeDocument}
          onDeleteDocument={handleDeleteDocument}
          onOpenWomensHealth={handleOpenWomensHealth}
          onOpenPremium={() => handleSelectTab('premium')}
        />
      )}

      {activeTab === 'care' && (
        <NearbyCareScreen
          isAuthenticated={isAuthenticated}
          locationConsentEnabled={state.profile.consents.locationForNearbyCare}
          savedLocation={{
            state: state.profile.locationState || '',
            lga: state.profile.locationLga || '',
            community: state.profile.locationCommunity || '',
          }}
          onSaveLocation={handleSaveLocation}
        />
      )}

      {activeTab === 'premium' && (
        <PremiumScreen
          isAuthenticated={isAuthenticated}
          profile={state.profile}
          subscription={state.subscription}
          entitlements={state.entitlements}
          catalog={state.subscriptionCatalog}
          transactions={state.paymentTransactions}
          providerConfigured={state.paystackConfigured}
          publicKeyConfigured={state.paystackPublicKeyConfigured}
          missingEnvVars={state.paystackMissingEnvVars}
          onOpenSignIn={() =>
            setState((prev) => ({
              ...prev,
              profile: { ...prev.profile, onboarded: false },
            }))
          }
          onRefreshSubscription={refreshSubscriptionState}
          onVerifySubscription={async (paymentReference, planTier) => {
            const res = await vitecareApi.verifySubscription(paymentReference, planTier);
            if (!res.ok) {
              const errRes = res as { ok: false; error: string };
              return { ok: false, error: errRes.error };
            }
            await hydrateAuthenticatedSession();
            return { ok: true };
          }}
        />
      )}

      {activeTab === 'profile' && (
        <ProfileSettingsScreen
          isAuthenticated={isAuthenticated}
          profile={state.profile}
          notifications={state.notifications}
          privacy={state.privacy}
          familyMembers={state.familyMembers}
          integrations={state.integrations}
          subscription={state.subscription}
          onUpdateProfile={handleUpdateProfile}
          onUpdateNotifications={handleUpdateNotifications}
          onUpdatePrivacy={handleUpdatePrivacy}
          onAddFamilyMember={async (payload) => {
            const res = await vitecareApi.addFamilyMember(payload);
            if (!res.ok) {
              const errRes = res as { ok: false; error: string };
              return { ok: false, error: errRes.error };
            }
            setState((prev) => ({
              ...prev,
              familyMembers: [...prev.familyMembers, res.data.member],
            }));
            return { ok: true };
          }}
          onRemoveFamilyMember={async (memberId) => {
            const res = await vitecareApi.removeFamilyMember(memberId);
            if (res.ok) {
              setState((prev) => ({
                ...prev,
                familyMembers: prev.familyMembers.filter((m) => m.id !== memberId),
              }));
            }
          }}
          onVerifySubscription={async (paymentReference) => {
            const res = await vitecareApi.verifySubscription(paymentReference);
            if (!res.ok) {
              const errRes = res as { ok: false; error: string };
              return { ok: false, error: errRes.error };
            }
            await hydrateAuthenticatedSession();
            return { ok: true };
          }}
          onRefreshSession={async () => {
            await hydrateAuthenticatedSession();
          }}
          onLogout={handleLogout}
          onReplayWelcome={() =>
            setState((prev) => ({
              ...prev,
              profile: { ...prev.profile, onboarded: false },
            }))
          }
          onOpenPremium={() => handleSelectTab('premium')}
          onOpenAdmin={handleOpenAdmin}
        />
      )}
    </NavigationShell>
    </ErrorBoundary>
  );
}
