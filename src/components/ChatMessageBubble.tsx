import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  HeartPulse,
  Image as ImageIcon,
  Mic,
  Pause,
  Pill,
  Play,
  RefreshCw,
  Square,
  Stethoscope,
  Volume2,
} from 'lucide-react';
import type { AssistantMessage } from '../types/vitecare';
import { VITA_SPEED_PRESETS, ttsManager, type TtsPlaybackSnapshot } from '../utils/speech';

interface ChatMessageBubbleProps {
  message: AssistantMessage;
  onCopy: (text: string, id: string) => void;
  copiedId: string | null;
  onRetry?: (msg: AssistantMessage) => void;
  onStartCheckIn?: () => void;
  onQuickReply?: (text: string) => void;
}

const SOURCE_BADGE_LABELS: Record<string, string> = {
  openfda: 'OpenFDA',
  who: 'WHO',
  nhs: 'NHS',
};

export function ChatMessageBubble({
  message,
  onCopy,
  copiedId,
  onRetry,
  onStartCheckIn,
  onQuickReply,
}: ChatMessageBubbleProps) {
  const [showDrugDetails, setShowDrugDetails] = useState(false);
  const [snapshot, setSnapshot] = useState<TtsPlaybackSnapshot>(() => ttsManager.getSnapshot());
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => ttsManager.getPreferences().rate);
  const [ttsError, setTtsError] = useState<string | null>(null);

  useEffect(() => {
    return ttsManager.subscribe((next) => {
      setSnapshot(next);
      if (next.activeId === message.id && next.error) {
        setTtsError(next.error);
      }
    });
  }, [message.id]);

  const isThisActive = snapshot.activeId === message.id;
  const isSpeaking = isThisActive && snapshot.status === 'playing';
  const isPaused = isThisActive && snapshot.status === 'paused';

  const handleToggleSpeech = () => {
    setTtsError(null);
    if (isSpeaking) {
      ttsManager.pause();
    } else if (isPaused) {
      ttsManager.resume();
    } else {
      const currentRate = ttsManager.getPreferences().rate;
      setPlaybackSpeed(currentRate);
      ttsManager.play(message.content, {
        id: message.id,
        rate: currentRate,
        onError: (msg) => setTtsError(msg),
      });
    }
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setPlaybackSpeed(nextSpeed);
    ttsManager.updatePreferences({ rate: nextSpeed });
    if (isThisActive && (isSpeaking || isPaused)) {
      ttsManager.play(message.content, {
        id: message.id,
        rate: nextSpeed,
        onError: (msg) => setTtsError(msg),
      });
    }
  };

  const handleStopSpeech = () => {
    ttsManager.stop();
  };

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] sm:max-w-[74%] space-y-1">
          <div
            className={`rounded-2xl rounded-br-md px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap border ${
              message.status === 'error'
                ? 'bg-[#FBE8E8] border-[#E8B7B2] text-[#5C2620]'
                : 'bg-[#FCE9D9] border-[#EED3BC] text-[#2A1F1D]'
            }`}
          >
            <p>{message.content}</p>
            {message.attachments && message.attachments.length > 0 && (
              <div className="pt-2 flex flex-wrap gap-1.5">
                {message.attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 text-[12px] text-[#4A3A36] bg-[#FFF9F6] px-2.5 py-1 rounded-lg border border-[#EED3BC]"
                  >
                    {att.kind === 'image' ? (
                      <ImageIcon className="w-3.5 h-3.5 text-[#C44736]" aria-hidden="true" />
                    ) : att.kind === 'audio' ? (
                      <Mic className="w-3.5 h-3.5 text-[#C44736]" aria-hidden="true" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[#C44736]" aria-hidden="true" />
                    )}
                    <span className="truncate max-w-[160px]">{att.name}</span>
                    <span className="text-[#7D6B67]">({att.sizeLabel})</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 px-1 text-[11px] text-[#7D6B67]">
            {message.status === 'error' ? (
              <span className="text-[#B33524] font-medium">
                {message.errorText || 'Failed to send'}
              </span>
            ) : (
              <span>{message.timestamp}</span>
            )}
            {message.status === 'error' && onRetry && (
              <button
                type="button"
                onClick={() => onRetry(message)}
                className="inline-flex items-center gap-1 text-[#C44736] hover:text-[#9E3526] font-semibold"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isEmergency =
    message.urgencyLevel === 'emergency' || message.messageType === 'emergency';
  const med = message.medicineInfo;
  const isCopied = copiedId === message.id;

  const isStreaming = message.status === 'streaming';

  return (
    <div className="flex justify-start items-start gap-2.5 sm:gap-3">
      <div
        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
          isEmergency
            ? 'bg-[#B33524] text-white'
            : 'bg-[#FBE8E8] text-[#C44736] border border-[#F0D5D1]'
        }`}
        aria-hidden="true"
      >
        {isEmergency ? (
          <AlertTriangle className="w-4 h-4" />
        ) : (
          <HeartPulse className="w-4 h-4" />
        )}
      </div>

      <div className="min-w-0 flex-1 max-w-[92%] sm:max-w-[82%] space-y-2.5">
        {/* Emergency warning banner always rendered first and never collapsed */}
        {isEmergency && (
          <div
            role="alert"
            className="rounded-xl bg-[#B33524] text-white px-3.5 py-2.5 text-[13px] sm:text-[14px] font-semibold flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Emergency Warning: Seek immediate in-person emergency care or call your local
              emergency number (112 / 767 in Nigeria) right away.
            </span>
          </div>
        )}

        {/* Natural conversational prose — no giant bordered card */}
        <div className="text-[15px] leading-[1.6] text-[#2A1F1D] space-y-2.5 whitespace-pre-wrap">
          {(message.content ? message.content.split(/\n{2,}/) : ['']).map((para, idx, arr) => (
            <p key={idx}>
              {para.trim()}
              {isStreaming && idx === arr.length - 1 && (
                <span
                  aria-hidden="true"
                  className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#C44736]/80 rounded-xs animate-pulse"
                />
              )}
            </p>
          ))}
        </div>

        {/* Always-visible safety warning (never hidden inside expandable details) */}
        {message.safetyWarning && (
          <div
            role="alert"
            className="rounded-xl bg-[#FBE8E8] border border-[#EDC6C2] px-3.5 py-2.5 flex items-start gap-2 text-[13px] text-[#68251C]"
          >
            <AlertTriangle className="w-4 h-4 text-[#B33524] shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              <strong className="font-semibold">When to seek urgent care:</strong>{' '}
              {message.safetyWarning}
            </p>
          </div>
        )}

        {/* Structured recommendations (clean subtle cream tint) */}
        {message.recommendations && message.recommendations.length > 0 && (
          <div className="rounded-xl bg-[#F7EEDC]/70 border border-[#EAE0CC] px-3.5 py-2.5 space-y-1">
            <p className="text-[13px] font-semibold text-[#2A1F1D]">Practical next steps</p>
            <ul className="space-y-1 text-[14px] text-[#4A3A36] list-disc pl-4">
              {message.recommendations.map((rec, i) => (
                <li key={i}>{rec}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Structured OpenFDA Medicine Info Card */}
        {med && (
          <div className="rounded-xl bg-white border border-[#EFE1DA] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-[#FCE9D9] text-[#C44736] flex items-center justify-center shrink-0">
                  <Pill className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-[#2A1F1D] truncate capitalize">
                    {med.genericNames[0] || med.query}
                  </p>
                  {med.brandNames.length > 0 && (
                    <p className="text-[12px] text-[#7D6B67] truncate">
                      Brands: {med.brandNames.slice(0, 4).join(', ')}
                    </p>
                  )}
                </div>
              </div>
              {med.activeRecallsCount > 0 && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#FBE8E8] text-[#9E3526] shrink-0">
                  {med.activeRecallsCount} US recall{med.activeRecallsCount === 1 ? '' : 's'}
                </span>
              )}
            </div>

            <p className="text-[#4A3A36] leading-relaxed">
              <strong className="text-[#2A1F1D]">Common uses:</strong>{' '}
              {med.indicationsAndUsage.slice(0, 240)}
              {med.indicationsAndUsage.length > 240 ? '…' : ''}
            </p>

            {med.activeIngredients && med.activeIngredients.length > 0 && (
              <p className="text-[#4A3A36]">
                <strong className="text-[#2A1F1D]">Active ingredients:</strong>{' '}
                {med.activeIngredients.join(', ')}
              </p>
            )}

            <button
              type="button"
              onClick={() => setShowDrugDetails((v) => !v)}
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#C44736] hover:text-[#9E3526]"
            >
              <span>{showDrugDetails ? 'Hide label details' : 'Show warnings, reactions & dosage forms'}</span>
              {showDrugDetails ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            {showDrugDetails && (
              <div className="pt-2 border-t border-[#F2E5DE] space-y-2 text-[#4A3A36]">
                {med.dosageForms && med.dosageForms.length > 0 && (
                  <p>
                    <strong className="text-[#2A1F1D]">Dosage forms:</strong>{' '}
                    {med.dosageForms.join(', ')}
                  </p>
                )}
                <p>
                  <strong className="text-[#2A1F1D]">Warnings:</strong> {med.warnings}
                </p>
                {med.contraindications && (
                  <p>
                    <strong className="text-[#2A1F1D]">Contraindications:</strong>{' '}
                    {med.contraindications}
                  </p>
                )}
                {med.commonReportedReactions.length > 0 && (
                  <p>
                    <strong className="text-[#2A1F1D]">Common reported reactions (US FAERS):</strong>{' '}
                    {med.commonReportedReactions.join(', ')}
                  </p>
                )}
                {med.recentRecallReason && (
                  <p className="text-[#8E2416]">
                    <strong>Recent US recall note:</strong> {med.recentRecallReason}
                  </p>
                )}
              </div>
            )}

            {med.regulatoryNote && (
              <p className="text-[11px] text-[#7D6B67] pt-1 border-t border-[#F2E5DE]">
                {med.regulatoryNote}
              </p>
            )}
          </div>
        )}

        {/* Optional clarifying follow-up questions as quick tappable prompts */}
        {message.followUpQuestions && message.followUpQuestions.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            <p className="text-[12px] font-medium text-[#7D6B67]">Helpful to know next:</p>
            <div className="flex flex-wrap gap-1.5">
              {message.followUpQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onQuickReply?.(q)}
                  className="text-left text-[13px] text-[#4A3A36] hover:text-[#C44736] bg-white hover:bg-[#FCE9D9]/50 border border-[#EFE1DA] rounded-xl px-3 py-1.5 transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Optional guided check-in invite */}
        {message.suggestGuidedCheckIn && onStartCheckIn && (
          <button
            type="button"
            onClick={onStartCheckIn}
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#C44736] hover:text-[#9E3526] bg-[#FCE9D9]/60 hover:bg-[#FCE9D9] border border-[#EED3BC] rounded-xl px-3 py-1.5 transition-colors"
          >
            <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Start a guided symptom check-in</span>
          </button>
        )}

        {/* Source citations from live medical APIs */}
        {message.sources && message.sources.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] font-medium text-[#7D6B67]">Sources:</span>
            {message.sources.map((src, idx) =>
              src.url ? (
                <a
                  key={`${src.source}-${idx}`}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] text-[#5C4B47] hover:text-[#C44736] bg-white border border-[#EFE1DA] rounded-lg px-2 py-0.5"
                >
                  <span className="font-semibold">{SOURCE_BADGE_LABELS[src.source] || src.source}</span>
                  <span className="truncate max-w-[160px]">{src.title.replace(/^(OpenFDA Drug Label:|NHS:|WHO Global Health Observatory:)\s*/i, '')}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                </a>
              ) : (
                <span
                  key={`${src.source}-${idx}`}
                  className="inline-flex items-center gap-1 text-[12px] text-[#5C4B47] bg-white border border-[#EFE1DA] rounded-lg px-2 py-0.5"
                >
                  {src.title}
                </span>
              )
            )}
          </div>
        )}

        {/* Subtle message meta actions (hidden while streaming to prevent flicker) */}
        {!isStreaming && (
        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[#8E7C77] pt-0.5">
          <span>{message.timestamp}</span>

          {/* Calm Vita Voice TTS Player Controls */}
          <button
            type="button"
            onClick={handleToggleSpeech}
            aria-label={
              isSpeaking
                ? 'Pause Vita voice'
                : isPaused
                  ? 'Resume Vita voice'
                  : 'Listen to Vita calmly'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors ${
              isSpeaking || isPaused
                ? 'bg-[#FCE9D9] text-[#9B2F21] border-[#D99E8E] font-medium'
                : 'bg-white text-[#5C4B47] border-[#EFE1DA] hover:bg-[#FCE9D9]/50'
            }`}
            title={
              isSpeaking
                ? 'Pause reading'
                : isPaused
                  ? 'Resume reading'
                  : 'Listen with Vita calm voice'
            }
          >
            {isSpeaking ? (
              <Pause className="w-3 h-3" aria-hidden="true" />
            ) : isPaused ? (
              <Play className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isSpeaking ? 'Pause' : isPaused ? 'Resume' : 'Listen'}</span>
          </button>

          {(isSpeaking || isPaused) && (
            <button
              type="button"
              onClick={handleStopSpeech}
              aria-label="Stop reading"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white text-[#5C4B47] border border-[#EFE1DA] hover:bg-[#FBE8E8] hover:text-[#9B2F21] transition-colors"
              title="Stop reading"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>Stop</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onCopy(message.content, message.id)}
            className="inline-flex items-center gap-1 hover:text-[#2A1F1D] transition-colors"
          >
            {isCopied ? (
              <>
                <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                <span className="text-emerald-700 font-medium">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>

          <select
            value={playbackSpeed}
            onChange={(e) => handleSpeedChange(parseFloat(e.target.value))}
            aria-label="Vita speaking speed"
            className="bg-white text-[11px] text-[#5C4B47] border border-[#EFE1DA] rounded-md px-1.5 py-0.5 focus:outline-none focus:ring-1 focus:ring-[#C44736]"
            title="Speaking Speed"
          >
            {VITA_SPEED_PRESETS.map((preset) => (
              <option key={preset.value} value={preset.value}>
                {preset.value.toFixed(preset.value === 1 ? 1 : 2)}x
              </option>
            ))}
          </select>

          {message.usedContextLabels && message.usedContextLabels.length > 0 && (
            <span className="text-[#8E7C77] truncate max-w-[240px]">
              Context used: {message.usedContextLabels.join(', ')}
            </span>
          )}
        </div>
        )}
        {ttsError && (
          <p role="alert" className="text-[11px] text-[#8E2416]">
            {ttsError}
          </p>
        )}
      </div>
    </div>
  );
}
