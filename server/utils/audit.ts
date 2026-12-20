import type { VitecareStore } from '../db/store.ts';
import { newId } from '../utils/crypto.ts';

export async function logSecurityEvent(
  store: VitecareStore,
  params: {
    userId?: string | null;
    eventType: string;
    resourceType?: string;
    resourceId?: string;
    outcome: 'allowed' | 'denied' | 'warning';
    ipAddress?: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    await store.addAuditLog({
      id: newId('aud'),
      userId: params.userId ?? null,
      eventType: params.eventType,
      resourceType: params.resourceType ?? null,
      resourceId: params.resourceId ?? null,
      outcome: params.outcome,
      ipAddress: params.ipAddress ?? null,
      details: params.details ?? null,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Audit logging should never crash primary request handling
  }
}
