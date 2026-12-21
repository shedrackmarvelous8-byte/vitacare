import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAllergyRecord,
  buildHealthTimelineEvents,
  buildMedicationRecord,
  calculateCycleStatus,
  calculateHaversineKm,
  mapSymptomCategoryAsset,
  filterCareFacilities,
  getCycleCalendarMonth,
  validateAllergyInput,
  validateMedicationInput,
  validateOptionalAllergyInput,
  validateOptionalMedicationInput,
} from './healthLogic';
import {
  getCommunitiesForLga,
  getLgasForState,
  getNigeriaLocationViewport,
  isValidLgaForState,
  NIGERIA_STATES,
} from '../data/nigeriaLocations';
import { VERIFIED_COMMUNITIES_BY_STATE_LGA } from '../data/nigeriaCommunities';
import { CARE_FACILITIES } from '../data/seedData';
import type { CareFacility } from '../types/vitecare';
import {
  PRODUCTION_API_ORIGIN,
  RECENT_HEALTH_WINDOW_MS,
  getApiBaseUrl,
  getConnectionStatus,
  isNativeCapacitorRuntime,
  isServerRecentlyConfirmed,
  markBrowserOffline,
  markServerHealthy,
  markServerUnreachable,
  markServerWaking,
  resetConnectionStatusForTests,
  resolveApiUrl,
  shouldArmWakingBanner,
} from '../config/api';
import { vitecareApi } from '../services/apiClient';
import {
  clearSafeOfflineSyncQueue,
  enqueueSafeOfflineSyncOp,
  flushSafeOfflineSyncQueue,
  getPendingOfflineSyncCount,
  getPendingOfflineSyncOps,
} from '../services/offlineSync';
import {
  DEFAULT_VITA_VOICE_PREFS,
  TextToSpeechManager,
  clampPitch,
  clampRate,
  clampVolume,
  formatTextForSpeech,
  rankVoicesForVita,
  scoreMaleVoice,
  splitIntoSpeechChunks,
} from './speech';
import { requestDeviceLocation } from '../services/nativeDevice';
import { analyzeDraftCorrection } from './textCorrection';

test('calculateCycleStatus identifies menstrual, follicular, ovulation, and luteal phases accurately', () => {
  const menstrual = calculateCycleStatus('2026-12-01', 28, 5, '2026-12-03');
  assert.equal(menstrual.cycleDay, 3);
  assert.equal(menstrual.phase, 'Menstrual');
  assert.equal(menstrual.daysUntilNextPeriod, 26);

  const ovulation = calculateCycleStatus('2026-12-01', 28, 5, '2026-12-14');
  assert.equal(ovulation.cycleDay, 14);
  assert.equal(ovulation.phase, 'Ovulation');

  const luteal = calculateCycleStatus('2026-12-01', 28, 5, '2026-12-22');
  assert.equal(luteal.cycleDay, 22);
  assert.equal(luteal.phase, 'Luteal');
});

test('getCycleCalendarMonth returns 42 aligned calendar cells with predicted period flags', () => {
  const cells = getCycleCalendarMonth(2026, 11, '2026-12-01', 28, 5, '2026-12-18');
  assert.equal(cells.length, 42);
  const dec1 = cells.find((c) => c.dateISO === '2026-12-01');
  assert.ok(dec1);
  assert.equal(dec1.isPredictedPeriod, true);
  assert.equal(dec1.cycleDay, 1);

  const dec18 = cells.find((c) => c.dateISO === '2026-12-18');
  assert.ok(dec18);
  assert.equal(dec18.isToday, true);
});

test('filterCareFacilities filters by category, walk-in status, and sorts by nearest distance', () => {
  const sample: CareFacility[] = [
    {
      id: '1',
      name: 'Far Hospital',
      category: 'hospital',
      address: '100 Main St',
      city: 'Lagos',
      state: 'Lagos State',
      lat: 6.5,
      lng: 3.3,
      distanceKm: 5.2,
      rating: 4.5,
      reviewsCount: 10,
      openStatus: 'Open 24 Hours',
      hours: '24/7',
      phone: '555-0101',
      services: ['Emergency', 'Cardiology'],
      acceptsWalkIns: true,
      verified: true,
    },
    {
      id: '2',
      name: 'Close Pharmacy',
      category: 'pharmacy',
      address: '12 Oak Ave',
      city: 'Lagos',
      state: 'Lagos State',
      lat: 6.5,
      lng: 3.3,
      distanceKm: 0.8,
      rating: 4.2,
      reviewsCount: 5,
      openStatus: 'Open Now',
      hours: '8am-9pm',
      phone: '555-0102',
      services: ['Prescriptions', 'Vaccines'],
      acceptsWalkIns: true,
      verified: true,
    },
    {
      id: '3',
      name: 'Diagnostic Lab',
      category: 'lab',
      address: '45 Pine Rd',
      city: 'Lagos',
      state: 'Lagos State',
      lat: 6.5,
      lng: 3.3,
      distanceKm: 2.1,
      rating: 4.8,
      reviewsCount: 25,
      openStatus: 'Open Now',
      hours: '7am-4pm',
      phone: '555-0103',
      services: ['Blood Panel', 'CBC'],
      acceptsWalkIns: false,
      verified: true,
    },
  ];

  const allSorted = filterCareFacilities(sample, 'all', '', false);
  assert.deepEqual(
    allSorted.map((f) => f.id),
    ['2', '3', '1']
  );

  const walkInLabs = filterCareFacilities(sample, 'lab', '', true);
  assert.equal(walkInLabs.length, 0);

  const bloodSearch = filterCareFacilities(sample, 'all', 'cbc', false);
  assert.equal(bloodSearch[0].id, '3');
});

test('validation helpers reject blank inputs and build clean records when valid', () => {
  assert.equal(validateAllergyInput('', 'Hives').valid, false);
  assert.equal(validateAllergyInput('Peanuts', '').valid, false);
  assert.equal(validateAllergyInput('Peanuts', 'Hives').valid, true);

  assert.equal(validateMedicationInput('', '500 mg', 'Daily').valid, false);
  assert.equal(validateMedicationInput('Vitamin D', '', 'Daily').valid, false);
  assert.equal(validateMedicationInput('Vitamin D', '1000 IU', '').valid, false);
  assert.equal(validateMedicationInput('Vitamin D', '1000 IU', 'Every morning').valid, true);

  // Optional Phase 4 validation allows skipping unknown fields
  assert.equal(validateOptionalAllergyInput('').valid, false);
  assert.equal(validateOptionalAllergyInput('Latex').valid, true);
  assert.equal(validateOptionalMedicationInput('').valid, false);
  assert.equal(validateOptionalMedicationInput('Ferrous Sulfate').valid, true);

  const alg = buildAllergyRecord(' Penicillin ', ' Mild rash ', 'Moderate', '2026-12-17');
  assert.equal(alg.allergen, 'Penicillin');
  assert.equal(alg.reaction, 'Mild rash');

  const med = buildMedicationRecord(' Iron ', ' 65 mg ', ' Daily ', '', {
    startDate: '2026-11-10',
    prescribingClinician: 'Dr. Mensah',
  });
  assert.equal(med.purpose, 'General care');
  assert.equal(med.startDate, '2026-11-10');
  assert.equal(med.prescribingClinician, 'Dr. Mensah');
});

test('mapSymptomCategoryAsset maps respiratory, fever, and cold symptoms to verified assets', () => {
  const fever = mapSymptomCategoryAsset('My temperature is 38.5C with chills');
  assert.equal(fever.relatedAssetId, 'fever_temperature_check');

  const chest = mapSymptomCategoryAsset('Tight chest and trouble breathing');
  assert.equal(chest.relatedAssetId, 'chest_pain_respiratory_infection');

  const sneeze = mapSymptomCategoryAsset('Constant sneezing and runny nose');
  assert.equal(sneeze.relatedAssetId, 'sneezing_respiratory_hygiene');
});

test('buildHealthTimelineEvents merges records, labs, medications, allergies, documents, and AI insights chronologically', () => {
  const events = buildHealthTimelineEvents({
    history: [
      {
        id: 'h1',
        date: '2026-11-15',
        title: 'Asthma diagnosis',
        category: 'Condition',
        provider: '',
        summary: '',
      },
    ],
    medications: [
      {
        id: 'm1',
        name: 'Iron Supplement',
        dosage: '65 mg',
        schedule: 'Once daily',
        purpose: 'Iron stores',
        startDate: '2026-12-01',
        active: true,
      },
    ],
    allergies: [
      {
        id: 'a1',
        allergen: 'Penicillin',
        reaction: '',
        severity: 'Unknown',
        recordedDate: '2026-10-10',
      },
    ],
    testResults: [
      {
        id: 't1',
        date: '2026-12-10',
        testName: 'Ferritin',
        value: '22',
        unit: 'ng/mL',
        referenceRange: '15-150 ng/mL',
        status: 'Within Range',
        notes: 'Steady',
      },
    ],
    documents: [
      {
        id: 'd1',
        originalName: 'cbc_dec.pdf',
        storageProvider: 'cloudinary-pending',
        mimeType: 'application/pdf',
        sizeBytes: 4096,
        checksum: 'abc',
        documentType: 'blood-test',
        accessScope: 'owner-only',
        createdAt: '2026-12-16T08:00:00.000Z',
        downloadUrl: '/api/documents/d1/download',
        aiAnalysis: {
          documentType: 'Blood Test Report',
          readabilityStatus: 'clear',
          readableSummary: 'CBC markers appear clear.',
          extractedMarkers: [],
          flaggedFindings: [],
          possibleMeaning: 'No abnormal flags noted.',
          questionsForDoctor: ['Confirm follow-up timing'],
          missingOrUnclearFields: [],
          needsClearerUpload: false,
          disclaimer: 'Informational only.',
          aiProvider: 'google-gemini',
          analyzedAt: '2026-12-17T09:00:00.000Z',
        },
      },
    ],
  });

  assert.equal(events.length, 6);
  assert.equal(events[0].eventType, 'document-analysis');
  assert.equal(events[0].dateISO, '2026-12-17');
  assert.equal(events[events.length - 1].eventType, 'allergy');
});

test('NIGERIA_STATES includes all 36 states + FCT (37) and all 774 LGAs with zero duplicates', () => {
  assert.equal(NIGERIA_STATES.length, 37);

  const totalLgas = NIGERIA_STATES.reduce((sum, st) => sum + st.lgas.length, 0);
  assert.equal(totalLgas, 774);

  const stateNames = new Set(NIGERIA_STATES.map((s) => s.name));
  assert.equal(stateNames.size, 37);

  for (const st of NIGERIA_STATES) {
    const lgaSet = new Set(st.lgas.map((l) => l.toLowerCase()));
    assert.equal(lgaSet.size, st.lgas.length, `Duplicate LGA detected in ${st.name}`);
  }

  assert.equal(getLgasForState('Delta').length, 25);
  assert.equal(getLgasForState('Edo').length, 18);
  assert.equal(getLgasForState('Lagos').length, 20);
  assert.equal(getLgasForState('Kano').length, 44);
  assert.equal(getLgasForState('Federal Capital Territory').length, 6);
  assert.ok(getLgasForState('Delta').includes('Oshimili South'));
  assert.ok(getLgasForState('Edo').includes('Egor'));
});

test('getNigeriaLocationViewport and calculateHaversineKm return accurate map viewports and distances', () => {
  const country = getNigeriaLocationViewport('', '');
  assert.equal(country.zoom, 6);
  assert.equal(country.precision, 'country');

  const delta = getNigeriaLocationViewport('Delta', '');
  assert.equal(delta.precision, 'state');
  assert.ok(delta.zoom >= 9);

  const oshimili = getNigeriaLocationViewport('Delta', 'Oshimili South');
  assert.equal(oshimili.precision, 'lga');
  assert.ok(oshimili.zoom >= 12);

  // Lagos Island to Abuja (~530–550 km straight line)
  const lagosToAbuja = calculateHaversineKm(6.4549, 3.3947, 9.0765, 7.3986);
  assert.ok(lagosToAbuja > 480 && lagosToAbuja < 580);
  assert.equal(calculateHaversineKm(6.5, 3.3, 6.5, 3.3), 0);
});

test('filterCareFacilities filters hierarchically by Nigerian state and LGA without fabricating results', () => {
  const edoFacilities = filterCareFacilities(CARE_FACILITIES, 'all', '', false, {
    state: 'Edo',
  });
  assert.ok(edoFacilities.length >= 1);
  assert.ok(edoFacilities.every((f) => f.state === 'Edo'));

  const egorFacilities = filterCareFacilities(CARE_FACILITIES, 'hospital', '', false, {
    state: 'Edo',
    lga: 'Egor',
  });
  assert.ok(egorFacilities.some((f) => f.name.includes('Benin Teaching Hospital')));

  // Unmapped rural LGA returns [] cleanly (never fake facilities)
  const emptyLga = filterCareFacilities(CARE_FACILITIES, 'all', '', false, {
    state: 'Zamfara',
    lga: 'Anka',
  });
  assert.equal(emptyLga.length, 0);
});

test('Vita TTS defaults use calm, warm, comfortable male voice tuning', () => {
  assert.ok(DEFAULT_VITA_VOICE_PREFS.rate >= 0.85 && DEFAULT_VITA_VOICE_PREFS.rate <= 0.95);
  assert.ok(DEFAULT_VITA_VOICE_PREFS.pitch >= 0.9 && DEFAULT_VITA_VOICE_PREFS.pitch <= 0.98);
  assert.ok(DEFAULT_VITA_VOICE_PREFS.volume >= 0.7 && DEFAULT_VITA_VOICE_PREFS.volume <= 0.85);
  assert.equal(DEFAULT_VITA_VOICE_PREFS.voiceURI, null);

  assert.equal(clampRate(2.5), 1.25);
  assert.equal(clampRate(0.2), 0.7);
  assert.equal(clampPitch(0.3), 0.82);
  assert.equal(clampPitch(1.8), 1.06);
  assert.equal(clampVolume(1.5), 0.9);
  assert.equal(clampVolume(0.1), 0.4);
});

test('Vita TTS voice ranking prefers calm natural male voices over female or harsh voices', () => {
  const mockVoices = [
    { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha-us', localService: true, default: true },
    { name: 'Google US English', lang: 'en-US', voiceURI: 'google-us', localService: false, default: false },
    { name: 'eSpeak en-ng', lang: 'en-NG', voiceURI: 'espeak-ng', localService: true, default: false },
    { name: 'Google UK English Female', lang: 'en-GB', voiceURI: 'google-uk-f', localService: false, default: false },
    { name: 'Google UK English Male', lang: 'en-GB', voiceURI: 'google-uk-m', localService: false, default: false },
    { name: 'Microsoft Ryan Online (Natural) - English (United Kingdom)', lang: 'en-GB', voiceURI: 'ms-ryan-uk', localService: false, default: false },
    { name: 'Daniel', lang: 'en-GB', voiceURI: 'daniel-gb', localService: true, default: false },
    { name: 'en-gb-x-gbb-network', lang: 'en-GB', voiceURI: 'en-gb-x-gbb-network', localService: false, default: false },
  ] as SpeechSynthesisVoice[];

  const ranked = rankVoicesForVita(mockVoices);
  assert.ok(ranked.length === mockVoices.length);
  assert.equal(ranked[0].isLikelyMale, true);
  assert.ok(
    ranked[0].voice.name.includes('Ryan') || ranked[0].voice.name.includes('Google UK English Male'),
    `Expected calm natural male voice at rank 0, got ${ranked[0].voice.name}`
  );
  // Harsh eSpeak and female voices rank significantly lower
  const ryanScore = scoreMaleVoice(mockVoices[5]).score;
  const samanthaScore = scoreMaleVoice(mockVoices[0]).score;
  const espeakScore = scoreMaleVoice(mockVoices[2]).score;
  const androidMaleScore = scoreMaleVoice(mockVoices[7]).score;
  assert.ok(ryanScore > samanthaScore);
  assert.ok(androidMaleScore > samanthaScore);
  assert.ok(espeakScore < 0);
});

test('Vita TTS formatTextForSpeech softens shouting, strips markdown, and expands medical terms', () => {
  const input =
    '**Hello!** Please CHECK your blood pressure (e.g., 120/80 mmHg) and heart rate of 72 bpm. Take 500 mg paracetamol at 38.5°C per WHO guidance. See https://example.com/guide';
  const output = formatTextForSpeech(input);
  assert.ok(!output.includes('**'));
  assert.ok(!output.includes('!'));
  assert.ok(!output.includes('https://'));
  assert.ok(output.includes('for example,'));
  assert.ok(output.includes('millimeters of mercury'));
  assert.ok(output.includes('beats per minute'));
  assert.ok(output.includes('500 milligrams'));
  assert.ok(output.includes('degrees Celsius'));
  assert.ok(output.includes('WHO'));
  assert.ok(output.includes('check your'));
});

test('Vita TTS splitIntoSpeechChunks handles short greetings, long medical explanations, and natural pauses', () => {
  const greetingChunks = splitIntoSpeechChunks('Hello! I am Vita. How are you feeling today?');
  assert.equal(greetingChunks.length, 3);
  assert.equal(greetingChunks[0].pauseAfterMs, 260);
  assert.equal(greetingChunks[2].pauseAfterMs, 0);

  const longMedical =
    'A fever is your body’s natural response to infection, and resting helps your immune system recover calmly.\n\n' +
    'Drink plenty of water or oral rehydration solution throughout the day. If you take acetaminophen, follow the label carefully and avoid doubling up with combination cold medicines that also contain acetaminophen or paracetamol, especially if you have liver sensitivity or take other regular prescriptions.';

  const longChunks = splitIntoSpeechChunks(longMedical, 200);
  assert.ok(longChunks.length >= 3);
  assert.ok(longChunks.every((c) => c.text.length <= 200));
  assert.ok(longChunks.some((c) => c.pauseAfterMs === 520), 'Expected natural paragraph pause');
  assert.equal(longChunks[longChunks.length - 1].pauseAfterMs, 0);
});

test('Nigeria State -> LGA -> Community hierarchy validates LGA ownership and returns only verified communities', () => {
  assert.equal(NIGERIA_STATES.length, 37);

  // Delta contains Okpe and never contains Lagos or FCT LGAs
  assert.equal(isValidLgaForState('Delta', 'Okpe'), true);
  assert.equal(isValidLgaForState('Delta', 'Ikeja'), false);
  assert.equal(isValidLgaForState('Delta', 'Abuja Municipal'), false);

  // Verified communities for Delta -> Okpe and Lagos -> Ikeja
  const okpeCommunities = getCommunitiesForLga('Delta', 'Okpe');
  assert.ok(okpeCommunities.includes('Orerokpe'));
  assert.ok(okpeCommunities.includes('Osubi'));
  assert.ok(okpeCommunities.includes('Adeje'));

  const ikejaCommunities = getCommunitiesForLga('Lagos', 'Ikeja');
  assert.ok(ikejaCommunities.includes('Alausa'));
  assert.ok(ikejaCommunities.includes('Opebi'));

  // All 25 Delta State LGAs have verified non-empty communities
  const deltaLgas = getLgasForState('Delta');
  assert.equal(deltaLgas.length, 25);
  for (const lga of deltaLgas) {
    const comms = getCommunitiesForLga('Delta', lga);
    assert.ok(comms.length > 0, `Expected verified communities for Delta -> ${lga}`);
  }

  // Zero duplicate communities (case-insensitive) within any populated LGA
  for (const [key, list] of Object.entries(VERIFIED_COMMUNITIES_BY_STATE_LGA)) {
    const seen = new Set<string>();
    for (const comm of list) {
      const norm = comm.trim().toLowerCase();
      assert.ok(norm.length > 0, `Blank community in ${key}`);
      assert.ok(!seen.has(norm), `Duplicate community "${comm}" found in ${key}`);
      seen.add(norm);
    }
  }

  // Unmapped LGA returns empty list (no invented communities)
  assert.deepEqual(getCommunitiesForLga('Zamfara', 'Anka'), []);
  assert.deepEqual(getCommunitiesForLga('Delta', 'Ikeja'), []);

  // Verified Okpe viewport coordinates
  const okpeVp = getNigeriaLocationViewport('Delta', 'Okpe');
  assert.equal(okpeVp.precision, 'lga');
  assert.ok(okpeVp.lat > 5.5 && okpeVp.lat < 5.9);
  assert.ok(okpeVp.lng > 5.5 && okpeVp.lng < 6.0);
});

test('Native Capacitor API resolver uses live Render backend URL and never leaks localhost', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  try {
    (globalThis as { window?: unknown }).window = {
      location: { protocol: 'https:', hostname: 'localhost', port: '', origin: 'https://localhost' },
      Capacitor: { isNativePlatform: () => true },
      dispatchEvent: () => true,
    };
    assert.equal(isNativeCapacitorRuntime(), true);
    assert.equal(getApiBaseUrl(), PRODUCTION_API_ORIGIN);
    assert.equal(resolveApiUrl('/api/auth/session'), `${PRODUCTION_API_ORIGIN}/api/auth/session`);
    assert.equal(resolveApiUrl('api/healthz'), `${PRODUCTION_API_ORIGIN}/api/healthz`);

    // Standard web session preserves same-origin relative paths
    (globalThis as { window?: unknown }).window = {
      location: {
        protocol: 'https:',
        hostname: 'vitacare-zcob.onrender.com',
        port: '',
        origin: 'https://vitacare-zcob.onrender.com',
      },
      dispatchEvent: () => true,
    };
    assert.equal(isNativeCapacitorRuntime(), false);
    assert.equal(resolveApiUrl('/api/auth/session'), '/api/auth/session');
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('Safe offline sync queue merges idempotent updates and flushes when connectivity returns', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  try {
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      dispatchEvent: () => true,
    };

    clearSafeOfflineSyncQueue();
    assert.equal(getPendingOfflineSyncCount(), 0);

    enqueueSafeOfflineSyncOp({
      key: 'profile_update',
      endpoint: '/api/auth/me',
      method: 'PUT',
      payload: { name: 'First Edit' },
    });
    enqueueSafeOfflineSyncOp({
      key: 'profile_update',
      endpoint: '/api/auth/me',
      method: 'PUT',
      payload: { name: 'Latest Edit' },
    });
    enqueueSafeOfflineSyncOp({
      key: 'notifications_update',
      endpoint: '/api/auth/me',
      method: 'PUT',
      payload: { notifications: { medicationReminders: false } },
    });

    assert.equal(getPendingOfflineSyncCount(), 2);
    const ops = getPendingOfflineSyncOps();
    assert.equal(ops[0].payload.name, 'Latest Edit');

    const executed: string[] = [];
    const flushRes = await flushSafeOfflineSyncQueue(async (op) => {
      executed.push(op.key);
      return { ok: true, status: 200 };
    });
    assert.equal(flushRes.flushed, 2);
    assert.equal(flushRes.remaining, 0);
    assert.deepEqual(executed, ['profile_update', 'notifications_update']);
    assert.equal(getPendingOfflineSyncCount(), 0);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('Connection status manager suppresses false waking banners after healthy confirmation', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const events: Array<{ phase: string; wakingServer: boolean }> = [];
  try {
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: (ev: CustomEvent) => {
        if (ev?.type === 'vitecare:connection') events.push(ev.detail);
        return true;
      },
    };

    const t0 = 1_700_000_000_000;
    resetConnectionStatusForTests({
      online: true,
      wakingServer: false,
      serverReachable: true,
      phase: 'unknown',
      lastHealthyAt: null,
      lastError: null,
    });

    // Normal API requests (canIndicateWaking omitted/false) must never arm waking banner
    assert.equal(shouldArmWakingBanner({ canIndicateWaking: false, nowMs: t0 }), false);
    assert.equal(shouldArmWakingBanner({ nowMs: t0 }), false);

    // Before first healthy check, startup/health probe may arm waking banner
    assert.equal(shouldArmWakingBanner({ canIndicateWaking: true, nowMs: t0 }), true);

    // Setting waking moves phase to waking; healthy clears waking immediately
    markServerWaking();
    assert.equal(getConnectionStatus().phase, 'waking');
    assert.equal(getConnectionStatus().wakingServer, true);

    markServerHealthy(t0);
    const healthy = getConnectionStatus();
    assert.equal(healthy.phase, 'connected');
    assert.equal(healthy.wakingServer, false);
    assert.equal(healthy.serverReachable, true);
    assert.equal(healthy.lastHealthyAt, t0);
    assert.equal(isServerRecentlyConfirmed(t0 + 10_000), true);
    assert.equal(shouldArmWakingBanner({ canIndicateWaking: true, nowMs: t0 + 10_000 }), false);

    // After recent-health window expires, probe may arm waking again
    assert.equal(
      isServerRecentlyConfirmed(t0 + RECENT_HEALTH_WINDOW_MS + 1),
      false
    );
    assert.equal(
      shouldArmWakingBanner({ canIndicateWaking: true, nowMs: t0 + RECENT_HEALTH_WINDOW_MS + 1 }),
      true
    );

    // Offline and unreachable states clear waking banner cleanly
    markBrowserOffline('Offline test');
    assert.equal(getConnectionStatus().phase, 'offline');
    assert.equal(getConnectionStatus().online, false);
    assert.equal(getConnectionStatus().wakingServer, false);

    markServerUnreachable('Server down');
    assert.equal(getConnectionStatus().phase, 'unknown');
    assert.equal(getConnectionStatus().serverReachable, false);
    assert.equal(getConnectionStatus().wakingServer, false);
    assert.ok(events.length >= 4);
  } finally {
    resetConnectionStatusForTests();
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('vitecareApi.pingHealth deduplicates concurrent calls and short-circuits within 15s', async () => {
  const prevFetch = globalThis.fetch;
  const prevWindow = (globalThis as { window?: unknown }).window;
  let fetchCalls = 0;

  try {
    (globalThis as { window?: unknown }).window = {
      location: {
        protocol: 'https:',
        hostname: 'vitacare-zcob.onrender.com',
        port: '',
        origin: 'https://vitacare-zcob.onrender.com',
      },
      dispatchEvent: () => true,
    };
    resetConnectionStatusForTests({
      online: true,
      wakingServer: false,
      serverReachable: true,
      phase: 'unknown',
      lastHealthyAt: null,
      lastError: null,
    });

    globalThis.fetch = async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'vitecare-backend',
          database: 'postgresql',
          timestamp: new Date().toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    // Concurrent calls share a single in-flight request
    const [r1, r2, r3] = await Promise.all([
      vitecareApi.pingHealth(),
      vitecareApi.pingHealth(),
      vitecareApi.pingHealth(),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(fetchCalls, 1);

    // Subsequent non-forced call within 15s returns cached healthy result without hitting network
    const r4 = await vitecareApi.pingHealth();
    assert.equal(r4.ok, true);
    assert.equal(fetchCalls, 1);

    // Forced retry bypasses the short-circuit window
    const r5 = await vitecareApi.pingHealth({ force: true });
    assert.equal(r5.ok, true);
    assert.equal(fetchCalls, 2);
  } finally {
    globalThis.fetch = prevFetch;
    resetConnectionStatusForTests();
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('TextToSpeechManager uses native Android TTS bridge with pause/resume/stop, speed, and no overlap', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(ev: CustomEvent) => void>>();
  const calls: Array<{ fn: string; args?: unknown[] }> = [];
  let nativeAvailable = true;

  const dispatch = (type: string, detail: Record<string, unknown>) => {
    const ev = { type, detail } as CustomEvent;
    for (const fn of listeners.get(type) || []) fn(ev);
  };

  try {
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
      },
      addEventListener: (type: string, cb: (ev: CustomEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: CustomEvent) => void) => {
        listeners.get(type)?.delete(cb);
      },
      dispatchEvent: (ev: CustomEvent) => {
        dispatch(ev.type, ev.detail);
        return true;
      },
      VitecareAndroidTTS: {
        isAvailable: () => nativeAvailable,
        getVoicesJson: () =>
          JSON.stringify([
            { name: 'Google UK English Male', voiceURI: 'en-gb-x-gbb', lang: 'en-GB', localService: true },
          ]),
        speak: (...args: unknown[]) => calls.push({ fn: 'speak', args }),
        pause: () => calls.push({ fn: 'pause' }),
        resume: () => calls.push({ fn: 'resume' }),
        stop: () => calls.push({ fn: 'stop' }),
      },
    };

    const manager = new TextToSpeechManager();
    assert.equal(manager.isSupported(), true);
    const voices = manager.refreshVoices();
    assert.equal(voices.length, 1);
    assert.equal(voices[0].voice.voiceURI, 'en-gb-x-gbb');

    let ended = false;
    let errored: string | null = null;
    manager.play('Drink plenty of water.', {
      id: 'msg-1',
      rate: 1.12,
      onEnd: () => {
        ended = true;
      },
      onError: (msg) => {
        errored = msg;
      },
    });
    assert.equal(manager.getSnapshot().status, 'playing');
    const speakCall = calls.find((c) => c.fn === 'speak');
    assert.ok(speakCall);
    assert.equal(speakCall!.args![1], 1.12);

    // Second play() stops active session first to prevent overlap
    manager.play('Rest calmly.', { id: 'msg-2', onEnd: () => { ended = true; } });
    assert.ok(calls.some((c) => c.fn === 'stop'));
    assert.equal(manager.getSnapshot().activeId, 'msg-2');

    // Native pause/resume events
    manager.pause();
    assert.equal(manager.getSnapshot().status, 'paused');
    assert.ok(calls.some((c) => c.fn === 'pause'));
    manager.resume();
    assert.equal(manager.getSnapshot().status, 'playing');
    assert.ok(calls.some((c) => c.fn === 'resume'));

    // Done event completes cleanly
    dispatch('vitecareTtsEvent', { type: 'done' });
    assert.equal(ended, true);
    assert.equal(manager.getSnapshot().status, 'idle');

    // Error event reports genuine failure
    manager.play('Check fever.', { id: 'msg-3', onError: (msg) => { errored = msg; } });
    dispatch('vitecareTtsEvent', { type: 'error', error: 'Android TTS engine failed.' });
    assert.equal(errored, 'Android TTS engine failed.');
    assert.equal(manager.getSnapshot().status, 'idle');

    // Unavailable native bridge reports unsupported when browser speechSynthesis is absent
    nativeAvailable = false;
    assert.equal(manager.isSupported(), false);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('requestDeviceLocation handles Android native success and explicit error codes without fake coordinates', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(ev: CustomEvent) => void>>();
  let nextEvent: Record<string, unknown> = {};

  try {
    (globalThis as { window?: unknown }).window = {
      addEventListener: (type: string, cb: (ev: CustomEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: CustomEvent) => void) => {
        listeners.get(type)?.delete(cb);
      },
      VitecareNative: {
        getCurrentLocation: () => {
          queueMicrotask(() => {
            const ev = { type: 'vitecareLocationResult', detail: nextEvent } as CustomEvent;
            for (const fn of listeners.get('vitecareLocationResult') || []) fn(ev);
          });
        },
      },
    };

    nextEvent = { ok: true, lat: 5.5544, lng: 5.7932, accuracy: 18, provider: 'gps' };
    const okRes = await requestDeviceLocation(500);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.lat, 5.5544);
      assert.equal(okRes.lng, 5.7932);
      assert.equal(okRes.provider, 'gps');
    }

    nextEvent = { ok: false, code: 'PERMISSION_DENIED', message: 'Location denied' };
    const denied = await requestDeviceLocation(500);
    assert.equal(denied.ok, false);
    if (!denied.ok) {
      assert.equal(denied.code, 'PERMISSION_DENIED');
      assert.equal(denied.canOpenAppSettings, false);
    }

    nextEvent = { ok: false, code: 'PERMANENTLY_DENIED', message: 'Enable in App Settings' };
    const permDenied = await requestDeviceLocation(500);
    assert.equal(permDenied.ok, false);
    if (!permDenied.ok) {
      assert.equal(permDenied.code, 'PERMANENTLY_DENIED');
      assert.equal(permDenied.canOpenAppSettings, true);
    }

    nextEvent = { ok: false, code: 'GPS_DISABLED', message: 'Turn on GPS' };
    const gpsOff = await requestDeviceLocation(500);
    assert.equal(gpsOff.ok, false);
    if (!gpsOff.ok) {
      assert.equal(gpsOff.code, 'GPS_DISABLED');
      assert.equal(gpsOff.canOpenLocationSettings, true);
    }

    nextEvent = { ok: false, code: 'TIMEOUT', message: 'Timed out' };
    const timeoutRes = await requestDeviceLocation(500);
    assert.equal(timeoutRes.ok, false);
    if (!timeoutRes.ok) {
      assert.equal(timeoutRes.code, 'TIMEOUT');
      assert.equal('lat' in timeoutRes, false);
    }
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('analyzeDraftCorrection handles spelling, grammar, informal English, Nigerian English, and protects medical details', () => {
  // 1. Exact user example
  const exact = analyzeDraftCorrection('I have headech since yestaday.');
  assert.ok(exact);
  assert.equal(exact.originalText, 'I have headech since yestaday.');
  assert.equal(exact.correctedText, 'I have had a headache since yesterday.');

  // 2. Multiple spelling, contraction & grammar fixes preserving meaning and severity
  const multi = analyzeDraftCorrection('i dont feel well, my stomch is painfull and i have fevr');
  assert.ok(multi);
  assert.equal(multi.correctedText, "I don't feel well, my stomach is painful and I have a fever");

  const earache = analyzeDraftCorrection('I have earache since yestaday.');
  assert.ok(earache);
  assert.equal(earache.correctedText, 'I have had an earache since yesterday.');

  const severe = analyzeDraftCorrection('I have severe headache since yesterday.');
  assert.ok(severe);
  assert.equal(severe.correctedText, 'I have had a severe headache since yesterday.');

  // 3. Nigerian English / Pidgin expressions preserved cleanly
  const pidginTypo = analyzeDraftCorrection('Abeg my pikin body dey hot since yestaday');
  assert.ok(pidginTypo);
  assert.equal(pidginTypo.correctedText, 'Abeg my pikin body dey hot since yesterday');

  assert.equal(analyzeDraftCorrection('My belle dey run well well since morning'), null);
  assert.equal(analyzeDraftCorrection('No wahala, I sabi the pharmacy near Orerokpe'), null);
  assert.equal(analyzeDraftCorrection('I have catarrh and my chest dey pain me'), null);

  // 4. Properly written sentences & informal greetings are NOT unnecessarily rewritten
  assert.equal(analyzeDraftCorrection('I have had a mild headache since yesterday.'), null);
  assert.equal(analyzeDraftCorrection('Please explain my lab results from 2 days ago.'), null);
  assert.equal(analyzeDraftCorrection('Hi'), null);
  assert.equal(analyzeDraftCorrection('thanks'), null);
  assert.equal(analyzeDraftCorrection('ok'), null);

  // 5. Medication names, dosages, units, vitals, and durations are NEVER modified
  assert.equal(
    analyzeDraftCorrection('I took 500mg paracetamol and 10 mL of cough syrup for 3 days, temp 38.5°C, BP 120/80 mmHg'),
    null
  );
  const drugWithTypo = analyzeDraftCorrection('I took ampiclox 500mg and flagyl yestaday');
  assert.ok(drugWithTypo);
  assert.equal(drugWithTypo.correctedText, 'I took ampiclox 500mg and flagyl yesterday');

  // 6. Accidental duplicate words removed; "ill" in sickness context kept untouched
  const dup = analyzeDraftCorrection('I went to the the hospitel');
  assert.ok(dup);
  assert.equal(dup.correctedText, 'I went to the hospital');
  assert.equal(analyzeDraftCorrection('I feel very ill today'), null);
});



