import type { FC } from 'react';
import { Clock, FileCheck2, ScanLine } from 'lucide-react';
import type { AppScreen } from '../types/plateIntel';

interface BottomNavProps {
  activeScreen: AppScreen;
  onSelectScreen: (screen: AppScreen) => void;
  batchCount: number;
  historyCount: number;
  hasSelectedVehicle: boolean;
}

export const BottomNav: FC<BottomNavProps> = ({
  activeScreen,
  onSelectScreen,
  batchCount,
  historyCount,
  hasSelectedVehicle,
}) => {
  const items: Array<{
    id: AppScreen;
    label: string;
    icon: typeof ScanLine;
    badge?: number;
    disabled?: boolean;
  }> = [
    { id: 'capture', label: 'Scan', icon: ScanLine, badge: batchCount || undefined },
    { id: 'dossier', label: 'Report', icon: FileCheck2, disabled: !hasSelectedVehicle },
    { id: 'history', label: 'History', icon: Clock, badge: historyCount || undefined },
  ];

  return (
    <nav
      aria-label="Bottom navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/90 bg-white/95 backdrop-blur-md pb-safe"
    >
      <div className="mx-auto grid h-16 max-w-3xl grid-cols-3 px-2">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeScreen === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={() => onSelectScreen(item.id)}
              className={`group flex flex-col items-center justify-center gap-1 focus:outline-none ${
                item.disabled ? 'opacity-40 cursor-not-allowed' : ''
              }`}
            >
              <span
                className={`relative flex h-8 w-16 items-center justify-center rounded-full transition-colors ${
                  isActive
                    ? 'bg-blue-600/12 text-blue-700'
                    : 'text-slate-500 group-hover:bg-slate-100 group-hover:text-slate-800'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={isActive ? 2.3 : 1.9} />
                {item.badge !== undefined && (
                  <span
                    className={`absolute -top-0.5 right-2.5 flex min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-4 ${
                      isActive
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </span>
              <span
                className={`text-[11px] font-semibold tracking-tight ${
                  isActive ? 'text-blue-700' : 'text-slate-500'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
