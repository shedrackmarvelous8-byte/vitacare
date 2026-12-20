import type { ReactNode } from 'react';
import {
  Compass,
  Crown,
  HeartPulse,
  Home,
  MessageSquareHeart,
  RefreshCw,
  ShieldCheck,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { ENABLE_TEMP_ADMIN_ENTRY } from '../config/adminEntry';
import type { AppTab, SubView } from '../types/vitecare';

interface NavigationShellProps {
  activeTab: AppTab;
  subView: SubView;
  onSelectTab: (tab: AppTab) => void;
  onOpenAssistant: () => void;
  onOpenAdmin?: () => void;
  userName: string;
  isOffline?: boolean;
  isWakingServer?: boolean;
  pendingSyncCount?: number;
  onRetryConnection?: () => void;
  children: ReactNode;
}

const DESKTOP_NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
}> = [
  { id: 'home', label: 'Home' },
  { id: 'assistant', label: 'AI Assistant' },
  { id: 'health', label: 'My Health' },
  { id: 'care', label: 'Discover Care' },
  { id: 'premium', label: 'Premium' },
  { id: 'profile', label: 'Profile' },
];

const MOBILE_NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  mobileLabel: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', mobileLabel: 'Home', icon: Home },
  { id: 'assistant', label: 'AI Assistant', mobileLabel: 'Assistant', icon: MessageSquareHeart },
  { id: 'health', label: 'My Health', mobileLabel: 'My Health', icon: HeartPulse },
  { id: 'care', label: 'Discover Care', mobileLabel: 'Care', icon: Compass },
  { id: 'profile', label: 'Profile', mobileLabel: 'Profile', icon: UserRound },
];

export function NavigationShell({
  activeTab,
  subView,
  onSelectTab,
  onOpenAssistant,
  onOpenAdmin,
  userName,
  isOffline = false,
  isWakingServer = false,
  pendingSyncCount = 0,
  onRetryConnection,
  children,
}: NavigationShellProps) {
  const firstName = userName.trim().split(' ')[0] || 'Friend';

  const isAssistantTab = activeTab === 'assistant';
  const showConnectionNotice = isOffline || isWakingServer || pendingSyncCount > 0;

  return (
    <div
      className={`${
        isAssistantTab ? 'h-dvh overflow-hidden' : 'min-h-dvh'
      } bg-[#FFF9F6] text-[#2A1F1D] flex flex-col`}
    >
      {/* Desktop Top Navigation Bar */}
      <header className="hidden md:block sticky top-0 z-40 shrink-0 bg-[#FFF9F6]/95 backdrop-blur-md border-b border-[#EFE1DA]">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="text-xl font-bold tracking-tight text-[#2A1F1D] whitespace-nowrap shrink-0 flex items-center gap-2.5 focus-visible:outline-[#C44736]"
          >
            <span
              className="w-8 h-8 rounded-xl bg-[#C44736] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <HeartPulse className="w-4 h-4" />
            </span>
            <span>Vitecare</span>
          </button>

          {/* Zone 2: Primary Navigation Links (includes Premium) */}
          <nav aria-label="Primary navigation" className="flex items-center gap-6">
            {DESKTOP_NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-[15px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'text-[#C44736] font-semibold'
                      : 'text-[#5C4B47] hover:text-[#2A1F1D]'
                  }`}
                >
                  {item.id === 'premium' && (
                    <Crown className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                  )}
                  <span>{item.label}</span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-[#C44736] rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Check Symptoms CTA + Temporary Admin Entry */}
          <div className="shrink-0 flex items-center gap-2.5">
            {ENABLE_TEMP_ADMIN_ENTRY && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="px-3 py-2 min-h-[40px] rounded-xl bg-[#F7EEDC] hover:bg-[#EFE2C8] border border-[#E5D5CD] text-[#2A1F1D] text-[14px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
                <span>Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAssistant}
              className="px-4 py-2 min-h-[42px] rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold whitespace-nowrap shrink-0 shadow-sm"
            >
              Check Symptoms
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Compact Top App Bar (hidden on Assistant tab to prevent double header) */}
      {!isAssistantTab && (
        <header className="md:hidden sticky top-0 z-40 h-14 bg-[#FFF9F6]/95 backdrop-blur-md border-b border-[#EFE1DA] px-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="flex items-center gap-2 font-bold text-lg text-[#2A1F1D] whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <span
              className="w-7 h-7 rounded-lg bg-[#C44736] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <HeartPulse className="w-4 h-4" />
            </span>
            <span>Vitecare</span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectTab('premium')}
              className={`min-h-[36px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border ${
                activeTab === 'premium'
                  ? 'bg-[#C44736] border-[#C44736] text-white'
                  : 'bg-[#FCE9D9] border-[#EFE1DA] text-[#9B2F21]'
              }`}
            >
              <Crown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Premium</span>
            </button>
            {ENABLE_TEMP_ADMIN_ENTRY && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="min-h-[36px] px-3 rounded-xl bg-[#F7EEDC] border border-[#E5D5CD] text-[#2A1F1D] text-[13px] font-semibold whitespace-nowrap"
              >
                Admin
              </button>
            )}
          </div>
        </header>
      )}

      {/* Conditional Offline / Server-Waking / Pending-Sync Strip */}
      {showConnectionNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`border-b px-4 py-2 text-[13px] font-medium flex flex-wrap items-center justify-between gap-2 ${
            isOffline
              ? 'bg-[#FBE8E8] border-[#F0C6C6] text-[#8E2416]'
              : 'bg-[#FCE9D9] border-[#EFE1DA] text-[#7A3528]'
          }`}
        >
          <div className="max-w-7xl mx-auto w-full flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              {isOffline ? (
                <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
              )}
              <span>
                {isOffline
                  ? pendingSyncCount > 0
                    ? `Offline mode — ${pendingSyncCount} profile/preference update${pendingSyncCount === 1 ? '' : 's'} queued to sync when reconnected.`
                    : 'You are offline. Local views remain accessible; live AI, documents, and sync need internet.'
                  : isWakingServer
                    ? 'Connecting to Vitecare server (waking from standby)…'
                    : `${pendingSyncCount} update${pendingSyncCount === 1 ? '' : 's'} waiting to sync with Vitecare.`}
              </span>
            </span>
            {onRetryConnection && (
              <button
                type="button"
                onClick={onRetryConnection}
                className="px-3 py-1 min-h-[30px] rounded-lg bg-white/80 hover:bg-white border border-[#E5D5CD] text-[#2A1F1D] text-[12px] font-semibold"
              >
                {isOffline ? 'Retry' : 'Sync Now'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Viewport */}
      <main
        className={
          isAssistantTab
            ? 'flex-1 min-h-0 w-full flex flex-col pb-16 md:pb-0 overflow-hidden'
            : 'flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-24 md:pb-12'
        }
      >
        {children}
      </main>

      {/* Mobile Fixed 5-Tab Bottom Navigation Bar (64px) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#FFF9F6]/95 backdrop-blur-md border-t border-[#EFE1DA] grid grid-cols-5 items-center px-1"
      >
        {MOBILE_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl ${
                isActive ? 'text-[#C44736]' : 'text-[#5C4B47] hover:text-[#2A1F1D]'
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.9} aria-hidden="true" />
              <span className={`text-[12px] leading-tight whitespace-nowrap ${isActive ? 'font-semibold' : 'font-medium'}`}>
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
