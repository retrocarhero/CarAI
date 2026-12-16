import type { FC, ReactNode } from 'react';
import { Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { AuthScreen } from './AuthScreen';

interface ProtectedRouteProps {
  children: ReactNode;
}

/**
 * Route guard protecting all PlateIntel application screens (Scan, Report, History).
 * Validates the user's Supabase Auth session before rendering protected views.
 */
export const ProtectedRoute: FC<ProtectedRouteProps> = ({ children }) => {
  const { user, loading, isConfigured } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F5F7FB] px-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <div className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          <span>Verifying session…</span>
        </div>
      </div>
    );
  }

  if (!isConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] px-4">
        <div className="cv-card max-w-md rounded-3xl p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-3 text-base font-bold text-slate-900">
            Supabase Auth Not Configured
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Set <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-slate-700">VITE_SUPABASE_URL</code> and{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-slate-700">VITE_SUPABASE_ANON_KEY</code> in{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-slate-700">.env.local</code> and restart Vite.
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return <>{children}</>;
};
