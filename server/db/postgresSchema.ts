export const POSTGRES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  firebase_uid TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  email_verification_token_hash TEXT,
  email_verification_code_expires_at TIMESTAMPTZ,
  email_verification_attempts INTEGER NOT NULL DEFAULT 0,
  email_verification_sent_at TIMESTAMPTZ,
  email_verification_resend_count INTEGER NOT NULL DEFAULT 0,
  email_verification_resend_window_start TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  age INTEGER NOT NULL DEFAULT 25 CHECK (age BETWEEN 1 AND 120),
  blood_type TEXT NOT NULL DEFAULT 'Unknown',
  height_cm DOUBLE PRECISION NOT NULL DEFAULT 168,
  weight_kg DOUBLE PRECISION NOT NULL DEFAULT 62,
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  location_state TEXT NOT NULL DEFAULT '',
  location_lga TEXT NOT NULL DEFAULT '',
  location_community TEXT NOT NULL DEFAULT '',
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'individual-premium', 'family-premium')),
  consents_json JSONB NOT NULL,
  notifications_json JSONB NOT NULL,
  privacy_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user_id ON password_resets(user_id);

CREATE TABLE IF NOT EXISTS allergies (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  allergen TEXT NOT NULL,
  reaction TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'Unknown' CHECK (severity IN ('Mild', 'Moderate', 'Severe', 'Unknown')),
  recorded_date TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_allergies_user_id ON allergies(user_id);

CREATE TABLE IF NOT EXISTS medications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dosage TEXT NOT NULL DEFAULT '',
  schedule TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  start_date TEXT,
  end_date TEXT,
  prescribing_clinician TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_medications_user_id ON medications(user_id);

CREATE TABLE IF NOT EXISTS medical_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Consultation', 'Vaccination', 'Condition', 'Procedure', 'Diagnosis', 'Family History', 'Health Note')),
  provider TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_medical_history_user_id ON medical_history(user_id);

CREATE TABLE IF NOT EXISTS test_results (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  test_name TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  unit TEXT,
  reference_range TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Within Range' CHECK (status IN ('Within Range', 'Borderline', 'Follow-up Recommended', 'High', 'Low', 'Unclear')),
  notes TEXT NOT NULL DEFAULT '',
  related_asset_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_test_results_user_id ON test_results(user_id);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_updated ON ai_conversations(user_id, updated_at);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  category TEXT,
  attachments_json JSONB,
  follow_up_questions_json JSONB,
  safety_warning TEXT,
  recommendations_json JSONB,
  related_asset_id TEXT,
  assessment_id TEXT,
  metadata_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS symptom_assessments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  reported_symptoms TEXT NOT NULL,
  follow_up_answers_json JSONB NOT NULL,
  risk_factors_json JSONB NOT NULL,
  outcome TEXT NOT NULL,
  urgency_level TEXT NOT NULL CHECK (urgency_level IN ('self-care', 'routine-visit', 'urgent-care', 'emergency')),
  safety_warnings_json JSONB NOT NULL,
  recommendations_json JSONB NOT NULL,
  follow_up_info TEXT NOT NULL,
  ai_provider TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_assessments_user ON symptom_assessments(user_id, created_at);

CREATE TABLE IF NOT EXISTS medical_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  storage_provider TEXT NOT NULL CHECK (storage_provider IN ('cloudinary', 'cloudinary-pending')),
  cloudinary_public_id TEXT,
  cloudinary_secure_url TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256_checksum TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('lab-report', 'blood-test', 'exam-report', 'prescription', 'discharge-summary', 'imaging', 'symptom-photo', 'other')),
  extracted_info_json JSONB,
  ai_analysis_json JSONB,
  access_scope TEXT NOT NULL DEFAULT 'owner-only' CHECK (access_scope IN ('owner-only', 'guardian-view', 'family-shared')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_documents_user_checksum ON medical_documents(user_id, sha256_checksum);

CREATE TABLE IF NOT EXISTS womens_health_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_period_start_iso TEXT NOT NULL,
  average_cycle_length INTEGER NOT NULL CHECK (average_cycle_length BETWEEN 21 AND 45),
  average_period_length INTEGER NOT NULL CHECK (average_period_length BETWEEN 2 AND 10),
  cycle_regularity TEXT NOT NULL DEFAULT 'Regular' CHECK (cycle_regularity IN ('Regular', 'Variable', 'Irregular')),
  reminders_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  reminder_days_before INTEGER NOT NULL DEFAULT 2 CHECK (reminder_days_before BETWEEN 1 AND 7),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS womens_health_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date_iso TEXT NOT NULL,
  flow TEXT NOT NULL CHECK (flow IN ('None', 'Light', 'Medium', 'Heavy')),
  symptoms_json JSONB NOT NULL,
  notes TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, date_iso)
);
CREATE INDEX IF NOT EXISTS idx_wh_logs_user_date ON womens_health_logs(user_id, date_iso);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('medication', 'cycle', 'appointment', 'system', 'security')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'sent', 'failed', 'cancelled')),
  read_at TIMESTAMPTZ,
  dedupe_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, scheduled_for);

CREATE TABLE IF NOT EXISTS device_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'web', 'ios')),
  fcm_token TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, fcm_token)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  plan_tier TEXT NOT NULL CHECK (plan_tier IN ('free', 'individual-premium', 'family-premium')),
  status TEXT NOT NULL CHECK (status IN ('inactive', 'pending_verification', 'active', 'past_due', 'cancelled')),
  billing_currency TEXT NOT NULL DEFAULT 'NGN',
  monthly_price_minor INTEGER,
  provider TEXT NOT NULL DEFAULT 'paystack',
  provider_subscription_ref TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_reference TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'paystack',
  event_type TEXT NOT NULL,
  plan_tier TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'rejected', 'duplicate')),
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  raw_payload_hash TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payment_transactions(user_id, created_at);

CREATE TABLE IF NOT EXISTS family_accounts (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  family_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_members (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES family_accounts(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  linked_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  relationship TEXT NOT NULL CHECK (relationship IN ('self', 'spouse', 'parent', 'child', 'dependent')),
  is_minor BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_verified BOOLEAN NOT NULL DEFAULT FALSE,
  allow_guardian_read BOOLEAN NOT NULL DEFAULT FALSE,
  allow_emergency_card_read BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_family_members_family ON family_members(family_id);
CREATE INDEX IF NOT EXISTS idx_family_members_linked ON family_members(linked_user_id);

CREATE TABLE IF NOT EXISTS security_audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  event_type TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'warning')),
  ip_address TEXT,
  details_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON security_audit_logs(user_id, created_at);

-- Phase 4 non-destructive schema upgrades for existing databases
ALTER TABLE medications ADD COLUMN IF NOT EXISTS start_date TEXT;
ALTER TABLE medications ADD COLUMN IF NOT EXISTS end_date TEXT;
ALTER TABLE medications ADD COLUMN IF NOT EXISTS prescribing_clinician TEXT;
ALTER TABLE medical_history ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE test_results ADD COLUMN IF NOT EXISTS unit TEXT;
ALTER TABLE medical_documents ADD COLUMN IF NOT EXISTS ai_analysis_json JSONB;

ALTER TABLE allergies DROP CONSTRAINT IF EXISTS allergies_severity_check;
ALTER TABLE allergies ADD CONSTRAINT allergies_severity_check CHECK (severity IN ('Mild', 'Moderate', 'Severe', 'Unknown'));

ALTER TABLE medical_history DROP CONSTRAINT IF EXISTS medical_history_category_check;
ALTER TABLE medical_history ADD CONSTRAINT medical_history_category_check CHECK (category IN ('Consultation', 'Vaccination', 'Condition', 'Procedure', 'Diagnosis', 'Family History', 'Health Note'));

ALTER TABLE test_results DROP CONSTRAINT IF EXISTS test_results_status_check;
ALTER TABLE test_results ADD CONSTRAINT test_results_status_check CHECK (status IN ('Within Range', 'Borderline', 'Follow-up Recommended', 'High', 'Low', 'Unclear'));

ALTER TABLE medical_documents DROP CONSTRAINT IF EXISTS medical_documents_document_type_check;
ALTER TABLE medical_documents ADD CONSTRAINT medical_documents_document_type_check CHECK (document_type IN ('lab-report', 'blood-test', 'exam-report', 'prescription', 'discharge-summary', 'imaging', 'symptom-photo', 'other'));

-- Phase 5 non-destructive 6-digit email verification columns for existing databases
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_code_expires_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_sent_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_resend_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_resend_window_start TIMESTAMPTZ;

-- Non-destructive Nigerian location hierarchy columns (State -> LGA -> Community)
ALTER TABLE users ADD COLUMN IF NOT EXISTS location_state TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS location_lga TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS location_community TEXT NOT NULL DEFAULT '';

-- Phase 6: Dedicated Admin RBAC, Health Content CMS, and System Settings tables
CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'support_staff')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_by TEXT,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin_id ON admin_sessions(admin_id);

CREATE TABLE IF NOT EXISTS health_content (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kicker TEXT NOT NULL DEFAULT 'Health Guide',
  category TEXT NOT NULL,
  summary TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  asset_id TEXT NOT NULL DEFAULT 'organ_heart',
  target_tab TEXT NOT NULL DEFAULT 'health',
  published BOOLEAN NOT NULL DEFAULT TRUE,
  author_admin_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Healthcare Facilities & Partnership Directory
CREATE TABLE IF NOT EXISTS healthcare_facilities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('hospital', 'private_hospital', 'public_hospital', 'clinic', 'medical_centre', 'phc', 'pharmacy', 'chemist', 'diagnostic_lab', 'other')),
  description TEXT NOT NULL DEFAULT '',
  contact_person_name TEXT NOT NULL DEFAULT '',
  contact_person_role TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  state TEXT NOT NULL,
  lga TEXT NOT NULL,
  community TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  operating_hours_json JSONB NOT NULL DEFAULT '{}',
  is_24_hours BOOLEAN NOT NULL DEFAULT FALSE,
  open_public_holidays BOOLEAN NOT NULL DEFAULT FALSE,
  has_emergency BOOLEAN NOT NULL DEFAULT FALSE,
  services_json JSONB NOT NULL DEFAULT '[]',
  specialties_json JSONB NOT NULL DEFAULT '[]',
  diagnostic_services_json JSONB NOT NULL DEFAULT '[]',
  regulatory_body TEXT NOT NULL DEFAULT '',
  license_number TEXT NOT NULL DEFAULT '',
  license_expiry_date TEXT,
  documents_json JSONB NOT NULL DEFAULT '[]',
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('unverified', 'pending', 'under_verification', 'verified', 'rejected', 'suspended')),
  verification_notes TEXT NOT NULL DEFAULT '',
  verified_by_admin_id TEXT,
  verified_at TIMESTAMPTZ,
  partnership_status TEXT NOT NULL DEFAULT 'pending' CHECK (partnership_status IN ('none', 'pending', 'verified_partner', 'suspended')),
  recruitment_status TEXT NOT NULL DEFAULT 'not_contacted' CHECK (recruitment_status IN ('not_contacted', 'contacted', 'awaiting_response', 'interested', 'not_interested', 'follow_up_required', 'application_pending', 'under_verification', 'approved_partner', 'rejected', 'suspended')),
  assigned_admin_id TEXT,
  rating DOUBLE PRECISION NOT NULL DEFAULT 4.5,
  reviews_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_facilities_location ON healthcare_facilities(state, lga, community);
CREATE INDEX IF NOT EXISTS idx_facilities_status ON healthcare_facilities(verification_status, partnership_status);

CREATE TABLE IF NOT EXISTS facility_outreach_logs (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  admin_id TEXT NOT NULL,
  admin_name TEXT NOT NULL,
  contact_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  contact_method TEXT NOT NULL CHECK (contact_method IN ('Physical visit', 'Phone call', 'WhatsApp', 'Email')),
  was_reached BOOLEAN NOT NULL DEFAULT TRUE,
  is_interested TEXT NOT NULL DEFAULT 'pending' CHECK (is_interested IN ('yes', 'no', 'pending', 'follow_up')),
  conversation_notes TEXT NOT NULL DEFAULT '',
  follow_up_date TEXT,
  recruitment_status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_facility_outreach_fac ON facility_outreach_logs(facility_id, contact_date);

CREATE TABLE IF NOT EXISTS facility_status_audit (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  admin_id TEXT NOT NULL,
  admin_name TEXT NOT NULL,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  reason_or_notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_facility_status_audit ON facility_status_audit(facility_id, created_at);
`;
