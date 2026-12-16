import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Magnet,
  MousePointer2,
  Pencil,
  Repeat,
  Ruler,
  Trash2,
  Type,
  Undo2,
  Unlock,
} from 'lucide-react';
import { DRAWING_COLORS, type DrawingTool } from '../lib/drawings';
import { cn } from '../utils/cn';

interface DrawingToolbarProps {
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  color: string;
  onChangeColor: (color: string) => void;
  magnet: boolean;
  onToggleMagnet: () => void;
  stayInMode: boolean;
  onToggleStayInMode: () => void;
  hidden: boolean;
  onToggleHidden: () => void;
  locked: boolean;
  onToggleLocked: () => void;
  canUndo: boolean;
  onUndo: () => void;
  drawingCount: number;
  hasSelection: boolean;
  onDeleteSelected: () => void;
  onClearAll: () => void;
}

// ─── Skarpe TradingView-inspirerede SVG-ikoner ───────────────────────────────

function TrendlineIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <line x1="4" y1="19" x2="20" y2="5" />
      <circle cx="4" cy="19" r="2" fill="currentColor" />
      <circle cx="20" cy="5" r="2" fill="currentColor" />
    </svg>
  );
}
function RayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <line x1="4" y1="18" x2="21" y2="6" />
      <circle cx="4" cy="18" r="2" fill="currentColor" />
      <polyline points="16,6 21,6 20,11" />
    </svg>
  );
}
function HLineIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <line x1="3" y1="12" x2="21" y2="12" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </svg>
  );
}
function VLineIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <line x1="12" y1="3" x2="12" y2="21" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </svg>
  );
}
function ArrowIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <line x1="4" y1="20" x2="20" y2="4" />
      <polyline points="12,4 20,4 20,12" />
    </svg>
  );
}
function RectIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="6" width="16" height="12" rx="1.5" />
    </svg>
  );
}
function ChannelIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <line x1="3" y1="15" x2="19" y2="5" />
      <line x1="5" y1="20" x2="21" y2="10" />
      <line x1="4" y1="17.5" x2="20" y2="7.5" strokeDasharray="2 2.5" strokeWidth="1.3" opacity="0.6" />
    </svg>
  );
}
function FibIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="3" y1="5" x2="21" y2="5" />
      <line x1="3" y1="10" x2="21" y2="10" opacity="0.8" />
      <line x1="3" y1="14" x2="21" y2="14" opacity="0.8" />
      <line x1="3" y1="19" x2="21" y2="19" />
    </svg>
  );
}
function LongIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect x="4" y="4" width="16" height="8" rx="1" fill="#16c784" fillOpacity="0.35" stroke="#16c784" strokeWidth="1.5" />
      <rect x="4" y="12" width="16" height="8" rx="1" fill="#f6465d" fillOpacity="0.3" stroke="#f6465d" strokeWidth="1.5" />
      <path d="M9 9.5l3-3 3 3" stroke="#16c784" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function ShortIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect x="4" y="4" width="16" height="8" rx="1" fill="#f6465d" fillOpacity="0.3" stroke="#f6465d" strokeWidth="1.5" />
      <rect x="4" y="12" width="16" height="8" rx="1" fill="#16c784" fillOpacity="0.35" stroke="#16c784" strokeWidth="1.5" />
      <path d="M9 14.5l3 3 3-3" stroke="#f6465d" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface ToolItem {
  id: DrawingTool;
  label: string;
  shortcut?: string;
  icon: ReactNode;
}

const TOOL_GROUPS: ToolItem[][] = [
  [{ id: 'select', label: 'Markør / Vælg', shortcut: 'V', icon: <MousePointer2 className="h-4 w-4" /> }],
  [
    { id: 'trendline', label: 'Trendlinje', shortcut: 'T', icon: <TrendlineIcon /> },
    { id: 'ray', label: 'Stråle', icon: <RayIcon /> },
    { id: 'arrow', label: 'Pil', icon: <ArrowIcon /> },
    { id: 'hline', label: 'Vandret linje', shortcut: 'H', icon: <HLineIcon /> },
    { id: 'vline', label: 'Lodret linje', icon: <VLineIcon /> },
    { id: 'channel', label: 'Parallelkanal', icon: <ChannelIcon /> },
  ],
  [
    { id: 'rect', label: 'Boks / Rektangel', shortcut: 'R', icon: <RectIcon /> },
    { id: 'fib', label: 'Fibonacci Retracement', shortcut: 'F', icon: <FibIcon /> },
  ],
  [
    { id: 'long', label: 'Long position (R:R)', shortcut: 'L', icon: <LongIcon /> },
    { id: 'short', label: 'Short position (R:R)', shortcut: 'S', icon: <ShortIcon /> },
  ],
  [
    { id: 'text', label: 'Tekst / Note', shortcut: 'X', icon: <Type className="h-4 w-4" /> },
    { id: 'brush', label: 'Frihånd / Pensel', shortcut: 'B', icon: <Pencil className="h-4 w-4" /> },
    { id: 'measure', label: 'Måleværktøj', shortcut: 'M', icon: <Ruler className="h-4 w-4" /> },
  ],
];

export default function DrawingToolbar({
  activeTool,
  onSelectTool,
  color,
  onChangeColor,
  magnet,
  onToggleMagnet,
  stayInMode,
  onToggleStayInMode,
  hidden,
  onToggleHidden,
  locked,
  onToggleLocked,
  canUndo,
  onUndo,
  drawingCount,
  hasSelection,
  onDeleteSelected,
  onClearAll,
}: DrawingToolbarProps) {
  const [colorOpen, setColorOpen] = useState(false);
  const [colorTop, setColorTop] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const colorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colorOpen) return;
    const onDown = (e: MouseEvent) => {
      if (colorRef.current && !colorRef.current.contains(e.target as Node)) {
        setColorOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [colorOpen]);

  useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  return (
    <aside aria-label="Tegneværktøjer" className="tool-rail relative z-30 flex shrink-0 flex-col items-center select-none">
      <div className="rail-scroll flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-1 no-scrollbar">
        {TOOL_GROUPS.map((group, gi) => (
          <div key={gi} className="rail-group flex flex-col items-center">
            {gi > 0 && <div className="rail-sep" />}
            {group.map((tool) => (
              <RailButton
                key={tool.id}
                active={activeTool === tool.id}
                onClick={() => onSelectTool(tool.id)}
                label={tool.label}
                shortcut={tool.shortcut}
              >
                {tool.icon}
              </RailButton>
            ))}
          </div>
        ))}

        <div className="rail-sep" />

        {/* Farvevælger */}
        <div ref={colorRef} className="relative">
          <button
            onClick={() => {
              const rect = colorRef.current?.getBoundingClientRect();
              if (rect) setColorTop(Math.min(window.innerHeight - 80, Math.max(56, rect.top - 12)));
              setColorOpen((v) => !v);
            }}
            title="Tegnefarve"
            aria-label="Vælg tegnefarve"
            className="flex h-8 w-8 items-center justify-center rounded-md transition hover:bg-[#1a2130]"
          >
            <span
              className="h-[17px] w-[17px] rounded-full border-2 border-white/75 shadow-inner"
              style={{ background: color }}
            />
          </button>
          {colorOpen && (
            <div
              style={{ top: colorTop }}
              className="fixed left-12 z-50 grid grid-cols-5 gap-1.5 rounded-lg border border-[#2a3346] bg-[#141925] p-2 shadow-2xl"
            >
              {DRAWING_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    onChangeColor(c);
                    setColorOpen(false);
                  }}
                  className={cn(
                    'h-5 w-5 rounded-full border transition hover:scale-110',
                    color === c ? 'border-white ring-2 ring-[#f0b90b]/60' : 'border-white/15',
                  )}
                  style={{ background: c }}
                  aria-label={`Farve ${c}`}
                />
              ))}
            </div>
          )}
        </div>

        <RailButton active={magnet} onClick={onToggleMagnet} label="Magnet (snap til OHLC)">
          <Magnet className="h-3.5 w-3.5" />
        </RailButton>

        <RailButton active={stayInMode} onClick={onToggleStayInMode} label="Bliv i tegnetilstand">
          <Repeat className="h-3.5 w-3.5" />
        </RailButton>

        <RailButton active={locked} onClick={onToggleLocked} label={locked ? 'Lås tegninger op' : 'Lås alle tegninger'}>
          {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
        </RailButton>

        <RailButton active={hidden} onClick={onToggleHidden} label={hidden ? 'Vis tegninger' : 'Skjul tegninger'}>
          {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </RailButton>

        <RailButton disabled={!canUndo} onClick={onUndo} label="Fortryd" shortcut="Ctrl+Z">
          <Undo2 className="h-3.5 w-3.5" />
        </RailButton>
      </div>

      {/* Bund: Slet / Ryd alle */}
      <div className="mt-1 flex flex-col items-center gap-0.5 border-t border-[#1e2533] pt-1.5">
        <button
          aria-label={hasSelection ? 'Slet valgt tegning' : 'Ryd alle tegninger'}
          disabled={!hasSelection && drawingCount === 0}
          onClick={() => {
            if (hasSelection) {
              onDeleteSelected();
              setConfirmClear(false);
            } else if (confirmClear) {
              onClearAll();
              setConfirmClear(false);
            } else {
              setConfirmClear(true);
            }
          }}
          title={
            hasSelection
              ? 'Slet valgt tegning (Del)'
              : confirmClear
                ? 'Klik igen for at rydde alle tegninger'
                : `Ryd alle tegninger (${drawingCount})`
          }
          className={cn(
            'relative flex h-8 w-8 items-center justify-center rounded-md transition',
            confirmClear
              ? 'bg-[#f6465d] text-white'
              : hasSelection
                ? 'text-[#f6465d] hover:bg-[#f6465d]/15'
                : drawingCount > 0
                  ? 'text-[#8a93a6] hover:bg-[#f6465d]/15 hover:text-[#f6465d]'
                  : 'cursor-not-allowed text-[#3a4356]',
          )}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {drawingCount > 0 && !confirmClear && (
            <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#232a38] px-0.5 text-[9px] font-bold text-[#d1d4dc]">
              {drawingCount > 9 ? '9+' : drawingCount}
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}

function RailButton({
  active,
  disabled,
  onClick,
  label,
  shortcut,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
  shortcut?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        'rail-button flex items-center justify-center rounded-md transition',
        disabled
          ? 'cursor-not-allowed text-[#3a4356]'
          : active
            ? 'bg-accent/15 text-accent'
            : 'text-[#adb6c6] hover:bg-[#1a2130] hover:text-white',
      )}
    >
      {children}
    </button>
  );
}
