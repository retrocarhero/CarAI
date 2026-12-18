import type { FC } from 'react';
import { X } from 'lucide-react';
import { AuthScreen } from '../../components/AuthScreen';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  contextMessage?: string;
}

export const AuthModal: FC<AuthModalProps> = ({ open, onClose, contextMessage }) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sign in to Car AI"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#071120]/70 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute right-3 top-3 z-10 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
        >
          <X className="h-4 w-4" />
        </button>

        {contextMessage && (
          <div className="border-b border-[#DCE3EE] bg-[#F7F9FC] px-5 py-3.5 pr-12 text-xs font-medium text-slate-700">
            {contextMessage}
          </div>
        )}

        <div className="max-h-[85vh] overflow-y-auto [&>div]:min-h-0 [&>div]:bg-white [&>div]:py-6">
          <AuthScreen />
        </div>
      </div>
    </div>
  );
};
