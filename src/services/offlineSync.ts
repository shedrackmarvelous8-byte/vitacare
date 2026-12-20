export type SafeOfflineOpKey =
  | 'profile_update'
  | 'notifications_update'
  | 'privacy_update'
  | 'location_update'
  | 'womens_health_update';

export interface SafeOfflineSyncOp {
  key: SafeOfflineOpKey;
  endpoint: '/api/auth/me' | '/api/womens-health';
  method: 'PUT';
  payload: Record<string, unknown>;
  queuedAt: string;
}

const OFFLINE_QUEUE_STORAGE_KEY = 'vitecare_offline_sync_queue_v1';

function readQueue(): SafeOfflineSyncOp[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SafeOfflineSyncOp[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(ops: SafeOfflineSyncOp[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (ops.length === 0) {
      window.localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(ops));
    }
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(
    new CustomEvent('vitecare:syncQueueChanged', { detail: { pendingCount: ops.length } })
  );
}

export function getPendingOfflineSyncCount(): number {
  return readQueue().length;
}

export function getPendingOfflineSyncOps(): SafeOfflineSyncOp[] {
  return readQueue();
}

export function enqueueSafeOfflineSyncOp(op: Omit<SafeOfflineSyncOp, 'queuedAt'>): number {
  const existing = readQueue().filter((item) => item.key !== op.key);
  const next: SafeOfflineSyncOp[] = [
    ...existing,
    {
      ...op,
      queuedAt: new Date().toISOString(),
    },
  ];
  writeQueue(next);
  return next.length;
}

export function clearSafeOfflineSyncQueue(): void {
  writeQueue([]);
}

export async function flushSafeOfflineSyncQueue(
  executeOp: (op: SafeOfflineSyncOp) => Promise<{ ok: boolean; status?: number }>
): Promise<{ flushed: number; remaining: number }> {
  const ops = readQueue();
  if (ops.length === 0) {
    return { flushed: 0, remaining: 0 };
  }

  const remaining: SafeOfflineSyncOp[] = [];
  let flushed = 0;

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    const result = await executeOp(op);
    if (result.ok) {
      flushed += 1;
    } else {
      // Keep failed/offline ops in queue (unless permanently unauthorized/bad request 4xx)
      if (result.status && result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429) {
        continue;
      }
      remaining.push(op, ...ops.slice(i + 1));
      break;
    }
  }

  writeQueue(remaining);
  return { flushed, remaining: remaining.length };
}
