import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedUser } from '../types.ts';
import { logSecurityEvent } from '../utils/audit.ts';

export interface TargetAccessResolution {
  allowed: boolean;
  targetUserId: string;
  reason?: string;
}

/**
 * Enforces owner-only access by default, and permits family access ONLY when:
 * 1) Target belongs to the caller's verified family account AND
 * 2) Either target is a minor with guardianVerified = true, OR
 *    target adult member explicitly granted allowGuardianRead = true.
 */
export async function resolveHealthRecordAccess(
  store: VitecareStore,
  caller: AuthenticatedUser,
  requestedMemberId: string | undefined,
  ipAddress?: string
): Promise<TargetAccessResolution> {
  if (!requestedMemberId || requestedMemberId === caller.id) {
    return { allowed: true, targetUserId: caller.id };
  }

  const member = await store.getFamilyMemberById(requestedMemberId);
  if (!member) {
    await logSecurityEvent(store, {
      userId: caller.id,
      eventType: 'family_record_access_missing',
      resourceType: 'family_member',
      resourceId: requestedMemberId,
      outcome: 'denied',
      ipAddress,
    });
    return { allowed: false, targetUserId: '', reason: 'Family member not found.' };
  }

  if (member.ownerUserId !== caller.id && member.linkedUserId !== caller.id) {
    await logSecurityEvent(store, {
      userId: caller.id,
      eventType: 'cross_family_access_blocked',
      resourceType: 'family_member',
      resourceId: requestedMemberId,
      outcome: 'denied',
      ipAddress,
    });
    return { allowed: false, targetUserId: '', reason: 'Access denied.' };
  }

  if (member.linkedUserId === caller.id) {
    return { allowed: true, targetUserId: caller.id };
  }

  if (member.isMinor && member.guardianVerified && member.ownerUserId === caller.id) {
    const targetId = member.linkedUserId || member.id;
    return { allowed: true, targetUserId: targetId };
  }

  if (!member.isMinor && member.allowGuardianRead && member.linkedUserId) {
    return { allowed: true, targetUserId: member.linkedUserId };
  }

  await logSecurityEvent(store, {
    userId: caller.id,
    eventType: 'adult_member_private_record_blocked',
    resourceType: 'family_member',
    resourceId: requestedMemberId,
    outcome: 'denied',
    ipAddress,
  });
  return {
    allowed: false,
    targetUserId: '',
    reason: 'Explicit member consent or verified guardian status is required to view this record.',
  };
}
