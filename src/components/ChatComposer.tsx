import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  FileText,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  RefreshCw,
  Send,
  Settings,
  SpellCheck2,
  X,
} from 'lucide-react';
import type { AssistantAttachment } from '../types/vitecare';
import { getNativeBridge } from '../config/api';
import {
  getNativeMicrophonePermissionState,
  hasNativeMicBridge,
  openNativeAppSettings,
} from '../services/nativeDevice';
import {
  analyzeDraftCorrection,
  type TextCorrectionResult,
} from '../utils/textCorrection';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionErrorEventLike {
  error?: string;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface ChatComposerProps {
  draftText: string;
  onChangeDraft: (val: string) => void;
  attachments: AssistantAttachment[];
  onRemoveAttachment: (id: string) => void;
  onPickFile: (file: File, kind: 'image' | 'document' | 'audio') => void;
  onSend: () => void;
  sending: boolean;
  uploadingFile: boolean;
  transcribingAudio: boolean;
  voiceLang: 'en-NG' | 'en-US';
  errorText: string;
  onClearError: () => void;
  disabled?: boolean;
}

export function ChatComposer({
  draftText,
  onChangeDraft,
  attachments,
  onRemoveAttachment,
  onPickFile,
  onSend,
  sending,
  uploadingFile,
  transcribingAudio,
  voiceLang,
  errorText,
  onClearError,
  disabled = false,
}: ChatComposerProps) {
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceAction, setVoiceAction] = useState<'none' | 'retry' | 'settings'>('none');
  const [showMicRationale, setShowMicRationale] = useState(false);
  const [correction, setCorrection] = useState<TextCorrectionResult | null>(null);
  const [dismissedForText, setDismissedForText] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const draftTextRef = useRef(draftText);
  draftTextRef.current = draftText;

  // Auto-grow textarea height smoothly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draftText]);

  // Fast, local-only debounced spelling & grammar detection (zero API calls per keystroke)
  useEffect(() => {
    const text = draftText;
    if (!text.trim() || disabled || sending) {
      setCorrection(null);
      return;
    }
    if (dismissedForText && text === dismissedForText) {
      setCorrection(null);
      return;
    }
    const timer = window.setTimeout(() => {
      const next = analyzeDraftCorrection(text);
      if (next && next.correctedText.trim() !== text.trim()) {
        setCorrection(next);
      } else {
        setCorrection(null);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draftText, dismissedForText, disabled, sending]);

  const handleAcceptCorrection = () => {
    if (!correction) return;
    const updated = correction.correctedText;
    setDismissedForText(updated);
    setCorrection(null);
    onChangeDraft(updated);
    textareaRef.current?.focus();
  };

  const handleKeepOriginal = () => {
    setDismissedForText(draftText);
    setCorrection(null);
    textareaRef.current?.focus();
  };

  const handleSendOriginal = () => {
    setDismissedForText(draftText);
    setCorrection(null);
    if (!sending && !uploadingFile && !transcribingAudio && !disabled && draftText.trim().length > 0) {
      onSend();
    }
  };

  // Close attachment menu when clicking outside
  useEffect(() => {
    if (!showAttachMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setShowAttachMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showAttachMenu]);

  // Listen for native Android speech recognition & permission events
  useEffect(() => {
    const onNativeSpeech = (event: CustomEvent<{
      status?: string;
      transcript?: string;
      errorCode?: string;
      errorMessage?: string;
    }>) => {
      const d = event.detail;
      if (!d?.status) return;
      if (d.status === 'listening') {
        setVoiceListening(true);
        setVoiceNotice('');
        setVoiceAction('none');
      } else if (d.status === 'result') {
        const spoken = (d.transcript || '').trim();
        if (spoken) {
          const base = draftTextRef.current;
          onChangeDraft(base ? `${base.trim()} ${spoken}` : spoken);
          textareaRef.current?.focus();
        }
      } else if (d.status === 'end') {
        setVoiceListening(false);
      } else if (d.status === 'error') {
        setVoiceListening(false);
        const code = d.errorCode || '';
        setVoiceNotice(
          d.errorMessage ||
            'Voice dictation could not complete. Tap Retry or type your message.'
        );
        if (code === 'permanently_denied') {
          setVoiceAction('settings');
        } else if (code === 'permission_denied' || code === 'no-speech' || code === 'busy') {
          setVoiceAction('retry');
        } else {
          setVoiceAction('none');
        }
      }
    };

    const onNativeMicPerm = (event: CustomEvent<{ state?: string; granted?: boolean }>) => {
      const d = event.detail;
      if (!d) return;
      if (d.granted) {
        setVoiceNotice('');
        setVoiceAction('none');
      } else if (d.state === 'permanently_denied') {
        setVoiceNotice(
          'Microphone permission is permanently denied on this device. Open App Settings to allow Microphone access, or keep typing your message.'
        );
        setVoiceAction('settings');
      }
    };

    window.addEventListener('vitecareSpeechResult', onNativeSpeech as EventListener);
    window.addEventListener('vitecareMicPermission', onNativeMicPerm as EventListener);
    return () => {
      window.removeEventListener('vitecareSpeechResult', onNativeSpeech as EventListener);
      window.removeEventListener('vitecareMicPermission', onNativeMicPerm as EventListener);
      try {
        recognitionRef.current?.stop();
        getNativeBridge()?.stopSpeechRecognition?.();
      } catch {
        // Ignore teardown error
      }
    };
  }, [onChangeDraft]);

  const startBrowserSpeechRecognition = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceNotice(
        'Voice-to-text is not supported in this browser. You can attach an audio clip or type instead.'
      );
      setVoiceAction('none');
      return;
    }

    setVoiceNotice('');
    setVoiceAction('none');
    try {
      const recognition = new SpeechRec();
      recognition.lang = voiceLang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const spoken = event.results?.[0]?.[0]?.transcript?.trim() || '';
        if (spoken) {
          const base = draftTextRef.current;
          onChangeDraft(base ? `${base.trim()} ${spoken}` : spoken);
          textareaRef.current?.focus();
        }
      };
      recognition.onerror = (event) => {
        setVoiceListening(false);
        const code = event?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setVoiceNotice(
            'Microphone access was denied. Enable microphone permission in your browser settings or type your message.'
          );
          setVoiceAction('retry');
        } else if (code === 'no-speech') {
          setVoiceNotice('No speech was detected. Tap the microphone and try speaking again.');
          setVoiceAction('retry');
        } else if (code === 'language-not-supported' && voiceLang === 'en-NG') {
          setVoiceNotice('Nigerian English dictation is unavailable here. Switch Voice Language to en-US in the menu.');
          setVoiceAction('none');
        } else {
          setVoiceNotice('Voice dictation could not complete. Please type your message or attach an audio clip.');
          setVoiceAction('retry');
        }
      };
      recognition.onend = () => {
        setVoiceListening(false);
      };
      recognitionRef.current = recognition;
      setVoiceListening(true);
      recognition.start();
    } catch {
      setVoiceListening(false);
      setVoiceNotice('Unable to start microphone dictation in this browser.');
      setVoiceAction('retry');
    }
  };

  const beginVoiceInput = () => {
    setShowMicRationale(false);
    setVoiceNotice('');
    setVoiceAction('none');

    if (hasNativeMicBridge()) {
      const bridge = getNativeBridge();
      if (bridge?.startSpeechRecognition) {
        setVoiceListening(true);
        bridge.startSpeechRecognition(voiceLang);
        return;
      }
    }

    startBrowserSpeechRecognition();
  };

  const handleVoiceToggle = () => {
    if (voiceListening) {
      if (hasNativeMicBridge()) {
        getNativeBridge()?.stopSpeechRecognition?.();
      }
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop error
      }
      setVoiceListening(false);
      return;
    }

    if (hasNativeMicBridge()) {
      const permState = getNativeMicrophonePermissionState();
      if (permState === 'granted') {
        beginVoiceInput();
        return;
      }
      if (permState === 'permanently_denied') {
        setVoiceNotice(
          'Microphone permission is permanently denied. Open Android App Settings to allow Microphone access, or keep typing your message.'
        );
        setVoiceAction('settings');
        return;
      }
      // Show clear rationale before triggering the Android runtime permission prompt
      setShowMicRationale(true);
      return;
    }

    startBrowserSpeechRecognition();
  };

  const handleFileSelected = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'document' | 'audio'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setShowAttachMenu(false);
    if (!file) return;
    onClearError();
    setVoiceNotice('');
    onPickFile(file, kind);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && !uploadingFile && !transcribingAudio && !disabled) {
        onSend();
      }
    }
  };

  const isBusy = sending || uploadingFile || transcribingAudio;
  const canSend =
    !isBusy && !disabled && (draftText.trim().length > 0 || attachments.length > 0);

  return (
    <div className="shrink-0 bg-[#FFF9F6] border-t border-[#EFE1DA] px-3 sm:px-4 pt-2 pb-2.5">
      <div className="max-w-3xl mx-auto space-y-1.5">
        {/* Upload / Transcription progress */}
        {(uploadingFile || transcribingAudio) && (
          <div className="flex items-center gap-2 text-[12px] text-[#5C4B47] bg-[#FCE9D9]/60 px-3 py-1.5 rounded-xl">
            <Loader2 className="w-3.5 h-3.5 text-[#C44736] animate-spin" aria-hidden="true" />
            <span>
              {transcribingAudio
                ? 'Transcribing audio clip for review before sending…'
                : 'Uploading file securely…'}
            </span>
          </div>
        )}

        {/* Attachment previews */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex items-center gap-1.5 bg-white border border-[#EFE1DA] px-2.5 py-1 rounded-xl text-[12px] text-[#2A1F1D]"
              >
                {att.kind === 'image' ? (
                  <ImagePlus className="w-3.5 h-3.5 text-[#C44736]" aria-hidden="true" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-[#C44736]" aria-hidden="true" />
                )}
                <span className="truncate max-w-[150px]">{att.name}</span>
                <span className="text-[#8E7C77]">({att.sizeLabel})</span>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="text-[#7D6B67] hover:text-[#C44736]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Voice notice with retry / Android App Settings action */}
        {voiceNotice && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px] text-[#5C4B47] bg-[#F7EEDC] border border-[#EAE0CC] px-3 py-2 rounded-xl">
            <span className="leading-snug">{voiceNotice}</span>
            <div className="flex items-center gap-2 shrink-0">
              {voiceAction === 'settings' && (
                <button
                  type="button"
                  onClick={() => openNativeAppSettings()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C44736] hover:bg-[#AD3B2B] text-white font-semibold"
                >
                  <Settings className="w-3 h-3" aria-hidden="true" />
                  <span>Open App Settings</span>
                </button>
              )}
              {voiceAction === 'retry' && (
                <button
                  type="button"
                  onClick={beginVoiceInput}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FCE9D9] hover:bg-[#F5DBC4] text-[#2A1F1D] font-semibold"
                >
                  <RefreshCw className="w-3 h-3 text-[#C44736]" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setVoiceNotice('');
                  setVoiceAction('none');
                }}
                aria-label="Dismiss notice"
                className="text-[#7D6B67] hover:text-[#2A1F1D] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Clear microphone permission rationale before native runtime prompt */}
        {showMicRationale && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-[#FFF9F6] rounded-3xl border border-[#EFE1DA] max-w-sm w-full p-5 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-[#FBE8E8] text-[#C44736] flex items-center justify-center">
                    <Mic className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <h3 className="text-[17px] font-bold text-[#2A1F1D]">Microphone Access</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close microphone notice"
                  onClick={() => setShowMicRationale(false)}
                  className="w-8 h-8 rounded-full bg-[#FCE9D9] flex items-center justify-center text-[#2A1F1D]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[14px] text-[#5C4B47] leading-relaxed">
                Vitecare uses your microphone only while you dictate a health question so it can convert your voice to text. You can always type instead without granting microphone access.
              </p>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={beginVoiceInput}
                  className="w-full min-h-[44px] rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold"
                >
                  Allow Microphone &amp; Speak
                </button>
                <button
                  type="button"
                  onClick={() => setShowMicRationale(false)}
                  className="w-full min-h-[42px] rounded-xl bg-[#FCE9D9] hover:bg-[#F5DBC4] text-[#2A1F1D] text-[14px] font-semibold"
                >
                  Type Message Instead
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Error banner */}
        {errorText && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 text-[12px] font-medium text-[#8E2416] bg-[#FBE8E8] border border-[#EDC6C2] px-3 py-1.5 rounded-xl"
          >
            <span>{errorText}</span>
            <button
              type="button"
              onClick={onClearError}
              aria-label="Dismiss error"
              className="text-[#8E2416] hover:text-[#5C2620] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Local spelling & grammar suggestion card (never silently modifies message) */}
        {correction && !sending && !disabled && (
          <div
            role="region"
            aria-label="Suggested text correction"
            className="bg-[#FFFDF9] border border-[#E5D5CD] rounded-2xl px-3 py-2.5 space-y-2 shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8A4A36]">
                <SpellCheck2 className="w-3.5 h-3.5 text-[#C44736] shrink-0" aria-hidden="true" />
                <span>{correction.summary}</span>
              </div>
              <button
                type="button"
                onClick={handleKeepOriginal}
                aria-label="Dismiss correction suggestion"
                className="text-[#7D6B67] hover:text-[#2A1F1D] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[13px] leading-snug text-[#2A1F1D] break-words">
              {correction.correctedText}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleAcceptCorrection}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[12px] font-semibold transition-colors"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Accept correction</span>
              </button>
              <button
                type="button"
                onClick={handleKeepOriginal}
                className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[#FCE9D9] hover:bg-[#F5DBC4] text-[#2A1F1D] text-[12px] font-semibold transition-colors"
              >
                Keep original
              </button>
              <button
                type="button"
                onClick={handleSendOriginal}
                className="inline-flex items-center px-2 py-1.5 rounded-lg text-[#6E5D59] hover:text-[#2A1F1D] hover:bg-[#F6ECE6] text-[12px] font-medium transition-colors"
              >
                Send original
              </button>
            </div>
          </div>
        )}

        {/* Input row */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) onSend();
          }}
          className="flex items-end gap-2"
        >
          <div
            ref={attachMenuRef}
            className="relative flex-1 bg-white border border-[#E5D5CD] rounded-2xl px-2 py-1.5 flex items-end gap-1 focus-within:ring-2 focus-within:ring-[#C44736]/70 focus-within:border-[#C44736]"
          >
            {/* Hidden file pickers */}
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleFileSelected(e, 'image')}
            />
            <input
              ref={docInputRef}
              type="file"
              accept=".pdf,.txt,application/pdf,text/plain"
              className="hidden"
              onChange={(e) => handleFileSelected(e, 'document')}
            />
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/mp3,audio/mpeg,audio/wav,audio/webm,audio/ogg,audio/mp4,audio/m4a,.mp3,.wav,.m4a,.ogg,.webm"
              className="hidden"
              onChange={(e) => handleFileSelected(e, 'audio')}
            />

            {/* Attach button + popover */}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setShowAttachMenu((v) => !v)}
              aria-label="Attach file"
              title="Attach photo, lab report, or audio"
              className="w-9 h-9 rounded-xl text-[#6E5D59] hover:text-[#C44736] hover:bg-[#FCE9D9]/50 disabled:opacity-50 flex items-center justify-center shrink-0 transition-colors"
            >
              <Paperclip className="w-[19px] h-[19px]" />
            </button>

            {showAttachMenu && (
              <div className="absolute left-0 bottom-12 w-56 bg-white rounded-2xl border border-[#EFE1DA] shadow-lg py-1.5 z-40 text-[13px] text-[#2A1F1D]">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#FCE9D9]/50 flex items-center gap-2.5 font-medium"
                >
                  <ImagePlus className="w-4 h-4 text-[#C44736]" />
                  <span>Photo or report image</span>
                </button>
                <button
                  type="button"
                  onClick={() => docInputRef.current?.click()}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#FCE9D9]/50 flex items-center gap-2.5 font-medium"
                >
                  <FileText className="w-4 h-4 text-[#C44736]" />
                  <span>Lab report (PDF / TXT)</span>
                </button>
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#FCE9D9]/50 flex items-center gap-2.5 font-medium"
                >
                  <AudioLines className="w-4 h-4 text-[#C44736]" />
                  <span>Audio note (transcribe)</span>
                </button>
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={1}
              value={draftText}
              onChange={(e) => onChangeDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Describe how you're feeling..."
              aria-label="Message Vitecare"
              className="flex-1 bg-transparent border-none text-[15px] leading-snug text-[#2A1F1D] placeholder:text-[#8E7C77] resize-none focus:outline-none py-2 max-h-32"
            />

            <button
              type="button"
              onClick={handleVoiceToggle}
              aria-label={voiceListening ? 'Stop voice dictation' : 'Start voice dictation'}
              title={voiceListening ? 'Stop listening' : `Voice-to-text (${voiceLang})`}
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                voiceListening
                  ? 'bg-[#C44736] text-white'
                  : 'text-[#6E5D59] hover:text-[#C44736] hover:bg-[#FCE9D9]/50'
              }`}
            >
              {voiceListening ? (
                <MicOff className="w-[19px] h-[19px]" />
              ) : (
                <Mic className="w-[19px] h-[19px]" />
              )}
            </button>
          </div>

          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send message"
            className="w-11 h-11 rounded-2xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            {sending ? (
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-5 h-5" aria-hidden="true" />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
