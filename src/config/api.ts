export const PRODUCTION_API_ORIGIN = 'https://vitacare-zcob.onrender.com';

export const RECENT_HEALTH_WINDOW_MS = 5 * 60_000;

export type ConnectionPhase = 'unknown' | 'connected' | 'waking' | 'offline';

export interface VitecareConnectionStatus {
  online: boolean;
  wakingServer: boolean;
  serverReachable: boolean;
  phase: ConnectionPhase;
  lastHealthyAt: number | null;
  lastError: string | null;
}

type VitecareNativeBridge = {
  getStoredSessionToken?: () => string;
  setStoredSessionToken?: (token: string) => void;
  clearStoredSessionToken?: () => void;
  getFcmToken?: () => string;
  consumePendingNotificationJson?: () => string;
  openExternalUrl?: (url: string) => void;
  openAppSettings?: () => void;
  openLocationSettings?: () => void;
  getMicrophonePermissionState?: () => 'granted' | 'denied' | 'permanently_denied' | 'not_requested';
  requestMicrophonePermission?: () => void;
  isSpeechRecognitionAvailable?: () => boolean;
  startSpeechRecognition?: (lang: string) => void;
  stopSpeechRecognition?: () => void;
  getLocationPermissionState?: () => 'granted' | 'denied' | 'permanently_denied' | 'not_requested';
  isLocationServicesEnabled?: () => boolean;
  requestLocationPermission?: () => void;
  getCurrentLocation?: (timeoutMs?: number) => void;
};

type CapacitorWindow = Window & {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
  VitecareNative?: VitecareNativeBridge;
};

const LOCAL_LOOPBACK_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i;

function createInitialConnectionStatus(): VitecareConnectionStatus {
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  return {
    online: isOnline,
    wakingServer: false,
    serverReachable: isOnline,
    phase: isOnline ? 'unknown' : 'offline',
    lastHealthyAt: null,
    lastError: null,
  };
}

let currentConnectionStatus: VitecareConnectionStatus = createInitialConnectionStatus();

function sanitizeOrigin(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === 'MY_APP_URL') return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as CapacitorWindow;
  if (typeof win.Capacitor?.isNativePlatform === 'function' && win.Capacitor.isNativePlatform()) {
    return true;
  }
  const proto = window.location?.protocol || '';
  if (proto === 'capacitor:' || proto === 'ionic:') {
    return true;
  }
  const host = window.location?.hostname || '';
  const port = window.location?.port || '';
  // Capacitor Android serves bundled dist assets at https://localhost (port empty)
  if (host === 'localhost' && port === '' && Boolean(win.VitecareNative || win.Capacitor)) {
    return true;
  }
  return host === 'localhost' && port === '' && proto === 'https:';
}

export function getApiBaseUrl(): string {
  const envBase = sanitizeOrigin(
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL
  );
  const isNative = isNativeCapacitorRuntime();

  if (envBase) {
    // Never ship localhost/loopback backend endpoints into a native APK
    if (isNative && LOCAL_LOOPBACK_REGEX.test(envBase)) {
      return PRODUCTION_API_ORIGIN;
    }
    return envBase;
  }

  if (isNative) {
    return PRODUCTION_API_ORIGIN;
  }

  return '';
}

export function resolveApiUrl(path: string): string {
  if (!path) return getApiBaseUrl();
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function getNativeBridge(): VitecareNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as CapacitorWindow;
  return win.VitecareNative || null;
}

export function getConnectionStatus(): VitecareConnectionStatus {
  return { ...currentConnectionStatus };
}

export function isServerRecentlyConfirmed(nowMs = Date.now()): boolean {
  return Boolean(
    currentConnectionStatus.online &&
      currentConnectionStatus.serverReachable &&
      currentConnectionStatus.lastHealthyAt !== null &&
      nowMs - currentConnectionStatus.lastHealthyAt < RECENT_HEALTH_WINDOW_MS
  );
}

export function shouldArmWakingBanner(params: {
  canIndicateWaking?: boolean;
  nowMs?: number;
}): boolean {
  if (!params.canIndicateWaking) return false;
  const nowMs = params.nowMs ?? Date.now();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return !isServerRecentlyConfirmed(nowMs);
}

export function markServerHealthy(nowMs = Date.now()): void {
  updateConnectionStatus({
    online: true,
    wakingServer: false,
    serverReachable: true,
    phase: 'connected',
    lastHealthyAt: nowMs,
    lastError: null,
  });
}

export function markServerWaking(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  updateConnectionStatus({
    online: true,
    wakingServer: true,
    phase: 'waking',
    lastError: null,
  });
}

export function markBrowserOffline(errorMsg = 'You appear to be offline. Reconnect to sync with Vitecare.'): void {
  updateConnectionStatus({
    online: false,
    wakingServer: false,
    serverReachable: false,
    phase: 'offline',
    lastError: errorMsg,
  });
}

export function markServerUnreachable(errorMsg: string, offlineNow = false): void {
  updateConnectionStatus({
    online: !offlineNow,
    wakingServer: false,
    serverReachable: false,
    phase: offlineNow ? 'offline' : 'unknown',
    lastError: errorMsg,
  });
}

export function resetConnectionStatusForTests(initial?: Partial<VitecareConnectionStatus>): void {
  currentConnectionStatus = {
    ...createInitialConnectionStatus(),
    ...initial,
  };
}

export function updateConnectionStatus(patch: Partial<VitecareConnectionStatus>): void {
  const next: VitecareConnectionStatus = {
    ...currentConnectionStatus,
    ...patch,
  };
  if (
    next.online === currentConnectionStatus.online &&
    next.wakingServer === currentConnectionStatus.wakingServer &&
    next.serverReachable === currentConnectionStatus.serverReachable &&
    next.phase === currentConnectionStatus.phase &&
    next.lastHealthyAt === currentConnectionStatus.lastHealthyAt &&
    next.lastError === currentConnectionStatus.lastError
  ) {
    return;
  }
  currentConnectionStatus = next;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vitecare:connection', { detail: next }));
  }
}
