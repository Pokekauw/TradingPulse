import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings } from '../lib/technicals';

const GROUPS: { title: string; items: { key: IndicatorKey; label: string; desc: string }[] }[] = [
  {
    title: 'På hovedgrafen',
    items: [
      { key: 'bollinger', label: 'Bollinger Bands', desc: '20 perioder, 2 standardafvigelser' },
      { key: 'vwap', label: 'VWAP', desc: 'Volumenvægtet gennemsnitspris' },
      { key: 'supertrend', label: 'Supertrend', desc: 'ATR 10, faktor 3. Grøn over prisen, lilla under' },
      { key: 'profile', label: 'Volumenprofil', desc: 'Seneste 200 bar fordelt på 40 prisniveauer' },
    ],
  },
  {
    title: 'I egen pane',
    items: [
      { key: 'rsi', label: 'RSI', desc: 'Relativ styrke, 14 perioder' },
      { key: 'macd', label: 'MACD', desc: '12, 26, 9' },
      { key: 'stoch', label: 'Stokastisk', desc: '%K 14, %D 3' },
      { key: 'mcb', label: 'Market Cipher B', desc: 'Tilnærmelse med WaveTrend og MFI. Den originale er proprietær.' },
      { key: 'taker', label: 'Taker-volumen (TBT)', desc: 'Køb- minus salgsvolumen pr. bar' },
    ],
  },
];

interface Props {
  settings: IndicatorSettings;
  onToggle: (key: IndicatorKey) => void;
  onClear: () => void;
}

export default function IndicatorMenu({ settings, onToggle, onClear }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const count = Object.values(settings).filter(Boolean).length;

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <div className={`layer-control ${count ? 'is-active' : ''}`}>
        <button type="button" className="layer-button" aria-expanded={open} onClick={() => setOpen(v => !v)} title="Vælg indikatorer">
          <Activity size={16} />
          Indikatorer
          {count > 0 && <b className="ind-count">{count}</b>}
          <ChevronDown size={13} />
        </button>
      </div>
      {open && (
        <div className="indicator-menu pop-menu" role="dialog" aria-label="Indikatorer">
          {GROUPS.map(group => (
            <div key={group.title} className="ind-group">
              <h4>{group.title}</h4>
              {group.items.map(item => (
                <label key={item.key} className="ind-row">
                  <input type="checkbox" checked={settings[item.key]} onChange={() => onToggle(item.key)} />
                  <span>
                    <strong>{item.label}</strong>
                    <small>{item.desc}</small>
                  </span>
                </label>
              ))}
            </div>
          ))}
          <div className="flex items-center justify-between pt-2">
            <span className="text-[10.5px] text-muted">Indstillinger gemmes i browseren</span>
            <button type="button" className="text-[12px] text-muted hover:text-white" onClick={onClear} disabled={!count}>
              Fjern alle
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
