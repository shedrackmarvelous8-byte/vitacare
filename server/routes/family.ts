import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAuth } from '../middleware/auth.ts';
import { newId } from '../utils/crypto.ts';
import { logSecurityEvent } from '../utils/audit.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import { isSubscriptionActive } from '../utils/entitlements.ts';

export function createFamilyRouter(store: VitecareStore): Router {
  const router = Router();
  router.use(requireAuth(store));

  router.get('/', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const family = await store.getFamilyByOwner(user.id);
    if (!family) {
      res.json({ ok: true, family: null, members: [] });
      return;
    }

    const members = await store.getFamilyMembers(family.id);
    res.json({ ok: true, family, members });
  }));

  router.post('/members', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const relationship =
      req.body?.relationship === 'spouse' ||
      req.body?.relationship === 'parent' ||
      req.body?.relationship === 'child' ||
      req.body?.relationship === 'dependent'
        ? req.body.relationship
        : 'dependent';
    const isMinor = Boolean(req.body?.isMinor);
    const guardianVerified = isMinor ? Boolean(req.body?.guardianVerified ?? true) : false;
    const linkedEmail =
      typeof req.body?.linkedEmail === 'string' ? req.body.linkedEmail.trim().toLowerCase() : '';

    if (displayName.length < 2 || displayName.length > 100) {
      res.status(400).json({ ok: false, error: 'Member display name is required.' });
      return;
    }

    let family = await store.getFamilyByOwner(user.id);
    const now = new Date().toISOString();
    if (!family) {
      family = {
        id: newId('fam'),
        ownerUserId: user.id,
        familyName: `${user.name.split(' ')[0] || 'My'} Household`,
        createdAt: now,
      };
      await store.createFamily(family);
    }

    const [existingMembers, settings, sub] = await Promise.all([
      store.getFamilyMembers(family.id),
      store.getSystemSettings(),
      store.getSubscription(user.id),
    ]);

    const premiumActive = isSubscriptionActive(user, sub);
    const effectiveTier = premiumActive
      ? sub?.planTier && sub.planTier !== 'free'
        ? sub.planTier
        : user.planTier
      : 'free';
    const memberLimit =
      effectiveTier === 'family-premium'
        ? settings.familyPremiumMemberLimit
        : effectiveTier === 'individual-premium'
          ? 4
          : settings.freeFamilyMemberLimit;

    if (memberLimit !== null && existingMembers.length >= memberLimit) {
      await logSecurityEvent(store, {
        userId: user.id,
        eventType: 'family_member_limit_exceeded',
        resourceType: 'family',
        resourceId: family.id,
        outcome: 'denied',
        ipAddress: req.ip,
        details: { currentCount: existingMembers.length, limit: memberLimit, planTier: effectiveTier },
      });
      res.status(403).json({
        ok: false,
        code: 'PREMIUM_REQUIRED',
        error: `Your ${effectiveTier === 'free' ? 'Free' : 'current'} plan allows up to ${memberLimit} household members. Upgrade to Vitecare Premium to add more family profiles.`,
      });
      return;
    }

    let linkedUserId: string | null = null;
    if (linkedEmail) {
      const found = await store.findUserByEmail(linkedEmail);
      linkedUserId = found?.id || null;
    }

    // Adult members ALWAYS start with allowGuardianRead = false to protect private medical records
    const allowGuardianRead = isMinor && guardianVerified;

    const member = {
      id: newId('mem'),
      familyId: family.id,
      ownerUserId: user.id,
      linkedUserId,
      displayName,
      relationship,
      isMinor,
      guardianVerified,
      allowGuardianRead,
      allowEmergencyCardRead: true,
      createdAt: now,
    };

    await store.addFamilyMember(member);

    await logSecurityEvent(store, {
      userId: user.id,
      eventType: 'family_member_added',
      resourceType: 'family_member',
      resourceId: member.id,
      outcome: 'allowed',
      ipAddress: req.ip,
      details: { relationship, isMinor },
    });

    res.status(201).json({ ok: true, member });
  }));

  router.patch('/members/:memberId/permissions', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const memberId = String(req.params.memberId || '');
    const member = await store.getFamilyMemberById(memberId);

    if (!member) {
      res.status(404).json({ ok: false, error: 'Family member not found.' });
      return;
    }

    // Adult privacy boundary: only the linked adult themselves (NOT the family owner) may enable reading their private health records
    if (!member.isMinor && typeof req.body?.allowGuardianRead === 'boolean') {
      if (member.linkedUserId !== user.id) {
        await logSecurityEvent(store, {
          userId: user.id,
          eventType: 'adult_consent_override_blocked',
          resourceType: 'family_member',
          resourceId: memberId,
          outcome: 'denied',
          ipAddress: req.ip,
        });
        res.status(403).json({
          ok: false,
          error:
            'Only the adult member themselves can grant permission to view their private health records.',
        });
        return;
      }
      await store.updateFamilyMemberPermissions(memberId, {
        allowGuardianRead: req.body.allowGuardianRead,
      });
    }

    if (member.ownerUserId === user.id && typeof req.body?.allowEmergencyCardRead === 'boolean') {
      await store.updateFamilyMemberPermissions(memberId, {
        allowEmergencyCardRead: req.body.allowEmergencyCardRead,
      });
    }

    res.json({ ok: true });
  }));

  router.delete('/members/:memberId', asyncRoute<AuthenticatedRequest>(async (req, res) => {
    const user = req.user!;
    const memberId = String(req.params.memberId || '');
    const deleted = await store.deleteFamilyMember(memberId, user.id);

    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Removable family member not found.' });
      return;
    }
    res.json({ ok: true });
  }));

  return router;
}
