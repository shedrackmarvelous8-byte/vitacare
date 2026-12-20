import type { Request } from 'express';
import type { VitecareStore } from './db/store.ts';

export interface ConsentPreferencesDto {
  symptomProcessing: boolean;
  localHealthStorage: boolean;
  locationForNearbyCare: boolean;
  cycleReminders: boolean;
  sharePersonalHealthContext?: boolean;
}

export interface NotificationSettingsDto {
  medicationReminders: boolean;
  appointmentAlerts: boolean;
  cyclePredictions: boolean;
  educationalDigest: boolean;
}

export interface PrivacySettingsDto {
  shareAnonymizedInsights: boolean;
  biometricAppLock: boolean;
  autoClearChatAfter30Days: boolean;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  status: 'active' | 'suspended' | 'deleted';
  age: number;
  bloodType: string;
  heightCm: number;
  weightKg: number;
  emergencyContactName: string;
  emergencyContactPhone: string;
  locationState: string;
  locationLga: string;
  locationCommunity: string;
  planTier: 'free' | 'individual-premium' | 'family-premium';
  consents: ConsentPreferencesDto;
  notifications: NotificationSettingsDto;
  privacy: PrivacySettingsDto;
  createdAt: string;
  updatedAt: string;
}

export type AdminRoleDto = 'super_admin' | 'admin' | 'support_staff';

export interface AuthenticatedAdmin {
  id: string;
  name: string;
  email: string;
  role: AdminRoleDto;
  status: 'active' | 'suspended';
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  sessionId?: string;
  admin?: AuthenticatedAdmin;
  adminSessionId?: string;
  rawBody?: Buffer;
}

export interface ServerContext {
  store: VitecareStore;
}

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

export type FacilityVerificationStatus =
  | 'unverified'
  | 'pending'
  | 'under_verification'
  | 'verified'
  | 'rejected'
  | 'suspended';

export type FacilityPartnershipStatus =
  | 'none'
  | 'pending'
  | 'verified_partner'
  | 'suspended';

export type FacilityRecruitmentStatus =
  | 'not_contacted'
  | 'contacted'
  | 'awaiting_response'
  | 'interested'
  | 'not_interested'
  | 'follow_up_required'
  | 'application_pending'
  | 'under_verification'
  | 'approved_partner'
  | 'rejected'
  | 'suspended';

export interface OperatingHoursDayConfig {
  day: string;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  is24Hours?: boolean;
}

export interface FacilityOperatingHours {
  standardSchedule?: string;
  is24Hours: boolean;
  openPublicHolidays: boolean;
  emergencyAvailable: boolean;
  closedDays?: string[];
  days?: Record<string, OperatingHoursDayConfig>;
}

export interface StoredHealthcareFacility {
  id: string;
  name: string;
  category: FacilityDetailedCategory;
  description: string;
  contactPersonName: string;
  contactPersonRole: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  state: string;
  lga: string;
  community: string;
  lat: number;
  lng: number;
  operatingHours: FacilityOperatingHours;
  is24Hours: boolean;
  openPublicHolidays: boolean;
  hasEmergency: boolean;
  services: string[];
  specialties: string[];
  diagnosticServices: string[];
  regulatoryBody: string;
  licenseNumber: string;
  licenseExpiryDate: string | null;
  documents: Array<{ title: string; url?: string; uploadedAt?: string }>;
  verificationStatus: FacilityVerificationStatus;
  verificationNotes: string;
  verifiedByAdminId: string | null;
  verifiedAt: string | null;
  partnershipStatus: FacilityPartnershipStatus;
  recruitmentStatus: FacilityRecruitmentStatus;
  assignedAdminId: string | null;
  rating: number;
  reviewsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredFacilityOutreachLog {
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
  recruitmentStatus: FacilityRecruitmentStatus;
  createdAt: string;
}

export interface StoredFacilityStatusAudit {
  id: string;
  facilityId: string;
  adminId: string;
  adminName: string;
  previousStatus: string;
  newStatus: string;
  reasonOrNotes: string;
  createdAt: string;
}

export interface FacilityOverviewStats {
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
