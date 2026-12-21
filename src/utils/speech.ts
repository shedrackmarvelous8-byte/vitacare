export interface VitaVoicePreferences {
  /** Saved SpeechSynthesisVoice.voiceURI, or null for automatic calm male selection */
  voiceURI: string | null;
  /** Speaking speed multiplier (default 0.90 — relaxed, gentle, unhurried) */
  rate: number;
  /** Natural warm pitch (default 0.94 — slightly warm male tone, never artificially deep) */
  pitch: number;
  /** Comfortable conversational volume (default 0.78 — never harsh or shouting) */
  volume: number;
}

export interface SpeechChunk {
  text: string;
  /** Natural pause after this chunk in milliseconds */
  pauseAfterMs: number;
}

export interface TtsPlaybackSnapshot {
  activeId: string | null;
  status: 'idle' | 'playing' | 'paused';
  activeVoiceName: string | null;
  activeVoiceLang: string | null;
  error: string | null;
}

export interface RankedVoiceOption {
  voice: SpeechSynthesisVoice;
  score: number;
  isLikelyMale: boolean;
  isHighQuality: boolean;
  label: string;
}

export interface SpeedPreset {
  value: number;
  label: string;
  hint: string;
}

export const VITA_SPEED_PRESETS: SpeedPreset[] = [
  { value: 0.8, label: 'Slow & Gentle', hint: 'Extra calm and easy to follow' },
  { value: 0.9, label: 'Relaxed (Default)', hint: 'Warm, unhurried pace' },
  { value: 1.0, label: 'Natural', hint: 'Steady everyday rhythm' },
  { value: 1.12, label: 'Slightly Faster', hint: 'Clear and concise' },
];

export const VITA_VOICE_SAMPLE_TEXT =
  "Hello, I'm Vita, your Vitecare health companion. Take a slow breath — I'm right here to walk through your health questions gently, clearly, and at your own pace.";

export const DEFAULT_VITA_VOICE_PREFS: VitaVoicePreferences = {
  voiceURI: null,
  rate: 0.9,
  pitch: 0.94,
  volume: 0.78,
};

const STORAGE_KEY = 'vitecare_vita_voice_prefs_v1';

// Known warm, calm, gentle male voice identifiers across Android, iOS, macOS, Windows, and Chrome
const PREFERRED_CALM_MALE_NAMES = [
  'google uk english male',
  'microsoft ryan',
  'microsoft andrew',
  'microsoft brian',
  'microsoft guy',
  'microsoft davis',
  'microsoft george',
  'microsoft christopher',
  'microsoft eric',
  'microsoft steffan',
  'microsoft roger',
  'daniel',
  'oliver',
  'arthur',
  'alfie',
  'thomas',
  'matthew',
  'ryan',
  'andrew',
  'brian',
  'george',
  'david',
  'mark',
  'nathan',
  'aaron',
  'evan',
  'rishi',
  'gordon',
  'lee',
  'russell',
  'joey',
  'justin',
  'liam',
  'luke',
  'noah',
  'sam',
  'alex',
  'jacob',
  'logan',
  'owen',
  'henry',
  'charles',
  'edward',
  'james',
  'william',
  'benjamin',
  'nicholas',
  'peter',
  'paul',
  'michael',
  'richard',
  'stephen',
  'simon',
  'male',
];

// Android / Google TTS voice ID suffixes known to be male vs female
const ANDROID_MALE_VOICE_CODES = [
  'en-gb-x-gbb',
  'en-gb-x-gbd',
  'en-gb-x-rjs',
  'en-us-x-tpd',
  'en-us-x-iom',
  'en-au-x-aub',
  'en-au-x-aud',
  'en-in-x-ahp',
  'en-in-x-end',
];

const ANDROID_FEMALE_VOICE_CODES = [
  'en-gb-x-gba',
  'en-gb-x-gbc',
  'en-gb-x-fis',
  'en-us-x-iob',
  'en-us-x-iog',
  'en-us-x-iol',
  'en-us-x-tpc',
  'en-us-x-tpf',
  'en-us-x-sfg',
  'en-au-x-aua',
  'en-au-x-auc',
];

// Names to strongly avoid because they are female, novelty, robotic, or harsh
const FEMALE_VOICE_NAMES = [
  'female',
  'woman',
  'girl',
  'google uk english female',
  'google us english',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'fiona',
  'serena',
  'martha',
  'kate',
  'libby',
  'sonia',
  'aria',
  'jenny',
  'emma',
  'ava',
  'zoe',
  'allison',
  'susan',
  'zira',
  'hazel',
  'heera',
  'catherine',
  'anna',
  'linda',
  'sarah',
  'laura',
  'claire',
  'emily',
  'rachel',
  'jessica',
  'ashley',
  'megan',
  'natasha',
  'veena',
  'lekha',
  'melina',
  'kathy',
  'princess',
  'vicki',
  'joanna',
  'salli',
  'kimberly',
  'kendra',
  'ivy',
];

const HARSH_OR_NOVELTY_KEYWORDS = [
  'espeak',
  'compact',
  'eloquence',
  'novelty',
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'deranged',
  'good news',
  'hysterical',
  'jester',
  'organ',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
  'junior',
  'ralph',
  'fred',
];

const HIGH_QUALITY_KEYWORDS = [
  'natural',
  'neural',
  'online',
  'enhanced',
  'premium',
  'wavenet',
  'studio',
  'network',
];

const PRESERVED_ACRONYMS = new Set([
  'WHO',
  'NHS',
  'FDA',
  'HIV',
  'AIDS',
  'STI',
  'STD',
  'PCOS',
  'UTI',
  'BMI',
  'ECG',
  'EKG',
  'MRI',
  'DNA',
  'RNA',
  'CBC',
  'WBC',
  'RBC',
  'BP',
  'IV',
  'ER',
  'OTC',
  'LGA',
  'FCT',
  'CPR',
  'ORS',
  'RSV',
  'HPV',
  'TB',
  'GI',
  'ENT',
  'ICU',
  'COVID',
  'NAFDAC',
]);

interface AndroidTtsBridge {
  isAvailable?: () => boolean;
  speak?: (text: string, rate: number, pitch: number, volume: number, voiceName: string) => void;
  pause?: () => void;
  resume?: () => void;
  stop?: () => void;
  getVoices?: () => string;
  getVoicesJson?: () => string;
}

declare global {
  interface Window {
    VitecareAndroidTTS?: AndroidTtsBridge;
    AndroidTTS?: AndroidTtsBridge;
  }
}

export function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return DEFAULT_VITA_VOICE_PREFS.rate;
  return Math.max(0.7, Math.min(1.25, Number(rate.toFixed(2))));
}

export function clampPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return DEFAULT_VITA_VOICE_PREFS.pitch;
  return Math.max(0.82, Math.min(1.06, Number(pitch.toFixed(2))));
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return DEFAULT_VITA_VOICE_PREFS.volume;
  return Math.max(0.4, Math.min(0.9, Number(volume.toFixed(2))));
}

function matchesWholeWord(haystack: string, needle: string): boolean {
  if (needle.includes(' ')) {
    return haystack.includes(needle);
  }
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i').test(haystack);
}

/**
 * Scores a SpeechSynthesisVoice on how well it matches Vita's target personality:
 * a calm, warm, clear, gentle male healthcare companion voice.
 */
export function scoreMaleVoice(voice: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'voiceURI' | 'localService'>): {
  score: number;
  isLikelyMale: boolean;
  isHighQuality: boolean;
} {
  const nameLower = (voice.name || '').toLowerCase();
  const uriLower = (voice.voiceURI || '').toLowerCase();
  const langLower = (voice.lang || '').toLowerCase();
  const combined = `${nameLower} ${uriLower}`;

  let score = 0;
  let isLikelyMale = false;
  let isHighQuality = false;

  // Strongly prefer English voices
  if (langLower === 'en-gb') score += 45;
  else if (langLower === 'en-us') score += 40;
  else if (langLower === 'en-ie' || langLower === 'en-ca' || langLower === 'en-au' || langLower === 'en-nz') score += 35;
  else if (langLower === 'en-ng' || langLower === 'en-za' || langLower === 'en-in') score += 32;
  else if (langLower.startsWith('en')) score += 25;
  else score -= 180;

  // Penalize harsh/robotic/novelty engines heavily
  for (const bad of HARSH_OR_NOVELTY_KEYWORDS) {
    if (combined.includes(bad)) {
      score -= 140;
      break;
    }
  }

  // Reward high-quality natural/neural/enhanced voices
  for (const hq of HIGH_QUALITY_KEYWORDS) {
    if (combined.includes(hq)) {
      score += 55;
      isHighQuality = true;
      break;
    }
  }

  // Reward explicit Android/Google male voice codes
  for (const code of ANDROID_MALE_VOICE_CODES) {
    if (combined.includes(code)) {
      score += 95;
      isLikelyMale = true;
      break;
    }
  }

  // Penalize explicit Android/Google female voice codes
  for (const code of ANDROID_FEMALE_VOICE_CODES) {
    if (combined.includes(code)) {
      score -= 90;
      break;
    }
  }

  // Check explicit known calm male names
  let matchedMaleNameIndex = -1;
  for (let i = 0; i < PREFERRED_CALM_MALE_NAMES.length; i++) {
    const maleName = PREFERRED_CALM_MALE_NAMES[i];
    if (matchesWholeWord(nameLower, maleName)) {
      matchedMaleNameIndex = i;
      break;
    }
  }

  // Check explicit female names (avoid misclassifying "google us english" as neutral)
  const isKnownFemale = FEMALE_VOICE_NAMES.some((f) =>
    f.includes(' ') ? nameLower.includes(f) : matchesWholeWord(nameLower, f)
  );

  if (matchedMaleNameIndex !== -1 && !isKnownFemale) {
    isLikelyMale = true;
    // Earlier names in list get a gentle priority boost (e.g., Google UK Male, Microsoft Ryan/Andrew/Brian, Daniel, Oliver)
    const priorityBoost = Math.max(20, 60 - Math.min(matchedMaleNameIndex, 40));
    score += 75 + priorityBoost;
  } else if (isKnownFemale) {
    score -= 95;
    isLikelyMale = false;
  }

  // Slight bonus for gentle, warm well-known voices specifically praised for calm delivery
  if (
    nameLower.includes('google uk english male') ||
    nameLower.includes('daniel') ||
    nameLower.includes('oliver') ||
    nameLower.includes('arthur') ||
    nameLower.includes('microsoft ryan') ||
    nameLower.includes('microsoft andrew') ||
    nameLower.includes('microsoft brian') ||
    nameLower.includes('microsoft guy')
  ) {
    score += 35;
  }

  return { score, isLikelyMale, isHighQuality };
}

export function rankVoicesForVita(voices: SpeechSynthesisVoice[]): RankedVoiceOption[] {
  const seen = new Set<string>();
  const options: RankedVoiceOption[] = [];

  for (const voice of voices) {
    const key = voice.voiceURI || `${voice.name}::${voice.lang}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const { score, isLikelyMale, isHighQuality } = scoreMaleVoice(voice);
    // Keep English voices (or all voices if none are English)
    const isEnglish = (voice.lang || '').toLowerCase().startsWith('en');
    if (!isEnglish && voices.some((v) => (v.lang || '').toLowerCase().startsWith('en'))) {
      continue;
    }

    const tags: string[] = [];
    if (isLikelyMale) tags.push('Male');
    if (isHighQuality) tags.push('Natural');
    const cleanName = voice.name
      .replace(/^Microsoft\s+/i, '')
      .replace(/\s+Online\s+\(Natural\)\s*-\s*/i, ' — ')
      .replace(/\s*\(Enhanced\)/i, '')
      .replace(/\s*\(Premium\)/i, '')
      .trim();

    options.push({
      voice,
      score,
      isLikelyMale,
      isHighQuality,
      label: tags.length > 0 ? `${cleanName} (${voice.lang} · ${tags.join(', ')})` : `${cleanName} (${voice.lang})`,
    });
  }

  return options.sort((a, b) => b.score - a.score);
}

/**
 * Cleans markdown, URLs, emojis, harsh punctuation, and medical abbreviations
 * so speech sounds calm, clear, warm, and natural — never shouting or robotic.
 */
export function formatTextForSpeech(rawText: string): string {
  if (!rawText) return '';

  let text = rawText
    // Convert markdown links [label](url) to just label
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    // Remove raw URLs
    .replace(/https?:\/\/\S+/g, '')
    // Remove bold/italic/code/header markers
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_`~#]+/g, '')
    // Remove blockquotes
    .replace(/^\s*>\s?/gm, '')
    // Convert bullet symbols to sentence-friendly pauses
    .replace(/^\s*[-•*]\s+/gm, '')
    // Convert numbered list prefixes nicely ("1. " -> "")
    .replace(/^\s*\d+[.)]\s+/gm, '')
    // Remove emojis and miscellaneous pictographs that TTS reads aloud awkwardly
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    // Calm down harsh exclamation marks so Vita never shouts
    .replace(/!+/g, '.')
    // Smooth out multiple dots or dashes
    .replace(/\.{2,}/g, '.')
    .replace(/\s+[—–-]+\s+/g, ', ')
    // Remove parenthetical empty leftovers
    .replace(/\(\s*\)/g, '');

  // Expand common medical units & abbreviations gently
  text = text
    .replace(/\be\.g\.,?\s*/gi, 'for example, ')
    .replace(/\bi\.e\.,?\s*/gi, 'that is, ')
    .replace(/\bapprox\.\s*/gi, 'approximately ')
    .replace(/\bDr\.\s+/g, 'Doctor ')
    .replace(/\bvs\.?\s+/gi, 'versus ')
    .replace(/\bmg\/dL\b/gi, 'milligrams per deciliter')
    .replace(/\bmmol\/L\b/gi, 'millimoles per liter')
    .replace(/\bmmHg\b/g, 'millimeters of mercury')
    .replace(/\bbpm\b/gi, 'beats per minute')
    .replace(/°C\b/g, ' degrees Celsius')
    .replace(/°F\b/g, ' degrees Fahrenheit')
    .replace(/\b(\d+)\s*mg\b/gi, '$1 milligrams')
    .replace(/\b(\d+)\s*mcg\b/gi, '$1 micrograms')
    .replace(/\b(\d+)\s*mL\b/g, '$1 milliliters')
    .replace(/\b(\d+)\s*tbsp\b/gi, '$1 tablespoon')
    .replace(/\b(\d+)\s*tsp\b/gi, '$1 teaspoon')
    .replace(/\b(\d+)-(\d+)\b/g, '$1 to $2')
    .replace(/\//g, ' or ');

  // Soften ALL-CAPS shouting words while preserving recognized medical acronyms
  text = text.replace(/\b[A-Z]{3,}\b/g, (word) => {
    if (PRESERVED_ACRONYMS.has(word)) return word;
    return word.toLowerCase();
  });

  // Ensure paragraph breaks survive as double newlines; tidy spaces within lines
  return text
    .split(/\n{2,}/)
    .map((para) =>
      para
        .replace(/\n/g, '. ')
        .replace(/\s*\.\s*\./g, '.')
        .replace(/\s+,/g, ',')
        .replace(/[ \t]+/g, ' ')
        .trim()
    )
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Splits cleaned speech text into natural sentence/paragraph chunks
 * with gentle breathing pauses so long responses never cut off on Chrome/Android.
 */
export function splitIntoSpeechChunks(rawText: string, maxChunkLength = 220): SpeechChunk[] {
  const cleaned = formatTextForSpeech(rawText);
  if (!cleaned) return [];

  const paragraphs = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: SpeechChunk[] = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const paragraph = paragraphs[pIdx];
    const isLastParagraph = pIdx === paragraphs.length - 1;

    // Split on sentence boundaries while keeping punctuation
    const sentences = paragraph
      .split(/(?<=[.?;:])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
      const sentence = sentences[sIdx];
      const isLastSentenceInPara = sIdx === sentences.length - 1;

      if (sentence.length <= maxChunkLength) {
        chunks.push({
          text: sentence,
          pauseAfterMs: isLastParagraph && isLastSentenceInPara ? 0 : isLastSentenceInPara ? 520 : 260,
        });
      } else {
        // Sub-split very long sentences gently at commas or spaces
        const parts = sentence.split(/(?<=,)\s+/).map((part) => part.trim()).filter(Boolean);
        let buffer = '';
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const isFinalPart = i === parts.length - 1;
          if ((buffer + ' ' + part).trim().length <= maxChunkLength) {
            buffer = (buffer ? `${buffer} ${part}` : part).trim();
          } else {
            if (buffer) {
              chunks.push({ text: buffer, pauseAfterMs: 180 });
              buffer = '';
            }
            if (part.length <= maxChunkLength) {
              buffer = part;
            } else {
              // Hard word boundary wrap for unpunctuated long strings
              const words = part.split(/\s+/);
              for (const w of words) {
                if ((buffer + ' ' + w).trim().length <= maxChunkLength) {
                  buffer = (buffer ? `${buffer} ${w}` : w).trim();
                } else {
                  if (buffer) chunks.push({ text: buffer, pauseAfterMs: 150 });
                  buffer = w;
                }
              }
            }
          }
          if (isFinalPart && buffer) {
            chunks.push({
              text: buffer,
              pauseAfterMs: isLastParagraph && isLastSentenceInPara ? 0 : isLastSentenceInPara ? 520 : 260,
            });
            buffer = '';
          }
        }
      }
    }
  }

  return chunks;
}

type SnapshotListener = (snapshot: TtsPlaybackSnapshot) => void;

export class TextToSpeechManager {
  private synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private listeners = new Set<SnapshotListener>();
  private prefs: VitaVoicePreferences = { ...DEFAULT_VITA_VOICE_PREFS };
  private cachedVoices: RankedVoiceOption[] = [];
  private activeId: string | null = null;
  private status: 'idle' | 'playing' | 'paused' = 'idle';
  private activeVoiceName: string | null = null;
  private activeVoiceLang: string | null = null;
  private error: string | null = null;

  private chunks: SpeechChunk[] = [];
  private chunkIndex = 0;
  private playSessionId = 0;
  private pauseTimer: ReturnType<typeof setTimeout> | null = null;
  private usingNativeBridge = false;
  private onEndCallback: (() => void) | null = null;
  private onErrorCallback: ((msg: string) => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.loadPreferences();
      this.refreshVoices();
      if (this.synth) {
        if (typeof this.synth.addEventListener === 'function') {
          this.synth.addEventListener('voiceschanged', () => this.refreshVoices());
        } else {
          this.synth.onvoiceschanged = () => this.refreshVoices();
        }
      }
      window.addEventListener('vitecareTtsEvent', this.handleNativeTtsEvent as EventListener);
      window.addEventListener('vitecareNativeReady', () => {
        this.refreshVoices();
        this.emit();
      });
      window.addEventListener('beforeunload', () => this.stop());
      window.addEventListener('pagehide', () => this.stop());
    }
  }

  private handleNativeTtsEvent = (event: CustomEvent<{
    type?: string;
    error?: string;
    utteranceId?: string;
  }>): void => {
    const detail = event?.detail;
    if (!detail?.type) return;
    if (detail.type === 'ready') {
      this.refreshVoices();
      this.emit();
      return;
    }
    if (!this.usingNativeBridge) return;

    if (detail.type === 'start') {
      this.status = 'playing';
      this.error = null;
      this.emit();
    } else if (detail.type === 'paused') {
      this.status = 'paused';
      this.emit();
    } else if (detail.type === 'done') {
      this.usingNativeBridge = false;
      this.finishPlayback();
    } else if (detail.type === 'stopped') {
      // Explicit stop() already resets state synchronously; only clear if initiated externally
      if (this.status !== 'idle') {
        this.usingNativeBridge = false;
        this.status = 'idle';
        this.activeId = null;
        this.emit();
      }
    } else if (detail.type === 'error') {
      this.usingNativeBridge = false;
      const errMsg = detail.error || 'Could not play voice audio on this device.';
      this.status = 'idle';
      this.activeId = null;
      this.error = errMsg;
      const cb = this.onErrorCallback;
      this.onErrorCallback = null;
      this.onEndCallback = null;
      this.emit();
      cb?.(errMsg);
    }
  };

  private getNativeBridge(): AndroidTtsBridge | null {
    if (typeof window === 'undefined') return null;
    const candidate = window.VitecareAndroidTTS?.speak
      ? window.VitecareAndroidTTS
      : window.AndroidTTS?.speak
        ? window.AndroidTTS
        : null;
    if (!candidate) return null;
    if (typeof candidate.isAvailable === 'function') {
      try {
        if (!candidate.isAvailable()) return null;
      } catch {
        return null;
      }
    }
    return candidate;
  }

  private loadPreferences(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<VitaVoicePreferences>;
      this.prefs = {
        voiceURI: typeof parsed.voiceURI === 'string' && parsed.voiceURI.trim() ? parsed.voiceURI : null,
        rate: clampRate(typeof parsed.rate === 'number' ? parsed.rate : DEFAULT_VITA_VOICE_PREFS.rate),
        pitch: clampPitch(typeof parsed.pitch === 'number' ? parsed.pitch : DEFAULT_VITA_VOICE_PREFS.pitch),
        volume: clampVolume(typeof parsed.volume === 'number' ? parsed.volume : DEFAULT_VITA_VOICE_PREFS.volume),
      };
    } catch {
      this.prefs = { ...DEFAULT_VITA_VOICE_PREFS };
    }
  }

  private savePreferences(): void {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.prefs));
      }
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  public getPreferences(): VitaVoicePreferences {
    return { ...this.prefs };
  }

  public updatePreferences(patch: Partial<VitaVoicePreferences>): VitaVoicePreferences {
    this.prefs = {
      voiceURI: patch.voiceURI !== undefined ? (patch.voiceURI || null) : this.prefs.voiceURI,
      rate: patch.rate !== undefined ? clampRate(patch.rate) : this.prefs.rate,
      pitch: patch.pitch !== undefined ? clampPitch(patch.pitch) : this.prefs.pitch,
      volume: patch.volume !== undefined ? clampVolume(patch.volume) : this.prefs.volume,
    };
    this.savePreferences();
    this.emit();
    return this.getPreferences();
  }

  public resetPreferences(): VitaVoicePreferences {
    this.prefs = { ...DEFAULT_VITA_VOICE_PREFS };
    this.savePreferences();
    this.emit();
    return this.getPreferences();
  }

  public refreshVoices(): RankedVoiceOption[] {
    const bridge = this.getNativeBridge();
    if (bridge && (typeof bridge.getVoicesJson === 'function' || typeof bridge.getVoices === 'function')) {
      try {
        const rawJson = bridge.getVoicesJson ? bridge.getVoicesJson() : bridge.getVoices!();
        const parsed = JSON.parse(rawJson || '[]') as Array<{
          name?: string;
          voiceURI?: string;
          lang?: string;
          localService?: boolean;
          default?: boolean;
        }>;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const fakeVoices = parsed
            .filter((v) => v && typeof v.name === 'string')
            .map((v) => ({
              name: v.name!,
              voiceURI: v.voiceURI || v.name!,
              lang: v.lang || 'en-GB',
              localService: Boolean(v.localService),
              default: Boolean(v.default),
            })) as SpeechSynthesisVoice[];
          this.cachedVoices = rankVoicesForVita(fakeVoices);
          return this.cachedVoices;
        }
      } catch {
        // Fall through to browser voices
      }
    }
    if (!this.synth) return [];
    const rawVoices = this.synth.getVoices() || [];
    this.cachedVoices = rankVoicesForVita(rawVoices);
    return this.cachedVoices;
  }

  public getAvailableVoices(): RankedVoiceOption[] {
    if (this.cachedVoices.length === 0) {
      this.refreshVoices();
    }
    return this.cachedVoices;
  }

  public resolveSelectedVoice(): SpeechSynthesisVoice | null {
    const ranked = this.getAvailableVoices();
    if (ranked.length === 0) return null;

    if (this.prefs.voiceURI) {
      const exact = ranked.find((item) => item.voice.voiceURI === this.prefs.voiceURI);
      if (exact) return exact.voice;
    }

    // Automatically select the highest-scoring calm, natural male English voice
    return ranked[0].voice;
  }

  public isSupported(): boolean {
    return Boolean(this.getNativeBridge() || this.synth);
  }

  public getSnapshot(): TtsPlaybackSnapshot {
    return {
      activeId: this.activeId,
      status: this.status,
      activeVoiceName: this.activeVoiceName,
      activeVoiceLang: this.activeVoiceLang,
      error: this.error,
    };
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private clearPauseTimer(): void {
    if (this.pauseTimer !== null) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  public play(
    text: string,
    options?: {
      id?: string;
      rate?: number;
      onEnd?: () => void;
      onError?: (msg: string) => void;
    }
  ): void {
    const playbackId = options?.id || `tts-${Date.now()}`;
    const chunks = splitIntoSpeechChunks(text);

    this.stop();

    if (chunks.length === 0) {
      this.error = 'There is no readable text in this response.';
      this.emit();
      options?.onError?.(this.error);
      return;
    }

    const rate = clampRate(options?.rate ?? this.prefs.rate);
    const pitch = clampPitch(this.prefs.pitch);
    const volume = clampVolume(this.prefs.volume);

    const bridge = this.getNativeBridge();
    if (bridge?.speak) {
      try {
        this.usingNativeBridge = true;
        this.activeId = playbackId;
        this.status = 'playing';
        this.error = null;
        this.onEndCallback = options?.onEnd || null;
        this.onErrorCallback = options?.onError || null;
        const selectedVoice = this.resolveSelectedVoice();
        this.activeVoiceName = selectedVoice?.name || 'Android Device Voice';
        this.activeVoiceLang = selectedVoice?.lang || 'en-GB';
        this.emit();
        bridge.speak(
          chunks.map((c) => c.text).join(' '),
          rate,
          pitch,
          volume,
          this.prefs.voiceURI || ''
        );
        return;
      } catch {
        this.usingNativeBridge = false;
      }
    }

    if (!this.synth) {
      this.error = 'Voice playback is not supported on this device or browser.';
      this.status = 'idle';
      this.activeId = null;
      this.emit();
      options?.onError?.(this.error);
      return;
    }

    this.usingNativeBridge = false;
    this.chunks = chunks;
    this.chunkIndex = 0;
    this.activeId = playbackId;
    this.status = 'playing';
    this.error = null;
    this.onEndCallback = options?.onEnd || null;
    this.onErrorCallback = options?.onError || null;

    const selectedVoice = this.resolveSelectedVoice();
    this.activeVoiceName = selectedVoice?.name || null;
    this.activeVoiceLang = selectedVoice?.lang || 'en-GB';
    this.emit();

    const sessionId = ++this.playSessionId;
    this.speakCurrentChunk(sessionId, rate, pitch, volume, selectedVoice);
  }

  private speakCurrentChunk(
    sessionId: number,
    rate: number,
    pitch: number,
    volume: number,
    selectedVoice: SpeechSynthesisVoice | null
  ): void {
    if (!this.synth || sessionId !== this.playSessionId) return;
    if (this.chunkIndex >= this.chunks.length) {
      this.finishPlayback();
      return;
    }

    const chunk = this.chunks[this.chunkIndex];
    const utterance = new SpeechSynthesisUtterance(chunk.text);

    if (selectedVoice) {
      utterance.voice = selectedVoice;
      utterance.lang = selectedVoice.lang || 'en-GB';
    } else {
      utterance.lang = 'en-GB';
    }

    // Apply Vita's gentle, calm, warm conversational tuning
    utterance.rate = rate;
    utterance.pitch = pitch;
    utterance.volume = volume;

    utterance.onend = () => {
      if (sessionId !== this.playSessionId) return;
      this.chunkIndex += 1;
      if (this.chunkIndex >= this.chunks.length) {
        this.finishPlayback();
        return;
      }
      if (chunk.pauseAfterMs > 0) {
        this.clearPauseTimer();
        this.pauseTimer = setTimeout(() => {
          this.pauseTimer = null;
          if (sessionId === this.playSessionId && this.status === 'playing') {
            this.speakCurrentChunk(sessionId, rate, pitch, volume, selectedVoice);
          }
        }, chunk.pauseAfterMs);
      } else {
        this.speakCurrentChunk(sessionId, rate, pitch, volume, selectedVoice);
      }
    };

    utterance.onerror = (event) => {
      if (sessionId !== this.playSessionId) return;
      // Ignore intentional cancels/interruptions
      if (event.error === 'canceled' || event.error === 'interrupted') return;
      const errMsg = 'Could not play voice audio on this device. Please try another voice in settings.';
      this.clearPauseTimer();
      this.status = 'idle';
      this.activeId = null;
      this.error = errMsg;
      this.emit();
      this.onErrorCallback?.(errMsg);
    };

    this.synth.speak(utterance);
  }

  private finishPlayback(): void {
    this.clearPauseTimer();
    this.status = 'idle';
    this.activeId = null;
    this.chunks = [];
    this.chunkIndex = 0;
    this.error = null;
    const cb = this.onEndCallback;
    this.onEndCallback = null;
    this.onErrorCallback = null;
    this.emit();
    cb?.();
  }

  public pause(): void {
    if (this.status !== 'playing') return;
    if (this.usingNativeBridge) {
      this.getNativeBridge()?.pause?.();
      this.status = 'paused';
      this.emit();
      return;
    }
    this.clearPauseTimer();
    if (this.synth) {
      this.synth.pause();
    }
    this.status = 'paused';
    this.emit();
  }

  public resume(): void {
    if (this.status !== 'paused') return;
    if (this.usingNativeBridge) {
      this.getNativeBridge()?.resume?.();
      this.status = 'playing';
      this.emit();
      return;
    }
    this.status = 'playing';
    this.emit();
    if (this.synth && this.synth.paused) {
      this.synth.resume();
    } else if (this.synth && this.chunkIndex < this.chunks.length && !this.synth.speaking) {
      // Resume smoothly if paused during an inter-sentence natural pause
      const selectedVoice = this.resolveSelectedVoice();
      this.speakCurrentChunk(
        this.playSessionId,
        this.prefs.rate,
        this.prefs.pitch,
        this.prefs.volume,
        selectedVoice
      );
    }
  }

  public stop(): void {
    this.playSessionId += 1;
    this.clearPauseTimer();
    if (this.usingNativeBridge) {
      try {
        this.getNativeBridge()?.stop?.();
      } catch {
        // Ignore bridge stop error
      }
      this.usingNativeBridge = false;
    }
    if (this.synth) {
      try {
        this.synth.cancel();
      } catch {
        // Ignore cancel error
      }
    }
    this.chunks = [];
    this.chunkIndex = 0;
    this.activeId = null;
    this.status = 'idle';
    this.onEndCallback = null;
    this.onErrorCallback = null;
    this.emit();
  }

  public testVoice(sampleText = VITA_VOICE_SAMPLE_TEXT): void {
    this.play(sampleText, { id: 'vita-voice-test' });
  }
}

export const ttsManager = new TextToSpeechManager();
