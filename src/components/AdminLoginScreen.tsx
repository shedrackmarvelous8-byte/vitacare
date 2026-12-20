import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { setInMemoryAdminToken, vitecareAdminApi } from '../services/apiClient';
import type { AdminUserProfile } from '../types/vitecare';

interface AdminLoginScreenProps {
  onAuthenticated: (admin: AdminUserProfile) => void;
  onExitToApp: () => void;
}

export const AdminLoginScreen: React.FC<AdminLoginScreenProps> = ({
  onAuthenticated,
  onExitToApp,
}) => {
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);
  const [extraAccountAvailable, setExtraAccountAvailable] = useState(false);
  const [bootstrapSecretRequired, setBootstrapSecretRequired] = useState(false);
  const [mode, setMode] = useState<'signin' | 'create'>('signin');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      setCheckingStatus(true);
      const res = await vitecareAdminApi.getAuthStatus();
      if (!active) return;
      if (res.ok) {
        const needsFirst = Boolean(res.data.bootstrapRequired);
        const canCreateExtra = Boolean(res.data.extraAccountAvailable);
        setBootstrapRequired(needsFirst);
        setExtraAccountAvailable(canCreateExtra);
        setBootstrapSecretRequired(res.data.bootstrapSecretRequired);
        setMode(needsFirst ? 'create' : 'signin');
      } else {
        setError(res.error || 'Unable to verify administrator initialization status.');
      }
      setCheckingStatus(false);
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, []);

  const isCreateMode = bootstrapRequired || (extraAccountAvailable && mode === 'create');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (isCreateMode) {
        const res = await vitecareAdminApi.bootstrapSuperAdmin({
          name: name.trim(),
          email: email.trim(),
          password,
          ...(bootstrapSecretRequired ? { bootstrapSecret: bootstrapSecret.trim() } : {}),
        });
        if (!res.ok) {
          setError(res.error);
          setSubmitting(false);
          return;
        }
        setInMemoryAdminToken(res.data.adminSessionToken);
        onAuthenticated(res.data.admin);
      } else {
        const res = await vitecareAdminApi.login({
          email: email.trim(),
          password,
        });
        if (!res.ok) {
          setError(res.error);
          setSubmitting(false);
          return;
        }
        setInMemoryAdminToken(res.data.adminSessionToken);
        onAuthenticated(res.data.admin);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFF9F6] text-[#252024] flex flex-col justify-between px-4 py-8 sm:px-6">
      <div className="max-w-md w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          onClick={onExitToApp}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#5E5258] hover:text-[#252024] min-h-[44px] px-2 rounded-lg transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Return to Vitecare
        </button>
        <span className="text-xs font-semibold uppercase tracking-wider text-[#8C7E84]">
          Admin Console
        </span>
      </div>

      <main className="max-w-md w-full mx-auto my-auto py-8">
        <div className="bg-white rounded-3xl border border-[#EBDCD5] shadow-sm p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-2xl bg-[#FBE8E8] text-[#C44736] flex items-center justify-center shrink-0">
              {isCreateMode ? (
                <UserPlus className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#C44736]">
                Vitecare Operations
              </p>
              <h1 className="text-xl font-bold text-[#252024]">
                {checkingStatus
                  ? 'Checking Admin Portal…'
                  : bootstrapRequired
                    ? 'Initialize First Super Admin'
                    : isCreateMode
                      ? 'Create Extra Admin Account'
                      : 'Administrator Sign In'}
              </h1>
            </div>
          </div>

          {checkingStatus ? (
            <div className="py-10 text-center text-sm text-[#6E6066]">
              Verifying administrator authentication state…
            </div>
          ) : (
            <>
              {extraAccountAvailable && !bootstrapRequired && (
                <div
                  role="tablist"
                  aria-label="Admin Portal Mode"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FFF5F0] border border-[#EBDCD5] mb-5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    onClick={() => {
                      setError(null);
                      setMode('signin');
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      mode === 'signin'
                        ? 'bg-white text-[#252024] shadow-xs border border-[#EBDCD5]'
                        : 'text-[#5E5258] hover:text-[#252024]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'create'}
                    onClick={() => {
                      setError(null);
                      setMode('create');
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      mode === 'create'
                        ? 'bg-[#C44736] text-white shadow-xs'
                        : 'text-[#C44736] hover:bg-[#FBE8E8]'
                    }`}
                  >
                    Create Extra Account (1 left)
                  </button>
                </div>
              )}

              <p className="text-sm text-[#5E5258] leading-relaxed mb-6">
                {bootstrapRequired
                  ? 'No administrator accounts exist yet. Create the initial Super Admin account to unlock the operations console.'
                  : isCreateMode
                    ? '1 extra administrator creation slot is available on this admin page. Once this extra Super Admin account is created, public setup permanently locks.'
                    : extraAccountAvailable
                      ? 'Sign in with your administrator credentials, or switch above to create 1 extra administrator account.'
                      : 'Authorized Vitecare administrators only. Public registration is disabled — new staff or admin accounts can only be added internally by a Super Admin.'}
              </p>

              {error && (
                <div
                  role="alert"
                  className="mb-5 rounded-2xl border border-[#F2C3BC] bg-[#FDF1EF] px-4 py-3 text-sm text-[#9B2C1F] flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {isCreateMode && (
                  <div>
                    <label
                      htmlFor="admin-name"
                      className="block text-xs font-semibold uppercase tracking-wide text-[#5E5258] mb-1.5"
                    >
                      Administrator Full Name
                    </label>
                    <input
                      id="admin-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g., Dr. Tunde Adeyemi"
                      className="w-full min-h-[44px] rounded-xl border border-[#E6D6CE] bg-[#FFFDFC] px-3.5 py-2.5 text-sm text-[#252024] focus:outline-none focus:ring-2 focus:ring-[#C44736]/30 focus:border-[#C44736]"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="admin-email"
                    className="block text-xs font-semibold uppercase tracking-wide text-[#5E5258] mb-1.5"
                  >
                    Administrator Email
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@company.com"
                    className="w-full min-h-[44px] rounded-xl border border-[#E6D6CE] bg-[#FFFDFC] px-3.5 py-2.5 text-sm text-[#252024] focus:outline-none focus:ring-2 focus:ring-[#C44736]/30 focus:border-[#C44736]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-password"
                    className="block text-xs font-semibold uppercase tracking-wide text-[#5E5258] mb-1.5"
                  >
                    Password {isCreateMode ? '(minimum 10 characters)' : ''}
                  </label>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={isCreateMode ? 10 : 1}
                      autoComplete={isCreateMode ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter administrator password"
                      className="w-full min-h-[44px] rounded-xl border border-[#E6D6CE] bg-[#FFFDFC] pl-3.5 pr-11 py-2.5 text-sm text-[#252024] focus:outline-none focus:ring-2 focus:ring-[#C44736]/30 focus:border-[#C44736]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-[#6E6066] hover:text-[#252024] rounded-lg"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {isCreateMode && bootstrapSecretRequired && (
                  <div>
                    <label
                      htmlFor="admin-bootstrap-secret"
                      className="block text-xs font-semibold uppercase tracking-wide text-[#5E5258] mb-1.5"
                    >
                      Server Bootstrap Secret
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#8C7E84] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="admin-bootstrap-secret"
                        type="password"
                        required
                        value={bootstrapSecret}
                        onChange={(e) => setBootstrapSecret(e.target.value)}
                        placeholder="ADMIN_BOOTSTRAP_SECRET"
                        className="w-full min-h-[44px] rounded-xl border border-[#E6D6CE] bg-[#FFFDFC] pl-10 pr-3.5 py-2.5 text-sm text-[#252024] focus:outline-none focus:ring-2 focus:ring-[#C44736]/30 focus:border-[#C44736]"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#C44736] hover:bg-[#AA392A] disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors mt-2"
                >
                  <Lock className="w-4 h-4" />
                  {submitting
                    ? isCreateMode
                      ? 'Creating Admin Account…'
                      : 'Signing In…'
                    : bootstrapRequired
                      ? 'Create Super Admin & Enter Console'
                      : isCreateMode
                        ? 'Create Extra Admin & Enter Console'
                        : 'Sign In to Admin Console'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>

      <footer className="max-w-md w-full mx-auto text-center text-xs text-[#8C7E84]">
        Sessions use isolated server-side tokens (`vc_admin_session`) separate from patient accounts.
      </footer>
    </div>
  );
};
