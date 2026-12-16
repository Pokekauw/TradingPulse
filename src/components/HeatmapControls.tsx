import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Layers } from 'lucide-react';
import {
  ALL_LEVERAGES,
  type HeatmapSettings,
  type LeverageTier,
} from '../lib/heatmap';
import type { MarketType } from '../lib/aster';
import { cn } from '../utils/cn';

interface HeatmapControlsProps {
  settings: HeatmapSettings;
  onChange: (next: HeatmapSettings) => void;
  marketType: MarketType;
}

export default function HeatmapControls({ settings, onChange, marketType }: HeatmapControlsProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const toggleLeverage = (lev: LeverageTier) => {
    const exists = settings.leverages.includes(lev);
    const next = exists
      ? settings.leverages.length > 1
        ? settings.leverages.filter((l) => l !== lev)
        : settings.leverages
      : [...settings.leverages, lev].sort((a, b) => a - b);
    onChange({ ...settings, leverages: next });
  };

  const isFutures = marketType === 'futures';
  const showLiquidated = settings.showLiquidated !== false;

  return (
    <div ref={wrapRef} className="heat-control relative flex items-center">
      <div className={cn('layer-control', settings.enabled && isFutures && 'is-active')}>
        <button
          type="button"
          title="Likvidations-heatmap"
          aria-pressed={settings.enabled && isFutures}
          onClick={() => onChange({ ...settings, enabled: !settings.enabled })}
          className="layer-button"
        >
          <Layers size={16} />Heatmap
        </button>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="Heatmap-indstillinger"
          aria-expanded={open}
          className="layer-options"
        >
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
        </button>
      </div>

      {open && (
        <div className="heat-menu absolute top-full z-50 mt-1.5 w-[305px] overflow-y-auto rounded-xl border border-[#2a3346] bg-[#131824] p-3.5 shadow-2xl">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#e8eaf0]">Likvidations-heatmap</span>
            <button
              onClick={() => onChange({ ...settings, enabled: !settings.enabled })}
              className={cn(
                'rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider transition',
                settings.enabled ? 'bg-[#16c784]/20 text-[#16c784]' : 'bg-[#232a38] text-[#8a93a6]',
              )}
            >
              {settings.enabled ? 'Aktiv' : 'Fra'}
            </button>
          </div>

          {!isFutures && (
            <p className="mb-3 rounded-md border border-[#f0b90b]/25 bg-[#f0b90b]/10 px-2.5 py-1.5 text-[10.5px] leading-snug text-[#f0b90b]">
              Likvidations-heatmap findes kun på futures-markeder (gearing).
            </p>
          )}

          {/* Leverage-niveauer */}
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6f7a90]">
            Leverage-niveauer
          </p>
          <div className="mb-3 flex flex-wrap gap-1">
            {ALL_LEVERAGES.map((lev) => {
              const active = settings.leverages.includes(lev);
              return (
                <button
                  key={lev}
                  onClick={() => toggleLeverage(lev)}
                  className={cn(
                    'flex-1 rounded-md border px-2 py-1 font-mono text-[11px] font-semibold transition',
                    active
                      ? 'border-[#f0b90b]/60 bg-[#f0b90b]/15 text-[#f0b90b]'
                      : 'border-[#232a38] bg-[#0d1017] text-[#6f7a90] hover:text-white',
                  )}
                >
                  {lev}x
                </button>
              );
            })}
          </div>

          {/* Intensitet */}
          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#6f7a90]">
              <span>Intensitet</span>
              <span className="font-mono text-[#d1d4dc]">{Math.round(settings.opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={100}
              value={Math.round(settings.opacity * 100)}
              onChange={(e) => onChange({ ...settings, opacity: Number(e.target.value) / 100 })}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[#232a38] accent-[#f0b90b]"
            />
          </div>

          {/* Toggles */}
          <div className="space-y-1.5 border-t border-[#1e2533] pt-2.5 text-xs">
            <CheckRow
              label="Vis likviderede zoner (rød)"
              checked={showLiquidated}
              onChange={(v) => onChange({ ...settings, showLiquidated: v })}
            />
            <CheckRow
              label="Vis sideprofil (USD pr. pris)"
              checked={settings.showProfile}
              onChange={(v) => onChange({ ...settings, showProfile: v })}
            />
            <CheckRow
              label="Vis største likvidations-labels"
              checked={settings.showLabels}
              onChange={(v) => onChange({ ...settings, showLabels: v })}
            />
            <CheckRow
              label="Vis live likvidationer (bobler)"
              checked={settings.showLiveLiqs}
              onChange={(v) => onChange({ ...settings, showLiveLiqs: v })}
            />
          </div>

          <p className="mt-2.5 border-t border-[#1e2533] pt-2 text-[10px] leading-relaxed text-[#5f6b80]">
            Likvidationsklynger estimeres fra Aster klines, taker-flow og funding, kalibreret mod live Open Interest. Zoner som prisen allerede har ramt vises i rød.
          </p>
        </div>
      )}
    </div>
  );
}

function CheckRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 text-[#c4cad6] hover:text-white">
      <span className="text-[11.5px]">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 cursor-pointer rounded border-[#2a3346] bg-[#0d1017] accent-[#f0b90b]"
      />
    </label>
  );
}
