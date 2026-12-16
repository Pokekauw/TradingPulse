import { BellRing, X } from 'lucide-react';
import { cn } from '../utils/cn';

export interface Toast {
  id: string;
  title: string;
  message: string;
}

interface ToastsProps {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}

export default function Toasts({ toasts, onDismiss }: ToastsProps) {
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'pointer-events-auto flex items-start gap-3 rounded-xl border border-[#f0b90b]/40 bg-[#151b28] p-3.5 shadow-2xl',
            'animate-[toast-in_0.25s_ease-out]',
          )}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#f0b90b]">
            <BellRing className="h-4 w-4 text-black" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#e8eaf0]">{t.title}</p>
            <p className="mt-0.5 text-xs text-[#8a93a6]">{t.message}</p>
          </div>
          <button
            onClick={() => onDismiss(t.id)}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#5f6b80] transition hover:bg-[#1a2130] hover:text-white"
            aria-label="Luk notifikation"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
