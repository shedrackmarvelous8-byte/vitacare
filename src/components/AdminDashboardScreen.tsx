import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CreditCard,
  Database,
  FileText,
  LayoutDashboard,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { setInMemoryAdminToken, vitecareAdminApi } from '../services/apiClient';
import type {
  AdminAuditLogItem,
  AdminManagedUser,
  AdminOverviewStats,
  AdminPaymentItem,
  AdminRole,
  AdminSubscriptionItem,
  AdminUserProfile,
  HealthContentItem,
  IntegrationProbeItem,
  IntegrationReadinessItem,
  PlatformSettingsSummary,
  UserProfile,
} from '../types/vitecare';

type AdminSection =
  | 'overview'
  | 'users'
  | 'subscriptions'
  | 'content'
  | 'integrations'
  | 'admins'
  | 'audit'
  | 'settings';

interface AdminDashboardScreenProps {
  admin: AdminUserProfile;
  onLoggedOut: () => void;
  onExitToApp: () => void;
}

const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  support_staff: 'Support Staff',
};

function formatNairaFromMinor(minor: number | null | undefined): string {
  const naira = Math.round(Number(minor || 0) / 100);
  return `₦${naira.toLocaleString('en-NG')}`;
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminDashboardScreen: React.FC<AdminDashboardScreenProps> = ({
  admin,
  onLoggedOut,
  onExitToApp,
}) => {
  const [section, setSection] = useState<AdminSection>('overview');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loadingSection, setLoadingSection] = useState(false);

  const canManage = admin.role === 'super_admin' || admin.role === 'admin';
  const isSuperAdmin = admin.role === 'super_admin';

  // Overview state
  const [overview, setOverview] = useState<AdminOverviewStats | null>(null);
  const [dbEngine, setDbEngine] = useState<string>('postgresql');
  const [maintenanceMode, setMaintenanceMode] = useState(false);

  // Users state
  const [users, setUsers] = useState<AdminManagedUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userPlanFilter, setUserPlanFilter] = useState('all');

  // Subscriptions & Payments
  const [subscriptions, setSubscriptions] = useState<AdminSubscriptionItem[]>([]);
  const [payments, setPayments] = useState<AdminPaymentItem[]>([]);

  // Health Content CMS
  const [contentItems, setContentItems] = useState<HealthContentItem[]>([]);
  const [editingContentId, setEditingContentId] = useState<string | null>(null);
  const [contentForm, setContentForm] = useState({
    title: '',
    kicker: '',
    category: 'Preventive Care',
    summary: '',
    body: '',
    assetId: 'organ_heart',
    published: true,
  });

  // System & Integrations
  const [integrationDb, setIntegrationDb] = useState<{ ok: boolean; engine: string } | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationReadinessItem[]>([]);
  const [uptimeSeconds, setUptimeSeconds] = useState(0);
  const [nodeVersion, setNodeVersion] = useState('');
  const [probes, setProbes] = useState<IntegrationProbeItem[]>([]);
  const [probing, setProbing] = useState(false);

  // Administrators
  const [adminAccounts, setAdminAccounts] = useState<AdminUserProfile[]>([]);
  const [newAdminForm, setNewAdminForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'support_staff' as AdminRole,
  });

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogItem[]>([]);
  const [auditOutcome, setAuditOutcome] = useState('all');
  const [auditQuery, setAuditQuery] = useState('');

  // Settings
  const [settings, setSettings] = useState<PlatformSettingsSummary | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const loadSectionData = useCallback(
    async (target: AdminSection) => {
      setLoadingSection(true);
      try {
        if (target === 'overview') {
          const res = await vitecareAdminApi.getOverview();
          if (res.ok) {
            setOverview(res.data.stats);
            setDbEngine(res.data.databaseEngine);
            setMaintenanceMode(res.data.maintenanceMode);
          } else {
            setBanner({ type: 'error', text: res.error });
          }
        } else if (target === 'users') {
          const res = await vitecareAdminApi.listUsers({
            q: userSearch.trim() || undefined,
            status: userStatusFilter === 'all' ? undefined : userStatusFilter,
            planTier: userPlanFilter === 'all' ? undefined : userPlanFilter,
          });
          if (res.ok) setUsers(res.data.users);
          else setBanner({ type: 'error', text: res.error });
        } else if (target === 'subscriptions') {
          const res = await vitecareAdminApi.listSubscriptions();
          if (res.ok) {
            setSubscriptions(res.data.subscriptions);
            setPayments(res.data.payments);
          } else {
            setBanner({ type: 'error', text: res.error });
          }
        } else if (target === 'content') {
          const res = await vitecareAdminApi.listContent();
          if (res.ok) setContentItems(res.data.items);
          else setBanner({ type: 'error', text: res.error });
        } else if (target === 'integrations') {
          const res = await vitecareAdminApi.getIntegrations();
          if (res.ok) {
            setIntegrationDb(res.data.database);
            setIntegrations(res.data.integrations);
            setUptimeSeconds(res.data.uptimeSeconds);
            setNodeVersion(res.data.nodeVersion);
          } else {
            setBanner({ type: 'error', text: res.error });
          }
        } else if (target === 'admins') {
          if (!canManage) {
            setBanner({
              type: 'error',
              text: 'Support Staff accounts cannot access Administrator management.',
            });
            return;
          }
          const res = await vitecareAdminApi.listAdmins();
          if (res.ok) setAdminAccounts(res.data.admins);
          else setBanner({ type: 'error', text: res.error });
        } else if (target === 'audit') {
          const res = await vitecareAdminApi.listAuditLogs({
            outcome: auditOutcome === 'all' ? undefined : auditOutcome,
            q: auditQuery.trim() || undefined,
            limit: 120,
          });
          if (res.ok) setAuditLogs(res.data.logs);
          else setBanner({ type: 'error', text: res.error });
        } else if (target === 'settings') {
          const res = await vitecareAdminApi.getSettings();
          if (res.ok) setSettings(res.data.settings);
          else setBanner({ type: 'error', text: res.error });
        }
      } finally {
        setLoadingSection(false);
      }
    },
    [auditOutcome, auditQuery, canManage, userPlanFilter, userSearch, userStatusFilter]
  );

  useEffect(() => {
    void loadSectionData(section);
  }, [section, loadSectionData]);

  const handleLogout = async () => {
    await vitecareAdminApi.logout();
    setInMemoryAdminToken(null);
    onLoggedOut();
  };

  const handleUpdateUser = async (
    userId: string,
    patch: { status?: 'active' | 'suspended'; planTier?: UserProfile['planTier']; emailVerified?: boolean }
  ) => {
    const res = await vitecareAdminApi.updateUser(userId, patch);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setUsers((prev) => prev.map((u) => (u.id === userId ? res.data.user : u)));
    setBanner({ type: 'success', text: `Updated account ${res.data.user.email}.` });
  };

  const handleUpdateSubscription = async (
    userId: string,
    planTier: UserProfile['planTier'],
    status: string
  ) => {
    const res = await vitecareAdminApi.updateSubscription(userId, { planTier, status });
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setBanner({ type: 'success', text: 'Subscription record updated.' });
    void loadSectionData('subscriptions');
  };

  const handleSaveContent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingContentId) {
      const res = await vitecareAdminApi.updateContent(editingContentId, contentForm);
      if (!res.ok) {
        setBanner({ type: 'error', text: res.error });
        return;
      }
      setContentItems((prev) => prev.map((c) => (c.id === editingContentId ? res.data.item : c)));
      setEditingContentId(null);
      setBanner({ type: 'success', text: 'Health content article updated.' });
    } else {
      const res = await vitecareAdminApi.createContent(contentForm);
      if (!res.ok) {
        setBanner({ type: 'error', text: res.error });
        return;
      }
      setContentItems((prev) => [res.data.item, ...prev]);
      setBanner({ type: 'success', text: 'New health article saved.' });
    }
    setContentForm({
      title: '',
      kicker: '',
      category: 'Preventive Care',
      summary: '',
      body: '',
      assetId: 'organ_heart',
      published: true,
    });
  };

  const handleToggleContentPublish = async (item: HealthContentItem) => {
    const res = await vitecareAdminApi.updateContent(item.id, { published: !item.published });
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setContentItems((prev) => prev.map((c) => (c.id === item.id ? res.data.item : c)));
  };

  const handleDeleteContent = async (id: string) => {
    const res = await vitecareAdminApi.deleteContent(id);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setContentItems((prev) => prev.filter((c) => c.id !== id));
    setBanner({ type: 'success', text: 'Health article deleted.' });
  };

  const handleRunProbes = async () => {
    setProbing(true);
    const res = await vitecareAdminApi.probeIntegrations();
    setProbing(false);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setProbes(res.data.checks);
    setBanner({ type: 'success', text: 'Live integration diagnostics completed.' });
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await vitecareAdminApi.createAdmin({
      name: newAdminForm.name.trim(),
      email: newAdminForm.email.trim(),
      password: newAdminForm.password,
      role: newAdminForm.role,
    });
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setAdminAccounts((prev) => [res.data.admin, ...prev]);
    setNewAdminForm({ name: '', email: '', password: '', role: 'support_staff' });
    setBanner({ type: 'success', text: `Added ${res.data.admin.email} (${ROLE_LABELS[res.data.admin.role]}).` });
  };

  const handleUpdateAdmin = async (
    adminId: string,
    patch: { role?: AdminRole; status?: 'active' | 'suspended' }
  ) => {
    const res = await vitecareAdminApi.updateAdmin(adminId, patch);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    if (res.data.admin) {
      setAdminAccounts((prev) => prev.map((a) => (a.id === adminId ? res.data.admin! : a)));
      setBanner({ type: 'success', text: 'Administrator permissions updated.' });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    const res = await vitecareAdminApi.updateSettings(settings);
    setSavingSettings(false);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    setSettings(res.data.settings);
    setMaintenanceMode(res.data.settings.maintenanceMode);
    setBanner({ type: 'success', text: 'Platform settings saved and applied.' });
  };

  const navItems: Array<{
    id: AdminSection;
    label: string;
    icon: React.FC<{ className?: string }>;
    visible: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, visible: true },
    { id: 'users', label: 'Users', icon: Users, visible: true },
    { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard, visible: true },
    { id: 'content', label: 'Health Content', icon: BookOpen, visible: true },
    { id: 'integrations', label: 'Integrations', icon: Activity, visible: true },
    { id: 'admins', label: 'Administrators', icon: Shield, visible: canManage },
    { id: 'audit', label: 'Audit Logs', icon: FileText, visible: true },
    { id: 'settings', label: 'Settings', icon: Settings, visible: true },
  ];

  return (
    <div className="min-h-screen bg-[#FFF9F6] text-[#252024] flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-[#EBDCD5] p-5 justify-between">
        <div>
          <div className="flex items-center gap-3 pb-5 border-b border-[#F2E7E1]">
            <div className="w-10 h-10 rounded-xl bg-[#C44736] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#252024] truncate">Vitecare Admin</p>
              <p className="text-xs text-[#C44736] font-semibold">{ROLE_LABELS[admin.role]}</p>
            </div>
          </div>

          <nav aria-label="Admin Navigation" className="mt-5 space-y-1">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setBanner(null);
                      setSection(item.id);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors min-h-[44px] ${
                      active
                        ? 'bg-[#FBE8E8] text-[#C44736]'
                        : 'text-[#5E5258] hover:bg-[#FFF5F0] hover:text-[#252024]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
          </nav>
        </div>

        <div className="pt-5 border-t border-[#F2E7E1] space-y-2">
          <div className="px-2 py-1.5">
            <p className="text-xs font-semibold text-[#252024] truncate">{admin.name}</p>
            <p className="text-xs text-[#6E6066] truncate">{admin.email}</p>
          </div>
          <button
            type="button"
            onClick={onExitToApp}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-[#5E5258] hover:bg-[#FFF5F0] min-h-[44px]"
          >
            <ArrowLeft className="w-4 h-4" />
            Patient App
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-semibold text-[#9B2C1F] hover:bg-[#FDF1EF] min-h-[44px]"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile & Top Bar */}
        <header className="bg-white border-b border-[#EBDCD5] px-4 sm:px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden w-9 h-9 rounded-xl bg-[#C44736] text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-bold text-[#252024] truncate">
                  {navItems.find((i) => i.id === section)?.label || 'Admin Console'}
                </h1>
                <p className="text-xs text-[#6E6066] truncate">
                  Signed in as {admin.name} ({ROLE_LABELS[admin.role]})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadSectionData(section)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#E6D6CE] text-xs font-semibold text-[#4B3F45] hover:bg-[#FFF5F0]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingSection ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={onExitToApp}
                className="lg:hidden inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#E6D6CE] text-xs font-semibold text-[#4B3F45]"
              >
                App
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="lg:hidden inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[#FDF1EF] text-xs font-semibold text-[#9B2C1F]"
              >
                Sign Out
              </button>
            </div>
          </div>

          {/* Mobile Horizontal Nav */}
          <nav
            aria-label="Mobile Admin Sections"
            className="lg:hidden flex items-center gap-1.5 overflow-x-auto pt-3 pb-1 -mx-1 px-1"
          >
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setBanner(null);
                      setSection(item.id);
                    }}
                    className={`shrink-0 min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#C44736] text-white'
                        : 'bg-[#FFF5F0] text-[#5E5258] border border-[#EBDCD5]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
          </nav>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-6">
          {banner && (
            <div
              role="status"
              className={`rounded-2xl border px-4 py-3 text-sm flex items-start justify-between gap-3 ${
                banner.type === 'error'
                  ? 'border-[#F2C3BC] bg-[#FDF1EF] text-[#9B2C1F]'
                  : 'border-[#B8DFC6] bg-[#EFFAF3] text-[#1E633A]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {banner.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{banner.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="text-xs font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* 1. OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#EBDCD5] rounded-2xl p-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#8C7E84]">
                    Platform Engine
                  </p>
                  <p className="text-base font-bold text-[#252024] mt-0.5">
                    Storage: {dbEngine === 'postgresql' ? 'PostgreSQL (Live)' : dbEngine} · Mode:{' '}
                    {maintenanceMode ? 'Maintenance' : 'Operational'}
                  </p>
                </div>
                {!canManage && (
                  <span className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#FFF5F0] border border-[#EBDCD5] text-[#5E5258]">
                    Support Staff Read-Only Access
                  </span>
                )}
              </div>

              {overview && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {[
                    { label: 'Total Patients', value: overview.totalUsers },
                    { label: 'Verified Emails', value: overview.verifiedUsers },
                    { label: 'Active Accounts', value: overview.activeUsers },
                    { label: 'Suspended Accounts', value: overview.suspendedUsers },
                    { label: 'Active Sessions', value: overview.activeSessions },
                    { label: 'Symptom Assessments', value: overview.totalAssessments },
                    { label: 'AI Conversations', value: overview.totalConversations },
                    { label: 'Medical Documents', value: overview.totalDocuments },
                    { label: 'Active Premium Subs', value: overview.activeSubscriptions },
                    { label: 'Verified Payments', value: overview.verifiedPaymentsCount },
                    {
                      label: 'Verified Revenue',
                      value: formatNairaFromMinor(overview.verifiedRevenueMinor),
                    },
                    { label: 'Published Content', value: overview.publishedContentCount },
                  ].map((card) => (
                    <div
                      key={card.label}
                      className="bg-white border border-[#EBDCD5] rounded-2xl p-4 shadow-xs"
                    >
                      <p className="text-xs font-medium text-[#6E6066]">{card.label}</p>
                      <p className="text-2xl font-bold text-[#252024] mt-1 tabular-nums">
                        {card.value}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 2. USER MANAGEMENT */}
          {section === 'users' && (
            <div className="space-y-4">
              <div className="bg-white border border-[#EBDCD5] rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8C7E84] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Search users"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search patient name or email…"
                    className="w-full min-h-[42px] pl-10 pr-3 rounded-xl border border-[#E6D6CE] text-sm"
                  />
                </div>
                <select
                  aria-label="Filter user status"
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
                <select
                  aria-label="Filter user plan"
                  value={userPlanFilter}
                  onChange={(e) => setUserPlanFilter(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm bg-white"
                >
                  <option value="all">All Plans</option>
                  <option value="free">Free</option>
                  <option value="individual-premium">Individual Premium</option>
                  <option value="family-premium">Family Premium</option>
                </select>
              </div>

              <div className="space-y-3">
                {users.length === 0 ? (
                  <div className="bg-white border border-[#EBDCD5] rounded-2xl p-8 text-center text-sm text-[#6E6066]">
                    No user accounts matched your filters.
                  </div>
                ) : (
                  users.map((u) => (
                    <div
                      key={u.id}
                      className="bg-white border border-[#EBDCD5] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-[#252024]">{u.name}</p>
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-md ${
                              u.status === 'active'
                                ? 'bg-[#EFFAF3] text-[#1E633A]'
                                : 'bg-[#FDF1EF] text-[#9B2C1F]'
                            }`}
                          >
                            {u.status}
                          </span>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-[#FFF5F0] text-[#5E5258]">
                            {u.planTier}
                          </span>
                        </div>
                        <p className="text-xs text-[#6E6066] break-all">{u.email}</p>
                        <p className="text-xs text-[#8C7E84] tabular-nums">
                          Email verified: {u.emailVerified ? 'Yes' : 'No'} · Blood type: {u.bloodType} ·
                          Joined {formatDateShort(u.createdAt)}
                        </p>
                      </div>

                      {canManage ? (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!u.emailVerified && (
                            <button
                              type="button"
                              onClick={() => void handleUpdateUser(u.id, { emailVerified: true })}
                              className="min-h-[38px] px-3 rounded-xl border border-[#E6D6CE] text-xs font-semibold text-[#252024] hover:bg-[#FFF5F0]"
                            >
                              Verify Email
                            </button>
                          )}
                          <select
                            aria-label={`Change plan for ${u.email}`}
                            value={u.planTier}
                            onChange={(e) =>
                              void handleUpdateUser(u.id, {
                                planTier: e.target.value as UserProfile['planTier'],
                              })
                            }
                            className="min-h-[38px] rounded-xl border border-[#E6D6CE] px-2.5 text-xs font-semibold bg-white"
                          >
                            <option value="free">free</option>
                            <option value="individual-premium">individual-premium</option>
                            <option value="family-premium">family-premium</option>
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateUser(u.id, {
                                status: u.status === 'active' ? 'suspended' : 'active',
                              })
                            }
                            className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold ${
                              u.status === 'active'
                                ? 'bg-[#FDF1EF] text-[#9B2C1F] hover:bg-[#FADFD9]'
                                : 'bg-[#EFFAF3] text-[#1E633A] hover:bg-[#DCF4E5]'
                            }`}
                          >
                            {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-[#8C7E84]">Read-only</span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 3. SUBSCRIPTIONS & PAYMENTS */}
          {section === 'subscriptions' && (
            <div className="space-y-6">
              <div className="bg-white border border-[#EBDCD5] rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-bold text-[#252024]">
                  Subscriptions ({subscriptions.length})
                </h2>
                {subscriptions.length === 0 ? (
                  <p className="text-sm text-[#6E6066]">No subscription records yet.</p>
                ) : (
                  <div className="space-y-3">
                    {subscriptions.map((sub) => (
                      <div
                        key={sub.id}
                        className="rounded-xl border border-[#F0E3DC] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#252024]">
                            {sub.userName || sub.userEmail}
                          </p>
                          <p className="text-xs text-[#6E6066] break-all">{sub.userEmail}</p>
                          <p className="text-xs text-[#8C7E84] mt-1 tabular-nums">
                            Tier: {sub.planTier} · Status: {sub.status} · Amount:{' '}
                            {formatNairaFromMinor(sub.monthlyPriceMinor)} · Ends:{' '}
                            {formatDateShort(sub.currentPeriodEnd)}
                          </p>
                        </div>
                        {canManage && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateSubscription(
                                  sub.userId,
                                  'individual-premium',
                                  'active'
                                )
                              }
                              className="min-h-[36px] px-3 rounded-xl bg-[#FFF5F0] border border-[#E6D6CE] text-xs font-semibold text-[#C44736]"
                            >
                              Activate Individual
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateSubscription(sub.userId, 'free', 'cancelled')
                              }
                              className="min-h-[36px] px-3 rounded-xl border border-[#E6D6CE] text-xs font-semibold text-[#5E5258]"
                            >
                              Set Free
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#EBDCD5] rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-bold text-[#252024]">
                  Paystack Payment Transactions ({payments.length})
                </h2>
                {payments.length === 0 ? (
                  <p className="text-sm text-[#6E6066]">
                    No verified Paystack transactions recorded yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {payments.map((tx) => (
                      <div
                        key={tx.id}
                        className="rounded-xl border border-[#F0E3DC] p-3.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-semibold text-[#252024] tabular-nums">
                            {formatNairaFromMinor(tx.amountMinor)} · {tx.planTier}
                          </p>
                          <p className="text-xs text-[#6E6066]">
                            {tx.userEmail} · Ref: {tx.paymentReference}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[#EFFAF3] text-[#1E633A]">
                            {tx.status}
                          </span>
                          <p className="text-xs text-[#8C7E84] mt-1 tabular-nums">
                            {formatDateTimeShort(tx.verifiedAt || tx.createdAt)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. HEALTH CONTENT CMS */}
          {section === 'content' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {canManage && (
                <form
                  onSubmit={handleSaveContent}
                  className="lg:col-span-5 bg-white border border-[#EBDCD5] rounded-2xl p-5 space-y-3.5 h-fit"
                >
                  <h2 className="text-base font-bold text-[#252024]">
                    {editingContentId ? 'Edit Health Article' : 'Publish Health Article'}
                  </h2>

                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Title
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={contentForm.title}
                      onChange={(e) => setContentForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder="e.g., Malaria Prevention in Rainy Season"
                      className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                        Category
                      </label>
                      <input
                        type="text"
                        required
                        value={contentForm.category}
                        onChange={(e) => setContentForm((f) => ({ ...f, category: e.target.value }))}
                        className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                        Organ Illustration
                      </label>
                      <select
                        value={contentForm.assetId}
                        onChange={(e) => setContentForm((f) => ({ ...f, assetId: e.target.value }))}
                        className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-2.5 text-sm bg-white"
                      >
                        <option value="organ_heart">Heart</option>
                        <option value="organ_kidneys">Kidneys</option>
                        <option value="organ_lungs">Lungs</option>
                        <option value="organ_liver">Liver</option>
                        <option value="organ_brain">Brain</option>
                        <option value="organ_stomach">Stomach</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Summary (shown on Home Dashboard)
                    </label>
                    <textarea
                      required
                      minLength={10}
                      rows={2}
                      value={contentForm.summary}
                      onChange={(e) => setContentForm((f) => ({ ...f, summary: e.target.value }))}
                      className="w-full rounded-xl border border-[#E6D6CE] p-3 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Guidance Details
                    </label>
                    <textarea
                      rows={3}
                      value={contentForm.body}
                      onChange={(e) => setContentForm((f) => ({ ...f, body: e.target.value }))}
                      className="w-full rounded-xl border border-[#E6D6CE] p-3 text-sm"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 text-sm font-medium text-[#252024] min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={contentForm.published}
                      onChange={(e) => setContentForm((f) => ({ ...f, published: e.target.checked }))}
                      className="w-4 h-4 accent-[#C44736]"
                    />
                    Published to patients
                  </label>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="submit"
                      className="flex-1 min-h-[42px] rounded-xl bg-[#C44736] text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <Plus className="w-4 h-4" />
                      {editingContentId ? 'Save Changes' : 'Save Article'}
                    </button>
                    {editingContentId && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingContentId(null);
                          setContentForm({
                            title: '',
                            kicker: '',
                            category: 'Preventive Care',
                            summary: '',
                            body: '',
                            assetId: 'organ_heart',
                            published: true,
                          });
                        }}
                        className="min-h-[42px] px-3 rounded-xl border border-[#E6D6CE] text-sm font-medium"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              )}

              <div className={`${canManage ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
                {contentItems.map((item) => (
                  <div
                    key={item.id}
                    className="bg-white border border-[#EBDCD5] rounded-2xl p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[#C44736]">
                          {item.category} · {item.published ? 'Published' : 'Draft'}
                        </span>
                        <h3 className="text-sm font-bold text-[#252024]">{item.title}</h3>
                      </div>
                      {canManage && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleContentPublish(item)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#E6D6CE] text-xs font-semibold"
                          >
                            {item.published ? 'Unpublish' : 'Publish'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingContentId(item.id);
                              setContentForm({
                                title: item.title,
                                kicker: item.kicker,
                                category: item.category,
                                summary: item.summary,
                                body: item.body,
                                assetId: item.assetId,
                                published: item.published,
                              });
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#E6D6CE] text-xs font-semibold"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${item.title}`}
                            onClick={() => void handleDeleteContent(item.id)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#FDF1EF] text-[#9B2C1F]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-sm text-[#5E5258]">{item.summary}</p>
                    {item.body && <p className="text-xs text-[#6E6066]">{item.body}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. SYSTEM & INTEGRATIONS */}
          {section === 'integrations' && (
            <div className="space-y-5">
              <div className="bg-white border border-[#EBDCD5] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Database className="w-5 h-5 text-[#C44736]" />
                  <div>
                    <p className="text-sm font-bold text-[#252024]">
                      Database: {integrationDb?.engine || '—'} ({integrationDb?.ok ? 'Healthy' : 'Error'})
                    </p>
                    <p className="text-xs text-[#6E6066] tabular-nums">
                      Uptime: {uptimeSeconds}s · Runtime: {nodeVersion || 'Node.js'}
                    </p>
                  </div>
                </div>
                {canManage && (
                  <button
                    type="button"
                    disabled={probing}
                    onClick={() => void handleRunProbes()}
                    className="min-h-[42px] px-4 rounded-xl bg-[#C44736] text-white text-xs font-semibold"
                  >
                    {probing ? 'Running Probes…' : 'Run Live Diagnostics'}
                  </button>
                )}
              </div>

              {probes.length > 0 && (
                <div className="bg-white border border-[#EBDCD5] rounded-2xl p-5 space-y-2.5">
                  <h2 className="text-sm font-bold text-[#252024]">Latest Diagnostic Probe Results</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {probes.map((p) => (
                      <div key={p.id} className="rounded-xl border border-[#F0E3DC] p-3">
                        <p className="text-xs font-bold text-[#252024]">
                          {p.provider} — {p.status}
                        </p>
                        <p className="text-xs text-[#5E5258] mt-1">{p.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {integrations.map((item) => (
                  <div
                    key={item.id}
                    className="bg-white border border-[#EBDCD5] rounded-2xl p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-[#252024]">{item.service}</p>
                      <span
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded ${
                          item.configured
                            ? 'bg-[#EFFAF3] text-[#1E633A]'
                            : 'bg-[#FFF5F0] text-[#9B2C1F]'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#6E6066]">{item.provider}</p>
                    <p className="text-xs text-[#5E5258]">{item.notes}</p>
                    {item.missingEnvVars.length > 0 && (
                      <p className="text-xs text-[#9B2C1F]">
                        Missing env: {item.missingEnvVars.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. ADMINISTRATOR MANAGEMENT */}
          {section === 'admins' && canManage && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {isSuperAdmin && (
                <form
                  onSubmit={handleCreateAdmin}
                  className="lg:col-span-5 bg-white border border-[#EBDCD5] rounded-2xl p-5 space-y-3.5 h-fit"
                >
                  <h2 className="text-base font-bold text-[#252024]">Add Administrator</h2>
                  <p className="text-xs text-[#6E6066]">
                    Only Super Admins can create or modify administrator roles.
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={newAdminForm.name}
                      onChange={(e) => setNewAdminForm((f) => ({ ...f, name: e.target.value }))}
                      className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={newAdminForm.email}
                      onChange={(e) => setNewAdminForm((f) => ({ ...f, email: e.target.value }))}
                      className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Initial Password (min 10 chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={10}
                      value={newAdminForm.password}
                      onChange={(e) => setNewAdminForm((f) => ({ ...f, password: e.target.value }))}
                      className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                      Role Permission Level
                    </label>
                    <select
                      value={newAdminForm.role}
                      onChange={(e) =>
                        setNewAdminForm((f) => ({ ...f, role: e.target.value as AdminRole }))
                      }
                      className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm bg-white"
                    >
                      <option value="support_staff">Support Staff (Read-only)</option>
                      <option value="admin">Admin (Manage users, content & billing)</option>
                      <option value="super_admin">Super Admin (Full access)</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[44px] rounded-xl bg-[#C44736] text-white text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    <UserCheck className="w-4 h-4" />
                    Create Administrator
                  </button>
                </form>
              )}

              <div className={`${isSuperAdmin ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
                {!isSuperAdmin && (
                  <div className="bg-white border border-[#EBDCD5] rounded-2xl p-4 text-xs text-[#6E6066]">
                    You have Admin access to view team members. Only a Super Admin can create accounts or change roles.
                  </div>
                )}
                {adminAccounts.map((adm) => (
                  <div
                    key={adm.id}
                    className="bg-white border border-[#EBDCD5] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-[#252024]">{adm.name}</p>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[#FBE8E8] text-[#C44736]">
                          {ROLE_LABELS[adm.role]}
                        </span>
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded ${
                            adm.status === 'active'
                              ? 'bg-[#EFFAF3] text-[#1E633A]'
                              : 'bg-[#FDF1EF] text-[#9B2C1F]'
                          }`}
                        >
                          {adm.status}
                        </span>
                      </div>
                      <p className="text-xs text-[#6E6066] break-all">{adm.email}</p>
                      <p className="text-xs text-[#8C7E84] mt-1 tabular-nums">
                        Last login: {formatDateTimeShort(adm.lastLoginAt)}
                      </p>
                    </div>
                    {isSuperAdmin && adm.id !== admin.id && (
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          aria-label={`Role for ${adm.email}`}
                          value={adm.role}
                          onChange={(e) =>
                            void handleUpdateAdmin(adm.id, { role: e.target.value as AdminRole })
                          }
                          className="min-h-[38px] rounded-xl border border-[#E6D6CE] px-2.5 text-xs font-semibold bg-white"
                        >
                          <option value="support_staff">support_staff</option>
                          <option value="admin">admin</option>
                          <option value="super_admin">super_admin</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            void handleUpdateAdmin(adm.id, {
                              status: adm.status === 'active' ? 'suspended' : 'active',
                            })
                          }
                          className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold ${
                            adm.status === 'active'
                              ? 'bg-[#FDF1EF] text-[#9B2C1F]'
                              : 'bg-[#EFFAF3] text-[#1E633A]'
                          }`}
                        >
                          {adm.status === 'active' ? 'Suspend' : 'Activate'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 7. AUDIT LOGS */}
          {section === 'audit' && (
            <div className="space-y-4">
              <div className="bg-white border border-[#EBDCD5] rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
                <input
                  type="search"
                  aria-label="Filter audit logs"
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  placeholder="Search event type, user ID, or resource…"
                  className="flex-1 min-h-[42px] rounded-xl border border-[#E6D6CE] px-3.5 text-sm"
                />
                <select
                  aria-label="Filter outcome"
                  value={auditOutcome}
                  onChange={(e) => setAuditOutcome(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm bg-white"
                >
                  <option value="all">All Outcomes</option>
                  <option value="allowed">Allowed</option>
                  <option value="denied">Denied</option>
                  <option value="warning">Warning</option>
                </select>
              </div>

              <div className="bg-white border border-[#EBDCD5] rounded-2xl divide-y divide-[#F2E7E1]">
                {auditLogs.length === 0 ? (
                  <p className="p-6 text-center text-sm text-[#6E6066]">No matching audit records.</p>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-3.5 flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#252024]">
                            {log.eventType}
                          </span>
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded ${
                              log.outcome === 'allowed'
                                ? 'bg-[#EFFAF3] text-[#1E633A]'
                                : log.outcome === 'denied'
                                  ? 'bg-[#FDF1EF] text-[#9B2C1F]'
                                  : 'bg-[#FFF5F0] text-[#8F5312]'
                            }`}
                          >
                            {log.outcome}
                          </span>
                        </div>
                        <p className="text-xs text-[#6E6066] mt-0.5 break-all">
                          Actor: {log.userId || 'system'} · Resource: {log.resourceType || '—'}{' '}
                          {log.resourceId ? `(${log.resourceId})` : ''}
                        </p>
                      </div>
                      <span className="text-xs text-[#8C7E84] tabular-nums shrink-0">
                        {formatDateTimeShort(log.createdAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 8. ADMIN SETTINGS */}
          {section === 'settings' && settings && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-white border border-[#EBDCD5] rounded-2xl p-5 sm:p-6 space-y-5 max-w-3xl"
            >
              <div>
                <h2 className="text-base font-bold text-[#252024]">Platform Controls & Entitlements</h2>
                <p className="text-xs text-[#6E6066] mt-1">
                  {isSuperAdmin
                    ? 'Changes apply immediately across registration, AI assistant, and Premium checkout.'
                    : 'View-only mode. Only Super Admins may modify global platform configuration.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center gap-2.5 rounded-xl border border-[#F0E3DC] p-3 text-sm font-medium">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={settings.allowNewRegistrations}
                    onChange={(e) =>
                      setSettings((s) => (s ? { ...s, allowNewRegistrations: e.target.checked } : s))
                    }
                    className="w-4 h-4 accent-[#C44736]"
                  />
                  Allow Registrations
                </label>
                <label className="flex items-center gap-2.5 rounded-xl border border-[#F0E3DC] p-3 text-sm font-medium">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={settings.aiAssistantEnabled}
                    onChange={(e) =>
                      setSettings((s) => (s ? { ...s, aiAssistantEnabled: e.target.checked } : s))
                    }
                    className="w-4 h-4 accent-[#C44736]"
                  />
                  AI Assistant Active
                </label>
                <label className="flex items-center gap-2.5 rounded-xl border border-[#F0E3DC] p-3 text-sm font-medium">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={settings.maintenanceMode}
                    onChange={(e) =>
                      setSettings((s) => (s ? { ...s, maintenanceMode: e.target.checked } : s))
                    }
                    className="w-4 h-4 accent-[#C44736]"
                  />
                  Maintenance Mode
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                    Free Document AI Analysis Quota
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    disabled={!isSuperAdmin}
                    value={settings.freeDocumentAnalysisLimit}
                    onChange={(e) =>
                      setSettings((s) =>
                        s ? { ...s, freeDocumentAnalysisLimit: Number(e.target.value || 0) } : s
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                    Free Household Member Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    disabled={!isSuperAdmin}
                    value={settings.freeFamilyMemberLimit}
                    onChange={(e) =>
                      setSettings((s) =>
                        s ? { ...s, freeFamilyMemberLimit: Number(e.target.value || 1) } : s
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                    Individual Premium Monthly Price (NGN)
                  </label>
                  <input
                    type="number"
                    min={500}
                    disabled={!isSuperAdmin}
                    value={settings.individualPremiumMonthlyNgn}
                    onChange={(e) =>
                      setSettings((s) =>
                        s ? { ...s, individualPremiumMonthlyNgn: Number(e.target.value || 3000) } : s
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                    Family Premium Monthly Price (NGN, optional)
                  </label>
                  <input
                    type="number"
                    min={500}
                    disabled={!isSuperAdmin}
                    placeholder="Leave empty if pending"
                    value={settings.familyPremiumMonthlyNgn ?? ''}
                    onChange={(e) =>
                      setSettings((s) =>
                        s
                          ? {
                              ...s,
                              familyPremiumMonthlyNgn: e.target.value
                                ? Number(e.target.value)
                                : null,
                            }
                          : s
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                    Family Premium Member Limit (optional)
                  </label>
                  <input
                    type="number"
                    min={2}
                    disabled={!isSuperAdmin}
                    placeholder="Leave empty if pending"
                    value={settings.familyPremiumMemberLimit ?? ''}
                    onChange={(e) =>
                      setSettings((s) =>
                        s
                          ? {
                              ...s,
                              familyPremiumMemberLimit: e.target.value
                                ? Number(e.target.value)
                                : null,
                            }
                          : s
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#5E5258] mb-1">
                  Global Patient Notice Banner (optional)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  disabled={!isSuperAdmin}
                  value={settings.adminBannerNotice}
                  onChange={(e) =>
                    setSettings((s) => (s ? { ...s, adminBannerNotice: e.target.value } : s))
                  }
                  placeholder="Optional notice shown to patients on Home Dashboard"
                  className="w-full min-h-[42px] rounded-xl border border-[#E6D6CE] px-3 text-sm"
                />
              </div>

              {isSuperAdmin && (
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="min-h-[44px] px-5 rounded-xl bg-[#C44736] hover:bg-[#AA392A] text-white text-sm font-semibold"
                >
                  {savingSettings ? 'Saving Settings…' : 'Save Platform Settings'}
                </button>
              )}
            </form>
          )}
        </main>
      </div>
    </div>
  );
};
