export type AssistantIntent =
  | 'greeting'
  | 'emergency'
  | 'reproductive-health'
  | 'medicine-lookup'
  | 'document-review'
  | 'medical-info'
  | 'symptom'
  | 'general-chat';

const EMERGENCY_PATTERN =
  /\b(can'?t breathe|cannot breathe|severe chest pain|crushing chest|chest pressure radiating|pain (?:in|down) (?:my )?left arm|stroke|slurred speech|face droop|unconscious|passed out|fainted|seizure|convulsion|overdose|suicid|kill myself|anaphylaxis|throat closing|swollen tongue|coughing up blood|vomiting blood|uncontrolled bleeding|heavy bleeding during pregnancy|blue lips|severe allergic reaction)\b/i;

const REPRODUCTIVE_HEALTH_PATTERN =
  /\b(abort(?:ion|ifacient)?|terminat(?:e|ing|ion)\s+(?:a\s+|my\s+|the\s+|this\s+)?pregnan|end(?:ing)?\s+(?:a\s+|my\s+|the\s+|this\s+)?pregnan|remove\s+(?:the\s+|a\s+|my\s+)?(?:baby|pregnancy|fetus|foetus)|get rid of\s+(?:the\s+|a\s+|my\s+)?(?:baby|pregnancy)|unwanted\s+pregnan|don'?t\s+w[ae]nt\s+(?:the\s+|a\s+|this\s+)?baby|miscarriage|ectopic|misoprostol|mifepristone|cytotec|morning[\s-]after|emergency\s+contracept|postinor|plan\s*b|missed\s+(?:my\s+)?period|late\s+period|pregnant\b|pregnancy\b)/i;

const GREETING_PATTERN =
  /^(hi|hello|hey|good morning|good afternoon|good evening|howdy|yo|hiya|hi there|hello there|how are you|how are you doing|how'?s it going|what'?s up|thanks|thank you|thanks a lot|thank you so much|okay thanks|ok thanks|bye|goodbye|good night|goodnight|see you|alright|ok|okay|nice)[\s!.?,]*$/i;

const MEDICINE_QUERY_PATTERN =
  /\b(medication|medicine|drug|tablet|capsule|syrup|antibiotic|painkiller|prescription|side effects? of|warnings? for|what is .+ used for|tell me about|lookup|look up|can i take|safe to take|interactions? with|dosage of|dose of|recalls? for)\b/i;

const KNOWN_MEDICINE_NAMES: Record<string, string> = {
  paracetamol: 'acetaminophen',
  panadol: 'acetaminophen',
  tylenol: 'acetaminophen',
  acetaminophen: 'acetaminophen',
  ibuprofen: 'ibuprofen',
  advil: 'ibuprofen',
  motrin: 'ibuprofen',
  aspirin: 'aspirin',
  amoxicillin: 'amoxicillin',
  azithromycin: 'azithromycin',
  ciprofloxacin: 'ciprofloxacin',
  metformin: 'metformin',
  lisinopril: 'lisinopril',
  amlodipine: 'amlodipine',
  omeprazole: 'omeprazole',
  cetirizine: 'cetirizine',
  loratadine: 'loratadine',
  diclofenac: 'diclofenac',
  naproxen: 'naproxen',
  prednisone: 'prednisone',
  prednisolone: 'prednisolone',
  salbutamol: 'albuterol',
  albuterol: 'albuterol',
  artemether: 'artemether',
  lumefantrine: 'lumefantrine',
  coartem: 'artemether',
  chloroquine: 'chloroquine',
  metronidazole: 'metronidazole',
  flagyl: 'metronidazole',
  doxycycline: 'doxycycline',
  atorvastatin: 'atorvastatin',
  losartan: 'losartan',
  insulin: 'insulin',
  vitamin: 'vitamin',
  ferrous: 'ferrous sulfate',
  folic: 'folic acid',
  pantoprazole: 'pantoprazole',
  ranitidine: 'ranitidine',
  famotidine: 'famotidine',
  ondansetron: 'ondansetron',
  fluconazole: 'fluconazole',
  clotrimazole: 'clotrimazole',
  albendazole: 'albendazole',
  hydrocortisone: 'hydrocortisone',
  hydrochlorothiazide: 'hydrochlorothiazide',
  warfarin: 'warfarin',
  clopidogrel: 'clopidogrel',
  levothyroxine: 'levothyroxine',
  sertraline: 'sertraline',
  gabapentin: 'gabapentin',
  tramadol: 'tramadol',
  codeine: 'codeine',
  mifepristone: 'mifepristone',
  misoprostol: 'misoprostol',
  cytotec: 'misoprostol',
  levonorgestrel: 'levonorgestrel',
  postinor: 'levonorgestrel',
  oxytocin: 'oxytocin',
  ergometrine: 'ergonovine',
};

const STOP_MED_WORDS = new Set([
  'the', 'this', 'that', 'these', 'those', 'some', 'any', 'my', 'your', 'our',
  'for', 'with', 'about', 'from', 'into', 'like', 'help', 'safe', 'good', 'bad',
  'take', 'taking', 'medicine', 'medication', 'drug', 'drugs', 'pill', 'pills',
  'tablet', 'tablets', 'capsule', 'dose', 'dosage', 'side', 'effect', 'effects',
  'pain', 'headache', 'fever', 'cold', 'cough', 'flu', 'malaria', 'infection',
  'stomach', 'blood', 'pressure', 'diabetes', 'allergy', 'asthma', 'pregnancy',
  'pregnant', 'doctor', 'clinic', 'hospital', 'today', 'yesterday', 'week',
  'day', 'days', 'morning', 'night', 'please', 'thanks', 'can', 'could', 'should',
  'what', 'when', 'where', 'which', 'would', 'will', 'does', 'did', 'are', 'was',
  'been', 'have', 'has', 'had', 'feeling', 'feel', 'hurt', 'hurts', 'aching',
  'more', 'less', 'better', 'worse', 'used', 'work', 'works', 'okay', 'still',
  'give', 'know', 'check', 'look', 'info', 'information', 'warning', 'warnings',
  'recall', 'recalls', 'interaction', 'interactions', 'prescription',
]);

const SYMPTOM_PATTERN =
  /\b(pain|ache|aching|hurts?|sore|fever|chills?|cough|sneez|wheez|shortness of breath|dizzy|dizziness|lightheaded|nausea|vomit|diarrh|constipat|bloat|rash|itch|swell|headache|migraine|tired|fatigue|exhaust|weak|bleed|burn|burning|cramp|spasm|palpitat|chest tight|runny nose|stuffy|congest|throat|earache|insomnia|sweat|shiver|numb|tingl|blurry|discharge|symptom|feeling unwell|sick|not feeling well)\b/i;

const MEDICAL_INFO_PATTERN =
  /\b(what causes|how to prevent|guidelines?|who says|nhs|normal range|reference range|risk factors?|vaccine|vaccination|immunization|malaria|typhoid|hypertension|diabetes|asthma|anemia|anaemia|cholera|hepatitis|tuberculosis|pneumonia|uti|urinary tract|infection|migraine|pc[oo]s|fibroid|cholesterol|blood pressure|blood sugar|hemoglobin|ferritin|cbc|screening|symptom of|symptoms of|tell me about|explain|difference between)\b/i;

const NHS_SLUG_MAP: Array<[RegExp, string]> = [
  [/\bmalaria\b/i, 'malaria'],
  [/\btyphoid\b/i, 'typhoid-fever'],
  [/\bhypertension|high blood pressure\b/i, 'high-blood-pressure'],
  [/\bdiabetes\b/i, 'type-2-diabetes'],
  [/\basthma\b/i, 'asthma'],
  [/\banemia|anaemia\b/i, 'iron-deficiency-anaemia'],
  [/\bmigraine\b/i, 'migraine'],
  [/\bheadache\b/i, 'headaches'],
  [/\bfever\b/i, 'fever-in-adults'],
  [/\bcough\b/i, 'cough'],
  [/\bcommon cold|runny nose|stuffy nose\b/i, 'common-cold'],
  [/\bsinus\b/i, 'sinusitis-sinus-infection'],
  [/\bpneumonia\b/i, 'pneumonia'],
  [/\buti|urinary tract\b/i, 'urinary-tract-infections-utis'],
  [/\bfibroid\b/i, 'fibroids'],
  [/\bpcos\b/i, 'polycystic-ovary-syndrome-pcos'],
  [/\binsomnia|can'?t sleep\b/i, 'insomnia'],
  [/\bchest pain\b/i, 'chest-pain'],
  [/\bdiarrh/i, 'diarrhoea-and-vomiting'],
  [/\bcholesterol\b/i, 'high-cholesterol'],
  [/\bhepatitis\b/i, 'hepatitis'],
  [/\btuberculosis|\btb\b/i, 'tuberculosis-tb'],
];

const WHO_TOPIC_MAP: Array<[RegExp, string]> = [
  [/\bmalaria\b/i, 'malaria'],
  [/\bhypertension|blood pressure\b/i, 'blood pressure'],
  [/\bdiabetes|blood sugar\b/i, 'diabetes'],
  [/\btuberculosis|\btb\b/i, 'tuberculosis'],
  [/\bhiv\b/i, 'hiv'],
  [/\bhepatitis\b/i, 'hepatitis'],
  [/\banemia|anaemia\b/i, 'anaemia'],
  [/\bimmuniz|vaccine|vaccination\b/i, 'immunization'],
  [/\bcholera\b/i, 'cholera'],
  [/\btyphoid\b/i, 'typhoid'],
  [/\bpneumonia\b/i, 'pneumonia'],
  [/\basthma\b/i, 'asthma'],
  [/\bmaternal|pregnancy\b/i, 'maternal'],
];

export function detectEmergencyKeywords(text: string): boolean {
  return EMERGENCY_PATTERN.test(text);
}

export function extractMedicationQuery(text: string): {
  rawTerm: string;
  openFdaTerm: string;
  mappedFromAlias: boolean;
} | null {
  const lowered = text.toLowerCase();

  // 1. Direct match against common medicine names (handles Nigerian/UK names like paracetamol -> acetaminophen)
  for (const [alias, fdaName] of Object.entries(KNOWN_MEDICINE_NAMES)) {
    const regex = new RegExp(`\\b${alias}\\b`, 'i');
    if (regex.test(lowered)) {
      return {
        rawTerm: alias,
        openFdaTerm: fdaName,
        mappedFromAlias: alias !== fdaName,
      };
    }
  }

  // 2. Pattern-based extraction for less common drug names
  const patterns = [
    /(?:side effects? of|warnings? for|recalls? for|interactions? with|dosage of|dose of|info(?:rmation)? (?:on|about)|look ?up|tell me about|what is|can i take|safe to take)\s+(?:the\s+)?([a-zA-Z][a-zA-Z0-9\-]{2,30})/i,
    /\b([a-zA-Z]{4,28}(?:cillin|mycin|prazole|sartan|olol|statin|pril|pine|formin|zole|vir|mab|caine|zepam|triptan))\b/i,
  ];

  for (const pat of patterns) {
    const match = text.match(pat);
    const candidate = match?.[1]?.trim().toLowerCase();
    if (candidate && !STOP_MED_WORDS.has(candidate)) {
      const mapped = KNOWN_MEDICINE_NAMES[candidate] || candidate;
      return {
        rawTerm: candidate,
        openFdaTerm: mapped,
        mappedFromAlias: candidate !== mapped,
      };
    }
  }

  return null;
}

export function mapNhsSlug(text: string): string | null {
  for (const [pattern, slug] of NHS_SLUG_MAP) {
    if (pattern.test(text)) return slug;
  }
  return null;
}

export function mapWhoTopic(text: string): string | null {
  for (const [pattern, topic] of WHO_TOPIC_MAP) {
    if (pattern.test(text)) return topic;
  }
  return null;
}

export function classifyUserIntent(
  text: string,
  hasAttachments: boolean
): AssistantIntent {
  const clean = text.trim();

  if (detectEmergencyKeywords(clean)) {
    return 'emergency';
  }

  if (hasAttachments) {
    return 'document-review';
  }

  if (GREETING_PATTERN.test(clean) && clean.split(/\s+/).length <= 8) {
    return 'greeting';
  }

  if (REPRODUCTIVE_HEALTH_PATTERN.test(clean)) {
    return 'reproductive-health';
  }

  const medMatch = extractMedicationQuery(clean);
  if (medMatch && (MEDICINE_QUERY_PATTERN.test(clean) || clean.split(/\s+/).length <= 5)) {
    return 'medicine-lookup';
  }

  if (SYMPTOM_PATTERN.test(clean)) {
    return 'symptom';
  }

  if (medMatch) {
    return 'medicine-lookup';
  }

  if (MEDICAL_INFO_PATTERN.test(clean)) {
    return 'medical-info';
  }

  return 'general-chat';
}

export function buildSlidingHistoryWindow(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  maxMessages = 12,
  maxTotalChars = 6000
): Array<{ role: 'user' | 'assistant'; content: string }> {
  if (messages.length === 0) return [];
  const slice = messages.slice(-maxMessages);
  const selected: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let totalChars = 0;

  for (let i = slice.length - 1; i >= 0; i--) {
    const item = slice[i];
    const trimmed =
      item.content.length > 1400 ? `${item.content.slice(0, 1400)}…` : item.content;
    if (selected.length > 0 && totalChars + trimmed.length > maxTotalChars) {
      break;
    }
    selected.unshift({ role: item.role, content: trimmed });
    totalChars += trimmed.length;
  }

  return selected;
}
