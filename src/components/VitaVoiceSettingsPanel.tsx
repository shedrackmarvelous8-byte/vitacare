import { useEffect, useState } from 'react';
import { RotateCcw, Square, Volume2 } from 'lucide-react';
import {
  DEFAULT_VITA_VOICE_PREFS,
  VITA_SPEED_PRESETS,
  ttsManager,
  type RankedVoiceOption,
  type TtsPlaybackSnapshot,
  type VitaVoicePreferences,
} from '../utils/speech';

interface VitaVoiceSettingsPanelProps {
  compact?: boolean;
}

export function VitaVoiceSettingsPanel({ compact = false }: VitaVoiceSettingsPanelProps) {
  const [prefs, setPrefs] = useState<VitaVoicePreferences>(() => ttsManager.getPreferences());
  const [voices, setVoices] = useState<RankedVoiceOption[]>(() => ttsManager.getAvailableVoices());
  const [snapshot, setSnapshot] = useState<TtsPlaybackSnapshot>(() => ttsManager.getSnapshot());
  const [supported, setSupported] = useState<boolean>(() => ttsManager.isSupported());

  useEffect(() => {
    const refresh = () => {
      setSupported(ttsManager.isSupported());
      setVoices(ttsManager.refreshVoices());
    };

    const unsubscribe = ttsManager.subscribe((next) => {
      setSnapshot(next);
      setSupported(ttsManager.isSupported());
    });

    refresh();
    window.addEventListener('vitecareTtsEvent', refresh);
    window.addEventListener('vitecareNativeReady', refresh);

    const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (synth && typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', refresh);
    }

    return () => {
      unsubscribe();
      window.removeEventListener('vitecareTtsEvent', refresh);
      window.removeEventListener('vitecareNativeReady', refresh);
      if (synth && typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', refresh);
      }
    };
  }, []);

  const isTesting = snapshot.activeId === 'vita-voice-test' && snapshot.status !== 'idle';
  const topAutoVoice = voices[0] || null;
  const maleVoiceCount = voices.filter((v) => v.isLikelyMale).length;

  const handleVoiceChange = (nextURI: string) => {
    const updated = ttsManager.updatePreferences({
      voiceURI: nextURI === 'auto' ? null : nextURI,
    });
    setPrefs(updated);
    if (isTesting) {
      ttsManager.testVoice();
    }
  };

  const handleSpeedChange = (nextRate: number) => {
    const updated = ttsManager.updatePreferences({ rate: nextRate });
    setPrefs(updated);
    if (isTesting) {
      ttsManager.testVoice();
    }
  };

  const handleToggleTest = () => {
    if (isTesting) {
      ttsManager.stop();
    } else {
      ttsManager.testVoice();
    }
  };

  const handleReset = () => {
    const updated = ttsManager.resetPreferences();
    setPrefs(updated);
    if (isTesting) {
      ttsManager.stop();
    }
  };

  const hasSavedVoiceMismatch =
    prefs.voiceURI !== null &&
    voices.length > 0 &&
    !voices.some((v) => v.voice.voiceURI === prefs.voiceURI);

  return (
    <div className={compact ? 'space-y-4' : 'space-y-4'}>
      {!supported && (
        <div className="rounded-2xl bg-[#FBE8E8] border border-[#EDC6C2] px-3.5 py-2.5 text-[13px] text-[#68251C]">
          Voice playback is not supported on this browser or device. Text responses remain fully available.
        </div>
      )}

      {/* Preferred Voice */}
      <div className="space-y-1.5">
        <label
          htmlFor={compact ? 'vita-voice-select-modal' : 'vita-voice-select'}
          className="block text-[14px] font-semibold text-[#2A1F1D]"
        >
          Preferred Voice
        </label>
        <select
          id={compact ? 'vita-voice-select-modal' : 'vita-voice-select'}
          value={hasSavedVoiceMismatch ? 'auto' : prefs.voiceURI || 'auto'}
          onChange={(e) => handleVoiceChange(e.target.value)}
          disabled={!supported}
          className="w-full min-h-[44px] rounded-xl bg-white border border-[#E5D5CD] px-3 py-2 text-[14px] text-[#2A1F1D] focus:outline-none focus:ring-2 focus:ring-[#C44736] disabled:opacity-60"
        >
          <option value="auto">
            {topAutoVoice
              ? `Recommended Calm Male — ${topAutoVoice.label}`
              : 'Recommended Calm Male (Auto)'}
          </option>
          {voices.map((item) => (
            <option key={item.voice.voiceURI} value={item.voice.voiceURI}>
              {item.label}
            </option>
          ))}
        </select>
        {maleVoiceCount === 0 && voices.length > 0 && (
          <p className="text-[12px] text-[#7D6B67]">
            No dedicated male voice was reported by this device; Vita gently lowers pitch and volume on the smoothest English voice available.
          </p>
        )}
        {hasSavedVoiceMismatch && (
          <p className="text-[12px] text-[#7D6B67]">
            Your previously saved voice isn&apos;t installed on this device, so Vita switched safely to the best available calm voice.
          </p>
        )}
      </div>

      {/* Speaking Speed */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-semibold text-[#2A1F1D]">Speaking Speed</span>
          <span className="text-[12px] font-medium text-[#7D6B67]">
            {VITA_SPEED_PRESETS.find((p) => Math.abs(p.value - prefs.rate) < 0.03)?.label ||
              `${prefs.rate.toFixed(2)}x`}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {VITA_SPEED_PRESETS.map((preset) => {
            const active = Math.abs(prefs.rate - preset.value) < 0.03;
            return (
              <button
                key={preset.value}
                type="button"
                disabled={!supported}
                onClick={() => handleSpeedChange(preset.value)}
                className={`text-left rounded-xl px-3 py-2 border transition-colors ${
                  active
                    ? 'bg-[#FCE9D9] border-[#C44736] text-[#2A1F1D]'
                    : 'bg-white border-[#EFE1DA] text-[#5C4B47] hover:bg-[#FFF3EC]'
                }`}
              >
                <span className="block text-[13px] font-semibold">{preset.label}</span>
                <span className="block text-[11px] text-[#7D6B67]">{preset.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Test Voice & Reset */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        <button
          type="button"
          disabled={!supported}
          onClick={handleToggleTest}
          className={`min-h-[42px] px-4 rounded-xl text-[14px] font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50 ${
            isTesting
              ? 'bg-[#2A1F1D] text-white hover:bg-[#3F302D]'
              : 'bg-[#C44736] hover:bg-[#AD3B2B] text-white'
          }`}
        >
          {isTesting ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span>Stop Test</span>
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4" aria-hidden="true" />
              <span>Test Voice</span>
            </>
          )}
        </button>

        {(prefs.voiceURI !== null || Math.abs(prefs.rate - DEFAULT_VITA_VOICE_PREFS.rate) > 0.02) && (
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[42px] px-3.5 rounded-xl bg-white hover:bg-[#FCE9D9]/60 border border-[#E5D5CD] text-[#5C4B47] text-[13px] font-medium inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Default</span>
          </button>
        )}
      </div>

      {snapshot.error && snapshot.activeId === 'vita-voice-test' && (
        <p role="alert" className="text-[12px] text-[#8E2416]">
          {snapshot.error}
        </p>
      )}

      <p className="text-[12px] text-[#7D6B67] leading-relaxed">
        Vita speaks softly with natural pauses between sentences and respects your phone or computer&apos;s media volume.
      </p>
    </div>
  );
}
