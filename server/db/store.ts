import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type {
  AuthenticatedUser,
  ConsentPreferencesDto,
  FacilityOverviewStats,
  NotificationSettingsDto,
  PrivacySettingsDto,
  StoredFacilityOutreachLog,
  StoredFacilityStatusAudit,
  StoredHealthcareFacility,
} from '../types.ts';
import { POSTGRES_SCHEMA_SQL } from './postgresSchema.ts';
import { newId } from '../utils/crypto.ts';
import { DEFAULT_SYSTEM_SETTINGS, type SystemSettingsPayload } from '../utils/entitlements.ts';

export interface StoredUserRecord extends AuthenticatedUser {
  firebaseUid?: string | null;
  passwordHash: string;
  emailVerificationTokenHash?: string | null;
  emailVerificationCodeExpiresAt?: string | null;
  emailVerificationAttempts?: number;
  emailVerificationSentAt?: string | null;
  emailVerificationResendCount?: number;
  emailVerificationResendWindowStart?: string | null;
}

function mergeDefined<T extends object>(existing: T, patch: Partial<NoInfer<T>>): T {
  const next = { ...existing };
  for (const key of Object.keys(patch) as Array<keyof T>) {
    const value = patch[key];
    if (value !== undefined) {
      next[key] = value as T[keyof T];
    }
  }
  return next;
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return val;
  if (val === null || val === undefined) return '';
  const parsed = new Date(String(val));
  return Number.isNaN(parsed.getTime()) ? String(val) : parsed.toISOString();
}

function normalizeRowTimestamps<T extends Record<string, unknown>>(
  row: T,
  keys: readonly (keyof T)[]
): T {
  const copy = { ...row };
  for (const key of keys) {
    const value = copy[key];
    if (value !== null && value !== undefined) {
      copy[key] = toIsoString(value) as T[keyof T];
    }
  }
  return copy;
}

export interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface StoredPasswordReset {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface StoredAllergy {
  id: string;
  userId: string;
  allergen: string;
  reaction: string;
  severity: 'Mild' | 'Moderate' | 'Severe' | 'Unknown';
  recordedDate: string;
  createdAt: string;
}

export interface StoredMedication {
  id: string;
  userId: string;
  name: string;
  dosage: string;
  schedule: string;
  purpose: string;
  startDate?: string | null;
  endDate?: string | null;
  prescribingClinician?: string | null;
  active: boolean;
  createdAt: string;
}

export interface StoredMedicalHistory {
  id: string;
  userId: string;
  date: string;
  title: string;
  category:
    | 'Consultation'
    | 'Vaccination'
    | 'Condition'
    | 'Procedure'
    | 'Diagnosis'
    | 'Family History'
    | 'Health Note';
  provider: string;
  summary: string;
  status?: string | null;
  createdAt: string;
}

export interface StoredTestResult {
  id: string;
  userId: string;
  date: string;
  testName: string;
  value: string;
  unit?: string | null;
  referenceRange: string;
  status:
    | 'Within Range'
    | 'Borderline'
    | 'Follow-up Recommended'
    | 'High'
    | 'Low'
    | 'Unclear';
  notes: string;
  relatedAssetId?: string | null;
  createdAt: string;
}

export interface StoredConversation {
  id: string;
  userId: string;
  title: string;
  category: string;
  updatedAt: string;
  createdAt: string;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  category?: string | null;
  attachments?: unknown[] | null;
  followUpQuestions?: string[] | null;
  safetyWarning?: string | null;
  recommendations?: string[] | null;
  relatedAssetId?: string | null;
  assessmentId?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface StoredAssessment {
  id: string;
  userId: string;
  conversationId: string;
  reportedSymptoms: string;
  followUpAnswers: unknown[];
  riskFactors: Record<string, unknown>;
  outcome: string;
  urgencyLevel: 'self-care' | 'routine-visit' | 'urgent-care' | 'emergency';
  safetyWarnings: string[];
  recommendations: string[];
  followUpInfo: string;
  aiProvider: string;
  createdAt: string;
}

export type StoredDocumentType =
  | 'lab-report'
  | 'blood-test'
  | 'exam-report'
  | 'prescription'
  | 'discharge-summary'
  | 'imaging'
  | 'symptom-photo'
  | 'other';

export interface StoredDocument {
  id: string;
  userId: string;
  originalName: string;
  storageProvider: 'cloudinary' | 'cloudinary-pending';
  cloudinaryPublicId?: string | null;
  cloudinarySecureUrl?: string | null;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  documentType: StoredDocumentType;
  extractedInfo?: Record<string, unknown> | null;
  aiAnalysis?: Record<string, unknown> | null;
  accessScope: 'owner-only' | 'guardian-view' | 'family-shared';
  previewDataBase64?: string | null;
  createdAt: string;
}

export interface StoredWomensHealthProfile {
  userId: string;
  lastPeriodStartISO: string;
  averageCycleLength: number;
  averagePeriodLength: number;
  cycleRegularity: 'Regular' | 'Variable' | 'Irregular';
  remindersEnabled: boolean;
  reminderDaysBefore: number;
  updatedAt: string;
}

export interface StoredWomensHealthLog {
  id: string;
  userId: string;
  dateISO: string;
  flow: 'None' | 'Light' | 'Medium' | 'Heavy';
  symptoms: string[];
  notes: string;
  updatedAt: string;
}

export interface StoredNotification {
  id: string;
  userId: string;
  notificationType: 'medication' | 'cycle' | 'appointment' | 'system' | 'security';
  title: string;
  body: string;
  scheduledFor: string;
  deliveryStatus: 'pending' | 'sent' | 'failed' | 'cancelled';
  readAt: string | null;
  dedupeKey: string;
  createdAt: string;
}

export interface StoredDeviceToken {
  id: string;
  userId: string;
  platform: 'android' | 'web' | 'ios';
  fcmToken: string;
  active: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface StoredSubscription {
  id: string;
  userId: string;
  planTier: 'free' | 'individual-premium' | 'family-premium';
  status: 'inactive' | 'pending_verification' | 'active' | 'past_due' | 'cancelled';
  billingCurrency: string;
  monthlyPriceMinor: number | null;
  provider: string;
  providerSubscriptionRef: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  updatedAt: string;
}

export interface StoredPaymentTransaction {
  id: string;
  userId: string;
  paymentReference: string;
  provider: string;
  eventType: string;
  planTier: string;
  amountMinor: number;
  currency: string;
  status: 'pending' | 'verified' | 'rejected' | 'duplicate';
  signatureVerified: boolean;
  rawPayloadHash: string;
  verifiedAt: string | null;
  createdAt: string;
}

export interface StoredFamilyAccount {
  id: string;
  ownerUserId: string;
  familyName: string;
  createdAt: string;
}

export interface StoredFamilyMember {
  id: string;
  familyId: string;
  ownerUserId: string;
  linkedUserId: string | null;
  displayName: string;
  relationship: 'self' | 'spouse' | 'parent' | 'child' | 'dependent';
  isMinor: boolean;
  guardianVerified: boolean;
  allowGuardianRead: boolean;
  allowEmergencyCardRead: boolean;
  createdAt: string;
}

export interface StoredAuditLog {
  id: string;
  userId: string | null;
  eventType: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: 'allowed' | 'denied' | 'warning';
  ipAddress: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export type AdminRole = 'super_admin' | 'admin' | 'support_staff';

export interface StoredAdminUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: AdminRole;
  status: 'active' | 'suspended';
  createdBy: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredAdminSession {
  id: string;
  adminId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface StoredHealthContent {
  id: string;
  title: string;
  kicker: string;
  category: string;
  summary: string;
  body: string;
  assetId: string;
  targetTab: 'home' | 'assistant' | 'health' | 'care';
  published: boolean;
  authorAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOverviewStats {
  totalUsers: number;
  verifiedUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  activeSessions: number;
  totalAssessments: number;
  totalConversations: number;
  totalDocuments: number;
  activeSubscriptions: number;
  verifiedPaymentsCount: number;
  verifiedRevenueMinor: number;
  publishedContentCount: number;
  totalAdmins: number;
}

export interface AdminManagedUserSummary extends StoredUserRecord {
  role: 'patient' | AdminRole;
  adminRole: AdminRole | null;
  subscriptionStatus: StoredSubscription['status'] | 'inactive';
  subscriptionPeriodEnd: string | null;
}

export interface AdminUserListResult {
  users: AdminManagedUserSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminUserDetailResult {
  user: AdminManagedUserSummary;
  adminAccount: Omit<StoredAdminUser, 'passwordHash'> | null;
  subscription: StoredSubscription | null;
  payments: StoredPaymentTransaction[];
  activity: {
    assessmentsCount: number;
    conversationsCount: number;
    messagesCount: number;
    documentsCount: number;
    allergiesCount: number;
    medicationsCount: number;
    historyCount: number;
    testResultsCount: number;
    activeSessionsCount: number;
    lastSessionAt: string | null;
  };
  recentAuditLogs: StoredAuditLog[];
}

export interface VitecareStore {
  readonly backendType: 'postgresql' | 'migrated-snapshot';
  healthCheck(): Promise<{ ok: boolean; engine: string }>;
  findUserByEmail(email: string): Promise<StoredUserRecord | null>;
  findUserById(id: string): Promise<StoredUserRecord | null>;
  findUserByFirebaseUid(uid: string): Promise<StoredUserRecord | null>;
  createUser(user: StoredUserRecord): Promise<void>;
  updateUserProfile(
    userId: string,
    patch: Partial<{
      firebaseUid: string | null;
      name: string;
      emailVerified: boolean;
      emailVerificationTokenHash: string | null;
      emailVerificationCodeExpiresAt: string | null;
      emailVerificationAttempts: number;
      emailVerificationSentAt: string | null;
      emailVerificationResendCount: number;
      emailVerificationResendWindowStart: string | null;
      passwordHash: string;
      age: number;
      bloodType: string;
      heightCm: number;
      weightKg: number;
      emergencyContactName: string;
      emergencyContactPhone: string;
      locationState: string;
      locationLga: string;
      locationCommunity: string;
      planTier: StoredUserRecord['planTier'];
      consents: ConsentPreferencesDto;
      notifications: NotificationSettingsDto;
      privacy: PrivacySettingsDto;
      updatedAt: string;
    }>
  ): Promise<StoredUserRecord | null>;

  createSession(session: StoredSession): Promise<void>;
  getSessionByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  getSessionAndUserByTokenHash(
    tokenHash: string
  ): Promise<{ session: StoredSession; user: StoredUserRecord } | null>;
  revokeSession(sessionId: string, revokedAt: string): Promise<void>;
  revokeAllUserSessions(userId: string, revokedAt: string): Promise<void>;

  createPasswordReset(reset: StoredPasswordReset): Promise<void>;
  getPasswordResetByTokenHash(tokenHash: string): Promise<StoredPasswordReset | null>;
  markPasswordResetUsed(id: string, usedAt: string): Promise<void>;

  getAllergies(userId: string): Promise<StoredAllergy[]>;
  addAllergy(record: StoredAllergy): Promise<void>;
  updateAllergy(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredAllergy, 'allergen' | 'reaction' | 'severity' | 'recordedDate'>>
  ): Promise<StoredAllergy | null>;
  deleteAllergy(id: string, userId: string): Promise<boolean>;

  getMedications(userId: string): Promise<StoredMedication[]>;
  addMedication(record: StoredMedication): Promise<void>;
  updateMedication(
    id: string,
    userId: string,
    patch: Partial<
      Pick<
        StoredMedication,
        'name' | 'dosage' | 'schedule' | 'purpose' | 'startDate' | 'endDate' | 'prescribingClinician' | 'active'
      >
    >
  ): Promise<StoredMedication | null>;
  toggleMedication(id: string, userId: string): Promise<StoredMedication | null>;
  deleteMedication(id: string, userId: string): Promise<boolean>;

  getMedicalHistory(userId: string): Promise<StoredMedicalHistory[]>;
  addMedicalHistory(record: StoredMedicalHistory): Promise<void>;
  updateMedicalHistory(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredMedicalHistory, 'date' | 'title' | 'category' | 'provider' | 'summary' | 'status'>>
  ): Promise<StoredMedicalHistory | null>;
  deleteMedicalHistory(id: string, userId: string): Promise<boolean>;

  getTestResults(userId: string): Promise<StoredTestResult[]>;
  addTestResult(record: StoredTestResult): Promise<void>;
  updateTestResult(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredTestResult, 'date' | 'testName' | 'value' | 'unit' | 'referenceRange' | 'status' | 'notes'>>
  ): Promise<StoredTestResult | null>;
  deleteTestResult(id: string, userId: string): Promise<boolean>;

  getConversations(userId: string): Promise<StoredConversation[]>;
  getConversation(id: string, userId: string): Promise<StoredConversation | null>;
  createConversation(conv: StoredConversation): Promise<void>;
  updateConversation(id: string, userId: string, title: string, category: string, updatedAt: string): Promise<void>;
  deleteConversation(id: string, userId: string): Promise<boolean>;
  getConversationMessages(conversationId: string, userId: string): Promise<StoredMessage[]>;
  addMessage(msg: StoredMessage): Promise<void>;

  addAssessment(asm: StoredAssessment): Promise<void>;
  getAssessments(userId: string): Promise<StoredAssessment[]>;

  getDocuments(userId: string): Promise<StoredDocument[]>;
  getDocumentByChecksum(userId: string, checksum: string): Promise<StoredDocument | null>;
  getDocumentById(id: string): Promise<StoredDocument | null>;
  addDocument(doc: StoredDocument): Promise<void>;
  updateDocumentOcr(id: string, userId: string, extractedInfo: Record<string, unknown>): Promise<void>;
  updateDocumentAnalysis(id: string, userId: string, aiAnalysis: Record<string, unknown>): Promise<void>;
  deleteDocument(id: string, userId: string): Promise<boolean>;

  getWomensHealthProfile(userId: string): Promise<StoredWomensHealthProfile | null>;
  upsertWomensHealthProfile(profile: StoredWomensHealthProfile): Promise<void>;
  getWomensHealthLogs(userId: string): Promise<StoredWomensHealthLog[]>;
  upsertWomensHealthLog(log: StoredWomensHealthLog): Promise<void>;

  getNotifications(userId: string): Promise<StoredNotification[]>;
  findNotificationByDedupeKey(userId: string, dedupeKey: string): Promise<StoredNotification | null>;
  addNotification(ntf: StoredNotification): Promise<void>;
  markNotificationRead(id: string, userId: string, readAt: string): Promise<boolean>;

  getDeviceTokens(userId: string): Promise<StoredDeviceToken[]>;
  upsertDeviceToken(token: StoredDeviceToken): Promise<{ deduplicated: boolean; tokenId: string }>;
  deactivateDeviceToken(id: string, userId: string): Promise<boolean>;

  getSubscription(userId: string): Promise<StoredSubscription | null>;
  upsertSubscription(sub: StoredSubscription): Promise<void>;
  getPaymentTransactions(userId: string): Promise<StoredPaymentTransaction[]>;
  getPaymentByReference(reference: string): Promise<StoredPaymentTransaction | null>;
  recordPaymentAndActivateSubscription(params: {
    tx: StoredPaymentTransaction;
    periodStart: string;
    periodEnd: string;
  }): Promise<void>;

  getFamilyByOwner(ownerUserId: string): Promise<StoredFamilyAccount | null>;
  createFamily(fam: StoredFamilyAccount): Promise<void>;
  getFamilyMembers(familyId: string): Promise<StoredFamilyMember[]>;
  getFamilyMemberById(memberId: string): Promise<StoredFamilyMember | null>;
  addFamilyMember(member: StoredFamilyMember): Promise<void>;
  updateFamilyMemberPermissions(
    memberId: string,
    patch: { allowGuardianRead?: boolean; allowEmergencyCardRead?: boolean }
  ): Promise<void>;
  deleteFamilyMember(memberId: string, ownerUserId: string): Promise<boolean>;

  addAuditLog(log: StoredAuditLog): Promise<void>;
  getRecentAuditLogs(userId: string): Promise<StoredAuditLog[]>;

  // Admin RBAC, CMS, Settings, and Platform Overview
  countAdmins(): Promise<number>;
  findAdminByEmail(email: string): Promise<StoredAdminUser | null>;
  findAdminById(id: string): Promise<StoredAdminUser | null>;
  listAdmins(): Promise<StoredAdminUser[]>;
  createAdmin(admin: StoredAdminUser): Promise<void>;
  updateAdmin(
    id: string,
    patch: Partial<Pick<StoredAdminUser, 'name' | 'role' | 'status' | 'passwordHash' | 'lastLoginAt' | 'updatedAt'>>
  ): Promise<StoredAdminUser | null>;
  createAdminSession(session: StoredAdminSession): Promise<void>;
  getAdminSessionByTokenHash(tokenHash: string): Promise<StoredAdminSession | null>;
  revokeAdminSession(sessionId: string, revokedAt: string): Promise<void>;
  revokeAllAdminSessions(adminId: string, revokedAt: string): Promise<void>;

  getAdminOverviewStats(): Promise<AdminOverviewStats>;
  listAllUsers(params?: {
    q?: string;
    status?: string;
    planTier?: string;
    role?: string;
    page?: number;
    pageSize?: number;
  }): Promise<AdminUserListResult>;
  getAdminUserDetail(userId: string): Promise<AdminUserDetailResult | null>;
  adminUpdateUser(
    userId: string,
    patch: Partial<Pick<StoredUserRecord, 'status' | 'planTier' | 'emailVerified' | 'updatedAt'>>
  ): Promise<AdminManagedUserSummary | null>;
  listAllSubscriptions(): Promise<Array<StoredSubscription & { userEmail: string; userName: string }>>;
  listAllPayments(): Promise<Array<StoredPaymentTransaction & { userEmail: string; userName: string }>>;
  adminUpdateSubscription(
    userId: string,
    patch: {
      planTier: StoredSubscription['planTier'];
      status: StoredSubscription['status'];
      currentPeriodEnd?: string | null;
    }
  ): Promise<StoredSubscription | null>;
  listHealthContent(onlyPublished?: boolean): Promise<StoredHealthContent[]>;
  upsertHealthContent(item: StoredHealthContent): Promise<void>;
  deleteHealthContent(id: string): Promise<boolean>;
  listAuditLogs(params?: { outcome?: string; q?: string; limit?: number }): Promise<StoredAuditLog[]>;
  getSystemSettings(): Promise<SystemSettingsPayload>;
  updateSystemSettings(patch: Partial<SystemSettingsPayload>, updatedBy: string): Promise<SystemSettingsPayload>;

  // Healthcare Facilities, Partnerships & Outreach
  listFacilities(params?: {
    state?: string;
    lga?: string;
    community?: string;
    category?: string;
    verificationStatus?: string;
    partnershipStatus?: string;
    recruitmentStatus?: string;
    q?: string;
  }): Promise<StoredHealthcareFacility[]>;
  getFacilityById(id: string): Promise<StoredHealthcareFacility | null>;
  createFacility(facility: StoredHealthcareFacility): Promise<void>;
  updateFacility(id: string, patch: Partial<StoredHealthcareFacility>): Promise<StoredHealthcareFacility | null>;
  deleteFacility(id: string): Promise<boolean>;
  addOutreachLog(log: StoredFacilityOutreachLog): Promise<void>;
  listOutreachLogs(facilityId?: string): Promise<StoredFacilityOutreachLog[]>;
  addFacilityStatusAudit(audit: StoredFacilityStatusAudit): Promise<void>;
  listFacilityStatusAudits(facilityId?: string): Promise<StoredFacilityStatusAudit[]>;
  getFacilityOverviewStats(): Promise<FacilityOverviewStats>;
}

const DEFAULT_HEALTH_CONTENT: StoredHealthContent[] = [
  {
    id: 'hc-blood-health',
    title: 'Blood Health & Anaemia Basics',
    kicker: 'Haematology & Circulation',
    category: 'Blood Health',
    summary: 'How red blood cells carry oxygen and why fatigue, pale skin, or low haemoglobin deserve a check.',
    body: 'Red blood cells carry oxygen from the lungs to every organ using haemoglobin. Persistent fatigue, dizziness, shortness of breath on light effort, or pale inner eyelids may signal anaemia and warrant a complete blood count (CBC) with a clinician.',
    assetId: 'red_blood_cell_illustration',
    targetTab: 'assistant',
    published: true,
    authorAdminId: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'hc-lungs-airways',
    title: 'Lungs, Airways & Breathing Health',
    kicker: 'Pulmonary Care',
    category: 'Respiratory Health',
    summary: 'Understand how your trachea and bronchial tree move air and when a cough or wheeze needs evaluation.',
    body: 'Air travels down the trachea into branching bronchial tubes and tiny alveoli where oxygen enters the bloodstream. Avoid smoke exposure, stay hydrated, and seek medical care for wheezing, shortness of breath, or a cough lasting more than two weeks.',
    assetId: 'anatomical_lungs_bronchi',
    targetTab: 'assistant',
    published: true,
    authorAdminId: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'hc-chest-respiratory',
    title: 'Chest Discomfort & Respiratory Infections',
    kicker: 'Warning Signs',
    category: 'Symptoms & Safety',
    summary: 'Recognize warning signs of viral chest infections and know when to seek urgent medical evaluation.',
    body: 'Respiratory viruses can inflame the airways and cause chest tightness, coughing, fever, and fatigue. Seek emergency care immediately for severe chest pressure, trouble breathing, bluish lips, or sudden confusion.',
    assetId: 'chest_pain_respiratory_infection',
    targetTab: 'assistant',
    published: true,
    authorAdminId: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'hc-sneezing-hygiene',
    title: 'Colds, Allergies & Respiratory Hygiene',
    kicker: 'Colds & Allergies',
    category: 'Everyday Prevention',
    summary: 'Practical steps for covering sneezes and coughs, soothing congestion, and protecting your household.',
    body: 'Always cover coughs and sneezes with a tissue or the inside of your elbow, wash hands promptly with soap and water, ventilate indoor spaces, and rest with fluids to reduce spread and ease irritation.',
    assetId: 'sneezing_respiratory_hygiene',
    targetTab: 'assistant',
    published: true,
    authorAdminId: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  },
];

export const DEFAULT_HEALTHCARE_FACILITIES: StoredHealthcareFacility[] = [
  {
    id: 'fac-orerokpe-general-hospital',
    name: 'General Hospital Orerokpe',
    category: 'public_hospital',
    description: 'State government public general hospital serving Orerokpe and the greater Okpe LGA with 24-hour emergency, surgical, maternity, and outpatient clinical care.',
    contactPersonName: 'Dr. Efe Akpore',
    contactPersonRole: 'Chief Medical Director',
    phone: '+234 803 555 1201',
    whatsapp: '+234 803 555 1201',
    email: 'orerokpe.general@deltahealth.gov.ng',
    address: 'Hospital Road, off Warri-Sapele Highway, Orerokpe',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Orerokpe',
    lat: 5.6362,
    lng: 5.8912,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24/7 Daily',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['Emergency Triage', 'Surgical Theatre', 'Maternity & Labour Ward', 'Pediatric Inpatient', 'Pharmacy Dispensary', 'Radiology & Ultrasound', 'Laboratory Diagnostics'],
    specialties: ['Obstetrics & Gynaecology', 'General Surgery', 'Pediatrics', 'Family Medicine'],
    diagnosticServices: ['Complete Blood Count (CBC)', 'Obstetric Ultrasound', 'Urinalysis', 'Blood Chemistry'],
    regulatoryBody: 'Delta State Ministry of Health & MDCN',
    licenseNumber: 'DSMOH/OKP/GH/2019/042',
    licenseExpiryDate: '2028-12-31',
    documents: [{ title: 'State Hospital Operating License.pdf', uploadedAt: '2026-01-15T08:00:00Z' }],
    verificationStatus: 'verified',
    verificationNotes: 'Verified through on-site clinical assessment and Delta State Ministry of Health registry.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-02-10T10:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.6,
    reviewsCount: 18,
    createdAt: '2026-01-10T09:00:00.000Z',
    updatedAt: '2026-02-10T10:00:00.000Z',
  },
  {
    id: 'fac-orerokpe-phc',
    name: 'Primary Healthcare Centre Orerokpe',
    category: 'phc',
    description: 'Community-based primary healthcare centre offering immunization, antenatal checkups, malaria treatment, infant nutrition, and essential medicines.',
    contactPersonName: 'Nurse Joy Okiemute',
    contactPersonRole: 'Chief Matron / PHC In-Charge',
    phone: '+234 814 223 9081',
    whatsapp: '+234 814 223 9081',
    email: 'phc.orerokpe@okpelga.gov.ng',
    address: 'Council Road, near Okpe LGA Secretariat, Orerokpe',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Orerokpe',
    lat: 5.638,
    lng: 5.8885,
    operatingHours: {
      is24Hours: false,
      openPublicHolidays: true,
      emergencyAvailable: false,
      standardSchedule: 'Mon - Fri: 8:00 AM - 5:00 PM; Sat: 9:00 AM - 2:00 PM',
    },
    is24Hours: false,
    openPublicHolidays: true,
    hasEmergency: false,
    services: ['Immunization & Vaccines', 'Antenatal Care (ANC)', 'Malaria RDT & ACT', 'Family Planning', 'Child Wellness'],
    specialties: ['Primary Healthcare', 'Community Nursing', 'Maternal & Child Health'],
    diagnosticServices: ['Rapid Malaria Test', 'Blood Glucose Test', 'Pregnancy Test', 'Urine Dipstick'],
    regulatoryBody: 'National Primary Health Care Development Agency (NPHCDA)',
    licenseNumber: 'NPHCDA/DEL/OKP/001',
    licenseExpiryDate: '2027-06-30',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Verified primary care facility registered under Okpe Local Government Primary Healthcare Authority.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-02-12T11:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.4,
    reviewsCount: 12,
    createdAt: '2026-01-12T10:00:00.000Z',
    updatedAt: '2026-02-12T11:00:00.000Z',
  },
  {
    id: 'fac-st-jude-orerokpe',
    name: 'St. Jude Clinic & Maternity',
    category: 'private_hospital',
    description: 'Private general practice and maternal care clinic offering ultrasound scans, routine outpatient consultations, delivery suites, and pharmacy services.',
    contactPersonName: 'Dr. Jude Omamuzo',
    contactPersonRole: 'Medical Director',
    phone: '+234 802 334 7890',
    whatsapp: '+234 802 334 7890',
    email: 'stjudeclinic.orerokpe@gmail.com',
    address: '14 Market Road, Commercial Area, Orerokpe',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Orerokpe',
    lat: 5.6391,
    lng: 5.892,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24 Hours Daily',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['General Consultation', 'Obstetrics & Gynaecology', 'Labor & Delivery', 'Ultrasound Imaging', 'Pharmacy'],
    specialties: ['Maternal Healthcare', 'Family Practice'],
    diagnosticServices: ['2D Obstetric Ultrasound', 'Haemoglobin Test', 'Blood Typing', 'Urinalysis'],
    regulatoryBody: 'Medical and Dental Council of Nigeria (MDCN)',
    licenseNumber: 'MDCN/PVT/DEL/8821',
    licenseExpiryDate: '2028-03-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Verified private practitioner license and inspected maternity infrastructure.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-03-01T14:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.7,
    reviewsCount: 9,
    createdAt: '2026-02-15T09:30:00.000Z',
    updatedAt: '2026-03-01T14:00:00.000Z',
  },
  {
    id: 'fac-orerokpe-pharmacy',
    name: 'Orerokpe Community Pharmacy & Chemists',
    category: 'pharmacy',
    description: 'Licensed retail pharmacy dispensing prescription medications, fever/malaria remedies, maternal vitamins, and medical supplies.',
    contactPersonName: 'Pharm. Blessing Ejiro',
    contactPersonRole: 'Superintendent Pharmacist',
    phone: '+234 805 771 4452',
    whatsapp: '+234 805 771 4452',
    email: 'orerokpe.pharmacy@yahoo.com',
    address: '5 Palace Way, near Orodje Palace, Orerokpe',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Orerokpe',
    lat: 5.637,
    lng: 5.8901,
    operatingHours: {
      is24Hours: false,
      openPublicHolidays: true,
      emergencyAvailable: false,
      standardSchedule: 'Mon - Sat: 7:30 AM - 9:30 PM; Sun: 12:00 PM - 8:00 PM',
    },
    is24Hours: false,
    openPublicHolidays: true,
    hasEmergency: false,
    services: ['Prescription Dispensing', 'Over-The-Counter Medications', 'Blood Pressure Check', 'Blood Glucose Screening', 'First Aid Supplies'],
    specialties: ['Clinical Pharmacy', 'Medication Therapy Management'],
    diagnosticServices: ['Digital BP Check', 'Capillary Blood Sugar'],
    regulatoryBody: 'Pharmacy Council of Nigeria (PCN)',
    licenseNumber: 'PCN/RET/DEL/2021/319',
    licenseExpiryDate: '2027-12-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'PCN premises annual licence inspected and superintendent pharmacist verified.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-03-05T09:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.8,
    reviewsCount: 24,
    createdAt: '2026-02-20T11:00:00.000Z',
    updatedAt: '2026-03-05T09:00:00.000Z',
  },
  {
    id: 'fac-osubi-medical',
    name: 'Osubi Medical Centre',
    category: 'clinic',
    description: 'Modern clinic and diagnostic outpatient facility serving the Osubi airport community and Okpe LGA.',
    contactPersonName: 'Dr. Kevwe Agbada',
    contactPersonRole: 'Clinical Director',
    phone: '+234 803 992 1109',
    whatsapp: '+234 803 992 1109',
    email: 'osubimedical@gmail.com',
    address: 'Airport Road, Osubi, Okpe LGA',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Osubi',
    lat: 5.5724,
    lng: 5.8115,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24 Hours Daily',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['General Outpatient', 'Minor Surgeries', 'Laboratory Diagnostics', 'Aviation Medical Screening'],
    specialties: ['Family Medicine', 'Occupational Health'],
    diagnosticServices: ['Full Blood Count', 'ECG', 'Chest X-ray referral', 'Lipid Profile'],
    regulatoryBody: 'Delta State Ministry of Health',
    licenseNumber: 'DSMOH/OKP/CL/2022/104',
    licenseExpiryDate: '2028-06-30',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Inspected facility in Osubi; licensed for general practice.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-03-10T12:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.6,
    reviewsCount: 15,
    createdAt: '2026-02-25T14:00:00.000Z',
    updatedAt: '2026-03-10T12:00:00.000Z',
  },
  {
    id: 'fac-adeje-phc',
    name: 'Adeje Primary Health Centre',
    category: 'phc',
    description: 'Public primary healthcare facility serving the Adeje corridor along Warri-Sapele Road in Okpe LGA.',
    contactPersonName: 'Matron Patricia Erowo',
    contactPersonRole: 'Officer-in-Charge',
    phone: '+234 816 443 2190',
    whatsapp: '+234 816 443 2190',
    email: 'adeje.phc@okpelga.gov.ng',
    address: 'Warri-Sapele Expressway, Adeje, Okpe LGA',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Adeje',
    lat: 5.7012,
    lng: 5.7925,
    operatingHours: {
      is24Hours: false,
      openPublicHolidays: true,
      emergencyAvailable: false,
      standardSchedule: 'Mon - Fri: 8:00 AM - 4:30 PM',
    },
    is24Hours: false,
    openPublicHolidays: true,
    hasEmergency: false,
    services: ['Maternal Health', 'Child Immunization', 'Malaria Rapid Testing', 'Family Planning'],
    specialties: ['Primary Care', 'Community Health'],
    diagnosticServices: ['Malaria RDT', 'Blood Sugar Test', 'Urine Protein Test'],
    regulatoryBody: 'NPHCDA',
    licenseNumber: 'NPHCDA/DEL/OKP/004',
    licenseExpiryDate: '2027-12-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Registered public health centre in Adeje.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-03-11T10:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.3,
    reviewsCount: 7,
    createdAt: '2026-03-01T08:00:00.000Z',
    updatedAt: '2026-03-11T10:00:00.000Z',
  },
  {
    id: 'fac-delsuth-oghara',
    name: 'Delta State University Teaching Hospital (DELSUTH)',
    category: 'public_hospital',
    description: 'Tertiary referral and teaching hospital in Oghara providing advanced specialised surgeries, intensive care, oncology, and diagnostic imaging for Delta State.',
    contactPersonName: 'Prof. Onome Clark',
    contactPersonRole: 'Chief Medical Director',
    phone: '+234 54 341 000',
    whatsapp: '+234 803 210 9988',
    email: 'info@delsuth.edu.ng',
    address: 'Benin-Warri Expressway, Oghara, Ethiope West LGA',
    state: 'Delta',
    lga: 'Ethiope West',
    community: 'Oghara',
    lat: 5.9324,
    lng: 5.671,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24/7 Tertiary Center',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['24/7 Level 1 Trauma Center', 'Cardiothoracic Surgery', 'Neurosurgery', 'ICU/NICU', 'MRI & CT Scan', 'Haemodialysis Unit'],
    specialties: ['Specialist Surgeries', 'Internal Medicine', 'Pediatrics', 'Oncology', 'Radiology'],
    diagnosticServices: ['1.5T MRI', '64-Slice CT Scan', 'Digital Mammography', 'Automated Pathology Labs'],
    regulatoryBody: 'Federal Ministry of Health & MDCN',
    licenseNumber: 'FMOH/DEL/TH/002',
    licenseExpiryDate: '2030-12-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Teaching hospital accreditation and clinical standards verified.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-01-20T09:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.7,
    reviewsCount: 420,
    createdAt: '2026-01-05T08:00:00.000Z',
    updatedAt: '2026-01-20T09:00:00.000Z',
  },
  {
    id: 'fac-central-hosp-warri',
    name: 'Central Hospital Warri',
    category: 'public_hospital',
    description: 'Major public secondary healthcare hospital providing 24-hour accident & emergency, maternity, surgery, and pediatric care for Warri and surrounding LGAs.',
    contactPersonName: 'Dr. Paulina Okoro',
    contactPersonRole: 'Medical Director',
    phone: '+234 53 252 091',
    whatsapp: '+234 802 119 4433',
    email: 'centralhospitalwarri@deltahealth.gov.ng',
    address: 'Hospital Road, Warri South LGA',
    state: 'Delta',
    lga: 'Warri South',
    community: 'Warri',
    lat: 5.5188,
    lng: 5.7512,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24 Hours Daily',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['Accident & Emergency', 'Obstetrics & Gynaecology', 'General Surgery', 'Blood Bank', 'Pharmacy', 'Neonatal Unit'],
    specialties: ['General Medicine', 'General Surgery', 'Obstetrics & Gynaecology'],
    diagnosticServices: ['Ultrasound Scan', 'X-Ray', 'Laboratory Testing', 'Blood Cross-matching'],
    regulatoryBody: 'Delta State Ministry of Health & MDCN',
    licenseNumber: 'DSMOH/WRI/CH/1998/001',
    licenseExpiryDate: '2029-12-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Verified major state hospital in Warri.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-01-22T14:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.5,
    reviewsCount: 310,
    createdAt: '2026-01-08T10:00:00.000Z',
    updatedAt: '2026-01-22T14:00:00.000Z',
  },
  {
    id: 'fac-okpe-chemist',
    name: 'Okpe Chemist & Health Store',
    category: 'chemist',
    description: 'Community patent medicine store and chemist shop stocking over-the-counter essentials, first aid, and malaria treatments.',
    contactPersonName: 'Mr. Emmanuel Oghenevwede',
    contactPersonRole: 'Proprietor',
    phone: '+234 803 111 2233',
    whatsapp: '+234 803 111 2233',
    email: '',
    address: 'Old Sapele Road, Orerokpe Junction, Okpe LGA',
    state: 'Delta',
    lga: 'Okpe',
    community: 'Orerokpe',
    lat: 5.6355,
    lng: 5.889,
    operatingHours: {
      is24Hours: false,
      openPublicHolidays: true,
      emergencyAvailable: false,
      standardSchedule: 'Daily: 7:00 AM - 10:00 PM',
    },
    is24Hours: false,
    openPublicHolidays: true,
    hasEmergency: false,
    services: ['Patent Medicine Supplies', 'First Aid Dressing', 'Oral Rehydration Salts', 'Malaria Rapid Screening'],
    specialties: ['Community Health Supplies'],
    diagnosticServices: ['Basic Blood Pressure', 'Temperature Check'],
    regulatoryBody: 'Patent and Proprietary Medicine Vendors (PPMVL)',
    licenseNumber: 'PCN/PPMVL/DEL/2023/118',
    licenseExpiryDate: '2027-06-30',
    documents: [],
    verificationStatus: 'pending',
    verificationNotes: 'Contacted during outreach in Orerokpe; application under review.',
    verifiedByAdminId: null,
    verifiedAt: null,
    partnershipStatus: 'pending',
    recruitmentStatus: 'contacted',
    assignedAdminId: 'adm-super-initial',
    rating: 4.2,
    reviewsCount: 5,
    createdAt: '2026-03-12T10:00:00.000Z',
    updatedAt: '2026-03-12T10:00:00.000Z',
  },
  {
    id: 'fac-sapele-diagnostic',
    name: 'Sapele Diagnostic Ultrasound Centre',
    category: 'diagnostic_lab',
    description: 'Private diagnostic ultrasound, pathology, and laboratory testing centre serving Sapele and nearby Okpe communities.',
    contactPersonName: 'Dr. Raymond Dafinone',
    contactPersonRole: 'Managing Pathologist',
    phone: '+234 802 444 5566',
    whatsapp: '+234 802 444 5566',
    email: 'sapele.diagnostics@gmail.com',
    address: '45 Adeola Road, Sapele',
    state: 'Delta',
    lga: 'Sapele',
    community: 'Sapele',
    lat: 5.892,
    lng: 5.681,
    operatingHours: {
      is24Hours: false,
      openPublicHolidays: false,
      emergencyAvailable: false,
      standardSchedule: 'Mon - Sat: 8:00 AM - 6:00 PM',
    },
    is24Hours: false,
    openPublicHolidays: false,
    hasEmergency: false,
    services: ['Obstetric & Pelvic Ultrasound', 'Abdominal Scans', 'Complete Blood Count', 'Kidney Function Tests', 'Lipid Panel'],
    specialties: ['Medical Laboratory Science', 'Diagnostic Sonography'],
    diagnosticServices: ['4D Ultrasound', 'Automated Haematology', 'Chemistry Analyser'],
    regulatoryBody: 'Medical Laboratory Science Council of Nigeria (MLSCN)',
    licenseNumber: 'MLSCN/DEL/LAB/2020/094',
    licenseExpiryDate: '2028-09-30',
    documents: [],
    verificationStatus: 'under_verification',
    verificationNotes: 'MLSCN registration submitted; awaiting confirmation of quality control protocols.',
    verifiedByAdminId: null,
    verifiedAt: null,
    partnershipStatus: 'pending',
    recruitmentStatus: 'under_verification',
    assignedAdminId: 'adm-super-initial',
    rating: 4.5,
    reviewsCount: 14,
    createdAt: '2026-03-14T11:00:00.000Z',
    updatedAt: '2026-03-14T11:00:00.000Z',
  },
  {
    id: 'fac-luth-lagos',
    name: 'Lagos University Teaching Hospital (LUTH)',
    category: 'public_hospital',
    description: 'Premier tertiary federal teaching hospital in Idi-Araba, Surulere, Lagos.',
    contactPersonName: 'Prof. Wasiu Adeyemo',
    contactPersonRole: 'Chief Medical Director',
    phone: '+234 1 453 0380',
    whatsapp: '+234 1 453 0380',
    email: 'info@luth.gov.ng',
    address: 'Idi-Araba, Surulere',
    state: 'Lagos',
    lga: 'Surulere',
    community: 'Idi-Araba',
    lat: 6.5177,
    lng: 3.3541,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24 Hours Daily',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['24/7 Emergency Trauma', 'Advanced Diagnostics', 'Cardiology', 'Pediatrics', 'Maternity'],
    specialties: ['Tertiary Clinical Medicine', 'Specialist Surgery'],
    diagnosticServices: ['MRI', 'CT Scan', 'Pathology'],
    regulatoryBody: 'FMOH & MDCN',
    licenseNumber: 'FMOH/LOS/TH/001',
    licenseExpiryDate: '2030-12-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Federal Teaching Hospital verified.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-01-01T00:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.6,
    reviewsCount: 342,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'fac-national-hosp-abuja',
    name: 'National Hospital Abuja',
    category: 'public_hospital',
    description: 'Apex national hospital in the Federal Capital Territory, Central Business District, Abuja.',
    contactPersonName: 'Dr. Mahmud Raji',
    contactPersonRole: 'Chief Medical Director',
    phone: '+234 9 291 5820',
    whatsapp: '+234 9 291 5820',
    email: 'info@nationalhospitalabuja.gov.ng',
    address: 'Plot 132 Central Business District',
    state: 'Federal Capital Territory',
    lga: 'Abuja Municipal',
    community: 'Central Business District',
    lat: 9.0389,
    lng: 7.4634,
    operatingHours: {
      is24Hours: true,
      openPublicHolidays: true,
      emergencyAvailable: true,
      standardSchedule: 'Open 24 Hours Daily',
    },
    is24Hours: true,
    openPublicHolidays: true,
    hasEmergency: true,
    services: ['Emergency Care', 'Surgery', 'Oncology', 'Radiology', 'Pharmacy'],
    specialties: ['Tertiary Multispecialty'],
    diagnosticServices: ['MRI', 'CT', 'Radiology', 'Pathology'],
    regulatoryBody: 'FMOH & MDCN',
    licenseNumber: 'FMOH/FCT/NH/001',
    licenseExpiryDate: '2030-12-31',
    documents: [],
    verificationStatus: 'verified',
    verificationNotes: 'Apex National Hospital verified.',
    verifiedByAdminId: 'adm-super-initial',
    verifiedAt: '2026-01-01T00:00:00.000Z',
    partnershipStatus: 'verified_partner',
    recruitmentStatus: 'approved_partner',
    assignedAdminId: 'adm-super-initial',
    rating: 4.7,
    reviewsCount: 512,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

interface SnapshotData {
  users: StoredUserRecord[];
  sessions: StoredSession[];
  passwordResets: StoredPasswordReset[];
  allergies: StoredAllergy[];
  medications: StoredMedication[];
  medicalHistory: StoredMedicalHistory[];
  testResults: StoredTestResult[];
  aiConversations: StoredConversation[];
  aiMessages: StoredMessage[];
  symptomAssessments: StoredAssessment[];
  medicalDocuments: StoredDocument[];
  womensHealthProfiles: StoredWomensHealthProfile[];
  womensHealthLogs: StoredWomensHealthLog[];
  notifications: StoredNotification[];
  deviceTokens: StoredDeviceToken[];
  subscriptions: StoredSubscription[];
  paymentTransactions: StoredPaymentTransaction[];
  familyAccounts: StoredFamilyAccount[];
  familyMembers: StoredFamilyMember[];
  securityAuditLogs: StoredAuditLog[];
  adminUsers: StoredAdminUser[];
  adminSessions: StoredAdminSession[];
  healthContent: StoredHealthContent[];
  healthcareFacilities: StoredHealthcareFacility[];
  facilityOutreachLogs: StoredFacilityOutreachLog[];
  facilityStatusAudits: StoredFacilityStatusAudit[];
  systemSettings: SystemSettingsPayload;
  contentSeeded?: boolean;
}

function emptySnapshot(): SnapshotData {
  return {
    users: [],
    sessions: [],
    passwordResets: [],
    allergies: [],
    medications: [],
    medicalHistory: [],
    testResults: [],
    aiConversations: [],
    aiMessages: [],
    symptomAssessments: [],
    medicalDocuments: [],
    womensHealthProfiles: [],
    womensHealthLogs: [],
    notifications: [],
    deviceTokens: [],
    subscriptions: [],
    paymentTransactions: [],
    familyAccounts: [],
    familyMembers: [],
    securityAuditLogs: [],
    adminUsers: [],
    adminSessions: [],
    healthContent: DEFAULT_HEALTH_CONTENT.map((item) => ({ ...item })),
    healthcareFacilities: DEFAULT_HEALTHCARE_FACILITIES.map((f) => ({ ...f })),
    facilityOutreachLogs: [],
    facilityStatusAudits: [],
    systemSettings: { ...DEFAULT_SYSTEM_SETTINGS },
    contentSeeded: true,
  };
}

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

function loadSnapshotFromDisk(filePath: string): SnapshotData {
  if (!fs.existsSync(filePath)) return emptySnapshot();
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    // Support both legacy exported { tables: { users: [...] } } and direct SnapshotData format
    if (raw.tables && typeof raw.tables === 'object') {
      const t = raw.tables as Record<string, Array<Record<string, unknown>>>;
      const data = emptySnapshot();
      data.users = (t.users || []).map((u) => ({
        id: String(u.id),
        firebaseUid: u.firebase_uid ? String(u.firebase_uid) : null,
        name: String(u.name),
        email: String(u.email),
        passwordHash: String(u.password_hash),
        emailVerified: Boolean(u.email_verified),
        emailVerificationTokenHash: u.email_verification_token_hash
          ? String(u.email_verification_token_hash)
          : null,
        emailVerificationCodeExpiresAt: u.email_verification_code_expires_at
          ? new Date(String(u.email_verification_code_expires_at)).toISOString()
          : null,
        emailVerificationAttempts: Number(u.email_verification_attempts ?? 0),
        emailVerificationSentAt: u.email_verification_sent_at
          ? new Date(String(u.email_verification_sent_at)).toISOString()
          : null,
        emailVerificationResendCount: Number(u.email_verification_resend_count ?? 0),
        emailVerificationResendWindowStart: u.email_verification_resend_window_start
          ? new Date(String(u.email_verification_resend_window_start)).toISOString()
          : null,
        status: (u.status as StoredUserRecord['status']) || 'active',
        age: Number(u.age ?? 25),
        bloodType: String(u.blood_type || 'Unknown'),
        heightCm: Number(u.height_cm ?? 168),
        weightKg: Number(u.weight_kg ?? 62),
        emergencyContactName: String(u.emergency_contact_name || ''),
        emergencyContactPhone: String(u.emergency_contact_phone || ''),
        locationState: String(u.location_state || ''),
        locationLga: String(u.location_lga || ''),
        locationCommunity: String(u.location_community || ''),
        planTier: (u.plan_tier as StoredUserRecord['planTier']) || 'free',
        consents: {
          sharePersonalHealthContext: true,
          ...parseJsonSafe<ConsentPreferencesDto>(u.consents_json, {
            symptomProcessing: true,
            localHealthStorage: true,
            locationForNearbyCare: false,
            cycleReminders: true,
          }),
        },
        notifications: parseJsonSafe(u.notifications_json, {
          medicationReminders: true,
          appointmentAlerts: true,
          cyclePredictions: true,
          educationalDigest: false,
        }),
        privacy: parseJsonSafe(u.privacy_json, {
          shareAnonymizedInsights: false,
          biometricAppLock: false,
          autoClearChatAfter30Days: true,
        }),
        createdAt: String(u.created_at),
        updatedAt: String(u.updated_at),
      }));
      data.allergies = (t.allergies || []).map((a) => ({
        id: String(a.id),
        userId: String(a.user_id),
        allergen: String(a.allergen),
        reaction: String(a.reaction),
        severity: a.severity as StoredAllergy['severity'],
        recordedDate: String(a.recorded_date),
        createdAt: String(a.created_at),
      }));
      data.medications = (t.medications || []).map((m) => ({
        id: String(m.id),
        userId: String(m.user_id),
        name: String(m.name),
        dosage: String(m.dosage),
        schedule: String(m.schedule),
        purpose: String(m.purpose),
        active: Boolean(m.active),
        createdAt: String(m.created_at),
      }));
      data.medicalHistory = (t.medical_history || []).map((h) => ({
        id: String(h.id),
        userId: String(h.user_id),
        date: String(h.date),
        title: String(h.title),
        category: h.category as StoredMedicalHistory['category'],
        provider: String(h.provider),
        summary: String(h.summary),
        createdAt: String(h.created_at),
      }));
      data.testResults = (t.test_results || []).map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        date: String(r.date),
        testName: String(r.test_name),
        value: String(r.value),
        referenceRange: String(r.reference_range),
        status: r.status as StoredTestResult['status'],
        notes: String(r.notes),
        relatedAssetId: r.related_asset_id ? String(r.related_asset_id) : null,
        createdAt: String(r.created_at),
      }));
      data.aiConversations = (t.ai_conversations || []).map((c) => ({
        id: String(c.id),
        userId: String(c.user_id),
        title: String(c.title),
        category: String(c.category),
        updatedAt: String(c.updated_at),
        createdAt: String(c.created_at),
      }));
      data.aiMessages = (t.ai_messages || []).map((m) => ({
        id: String(m.id),
        conversationId: String(m.conversation_id),
        userId: String(m.user_id),
        role: m.role as 'user' | 'assistant',
        content: String(m.content),
        category: m.category ? String(m.category) : null,
        attachments: parseJsonSafe(m.attachments_json, null),
        followUpQuestions: parseJsonSafe(m.follow_up_questions_json, null),
        safetyWarning: m.safety_warning ? String(m.safety_warning) : null,
        recommendations: parseJsonSafe(m.recommendations_json, null),
        relatedAssetId: m.related_asset_id ? String(m.related_asset_id) : null,
        assessmentId: m.assessment_id ? String(m.assessment_id) : null,
        metadata: parseJsonSafe(m.metadata_json, null),
        createdAt: String(m.created_at),
      }));
      data.womensHealthProfiles = (t.womens_health_profiles || []).map((w) => ({
        userId: String(w.user_id),
        lastPeriodStartISO: String(w.last_period_start_iso),
        averageCycleLength: Number(w.average_cycle_length),
        averagePeriodLength: Number(w.average_period_length),
        cycleRegularity: (w.cycle_regularity as StoredWomensHealthProfile['cycleRegularity']) || 'Regular',
        remindersEnabled: Boolean(w.reminders_enabled),
        reminderDaysBefore: Number(w.reminder_days_before),
        updatedAt: String(w.updated_at),
      }));
      data.womensHealthLogs = (t.womens_health_logs || []).map((l) => ({
        id: String(l.id),
        userId: String(l.user_id),
        dateISO: String(l.date_iso),
        flow: l.flow as StoredWomensHealthLog['flow'],
        symptoms: parseJsonSafe(l.symptoms_json, []),
        notes: String(l.notes || ''),
        updatedAt: String(l.updated_at),
      }));
      data.subscriptions = (t.subscriptions || []).map((s) => ({
        id: String(s.id),
        userId: String(s.user_id),
        planTier: s.plan_tier as StoredSubscription['planTier'],
        status: s.status as StoredSubscription['status'],
        billingCurrency: String(s.billing_currency || 'NGN'),
        monthlyPriceMinor: s.monthly_price_minor !== null ? Number(s.monthly_price_minor) : null,
        provider: 'paystack',
        providerSubscriptionRef: s.provider_subscription_ref ? String(s.provider_subscription_ref) : null,
        currentPeriodStart: s.current_period_start ? String(s.current_period_start) : null,
        currentPeriodEnd: s.current_period_end ? String(s.current_period_end) : null,
        updatedAt: String(s.updated_at),
      }));
      data.familyAccounts = (t.family_accounts || []).map((f) => ({
        id: String(f.id),
        ownerUserId: String(f.owner_user_id),
        familyName: String(f.family_name),
        createdAt: String(f.created_at),
      }));
      data.familyMembers = (t.family_members || []).map((m) => ({
        id: String(m.id),
        familyId: String(m.family_id),
        ownerUserId: String(m.owner_user_id),
        linkedUserId: m.linked_user_id ? String(m.linked_user_id) : null,
        displayName: String(m.display_name),
        relationship: m.relationship as StoredFamilyMember['relationship'],
        isMinor: Boolean(m.is_minor),
        guardianVerified: Boolean(m.guardian_verified),
        allowGuardianRead: Boolean(m.allow_guardian_read),
        allowEmergencyCardRead: Boolean(m.allow_emergency_card_read),
        createdAt: String(m.created_at),
      }));
      return data;
    }
    const merged = { ...emptySnapshot(), ...(raw as Partial<SnapshotData>) };
    if (!merged.contentSeeded && (!merged.healthContent || merged.healthContent.length === 0)) {
      merged.healthContent = DEFAULT_HEALTH_CONTENT.map((item) => ({ ...item }));
      merged.contentSeeded = true;
    }
    if (!merged.healthcareFacilities || merged.healthcareFacilities.length === 0) {
      merged.healthcareFacilities = DEFAULT_HEALTHCARE_FACILITIES.map((f) => ({ ...f }));
    }
    if (!merged.facilityOutreachLogs) {
      merged.facilityOutreachLogs = [];
    }
    if (!merged.facilityStatusAudits) {
      merged.facilityStatusAudits = [];
    }
    merged.systemSettings = { ...DEFAULT_SYSTEM_SETTINGS, ...(merged.systemSettings || {}) };
    return merged;
  } catch {
    return emptySnapshot();
  }
}

class SnapshotStore implements VitecareStore {
  readonly backendType = 'migrated-snapshot' as const;
  private data: SnapshotData;
  private readonly filePath: string | ':memory:';

  constructor(filePath: string | ':memory:') {
    this.filePath = filePath;
    this.data = filePath === ':memory:' ? emptySnapshot() : loadSnapshotFromDisk(filePath);
    if (filePath !== ':memory:' && !fs.existsSync(filePath)) {
      this.persist();
    }
  }

  private persist(): void {
    if (this.filePath === ':memory:') return;
    fs.mkdirSync(path.dirname(path.resolve(this.filePath)), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
  }

  async healthCheck() {
    return { ok: true, engine: 'migrated-snapshot' };
  }

  async findUserByEmail(email: string) {
    return this.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase()) || null;
  }

  async findUserById(id: string) {
    return this.data.users.find((u) => u.id === id) || null;
  }

  async findUserByFirebaseUid(uid: string) {
    return this.data.users.find((u) => u.firebaseUid === uid) || null;
  }

  async createUser(user: StoredUserRecord) {
    this.data.users.push(user);
    this.persist();
  }

  async updateUserProfile(userId: string, patch: Parameters<VitecareStore['updateUserProfile']>[1]) {
    const idx = this.data.users.findIndex((u) => u.id === userId);
    if (idx === -1) return null;
    this.data.users[idx] = mergeDefined(this.data.users[idx], patch);
    this.persist();
    return this.data.users[idx];
  }

  async createSession(session: StoredSession) {
    this.data.sessions.push(session);
    this.persist();
  }

  async getSessionByTokenHash(tokenHash: string) {
    return this.data.sessions.find((s) => s.tokenHash === tokenHash) || null;
  }

  async getSessionAndUserByTokenHash(tokenHash: string) {
    const session = await this.getSessionByTokenHash(tokenHash);
    if (!session) return null;
    const user = await this.findUserById(session.userId);
    if (!user) return null;
    return { session, user };
  }

  async revokeSession(sessionId: string, revokedAt: string) {
    const s = this.data.sessions.find((item) => item.id === sessionId);
    if (s) {
      s.revokedAt = revokedAt;
      this.persist();
    }
  }

  async revokeAllUserSessions(userId: string, revokedAt: string) {
    let changed = false;
    for (const s of this.data.sessions) {
      if (s.userId === userId && !s.revokedAt) {
        s.revokedAt = revokedAt;
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  async createPasswordReset(reset: StoredPasswordReset) {
    this.data.passwordResets.push(reset);
    this.persist();
  }

  async getPasswordResetByTokenHash(tokenHash: string) {
    return this.data.passwordResets.find((p) => p.tokenHash === tokenHash) || null;
  }

  async markPasswordResetUsed(id: string, usedAt: string) {
    const row = this.data.passwordResets.find((p) => p.id === id);
    if (row) {
      row.usedAt = usedAt;
      this.persist();
    }
  }

  async getAllergies(userId: string) {
    return this.data.allergies
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async addAllergy(record: StoredAllergy) {
    this.data.allergies.push(record);
    this.persist();
  }

  async updateAllergy(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredAllergy, 'allergen' | 'reaction' | 'severity' | 'recordedDate'>>
  ) {
    const item = this.data.allergies.find((a) => a.id === id && a.userId === userId);
    if (!item) return null;
    if (patch.allergen !== undefined) item.allergen = patch.allergen;
    if (patch.reaction !== undefined) item.reaction = patch.reaction;
    if (patch.severity !== undefined) item.severity = patch.severity;
    if (patch.recordedDate !== undefined) item.recordedDate = patch.recordedDate;
    this.persist();
    return item;
  }

  async deleteAllergy(id: string, userId: string) {
    const before = this.data.allergies.length;
    this.data.allergies = this.data.allergies.filter((a) => !(a.id === id && a.userId === userId));
    const changed = this.data.allergies.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async getMedications(userId: string) {
    return this.data.medications
      .filter((m) => m.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async addMedication(record: StoredMedication) {
    this.data.medications.push(record);
    this.persist();
  }

  async updateMedication(
    id: string,
    userId: string,
    patch: Partial<
      Pick<
        StoredMedication,
        'name' | 'dosage' | 'schedule' | 'purpose' | 'startDate' | 'endDate' | 'prescribingClinician' | 'active'
      >
    >
  ) {
    const med = this.data.medications.find((m) => m.id === id && m.userId === userId);
    if (!med) return null;
    if (patch.name !== undefined) med.name = patch.name;
    if (patch.dosage !== undefined) med.dosage = patch.dosage;
    if (patch.schedule !== undefined) med.schedule = patch.schedule;
    if (patch.purpose !== undefined) med.purpose = patch.purpose;
    if (patch.startDate !== undefined) med.startDate = patch.startDate;
    if (patch.endDate !== undefined) med.endDate = patch.endDate;
    if (patch.prescribingClinician !== undefined) med.prescribingClinician = patch.prescribingClinician;
    if (patch.active !== undefined) med.active = patch.active;
    this.persist();
    return med;
  }

  async toggleMedication(id: string, userId: string) {
    const med = this.data.medications.find((m) => m.id === id && m.userId === userId);
    if (!med) return null;
    med.active = !med.active;
    this.persist();
    return med;
  }

  async deleteMedication(id: string, userId: string) {
    const before = this.data.medications.length;
    this.data.medications = this.data.medications.filter((m) => !(m.id === id && m.userId === userId));
    const changed = this.data.medications.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async getMedicalHistory(userId: string) {
    return this.data.medicalHistory
      .filter((h) => h.userId === userId)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async addMedicalHistory(record: StoredMedicalHistory) {
    this.data.medicalHistory.push(record);
    this.persist();
  }

  async updateMedicalHistory(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredMedicalHistory, 'date' | 'title' | 'category' | 'provider' | 'summary' | 'status'>>
  ) {
    const item = this.data.medicalHistory.find((h) => h.id === id && h.userId === userId);
    if (!item) return null;
    if (patch.date !== undefined) item.date = patch.date;
    if (patch.title !== undefined) item.title = patch.title;
    if (patch.category !== undefined) item.category = patch.category;
    if (patch.provider !== undefined) item.provider = patch.provider;
    if (patch.summary !== undefined) item.summary = patch.summary;
    if (patch.status !== undefined) item.status = patch.status;
    this.persist();
    return item;
  }

  async deleteMedicalHistory(id: string, userId: string) {
    const before = this.data.medicalHistory.length;
    this.data.medicalHistory = this.data.medicalHistory.filter((h) => !(h.id === id && h.userId === userId));
    const changed = this.data.medicalHistory.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async getTestResults(userId: string) {
    return this.data.testResults
      .filter((t) => t.userId === userId)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async addTestResult(record: StoredTestResult) {
    this.data.testResults.push(record);
    this.persist();
  }

  async updateTestResult(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredTestResult, 'date' | 'testName' | 'value' | 'unit' | 'referenceRange' | 'status' | 'notes'>>
  ) {
    const row = this.data.testResults.find((t) => t.id === id && t.userId === userId);
    if (!row) return null;
    if (patch.date !== undefined) row.date = patch.date;
    if (patch.testName !== undefined) row.testName = patch.testName;
    if (patch.value !== undefined) row.value = patch.value;
    if (patch.unit !== undefined) row.unit = patch.unit;
    if (patch.referenceRange !== undefined) row.referenceRange = patch.referenceRange;
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.notes !== undefined) row.notes = patch.notes;
    this.persist();
    return row;
  }

  async deleteTestResult(id: string, userId: string) {
    const before = this.data.testResults.length;
    this.data.testResults = this.data.testResults.filter((t) => !(t.id === id && t.userId === userId));
    const changed = this.data.testResults.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async getConversations(userId: string) {
    return this.data.aiConversations
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getConversation(id: string, userId: string) {
    return this.data.aiConversations.find((c) => c.id === id && c.userId === userId) || null;
  }

  async createConversation(conv: StoredConversation) {
    this.data.aiConversations.push(conv);
    this.persist();
  }

  async updateConversation(id: string, userId: string, title: string, category: string, updatedAt: string) {
    const conv = this.data.aiConversations.find((c) => c.id === id && c.userId === userId);
    if (conv) {
      conv.title = title;
      conv.category = category;
      conv.updatedAt = updatedAt;
      this.persist();
    }
  }

  async deleteConversation(id: string, userId: string) {
    const prevLen = this.data.aiConversations.length;
    this.data.aiConversations = this.data.aiConversations.filter(
      (c) => !(c.id === id && c.userId === userId)
    );
    if (this.data.aiConversations.length === prevLen) return false;
    this.data.aiMessages = this.data.aiMessages.filter(
      (m) => !(m.conversationId === id && m.userId === userId)
    );
    this.persist();
    return true;
  }

  async getConversationMessages(conversationId: string, userId: string) {
    return this.data.aiMessages
      .filter((m) => m.conversationId === conversationId && m.userId === userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async addMessage(msg: StoredMessage) {
    this.data.aiMessages.push(msg);
    this.persist();
  }

  async addAssessment(asm: StoredAssessment) {
    this.data.symptomAssessments.push(asm);
    this.persist();
  }

  async getAssessments(userId: string) {
    return this.data.symptomAssessments
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getDocuments(userId: string) {
    return this.data.medicalDocuments
      .filter((d) => d.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getDocumentByChecksum(userId: string, checksum: string) {
    return (
      this.data.medicalDocuments.find((d) => d.userId === userId && d.checksum === checksum) || null
    );
  }

  async getDocumentById(id: string) {
    return this.data.medicalDocuments.find((d) => d.id === id) || null;
  }

  async addDocument(doc: StoredDocument) {
    this.data.medicalDocuments.push(doc);
    this.persist();
  }

  async updateDocumentOcr(id: string, userId: string, extractedInfo: Record<string, unknown>) {
    const doc = this.data.medicalDocuments.find((d) => d.id === id && d.userId === userId);
    if (doc) {
      doc.extractedInfo = extractedInfo;
      this.persist();
    }
  }

  async updateDocumentAnalysis(id: string, userId: string, aiAnalysis: Record<string, unknown>) {
    const doc = this.data.medicalDocuments.find((d) => d.id === id && d.userId === userId);
    if (doc) {
      doc.aiAnalysis = aiAnalysis;
      this.persist();
    }
  }

  async deleteDocument(id: string, userId: string) {
    const before = this.data.medicalDocuments.length;
    this.data.medicalDocuments = this.data.medicalDocuments.filter(
      (d) => !(d.id === id && d.userId === userId)
    );
    const changed = this.data.medicalDocuments.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async getWomensHealthProfile(userId: string) {
    return this.data.womensHealthProfiles.find((p) => p.userId === userId) || null;
  }

  async upsertWomensHealthProfile(profile: StoredWomensHealthProfile) {
    const idx = this.data.womensHealthProfiles.findIndex((p) => p.userId === profile.userId);
    if (idx === -1) this.data.womensHealthProfiles.push(profile);
    else this.data.womensHealthProfiles[idx] = profile;
    this.persist();
  }

  async getWomensHealthLogs(userId: string) {
    return this.data.womensHealthLogs
      .filter((l) => l.userId === userId)
      .sort((a, b) => b.dateISO.localeCompare(a.dateISO));
  }

  async upsertWomensHealthLog(log: StoredWomensHealthLog) {
    const idx = this.data.womensHealthLogs.findIndex(
      (l) => l.userId === log.userId && l.dateISO === log.dateISO
    );
    if (idx === -1) this.data.womensHealthLogs.push(log);
    else this.data.womensHealthLogs[idx] = log;
    this.persist();
  }

  async getNotifications(userId: string) {
    return this.data.notifications
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.scheduledFor.localeCompare(a.scheduledFor))
      .slice(0, 50);
  }

  async findNotificationByDedupeKey(userId: string, dedupeKey: string) {
    return (
      this.data.notifications.find((n) => n.userId === userId && n.dedupeKey === dedupeKey) || null
    );
  }

  async addNotification(ntf: StoredNotification) {
    this.data.notifications.push(ntf);
    this.persist();
  }

  async markNotificationRead(id: string, userId: string, readAt: string) {
    const row = this.data.notifications.find((n) => n.id === id && n.userId === userId);
    if (!row) return false;
    row.readAt = readAt;
    this.persist();
    return true;
  }

  async getDeviceTokens(userId: string) {
    return this.data.deviceTokens
      .filter((t) => t.userId === userId && t.active)
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  async upsertDeviceToken(token: StoredDeviceToken) {
    const existing = this.data.deviceTokens.find(
      (t) => t.userId === token.userId && t.fcmToken === token.fcmToken
    );
    if (existing) {
      existing.active = true;
      existing.platform = token.platform;
      existing.lastSeenAt = token.lastSeenAt;
      this.persist();
      return { deduplicated: true, tokenId: existing.id };
    }
    this.data.deviceTokens.push(token);
    this.persist();
    return { deduplicated: false, tokenId: token.id };
  }

  async deactivateDeviceToken(id: string, userId: string) {
    const row = this.data.deviceTokens.find((t) => t.id === id && t.userId === userId);
    if (!row) return false;
    row.active = false;
    this.persist();
    return true;
  }

  async getSubscription(userId: string) {
    return this.data.subscriptions.find((s) => s.userId === userId) || null;
  }

  async upsertSubscription(sub: StoredSubscription) {
    const idx = this.data.subscriptions.findIndex((s) => s.userId === sub.userId);
    if (idx === -1) this.data.subscriptions.push(sub);
    else this.data.subscriptions[idx] = sub;
    this.persist();
  }

  async getPaymentTransactions(userId: string) {
    return this.data.paymentTransactions
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);
  }

  async getPaymentByReference(reference: string) {
    return this.data.paymentTransactions.find((p) => p.paymentReference === reference) || null;
  }

  async recordPaymentAndActivateSubscription(params: {
    tx: StoredPaymentTransaction;
    periodStart: string;
    periodEnd: string;
  }) {
    this.data.paymentTransactions.push(params.tx);
    const sub = this.data.subscriptions.find((s) => s.userId === params.tx.userId);
    if (sub) {
      sub.planTier = params.tx.planTier as StoredSubscription['planTier'];
      sub.status = 'active';
      sub.billingCurrency = params.tx.currency;
      sub.monthlyPriceMinor = params.tx.amountMinor;
      sub.provider = 'paystack';
      sub.providerSubscriptionRef = params.tx.paymentReference;
      sub.currentPeriodStart = params.periodStart;
      sub.currentPeriodEnd = params.periodEnd;
      sub.updatedAt = params.periodStart;
    } else {
      this.data.subscriptions.push({
        id: newId('sub'),
        userId: params.tx.userId,
        planTier: params.tx.planTier as StoredSubscription['planTier'],
        status: 'active',
        billingCurrency: params.tx.currency,
        monthlyPriceMinor: params.tx.amountMinor,
        provider: 'paystack',
        providerSubscriptionRef: params.tx.paymentReference,
        currentPeriodStart: params.periodStart,
        currentPeriodEnd: params.periodEnd,
        updatedAt: params.periodStart,
      });
    }
    const user = this.data.users.find((u) => u.id === params.tx.userId);
    if (user) {
      user.planTier = params.tx.planTier as StoredUserRecord['planTier'];
      user.updatedAt = params.periodStart;
    }
    this.persist();
  }

  async getFamilyByOwner(ownerUserId: string) {
    return this.data.familyAccounts.find((f) => f.ownerUserId === ownerUserId) || null;
  }

  async createFamily(fam: StoredFamilyAccount) {
    if (!this.data.familyAccounts.some((f) => f.ownerUserId === fam.ownerUserId)) {
      this.data.familyAccounts.push(fam);
      this.persist();
    }
  }

  async getFamilyMembers(familyId: string) {
    return this.data.familyMembers
      .filter((m) => m.familyId === familyId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getFamilyMemberById(memberId: string) {
    return this.data.familyMembers.find((m) => m.id === memberId) || null;
  }

  async addFamilyMember(member: StoredFamilyMember) {
    this.data.familyMembers.push(member);
    this.persist();
  }

  async updateFamilyMemberPermissions(
    memberId: string,
    patch: { allowGuardianRead?: boolean; allowEmergencyCardRead?: boolean }
  ) {
    const m = this.data.familyMembers.find((item) => item.id === memberId);
    if (m) {
      if (typeof patch.allowGuardianRead === 'boolean') {
        m.allowGuardianRead = patch.allowGuardianRead;
      }
      if (typeof patch.allowEmergencyCardRead === 'boolean') {
        m.allowEmergencyCardRead = patch.allowEmergencyCardRead;
      }
      this.persist();
    }
  }

  async deleteFamilyMember(memberId: string, ownerUserId: string) {
    const before = this.data.familyMembers.length;
    this.data.familyMembers = this.data.familyMembers.filter(
      (m) => !(m.id === memberId && m.ownerUserId === ownerUserId && m.relationship !== 'self')
    );
    const changed = this.data.familyMembers.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async addAuditLog(log: StoredAuditLog) {
    this.data.securityAuditLogs.push(log);
    if (this.data.securityAuditLogs.length > 500) {
      this.data.securityAuditLogs = this.data.securityAuditLogs.slice(-500);
    }
    this.persist();
  }

  async getRecentAuditLogs(userId: string) {
    return this.data.securityAuditLogs
      .filter((l) => l.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 25);
  }

  async countAdmins() {
    return this.data.adminUsers.length;
  }

  async findAdminByEmail(email: string) {
    return this.data.adminUsers.find((a) => a.email.toLowerCase() === email.toLowerCase()) || null;
  }

  async findAdminById(id: string) {
    return this.data.adminUsers.find((a) => a.id === id) || null;
  }

  async listAdmins() {
    return [...this.data.adminUsers].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createAdmin(admin: StoredAdminUser) {
    this.data.adminUsers.push(admin);
    this.persist();
  }

  async updateAdmin(
    id: string,
    patch: Partial<Pick<StoredAdminUser, 'name' | 'role' | 'status' | 'passwordHash' | 'lastLoginAt' | 'updatedAt'>>
  ) {
    const idx = this.data.adminUsers.findIndex((a) => a.id === id);
    if (idx === -1) return null;
    this.data.adminUsers[idx] = mergeDefined(this.data.adminUsers[idx], patch);
    this.persist();
    return this.data.adminUsers[idx];
  }

  async createAdminSession(session: StoredAdminSession) {
    this.data.adminSessions.push(session);
    this.persist();
  }

  async getAdminSessionByTokenHash(tokenHash: string) {
    return this.data.adminSessions.find((s) => s.tokenHash === tokenHash) || null;
  }

  async revokeAdminSession(sessionId: string, revokedAt: string) {
    const s = this.data.adminSessions.find((item) => item.id === sessionId);
    if (s) {
      s.revokedAt = revokedAt;
      this.persist();
    }
  }

  async revokeAllAdminSessions(adminId: string, revokedAt: string) {
    let changed = false;
    for (const s of this.data.adminSessions) {
      if (s.adminId === adminId && !s.revokedAt) {
        s.revokedAt = revokedAt;
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  async getAdminOverviewStats(): Promise<AdminOverviewStats> {
    const nowMs = Date.now();
    const verifiedTxs = this.data.paymentTransactions.filter((t) => t.status === 'verified');
    return {
      totalUsers: this.data.users.length,
      verifiedUsers: this.data.users.filter((u) => u.emailVerified).length,
      activeUsers: this.data.users.filter((u) => u.status === 'active').length,
      suspendedUsers: this.data.users.filter((u) => u.status === 'suspended').length,
      activeSessions: this.data.sessions.filter(
        (s) => !s.revokedAt && new Date(s.expiresAt).getTime() > nowMs
      ).length,
      totalAssessments: this.data.symptomAssessments.length,
      totalConversations: this.data.aiConversations.length,
      totalDocuments: this.data.medicalDocuments.length,
      activeSubscriptions: this.data.subscriptions.filter((s) => s.status === 'active' && s.planTier !== 'free').length,
      verifiedPaymentsCount: verifiedTxs.length,
      verifiedRevenueMinor: verifiedTxs.reduce((acc, t) => acc + Number(t.amountMinor || 0), 0),
      publishedContentCount: this.data.healthContent.filter((c) => c.published).length,
      totalAdmins: this.data.adminUsers.length,
    };
  }

  async listAllUsers(params?: {
    q?: string;
    status?: string;
    planTier?: string;
    role?: string;
    page?: number;
    pageSize?: number;
  }): Promise<AdminUserListResult> {
    const q = params?.q?.trim().toLowerCase() || '';
    const page = Math.max(1, Number(params?.page || 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(params?.pageSize || 20) || 20));
    const adminByEmail = new Map(this.data.adminUsers.map((a) => [a.email.toLowerCase(), a]));
    const subByUserId = new Map(this.data.subscriptions.map((s) => [s.userId, s]));

    const enriched: AdminManagedUserSummary[] = this.data.users.map((u) => {
      const adm = adminByEmail.get(u.email.toLowerCase()) || null;
      const sub = subByUserId.get(u.id) || null;
      return {
        ...u,
        role: adm ? adm.role : 'patient',
        adminRole: adm ? adm.role : null,
        subscriptionStatus: sub?.status || (u.planTier === 'free' ? 'inactive' : 'active'),
        subscriptionPeriodEnd: sub?.currentPeriodEnd || null,
      };
    });

    const filtered = enriched
      .filter((u) => (params?.status && params.status !== 'all' ? u.status === params.status : true))
      .filter((u) => (params?.planTier && params.planTier !== 'all' ? u.planTier === params.planTier : true))
      .filter((u) => (params?.role && params.role !== 'all' ? u.role === params.role : true))
      .filter((u) => {
        if (!q) return true;
        return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.id.toLowerCase().includes(q);
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    return {
      users: filtered.slice(offset, offset + pageSize),
      total,
      page: safePage,
      pageSize,
      totalPages,
    };
  }

  async getAdminUserDetail(userId: string): Promise<AdminUserDetailResult | null> {
    const u = this.data.users.find((item) => item.id === userId);
    if (!u) return null;
    const adm = this.data.adminUsers.find((a) => a.email.toLowerCase() === u.email.toLowerCase()) || null;
    const sub = this.data.subscriptions.find((s) => s.userId === userId) || null;
    const payments = this.data.paymentTransactions
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);

    const nowMs = Date.now();
    const userSessions = this.data.sessions
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const summary: AdminManagedUserSummary = {
      ...u,
      role: adm ? adm.role : 'patient',
      adminRole: adm ? adm.role : null,
      subscriptionStatus: sub?.status || (u.planTier === 'free' ? 'inactive' : 'active'),
      subscriptionPeriodEnd: sub?.currentPeriodEnd || null,
    };

    return {
      user: summary,
      adminAccount: adm
        ? {
            id: adm.id,
            name: adm.name,
            email: adm.email,
            role: adm.role,
            status: adm.status,
            createdBy: adm.createdBy,
            lastLoginAt: adm.lastLoginAt,
            createdAt: adm.createdAt,
            updatedAt: adm.updatedAt,
          }
        : null,
      subscription: sub,
      payments,
      activity: {
        assessmentsCount: this.data.symptomAssessments.filter((a) => a.userId === userId).length,
        conversationsCount: this.data.aiConversations.filter((c) => c.userId === userId).length,
        messagesCount: this.data.aiMessages.filter((m) => m.userId === userId).length,
        documentsCount: this.data.medicalDocuments.filter((d) => d.userId === userId).length,
        allergiesCount: this.data.allergies.filter((a) => a.userId === userId).length,
        medicationsCount: this.data.medications.filter((m) => m.userId === userId).length,
        historyCount: this.data.medicalHistory.filter((h) => h.userId === userId).length,
        testResultsCount: this.data.testResults.filter((t) => t.userId === userId).length,
        activeSessionsCount: userSessions.filter((s) => !s.revokedAt && new Date(s.expiresAt).getTime() > nowMs).length,
        lastSessionAt: userSessions[0]?.createdAt || null,
      },
      recentAuditLogs: this.data.securityAuditLogs
        .filter((l) => l.userId === userId || l.resourceId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 25),
    };
  }

  async adminUpdateUser(
    userId: string,
    patch: Partial<Pick<StoredUserRecord, 'status' | 'planTier' | 'emailVerified' | 'updatedAt'>>
  ): Promise<AdminManagedUserSummary | null> {
    const idx = this.data.users.findIndex((u) => u.id === userId);
    if (idx === -1) return null;
    const now = patch.updatedAt || new Date().toISOString();
    this.data.users[idx] = mergeDefined(this.data.users[idx], {
      ...patch,
      updatedAt: now,
    });
    if (patch.status === 'suspended' || patch.status === 'deleted') {
      for (const s of this.data.sessions) {
        if (s.userId === userId && !s.revokedAt) s.revokedAt = now;
      }
    }
    if (patch.planTier !== undefined) {
      const settings = await this.getSystemSettings();
      const monthlyPriceMinor =
        patch.planTier === 'individual-premium'
          ? Math.round((settings.individualPremiumMonthlyNgn || 3000) * 100)
          : patch.planTier === 'family-premium' && settings.familyPremiumMonthlyNgn
            ? Math.round(settings.familyPremiumMonthlyNgn * 100)
            : 0;
      const periodEnd =
        patch.planTier === 'free' ? null : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const existingSub = this.data.subscriptions.find((s) => s.userId === userId);
      if (existingSub) {
        existingSub.planTier = patch.planTier;
        existingSub.status = patch.planTier === 'free' ? 'cancelled' : 'active';
        existingSub.monthlyPriceMinor = monthlyPriceMinor;
        if (patch.planTier !== 'free' && !existingSub.currentPeriodStart) {
          existingSub.currentPeriodStart = now;
        }
        existingSub.currentPeriodEnd = periodEnd;
        existingSub.updatedAt = now;
      } else {
        this.data.subscriptions.push({
          id: newId('sub'),
          userId,
          planTier: patch.planTier,
          status: patch.planTier === 'free' ? 'inactive' : 'active',
          billingCurrency: 'NGN',
          monthlyPriceMinor,
          provider: 'paystack',
          providerSubscriptionRef: null,
          currentPeriodStart: patch.planTier === 'free' ? null : now,
          currentPeriodEnd: periodEnd,
          updatedAt: now,
        });
      }
    }
    this.persist();
    const updatedUser = this.data.users[idx];
    const adm = this.data.adminUsers.find((a) => a.email.toLowerCase() === updatedUser.email.toLowerCase()) || null;
    const sub = this.data.subscriptions.find((s) => s.userId === userId) || null;
    return {
      ...updatedUser,
      role: adm ? adm.role : 'patient',
      adminRole: adm ? adm.role : null,
      subscriptionStatus: sub?.status || (updatedUser.planTier === 'free' ? 'inactive' : 'active'),
      subscriptionPeriodEnd: sub?.currentPeriodEnd || null,
    };
  }

  async listAllSubscriptions() {
    const userMap = new Map(this.data.users.map((u) => [u.id, u]));
    return [...this.data.subscriptions]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((s) => {
        const u = userMap.get(s.userId);
        return { ...s, userEmail: u?.email || '', userName: u?.name || 'Unknown User' };
      });
  }

  async listAllPayments() {
    const userMap = new Map(this.data.users.map((u) => [u.id, u]));
    return [...this.data.paymentTransactions]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => {
        const u = userMap.get(p.userId);
        return { ...p, userEmail: u?.email || '', userName: u?.name || 'Unknown User' };
      });
  }

  async adminUpdateSubscription(
    userId: string,
    patch: {
      planTier: StoredSubscription['planTier'];
      status: StoredSubscription['status'];
      currentPeriodEnd?: string | null;
    }
  ) {
    const user = this.data.users.find((u) => u.id === userId);
    if (!user) return null;
    const now = new Date().toISOString();
    let sub = this.data.subscriptions.find((s) => s.userId === userId);
    if (!sub) {
      sub = {
        id: newId('sub'),
        userId,
        planTier: patch.planTier,
        status: patch.status,
        billingCurrency: 'NGN',
        monthlyPriceMinor: patch.planTier === 'individual-premium' ? 300_000 : 0,
        provider: 'paystack',
        providerSubscriptionRef: null,
        currentPeriodStart: patch.status === 'active' ? now : null,
        currentPeriodEnd: patch.currentPeriodEnd ?? null,
        updatedAt: now,
      };
      this.data.subscriptions.push(sub);
    } else {
      sub.planTier = patch.planTier;
      sub.status = patch.status;
      if (patch.currentPeriodEnd !== undefined) sub.currentPeriodEnd = patch.currentPeriodEnd;
      if (patch.status === 'active' && !sub.currentPeriodStart) sub.currentPeriodStart = now;
      sub.updatedAt = now;
    }
    user.planTier = patch.status === 'active' ? patch.planTier : 'free';
    user.updatedAt = now;
    this.persist();
    return sub;
  }

  async listHealthContent(onlyPublished = false) {
    return this.data.healthContent
      .filter((c) => (onlyPublished ? c.published : true))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async upsertHealthContent(item: StoredHealthContent) {
    const idx = this.data.healthContent.findIndex((c) => c.id === item.id);
    if (idx === -1) this.data.healthContent.push(item);
    else this.data.healthContent[idx] = item;
    this.persist();
  }

  async deleteHealthContent(id: string) {
    const before = this.data.healthContent.length;
    this.data.healthContent = this.data.healthContent.filter((c) => c.id !== id);
    const changed = this.data.healthContent.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async listAuditLogs(params?: { outcome?: string; q?: string; limit?: number }) {
    const q = params?.q?.trim().toLowerCase() || '';
    const limit = Math.min(200, Math.max(1, Number(params?.limit || 100)));
    return this.data.securityAuditLogs
      .filter((l) => (params?.outcome && params.outcome !== 'all' ? l.outcome === params.outcome : true))
      .filter((l) => {
        if (!q) return true;
        return (
          l.eventType.toLowerCase().includes(q) ||
          (l.userId || '').toLowerCase().includes(q) ||
          (l.resourceType || '').toLowerCase().includes(q) ||
          (l.resourceId || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async getSystemSettings(): Promise<SystemSettingsPayload> {
    return { ...DEFAULT_SYSTEM_SETTINGS, ...this.data.systemSettings };
  }

  async updateSystemSettings(patch: Partial<SystemSettingsPayload>, _updatedBy: string) {
    this.data.systemSettings = mergeDefined(
      { ...DEFAULT_SYSTEM_SETTINGS, ...this.data.systemSettings },
      patch
    );
    this.persist();
    return this.data.systemSettings;
  }

  async listFacilities(params?: {
    state?: string;
    lga?: string;
    community?: string;
    category?: string;
    verificationStatus?: string;
    partnershipStatus?: string;
    recruitmentStatus?: string;
    q?: string;
  }): Promise<StoredHealthcareFacility[]> {
    let list = this.data.healthcareFacilities || [];
    if (params?.state && params.state !== 'All States') {
      const st = params.state.trim().toLowerCase();
      list = list.filter((f) => f.state.toLowerCase() === st);
    }
    if (params?.lga && params.lga !== 'All LGAs') {
      const lga = params.lga.trim().toLowerCase();
      list = list.filter((f) => f.lga.toLowerCase() === lga);
    }
    if (params?.community && params.community.trim()) {
      const comm = params.community.trim().toLowerCase();
      list = list.filter((f) => (f.community || '').toLowerCase() === comm);
    }
    if (params?.category && params.category !== 'all') {
      const cat = params.category.trim().toLowerCase();
      list = list.filter((f) => {
        if (f.category.toLowerCase() === cat) return true;
        if (cat === 'hospital' && (f.category === 'private_hospital' || f.category === 'public_hospital')) return true;
        if (cat === 'clinic' && (f.category === 'phc' || f.category === 'medical_centre')) return true;
        if (cat === 'pharmacy' && f.category === 'chemist') return true;
        if (cat === 'lab' && f.category === 'diagnostic_lab') return true;
        return false;
      });
    }
    if (params?.verificationStatus && params.verificationStatus !== 'all') {
      list = list.filter((f) => f.verificationStatus === params.verificationStatus);
    }
    if (params?.partnershipStatus && params.partnershipStatus !== 'all') {
      list = list.filter((f) => f.partnershipStatus === params.partnershipStatus);
    }
    if (params?.recruitmentStatus && params.recruitmentStatus !== 'all') {
      list = list.filter((f) => f.recruitmentStatus === params.recruitmentStatus);
    }
    if (params?.q && params.q.trim()) {
      const q = params.q.trim().toLowerCase();
      list = list.filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.address.toLowerCase().includes(q) ||
          (f.community || '').toLowerCase().includes(q) ||
          f.lga.toLowerCase().includes(q) ||
          f.services.some((s) => s.toLowerCase().includes(q)) ||
          f.specialties.some((s) => s.toLowerCase().includes(q))
      );
    }
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getFacilityById(id: string): Promise<StoredHealthcareFacility | null> {
    const list = this.data.healthcareFacilities || [];
    return list.find((f) => f.id === id) || null;
  }

  async createFacility(facility: StoredHealthcareFacility): Promise<void> {
    if (!this.data.healthcareFacilities) this.data.healthcareFacilities = [];
    this.data.healthcareFacilities.unshift(facility);
    this.persist();
  }

  async updateFacility(id: string, patch: Partial<StoredHealthcareFacility>): Promise<StoredHealthcareFacility | null> {
    if (!this.data.healthcareFacilities) this.data.healthcareFacilities = [];
    const idx = this.data.healthcareFacilities.findIndex((f) => f.id === id);
    if (idx === -1) return null;
    const now = new Date().toISOString();
    const updated = mergeDefined(this.data.healthcareFacilities[idx], {
      ...patch,
      updatedAt: now,
    });
    this.data.healthcareFacilities[idx] = updated;
    this.persist();
    return updated;
  }

  async deleteFacility(id: string): Promise<boolean> {
    if (!this.data.healthcareFacilities) return false;
    const before = this.data.healthcareFacilities.length;
    this.data.healthcareFacilities = this.data.healthcareFacilities.filter((f) => f.id !== id);
    const changed = this.data.healthcareFacilities.length !== before;
    if (changed) this.persist();
    return changed;
  }

  async addOutreachLog(log: StoredFacilityOutreachLog): Promise<void> {
    if (!this.data.facilityOutreachLogs) this.data.facilityOutreachLogs = [];
    this.data.facilityOutreachLogs.unshift(log);
    this.persist();
  }

  async listOutreachLogs(facilityId?: string): Promise<StoredFacilityOutreachLog[]> {
    const logs = this.data.facilityOutreachLogs || [];
    if (facilityId) {
      return logs.filter((l) => l.facilityId === facilityId);
    }
    return [...logs].sort((a, b) => b.contactDate.localeCompare(a.contactDate));
  }

  async addFacilityStatusAudit(audit: StoredFacilityStatusAudit): Promise<void> {
    if (!this.data.facilityStatusAudits) this.data.facilityStatusAudits = [];
    this.data.facilityStatusAudits.unshift(audit);
    this.persist();
  }

  async listFacilityStatusAudits(facilityId?: string): Promise<StoredFacilityStatusAudit[]> {
    const audits = this.data.facilityStatusAudits || [];
    if (facilityId) {
      return audits.filter((a) => a.facilityId === facilityId);
    }
    return [...audits].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getFacilityOverviewStats(): Promise<FacilityOverviewStats> {
    const facilities = this.data.healthcareFacilities || [];
    const stats: FacilityOverviewStats = {
      totalFacilities: facilities.length,
      verifiedPartners: facilities.filter((f) => f.partnershipStatus === 'verified_partner').length,
      pendingPartnerships: facilities.filter((f) => f.partnershipStatus === 'pending').length,
      awaitingVerification: facilities.filter((f) => f.verificationStatus === 'pending' || f.verificationStatus === 'under_verification').length,
      contactedFacilities: facilities.filter((f) => f.recruitmentStatus !== 'not_contacted').length,
      interestedFacilities: facilities.filter((f) => f.recruitmentStatus === 'interested').length,
      rejectedPartnerships: facilities.filter((f) => f.recruitmentStatus === 'rejected' || f.verificationStatus === 'rejected').length,
      suspendedFacilities: facilities.filter((f) => f.partnershipStatus === 'suspended' || f.verificationStatus === 'suspended').length,
      byState: {},
      byCategory: {},
    };
    for (const f of facilities) {
      stats.byState[f.state] = (stats.byState[f.state] || 0) + 1;
      stats.byCategory[f.category] = (stats.byCategory[f.category] || 0) + 1;
    }
    return stats;
  }
}

export function isPostgresConfigured(): boolean {
  return Boolean(
    process.env.DATABASE_URL?.trim() ||
      (process.env.PGHOST?.trim() && process.env.PGDATABASE?.trim() && process.env.PGUSER?.trim())
  );
}

class PostgresStore implements VitecareStore {
  readonly backendType = 'postgresql' as const;
  private pool: Pool;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private settingsCache: { value: SystemSettingsPayload; expiresAt: number } | null = null;

  constructor() {
    const poolConfig = process.env.DATABASE_URL?.trim()
      ? {
          connectionString: process.env.DATABASE_URL.trim(),
          max: 15,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 5_000,
          keepAlive: true,
          keepAliveInitialDelayMillis: 10_000,
        }
      : {
          host: process.env.PGHOST?.trim(),
          port: Number(process.env.PGPORT || 5432),
          database: process.env.PGDATABASE?.trim(),
          user: process.env.PGUSER?.trim(),
          password: process.env.PGPASSWORD?.trim(),
          max: 15,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 5_000,
          keepAlive: true,
          keepAliveInitialDelayMillis: 10_000,
        };
    this.pool = new Pool(poolConfig);
    this.pool.on('error', (err) => {
      console.warn('[pg.Pool] idle client error:', err.message);
    });
  }

  private async ensureSchema(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        await this.pool.query(`
          DO $$ 
          DECLARE
            v_users_exists boolean;
            v_id_type text;
            v_has_pw boolean;
            v_user_count int := 0;
          BEGIN
            SELECT EXISTS (
              SELECT 1 FROM information_schema.tables
              WHERE table_schema = current_schema() AND table_name = 'users'
            ) INTO v_users_exists;

            IF v_users_exists THEN
              SELECT data_type INTO v_id_type
              FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'id';

              SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'password_hash'
              ) INTO v_has_pw;

              IF v_id_type IS NULL OR NOT v_has_pw OR v_id_type NOT IN ('text', 'character varying') THEN
                BEGIN
                  EXECUTE 'SELECT count(*) FROM users' INTO v_user_count;
                EXCEPTION WHEN OTHERS THEN
                  v_user_count := 0;
                END;

                IF v_user_count = 0 THEN
                  DROP TABLE IF EXISTS users CASCADE;
                ELSE
                  ALTER TABLE users RENAME TO legacy_starter_users;
                END IF;
              ELSE
                BEGIN
                  ALTER TABLE users ALTER COLUMN id TYPE TEXT;
                EXCEPTION WHEN OTHERS THEN
                  NULL;
                END;

                IF NOT EXISTS (
                  SELECT 1 FROM pg_constraint c 
                  JOIN pg_class t ON c.conrelid = t.oid 
                  JOIN pg_namespace n ON t.relnamespace = n.oid 
                  WHERE t.relname = 'users' AND c.contype = 'p'
                ) THEN
                  BEGIN
                    ALTER TABLE users ADD PRIMARY KEY (id);
                  EXCEPTION WHEN OTHERS THEN
                    NULL;
                  END;
                END IF;
              END IF;
            END IF;
          END $$;
        `);

        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            firebase_uid TEXT UNIQUE,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            email_verified BOOLEAN NOT NULL DEFAULT FALSE,
            email_verification_token_hash TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            age INTEGER NOT NULL DEFAULT 25,
            blood_type TEXT NOT NULL DEFAULT 'Unknown',
            height_cm DOUBLE PRECISION NOT NULL DEFAULT 168,
            weight_kg DOUBLE PRECISION NOT NULL DEFAULT 62,
            emergency_contact_name TEXT NOT NULL DEFAULT '',
            emergency_contact_phone TEXT NOT NULL DEFAULT '',
            location_state TEXT NOT NULL DEFAULT '',
            location_lga TEXT NOT NULL DEFAULT '',
            location_community TEXT NOT NULL DEFAULT '',
            plan_tier TEXT NOT NULL DEFAULT 'free',
            consents_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            notifications_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            privacy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
        `);

        // Migrate any legacy starter tables whose id/user_id/owner_user_id columns use UUID instead of TEXT
        await this.pool.query(`
          DO $$
          DECLARE
            t text;
            v_exists boolean;
            v_has_uuid boolean;
            v_cnt int := 0;
            v_legacy_name text;
          BEGIN
            FOREACH t IN ARRAY ARRAY[
              'sessions', 'password_resets', 'allergies', 'medications',
              'medical_history', 'test_results', 'ai_conversations', 'ai_messages',
              'symptom_assessments', 'medical_documents', 'womens_health_profiles',
              'womens_health_logs', 'notifications', 'device_tokens',
              'subscriptions', 'payment_transactions', 'family_accounts', 'family_members'
            ]
            LOOP
              SELECT EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = current_schema() AND table_name = t
              ) INTO v_exists;

              IF v_exists THEN
                SELECT EXISTS (
                  SELECT 1 FROM information_schema.columns
                  WHERE table_schema = current_schema()
                    AND table_name = t
                    AND column_name IN ('id', 'user_id', 'owner_user_id', 'conversation_id', 'family_id')
                    AND data_type = 'uuid'
                ) INTO v_has_uuid;

                IF v_has_uuid THEN
                  BEGIN
                    EXECUTE format('SELECT count(*) FROM %I', t) INTO v_cnt;
                  EXCEPTION WHEN OTHERS THEN
                    v_cnt := 0;
                  END;

                  IF v_cnt = 0 THEN
                    EXECUTE format('DROP TABLE IF EXISTS %I CASCADE', t);
                  ELSE
                    v_legacy_name := 'legacy_starter_' || t;
                    IF NOT EXISTS (
                      SELECT 1 FROM information_schema.tables
                      WHERE table_schema = current_schema() AND table_name = v_legacy_name
                    ) THEN
                      EXECUTE format('ALTER TABLE %I RENAME TO %I', t, v_legacy_name);
                    END IF;
                  END IF;
                END IF;
              END IF;
            END LOOP;
          END $$;
        `);

        await this.pool.query(POSTGRES_SCHEMA_SQL);
        const migrations = [
          // medications
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS dosage TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS schedule TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS start_date TEXT`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS end_date TEXT`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS prescribing_clinician TEXT`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE`,
          `ALTER TABLE medications ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
          // allergies
          `ALTER TABLE allergies ADD COLUMN IF NOT EXISTS reaction TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE allergies ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT 'Unknown'`,
          `ALTER TABLE allergies ADD COLUMN IF NOT EXISTS recorded_date TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE allergies ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
          // medical_history
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS date TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Health Note'`,
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS status TEXT`,
          `ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
          // test_results
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS date TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS test_name TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS value TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS unit TEXT`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS reference_range TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Within Range'`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS related_asset_id TEXT`,
          `ALTER TABLE test_results ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
          // ai_messages / documents / womens_health / family
          `ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS metadata_json JSONB`,
          `ALTER TABLE medical_documents ADD COLUMN IF NOT EXISTS ai_analysis_json JSONB`,
          `ALTER TABLE womens_health_profiles ADD COLUMN IF NOT EXISTS cycle_regularity TEXT NOT NULL DEFAULT 'Regular'`,
          `ALTER TABLE family_accounts ADD COLUMN IF NOT EXISTS id TEXT`,
          `ALTER TABLE family_accounts ADD COLUMN IF NOT EXISTS family_name TEXT NOT NULL DEFAULT 'My Household'`,
          `ALTER TABLE family_members ADD COLUMN IF NOT EXISTS id TEXT`,
          `ALTER TABLE family_members ADD COLUMN IF NOT EXISTS display_name TEXT NOT NULL DEFAULT 'Member'`,
          // users 6-digit email verification metadata
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_code_expires_at TIMESTAMPTZ`,
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_attempts INTEGER NOT NULL DEFAULT 0`,
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_sent_at TIMESTAMPTZ`,
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_resend_count INTEGER NOT NULL DEFAULT 0`,
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_resend_window_start TIMESTAMPTZ`,
          // users Nigerian location hierarchy (State -> LGA -> Community)
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS location_state TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS location_lga TEXT NOT NULL DEFAULT ''`,
          `ALTER TABLE users ADD COLUMN IF NOT EXISTS location_community TEXT NOT NULL DEFAULT ''`,
        ];
        for (const sql of migrations) {
          try {
            await this.pool.query(sql);
          } catch (migErr) {
            console.warn('Migration skipped:', sql, migErr instanceof Error ? migErr.message : migErr);
          }
        }
        // Seed starter health content once if not seeded yet
        try {
          const seededCheck = await this.pool.query(
            `SELECT key FROM system_settings WHERE key = 'content_seeded_v1' LIMIT 1`
          );
          if (seededCheck.rows.length === 0) {
            const countRes = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM health_content`);
            if (Number(countRes.rows[0]?.cnt || 0) === 0) {
              for (const item of DEFAULT_HEALTH_CONTENT) {
                await this.pool.query(
                  `INSERT INTO health_content (id, title, kicker, category, summary, body, asset_id, target_tab, published, author_admin_id, created_at, updated_at)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING`,
                  [
                    item.id,
                    item.title,
                    item.kicker,
                    item.category,
                    item.summary,
                    item.body,
                    item.assetId,
                    item.targetTab,
                    item.published,
                    item.authorAdminId,
                    item.createdAt,
                    item.updatedAt,
                  ]
                );
              }
            }
            await this.pool.query(
              `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('content_seeded_v1', '{"seeded":true}'::jsonb, NOW()) ON CONFLICT (key) DO NOTHING`
            );
          }

          // v2 unique asset migration: replace unmodified v1 organ duplicates with the 4 unique non-organ education assets
          const uniqueV2Check = await this.pool.query(
            `SELECT key FROM system_settings WHERE key = 'content_unique_assets_v2' LIMIT 1`
          );
          if (uniqueV2Check.rows.length === 0) {
            await this.pool.query(
              `DELETE FROM health_content WHERE id IN ('hc-bp-ranges', 'hc-kidney-hydration') AND author_admin_id IS NULL`
            );
            for (const item of DEFAULT_HEALTH_CONTENT) {
              await this.pool.query(
                `INSERT INTO health_content (id, title, kicker, category, summary, body, asset_id, target_tab, published, author_admin_id, created_at, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING`,
                [
                  item.id,
                  item.title,
                  item.kicker,
                  item.category,
                  item.summary,
                  item.body,
                  item.assetId,
                  item.targetTab,
                  item.published,
                  item.authorAdminId,
                  item.createdAt,
                  item.updatedAt,
                ]
              );
            }
            await this.pool.query(
              `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('content_unique_assets_v2', '{"seeded":true}'::jsonb, NOW()) ON CONFLICT (key) DO NOTHING`
            );
          }
        } catch (seedErr) {
          console.warn('Health content seed skipped:', seedErr instanceof Error ? seedErr.message : seedErr);
        }
        this.initialized = true;
      })();
    }
    await this.initPromise;
  }

  private mapUser(row: Record<string, unknown>): StoredUserRecord {
    return {
      id: String(row.id),
      firebaseUid: row.firebase_uid ? String(row.firebase_uid) : null,
      name: String(row.name),
      email: String(row.email),
      passwordHash: String(row.password_hash),
      emailVerified: Boolean(row.email_verified),
      emailVerificationTokenHash: row.email_verification_token_hash
        ? String(row.email_verification_token_hash)
        : null,
      emailVerificationCodeExpiresAt: row.email_verification_code_expires_at
        ? new Date(String(row.email_verification_code_expires_at)).toISOString()
        : null,
      emailVerificationAttempts: Number(row.email_verification_attempts ?? 0),
      emailVerificationSentAt: row.email_verification_sent_at
        ? new Date(String(row.email_verification_sent_at)).toISOString()
        : null,
      emailVerificationResendCount: Number(row.email_verification_resend_count ?? 0),
      emailVerificationResendWindowStart: row.email_verification_resend_window_start
        ? new Date(String(row.email_verification_resend_window_start)).toISOString()
        : null,
      status: row.status as StoredUserRecord['status'],
      age: Number(row.age),
      bloodType: String(row.blood_type),
      heightCm: Number(row.height_cm),
      weightKg: Number(row.weight_kg),
      emergencyContactName: String(row.emergency_contact_name || ''),
      emergencyContactPhone: String(row.emergency_contact_phone || ''),
      locationState: String(row.location_state || ''),
      locationLga: String(row.location_lga || ''),
      locationCommunity: String(row.location_community || ''),
      planTier: row.plan_tier as StoredUserRecord['planTier'],
      consents: {
        sharePersonalHealthContext: true,
        ...(row.consents_json as ConsentPreferencesDto),
      },
      notifications: row.notifications_json as NotificationSettingsDto,
      privacy: row.privacy_json as PrivacySettingsDto,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    };
  }

  async healthCheck() {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT 1 as ok');
    return { ok: res.rows[0]?.ok === 1, engine: 'postgresql' };
  }

  async findUserByEmail(email: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async findUserById(id: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async findUserByFirebaseUid(uid: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM users WHERE firebase_uid = $1 LIMIT 1', [uid]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async createUser(u: StoredUserRecord) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO users
       (id, firebase_uid, name, email, password_hash, email_verified, email_verification_token_hash, email_verification_code_expires_at, email_verification_attempts, email_verification_sent_at, email_verification_resend_count, email_verification_resend_window_start, status, age, blood_type, height_cm, weight_kg, emergency_contact_name, emergency_contact_phone, location_state, location_lga, location_community, plan_tier, consents_json, notifications_json, privacy_json, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
      [
        u.id,
        u.firebaseUid ?? null,
        u.name,
        u.email,
        u.passwordHash,
        u.emailVerified,
        u.emailVerificationTokenHash ?? null,
        u.emailVerificationCodeExpiresAt ?? null,
        u.emailVerificationAttempts ?? 0,
        u.emailVerificationSentAt ?? null,
        u.emailVerificationResendCount ?? 0,
        u.emailVerificationResendWindowStart ?? null,
        u.status,
        u.age,
        u.bloodType,
        u.heightCm,
        u.weightKg,
        u.emergencyContactName,
        u.emergencyContactPhone,
        u.locationState || '',
        u.locationLga || '',
        u.locationCommunity || '',
        u.planTier,
        JSON.stringify(u.consents),
        JSON.stringify(u.notifications),
        JSON.stringify(u.privacy),
        u.createdAt,
        u.updatedAt,
      ]
    );
  }

  async updateUserProfile(userId: string, patch: Parameters<VitecareStore['updateUserProfile']>[1]) {
    await this.ensureSchema();
    const existing = await this.findUserById(userId);
    if (!existing) return null;
    const merged = mergeDefined(existing, {
      ...patch,
      updatedAt: patch.updatedAt || new Date().toISOString(),
    });
    await this.pool.query(
      `UPDATE users
       SET firebase_uid=$1, name=$2, email_verified=$3, email_verification_token_hash=$4,
           email_verification_code_expires_at=$5, email_verification_attempts=$6,
           email_verification_sent_at=$7, email_verification_resend_count=$8,
           email_verification_resend_window_start=$9, password_hash=$10,
           age=$11, blood_type=$12, height_cm=$13, weight_kg=$14, emergency_contact_name=$15,
           emergency_contact_phone=$16, location_state=$17, location_lga=$18,
           location_community=$19, plan_tier=$20, consents_json=$21, notifications_json=$22,
           privacy_json=$23, updated_at=$24
       WHERE id=$25`,
      [
        merged.firebaseUid ?? null,
        merged.name,
        merged.emailVerified,
        merged.emailVerificationTokenHash ?? null,
        merged.emailVerificationCodeExpiresAt ?? null,
        merged.emailVerificationAttempts ?? 0,
        merged.emailVerificationSentAt ?? null,
        merged.emailVerificationResendCount ?? 0,
        merged.emailVerificationResendWindowStart ?? null,
        merged.passwordHash,
        merged.age,
        merged.bloodType,
        merged.heightCm,
        merged.weightKg,
        merged.emergencyContactName,
        merged.emergencyContactPhone,
        merged.locationState || '',
        merged.locationLga || '',
        merged.locationCommunity || '',
        merged.planTier,
        JSON.stringify(merged.consents),
        JSON.stringify(merged.notifications),
        JSON.stringify(merged.privacy),
        merged.updatedAt,
        userId,
      ]
    );
    return merged;
  }

  async createSession(s: StoredSession) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, revoked_at, ip_address, user_agent, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [s.id, s.userId, s.tokenHash, s.expiresAt, s.revokedAt, s.ipAddress, s.userAgent, s.createdAt]
    );
  }

  async getSessionByTokenHash(tokenHash: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM sessions WHERE token_hash = $1 LIMIT 1', [tokenHash]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      tokenHash: String(r.token_hash),
      expiresAt: new Date(String(r.expires_at)).toISOString(),
      revokedAt: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
      ipAddress: r.ip_address ? String(r.ip_address) : null,
      userAgent: r.user_agent ? String(r.user_agent) : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  async getSessionAndUserByTokenHash(tokenHash: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT
         s.id AS s_id, s.user_id AS s_user_id, s.token_hash AS s_token_hash,
         s.expires_at AS s_expires_at, s.revoked_at AS s_revoked_at,
         s.ip_address AS s_ip_address, s.user_agent AS s_user_agent, s.created_at AS s_created_at,
         u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    const session: StoredSession = {
      id: String(r.s_id),
      userId: String(r.s_user_id),
      tokenHash: String(r.s_token_hash),
      expiresAt: new Date(String(r.s_expires_at)).toISOString(),
      revokedAt: r.s_revoked_at ? new Date(String(r.s_revoked_at)).toISOString() : null,
      ipAddress: r.s_ip_address ? String(r.s_ip_address) : null,
      userAgent: r.s_user_agent ? String(r.s_user_agent) : null,
      createdAt: new Date(String(r.s_created_at)).toISOString(),
    };
    const user = this.mapUser({ ...r, id: r.s_user_id, created_at: r.created_at });
    return { session, user };
  }

  async revokeSession(sessionId: string, revokedAt: string) {
    await this.ensureSchema();
    await this.pool.query('UPDATE sessions SET revoked_at = $1 WHERE id = $2', [revokedAt, sessionId]);
  }

  async revokeAllUserSessions(userId: string, revokedAt: string) {
    await this.ensureSchema();
    await this.pool.query('UPDATE sessions SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL', [
      revokedAt,
      userId,
    ]);
  }

  async createPasswordReset(p: StoredPasswordReset) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO password_resets (id, user_id, token_hash, expires_at, used_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [p.id, p.userId, p.tokenHash, p.expiresAt, p.usedAt, p.createdAt]
    );
  }

  async getPasswordResetByTokenHash(tokenHash: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM password_resets WHERE token_hash = $1 LIMIT 1', [tokenHash]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      tokenHash: String(r.token_hash),
      expiresAt: new Date(String(r.expires_at)).toISOString(),
      usedAt: r.used_at ? new Date(String(r.used_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  async markPasswordResetUsed(id: string, usedAt: string) {
    await this.ensureSchema();
    await this.pool.query('UPDATE password_resets SET used_at = $1 WHERE id = $2', [usedAt, id]);
  }

  async getAllergies(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, user_id as "userId", allergen, reaction, severity, recorded_date as "recordedDate", created_at as "createdAt" FROM allergies WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredAllergy[];
  }

  async addAllergy(a: StoredAllergy) {
    await this.ensureSchema();
    await this.pool.query(
      'INSERT INTO allergies (id, user_id, allergen, reaction, severity, recorded_date, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [a.id, a.userId, a.allergen, a.reaction, a.severity, a.recordedDate, a.createdAt]
    );
  }

  async updateAllergy(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredAllergy, 'allergen' | 'reaction' | 'severity' | 'recordedDate'>>
  ) {
    await this.ensureSchema();
    const existingRes = await this.pool.query(
      'SELECT id, user_id as "userId", allergen, reaction, severity, recorded_date as "recordedDate", created_at as "createdAt" FROM allergies WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    const existing = existingRes.rows[0]
      ? (normalizeRowTimestamps(existingRes.rows[0], ['createdAt']) as StoredAllergy)
      : undefined;
    if (!existing) return null;
    const merged: StoredAllergy = mergeDefined(existing, patch);
    await this.pool.query(
      'UPDATE allergies SET allergen = $1, reaction = $2, severity = $3, recorded_date = $4 WHERE id = $5 AND user_id = $6',
      [merged.allergen, merged.reaction, merged.severity, merged.recordedDate, id, userId]
    );
    return merged;
  }

  async deleteAllergy(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM allergies WHERE id = $1 AND user_id = $2', [id, userId]);
    return (res.rowCount || 0) > 0;
  }

  async getMedications(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, user_id as "userId", name, dosage, schedule, purpose, start_date as "startDate", end_date as "endDate", prescribing_clinician as "prescribingClinician", active, created_at as "createdAt" FROM medications WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredMedication[];
  }

  async addMedication(m: StoredMedication) {
    await this.ensureSchema();
    await this.pool.query(
      'INSERT INTO medications (id, user_id, name, dosage, schedule, purpose, start_date, end_date, prescribing_clinician, active, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [
        m.id,
        m.userId,
        m.name,
        m.dosage,
        m.schedule,
        m.purpose,
        m.startDate ?? null,
        m.endDate ?? null,
        m.prescribingClinician ?? null,
        m.active,
        m.createdAt,
      ]
    );
  }

  async updateMedication(
    id: string,
    userId: string,
    patch: Partial<
      Pick<
        StoredMedication,
        'name' | 'dosage' | 'schedule' | 'purpose' | 'startDate' | 'endDate' | 'prescribingClinician' | 'active'
      >
    >
  ) {
    await this.ensureSchema();
    const existingRes = await this.pool.query(
      'SELECT id, user_id as "userId", name, dosage, schedule, purpose, start_date as "startDate", end_date as "endDate", prescribing_clinician as "prescribingClinician", active, created_at as "createdAt" FROM medications WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    const existing = existingRes.rows[0]
      ? (normalizeRowTimestamps(existingRes.rows[0], ['createdAt']) as StoredMedication)
      : undefined;
    if (!existing) return null;
    const merged: StoredMedication = mergeDefined(existing, patch);
    await this.pool.query(
      'UPDATE medications SET name = $1, dosage = $2, schedule = $3, purpose = $4, start_date = $5, end_date = $6, prescribing_clinician = $7, active = $8 WHERE id = $9 AND user_id = $10',
      [
        merged.name,
        merged.dosage,
        merged.schedule,
        merged.purpose,
        merged.startDate ?? null,
        merged.endDate ?? null,
        merged.prescribingClinician ?? null,
        merged.active,
        id,
        userId,
      ]
    );
    return merged;
  }

  async toggleMedication(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'UPDATE medications SET active = NOT active WHERE id = $1 AND user_id = $2 RETURNING id, user_id as "userId", name, dosage, schedule, purpose, start_date as "startDate", end_date as "endDate", prescribing_clinician as "prescribingClinician", active, created_at as "createdAt"',
      [id, userId]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['createdAt']) as StoredMedication)
      : null;
  }

  async deleteMedication(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM medications WHERE id = $1 AND user_id = $2', [id, userId]);
    return (res.rowCount || 0) > 0;
  }

  async getMedicalHistory(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, user_id as "userId", date, title, category, provider, summary, status, created_at as "createdAt" FROM medical_history WHERE user_id = $1 ORDER BY date DESC',
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredMedicalHistory[];
  }

  async addMedicalHistory(h: StoredMedicalHistory) {
    await this.ensureSchema();
    await this.pool.query(
      'INSERT INTO medical_history (id, user_id, date, title, category, provider, summary, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [h.id, h.userId, h.date, h.title, h.category, h.provider, h.summary, h.status ?? null, h.createdAt]
    );
  }

  async updateMedicalHistory(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredMedicalHistory, 'date' | 'title' | 'category' | 'provider' | 'summary' | 'status'>>
  ) {
    await this.ensureSchema();
    const existingRes = await this.pool.query(
      'SELECT id, user_id as "userId", date, title, category, provider, summary, status, created_at as "createdAt" FROM medical_history WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    const existing = existingRes.rows[0]
      ? (normalizeRowTimestamps(existingRes.rows[0], ['createdAt']) as StoredMedicalHistory)
      : undefined;
    if (!existing) return null;
    const merged: StoredMedicalHistory = mergeDefined(existing, patch);
    await this.pool.query(
      'UPDATE medical_history SET date = $1, title = $2, category = $3, provider = $4, summary = $5, status = $6 WHERE id = $7 AND user_id = $8',
      [merged.date, merged.title, merged.category, merged.provider, merged.summary, merged.status ?? null, id, userId]
    );
    return merged;
  }

  async deleteMedicalHistory(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM medical_history WHERE id = $1 AND user_id = $2', [id, userId]);
    return (res.rowCount || 0) > 0;
  }

  async getTestResults(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, user_id as "userId", date, test_name as "testName", value, unit, reference_range as "referenceRange", status, notes, related_asset_id as "relatedAssetId", created_at as "createdAt" FROM test_results WHERE user_id = $1 ORDER BY date DESC',
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredTestResult[];
  }

  async addTestResult(r: StoredTestResult) {
    await this.ensureSchema();
    await this.pool.query(
      'INSERT INTO test_results (id, user_id, date, test_name, value, unit, reference_range, status, notes, related_asset_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [
        r.id,
        r.userId,
        r.date,
        r.testName,
        r.value,
        r.unit ?? null,
        r.referenceRange,
        r.status,
        r.notes,
        r.relatedAssetId ?? null,
        r.createdAt,
      ]
    );
  }

  async updateTestResult(
    id: string,
    userId: string,
    patch: Partial<Pick<StoredTestResult, 'date' | 'testName' | 'value' | 'unit' | 'referenceRange' | 'status' | 'notes'>>
  ) {
    await this.ensureSchema();
    const existingRes = await this.pool.query(
      'SELECT id, user_id as "userId", date, test_name as "testName", value, unit, reference_range as "referenceRange", status, notes, related_asset_id as "relatedAssetId", created_at as "createdAt" FROM test_results WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    const existing = existingRes.rows[0]
      ? (normalizeRowTimestamps(existingRes.rows[0], ['createdAt']) as StoredTestResult)
      : undefined;
    if (!existing) return null;
    const merged: StoredTestResult = mergeDefined(existing, patch);
    await this.pool.query(
      'UPDATE test_results SET date = $1, test_name = $2, value = $3, unit = $4, reference_range = $5, status = $6, notes = $7 WHERE id = $8 AND user_id = $9',
      [
        merged.date,
        merged.testName,
        merged.value,
        merged.unit ?? null,
        merged.referenceRange,
        merged.status,
        merged.notes,
        id,
        userId,
      ]
    );
    return merged;
  }

  async deleteTestResult(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM test_results WHERE id = $1 AND user_id = $2', [id, userId]);
    return (res.rowCount || 0) > 0;
  }

  async getConversations(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, user_id as "userId", title, category, updated_at as "updatedAt", created_at as "createdAt" FROM ai_conversations WHERE user_id = $1 ORDER BY updated_at DESC',
      [userId]
    );
    return res.rows.map((r) =>
      normalizeRowTimestamps(r, ['updatedAt', 'createdAt'])
    ) as StoredConversation[];
  }

  async getConversation(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, user_id as "userId", title, category, updated_at as "updatedAt", created_at as "createdAt" FROM ai_conversations WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['updatedAt', 'createdAt']) as StoredConversation)
      : null;
  }

  async createConversation(c: StoredConversation) {
    await this.ensureSchema();
    await this.pool.query(
      'INSERT INTO ai_conversations (id, user_id, title, category, updated_at, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [c.id, c.userId, c.title, c.category, c.updatedAt, c.createdAt]
    );
  }

  async updateConversation(id: string, userId: string, title: string, category: string, updatedAt: string) {
    await this.ensureSchema();
    await this.pool.query(
      'UPDATE ai_conversations SET title = $1, category = $2, updated_at = $3 WHERE id = $4 AND user_id = $5',
      [title, category, updatedAt, id, userId]
    );
  }

  async deleteConversation(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'DELETE FROM ai_conversations WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return (res.rowCount || 0) > 0;
  }

  async getConversationMessages(conversationId: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, conversation_id as "conversationId", user_id as "userId", role, content, category,
              attachments_json as attachments, follow_up_questions_json as "followUpQuestions",
              safety_warning as "safetyWarning", recommendations_json as recommendations,
              related_asset_id as "relatedAssetId", assessment_id as "assessmentId",
              metadata_json as metadata, created_at as "createdAt"
       FROM ai_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC`,
      [conversationId, userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredMessage[];
  }

  async addMessage(m: StoredMessage) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO ai_messages
       (id, conversation_id, user_id, role, content, category, attachments_json, follow_up_questions_json, safety_warning, recommendations_json, related_asset_id, assessment_id, metadata_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        m.id,
        m.conversationId,
        m.userId,
        m.role,
        m.content,
        m.category ?? null,
        m.attachments ? JSON.stringify(m.attachments) : null,
        m.followUpQuestions ? JSON.stringify(m.followUpQuestions) : null,
        m.safetyWarning ?? null,
        m.recommendations ? JSON.stringify(m.recommendations) : null,
        m.relatedAssetId ?? null,
        m.assessmentId ?? null,
        m.metadata ? JSON.stringify(m.metadata) : null,
        m.createdAt,
      ]
    );
  }

  async addAssessment(a: StoredAssessment) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO symptom_assessments
       (id, user_id, conversation_id, reported_symptoms, follow_up_answers_json, risk_factors_json, outcome, urgency_level, safety_warnings_json, recommendations_json, follow_up_info, ai_provider, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        a.id,
        a.userId,
        a.conversationId,
        a.reportedSymptoms,
        JSON.stringify(a.followUpAnswers),
        JSON.stringify(a.riskFactors),
        a.outcome,
        a.urgencyLevel,
        JSON.stringify(a.safetyWarnings),
        JSON.stringify(a.recommendations),
        a.followUpInfo,
        a.aiProvider,
        a.createdAt,
      ]
    );
  }

  async getAssessments(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", conversation_id as "conversationId", reported_symptoms as "reportedSymptoms",
              follow_up_answers_json as "followUpAnswers", risk_factors_json as "riskFactors", outcome,
              urgency_level as "urgencyLevel", safety_warnings_json as "safetyWarnings",
              recommendations_json as recommendations, follow_up_info as "followUpInfo",
              ai_provider as "aiProvider", created_at as "createdAt"
       FROM symptom_assessments WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredAssessment[];
  }

  async getDocuments(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", original_name as "originalName", storage_provider as "storageProvider",
              cloudinary_public_id as "cloudinaryPublicId", cloudinary_secure_url as "cloudinarySecureUrl",
              mime_type as "mimeType", size_bytes as "sizeBytes", sha256_checksum as checksum,
              document_type as "documentType", extracted_info_json as "extractedInfo",
              ai_analysis_json as "aiAnalysis",
              access_scope as "accessScope", created_at as "createdAt"
       FROM medical_documents WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredDocument[];
  }

  async getDocumentByChecksum(userId: string, checksum: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", original_name as "originalName", storage_provider as "storageProvider",
              cloudinary_public_id as "cloudinaryPublicId", cloudinary_secure_url as "cloudinarySecureUrl",
              mime_type as "mimeType", size_bytes as "sizeBytes", sha256_checksum as checksum,
              document_type as "documentType", extracted_info_json as "extractedInfo",
              ai_analysis_json as "aiAnalysis",
              access_scope as "accessScope", created_at as "createdAt"
       FROM medical_documents WHERE user_id = $1 AND sha256_checksum = $2 LIMIT 1`,
      [userId, checksum]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['createdAt']) as StoredDocument)
      : null;
  }

  async getDocumentById(id: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", original_name as "originalName", storage_provider as "storageProvider",
              cloudinary_public_id as "cloudinaryPublicId", cloudinary_secure_url as "cloudinarySecureUrl",
              mime_type as "mimeType", size_bytes as "sizeBytes", sha256_checksum as checksum,
              document_type as "documentType", extracted_info_json as "extractedInfo",
              ai_analysis_json as "aiAnalysis",
              access_scope as "accessScope", created_at as "createdAt"
       FROM medical_documents WHERE id = $1 LIMIT 1`,
      [id]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['createdAt']) as StoredDocument)
      : null;
  }

  async addDocument(d: StoredDocument) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO medical_documents
       (id, user_id, original_name, storage_provider, cloudinary_public_id, cloudinary_secure_url, mime_type, size_bytes, sha256_checksum, document_type, extracted_info_json, ai_analysis_json, access_scope, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        d.id,
        d.userId,
        d.originalName,
        d.storageProvider,
        d.cloudinaryPublicId ?? null,
        d.cloudinarySecureUrl ?? null,
        d.mimeType,
        d.sizeBytes,
        d.checksum,
        d.documentType,
        d.extractedInfo ? JSON.stringify(d.extractedInfo) : null,
        d.aiAnalysis ? JSON.stringify(d.aiAnalysis) : null,
        d.accessScope,
        d.createdAt,
      ]
    );
  }

  async updateDocumentOcr(id: string, userId: string, extractedInfo: Record<string, unknown>) {
    await this.ensureSchema();
    await this.pool.query(
      'UPDATE medical_documents SET extracted_info_json = $1 WHERE id = $2 AND user_id = $3',
      [JSON.stringify(extractedInfo), id, userId]
    );
  }

  async updateDocumentAnalysis(id: string, userId: string, aiAnalysis: Record<string, unknown>) {
    await this.ensureSchema();
    await this.pool.query(
      'UPDATE medical_documents SET ai_analysis_json = $1 WHERE id = $2 AND user_id = $3',
      [JSON.stringify(aiAnalysis), id, userId]
    );
  }

  async deleteDocument(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM medical_documents WHERE id = $1 AND user_id = $2', [
      id,
      userId,
    ]);
    return (res.rowCount || 0) > 0;
  }

  async getWomensHealthProfile(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT user_id as "userId", last_period_start_iso as "lastPeriodStartISO",
              average_cycle_length as "averageCycleLength", average_period_length as "averagePeriodLength",
              cycle_regularity as "cycleRegularity", reminders_enabled as "remindersEnabled",
              reminder_days_before as "reminderDaysBefore", updated_at as "updatedAt"
       FROM womens_health_profiles WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['updatedAt']) as StoredWomensHealthProfile)
      : null;
  }

  async upsertWomensHealthProfile(p: StoredWomensHealthProfile) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO womens_health_profiles
       (user_id, last_period_start_iso, average_cycle_length, average_period_length, cycle_regularity, reminders_enabled, reminder_days_before, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (user_id) DO UPDATE SET
         last_period_start_iso = EXCLUDED.last_period_start_iso,
         average_cycle_length = EXCLUDED.average_cycle_length,
         average_period_length = EXCLUDED.average_period_length,
         cycle_regularity = EXCLUDED.cycle_regularity,
         reminders_enabled = EXCLUDED.reminders_enabled,
         reminder_days_before = EXCLUDED.reminder_days_before,
         updated_at = EXCLUDED.updated_at`,
      [
        p.userId,
        p.lastPeriodStartISO,
        p.averageCycleLength,
        p.averagePeriodLength,
        p.cycleRegularity,
        p.remindersEnabled,
        p.reminderDaysBefore,
        p.updatedAt,
      ]
    );
  }

  async getWomensHealthLogs(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", date_iso as "dateISO", flow, symptoms_json as symptoms, notes, updated_at as "updatedAt"
       FROM womens_health_logs WHERE user_id = $1 ORDER BY date_iso DESC`,
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['updatedAt'])) as StoredWomensHealthLog[];
  }

  async upsertWomensHealthLog(l: StoredWomensHealthLog) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO womens_health_logs (id, user_id, date_iso, flow, symptoms_json, notes, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, date_iso) DO UPDATE SET
         flow = EXCLUDED.flow,
         symptoms_json = EXCLUDED.symptoms_json,
         notes = EXCLUDED.notes,
         updated_at = EXCLUDED.updated_at`,
      [l.id, l.userId, l.dateISO, l.flow, JSON.stringify(l.symptoms), l.notes, l.updatedAt]
    );
  }

  async getNotifications(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", notification_type as "notificationType", title, body,
              scheduled_for as "scheduledFor", delivery_status as "deliveryStatus",
              read_at as "readAt", dedupe_key as "dedupeKey", created_at as "createdAt"
       FROM notifications WHERE user_id = $1 ORDER BY scheduled_for DESC LIMIT 50`,
      [userId]
    );
    return res.rows.map((r) =>
      normalizeRowTimestamps(r, ['readAt', 'createdAt'])
    ) as StoredNotification[];
  }

  async findNotificationByDedupeKey(userId: string, dedupeKey: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", notification_type as "notificationType", title, body,
              scheduled_for as "scheduledFor", delivery_status as "deliveryStatus",
              read_at as "readAt", dedupe_key as "dedupeKey", created_at as "createdAt"
       FROM notifications WHERE user_id = $1 AND dedupe_key = $2 LIMIT 1`,
      [userId, dedupeKey]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['readAt', 'createdAt']) as StoredNotification)
      : null;
  }

  async addNotification(n: StoredNotification) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO notifications
       (id, user_id, notification_type, title, body, scheduled_for, delivery_status, read_at, dedupe_key, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        n.id,
        n.userId,
        n.notificationType,
        n.title,
        n.body,
        n.scheduledFor,
        n.deliveryStatus,
        n.readAt,
        n.dedupeKey,
        n.createdAt,
      ]
    );
  }

  async markNotificationRead(id: string, userId: string, readAt: string) {
    await this.ensureSchema();
    const res = await this.pool.query('UPDATE notifications SET read_at = $1 WHERE id = $2 AND user_id = $3', [
      readAt,
      id,
      userId,
    ]);
    return (res.rowCount || 0) > 0;
  }

  async getDeviceTokens(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", platform, fcm_token as "fcmToken", active, last_seen_at as "lastSeenAt", created_at as "createdAt"
       FROM device_tokens WHERE user_id = $1 AND active = TRUE ORDER BY last_seen_at DESC`,
      [userId]
    );
    return res.rows.map((r) =>
      normalizeRowTimestamps(r, ['lastSeenAt', 'createdAt'])
    ) as StoredDeviceToken[];
  }

  async upsertDeviceToken(t: StoredDeviceToken) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `INSERT INTO device_tokens (id, user_id, platform, fcm_token, active, last_seen_at, created_at)
       VALUES ($1,$2,$3,$4,TRUE,$5,$6)
       ON CONFLICT (user_id, fcm_token) DO UPDATE SET
         active = TRUE,
         platform = EXCLUDED.platform,
         last_seen_at = EXCLUDED.last_seen_at
       RETURNING id, (xmax = 0) AS inserted`,
      [t.id, t.userId, t.platform, t.fcmToken, t.lastSeenAt, t.createdAt]
    );
    const row = res.rows[0] as { id: string; inserted: boolean };
    return { deduplicated: !row.inserted, tokenId: row.id };
  }

  async deactivateDeviceToken(id: string, userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query('UPDATE device_tokens SET active = FALSE WHERE id = $1 AND user_id = $2', [
      id,
      userId,
    ]);
    return (res.rowCount || 0) > 0;
  }

  async getSubscription(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", plan_tier as "planTier", status, billing_currency as "billingCurrency",
              monthly_price_minor as "monthlyPriceMinor", provider, provider_subscription_ref as "providerSubscriptionRef",
              current_period_start as "currentPeriodStart", current_period_end as "currentPeriodEnd", updated_at as "updatedAt"
       FROM subscriptions WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], [
          'currentPeriodStart',
          'currentPeriodEnd',
          'updatedAt',
        ]) as StoredSubscription)
      : null;
  }

  async upsertSubscription(s: StoredSubscription) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO subscriptions
       (id, user_id, plan_tier, status, billing_currency, monthly_price_minor, provider, provider_subscription_ref, current_period_start, current_period_end, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (user_id) DO UPDATE SET
         plan_tier = EXCLUDED.plan_tier,
         status = EXCLUDED.status,
         billing_currency = EXCLUDED.billing_currency,
         monthly_price_minor = EXCLUDED.monthly_price_minor,
         provider = EXCLUDED.provider,
         provider_subscription_ref = EXCLUDED.provider_subscription_ref,
         current_period_start = EXCLUDED.current_period_start,
         current_period_end = EXCLUDED.current_period_end,
         updated_at = EXCLUDED.updated_at`,
      [
        s.id,
        s.userId,
        s.planTier,
        s.status,
        s.billingCurrency,
        s.monthlyPriceMinor,
        s.provider,
        s.providerSubscriptionRef,
        s.currentPeriodStart,
        s.currentPeriodEnd,
        s.updatedAt,
      ]
    );
  }

  async getPaymentTransactions(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", payment_reference as "paymentReference", provider, event_type as "eventType",
              plan_tier as "planTier", amount_minor as "amountMinor", currency, status,
              signature_verified as "signatureVerified", raw_payload_hash as "rawPayloadHash",
              verified_at as "verifiedAt", created_at as "createdAt"
       FROM payment_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [userId]
    );
    return res.rows.map((r) =>
      normalizeRowTimestamps(r, ['verifiedAt', 'createdAt'])
    ) as StoredPaymentTransaction[];
  }

  async getPaymentByReference(reference: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", payment_reference as "paymentReference", provider, event_type as "eventType",
              plan_tier as "planTier", amount_minor as "amountMinor", currency, status,
              signature_verified as "signatureVerified", raw_payload_hash as "rawPayloadHash",
              verified_at as "verifiedAt", created_at as "createdAt"
       FROM payment_transactions WHERE payment_reference = $1 LIMIT 1`,
      [reference]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['verifiedAt', 'createdAt']) as StoredPaymentTransaction)
      : null;
  }

  async recordPaymentAndActivateSubscription(params: {
    tx: StoredPaymentTransaction;
    periodStart: string;
    periodEnd: string;
  }) {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO payment_transactions
         (id, user_id, payment_reference, provider, event_type, plan_tier, amount_minor, currency, status, signature_verified, raw_payload_hash, verified_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          params.tx.id,
          params.tx.userId,
          params.tx.paymentReference,
          'paystack',
          params.tx.eventType,
          params.tx.planTier,
          params.tx.amountMinor,
          params.tx.currency,
          params.tx.status,
          params.tx.signatureVerified,
          params.tx.rawPayloadHash,
          params.tx.verifiedAt,
          params.tx.createdAt,
        ]
      );
      await client.query(
        `INSERT INTO subscriptions
         (id, user_id, plan_tier, status, billing_currency, monthly_price_minor, provider, provider_subscription_ref, current_period_start, current_period_end, updated_at)
         VALUES ($1,$2,$3,'active',$4,$5,'paystack',$6,$7,$8,$9)
         ON CONFLICT (user_id) DO UPDATE SET
           plan_tier = EXCLUDED.plan_tier,
           status = 'active',
           billing_currency = EXCLUDED.billing_currency,
           monthly_price_minor = EXCLUDED.monthly_price_minor,
           provider = 'paystack',
           provider_subscription_ref = EXCLUDED.provider_subscription_ref,
           current_period_start = EXCLUDED.current_period_start,
           current_period_end = EXCLUDED.current_period_end,
           updated_at = EXCLUDED.updated_at`,
        [
          newId('sub'),
          params.tx.userId,
          params.tx.planTier,
          params.tx.currency,
          params.tx.amountMinor,
          params.tx.paymentReference,
          params.periodStart,
          params.periodEnd,
          params.periodStart,
        ]
      );
      await client.query('UPDATE users SET plan_tier = $1, updated_at = $2 WHERE id = $3', [
        params.tx.planTier,
        params.periodStart,
        params.tx.userId,
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getFamilyByOwner(ownerUserId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT id, owner_user_id as "ownerUserId", family_name as "familyName", created_at as "createdAt" FROM family_accounts WHERE owner_user_id = $1 LIMIT 1',
      [ownerUserId]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['createdAt']) as StoredFamilyAccount)
      : null;
  }

  async createFamily(fam: StoredFamilyAccount) {
    await this.ensureSchema();
    await this.pool.query(
      'INSERT INTO family_accounts (id, owner_user_id, family_name, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (owner_user_id) DO NOTHING',
      [fam.id, fam.ownerUserId, fam.familyName, fam.createdAt]
    );
  }

  async getFamilyMembers(familyId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, family_id as "familyId", owner_user_id as "ownerUserId", linked_user_id as "linkedUserId",
              display_name as "displayName", relationship, is_minor as "isMinor", guardian_verified as "guardianVerified",
              allow_guardian_read as "allowGuardianRead", allow_emergency_card_read as "allowEmergencyCardRead",
              created_at as "createdAt"
       FROM family_members WHERE family_id = $1 ORDER BY created_at ASC`,
      [familyId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredFamilyMember[];
  }

  async getFamilyMemberById(memberId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, family_id as "familyId", owner_user_id as "ownerUserId", linked_user_id as "linkedUserId",
              display_name as "displayName", relationship, is_minor as "isMinor", guardian_verified as "guardianVerified",
              allow_guardian_read as "allowGuardianRead", allow_emergency_card_read as "allowEmergencyCardRead",
              created_at as "createdAt"
       FROM family_members WHERE id = $1 LIMIT 1`,
      [memberId]
    );
    return res.rows[0]
      ? (normalizeRowTimestamps(res.rows[0], ['createdAt']) as StoredFamilyMember)
      : null;
  }

  async addFamilyMember(m: StoredFamilyMember) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO family_members
       (id, family_id, owner_user_id, linked_user_id, display_name, relationship, is_minor, guardian_verified, allow_guardian_read, allow_emergency_card_read, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        m.id,
        m.familyId,
        m.ownerUserId,
        m.linkedUserId,
        m.displayName,
        m.relationship,
        m.isMinor,
        m.guardianVerified,
        m.allowGuardianRead,
        m.allowEmergencyCardRead,
        m.createdAt,
      ]
    );
  }

  async updateFamilyMemberPermissions(
    memberId: string,
    patch: { allowGuardianRead?: boolean; allowEmergencyCardRead?: boolean }
  ) {
    await this.ensureSchema();
    if (typeof patch.allowGuardianRead === 'boolean') {
      await this.pool.query('UPDATE family_members SET allow_guardian_read = $1 WHERE id = $2', [
        patch.allowGuardianRead,
        memberId,
      ]);
    }
    if (typeof patch.allowEmergencyCardRead === 'boolean') {
      await this.pool.query('UPDATE family_members SET allow_emergency_card_read = $1 WHERE id = $2', [
        patch.allowEmergencyCardRead,
        memberId,
      ]);
    }
  }

  async deleteFamilyMember(memberId: string, ownerUserId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      "DELETE FROM family_members WHERE id = $1 AND owner_user_id = $2 AND relationship != 'self'",
      [memberId, ownerUserId]
    );
    return (res.rowCount || 0) > 0;
  }

  async addAuditLog(l: StoredAuditLog) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO security_audit_logs
       (id, user_id, event_type, resource_type, resource_id, outcome, ip_address, details_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        l.id,
        l.userId,
        l.eventType,
        l.resourceType,
        l.resourceId,
        l.outcome,
        l.ipAddress,
        l.details ? JSON.stringify(l.details) : null,
        l.createdAt,
      ]
    );
  }

  async getRecentAuditLogs(userId: string) {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", event_type as "eventType", resource_type as "resourceType",
              resource_id as "resourceId", outcome, ip_address as "ipAddress", details_json as details,
              created_at as "createdAt"
       FROM security_audit_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25`,
      [userId]
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredAuditLog[];
  }

  private mapAdmin(row: Record<string, unknown>): StoredAdminUser {
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      passwordHash: String(row.password_hash),
      role: row.role as AdminRole,
      status: row.status as StoredAdminUser['status'],
      createdBy: row.created_by ? String(row.created_by) : null,
      lastLoginAt: row.last_login_at ? toIsoString(row.last_login_at) : null,
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    };
  }

  async countAdmins() {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT COUNT(*)::int AS cnt FROM admin_users');
    return Number(res.rows[0]?.cnt || 0);
  }

  async findAdminByEmail(email: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM admin_users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
    return res.rows[0] ? this.mapAdmin(res.rows[0]) : null;
  }

  async findAdminById(id: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM admin_users WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? this.mapAdmin(res.rows[0]) : null;
  }

  async listAdmins() {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM admin_users ORDER BY created_at DESC');
    return res.rows.map((r) => this.mapAdmin(r));
  }

  async createAdmin(a: StoredAdminUser) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO admin_users (id, name, email, password_hash, role, status, created_by, last_login_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [a.id, a.name, a.email, a.passwordHash, a.role, a.status, a.createdBy, a.lastLoginAt, a.createdAt, a.updatedAt]
    );
  }

  async updateAdmin(
    id: string,
    patch: Partial<Pick<StoredAdminUser, 'name' | 'role' | 'status' | 'passwordHash' | 'lastLoginAt' | 'updatedAt'>>
  ) {
    await this.ensureSchema();
    const existing = await this.findAdminById(id);
    if (!existing) return null;
    const merged = mergeDefined(existing, {
      ...patch,
      updatedAt: patch.updatedAt || new Date().toISOString(),
    });
    await this.pool.query(
      `UPDATE admin_users
       SET name = $1, role = $2, status = $3, password_hash = $4, last_login_at = $5, updated_at = $6
       WHERE id = $7`,
      [merged.name, merged.role, merged.status, merged.passwordHash, merged.lastLoginAt, merged.updatedAt, id]
    );
    return merged;
  }

  async createAdminSession(s: StoredAdminSession) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO admin_sessions (id, admin_id, token_hash, expires_at, revoked_at, ip_address, user_agent, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [s.id, s.adminId, s.tokenHash, s.expiresAt, s.revokedAt, s.ipAddress, s.userAgent, s.createdAt]
    );
  }

  async getAdminSessionByTokenHash(tokenHash: string) {
    await this.ensureSchema();
    const res = await this.pool.query('SELECT * FROM admin_sessions WHERE token_hash = $1 LIMIT 1', [tokenHash]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      adminId: String(r.admin_id),
      tokenHash: String(r.token_hash),
      expiresAt: toIsoString(r.expires_at),
      revokedAt: r.revoked_at ? toIsoString(r.revoked_at) : null,
      ipAddress: r.ip_address ? String(r.ip_address) : null,
      userAgent: r.user_agent ? String(r.user_agent) : null,
      createdAt: toIsoString(r.created_at),
    };
  }

  async revokeAdminSession(sessionId: string, revokedAt: string) {
    await this.ensureSchema();
    await this.pool.query('UPDATE admin_sessions SET revoked_at = $1 WHERE id = $2', [revokedAt, sessionId]);
  }

  async revokeAllAdminSessions(adminId: string, revokedAt: string) {
    await this.ensureSchema();
    await this.pool.query(
      'UPDATE admin_sessions SET revoked_at = $1 WHERE admin_id = $2 AND revoked_at IS NULL',
      [revokedAt, adminId]
    );
  }

  async getAdminOverviewStats(): Promise<AdminOverviewStats> {
    await this.ensureSchema();
    const [uRes, sRes, aRes, cRes, dRes, subRes, payRes, hcRes, admRes] = await Promise.all([
      this.pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE email_verified = TRUE)::int AS verified,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active,
                COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended
         FROM users`
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM sessions WHERE revoked_at IS NULL AND expires_at > NOW()`
      ),
      this.pool.query(`SELECT COUNT(*)::int AS cnt FROM symptom_assessments`),
      this.pool.query(`SELECT COUNT(*)::int AS cnt FROM ai_conversations`),
      this.pool.query(`SELECT COUNT(*)::int AS cnt FROM medical_documents`),
      this.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM subscriptions WHERE status = 'active' AND plan_tier != 'free'`
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount_minor), 0)::bigint AS revenue
         FROM payment_transactions WHERE status = 'verified'`
      ),
      this.pool.query(`SELECT COUNT(*)::int AS cnt FROM health_content WHERE published = TRUE`),
      this.pool.query(`SELECT COUNT(*)::int AS cnt FROM admin_users`),
    ]);
    return {
      totalUsers: Number(uRes.rows[0]?.total || 0),
      verifiedUsers: Number(uRes.rows[0]?.verified || 0),
      activeUsers: Number(uRes.rows[0]?.active || 0),
      suspendedUsers: Number(uRes.rows[0]?.suspended || 0),
      activeSessions: Number(sRes.rows[0]?.cnt || 0),
      totalAssessments: Number(aRes.rows[0]?.cnt || 0),
      totalConversations: Number(cRes.rows[0]?.cnt || 0),
      totalDocuments: Number(dRes.rows[0]?.cnt || 0),
      activeSubscriptions: Number(subRes.rows[0]?.cnt || 0),
      verifiedPaymentsCount: Number(payRes.rows[0]?.cnt || 0),
      verifiedRevenueMinor: Number(payRes.rows[0]?.revenue || 0),
      publishedContentCount: Number(hcRes.rows[0]?.cnt || 0),
      totalAdmins: Number(admRes.rows[0]?.cnt || 0),
    };
  }

  async listAllUsers(params?: {
    q?: string;
    status?: string;
    planTier?: string;
    role?: string;
    page?: number;
    pageSize?: number;
  }): Promise<AdminUserListResult> {
    await this.ensureSchema();
    const page = Math.max(1, Number(params?.page || 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(params?.pageSize || 20) || 20));
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params?.status && params.status !== 'all') {
      values.push(params.status);
      conditions.push(`u.status = $${values.length}`);
    }
    if (params?.planTier && params.planTier !== 'all') {
      values.push(params.planTier);
      conditions.push(`u.plan_tier = $${values.length}`);
    }
    if (params?.role && params.role !== 'all') {
      if (params.role === 'patient') {
        conditions.push(`a.role IS NULL`);
      } else {
        values.push(params.role);
        conditions.push(`a.role = $${values.length}`);
      }
    }
    if (params?.q && params.q.trim()) {
      values.push(`%${params.q.trim()}%`);
      conditions.push(`(u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR u.id ILIKE $${values.length})`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.pool.query(
      `SELECT COUNT(*)::int AS cnt
       FROM users u
       LEFT JOIN admin_users a ON LOWER(a.email) = LOWER(u.email)
       ${where}`,
      values
    );
    const total = Number(countRes.rows[0]?.cnt || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const queryValues = [...values, pageSize, offset];
    const limitIdx = values.length + 1;
    const offsetIdx = values.length + 2;

    const res = await this.pool.query(
      `SELECT u.*, a.role AS admin_role, s.status AS sub_status, s.current_period_end AS sub_period_end
       FROM users u
       LEFT JOIN admin_users a ON LOWER(a.email) = LOWER(u.email)
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ${where}
       ORDER BY u.created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      queryValues
    );

    return {
      users: res.rows.map((r) => {
        const base = this.mapUser(r);
        const adminRole = r.admin_role ? (String(r.admin_role) as AdminRole) : null;
        return {
          ...base,
          role: adminRole || 'patient',
          adminRole,
          subscriptionStatus: r.sub_status
            ? (String(r.sub_status) as StoredSubscription['status'])
            : base.planTier === 'free'
              ? 'inactive'
              : 'active',
          subscriptionPeriodEnd: r.sub_period_end ? toIsoString(r.sub_period_end) : null,
        };
      }),
      total,
      page: safePage,
      pageSize,
      totalPages,
    };
  }

  async getAdminUserDetail(userId: string): Promise<AdminUserDetailResult | null> {
    await this.ensureSchema();
    const user = await this.findUserById(userId);
    if (!user) return null;

    const [
      adm,
      sub,
      payments,
      asmRes,
      convRes,
      msgRes,
      docRes,
      algRes,
      medRes,
      histRes,
      labRes,
      sesRes,
      auditRes,
    ] = await Promise.all([
      this.findAdminByEmail(user.email),
      this.getSubscription(userId),
      this.getPaymentTransactions(userId),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM symptom_assessments WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM ai_conversations WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM ai_messages WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM medical_documents WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM allergies WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM medications WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM medical_history WHERE user_id = $1', [userId]),
      this.pool.query('SELECT COUNT(*)::int AS cnt FROM test_results WHERE user_id = $1', [userId]),
      this.pool.query(
        `SELECT COUNT(*) FILTER (WHERE revoked_at IS NULL AND expires_at > NOW())::int AS active_cnt,
                MAX(created_at) AS last_session_at
         FROM sessions WHERE user_id = $1`,
        [userId]
      ),
      this.pool.query(
        `SELECT id, user_id as "userId", event_type as "eventType", resource_type as "resourceType",
                resource_id as "resourceId", outcome, ip_address as "ipAddress", details_json as details,
                created_at as "createdAt"
         FROM security_audit_logs
         WHERE user_id = $1 OR resource_id = $1
         ORDER BY created_at DESC LIMIT 25`,
        [userId]
      ),
    ]);

    const summary: AdminManagedUserSummary = {
      ...user,
      role: adm ? adm.role : 'patient',
      adminRole: adm ? adm.role : null,
      subscriptionStatus: sub?.status || (user.planTier === 'free' ? 'inactive' : 'active'),
      subscriptionPeriodEnd: sub?.currentPeriodEnd || null,
    };

    return {
      user: summary,
      adminAccount: adm
        ? {
            id: adm.id,
            name: adm.name,
            email: adm.email,
            role: adm.role,
            status: adm.status,
            createdBy: adm.createdBy,
            lastLoginAt: adm.lastLoginAt,
            createdAt: adm.createdAt,
            updatedAt: adm.updatedAt,
          }
        : null,
      subscription: sub,
      payments,
      activity: {
        assessmentsCount: Number(asmRes.rows[0]?.cnt || 0),
        conversationsCount: Number(convRes.rows[0]?.cnt || 0),
        messagesCount: Number(msgRes.rows[0]?.cnt || 0),
        documentsCount: Number(docRes.rows[0]?.cnt || 0),
        allergiesCount: Number(algRes.rows[0]?.cnt || 0),
        medicationsCount: Number(medRes.rows[0]?.cnt || 0),
        historyCount: Number(histRes.rows[0]?.cnt || 0),
        testResultsCount: Number(labRes.rows[0]?.cnt || 0),
        activeSessionsCount: Number(sesRes.rows[0]?.active_cnt || 0),
        lastSessionAt: sesRes.rows[0]?.last_session_at ? toIsoString(sesRes.rows[0].last_session_at) : null,
      },
      recentAuditLogs: auditRes.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredAuditLog[],
    };
  }

  async adminUpdateUser(
    userId: string,
    patch: Partial<Pick<StoredUserRecord, 'status' | 'planTier' | 'emailVerified' | 'updatedAt'>>
  ): Promise<AdminManagedUserSummary | null> {
    await this.ensureSchema();
    const existing = await this.findUserById(userId);
    if (!existing) return null;
    const now = patch.updatedAt || new Date().toISOString();
    const merged = mergeDefined(existing, {
      ...patch,
      updatedAt: now,
    });
    await this.pool.query(
      `UPDATE users SET status = $1, plan_tier = $2, email_verified = $3, updated_at = $4 WHERE id = $5`,
      [merged.status, merged.planTier, merged.emailVerified, merged.updatedAt, userId]
    );
    if (patch.status === 'suspended' || patch.status === 'deleted') {
      await this.revokeAllUserSessions(userId, merged.updatedAt);
    }
    if (patch.planTier !== undefined) {
      const settings = await this.getSystemSettings();
      const monthlyPriceMinor =
        patch.planTier === 'individual-premium'
          ? Math.round((settings.individualPremiumMonthlyNgn || 3000) * 100)
          : patch.planTier === 'family-premium' && settings.familyPremiumMonthlyNgn
            ? Math.round(settings.familyPremiumMonthlyNgn * 100)
            : 0;
      const existingSub = await this.getSubscription(userId);
      const periodEnd =
        patch.planTier === 'free'
          ? null
          : existingSub?.currentPeriodEnd || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      await this.upsertSubscription({
        id: existingSub?.id || newId('sub'),
        userId,
        planTier: patch.planTier,
        status: patch.planTier === 'free' ? (existingSub ? 'cancelled' : 'inactive') : 'active',
        billingCurrency: existingSub?.billingCurrency || 'NGN',
        monthlyPriceMinor,
        provider: existingSub?.provider || 'paystack',
        providerSubscriptionRef: existingSub?.providerSubscriptionRef || null,
        currentPeriodStart: existingSub?.currentPeriodStart || (patch.planTier === 'free' ? null : now),
        currentPeriodEnd: periodEnd,
        updatedAt: now,
      });
    }
    const [adm, sub] = await Promise.all([
      this.findAdminByEmail(merged.email),
      this.getSubscription(userId),
    ]);
    return {
      ...merged,
      role: adm ? adm.role : 'patient',
      adminRole: adm ? adm.role : null,
      subscriptionStatus: sub?.status || (merged.planTier === 'free' ? 'inactive' : 'active'),
      subscriptionPeriodEnd: sub?.currentPeriodEnd || null,
    };
  }

  async listAllSubscriptions() {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT s.id, s.user_id as "userId", s.plan_tier as "planTier", s.status, s.billing_currency as "billingCurrency",
              s.monthly_price_minor as "monthlyPriceMinor", s.provider, s.provider_subscription_ref as "providerSubscriptionRef",
              s.current_period_start as "currentPeriodStart", s.current_period_end as "currentPeriodEnd", s.updated_at as "updatedAt",
              COALESCE(u.email, '') as "userEmail", COALESCE(u.name, 'Unknown User') as "userName"
       FROM subscriptions s LEFT JOIN users u ON u.id = s.user_id
       ORDER BY s.updated_at DESC LIMIT 200`
    );
    return res.rows.map((r) =>
      normalizeRowTimestamps(r, ['currentPeriodStart', 'currentPeriodEnd', 'updatedAt'])
    ) as Array<StoredSubscription & { userEmail: string; userName: string }>;
  }

  async listAllPayments() {
    await this.ensureSchema();
    const res = await this.pool.query(
      `SELECT p.id, p.user_id as "userId", p.payment_reference as "paymentReference", p.provider, p.event_type as "eventType",
              p.plan_tier as "planTier", p.amount_minor as "amountMinor", p.currency, p.status,
              p.signature_verified as "signatureVerified", p.raw_payload_hash as "rawPayloadHash",
              p.verified_at as "verifiedAt", p.created_at as "createdAt",
              COALESCE(u.email, '') as "userEmail", COALESCE(u.name, 'Unknown User') as "userName"
       FROM payment_transactions p LEFT JOIN users u ON u.id = p.user_id
       ORDER BY p.created_at DESC LIMIT 200`
    );
    return res.rows.map((r) =>
      normalizeRowTimestamps(r, ['verifiedAt', 'createdAt'])
    ) as Array<StoredPaymentTransaction & { userEmail: string; userName: string }>;
  }

  async adminUpdateSubscription(
    userId: string,
    patch: {
      planTier: StoredSubscription['planTier'];
      status: StoredSubscription['status'];
      currentPeriodEnd?: string | null;
    }
  ) {
    await this.ensureSchema();
    const user = await this.findUserById(userId);
    if (!user) return null;
    const now = new Date().toISOString();
    const existing = await this.getSubscription(userId);
    const next: StoredSubscription = {
      id: existing?.id || newId('sub'),
      userId,
      planTier: patch.planTier,
      status: patch.status,
      billingCurrency: existing?.billingCurrency || 'NGN',
      monthlyPriceMinor: patch.planTier === 'individual-premium' ? 300_000 : existing?.monthlyPriceMinor ?? 0,
      provider: existing?.provider || 'paystack',
      providerSubscriptionRef: existing?.providerSubscriptionRef || null,
      currentPeriodStart:
        existing?.currentPeriodStart || (patch.status === 'active' ? now : null),
      currentPeriodEnd:
        patch.currentPeriodEnd !== undefined ? patch.currentPeriodEnd : existing?.currentPeriodEnd || null,
      updatedAt: now,
    };
    await this.upsertSubscription(next);
    await this.pool.query('UPDATE users SET plan_tier = $1, updated_at = $2 WHERE id = $3', [
      patch.status === 'active' ? patch.planTier : 'free',
      now,
      userId,
    ]);
    return next;
  }

  async listHealthContent(onlyPublished = false) {
    await this.ensureSchema();
    const where = onlyPublished ? 'WHERE published = TRUE' : '';
    const res = await this.pool.query(
      `SELECT id, title, kicker, category, summary, body, asset_id as "assetId", target_tab as "targetTab",
              published, author_admin_id as "authorAdminId", created_at as "createdAt", updated_at as "updatedAt"
       FROM health_content ${where} ORDER BY updated_at DESC`
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt', 'updatedAt'])) as StoredHealthContent[];
  }

  async upsertHealthContent(item: StoredHealthContent) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO health_content
       (id, title, kicker, category, summary, body, asset_id, target_tab, published, author_admin_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         kicker = EXCLUDED.kicker,
         category = EXCLUDED.category,
         summary = EXCLUDED.summary,
         body = EXCLUDED.body,
         asset_id = EXCLUDED.asset_id,
         target_tab = EXCLUDED.target_tab,
         published = EXCLUDED.published,
         updated_at = EXCLUDED.updated_at`,
      [
        item.id,
        item.title,
        item.kicker,
        item.category,
        item.summary,
        item.body,
        item.assetId,
        item.targetTab,
        item.published,
        item.authorAdminId,
        item.createdAt,
        item.updatedAt,
      ]
    );
  }

  async deleteHealthContent(id: string) {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM health_content WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  }

  async listAuditLogs(params?: { outcome?: string; q?: string; limit?: number }) {
    await this.ensureSchema();
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (params?.outcome && params.outcome !== 'all') {
      values.push(params.outcome);
      conditions.push(`outcome = $${values.length}`);
    }
    if (params?.q && params.q.trim()) {
      values.push(`%${params.q.trim()}%`);
      conditions.push(
        `(event_type ILIKE $${values.length} OR COALESCE(user_id,'') ILIKE $${values.length} OR COALESCE(resource_type,'') ILIKE $${values.length} OR COALESCE(resource_id,'') ILIKE $${values.length})`
      );
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Number(params?.limit || 100)));
    values.push(limit);
    const res = await this.pool.query(
      `SELECT id, user_id as "userId", event_type as "eventType", resource_type as "resourceType",
              resource_id as "resourceId", outcome, ip_address as "ipAddress", details_json as details,
              created_at as "createdAt"
       FROM security_audit_logs ${where} ORDER BY created_at DESC LIMIT $${values.length}`,
      values
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredAuditLog[];
  }

  async getSystemSettings(): Promise<SystemSettingsPayload> {
    if (this.settingsCache && this.settingsCache.expiresAt > Date.now()) {
      return { ...this.settingsCache.value };
    }
    await this.ensureSchema();
    const res = await this.pool.query(`SELECT value_json FROM system_settings WHERE key = 'platform_config' LIMIT 1`);
    const raw = res.rows[0]?.value_json as Partial<SystemSettingsPayload> | undefined;
    const settings = { ...DEFAULT_SYSTEM_SETTINGS, ...(raw || {}) };
    this.settingsCache = { value: settings, expiresAt: Date.now() + 30_000 };
    return { ...settings };
  }

  async updateSystemSettings(patch: Partial<SystemSettingsPayload>, updatedBy: string) {
    await this.ensureSchema();
    this.settingsCache = null;
    const current = await this.getSystemSettings();
    const merged = mergeDefined(current, patch);
    await this.pool.query(
      `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
       VALUES ('platform_config', $1::jsonb, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [JSON.stringify(merged), updatedBy]
    );
    this.settingsCache = { value: merged, expiresAt: Date.now() + 30_000 };
    return { ...merged };
  }

  private mapFacilityRow(r: Record<string, unknown>): StoredHealthcareFacility {
    return {
      id: String(r.id),
      name: String(r.name),
      category: r.category as StoredHealthcareFacility['category'],
      description: String(r.description || ''),
      contactPersonName: String(r.contact_person_name || ''),
      contactPersonRole: String(r.contact_person_role || ''),
      phone: String(r.phone || ''),
      whatsapp: String(r.whatsapp || ''),
      email: String(r.email || ''),
      address: String(r.address || ''),
      state: String(r.state || ''),
      lga: String(r.lga || ''),
      community: String(r.community || ''),
      lat: Number(r.lat),
      lng: Number(r.lng),
      operatingHours: parseJsonSafe(r.operating_hours_json, {
        is24Hours: Boolean(r.is_24_hours),
        openPublicHolidays: Boolean(r.open_public_holidays),
        emergencyAvailable: Boolean(r.has_emergency),
      }),
      is24Hours: Boolean(r.is_24_hours),
      openPublicHolidays: Boolean(r.open_public_holidays),
      hasEmergency: Boolean(r.has_emergency),
      services: parseJsonSafe(r.services_json, []),
      specialties: parseJsonSafe(r.specialties_json, []),
      diagnosticServices: parseJsonSafe(r.diagnostic_services_json, []),
      regulatoryBody: String(r.regulatory_body || ''),
      licenseNumber: String(r.license_number || ''),
      licenseExpiryDate: r.license_expiry_date ? String(r.license_expiry_date) : null,
      documents: parseJsonSafe(r.documents_json, []),
      verificationStatus: r.verification_status as StoredHealthcareFacility['verificationStatus'],
      verificationNotes: String(r.verification_notes || ''),
      verifiedByAdminId: r.verified_by_admin_id ? String(r.verified_by_admin_id) : null,
      verifiedAt: r.verified_at ? toIsoString(r.verified_at) : null,
      partnershipStatus: r.partnership_status as StoredHealthcareFacility['partnershipStatus'],
      recruitmentStatus: r.recruitment_status as StoredHealthcareFacility['recruitmentStatus'],
      assignedAdminId: r.assigned_admin_id ? String(r.assigned_admin_id) : null,
      rating: Number(r.rating || 4.5),
      reviewsCount: Number(r.reviews_count || 0),
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
    };
  }

  async listFacilities(params?: {
    state?: string;
    lga?: string;
    community?: string;
    category?: string;
    verificationStatus?: string;
    partnershipStatus?: string;
    recruitmentStatus?: string;
    q?: string;
  }): Promise<StoredHealthcareFacility[]> {
    await this.ensureSchema();
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params?.state && params.state !== 'All States') {
      values.push(params.state.trim().toLowerCase());
      conditions.push(`LOWER(state) = $${values.length}`);
    }
    if (params?.lga && params.lga !== 'All LGAs') {
      values.push(params.lga.trim().toLowerCase());
      conditions.push(`LOWER(lga) = $${values.length}`);
    }
    if (params?.community && params.community.trim()) {
      values.push(params.community.trim().toLowerCase());
      conditions.push(`LOWER(community) = $${values.length}`);
    }
    if (params?.category && params.category !== 'all') {
      const cat = params.category.trim().toLowerCase();
      if (cat === 'hospital') {
        conditions.push(`category IN ('hospital', 'private_hospital', 'public_hospital')`);
      } else if (cat === 'clinic') {
        conditions.push(`category IN ('clinic', 'phc', 'medical_centre')`);
      } else if (cat === 'pharmacy') {
        conditions.push(`category IN ('pharmacy', 'chemist')`);
      } else if (cat === 'lab') {
        conditions.push(`category IN ('diagnostic_lab')`);
      } else {
        values.push(cat);
        conditions.push(`category = $${values.length}`);
      }
    }
    if (params?.verificationStatus && params.verificationStatus !== 'all') {
      values.push(params.verificationStatus);
      conditions.push(`verification_status = $${values.length}`);
    }
    if (params?.partnershipStatus && params.partnershipStatus !== 'all') {
      values.push(params.partnershipStatus);
      conditions.push(`partnership_status = $${values.length}`);
    }
    if (params?.recruitmentStatus && params.recruitmentStatus !== 'all') {
      values.push(params.recruitmentStatus);
      conditions.push(`recruitment_status = $${values.length}`);
    }
    if (params?.q && params.q.trim()) {
      values.push(`%${params.q.trim().toLowerCase()}%`);
      conditions.push(
        `(LOWER(name) LIKE $${values.length} OR LOWER(address) LIKE $${values.length} OR LOWER(community) LIKE $${values.length} OR LOWER(lga) LIKE $${values.length})`
      );
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await this.pool.query(
      `SELECT * FROM healthcare_facilities ${where} ORDER BY updated_at DESC`,
      values
    );
    return res.rows.map((r) => this.mapFacilityRow(r));
  }

  async getFacilityById(id: string): Promise<StoredHealthcareFacility | null> {
    await this.ensureSchema();
    const res = await this.pool.query(`SELECT * FROM healthcare_facilities WHERE id = $1 LIMIT 1`, [id]);
    if (res.rows.length === 0) return null;
    return this.mapFacilityRow(res.rows[0]);
  }

  async createFacility(facility: StoredHealthcareFacility): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO healthcare_facilities (
        id, name, category, description, contact_person_name, contact_person_role,
        phone, whatsapp, email, address, state, lga, community, lat, lng,
        operating_hours_json, is_24_hours, open_public_holidays, has_emergency,
        services_json, specialties_json, diagnostic_services_json,
        regulatory_body, license_number, license_expiry_date, documents_json,
        verification_status, verification_notes, verified_by_admin_id, verified_at,
        partnership_status, recruitment_status, assigned_admin_id, rating, reviews_count,
        created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,
        $7,$8,$9,$10,$11,$12,$13,$14,$15,
        $16,$17,$18,$19,
        $20,$21,$22,
        $23,$24,$25,$26,
        $27,$28,$29,$30,
        $31,$32,$33,$34,$35,
        $36,$37
      ) ON CONFLICT (id) DO NOTHING`,
      [
        facility.id,
        facility.name,
        facility.category,
        facility.description,
        facility.contactPersonName,
        facility.contactPersonRole,
        facility.phone,
        facility.whatsapp,
        facility.email,
        facility.address,
        facility.state,
        facility.lga,
        facility.community,
        facility.lat,
        facility.lng,
        JSON.stringify(facility.operatingHours || {}),
        facility.is24Hours,
        facility.openPublicHolidays,
        facility.hasEmergency,
        JSON.stringify(facility.services || []),
        JSON.stringify(facility.specialties || []),
        JSON.stringify(facility.diagnosticServices || []),
        facility.regulatoryBody,
        facility.licenseNumber,
        facility.licenseExpiryDate,
        JSON.stringify(facility.documents || []),
        facility.verificationStatus,
        facility.verificationNotes,
        facility.verifiedByAdminId,
        facility.verifiedAt,
        facility.partnershipStatus,
        facility.recruitmentStatus,
        facility.assignedAdminId,
        facility.rating,
        facility.reviewsCount,
        facility.createdAt,
        facility.updatedAt,
      ]
    );
  }

  async updateFacility(id: string, patch: Partial<StoredHealthcareFacility>): Promise<StoredHealthcareFacility | null> {
    await this.ensureSchema();
    const existing = await this.getFacilityById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const merged = mergeDefined(existing, { ...patch, updatedAt: now });

    await this.pool.query(
      `UPDATE healthcare_facilities SET
        name = $2, category = $3, description = $4, contact_person_name = $5, contact_person_role = $6,
        phone = $7, whatsapp = $8, email = $9, address = $10, state = $11, lga = $12, community = $13,
        lat = $14, lng = $15, operating_hours_json = $16, is_24_hours = $17, open_public_holidays = $18,
        has_emergency = $19, services_json = $20, specialties_json = $21, diagnostic_services_json = $22,
        regulatory_body = $23, license_number = $24, license_expiry_date = $25, documents_json = $26,
        verification_status = $27, verification_notes = $28, verified_by_admin_id = $29, verified_at = $30,
        partnership_status = $31, recruitment_status = $32, assigned_admin_id = $33, rating = $34,
        reviews_count = $35, updated_at = $36
      WHERE id = $1`,
      [
        id,
        merged.name,
        merged.category,
        merged.description,
        merged.contactPersonName,
        merged.contactPersonRole,
        merged.phone,
        merged.whatsapp,
        merged.email,
        merged.address,
        merged.state,
        merged.lga,
        merged.community,
        merged.lat,
        merged.lng,
        JSON.stringify(merged.operatingHours || {}),
        merged.is24Hours,
        merged.openPublicHolidays,
        merged.hasEmergency,
        JSON.stringify(merged.services || []),
        JSON.stringify(merged.specialties || []),
        JSON.stringify(merged.diagnosticServices || []),
        merged.regulatoryBody,
        merged.licenseNumber,
        merged.licenseExpiryDate,
        JSON.stringify(merged.documents || []),
        merged.verificationStatus,
        merged.verificationNotes,
        merged.verifiedByAdminId,
        merged.verifiedAt,
        merged.partnershipStatus,
        merged.recruitmentStatus,
        merged.assignedAdminId,
        merged.rating,
        merged.reviewsCount,
        now,
      ]
    );
    return merged;
  }

  async deleteFacility(id: string): Promise<boolean> {
    await this.ensureSchema();
    const res = await this.pool.query('DELETE FROM healthcare_facilities WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  }

  async addOutreachLog(log: StoredFacilityOutreachLog): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO facility_outreach_logs (
        id, facility_id, admin_id, admin_name, contact_date, contact_method,
        was_reached, is_interested, conversation_notes, follow_up_date, recruitment_status, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        log.id,
        log.facilityId,
        log.adminId,
        log.adminName,
        log.contactDate,
        log.contactMethod,
        log.wasReached,
        log.isInterested,
        log.conversationNotes,
        log.followUpDate,
        log.recruitmentStatus,
        log.createdAt,
      ]
    );
  }

  async listOutreachLogs(facilityId?: string): Promise<StoredFacilityOutreachLog[]> {
    await this.ensureSchema();
    const where = facilityId ? 'WHERE facility_id = $1' : '';
    const params = facilityId ? [facilityId] : [];
    const res = await this.pool.query(
      `SELECT id, facility_id as "facilityId", admin_id as "adminId", admin_name as "adminName",
              contact_date as "contactDate", contact_method as "contactMethod", was_reached as "wasReached",
              is_interested as "isInterested", conversation_notes as "conversationNotes",
              follow_up_date as "followUpDate", recruitment_status as "recruitmentStatus", created_at as "createdAt"
       FROM facility_outreach_logs ${where} ORDER BY contact_date DESC`,
      params
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['contactDate', 'createdAt'])) as StoredFacilityOutreachLog[];
  }

  async addFacilityStatusAudit(audit: StoredFacilityStatusAudit): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO facility_status_audit (
        id, facility_id, admin_id, admin_name, previous_status, new_status, reason_or_notes, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        audit.id,
        audit.facilityId,
        audit.adminId,
        audit.adminName,
        audit.previousStatus,
        audit.newStatus,
        audit.reasonOrNotes,
        audit.createdAt,
      ]
    );
  }

  async listFacilityStatusAudits(facilityId?: string): Promise<StoredFacilityStatusAudit[]> {
    await this.ensureSchema();
    const where = facilityId ? 'WHERE facility_id = $1' : '';
    const params = facilityId ? [facilityId] : [];
    const res = await this.pool.query(
      `SELECT id, facility_id as "facilityId", admin_id as "adminId", admin_name as "adminName",
              previous_status as "previousStatus", new_status as "newStatus",
              reason_or_notes as "reasonOrNotes", created_at as "createdAt"
       FROM facility_status_audit ${where} ORDER BY created_at DESC`,
      params
    );
    return res.rows.map((r) => normalizeRowTimestamps(r, ['createdAt'])) as StoredFacilityStatusAudit[];
  }

  async getFacilityOverviewStats(): Promise<FacilityOverviewStats> {
    await this.ensureSchema();
    const facilities = await this.listFacilities();
    const stats: FacilityOverviewStats = {
      totalFacilities: facilities.length,
      verifiedPartners: facilities.filter((f) => f.partnershipStatus === 'verified_partner').length,
      pendingPartnerships: facilities.filter((f) => f.partnershipStatus === 'pending').length,
      awaitingVerification: facilities.filter((f) => f.verificationStatus === 'pending' || f.verificationStatus === 'under_verification').length,
      contactedFacilities: facilities.filter((f) => f.recruitmentStatus !== 'not_contacted').length,
      interestedFacilities: facilities.filter((f) => f.recruitmentStatus === 'interested').length,
      rejectedPartnerships: facilities.filter((f) => f.recruitmentStatus === 'rejected' || f.verificationStatus === 'rejected').length,
      suspendedFacilities: facilities.filter((f) => f.partnershipStatus === 'suspended' || f.verificationStatus === 'suspended').length,
      byState: {},
      byCategory: {},
    };
    for (const f of facilities) {
      stats.byState[f.state] = (stats.byState[f.state] || 0) + 1;
      stats.byCategory[f.category] = (stats.byCategory[f.category] || 0) + 1;
    }
    return stats;
  }
}

export function createVitecareStore(options?: { snapshotPath?: string | ':memory:' }): VitecareStore {
  if (options?.snapshotPath === ':memory:') {
    return new SnapshotStore(':memory:');
  }
  if (isPostgresConfigured()) {
    return new PostgresStore();
  }
  const defaultPath =
    options?.snapshotPath || path.resolve(process.cwd(), 'data', 'vitecare-store.json');
  return new SnapshotStore(defaultPath);
}
