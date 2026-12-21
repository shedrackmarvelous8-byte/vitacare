export type AppTab = 'home' | 'assistant' | 'health' | 'care' | 'premium' | 'profile';

export type SubView = 'none' | 'womens-health';

export interface ConsentPreferences {
  symptomProcessing: boolean;
  localHealthStorage: boolean;
  locationForNearbyCare: boolean;
  cycleReminders: boolean;
  sharePersonalHealthContext?: boolean;
}

export interface UserProfile {
  id?: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  age: number;
  bloodType: string;
  heightCm: number;
  weightKg: number;
  emergencyContactName: string;
  emergencyContactPhone: string;
  locationState?: string;
  locationLga?: string;
  locationCommunity?: string;
  accountMode: 'guest' | 'signed-in' | 'new-account';
  planTier: 'free' | 'individual-premium' | 'family-premium';
  onboarded: boolean;
  consents: ConsentPreferences;
}

export interface SymptomCategory {
  id: string;
  label: string;
  shortHint: string;
  quickPrompts: string[];
  relatedAssetId?: string;
}

export interface AssistantAttachment {
  id: string;
  name: string;
  kind: 'image' | 'document' | 'audio';
  sizeLabel: string;
  documentId?: string;
  mimeType?: string;
}

export interface AssistantSourceRef {
  source: 'openfda' | 'who' | 'nhs';
  title: string;
  url?: string;
  snippet?: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  timestamp: string;
  content: string;
  category?: string;
  messageType?:
    | 'chat'
    | 'symptom-guidance'
    | 'medicine-info'
    | 'document-explanation'
    | 'emergency';
  urgencyLevel?: 'none' | 'self-care' | 'routine-visit' | 'urgent-care' | 'emergency';
  attachments?: AssistantAttachment[];
  followUpQuestions?: string[];
  safetyWarning?: string;
  recommendations?: string[];
  sources?: AssistantSourceRef[];
  medicineInfo?: OpenFdaDrugReport;
  relatedAssetId?: string;
  usedContextLabels?: string[];
  aiProvider?: string;
  suggestGuidedCheckIn?: boolean;
  clientMessageId?: string;
  status?: 'sent' | 'error' | 'streaming';
  errorText?: string;
}

export interface ConversationThread {
  id: string;
  title: string;
  updatedAt: string;
  category: string;
  messages: AssistantMessage[];
}

export interface AllergyRecord {
  id: string;
  allergen: string;
  reaction: string;
  severity: 'Mild' | 'Moderate' | 'Severe' | 'Unknown';
  recordedDate: string;
}

export interface MedicationRecord {
  id: string;
  name: string;
  dosage: string;
  schedule: string;
  purpose: string;
  startDate?: string;
  endDate?: string;
  prescribingClinician?: string;
  active: boolean;
}

export type MedicalHistoryCategory =
  | 'Condition'
  | 'Procedure'
  | 'Diagnosis'
  | 'Family History'
  | 'Health Note'
  | 'Consultation'
  | 'Vaccination';

export interface MedicalHistoryItem {
  id: string;
  date: string;
  title: string;
  category: MedicalHistoryCategory;
  provider: string;
  summary: string;
  status?: string;
}

export type TestResultStatus =
  | 'Within Range'
  | 'Borderline'
  | 'Follow-up Recommended'
  | 'High'
  | 'Low'
  | 'Unclear';

export interface TestResultRecord {
  id: string;
  date: string;
  testName: string;
  value: string;
  unit?: string;
  referenceRange: string;
  status: TestResultStatus;
  notes: string;
  relatedAssetId?: string;
}

export interface MedicalDocumentOcrInfo {
  provider: 'google-cloud-vision' | 'plain-text-parser' | 'not-configured';
  configured: boolean;
  extractedText: string;
  notes: string;
  extractedAt?: string;
}

export interface ExtractedDocumentMarker {
  testName: string;
  measuredValue: string;
  unit: string;
  suppliedReferenceRange: string;
  flag: 'within-range' | 'high' | 'low' | 'borderline' | 'not-stated' | 'unreadable';
  plainExplanation: string;
}

export interface MedicalDocumentAiAnalysis {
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

export type MedicalDocumentType =
  | 'lab-report'
  | 'blood-test'
  | 'exam-report'
  | 'prescription'
  | 'discharge-summary'
  | 'imaging'
  | 'symptom-photo'
  | 'other';

export interface MedicalDocumentItem {
  id: string;
  originalName: string;
  storageProvider: 'cloudinary' | 'cloudinary-pending' | string;
  cloudinaryPublicId?: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  documentType: MedicalDocumentType;
  extractedInfo?: MedicalDocumentOcrInfo | null;
  aiAnalysis?: MedicalDocumentAiAnalysis | null;
  accessScope: string;
  createdAt: string;
  downloadUrl: string;
}

export interface HealthTimelineEvent {
  id: string;
  sourceId: string;
  eventType:
    | 'history'
    | 'document'
    | 'document-analysis'
    | 'medication'
    | 'allergy'
    | 'lab'
    | 'symptom-check';
  categoryLabel: string;
  dateISO: string;
  timestamp: string;
  title: string;
  subtitle: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface OpenFdaDrugReport {
  query: string;
  brandNames: string[];
  genericNames: string[];
  activeIngredients?: string[];
  dosageForms?: string[];
  indicationsAndUsage: string;
  warnings: string;
  contraindications?: string;
  dosageAndAdministration: string;
  activeRecallsCount: number;
  recentRecallReason: string | null;
  commonReportedReactions: string[];
  sourceUrl?: string;
  regulatoryNote?: string;
  source: 'openfda';
}

export interface WhoIndicatorItem {
  code: string;
  name: string;
  language: string;
  referenceUrl: string;
}

export interface NhsConditionGuide {
  slug: string;
  title: string;
  summary: string;
  url: string;
  sections: Array<{ heading: string; text: string }>;
  source: 'nhs';
}

export interface CycleLogEntry {
  dateISO: string;
  flow: 'None' | 'Light' | 'Medium' | 'Heavy';
  symptoms: string[];
  notes: string;
}

export interface WomensHealthState {
  lastPeriodStartISO: string;
  averageCycleLength: number;
  averagePeriodLength: number;
  cycleRegularity?: 'Regular' | 'Variable' | 'Irregular';
  remindersEnabled: boolean;
  reminderDaysBefore: number;
  logs: CycleLogEntry[];
}

export type FacilityCategory = 'all' | 'hospital' | 'clinic' | 'pharmacy' | 'lab';

export type FacilityDetailedCategory =
  | 'hospital'
  | 'private_hospital'
  | 'public_hospital'
  | 'clinic'
  | 'medical_centre'
  | 'phc'
  | 'pharmacy'
  | 'chemist'
  | 'diagnostic_lab'
  | 'other';

export type FacilityVerificationBadgeStatus =
  | 'vitecare-verified'
  | 'vitecare-pending'
  | 'external-map';

export interface CareFacility {
  id: string;
  name: string;
  category: Exclude<FacilityCategory, 'all'>;
  detailedCategory?: FacilityDetailedCategory;
  description?: string;
  contactPersonName?: string;
  contactPersonRole?: string;
  address: string;
  city: string;
  community?: string;
  lga?: string;
  state: string;
  lat: number;
  lng: number;
  distanceKm: number;
  rating: number;
  reviewsCount: number;
  openStatus: 'Open 24 Hours' | 'Open Now' | 'Closes Soon' | 'Closed' | 'Hours not listed';
  hours: string;
  phone: string;
  whatsapp?: string;
  email?: string;
  website?: string;
  services: string[];
  specialties?: string[];
  diagnosticServices?: string[];
  hasEmergency?: boolean;
  is24Hours?: boolean;
  acceptsWalkIns: boolean;
  verified: boolean;
  partnershipStatus?: 'none' | 'pending' | 'verified_partner' | 'suspended';
  verificationStatus?: 'unverified' | 'pending' | 'under_verification' | 'verified' | 'rejected' | 'suspended';
  recruitmentStatus?: string;
  badgeType?: FacilityVerificationBadgeStatus;
  source?: 'vitecare-partner' | 'curated-directory' | 'google-places' | 'openstreetmap';
}

export interface FacilityOutreachLogItem {
  id: string;
  facilityId: string;
  adminId: string;
  adminName: string;
  contactDate: string;
  contactMethod: 'Physical visit' | 'Phone call' | 'WhatsApp' | 'Email';
  wasReached: boolean;
  isInterested: 'yes' | 'no' | 'pending' | 'follow_up';
  conversationNotes: string;
  followUpDate: string | null;
  recruitmentStatus: string;
  createdAt: string;
}

export interface FacilityStatusAuditItem {
  id: string;
  facilityId: string;
  adminId: string;
  adminName: string;
  previousStatus: string;
  newStatus: string;
  reasonOrNotes: string;
  createdAt: string;
}

export interface FacilityStatsSummary {
  totalFacilities: number;
  verifiedPartners: number;
  pendingPartnerships: number;
  awaitingVerification: number;
  contactedFacilities: number;
  interestedFacilities: number;
  rejectedPartnerships: number;
  suspendedFacilities: number;
  byState: Record<string, number>;
  byCategory: Record<string, number>;
}

export interface NotificationSettings {
  medicationReminders: boolean;
  appointmentAlerts: boolean;
  cyclePredictions: boolean;
  educationalDigest: boolean;
}

export interface PrivacySettings {
  shareAnonymizedInsights: boolean;
  biometricAppLock: boolean;
  autoClearChatAfter30Days: boolean;
}

export interface FamilyMemberItem {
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

export interface IntegrationReadinessItem {
  id: string;
  service: string;
  provider: string;
  configured: boolean;
  status: 'Active' | 'Not Configured';
  requiredEnvVars: string[];
  missingEnvVars: string[];
  endpoint: string;
  notes: string;
}

export interface IntegrationProbeItem {
  id: string;
  provider: string;
  status: 'operational' | 'needs-credentials' | 'error';
  detail: string;
}

export interface SubscriptionStatusSummary {
  planTier: 'free' | 'individual-premium' | 'family-premium';
  status: string;
  billingCurrency: string;
  monthlyPriceMinor?: number | null;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  provider?: string;
}

export interface UserEntitlementsSummary {
  planTier: 'free' | 'individual-premium' | 'family-premium';
  isPremium: boolean;
  subscriptionStatus: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  features: {
    unlimitedDocumentAnalysis: boolean;
    extendedCycleInsights: boolean;
    exportHealthSummary: boolean;
    unlimitedFamilyMembers: boolean;
    priorityPersonalContext: boolean;
  };
  limits: {
    documentAnalysisLimit: number | null;
    documentAnalysesUsed: number;
    familyMemberLimit: number | null;
  };
}

export interface SubscriptionPlanCatalog {
  individualPremium: {
    planTier: 'individual-premium';
    name: string;
    currency: string;
    monthlyPriceNgn: number;
    monthlyPriceMinor: number;
    priceDisplay: string;
  };
  familyPremium: {
    planTier: 'family-premium';
    name: string;
    currency: string;
    monthlyPriceNgn: number | null;
    monthlyPriceMinor: number | null;
    memberLimit: number | null;
    priceDisplay: string;
  };
}

export interface PaymentTransactionSummary {
  id: string;
  paymentReference: string;
  provider: string;
  planTier: string;
  amountMinor: number;
  currency: string;
  status: string;
  verifiedAt: string | null;
  createdAt: string;
}

export interface HealthContentItem {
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

export interface PlatformSettingsSummary {
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  aiAssistantEnabled: boolean;
  freeDocumentAnalysisLimit: number;
  freeFamilyMemberLimit: number;
  individualPremiumMonthlyNgn: number;
  familyPremiumMonthlyNgn: number | null;
  familyPremiumMemberLimit: number | null;
  adminBannerNotice: string;
}

export type AdminRole = 'super_admin' | 'admin' | 'support_staff';

export interface AdminUserProfile {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  status: 'active' | 'suspended';
  lastLoginAt: string | null;
  createdAt: string;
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

export interface AdminManagedUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  status: 'active' | 'suspended' | 'deleted';
  planTier: 'free' | 'individual-premium' | 'family-premium';
  age: number;
  bloodType: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSubscriptionItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planTier: 'free' | 'individual-premium' | 'family-premium';
  status: string;
  billingCurrency: string;
  monthlyPriceMinor: number | null;
  provider: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  updatedAt: string;
}

export interface AdminPaymentItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  paymentReference: string;
  provider: string;
  eventType: string;
  planTier: string;
  amountMinor: number;
  currency: string;
  status: string;
  verifiedAt: string | null;
  createdAt: string;
}

export interface AdminAuditLogItem {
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

export interface ImageAssetEntry {
  id: string;
  originalFilename: string;
  newFilename: string;
  folder: string;
  description: string;
  dimensions: string;
  transparencyStatus: string;
  qualityAssessment: string;
  intendedFeature: string;
  screenPlacement: string;
  integrationStatus: 'Integrated' | 'Excluded (Quality)' | 'Decomposed into 9 Organs';
  src?: string;
}

export interface OrganGuideItem {
  id: string;
  name: string;
  system: string;
  summary: string;
  keySignals: string[];
  careTip: string;
  assetId: string;
}
