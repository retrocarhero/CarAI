import { useState, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

type AuthMode = 'signin' | 'signup' | 'magic';

export const AuthScreen: FC = () => {
  const { signInWithPassword, signUpWithPassword, sendMagicLink, projectRef } = useAuth();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!email.trim()) {
      setErrorMessage('Enter your email address.');
      return;
    }

    if (mode !== 'magic' && password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        const res = await signInWithPassword(email, password);
        if (res.error) setErrorMessage(res.error);
      } else if (mode === 'signup') {
        const res = await signUpWithPassword(email, password);
        if (res.error) {
          setErrorMessage(res.error);
        } else if (res.needsEmailConfirmation) {
          setSuccessMessage(
            `Account created! Check ${email.trim()} to confirm your email before signing in.`,
          );
        }
      } else {
        const res = await sendMagicLink(email);
        if (res.error) {
          setErrorMessage(res.error);
        } else {
          setSuccessMessage(`Magic sign-in link sent to ${email.trim()}. Check your inbox.`);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F5F7FB] px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md shadow-blue-600/25">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900">
            Car AI
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Sign in to access UK vehicle reports, MOT checks &amp; OSINT scans
          </p>
        </div>

        {/* Clean White Auth Card */}
        <div className="cv-card rounded-3xl p-6">
          {/* Mode Switcher */}
          <div className="mb-5 grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1">
            {(
              [
                ['signin', 'Sign In'],
                ['signup', 'Sign Up'],
                ['magic', 'Magic Link'],
              ] as Array<[AuthMode, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMode(id);
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`h-9 rounded-xl text-xs font-bold transition-all ${
                  mode === id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email */}
            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="text-xs font-semibold text-slate-700">
                Email address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10"
                />
              </div>
            </div>

            {/* Password (hidden in Magic Link mode) */}
            {mode !== 'magic' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-password" className="text-xs font-semibold text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter password'}
                    className="h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {/* Inline Error */}
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Inline Success */}
            {successMessage && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-900"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>{successMessage}</span>
              </div>
            )}

            {/* Primary Submit */}
            <button
              type="submit"
              disabled={submitting}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-sm font-bold text-white shadow-sm shadow-blue-600/25 transition-all hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : mode === 'magic' ? (
                <Sparkles className="h-4 w-4" />
              ) : null}
              <span>
                {mode === 'signin'
                  ? 'Sign In'
                  : mode === 'signup'
                    ? 'Create Account'
                    : 'Send Magic Link'}
              </span>
            </button>
          </form>
        </div>

        {/* Privacy & Data Retention Notice (#19) */}
        <p className="px-2 text-center text-[11px] leading-relaxed text-slate-400">
          By signing in, you agree to Car AI&apos;s Terms &amp; UK GDPR Privacy Notice. Vehicle
          lookups query DVLA, DVSA, One Auto API, Serper &amp; Gemini. You can permanently delete
          your account and stored reports anytime from Account &amp; Billing inside the app.
        </p>

        {/* Connected Project Verification Pill (Dev only) */}
        {import.meta.env.DEV && (
          <div className="flex items-center justify-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-[11px] font-medium text-slate-500 shadow-2xs">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>
                Supabase Auth · <strong className="font-mono text-slate-700">{projectRef ?? 'not set'}</strong>
              </span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
