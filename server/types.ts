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
