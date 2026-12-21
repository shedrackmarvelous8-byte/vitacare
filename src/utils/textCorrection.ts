/**
 * Fast, lightweight, local-only spelling, grammar, and conversational text
 * correction for Vitecare's AI chat composer.
 *
 * Design guarantees:
 * - Zero backend/API calls per keystroke (runs synchronously in <1ms).
 * - Never silently alters the user's message — callers must show a reviewable
 *   suggestion and keep the original until explicitly accepted.
 * - Preserves Nigerian English / Pidgin expressions, medication names, medical
 *   terminology, dosages, numbers, units, severity words, and durations.
 * - Skips unnecessary rewrites on properly written or already-clear sentences.
 */

export interface TextCorrectionChange {
  original: string;
  replacement: string;
  reason: 'spelling' | 'grammar' | 'contraction' | 'punctuation';
}

export interface TextCorrectionResult {
  originalText: string;
  correctedText: string;
  changes: TextCorrectionChange[];
  summary: string;
}

/**
 * High-confidence everyday, conversational, and symptom typo dictionary.
 * Keys are lowercase. Every mapping is unambiguous and preserves the exact
 * intended meaning without altering severity, duration, or drug identity.
 */
const SPELLING_CORRECTIONS: Readonly<Record<string, string>> = {
  // Common symptoms & body terms (exact same meaning, typo fixed)
  headech: 'headache',
  headeach: 'headache',
  headach: 'headache',
  hedach: 'headache',
  headake: 'headache',
  hedake: 'headache',
  headaches: 'headaches',
  headachs: 'headaches',
  migran: 'migraine',
  migrane: 'migraine',
  migren: 'migraine',
  stomch: 'stomach',
  stomack: 'stomach',
  stomac: 'stomach',
  stomache: 'stomach',
  stomachach: 'stomach ache',
  stomchache: 'stomach ache',
  stomacheache: 'stomach ache',
  fevr: 'fever',
  feaver: 'fever',
  fiver: 'fever',
  feverishh: 'feverish',
  temprature: 'temperature',
  tempature: 'temperature',
  tempreture: 'temperature',
  temperatue: 'temperature',
  couf: 'cough',
  couph: 'cough',
  coff: 'cough',
  cogh: 'cough',
  coughin: 'coughing',
  coughng: 'coughing',
  throte: 'throat',
  throth: 'throat',
  dizi: 'dizzy',
  dizzyness: 'dizziness',
  dizynes: 'dizziness',
  dizines: 'dizziness',
  nusia: 'nausea',
  nausia: 'nausea',
  nausous: 'nauseous',
  nausius: 'nauseous',
  vomitng: 'vomiting',
  vomitting: 'vomiting',
  vommiting: 'vomiting',
  vomitedd: 'vomited',
  diarea: 'diarrhea',
  diarhea: 'diarrhea',
  diarrha: 'diarrhea',
  diarrhoea: 'diarrhoea',
  constipaton: 'constipation',
  constipasion: 'constipation',
  breth: 'breath',
  brething: 'breathing',
  breathin: 'breathing',
  brathing: 'breathing',
  whezing: 'wheezing',
  weezing: 'wheezing',
  snezing: 'sneezing',
  swolen: 'swollen',
  sweling: 'swelling',
  swelin: 'swelling',
  painfull: 'painful',
  paining: 'paining',
  blury: 'blurry',
  blured: 'blurred',
  itchyng: 'itching',
  iching: 'itching',
  fatig: 'fatigue',
  fatige: 'fatigue',
  tyred: 'tired',
  tirred: 'tired',
  weaknes: 'weakness',
  shiverin: 'shivering',
  chils: 'chills',
  crampss: 'cramps',
  backach: 'backache',
  backake: 'backache',
  earach: 'earache',
  toothach: 'toothache',
  heartbun: 'heartburn',
  indigeston: 'indigestion',
  bloted: 'bloated',
  allrgy: 'allergy',
  alergy: 'allergy',
  alergies: 'allergies',
  allregies: 'allergies',
  allrgic: 'allergic',
  infektion: 'infection',
  infecton: 'infection',
  infction: 'infection',
  symtom: 'symptom',
  simptom: 'symptom',
  symtoms: 'symptoms',
  simptoms: 'symptoms',
  symptons: 'symptoms',
  diabetis: 'diabetes',
  diabtes: 'diabetes',
  diabetese: 'diabetes',
  hypertensn: 'hypertension',
  hypertention: 'hypertension',
  presure: 'pressure',
  malria: 'malaria',
  maleria: 'malaria',
  malarai: 'malaria',
  typhod: 'typhoid',
  typoid: 'typhoid',
  tyfoid: 'typhoid',
  catarh: 'catarrh',
  catar: 'catarrh',
  pneumona: 'pneumonia',
  newmonia: 'pneumonia',
  astma: 'asthma',
  asma: 'asthma',
  pregant: 'pregnant',
  pregent: 'pregnant',
  pregnent: 'pregnant',
  pregnacy: 'pregnancy',
  pregnncy: 'pregnancy',
  miscarage: 'miscarriage',
  bleedng: 'bleeding',
  bleding: 'bleeding',
  dizzines: 'dizziness',
  bruis: 'bruise',
  wond: 'wound',
  buring: 'burning',
  burnig: 'burning',
  urinatng: 'urinating',
  urinaton: 'urination',
  discharg: 'discharge',
  menstral: 'menstrual',
  menstural: 'menstrual',
  ovulaton: 'ovulation',
  insomna: 'insomnia',
  anxity: 'anxiety',
  depresion: 'depression',
  stressd: 'stressed',
  dehydratd: 'dehydrated',
  dehydraton: 'dehydration',

  // Healthcare terms (excluding actual medication names so drug names are never altered)
  medicin: 'medicine',
  medicne: 'medicine',
  medecine: 'medicine',
  medcine: 'medicine',
  medicins: 'medicines',
  medicnes: 'medicines',
  medicationss: 'medications',
  medicaton: 'medication',
  prescripton: 'prescription',
  perscription: 'prescription',
  docter: 'doctor',
  doktor: 'doctor',
  doctr: 'doctor',
  hospitel: 'hospital',
  hosptal: 'hospital',
  hospitl: 'hospital',
  clinik: 'clinic',
  clinc: 'clinic',
  pharmcy: 'pharmacy',
  farmacy: 'pharmacy',
  phamacy: 'pharmacy',
  chemst: 'chemist',
  labratory: 'laboratory',
  laboratoy: 'laboratory',
  diagnostc: 'diagnostic',
  apointment: 'appointment',
  appoinment: 'appointment',
  treatmnt: 'treatment',
  tretment: 'treatment',
  checkup: 'check-up',
  emerency: 'emergency',
  emegency: 'emergency',
  emergncy: 'emergency',
  results: 'results',
  resut: 'result',
  resuts: 'results',

  // Time & everyday words (never altering numeric durations)
  yestaday: 'yesterday',
  yestrday: 'yesterday',
  yesterdy: 'yesterday',
  yestday: 'yesterday',
  ystday: 'yesterday',
  tomoro: 'tomorrow',
  tommorow: 'tomorrow',
  tomorow: 'tomorrow',
  tomorrw: 'tomorrow',
  tody: 'today',
  todai: 'today',
  mornin: 'morning',
  morng: 'morning',
  mornig: 'morning',
  evning: 'evening',
  evenin: 'evening',
  afternon: 'afternoon',
  nigt: 'night',
  tonite: 'tonight',
  tonigt: 'tonight',
  yestarnight: 'last night',
  sinse: 'since',
  sins: 'since',
  befor: 'before',
  aftr: 'after',
  alwayz: 'always',
  somtimes: 'sometimes',
  sometmes: 'sometimes',
  usualy: 'usually',
  realy: 'really',
  verry: 'very',
  becos: 'because',
  becuz: 'because',
  becuse: 'because',
  beacuse: 'because',
  bcos: 'because',
  recieve: 'receive',
  beleive: 'believe',
  felling: 'feeling',
  feelin: 'feeling',
  feling: 'feeling',
  feelng: 'feeling',
  havin: 'having',
  havng: 'having',
  taiking: 'taking',
  takng: 'taking',
  geting: 'getting',
  gettin: 'getting',
  startd: 'started',
  statred: 'started',
  stoped: 'stopped',
  woried: 'worried',
  worying: 'worrying',
  seirous: 'serious',
  serius: 'serious',
  advise: 'advice',
  shoud: 'should',
  shold: 'should',
  wold: 'would',
  coud: 'could',
  whch: 'which',
  wht: 'what',
  whn: 'when',
  wher: 'where',
  thnk: 'think',
  thinks: 'thinks',
  teh: 'the',
  hte: 'the',
  adn: 'and',
  taht: 'that',
  wiht: 'with',
  whit: 'with',
  fomr: 'from',
  hav: 'have',
  hve: 'have',
  abotu: 'about',
  abot: 'about',
  beter: 'better',
  wors: 'worse',
  worsenng: 'worsening',
  littl: 'little',
  smal: 'small',
  probem: 'problem',
  problm: 'problem',
  probelm: 'problem',
  helpp: 'help',
  pleas: 'please',
  plase: 'please',
  thnaks: 'thanks',
  thaks: 'thanks',
  diffrent: 'different',
  differnt: 'different',
  posible: 'possible',
  possble: 'possible',
  availble: 'available',
  importnt: 'important',
  understnd: 'understand',
  explian: 'explain',
  expalin: 'explain',
  remeber: 'remember',
  remmber: 'remember',
  recommand: 'recommend',
  recomend: 'recommend',
  enogh: 'enough',
  enouf: 'enough',
  arround: 'around',
  trough: 'through',
  throgh: 'through',
  alredy: 'already',
  alrady: 'already',
  stil: 'still',
  stll: 'still',
  noice: 'noise',
  exersice: 'exercise',
  excercise: 'exercise',
  brekfast: 'breakfast',
  dinneer: 'dinner',
  sleeep: 'sleep',
  slept: 'slept',
  slep: 'sleep',
  drunk: 'drunk',
  drik: 'drink',
  watr: 'water',
  wter: 'water',
  foood: 'food',
  helth: 'health',
  healt: 'health',
  boddy: 'body',
  sholder: 'shoulder',
  shouder: 'shoulder',
  ankel: 'ankle',
  fingar: 'finger',
  fingr: 'finger',
  knne: 'knee',
  nekk: 'neck',
  ches: 'chest',
  skin: 'skin',
  rsh: 'rash',
  tongue: 'tongue',
  tounge: 'tongue',
  jiont: 'joint',
  musle: 'muscle',
  muscel: 'muscle',
};

const CONTRACTION_CORRECTIONS: Readonly<Record<string, string>> = {
  im: "I'm",
  ive: "I've",
  ill: "I'll",
  dont: "don't",
  cant: "can't",
  wont: "won't",
  didnt: "didn't",
  doesnt: "doesn't",
  isnt: "isn't",
  arent: "aren't",
  wasnt: "wasn't",
  werent: "weren't",
  havent: "haven't",
  hasnt: "hasn't",
  hadnt: "hadn't",
  wouldnt: "wouldn't",
  couldnt: "couldn't",
  shouldnt: "shouldn't",
  whats: "what's",
  thats: "that's",
  heres: "here's",
  theres: "there's",
  youre: "you're",
  theyre: "they're",
};

/**
 * Nigerian English / Pidgin expressions and authentic vocabulary that must
 * never be rewritten or treated as spelling errors.
 */
const NIGERIAN_PIDGIN_MARKERS = new Set([
  'abeg',
  'dey',
  'wetin',
  'wahala',
  'pikin',
  'sabi',
  'vex',
  'sef',
  'sha',
  'abi',
  'jare',
  'oga',
  'omo',
  'palava',
  'waka',
  'gbege',
  'na',
  'dis',
  'dat',
  'dem',
  'am',
  'una',
]);

/**
 * Protected medication names, clinical acronyms, severity terms, and
 * Nigerian English medical/everyday words that must never be modified.
 */
const PROTECTED_WORDS = new Set([
  // Common medications & Nigerian brands
  'paracetamol', 'acetaminophen', 'ibuprofen', 'aspirin', 'amoxicillin',
  'ampiclox', 'augmentin', 'flagyl', 'metronidazole', 'artemether',
  'lumefantrine', 'coartem', 'lonart', 'artesunate', 'chloroquine',
  'amodiaquine', 'fansidar', 'quinine', 'ciprofloxacin', 'cipro',
  'azithromycin', 'cefuroxime', 'ceftriaxone', 'doxycycline', 'erythromycin',
  'cotrimoxazole', 'septrin', 'gentamicin', 'omeprazole', 'pantoprazole',
  'ranitidine', 'gaviscon', 'losartan', 'amlodipine', 'lisinopril',
  'nifedipine', 'atenolol', 'propranolol', 'furosemide', 'metformin',
  'insulin', 'salbutamol', 'ventolin', 'prednisolone', 'dexamethasone',
  'diclofenac', 'piroxicam', 'tramadol', 'codeine', 'warfarin',
  'loratadine', 'cetirizine', 'piriton', 'chlorpheniramine', 'albendazole',
  'mebendazole', 'fluconazole', 'nystatin', 'clotrimazole', 'acyclovir',
  'loperamide', 'imodium', 'buscopan', 'hyoscine', 'panadol', 'alabukun',
  'postinor', 'levonorgestrel', 'misoprostol', 'mifepristone', 'simvastatin',
  'atorvastatin', 'ors', 'zinc', 'ferrous', 'folic', 'vitamin',
  // Medical units / vitals / acronyms
  'mg', 'mcg', 'ml', 'iu', 'kg', 'g', 'l', 'mmhg', 'bpm', 'bmi', 'bp',
  'cbc', 'wbc', 'rbc', 'pcv', 'esr', 'ecg', 'ekg', 'mri', 'ct', 'hiv',
  'aids', 'sti', 'std', 'uti', 'pcos', 'ent', 'tb', 'who', 'nhs', 'fda',
  'nafdac', 'lga', 'fct', 'otc', 'er', 'icu', 'iv',
  // Severity & duration words
  'mild', 'moderate', 'severe', 'sharp', 'dull', 'constant', 'intermittent',
  'sudden', 'gradual', 'slight', 'extreme', 'heavy', 'light', 'high', 'low',
  // Authentic Nigerian English & Pidgin terms
  'abeg', 'wahala', 'pikin', 'belle', 'dey', 'wetin', 'vex', 'sabi', 'oga',
  'madam', 'sha', 'sef', 'abi', 'jare', 'palava', 'chop', 'waka', 'gbege',
  'catarrh', 'purging', 'stooling', 'whitlow', 'apollo', 'jedi', 'boil',
  'pile', 'ulcer', 'agbo', 'zobo', 'garri', 'eba', 'amala', 'akamu', 'pap',
  'egusi', 'ogbono', 'ewedu', 'okro', 'suya', 'kilishi', 'akara', 'omo',
  'bros', 'egbon', 'aburo', 'okada', 'keke', 'danfo', 'naira', 'una',
  // Nigerian places / regions
  'nigeria', 'delta', 'okpe', 'orerokpe', 'osubi', 'adeje', 'warri', 'asaba',
  'effurun', 'uvwie', 'sapele', 'ughelli', 'agbor', 'ozoro', 'oleh', 'kwale',
  'obiaruku', 'abraka', 'udu', 'patani', 'bomadi', 'burutu', 'koko', 'isoko',
  'urhobo', 'igbo', 'yoruba', 'hausa', 'lagos', 'ikeja', 'lekki', 'ajah',
  'abuja', 'benin', 'ibadan', 'kano', 'enugu', 'kaduna', 'jos', 'awka',
  'onitsha', 'abeokuta', 'ota', 'port', 'harcourt', 'obio', 'akpor',
  // Informal greetings/acknowledgements left alone
  'ok', 'okay', 'pls', 'plz', 'hey', 'hi', 'hello', 'yeah', 'yep', 'nah', 'thanks',
]);

// Words that take "an" when preceded by "a"
const AN_NOUNS = new Set([
  'earache', 'eye', 'infection', 'allergy', 'allergic', 'asthma', 'ulcer',
  'appointment', 'injection', 'hour', 'ache', 'itchy', 'operation',
  'emergency', 'ambulance', 'x-ray', 'antacid', 'antibiotic', 'antiseptic',
  'adult', 'infant', 'irregular', 'extra',
]);

// Countable singular symptoms where "I have <symptom>" naturally takes "a"
const COUNTABLE_SYMPTOMS = [
  'sore throat',
  'stomach ache',
  'chest pain',
  'runny nose',
  'stuffy nose',
  'headache',
  'migraine',
  'fever',
  'cough',
  'cold',
  'rash',
  'boil',
  'toothache',
  'backache',
  'earache',
  'swelling',
  'bruise',
  'cut',
  'burn',
  'missed period',
  'high fever',
  'mild fever',
  'bad cough',
  'dry cough',
  'severe headache',
  'mild headache',
];

function matchCase(source: string, target: string): string {
  if (!source) return target;
  if (source === source.toUpperCase() && source.length > 1) return target.toUpperCase();
  if (source[0] === source[0].toUpperCase() && source[0] !== source[0].toLowerCase()) {
    return target.charAt(0).toUpperCase() + target.slice(1);
  }
  return target;
}

/**
 * Extracts all numeric measurements, dosages, and vital sign patterns so we
 * can guarantee the correction never alters clinically significant numbers.
 */
function extractNumericSafetySignature(text: string): string[] {
  return (text.match(/\d+(?:[.,/]\d+)?\s*(?:mg|mcg|ml|mL|g|kg|iu|IU|°C|°F|mmHg|bpm|%|hr|hrs|hour|hours|day|days|wk|wks|week|weeks|month|months|yr|yrs|year|years|x)?/gi) || [])
    .map((s) => s.toLowerCase().replace(/\s+/g, ''));
}

/**
 * Returns true if the message uses Nigerian Pidgin / West African English
 * grammar where Standard English article/tense rewrites would feel unnatural.
 */
function hasNigerianPidginSyntax(lowerTokens: string[]): boolean {
  let markerCount = 0;
  for (const tok of lowerTokens) {
    if (NIGERIAN_PIDGIN_MARKERS.has(tok)) {
      markerCount += 1;
      if (markerCount >= 1 && (tok === 'dey' || tok === 'wetin' || tok === 'abeg' || tok === 'na' || tok === 'sabi' || tok === 'pikin')) {
        return true;
      }
      if (markerCount >= 2) return true;
    }
  }
  return false;
}

function isProtectedToken(lowerWord: string): boolean {
  if (!lowerWord) return true;
  if (PROTECTED_WORDS.has(lowerWord)) return true;
  // Never alter tokens containing digits (e.g., 500mg, 10ml, 2x, 38.5C)
  if (/\d/.test(lowerWord)) return true;
  return false;
}

/**
 * Analyzes a user chat draft and returns a reviewable correction suggestion,
 * or null if the message is already clear, empty, or requires no changes.
 */
export function analyzeDraftCorrection(rawText: string): TextCorrectionResult | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (trimmed.length < 4) return null;

  const changes: TextCorrectionChange[] = [];
  const lowerTokens = trimmed
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter(Boolean);

  const isPidginOrNaijaSyntax = hasNigerianPidginSyntax(lowerTokens);

  // Skip exact check on single short words like "hi", "hello", "thanks", "ok"
  if (lowerTokens.length === 1) {
    const only = lowerTokens[0];
    if (isProtectedToken(only)) return null;
    if (!SPELLING_CORRECTIONS[only] && !CONTRACTION_CORRECTIONS[only]) return null;
  }

  // Step 1: Word-level high-precision spelling & contraction corrections
  let working = rawText.replace(/\b([A-Za-z']+)\b/g, (match, word: string, offset: number, full: string) => {
    const lower = word.toLowerCase();

    // Preserve protected medications, units, Nigerian English terms, and digits
    if (isProtectedToken(lower)) return match;

    // Don't rewrite "ill" if it means sick ("I feel ill", "very ill", "am ill", "is ill", "was ill")
    if (lower === 'ill') {
      const prevChunk = full.slice(Math.max(0, offset - 20), offset).toLowerCase().trim();
      const isSickContext = /(?:^|\s)(?:feel|feeling|am|is|was|been|being|very|so|quite|got|get|fall|fell|become|look|looks|looks?|severely|mildly|seriously)$/.test(prevChunk);
      if (isSickContext || prevChunk.length > 0) return match;
    }

    // Spelling correction
    const spellingFix = SPELLING_CORRECTIONS[lower];
    if (spellingFix && spellingFix !== lower) {
      const replaced = matchCase(word, spellingFix);
      changes.push({ original: word, replacement: replaced, reason: 'spelling' });
      return replaced;
    }

    // Contraction correction (skip "im" if preceded by non-subject, skip inside Pidgin)
    if (!isPidginOrNaijaSyntax) {
      const contractionFix = CONTRACTION_CORRECTIONS[lower];
      if (contractionFix && contractionFix !== word) {
        changes.push({ original: word, replacement: contractionFix, reason: 'contraction' });
        return contractionFix;
      }
    }

    // Standalone lowercase pronoun "i" -> "I" (only when not part of "i.e." or single-letter typo)
    if (word === 'i') {
      const nextChar = full[offset + 1] || '';
      if (nextChar !== '.' && !isPidginOrNaijaSyntax) {
        changes.push({ original: 'i', replacement: 'I', reason: 'grammar' });
        return 'I';
      }
    }

    return match;
  });

  // Step 2: Collapse accidental repeated adjacent words ("the the" -> "the")
  working = working.replace(/\b([A-Za-z]{2,})\s+\1\b/gi, (match, word: string) => {
    const lower = word.toLowerCase();
    // Preserve intentional Nigerian/informal reduplication ("well well", "small small", "sharp sharp", "quick quick", "now now", "very very")
    if (['well', 'small', 'sharp', 'quick', 'now', 'very', 'really', 'so', 'too', 'no', 'yes', 'ha', 'oh'].includes(lower)) {
      return match;
    }
    if (isProtectedToken(lower)) return match;
    changes.push({ original: match, replacement: word, reason: 'grammar' });
    return word;
  });

  // Step 3: Targeted Standard English symptom grammar (skipped for Nigerian Pidgin syntax)
  if (!isPidginOrNaijaSyntax) {
    // Pattern A: "I have <symptom> since <time>" -> "I have had a <symptom> since <time>"
    // Example: "I have headache since yesterday." -> "I have had a headache since yesterday."
    const sincePattern = new RegExp(
      `\\b(I)\\s+have\\s+(${COUNTABLE_SYMPTOMS.join('|')})\\s+(since)\\b`,
      'gi'
    );
    working = working.replace(sincePattern, (match, _pron: string, symptom: string, sinceWord: string) => {
      const article = AN_NOUNS.has(symptom.toLowerCase().split(' ')[0]) ? 'an' : 'a';
      const replacement = `I have had ${article} ${symptom} ${sinceWord}`;
      changes.push({ original: match, replacement, reason: 'grammar' });
      return replacement;
    });

    // Pattern B: "I have <countable symptom>" (without article/modifier) -> "I have a <symptom>"
    // Only applies when not already rewritten by Pattern A and not followed by "since"
    const missingArticlePattern = new RegExp(
      `\\b(I)\\s+have\\s+(?!a\\b|an\\b|the\\b|had\\b|my\\b|no\\b|some\\b)(${COUNTABLE_SYMPTOMS.join('|')})\\b(?!\\s+since\\b)`,
      'gi'
    );
    working = working.replace(missingArticlePattern, (match, _pron: string, symptom: string) => {
      // Skip pluralized phrases or if symptom already begins with mild/severe handled above
      if (symptom.toLowerCase().endsWith('s')) return match;
      const article = AN_NOUNS.has(symptom.toLowerCase().split(' ')[0]) ? 'an' : 'a';
      const replacement = `I have ${article} ${symptom}`;
      changes.push({ original: match, replacement, reason: 'grammar' });
      return replacement;
    });

    // Pattern C: "a <vowel-sound medical noun>" -> "an <noun>"
    working = working.replace(/\b(a)\s+([a-z-]+)\b/gi, (match, art: string, nextWord: string) => {
      if (!AN_NOUNS.has(nextWord.toLowerCase())) return match;
      const newArt = art === 'A' ? 'An' : 'an';
      const replacement = `${newArt} ${nextWord}`;
      changes.push({ original: match, replacement, reason: 'grammar' });
      return replacement;
    });
  }

  // Step 4: Clean accidental extra spaces before punctuation (only if other changes or glaring issue)
  const beforeSpacing = working;
  working = working.replace(/\s+([,.;?!])/g, '$1').replace(/([ \t]){2,}/g, ' ');
  if (working !== beforeSpacing) {
    changes.push({ original: beforeSpacing.trim(), replacement: working.trim(), reason: 'punctuation' });
  }

  // Step 5: Capitalize first letter ONLY if another substantive fix was already made
  if (changes.length > 0 && /^[a-z]/.test(working.trimStart())) {
    const leadingWs = working.match(/^\s*/)?.[0] || '';
    const rest = working.slice(leadingWs.length);
    if (rest.length > 0) {
      working = leadingWs + rest.charAt(0).toUpperCase() + rest.slice(1);
    }
  }

  // Trim identical leading/trailing whitespace comparison
  if (working.trim() === rawText.trim() || changes.length === 0) {
    return null;
  }

  // Hard medical safety invariant: numeric/dosage/unit tokens MUST remain 100% identical
  const origNums = extractNumericSafetySignature(rawText);
  const nextNums = extractNumericSafetySignature(working);
  if (origNums.length !== nextNums.length || origNums.some((val, i) => val !== nextNums[i])) {
    return null;
  }

  const hasSpelling = changes.some((c) => c.reason === 'spelling');
  const hasGrammar = changes.some((c) => c.reason === 'grammar' || c.reason === 'contraction');
  const summary =
    hasSpelling && hasGrammar
      ? 'Spelling & grammar suggestion'
      : hasSpelling
        ? 'Spelling suggestion'
        : hasGrammar
          ? 'Grammar suggestion'
          : 'Formatting suggestion';

  return {
    originalText: rawText,
    correctedText: working,
    changes,
    summary,
  };
}
