import test from 'node:test';
import assert from 'node:assert/strict';
import { selectRelevantHealthContext } from '../utils/healthContextSelector.ts';

const baseInput = {
  age: 29,
  bloodType: 'O+',
  allergies: [
    {
      id: 'alg-1',
      userId: 'u1',
      allergen: 'Penicillin',
      reaction: 'Rash',
      severity: 'Moderate' as const,
      recordedDate: '2025-01-01',
      createdAt: '2025-01-01T00:00:00.000Z',
    },
  ],
  medications: [
    {
      id: 'med-1',
      userId: 'u1',
      name: 'Ferrous Sulfate',
      dosage: '65 mg',
      schedule: 'Daily',
      purpose: 'Iron support',
      active: true,
      createdAt: '2025-01-01T00:00:00.000Z',
    },
    {
      id: 'med-2',
      userId: 'u1',
      name: 'Amoxicillin',
      dosage: '500 mg',
      schedule: 'Completed',
      purpose: 'Past dental infection',
      active: false,
      createdAt: '2024-06-01T00:00:00.000Z',
    },
  ],
  history: [
    {
      id: 'h-1',
      userId: 'u1',
      date: '2025-05-08',
      title: 'Mild Iron-Deficiency Assessment',
      category: 'Condition' as const,
      provider: 'Primary Care',
      summary: 'Low-normal serum ferritin noted.',
      createdAt: '2025-05-08T00:00:00.000Z',
    },
    {
      id: 'h-2',
      userId: 'u1',
      date: '2019-03-12',
      title: 'Appendectomy Surgery',
      category: 'Procedure' as const,
      provider: 'General Hospital',
      summary: 'Uncomplicated laparoscopic appendectomy.',
      createdAt: '2019-03-12T00:00:00.000Z',
    },
    {
      id: 'h-3',
      userId: 'u1',
      date: '2024-01-10',
      title: 'Family History of Hypertension',
      category: 'Family History' as const,
      provider: 'Self-reported',
      summary: 'Father diagnosed with high blood pressure at 52.',
      createdAt: '2024-01-10T00:00:00.000Z',
    },
  ],
  testResults: [
    {
      id: 'lab-1',
      userId: 'u1',
      date: '2026-11-14',
      testName: 'Serum Ferritin',
      value: '26',
      unit: 'ng/mL',
      referenceRange: '15-150',
      status: 'Borderline' as const,
      notes: 'Low-normal iron stores',
      createdAt: '2026-11-14T00:00:00.000Z',
    },
    {
      id: 'lab-2',
      userId: 'u1',
      date: '2026-10-01',
      testName: 'Fasting Glucose',
      value: '88',
      unit: 'mg/dL',
      referenceRange: '70-99',
      status: 'Within Range' as const,
      notes: 'Healthy glucose reading',
      createdAt: '2026-10-01T00:00:00.000Z',
    },
  ],
  documents: [],
  assessments: [],
};

test('respects consentGranted = false and omits personal records', () => {
  const result = selectRelevantHealthContext({
    ...baseInput,
    query: 'I feel unusually fatigued and dizzy',
    category: 'Fatigue & Blood Health',
    consentGranted: false,
  });
  assert.equal(result.enabled, false);
  assert.equal(result.allergies.length, 0);
  assert.equal(result.medications.length, 0);
  assert.equal(result.relevantHistory.length, 0);
  assert.equal(result.relevantLabs.length, 0);
  assert.deepEqual(result.usedContextLabels, []);
});

test('selects only relevant history and labs for fatigue/blood query while always checking allergies & active meds', () => {
  const result = selectRelevantHealthContext({
    ...baseInput,
    query: 'I have been feeling unusually tired and slightly dizzy',
    category: 'Fatigue & Blood Health',
    consentGranted: true,
  });
  assert.equal(result.enabled, true);
  assert.equal(result.allergies.length, 1);
  assert.equal(result.medications.length, 1); // Active Ferrous Sulfate included, unrelated inactive Amoxicillin excluded
  assert.equal(result.relevantHistory.length, 1);
  assert.equal(result.relevantHistory[0].title, 'Mild Iron-Deficiency Assessment'); // Appendectomy & family hypertension omitted
  assert.equal(result.relevantLabs.length, 1);
  assert.equal(result.relevantLabs[0].testName, 'Serum Ferritin'); // Glucose omitted
  assert.ok(result.usedContextLabels.includes('1 allergy'));
  assert.ok(result.usedContextLabels.includes('1 matching health record'));
});
