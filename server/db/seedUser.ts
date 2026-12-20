import type { VitecareStore } from './store.ts';
import { hashPassword, newId } from '../utils/crypto.ts';

export const DEFAULT_CONSENTS = {
  symptomProcessing: true,
  localHealthStorage: true,
  locationForNearbyCare: false,
  cycleReminders: true,
  sharePersonalHealthContext: true,
};

export const DEFAULT_NOTIFICATIONS = {
  medicationReminders: true,
  appointmentAlerts: true,
  cyclePredictions: true,
  educationalDigest: false,
};

export const DEFAULT_PRIVACY = {
  shareAnonymizedInsights: false,
  biometricAppLock: false,
  autoClearChatAfter30Days: true,
};

export async function initializeUserDefaults(
  store: VitecareStore,
  userId: string,
  userName: string
): Promise<void> {
  const now = new Date().toISOString();

  const existingWh = await store.getWomensHealthProfile(userId);
  if (!existingWh) {
    await store.upsertWomensHealthProfile({
      userId,
      lastPeriodStartISO: '2026-12-01',
      averageCycleLength: 28,
      averagePeriodLength: 5,
      cycleRegularity: 'Regular',
      remindersEnabled: true,
      reminderDaysBefore: 2,
      updatedAt: now,
    });
  }

  const existingSub = await store.getSubscription(userId);
  if (!existingSub) {
    await store.upsertSubscription({
      id: newId('sub'),
      userId,
      planTier: 'free',
      status: 'inactive',
      billingCurrency: 'NGN',
      monthlyPriceMinor: 0,
      provider: 'paystack',
      providerSubscriptionRef: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      updatedAt: now,
    });
  }

  const existingFamily = await store.getFamilyByOwner(userId);
  if (!existingFamily) {
    const familyId = newId('fam');
    await store.createFamily({
      id: familyId,
      ownerUserId: userId,
      familyName: `${userName.split(' ')[0] || 'My'} Household`,
      createdAt: now,
    });
    await store.addFamilyMember({
      id: newId('mem'),
      familyId,
      ownerUserId: userId,
      linkedUserId: userId,
      displayName: userName,
      relationship: 'self',
      isMinor: false,
      guardianVerified: true,
      allowGuardianRead: true,
      allowEmergencyCardRead: true,
      createdAt: now,
    });
  }

  const existingConvs = await store.getConversations(userId);
  if (existingConvs.length === 0) {
    const convId = newId('conv');
    await store.createConversation({
      id: convId,
      userId,
      title: 'New Conversation',
      category: 'General Health',
      updatedAt: now,
      createdAt: now,
    });
  }
}

export async function ensureDemoAccountSeeded(store: VitecareStore): Promise<void> {
  const demoEmail = 'amara.okafor@example.com';
  const existing = await store.findUserByEmail(demoEmail);
  if (existing) return;

  const userId = 'usr_demo_amara';
  const now = new Date().toISOString();
  const passwordHash = await hashPassword('VitecareDemo2026!');

  await store.createUser({
    id: userId,
    firebaseUid: null,
    name: 'Amara Okafor',
    email: demoEmail,
    passwordHash,
    emailVerified: true,
    emailVerificationTokenHash: null,
    status: 'active',
    age: 29,
    bloodType: 'O+',
    heightCm: 168,
    weightKg: 62,
    emergencyContactName: 'Daniel Okafor',
    emergencyContactPhone: '+1 (555) 238-9410',
    locationState: '',
    locationLga: '',
    locationCommunity: '',
    planTier: 'free',
    consents: DEFAULT_CONSENTS,
    notifications: DEFAULT_NOTIFICATIONS,
    privacy: DEFAULT_PRIVACY,
    createdAt: now,
    updatedAt: now,
  });

  await initializeUserDefaults(store, userId, 'Amara Okafor');

  await store.addAllergy({
    id: 'alg_demo_1',
    userId,
    allergen: 'Penicillin',
    reaction: 'Skin rash and mild itching',
    severity: 'Moderate',
    recordedDate: '2024-08-14',
    createdAt: now,
  });
  await store.addAllergy({
    id: 'alg_demo_2',
    userId,
    allergen: 'Dust Mites',
    reaction: 'Morning sneezing and nasal congestion',
    severity: 'Mild',
    recordedDate: '2025-03-02',
    createdAt: now,
  });

  await store.addMedication({
    id: 'med_demo_1',
    userId,
    name: 'Ferrous Sulfate (Iron)',
    dosage: '65 mg elemental',
    schedule: 'Once daily with vitamin C',
    purpose: 'Red blood cell & hemoglobin support',
    active: true,
    createdAt: now,
  });
  await store.addMedication({
    id: 'med_demo_2',
    userId,
    name: 'Cetirizine',
    dosage: '10 mg',
    schedule: 'As needed at bedtime',
    purpose: 'Seasonal allergy & sneezing relief',
    active: true,
    createdAt: now,
  });
  await store.addMedication({
    id: 'med_demo_3',
    userId,
    name: 'Vitamin D3',
    dosage: '1,000 IU',
    schedule: 'Every morning with breakfast',
    purpose: 'Bone & immune support',
    active: true,
    createdAt: now,
  });

  await store.addMedicalHistory({
    id: 'hist_demo_1',
    userId,
    date: '2026-11-12',
    title: 'Annual Preventive Wellness Check',
    category: 'Consultation',
    provider: 'Dr. Elena Alvarez · Family Medicine',
    summary: 'Blood pressure 116/74 mmHg, resting heart rate 68 bpm. Routine CBC ordered.',
    createdAt: now,
  });
  await store.addMedicalHistory({
    id: 'hist_demo_2',
    userId,
    date: '2026-09-20',
    title: 'Seasonal Influenza Vaccination',
    category: 'Vaccination',
    provider: 'Mercy Community Pharmacy',
    summary: 'Quadrivalent seasonal vaccine administered in left deltoid without adverse reaction.',
    createdAt: now,
  });
  await store.addMedicalHistory({
    id: 'hist_demo_3',
    userId,
    date: '2025-05-08',
    title: 'Mild Iron-Deficiency Assessment',
    category: 'Condition',
    provider: 'Dr. Samuel Mensah · Primary Care',
    summary: 'Low-normal ferritin noted; oral iron supplementation initiated with 3-month follow-up.',
    createdAt: now,
  });

  await store.addTestResult({
    id: 'lab_demo_1',
    userId,
    date: '2026-11-14',
    testName: 'Hemoglobin (CBC)',
    value: '13.1 g/dL',
    referenceRange: '12.0 – 15.5 g/dL',
    status: 'Within Range',
    notes: 'Healthy oxygen-carrying red blood cell level, improved from previous year.',
    relatedAssetId: 'red_blood_cell_illustration',
    createdAt: now,
  });
  await store.addTestResult({
    id: 'lab_demo_2',
    userId,
    date: '2026-11-14',
    testName: 'Red Blood Cell Count',
    value: '4.45 M/µL',
    referenceRange: '4.00 – 5.20 M/µL',
    status: 'Within Range',
    notes: 'Normal erythrocyte concentration and morphology.',
    relatedAssetId: 'red_blood_cells_scatter',
    createdAt: now,
  });
  await store.addTestResult({
    id: 'lab_demo_3',
    userId,
    date: '2026-11-14',
    testName: 'Serum Ferritin',
    value: '26 ng/mL',
    referenceRange: '15 – 150 ng/mL',
    status: 'Borderline',
    notes: 'Low-normal iron stores; continue iron-rich meals and scheduled supplement.',
    relatedAssetId: 'red_blood_cell_illustration',
    createdAt: now,
  });

  await store.upsertWomensHealthLog({
    id: 'wh_demo_1',
    userId,
    dateISO: '2026-12-01',
    flow: 'Medium',
    symptoms: ['Mild cramps', 'Fatigue'],
    notes: 'Started morning; warm tea and heating pad helped.',
    updatedAt: now,
  });
  await store.upsertWomensHealthLog({
    id: 'wh_demo_2',
    userId,
    dateISO: '2026-12-02',
    flow: 'Heavy',
    symptoms: ['Cramps', 'Lower back ache'],
    notes: 'Rested in the evening, kept hydrated.',
    updatedAt: now,
  });
  await store.upsertWomensHealthLog({
    id: 'wh_demo_3',
    userId,
    dateISO: '2026-12-14',
    flow: 'None',
    symptoms: ['Mild ovulation twinge', 'Clear energy'],
    notes: 'Mid-cycle day 14.',
    updatedAt: now,
  });
}
