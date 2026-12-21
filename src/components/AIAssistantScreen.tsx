import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ExternalLink,
  HeartPulse,
  History,
  Loader2,
  LogIn,
  MoreVertical,
  Pill,
  Plus,
  Search,
  Stethoscope,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AssistantAttachment,
  AssistantMessage,
  ConversationThread,
  MedicalDocumentItem,
  OpenFdaDrugReport,
} from '../types/vitecare';
import { vitecareApi } from '../services/apiClient';
import { ttsManager } from '../utils/speech';
import { ChatMessageBubble } from './ChatMessageBubble';
import { GuidedCheckInPanel } from './GuidedCheckInPanel';
import { ChatComposer } from './ChatComposer';
import { VitaVoiceSettingsPanel } from './VitaVoiceSettingsPanel';

interface AIAssistantScreenProps {
  isAuthenticated: boolean;
  sharePersonalHealthContext?: boolean;
  onTogglePersonalHealthContext?: (nextValue: boolean) => Promise<void> | void;
  conversations: ConversationThread[];
  activeThreadId: string;
  prefillPrompt?: string;
  onConsumePrefill?: () => void;
  onSelectThread: (id: string) => void;
  onCreateThread: (categoryLabel: string, title?: string) => Promise<string | void> | string | void;
  onDeleteThread?: (id: string) => Promise<void> | void;
  onSendMessageLive: (
    threadId: string,
    content: string,
    category: string,
    attachments: AssistantAttachment[],
    usePersonalHealthContext?: boolean,
    clientMessageId?: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUploadDocument?: (
    file: File,
    documentType: MedicalDocumentItem['documentType']
  ) => Promise<{ ok: true; document: MedicalDocumentItem } | { ok: false; error: string }>;
  onOpenSignIn?: () => void;
}

const STARTER_PROMPTS = [
  'Hi, how are you?',
  'I have a mild headache today',
  'Tell me about ibuprofen side effects',
  'What can cause persistent fatigue?',
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read audio file.'));
    reader.readAsDataURL(file);
  });
}

function makeClientMessageId(): string {
  return `cm-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function AIAssistantScreen({
  isAuthenticated,
  sharePersonalHealthContext = true,
  onTogglePersonalHealthContext,
  conversations,
  activeThreadId,
  prefillPrompt,
  onConsumePrefill,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  onSendMessageLive,
  onUploadDocument,
  onOpenSignIn,
}: AIAssistantScreenProps) {
  const [selectedCategory, setSelectedCategory] = useState('General Health');
  const [draftText, setDraftText] = useState('');
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [failedMessages, setFailedMessages] = useState<AssistantMessage[]>([]);

  const [showMenu, setShowMenu] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [showCheckInPanel, setShowCheckInPanel] = useState(false);
  const [showMedicineModal, setShowMedicineModal] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);

  const [medQuery, setMedQuery] = useState('');
  const [medLoading, setMedLoading] = useState(false);
  const [medError, setMedError] = useState('');
  const [medResult, setMedResult] = useState<OpenFdaDrugReport | null>(null);

  const [voiceLang, setVoiceLang] = useState<'en-NG' | 'en-US'>('en-NG');
  const [errorText, setErrorText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const pendingSendRef = useRef(false);

  const activeThread =
    conversations.find((c) => c.id === activeThreadId) || conversations[0];

  const savedChatCount = isAuthenticated
    ? conversations.filter((c) => c.messages.length > 0).length
    : 0;

  const displayedMessages = [
    ...(activeThread?.messages || []),
    ...failedMessages.filter((fm) => fm.category === (activeThread?.id || 'default')),
  ];

  const lastDisplayedMsg = displayedMessages[displayedMessages.length - 1];
  const hasStreamingContent = Boolean(
    lastDisplayedMsg?.role === 'assistant' &&
      lastDisplayedMsg.status === 'streaming' &&
      lastDisplayedMsg.content.length > 0
  );
  const lastStreamingLength = hasStreamingContent ? lastDisplayedMsg.content.length : 0;

  // Consume prefill prompt from Home / other tabs
  useEffect(() => {
    if (prefillPrompt) {
      setDraftText(prefillPrompt);
      onConsumePrefill?.();
    }
  }, [prefillPrompt, onConsumePrefill]);

  // Close menu when clicking outside
  useEffect(() => {
    if (!showMenu) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [showMenu]);

  // Track smart scroll position
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom < 120;
    nearBottomRef.current = isNearBottom;
    setShowJumpToLatest(!isNearBottom && el.scrollHeight > el.clientHeight + 80);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    nearBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  // Stop voice playback when leaving the conversation screen or switching threads
  useEffect(() => {
    return () => {
      ttsManager.stop();
    };
  }, []);

  // Only auto-scroll if user was already near bottom (or switching threads)
  useEffect(() => {
    ttsManager.stop();
    scrollToBottom('auto');
  }, [activeThread?.id, scrollToBottom]);

  useEffect(() => {
    if (nearBottomRef.current || sending) {
      scrollToBottom(hasStreamingContent ? 'auto' : 'smooth');
    }
  }, [displayedMessages.length, lastStreamingLength, sending, hasStreamingContent, showCheckInPanel, scrollToBottom]);

  // Keep latest messages visible on Android keyboard resize via visualViewport
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      if (nearBottomRef.current) {
        scrollToBottom('auto');
      }
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, [scrollToBottom]);

  const handlePickFile = async (file: File, kind: 'image' | 'document' | 'audio') => {
    setErrorText('');

    if (kind === 'audio') {
      if (!isAuthenticated) {
        setErrorText('Please sign in to transcribe audio clips with Vitecare AI.');
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        setErrorText('Audio clip exceeds the 10 MB limit. Please upload a shorter recording.');
        return;
      }
      setTranscribingAudio(true);
      try {
        const base64Data = await fileToBase64(file);
        const res = await vitecareApi.transcribeAudio({
          filename: file.name,
          mimeType: file.type || 'audio/mp3',
          base64Data,
        });
        if (!res.ok) {
          const errRes = res as { ok: false; error: string };
          setErrorText(errRes.error);
          return;
        }
        // Place transcribed text in editable composer for review before sending
        setDraftText((prev) => (prev ? `${prev.trim()} ${res.data.transcript}` : res.data.transcript));
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : 'Unable to process audio clip.');
      } finally {
        setTranscribingAudio(false);
      }
      return;
    }

    if (!isAuthenticated || !onUploadDocument) {
      setErrorText('Please sign in to securely upload photos or medical documents for analysis.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setErrorText('Selected file exceeds the 5 MB limit.');
      return;
    }

    const kb = Math.max(1, Math.round(file.size / 1024));
    const sizeLabel = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;

    setUploadingFile(true);
    try {
      const uploaded = await onUploadDocument(
        file,
        kind === 'image' ? 'symptom-photo' : 'lab-report'
      );

      if (!uploaded.ok) {
        const errRes = uploaded as { ok: false; error: string };
        setErrorText(errRes.error);
        return;
      }

      setAttachments((prev) => [
        ...prev,
        {
          id: uploaded.document.id,
          documentId: uploaded.document.id,
          name: uploaded.document.originalName,
          kind,
          sizeLabel,
          mimeType: uploaded.document.mimeType,
        },
      ]);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploadingFile(false);
    }
  };

  const executeSend = async (
    bodyText: string,
    categoryLabel: string,
    attsToSend: AssistantAttachment[],
    existingClientId?: string
  ) => {
    if (pendingSendRef.current || sending) return;
    if (!bodyText.trim() && attsToSend.length === 0) return;

    setErrorText('');
    const finalBody =
      bodyText.trim() || `Attached ${attsToSend.length} file(s) for review.`;

    if (!isAuthenticated) {
      setErrorText(
        'Please sign in to chat with live Vitecare AI. No placeholder replies are shown.'
      );
      return;
    }

    const clientMessageId = existingClientId || makeClientMessageId();
    pendingSendRef.current = true;
    setSending(true);
    nearBottomRef.current = true;

    const isNewComposerSend = !existingClientId && bodyText === draftText;
    let targetThreadId = activeThread?.id;

    try {
      // Ensure we always have a real server-backed conversation ID
      if (!targetThreadId || targetThreadId.startsWith('thread-')) {
        const createdId = await onCreateThread(categoryLabel);
        if (typeof createdId === 'string' && createdId) {
          targetThreadId = createdId;
        } else {
          setErrorText('Could not create a conversation thread. Please try again.');
          return;
        }
      }

      if (isNewComposerSend) {
        setDraftText('');
        setAttachments([]);
      }

      const res = await onSendMessageLive(
        targetThreadId,
        finalBody,
        categoryLabel,
        attsToSend,
        sharePersonalHealthContext,
        clientMessageId
      );

      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        if (isNewComposerSend) {
          setDraftText(bodyText);
          setAttachments(attsToSend);
        }
        const failedEntry: AssistantMessage = {
          id: `failed-${clientMessageId}`,
          role: 'user',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          content: finalBody,
          category: targetThreadId,
          attachments: attsToSend.length > 0 ? attsToSend : undefined,
          clientMessageId,
          status: 'error',
          errorText: errRes.error,
        };
        setFailedMessages((prev) => [
          ...prev.filter((m) => m.clientMessageId !== clientMessageId),
          failedEntry,
        ]);
        setErrorText(errRes.error);
        return;
      }

      setFailedMessages((prev) => prev.filter((m) => m.clientMessageId !== clientMessageId));
      if (!isNewComposerSend) {
        setDraftText('');
        setAttachments([]);
      }
    } catch (err) {
      const errMessage =
        err instanceof Error ? err.message : 'Unable to send message. Please tap Retry.';
      if (isNewComposerSend) {
        setDraftText(bodyText);
        setAttachments(attsToSend);
      }
      if (targetThreadId) {
        const failedEntry: AssistantMessage = {
          id: `failed-${clientMessageId}`,
          role: 'user',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          content: finalBody,
          category: targetThreadId,
          attachments: attsToSend.length > 0 ? attsToSend : undefined,
          clientMessageId,
          status: 'error',
          errorText: errMessage,
        };
        setFailedMessages((prev) => [
          ...prev.filter((m) => m.clientMessageId !== clientMessageId),
          failedEntry,
        ]);
      }
      setErrorText(errMessage);
    } finally {
      setSending(false);
      pendingSendRef.current = false;
    }
  };

  const handleComposerSend = () => {
    void executeSend(draftText, selectedCategory, attachments);
  };

  const handleRetryMessage = (msg: AssistantMessage) => {
    setFailedMessages((prev) => prev.filter((m) => m.id !== msg.id));
    void executeSend(
      msg.content,
      selectedCategory,
      msg.attachments || [],
      msg.clientMessageId
    );
  };

  const handleCheckInSubmit = (summaryText: string, categoryLabel: string) => {
    setShowCheckInPanel(false);
    setSelectedCategory(categoryLabel);
    void executeSend(summaryText, categoryLabel, []);
  };

  const handleCopyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(id);
      setTimeout(() => setCopiedMsgId(null), 1800);
    } catch {
      setErrorText('Could not copy message to clipboard.');
    }
  };

  const handleMedicineLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = medQuery.trim();
    if (q.length < 2) {
      setMedError('Enter at least 2 characters for a medication or ingredient name.');
      return;
    }
    setMedError('');
    setMedResult(null);
    setMedLoading(true);
    try {
      const res = await vitecareApi.lookupOpenFdaDrug(q);
      if (!res.ok) {
        const errRes = res as { ok: false; error: string };
        setMedError(errRes.error);
        return;
      }
      setMedResult(res.data.report);
    } catch (err) {
      setMedError(err instanceof Error ? err.message : 'Unable to reach medication lookup.');
    } finally {
      setMedLoading(false);
    }
  };

  const filteredConversations = conversations.filter((c) => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      c.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  });

  return (
    <div className="flex flex-col flex-1 min-h-0 w-full bg-[#FFF9F6] relative">
      {/* 1. Compact Header — ONLY logo + name on mobile (aligned subtle title on desktop), three-dot menu on right */}
      <header className="shrink-0 h-13 px-3 sm:px-6 border-b border-[#EFE1DA] bg-[#FFF9F6]/95 backdrop-blur-md z-20">
        <div className="max-w-3xl mx-auto h-full flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="md:hidden w-7 h-7 rounded-lg bg-[#C44736] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <HeartPulse className="w-4 h-4" />
            </span>
            <span className="md:hidden text-[16px] font-bold tracking-tight text-[#2A1F1D] truncate">
              Vitecare
            </span>
            <span className="hidden md:inline text-[14px] font-semibold text-[#5C4B47] truncate">
              {activeThread && activeThread.messages.length > 0
                ? activeThread.title
                : 'New Conversation'}
            </span>
          </div>

          <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setShowMenu((v) => !v)}
            aria-label="Open chat menu"
            aria-expanded={showMenu}
            className="w-9 h-9 rounded-xl hover:bg-[#FCE9D9]/60 flex items-center justify-center text-[#5C4B47] transition-colors"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {showMenu && (
            <div
              role="menu"
              className="absolute right-0 mt-1.5 w-60 bg-white rounded-2xl border border-[#EFE1DA] shadow-xl py-1.5 z-50 text-[14px] text-[#2A1F1D]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMenu(false);
                  setShowCheckInPanel(false);
                  setSelectedCategory('General Health');
                  void onCreateThread('General Health');
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center gap-2.5"
              >
                <Plus className="w-4 h-4 text-[#C44736]" />
                <span>New Chat</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMenu(false);
                  setShowHistoryModal(true);
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center gap-2.5"
              >
                <History className="w-4 h-4 text-[#C44736]" />
                <span>{savedChatCount > 0 ? `Recent Chats (${savedChatCount})` : 'Recent Chats'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMenu(false);
                  setShowCheckInPanel(true);
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center gap-2.5"
              >
                <Stethoscope className="w-4 h-4 text-[#C44736]" />
                <span>New Check-In</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMenu(false);
                  setShowMedicineModal(true);
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center gap-2.5"
              >
                <Pill className="w-4 h-4 text-[#C44736]" />
                <span>Look Up a Medicine</span>
              </button>

              <div className="my-1 border-t border-[#F2E5DE]" />

              {onTogglePersonalHealthContext && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowMenu(false);
                    void onTogglePersonalHealthContext(!sharePersonalHealthContext);
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center justify-between"
                >
                  <span>Personal Health Context</span>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                      sharePersonalHealthContext
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-[#F2E5DE] text-[#5C4B47]'
                    }`}
                  >
                    {sharePersonalHealthContext ? 'On' : 'Off'}
                  </span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMenu(false);
                  setShowVoiceModal(true);
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center gap-2.5"
              >
                <Volume2 className="w-4 h-4 text-[#C44736]" />
                <span>Vita Voice Settings</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setVoiceLang((prev) => (prev === 'en-NG' ? 'en-US' : 'en-NG'));
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-[#FCE9D9]/50 font-medium flex items-center justify-between"
              >
                <span>Voice Input Language</span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#F7EEDC] text-[#4A3A36]">
                  {voiceLang}
                </span>
              </button>

              {isAuthenticated && onDeleteThread && activeThread && (
                <>
                  <div className="my-1 border-t border-[#F2E5DE]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMenu(false);
                      void onDeleteThread(activeThread.id);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-[#FBE8E8] text-[#B33524] font-medium flex items-center gap-2.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Current Chat</span>
                  </button>
                </>
              )}
            </div>
          )}
          </div>
        </div>
      </header>

      {/* 2. Full-height Scrollable Conversation Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 py-4"
      >
        <div className="max-w-3xl mx-auto space-y-5 pb-4">
          {/* Unobtrusive sign-in notice (only when signed out — never fake preview guidance) */}
          {!isAuthenticated && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F7EEDC]/80 border border-[#EAE0CC] px-3.5 py-2 text-[13px] text-[#4A3A36]">
              <span>Sign in to chat with live Vitecare AI and keep your health history.</span>
              {onOpenSignIn && (
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#C44736] hover:text-[#9E3526] whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign in</span>
                </button>
              )}
            </div>
          )}

          {/* Clean Initial Empty State */}
          {displayedMessages.length === 0 && !showCheckInPanel && (
            <div className="pt-8 sm:pt-14 pb-6 text-center space-y-5 max-w-md mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-[#FBE8E8] text-[#C44736] border border-[#F0D5D1] flex items-center justify-center mx-auto">
                <HeartPulse className="w-6 h-6" aria-hidden="true" />
              </div>

              <div className="space-y-1.5">
                <h1 className="text-[20px] sm:text-[22px] font-bold text-[#2A1F1D] tracking-tight">
                  Hi! I&apos;m Vita, your Vitecare health companion.
                </h1>
                <p className="text-[14px] sm:text-[15px] text-[#6E5D59] leading-relaxed">
                  What&apos;s bothering you today? Ask a health question, look up a medicine, or
                  share a report below.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-w-lg mx-auto">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setDraftText(prompt)}
                    className="text-[13px] text-[#4A3A36] hover:text-[#C44736] bg-white hover:bg-[#FCE9D9]/50 px-3.5 py-2.5 rounded-xl border border-[#EFE1DA] transition-colors text-center"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Real Message History */}
          {displayedMessages.map((msg) => (
            <ChatMessageBubble
              key={msg.id}
              message={msg}
              copiedId={copiedMsgId}
              onCopy={handleCopyText}
              onRetry={handleRetryMessage}
              onStartCheckIn={() => setShowCheckInPanel(true)}
              onQuickReply={(text) => setDraftText(text)}
            />
          ))}

          {/* Optional Guided Check-In Panel (triggered from menu or AI suggestion) */}
          {showCheckInPanel && (
            <GuidedCheckInPanel
              onSubmit={handleCheckInSubmit}
              onClose={() => setShowCheckInPanel(false)}
            />
          )}

          {/* Typing indicator (clears as soon as the first streamed token appears) */}
          {sending && !hasStreamingContent && (
            <div className="flex items-center gap-2.5 text-[14px] text-[#6E5D59] pt-1">
              <span className="w-7 h-7 rounded-full bg-[#FBE8E8] text-[#C44736] border border-[#F0D5D1] flex items-center justify-center shrink-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              </span>
              <span>Vitecare is thinking…</span>
            </div>
          )}
        </div>
      </div>

      {/* Smart scroll jump button */}
      {showJumpToLatest && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          aria-label="Jump to latest message"
          className="absolute right-4 bottom-20 z-20 inline-flex items-center gap-1 rounded-full bg-white border border-[#EFE1DA] shadow-md px-3 py-1.5 text-[12px] font-semibold text-[#C44736] hover:bg-[#FCE9D9]/60"
        >
          <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Latest</span>
        </button>
      )}

      {/* 3. Fixed Message Composer above Bottom Navigation */}
      <ChatComposer
        draftText={draftText}
        onChangeDraft={setDraftText}
        attachments={attachments}
        onRemoveAttachment={(id) =>
          setAttachments((prev) => prev.filter((item) => item.id !== id))
        }
        onPickFile={handlePickFile}
        onSend={handleComposerSend}
        sending={sending}
        uploadingFile={uploadingFile}
        transcribingAudio={transcribingAudio}
        voiceLang={voiceLang}
        errorText={errorText}
        onClearError={() => setErrorText('')}
      />

      {/* Recent Chats Modal */}
      {showHistoryModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Recent Chats"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-[#FFF9F6] rounded-t-3xl sm:rounded-3xl border border-[#EFE1DA] max-w-md w-full p-5 shadow-2xl space-y-3.5 max-h-[80dvh] flex flex-col">
            <div className="flex items-center justify-between border-b border-[#F2E5DE] pb-3">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-[#C44736]" />
                <h2 className="text-[17px] font-bold text-[#2A1F1D]">
                  {savedChatCount > 0 ? `Recent Chats (${savedChatCount})` : 'Recent Chats'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                aria-label="Close recent chats"
                className="w-8 h-8 rounded-full bg-[#FCE9D9] hover:bg-[#F7DEC8] flex items-center justify-center text-[#2A1F1D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {conversations.length > 2 && (
              <div className="relative">
                <Search className="w-4 h-4 text-[#8E7C77] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search conversations…"
                  className="w-full rounded-xl bg-white border border-[#E5D5CD] pl-9 pr-3 py-2 text-[14px] text-[#2A1F1D] placeholder:text-[#8E7C77] focus:outline-none focus:ring-2 focus:ring-[#C44736]"
                />
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {filteredConversations.length === 0 ? (
                <p className="text-[14px] text-[#7D6B67] text-center py-6">
                  No matching conversations found.
                </p>
              ) : (
                filteredConversations.map((thread) => {
                  const isSelected = thread.id === activeThread?.id;
                  return (
                    <div
                      key={thread.id}
                      className={`rounded-2xl border p-3.5 flex items-center justify-between gap-2 transition-colors ${
                        isSelected
                          ? 'bg-[#FCE9D9]/80 border-[#C44736]'
                          : 'bg-white border-[#EFE1DA] hover:bg-[#FCE9D9]/30'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(thread.id);
                          setShowHistoryModal(false);
                        }}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="text-[14px] font-semibold text-[#2A1F1D] truncate">
                          {thread.title}
                        </p>
                        <p className="text-[12px] text-[#6E5D59] mt-0.5">
                          {thread.category} · {thread.updatedAt} · {thread.messages.length} msg
                          {thread.messages.length === 1 ? '' : 's'}
                        </p>
                      </button>

                      {isAuthenticated && onDeleteThread && (
                        <button
                          type="button"
                          onClick={() => void onDeleteThread(thread.id)}
                          aria-label={`Delete ${thread.title}`}
                          className="p-2 rounded-lg text-[#8E7C77] hover:text-[#B33524] hover:bg-[#FBE8E8]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowHistoryModal(false);
                void onCreateThread('General Health');
              }}
              className="w-full py-2.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Start New Chat</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick OpenFDA Medicine Lookup Modal */}
      {showMedicineModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Look Up a Medicine"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-[#FFF9F6] rounded-t-3xl sm:rounded-3xl border border-[#EFE1DA] max-w-lg w-full p-5 shadow-2xl space-y-3.5 max-h-[85dvh] flex flex-col">
            <div className="flex items-center justify-between border-b border-[#F2E5DE] pb-3">
              <div className="flex items-center gap-2">
                <Pill className="w-5 h-5 text-[#C44736]" />
                <h2 className="text-[17px] font-bold text-[#2A1F1D]">Look Up a Medicine</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowMedicineModal(false)}
                aria-label="Close medicine lookup"
                className="w-8 h-8 rounded-full bg-[#FCE9D9] hover:bg-[#F7DEC8] flex items-center justify-center text-[#2A1F1D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleMedicineLookup} className="flex gap-2">
              <input
                type="text"
                value={medQuery}
                onChange={(e) => setMedQuery(e.target.value)}
                placeholder="e.g., ibuprofen, metformin, acetaminophen"
                className="flex-1 rounded-xl bg-white border border-[#E5D5CD] px-3 py-2 text-[14px] text-[#2A1F1D] placeholder:text-[#8E7C77] focus:outline-none focus:ring-2 focus:ring-[#C44736]"
              />
              <button
                type="submit"
                disabled={medLoading}
                className="px-4 py-2 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] disabled:opacity-60 text-white text-[14px] font-semibold shrink-0"
              >
                {medLoading ? 'Searching…' : 'Search'}
              </button>
            </form>

            {medError && (
              <p role="alert" className="text-[13px] text-[#8E2416] bg-[#FBE8E8] px-3 py-2 rounded-xl">
                {medError}
              </p>
            )}

            <div className="flex-1 overflow-y-auto space-y-2.5 text-[13px] text-[#4A3A36]">
              {medResult && (
                <div className="rounded-2xl bg-white border border-[#EFE1DA] p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[16px] font-bold text-[#2A1F1D] capitalize">
                        {medResult.genericNames[0] || medResult.query}
                      </p>
                      {medResult.brandNames.length > 0 && (
                        <p className="text-[12px] text-[#7D6B67]">
                          Brands: {medResult.brandNames.join(', ')}
                        </p>
                      )}
                    </div>
                    {medResult.sourceUrl && (
                      <a
                        href={medResult.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[12px] text-[#C44736] font-semibold shrink-0"
                      >
                        <span>Label</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  {medResult.activeIngredients && medResult.activeIngredients.length > 0 && (
                    <p>
                      <strong className="text-[#2A1F1D]">Active ingredients:</strong>{' '}
                      {medResult.activeIngredients.join(', ')}
                    </p>
                  )}
                  <p>
                    <strong className="text-[#2A1F1D]">Indications:</strong>{' '}
                    {medResult.indicationsAndUsage}
                  </p>
                  <p>
                    <strong className="text-[#2A1F1D]">Warnings:</strong> {medResult.warnings}
                  </p>
                  {medResult.commonReportedReactions.length > 0 && (
                    <p>
                      <strong className="text-[#2A1F1D]">Commonly reported reactions:</strong>{' '}
                      {medResult.commonReportedReactions.join(', ')}
                    </p>
                  )}
                  <p className="text-[#8E2416]">
                    <strong>US recall records:</strong> {medResult.activeRecallsCount}
                    {medResult.recentRecallReason ? ` — ${medResult.recentRecallReason}` : ''}
                  </p>
                  <p className="text-[11px] text-[#7D6B67] pt-2 border-t border-[#F2E5DE]">
                    {medResult.regulatoryNote ||
                      'US OpenFDA data only (not NAFDAC Nigeria). Confirm with a licensed pharmacist or doctor.'}
                  </p>

                  {isAuthenticated && (
                    <button
                      type="button"
                      onClick={() => {
                        const term = medResult.genericNames[0] || medResult.query;
                        setShowMedicineModal(false);
                        setDraftText(
                          `Can you check ${term} against my current medications and allergies?`
                        );
                      }}
                      className="w-full py-2 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] font-semibold text-[13px]"
                    >
                      Ask Vitecare about {medResult.genericNames[0] || medResult.query} &amp; my records
                    </button>
                  )}
                </div>
              )}

              {!medResult && !medLoading && !medError && (
                <p className="text-[13px] text-[#7D6B67] py-4 text-center">
                  Searches live US OpenFDA drug labels, recall records, and reported reactions.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Vita Voice Settings Modal */}
      {showVoiceModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Vita Voice Settings"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-[#FFF9F6] rounded-t-3xl sm:rounded-3xl border border-[#EFE1DA] max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#F2E5DE] pb-3">
              <div className="flex items-center gap-2">
                <Volume2 className="w-5 h-5 text-[#C44736]" />
                <div>
                  <h2 className="text-[17px] font-bold text-[#2A1F1D]">Vita Voice Settings</h2>
                  <p className="text-[12px] text-[#7D6B67]">Calm, warm male healthcare companion</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  ttsManager.stop();
                  setShowVoiceModal(false);
                }}
                aria-label="Close voice settings"
                className="w-8 h-8 rounded-full bg-[#FCE9D9] hover:bg-[#F7DEC8] flex items-center justify-center text-[#2A1F1D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <VitaVoiceSettingsPanel compact />
          </div>
        </div>
      )}
    </div>
  );
}
