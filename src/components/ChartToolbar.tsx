import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChartArea, ChartCandlestick, ChartNoAxesColumn, ChartSpline, Check, ChevronDown, History, Maximize, Minimize, Palette, RotateCcw } from 'lucide-react';
import type { MarketType } from '../lib/aster';
import type { HeatmapSettings } from '../lib/heatmap';
import type { IndicatorKey, IndicatorSettings } from '../lib/technicals';
import type { ChartType } from './ChartPanel';
import { DEFAULT_CANDLE_COLORS, type CandleColors } from '../lib/chartSettings';
import HeatmapControls from './HeatmapControls';
import IndicatorMenu from './IndicatorMenu';
import { cn } from '../utils/cn';

const styles = [
  { id: 'candles', label: 'Lysestager', icon: ChartCandlestick },
  { id: 'line', label: 'Linje', icon: ChartSpline },
  { id: 'area', label: 'Areal', icon: ChartArea },
] as const;

interface Props {
  intervals: string[];
  interval: string;
  setInterval: (interval: string) => void;
  type: ChartType;
  changeType: (type: ChartType) => void;
  candleColors: CandleColors;
  onChangeCandleColors: (colors: CandleColors) => void;
  volume: boolean;
  toggleVolume: () => void;
  showTradeMarkers: boolean;
  toggleTradeMarkers: () => void;
  heatmap: HeatmapSettings;
  changeHeatmap: (value: HeatmapSettings) => void;
  marketType: MarketType;
  heatmapSupported: boolean;
  reset: () => void;
  focus: boolean;
  toggleFocus: () => void;
  indicators: IndicatorSettings;
  onToggleIndicator: (key: IndicatorKey) => void;
  onClearIndicators: () => void;
  replayActive: boolean;
  onToggleReplay: () => void;
}

export default function ChartToolbar(props: Props) {
  const { intervals, interval, setInterval, type, changeType, candleColors, onChangeCandleColors, volume, toggleVolume, showTradeMarkers, toggleTradeMarkers, heatmap, changeHeatmap, marketType,
    heatmapSupported, reset, focus, toggleFocus, indicators, onToggleIndicator, onClearIndicators, replayActive, onToggleReplay } = props;
  const [menu, setMenu] = useState(false);
  const [candleColorsOpen, setCandleColorsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const candleColorsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const click = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', click);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', click);
      document.removeEventListener('keydown', key);
    };
  }, [menu]);

  useEffect(() => {
    if (!candleColorsOpen) return;
    const click = (event: PointerEvent) => {
      if (!candleColorsRef.current?.contains(event.target as Node)) setCandleColorsOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCandleColorsOpen(false);
    };
    document.addEventListener('pointerdown', click);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', click);
      document.removeEventListener('keydown', key);
    };
  }, [candleColorsOpen]);

  const Current = styles.find(style => style.id === type)!.icon;
  return (
    <div className="chart-toolbar" aria-label="Diagramværktøjer">
      <div className="periods" role="group" aria-label="Tidsinterval">
        {intervals.map(item => (
          <button key={item} type="button" aria-pressed={interval === item} onClick={() => setInterval(item)}>{item}</button>
        ))}
      </div>
      <label className="period-picker period-compact">
        <select aria-label="Tidsinterval" value={interval} onChange={e => setInterval(e.target.value)}>
          {intervals.map(item => <option key={item}>{item}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-[6px]" size={13} />
      </label>
      <span className="nav-divider" />
      <div className="relative" ref={ref}>
        <button className="type-picker" type="button" onClick={() => setMenu(v => !v)} aria-expanded={menu} title="Diagramtype" aria-label="Diagramtype">
          <Current size={19} />
          <ChevronDown size={13} />
        </button>
        {menu && (
          <div className="type-menu pop-menu">
            {styles.map(({ id, label, icon: Icon }) => (
              <button aria-pressed={type === id} key={id} onClick={() => { changeType(id); setMenu(false); }}>
                <Icon size={17} />
                {label}
                {type === id && <Check className="ml-auto" size={14} />}
              </button>
            ))}
            <a className="mt-1 block border-t border-line px-2 py-2 text-[10px] leading-relaxed text-muted hover:text-white"
              href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
              TradingView Lightweight Charts&trade;<br />Copyright &copy; 2025 TradingView, Inc.
            </a>
          </div>
        )}
      </div>
      <span className="nav-divider" />
      <div className="layers">
        <div className={cn('layer-control', volume && 'is-active')}>
          <button className="layer-button" aria-pressed={volume} onClick={toggleVolume} title="Vis/skjul handelsvolumen">
            <ChartNoAxesColumn size={17} strokeWidth={2.5} />
            Volumen
          </button>
        </div>
        <div className={cn('layer-control', showTradeMarkers && 'is-active')}>
          <button className="layer-button" aria-pressed={showTradeMarkers} onClick={toggleTradeMarkers}
            title="Vis/skjul dine handler på grafen: grøn pil under long, rød pil over short">
            <ArrowLeftRight size={17} strokeWidth={2.5} />
            Handler
          </button>
        </div>
        {type === 'candles' && (
          <div className={cn('layer-control candle-color-control', candleColorsOpen && 'is-active')} ref={candleColorsRef}>
            <button type="button" className="layer-button" aria-expanded={candleColorsOpen} aria-label="Vælg candlefarver"
              title="Vælg farver på stigende og faldende candles" onClick={() => setCandleColorsOpen(value => !value)}>
              <Palette size={16} />
              <span>Farver</span>
            </button>
            {candleColorsOpen && (
              <div className="candle-color-menu pop-menu" aria-label="Candlefarver">
                <strong>Farver på candles</strong>
                <label htmlFor="candle-up-color">
                  <span>Stigende</span>
                  <input id="candle-up-color" type="color" value={candleColors.up}
                    onChange={event => onChangeCandleColors({ ...candleColors, up: event.target.value })} />
                </label>
                <label htmlFor="candle-down-color">
                  <span>Faldende</span>
                  <input id="candle-down-color" type="color" value={candleColors.down}
                    onChange={event => onChangeCandleColors({ ...candleColors, down: event.target.value })} />
                </label>
                <button type="button" onClick={() => onChangeCandleColors({ ...DEFAULT_CANDLE_COLORS })}>Nulstil standardfarver</button>
              </div>
            )}
          </div>
        )}
        {heatmapSupported && <HeatmapControls settings={heatmap} onChange={changeHeatmap} marketType={marketType} />}
        <IndicatorMenu settings={indicators} onToggle={onToggleIndicator} onClear={onClearIndicators} />
        <div className={cn('layer-control replay-control', replayActive && 'is-active')}>
          <button type="button" className="layer-button" aria-pressed={replayActive} onClick={onToggleReplay}
            title={replayActive ? 'Afslut replay' : 'Replay: afspil historik, test strategier og Pine-scripts'} aria-label="Replay">
            <History size={16} />
            <span className="replay-label">Replay</span>
          </button>
        </div>
      </div>
      <div className="chart-actions">
        <button className="icon-button" title="Nulstil zoom" aria-label="Nulstil zoom" onClick={reset}>
          <RotateCcw size={16} />
        </button>
        <button className="icon-button" title={focus ? 'Afslut fokusvisning' : 'Udvid graf'} aria-label={focus ? 'Afslut fokusvisning' : 'Udvid graf'} onClick={toggleFocus}>
          {focus ? <Minimize size={17} /> : <Maximize size={17} />}
        </button>
      </div>
    </div>
  );
}
