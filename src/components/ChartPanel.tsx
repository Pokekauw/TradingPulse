import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { ChevronLeft, ChevronRight, Copy, Crosshair, Edit3, History, Lock, Pause, Play, RefreshCw, SkipBack, SkipForward, Trash2, Unlock, WifiOff, X } from 'lucide-react';
import {
  fetchKlinePages,
  fetchKlines,
  subscribeKline,
  subscribeLiquidations,
  type Kline,
  type LiquidationEvent,
  type MarketInfo,
} from '../lib/aster';
import {
  DEFAULT_POSITION_OPACITY,
  DRAWING_COLORS,
  applyHandleDrag,
  createDrawingId,
  createPositionDrawing,
  hitTestDrawings,
  loadDrawings,
  renderDrawing,
  requiredClicks,
  saveDrawings,
  screenToPoint,
  timeToX,
  type ChartPoint,
  type CoordContext,
  type Drawing,
  type DrawingTool,
  type DrawingType,
  type MainSeries,
} from '../lib/drawings';
import {
  computeLiquidationHeatmap,
  heatmapColorRgba,
  heatmapCssColor,
  queryHeatmapAtPrice,
  sweptHeatmapColorRgba,
  type HeatmapHoverReadout,
  type HeatmapSettings,
  type LiquidationHeatmapModel,
} from '../lib/heatmap';
import { formatChange, formatPrice, formatUsdShort, intervalToSeconds } from '../lib/format';
import { dateTime, getChartCache } from '../lib/cache';
import { DEFAULT_CANDLE_COLORS, type CandleColors } from '../lib/chartSettings';
import { save } from '../lib/storage';
import IndicatorPane from './IndicatorPane';
import ChartContextMenu, { type ChartMenuState, type QuickTradeDraft } from './ChartContextMenu';
import { externalMeta, getExternalBars, subscribeExternalQuote, type ExtQuote } from '../lib/external';
import type { Position } from '../lib/paper';
import type { PineChart } from '../lib/pine';
import type { TradeMarker } from '../lib/tradeMarkers';
import { alignSeriesToTimes, computeIndicators, type IndicatorKey, type IndicatorSettings, type ProfileSpec } from '../lib/technicals';
import { cn } from '../utils/cn';

export type ChartType = 'candles' | 'line' | 'area';

interface ChartPanelProps {
  market: MarketInfo;
  interval: string;
  chartType: ChartType;
  candleColors: CandleColors;
  showVolume: boolean;
  heatmap: HeatmapSettings;
  openInterestUsd: number | null;
  fundingRate: number;
  activeTool: DrawingTool;
  onChangeTool: (tool: DrawingTool) => void;
  drawColor: string;
  onChangeDrawColor: (c: string) => void;
  magnet: boolean;
  stayInMode: boolean;
  drawingsHidden: boolean;
  drawingsLocked: boolean;
  onDrawingMetaChange: (meta: { count: number; hasSelection: boolean; canUndo: boolean }) => void;
  overlays: Drawing[];
  /** Egne handler som grønne/røde pile på grafen. */
  tradeMarkers?: TradeMarker[];
  indicators: IndicatorSettings;
  onToggleIndicator: (key: IndicatorKey) => void;
  pine?: PineChart | null;
  onCandles?: (candles: Kline[], event: 'load' | 'bar' | 'replay') => void;
  onReplayState?: (state: ReplayPublic | null) => void;
  openPosition?: Position | null;
  currentPrice?: number | null;
  heatmapSupported?: boolean;
  focus?: boolean;
  onQuickTrade?: (draft: QuickTradeDraft) => void;
  onUpdatePositionStops?: (positionId: string, sl: number | null, tp: number | null) => void;
  onQuickAlert?: (price: number) => void;
  onToggleDrawingsHidden?: () => void;
  onToggleDrawingsLocked?: () => void;
  onToggleVolume?: () => void;
  onToggleHeatmap?: () => void;
  onClearIndicators?: () => void;
  onToggleFocus?: () => void;
  onNotify?: (title: string, message: string) => void;
  commandRef: React.RefObject<ChartCommands | null>;
}

/** Replay-status som forælderen kan bruge til at pause Pine-botten. */
export interface ReplayPublic {
  active: true;
  phase: 'loading' | 'pick' | 'active' | 'exiting';
  index: number;
  total: number;
  playing: boolean;
  speed: number;
  exiting?: boolean;
  time: number | null;
  fromTime: number | null;
}

interface ReplayState {
  status: 'off' | 'loading' | 'pick' | 'active' | 'exiting';
  index: number;
  total: number;
  playing: boolean;
  speed: number;
  error: string | null;
}

const REPLAY_OFF: ReplayState = { status: 'off', index: 0, total: 0, playing: false, speed: 1, error: null };
export const REPLAY_SPEEDS = [0.5, 1, 2, 5, 10, 25, 50];
function replayLabel(sec: number | undefined, withTime = true): string {
  if (sec === undefined) return '-';
  return new Date(sec * 1000).toLocaleString('da-DK', {
    day: '2-digit', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'UTC',
  });
}

export interface ChartCommands {
  undo: () => void;
  deleteSelected: () => void;
  clearAll: () => void;
  applyColor: (color: string) => void;
  deselect: () => void;
  resetView: () => void;
  toggleReplay: () => void;
  focusTime: (marketId: string, timeSec: number) => void;
}

function colorWithAlpha(color: string, alpha: number): string {
  const raw = color.startsWith('#') ? color.slice(1) : '';
  const normalized = /^[0-9a-f]{6}$/i.test(raw)
    ? raw
    : /^[0-9a-f]{3}$/i.test(raw)
      ? raw.split('').map(char => `${char}${char}`).join('')
      : DEFAULT_CANDLE_COLORS.up.slice(1);
  const value = Number.parseInt(normalized, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red},${green},${blue},${alpha})`;
}

const volColor = (bar: Kline, colors: CandleColors) => colorWithAlpha(
  bar.close >= bar.open ? colors.up : colors.down,
  bar.close >= bar.open ? 0.34 : 0.5,
);

interface TextEditorState {
  x: number;
  y: number;
  point: ChartPoint;
  value: string;
  editingId: string | null;
}

const NO_TRADE_MARKERS: TradeMarker[] = [];
const ENTRY_LONG = '#23cfa1';
const ENTRY_SHORT = '#ff6375';
// Live likvidations-bobler fader ud og fjernes efter denne levetid, så de ikke
// hober sig op og står som røde/grønne prikker i timevis (tidligere blev de
// aldrig fjernet fra listen og blev liggende med min. 28 % opacity).
const LIVE_LIQ_LIFETIME_MS = 120_000;

/**
 * Tegner en handelspil på overlay-canvasen. Indgangspile er fyldte og sidder på
 * den rigtige side af prisen (grøn pil under long, rød pil over short); exit-pile
 * er hule og farves efter resultatet.
 */
function drawTradeMarker(ctx: CanvasRenderingContext2D, x: number, y: number, marker: TradeMarker) {
  const up = marker.kind === 'entry' ? marker.side === 'long' : marker.side === 'short';
  const color = marker.kind === 'entry'
    ? (marker.side === 'long' ? ENTRY_LONG : ENTRY_SHORT)
    : (marker.win ? ENTRY_LONG : ENTRY_SHORT);
  const reach = marker.kind === 'entry' ? 9 : 7;
  const half = marker.kind === 'entry' ? 5 : 4;
  const tip = up ? y + 6 : y - 6;
  const base = up ? y + reach + 6 : y - reach - 6;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, tip);
  ctx.lineTo(x - half, base);
  ctx.lineTo(x + half, base);
  ctx.closePath();
  if (marker.kind === 'entry') {
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = 'rgba(11, 14, 20, 0.72)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

export default function ChartPanel({
  market,
  interval,
  chartType,
  candleColors,
  showVolume,
  heatmap,
  openInterestUsd,
  fundingRate,
  activeTool,
  onChangeTool,
  drawColor,
  onChangeDrawColor,
  magnet,
  stayInMode,
  drawingsHidden,
  drawingsLocked,
  onDrawingMetaChange,
  overlays,
  tradeMarkers = NO_TRADE_MARKERS,
  indicators,
  onToggleIndicator,
  pine,
  onCandles,
  onReplayState,
  openPosition = null,
  currentPrice = null,
  heatmapSupported = false,
  focus = false,
  onQuickTrade,
  onUpdatePositionStops,
  onQuickAlert,
  onToggleDrawingsHidden,
  onToggleDrawingsLocked,
  onToggleVolume,
  onToggleHeatmap,
  onClearIndicators,
  onToggleFocus,
  onNotify,
  commandRef,
}: ChartPanelProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingCanvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenHeatmapRef = useRef<HTMLCanvasElement | null>(null);

  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<MainSeries | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const candlesRef = useRef<Kline[]>([]);
  const rafRef = useRef<number | null>(null);

  const [legend, setLegend] = useState<Kline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setConnected] = useState(false);
  const [cacheTime, setCacheTime] = useState(0);
  const hoveredBar = useRef<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [candleVersion, setCandleVersion] = useState(0); // bumps when new bar closes or initial load
  const [indTick, setIndTick] = useState(0);
  const [replay, setReplay] = useState<ReplayState>(REPLAY_OFF);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderDone, setOlderDone] = useState(false);
  const replayPickMode = replay.status === 'pick';
  const replayRef = useRef(replay);
  const replayFullRef = useRef<Kline[] | null>(null);
  const replayTimerRef = useRef<number | null>(null);
  const replayAccumRef = useRef(0);
  const replayTickRef = useRef(0);
  const replayIndexRef = useRef(0);
  const replayAbortRef = useRef<AbortController | null>(null);
  const replayKeyRef = useRef('');
  const replayStartRef = useRef(1);
  const replayActionsRef = useRef<{ toggle: () => void }>({ toggle: () => undefined });
  const replayPickRef = useRef<(time: unknown, x: number | null) => void>(() => undefined);
  const replayKeyActionsRef = useRef({ play: () => undefined as void, pause: () => undefined as void, step: (_d: number) => undefined as void, exit: () => undefined as void });
  const updateReplay = useCallback((next: ReplayState | ((prev: ReplayState) => ReplayState)) => {
    const value = typeof next === 'function' ? next(replayRef.current) : next;
    replayRef.current = value;
    setReplay(value);
    return value;
  }, []);
  const overlayRef = useRef(new Map<string, ISeriesApi<'Line'>>());
  const profileRef = useRef<ProfileSpec | null>(null);
  const pendingFocusRef = useRef<{ marketId: string; timeSec: number } | null>(null);
  const lastIndTickRef = useRef(0);
  const candleTimes = useMemo(() => candlesRef.current.map(c => c.time), [indTick]);
  const indData = useMemo(() => computeIndicators(candlesRef.current, indicators), [indTick, indicators]);
  const allPanes = useMemo(() => {
    const lastT = candleTimes.length ? candleTimes[candleTimes.length - 1] : Infinity;
    const pinePanes = (pine?.panes ?? []).map(pane => ({
      ...pane,
      series: pane.series.map(se => ({ ...se, data: se.data.filter(pt => pt.time <= lastT) })),
    }));
    return [...indData.panes, ...pinePanes];
  }, [indData.panes, pine?.panes, candleTimes]);

  // Heatmap state/refs (kun likvidationer — ingen ordrebog)
  const liveLiqsRef = useRef<LiquidationEvent[]>([]);
  const [liveLiqCount, setLiveLiqCount] = useState(0);
  const [hoverReadout, setHoverReadout] = useState<HeatmapHoverReadout | null>(null);
  const liqModelRef = useRef<LiquidationHeatmapModel | null>(null);

  // Auto-reset af grafvisning ved skift af asset/interval
  const needsResetRef = useRef(true);
  const viewGenRef = useRef(0);

  // Højrekliksmenu
  const [contextMenu, setContextMenu] = useState<ChartMenuState | null>(null);

  // Drawings state/refs
  const [drawings, setDrawings] = useState<Drawing[]>(() => loadDrawings(market.id));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<Drawing[][]>([]);
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement>(null);

  const drawingsRef = useRef<Drawing[]>(drawings);
  drawingsRef.current = drawings;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const hoveredIdRef = useRef<string | null>(null);
  const draftRef = useRef<Drawing | null>(null);
  const draftStepRef = useRef<number>(0);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const isBrushingRef = useRef<boolean>(false);
  const lastBrushScreenRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    id: string;
    handleIndex: number | null;
    startPt: ChartPoint;
    origPoints: ChartPoint[];
    snapshot: Drawing[];
    moved: boolean;
  } | null>(null);

  const propsRef = useRef({
    market,
    interval,
    chartType,
    candleColors,
    showVolume,
    heatmap,
    activeTool,
    drawColor,
    magnet,
    stayInMode,
    drawingsHidden,
    drawingsLocked,
    onChangeTool,
    overlays,
    tradeMarkers,
    pine,
    onCandles,
    onReplayState,
    onNotify,
  });
  propsRef.current = {
    market,
    interval,
    chartType,
    candleColors,
    showVolume,
    heatmap,
    activeTool,
    drawColor,
    magnet,
    stayInMode,
    drawingsHidden,
    drawingsLocked,
    onChangeTool,
    overlays,
    tradeMarkers,
    pine,
    onCandles,
    onReplayState,
    onNotify,
  };

  const decimals = market.decimals;
  const intervalSec = useMemo(() => intervalToSeconds(interval), [interval]);
  const isFutures = market.marketType === 'futures';
  const replayBusy = replay.status !== 'off';
  const effectiveShowLiq = !replayBusy && heatmap.enabled && isFutures;

  // ─── Synkronisér drawings ved markedsskift ─────────────────────────────────
  const currentMarketIdRef = useRef(market.id);
  useEffect(() => {
    if (currentMarketIdRef.current !== market.id) {
      currentMarketIdRef.current = market.id;
      const loaded = loadDrawings(market.id);
      setDrawings(loaded);
      setSelectedId(null);
      setUndoStack([]);
      draftRef.current = null;
      draftStepRef.current = 0;
      setTextEditor(null);
    }
  }, [market.id]);

  // Gem drawings i localStorage
  useEffect(() => {
    saveDrawings(currentMarketIdRef.current, drawings);
  }, [drawings]);

  // Rapportér metadata til parent (toolbar)
  useEffect(() => {
    onDrawingMetaChange({
      count: drawings.length,
      hasSelection: selectedId !== null,
      canUndo: undoStack.length > 0,
    });
  }, [drawings.length, selectedId, undoStack.length, onDrawingMetaChange]);

  const commitDrawings = useCallback((next: Drawing[], prevSnapshot?: Drawing[]) => {
    const snap = prevSnapshot ?? drawingsRef.current;
    setUndoStack((s) => [...s.slice(-29), snap]);
    setDrawings(next);
  }, []);



  // ─── Koordinat-kontekst ────────────────────────────────────────────────────
  const getCoordCtx = useCallback((): CoordContext | null => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const container = chartContainerRef.current;
    if (!chart || !series || !container) return null;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw <= 0 || ch <= 0) return null;
    const psW = chart.priceScale('right').width();
    const tsH = chart.timeScale().height();
    const width = Math.max(0, cw - psW);
    const height = Math.max(0, ch - tsH);
    const arr = candlesRef.current;
    const currentPrice = arr.length ? arr[arr.length - 1].close : 0;
    return {
      chart,
      series,
      candles: arr,
      intervalSec: intervalToSeconds(propsRef.current.interval),
      width,
      height,
      decimals: propsRef.current.market.decimals,
      currentPrice,
    };
  }, []);

  // ─── Overlay-rendering (heatmap + tegninger) ───────────────────────────────
  const renderOverlays = useCallback(() => {
    const ctx = getCoordCtx();
    const hmCanvas = heatmapCanvasRef.current;
    const drCanvas = drawingCanvasRef.current;
    if (!ctx || !hmCanvas || !drCanvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = ctx;
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);

    // Synkronisér canvas-størrelser med pane (uden akser)
    for (const c of [hmCanvas, drCanvas]) {
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
        c.style.width = `${width}px`;
        c.style.height = `${height}px`;
      }
    }

    const hg = hmCanvas.getContext('2d');
    const dg = drCanvas.getContext('2d');
    if (!hg || !dg) return;

    hg.setTransform(dpr, 0, 0, dpr, 0, 0);
    hg.clearRect(0, 0, width, height);

    dg.setTransform(dpr, 0, 0, dpr, 0, 0);
    dg.clearRect(0, 0, width, height);

    const { heatmap: hm, market: mk, drawingsHidden: hidden } = propsRef.current;
    const showLiq = hm.enabled && mk.marketType === 'futures';

    // ── 1) Heatmap-lag (bag candles, kun likvidationer) ──────────────────────
    if (showLiq && replayRef.current.status === 'off' && width > 10 && height > 10) {
      const liq = liqModelRef.current;
      const off = offscreenHeatmapRef.current;

      if (liq && off && liq.cols > 1) {
        const x0 = timeToX(ctx, liq.times[0]);
        const x1 = timeToX(ctx, liq.times[liq.cols - 1]);
        const yTop = ctx.series.priceToCoordinate(liq.maxPrice);
        const yBot = ctx.series.priceToCoordinate(liq.minPrice);

        if (x0 !== null && x1 !== null && yTop !== null && yBot !== null && yBot > yTop) {
          const barW = Math.max(1, (x1 - x0) / Math.max(1, liq.cols - 1));
          const drawX = x0 - barW * 0.5;
          const drawW = x1 - x0 + barW;
          hg.save();
          hg.imageSmoothingEnabled = true;
          hg.imageSmoothingQuality = 'high';
          hg.drawImage(off, 0, 0, liq.cols, liq.rows, drawX, yTop, drawW, yBot - yTop);

          // Forlæng seneste overlevende likvidationsbånd ud mod højre kant
          const rightEdge = drawX + drawW;
          if (rightEdge < width) {
            hg.globalAlpha = 0.85;
            hg.drawImage(off, liq.cols - 1, 0, 1, liq.rows, rightEdge, yTop, width - rightEdge, yBot - yTop);
          }
          hg.restore();
        }
      }

      // ── Højre sideprofil (likvidations-histogram) ──────────────────────────
      if (hm.showProfile && liq && liq.maxProfile > 0) {
        const maxBarW = Math.min(108, Math.max(52, width * 0.13));
        for (let r = 0; r < liq.rows; r++) {
          const lv = liq.profileLong[r];
          const sv = liq.profileShort[r];
          if (lv <= 0 && sv <= 0) continue;
          const pLow = liq.minPrice + r * liq.step;
          const pHigh = pLow + liq.step;
          const y0 = ctx.series.priceToCoordinate(pHigh);
          const y1 = ctx.series.priceToCoordinate(pLow);
          if (y0 === null || y1 === null || y0 > height || y1 < 0) continue;
          const bh = Math.max(1.2, y1 - y0 - 0.3);

          if (sv > 0) {
            const bw = (sv / liq.maxProfile) * maxBarW;
            hg.fillStyle = heatmapCssColor(Math.min(1, 0.45 + (sv / liq.maxProfile) * 0.55), 0.72);
            hg.fillRect(width - bw, y0, bw, bh);
          }
          if (lv > 0) {
            const bw = (lv / liq.maxProfile) * maxBarW;
            hg.fillStyle = heatmapCssColor(Math.min(1, 0.45 + (lv / liq.maxProfile) * 0.55), 0.72);
            hg.fillRect(width - bw, y0, bw, bh);
          }
        }
      }

      // ── Skarpe labels på største klynger (tegnes på øverste canvas) ────────
      if (hm.showLabels && liq) {
        const usedY: number[] = [];
        const drawClusterTag = (price: number, text: string, bg: string, fg: string) => {
          const y = ctx.series.priceToCoordinate(price);
          if (y === null || y < 14 || y > height - 14) return;
          if (usedY.some((u) => Math.abs(u - y) < 17)) return;
          usedY.push(y);

          dg.save();
          dg.font = '600 9.5px "JetBrains Mono", ui-monospace, monospace';
          const tw = dg.measureText(text).width;
          const padX = 5;
          const w = tw + padX * 2;
          const h = 15;
          const x = width - w - 4;
          dg.fillStyle = bg;
          dg.beginPath();
          dg.roundRect(x, y - h / 2, w, h, 3);
          dg.fill();
          dg.fillStyle = fg;
          dg.textBaseline = 'middle';
          dg.fillText(text, x + padX, y + 0.5);
          dg.restore();
        };

        for (const c of liq.topClusters) {
          const label = `${c.side === 'short' ? '▲' : '▼'} ${formatUsdShort(c.usd)}`;
          drawClusterTag(
            c.price,
            label,
            c.side === 'short' ? 'rgba(250, 204, 21, 0.92)' : 'rgba(34, 211, 238, 0.92)',
            '#0b0e14',
          );
        }
      }

      // ── Live likvidations-bobler ───────────────────────────────────────────
      if (hm.showLiveLiqs && mk.marketType === 'futures' && liveLiqsRef.current.length > 0) {
        const now = Date.now();
        for (const ev of liveLiqsRef.current) {
          const x = timeToX(ctx, Math.floor(ev.time / 1000));
          const y = ctx.series.priceToCoordinate(ev.price);
          if (x === null || y === null || x < -20 || x > width + 20 || y < -20 || y > height + 20) continue;
          const age = (now - ev.time) / 1000;
          const fade = 1 - age / (LIVE_LIQ_LIFETIME_MS / 1000);
          if (fade <= 0) continue;
          const radius = Math.max(3.5, Math.min(14, Math.log10(Math.max(100, ev.notional)) * 2.1 - 2));
          const isLongRekt = ev.side === 'SELL';
          const col = isLongRekt ? `rgba(246,70,93,${fade.toFixed(2)})` : `rgba(22,199,132,${fade.toFixed(2)})`;
          dg.save();
          dg.beginPath();
          dg.arc(x, y, radius + 3, 0, Math.PI * 2);
          dg.fillStyle = isLongRekt ? `rgba(246,70,93,${(fade * 0.22).toFixed(2)})` : `rgba(22,199,132,${(fade * 0.22).toFixed(2)})`;
          dg.fill();
          dg.beginPath();
          dg.arc(x, y, radius, 0, Math.PI * 2);
          dg.fillStyle = col;
          dg.fill();
          dg.strokeStyle = '#0b0e14';
          dg.lineWidth = 1;
          dg.stroke();
          dg.restore();
        }
      }
    }

    // ── 2) Tegninger (ovenpå candles) ────────────────────────────────────────
    if (!hidden) {
      const sid = selectedIdRef.current;
      const hid = hoveredIdRef.current;
      for (const d of drawingsRef.current) {
        renderDrawing(dg, ctx, d, d.id === sid, d.id === hid);
      }
    }
    if (draftRef.current) {
      renderDrawing(dg, ctx, draftRef.current, true, false);
    }

    const prof = profileRef.current;
    if (prof && width > 10) {
      const topVolume = Math.max(...prof.volumes);
      const rowH = (prof.max - prof.min) / prof.volumes.length;
      const barMax = Math.min(150, width * 0.22);
      prof.volumes.forEach((v, i) => {
        if (v <= 0 || topVolume <= 0) return;
        const y0 = ctx.series.priceToCoordinate(prof.min + (i + 1) * rowH);
        const y1 = ctx.series.priceToCoordinate(prof.min + i * rowH);
        if (y0 === null || y1 === null) return;
        const w = (v / topVolume) * barMax;
        dg.fillStyle = 'rgba(226, 232, 240, 0.16)';
        dg.fillRect(width - w, Math.min(y0, y1), w, Math.max(1, Math.abs(y1 - y0) - 1));
      });
    }
    for (const d of propsRef.current.overlays) renderDrawing(dg, ctx, d, false, false);
    const pineMarkers = propsRef.current.pine?.markers;
    if (pineMarkers?.length) {
      for (const mk of pineMarkers) {
        const x = timeToX(ctx, mk.time);
        const y = ctx.series.priceToCoordinate(mk.price);
        if (x === null || y === null || x < -8 || x > width + 8) continue;
        dg.save();
        dg.fillStyle = mk.side === 'buy' ? '#23cfa1' : '#ff6375';
        dg.beginPath();
        if (mk.side === 'buy') {
          dg.moveTo(x, y + 8);
          dg.lineTo(x - 5, y + 17);
          dg.lineTo(x + 5, y + 17);
        } else {
          dg.moveTo(x, y - 8);
          dg.lineTo(x - 5, y - 17);
          dg.lineTo(x + 5, y - 17);
        }
        dg.closePath();
        dg.fill();
        dg.restore();
      }
    }

    // ── Egne handler: grøn pil under long, rød pil over short ────────────────
    const tradeMarkers = propsRef.current.tradeMarkers;
    if (tradeMarkers?.length) {
      for (const marker of tradeMarkers) {
        const x = timeToX(ctx, marker.time);
        const y = ctx.series.priceToCoordinate(marker.price);
        if (x === null || y === null || x < -10 || x > width + 10 || y < -20 || y > height + 20) continue;
        drawTradeMarker(dg, x, y, marker);
      }
    }
  }, [getCoordCtx]);

  const scheduleRender = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      renderOverlays();
    });
  }, [renderOverlays]);

  // ─── Nulstil pris- og tidsskala til nuværende graf ─────────────────────────
  const resetViewToLatest = useCallback(() => {
    const chart = chartRef.current;
    const container = chartContainerRef.current;
    if (!chart || !container) return;
    const compact = container.clientWidth < 550;
    const { showVolume: vol } = propsRef.current;
    const gen = ++viewGenRef.current;
    chart.priceScale('right').applyOptions({
      autoScale: true,
      scaleMargins: { top: 0.135, bottom: vol ? 0.215 : 0.095 },
    });
    try {
      chart.priceScale('').applyOptions({ autoScale: true, scaleMargins: { top: 0.84, bottom: 0 } });
    } catch {
      /* ingen volumen-skala endnu */
    }
    chart.timeScale().applyOptions({
      rightOffset: compact ? 4 : 9,
      barSpacing: compact ? 6 : 9,
    });
    chart.timeScale().resetTimeScale();
    chart.timeScale().scrollToRealTime();
    scheduleRender();
    // Gentag i næste frame efter chartets egen layout/scale-pass, så nyt asset altid viser nutiden.
    window.requestAnimationFrame(() => {
      if (viewGenRef.current !== gen || chartRef.current !== chart) return;
      if (replayRef.current.status === 'pick' || replayRef.current.status === 'active') return;
      chart.priceScale('right').applyOptions({ autoScale: true });
      chart.timeScale().resetTimeScale();
      chart.timeScale().scrollToRealTime();
      scheduleRender();
    });
  }, [scheduleRender]);

  // Rydder alle eksisterende serier og overlay-canvasses (ved skift af asset/interval).
  const clearAllSeries = useCallback(() => {
    const chart = chartRef.current;
    if (chart) {
      for (const s of [mainSeriesRef.current, volumeSeriesRef.current]) {
        if (s) {
          try { chart.removeSeries(s); } catch { /* allerede fjernet */ }
        }
      }
      for (const s of overlayRef.current.values()) {
        try { chart.removeSeries(s); } catch { /* allerede fjernet */ }
      }
    }
    mainSeriesRef.current = null;
    volumeSeriesRef.current = null;
    overlayRef.current.clear();
    profileRef.current = null;
    offscreenHeatmapRef.current = null;
    for (const canvas of [heatmapCanvasRef.current, drawingCanvasRef.current]) {
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  // Centrér grafen omkring et bestemt handelstidspunkt (eller nulstil hvis tæt på nutiden).
  const applyFocusTime = useCallback((timeSec: number, notifyIfOlder = true) => {
    const chart = chartRef.current;
    const data = candlesRef.current;
    if (!chart || data.length === 0) return;
    const lastIdx = data.length - 1;
    let idx = lastIdx;
    for (let i = 0; i < data.length; i++) {
      if (data[i].time >= timeSec) { idx = i; break; }
    }
    const older = timeSec < data[0].time - intervalToSeconds(propsRef.current.interval);
    if (older) {
      idx = 0;
      if (notifyIfOlder) {
        propsRef.current.onNotify?.(
          'Ældre handel',
          'Handlen ligger før de seneste hentede barer. Skift til en højere timeframe (f.eks. 1h eller 4h) for at se den.',
        );
      }
    }
    const from = Math.max(-2, idx - 55);
    const to = lastIdx - idx <= 20 ? lastIdx + 9 : Math.min(lastIdx + 9, idx + 45);
    viewGenRef.current++;
    chart.priceScale('right').applyOptions({ autoScale: true });
    try {
      chart.timeScale().setVisibleLogicalRange({ from, to });
    } catch {
      resetViewToLatest();
    }
    scheduleRender();
    wrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [resetViewToLatest, scheduleRender]);

  // Eksponér kommandoer til toolbar/shortcuts
  useEffect(() => {
    commandRef.current = {
      toggleReplay: () => replayActionsRef.current.toggle(),
      resetView: () => {
        pendingFocusRef.current = null;
        resetViewToLatest();
      },
      focusTime: (marketId: string, timeSec: number) => {
        if (marketId === propsRef.current.market.id && candlesRef.current.length > 0 && !needsResetRef.current) {
          pendingFocusRef.current = null;
          applyFocusTime(timeSec);
        } else {
          pendingFocusRef.current = { marketId, timeSec };
          wrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      },
      undo: () => {
        setUndoStack((stack) => {
          if (stack.length === 0) return stack;
          const prev = stack[stack.length - 1];
          setDrawings(prev);
          setSelectedId(null);
          return stack.slice(0, -1);
        });
      },
      deleteSelected: () => {
        const sid = selectedIdRef.current;
        if (!sid) return;
        commitDrawings(drawingsRef.current.filter((d) => d.id !== sid));
        setSelectedId(null);
      },
      clearAll: () => {
        if (drawingsRef.current.length === 0) return;
        commitDrawings([]);
        setSelectedId(null);
      },
      applyColor: (color: string) => {
        const sid = selectedIdRef.current;
        if (!sid) return;
        const target = drawingsRef.current.find((d) => d.id === sid);
        if (!target || target.type === 'long' || target.type === 'short' || target.type === 'fib') return;
        commitDrawings(drawingsRef.current.map((d) => (d.id === sid ? { ...d, color } : d)));
      },
      deselect: () => {
        setSelectedId(null);
        draftRef.current = null;
        draftStepRef.current = 0;
        scheduleRender();
      },
    };
    return () => {
      commandRef.current = null;
    };
  }, [applyFocusTime, commandRef, commitDrawings, resetViewToLatest, scheduleRender]);

  // ─── Byg chart-serier ──────────────────────────────────────────────────────
  const buildSeries = useCallback((preserveRange = true) => {
    const chart = chartRef.current;
    if (!chart) return;
    const { chartType: ct, candleColors: colors, showVolume: vol, market: mk } = propsRef.current;
    const data = candlesRef.current;
    const shouldReset = !preserveRange || needsResetRef.current;
    const range = shouldReset ? null : chart.timeScale().getVisibleLogicalRange();
    chart.priceScale('right').applyOptions({
      ...(shouldReset ? { autoScale: true } : {}),
      scaleMargins: { top: 0.135, bottom: vol ? 0.215 : 0.095 },
    });
    const minMove = mk.tickSize > 0 ? mk.tickSize : Math.pow(10, -mk.decimals);
    const priceFormat = { type: 'price' as const, precision: mk.decimals, minMove };

    for (const s of [mainSeriesRef.current, volumeSeriesRef.current]) {
      if (s) {
        try {
          chart.removeSeries(s);
        } catch {
          /* allerede fjernet */
        }
      }
    }
    mainSeriesRef.current = null;
    volumeSeriesRef.current = null;

    if (ct === 'candles') {
      mainSeriesRef.current = chart.addSeries(CandlestickSeries, {
        upColor: colors.up,
        downColor: colors.down,
        wickUpColor: colors.up,
        wickDownColor: colors.down,
        borderVisible: false,
        priceFormat,
      });
      mainSeriesRef.current.setData(
        data.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
    } else if (ct === 'line') {
      mainSeriesRef.current = chart.addSeries(LineSeries, {
        color: '#f0b90b',
        lineWidth: 2,
        priceFormat,
      });
      mainSeriesRef.current.setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    } else {
      mainSeriesRef.current = chart.addSeries(AreaSeries, {
        lineColor: '#f0b90b',
        lineWidth: 2,
        topColor: 'rgba(240,185,11,0.28)',
        bottomColor: 'rgba(240,185,11,0.02)',
        priceFormat,
      });
      mainSeriesRef.current.setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    }

    if (vol) {
      volumeSeriesRef.current = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '',
        lastValueVisible: false,
        priceLineVisible: false,
      });
      chart.priceScale('').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      volumeSeriesRef.current.setData(
        data.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: volColor(c, colors),
        })),
      );
    }

    if (shouldReset && data.length > 0 && replayRef.current.status !== 'pick' && replayRef.current.status !== 'active') {
      needsResetRef.current = false;
      resetViewToLatest();
    } else if (range) {
      chart.timeScale().setVisibleLogicalRange(range);
      scheduleRender();
    } else {
      scheduleRender();
    }
  }, [resetViewToLatest, scheduleRender]);

  // Nulstil indData-tick og synkroniseret prisakse-bredde ved markedsskift så gamle indikator-overlays aldrig genbruges.
  useEffect(() => {
    chartRef.current?.priceScale('right').applyOptions({ minimumWidth: 74 });
    setIndTick(t => t + 1);
  }, [market.id, interval]);

  useEffect(() => {
    if (allPanes.length === 0) {
      chartRef.current?.priceScale('right').applyOptions({ minimumWidth: 74 });
    }
  }, [allPanes.length]);

  // ─── Opret chart én gang ───────────────────────────────────────────────────
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      localization: {
        locale: 'da-DK',
        priceFormatter: (value: number) => formatPrice(value, propsRef.current.market.decimals),
        timeFormatter: (time: unknown) => new Date(Number(time) * 1000).toISOString().slice(0, 16).replace('T', ' '),
      },
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#929db1',
        fontFamily: "'Inter', system-ui, sans-serif",
        fontSize: 12,
      },
      grid: {
        vertLines: { color: 'rgba(111,130,159,0.105)' },
        horzLines: { color: 'rgba(111,130,159,0.11)' },
      },
      rightPriceScale: {
        borderColor: '#212732',
        minimumWidth: 74,
        scaleMargins: { top: 0.135, bottom: 0.215 },
      },
      timeScale: {
        borderColor: '#1e2533',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: container.clientWidth < 550 ? 4 : 9,
        barSpacing: container.clientWidth < 550 ? 6 : 9,
        minBarSpacing: 2,
        tickMarkFormatter: (time: unknown, type: number) => {
          const date = new Date(Number(time) * 1000);
          return type >= 3 ? date.toISOString().slice(11, 16) : date.toLocaleDateString('da-DK', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        },
      },
      crosshair: {
        mode: 0,
        vertLine: { color: 'rgba(148,163,184,0.45)', style: 2, labelBackgroundColor: '#232a38' },
        horzLine: { color: 'rgba(148,163,184,0.45)', style: 2, labelBackgroundColor: '#232a38' },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, vertTouchDrag: false, horzTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    });
    chartRef.current = chart;

    const resize = () => {
      const { clientWidth, clientHeight } = container;
      if (clientWidth > 0 && clientHeight > 0) {
        chart.applyOptions({ width: clientWidth, height: clientHeight });
        scheduleRender();
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleRender);
    chart.timeScale().subscribeSizeChange(scheduleRender);
    chart.subscribeClick((param) => {
      replayPickRef.current(param.time, param.point?.x ?? null);
    });

    chart.subscribeCrosshairMove((param) => {
      const arr = candlesRef.current;
      hoveredBar.current = typeof param.time === 'number' ? param.time : null;
      if (!param.time) {
        setLegend(arr[arr.length - 1] ?? null);
      } else {
        const candle = arr.find((c) => c.time === param.time);
        setLegend(candle ?? arr[arr.length - 1] ?? null);
      }

      // Heatmap hover-aflæsning (kun likvidationer + evt. historisk likvideret ved markøren)
      if (
        propsRef.current.heatmap.enabled &&
        propsRef.current.market.marketType === 'futures' &&
        replayRef.current.status === 'off' &&
        param.point &&
        mainSeriesRef.current &&
        arr.length > 0
      ) {
        const p = mainSeriesRef.current.coordinateToPrice(param.point.y);
        if (p !== null && isFinite(p)) {
          const cur = arr[arr.length - 1].close;
          const hoverTime = typeof param.time === 'number' ? param.time : null;
          setHoverReadout(queryHeatmapAtPrice(liqModelRef.current, p, cur, hoverTime));
          return;
        }
      }
      setHoverReadout(null);
    });

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volumeSeriesRef.current = null;
    };
  }, [scheduleRender]);

  // Cached charts are labelled and never passed to the live signal scanner.
  // Kursdata: Aster-klines (live med cache) eller medfølgende dagskurser for aktier og valuta.
  useEffect(() => {
    const ac = new AbortController();
    const external = market.provider === 'tv';
    const key = `${market.id}:${interval}`;
    // Skift af marked/timeframe eller genindlæsning afbryder en aktiv replay.
    if (replayRef.current.status === 'loading' || replayRef.current.status === 'pick' || replayRef.current.status === 'active') {
      if (replayTimerRef.current !== null) { window.clearInterval(replayTimerRef.current); replayTimerRef.current = null; }
      replayAbortRef.current?.abort();
      replayFullRef.current = null;
      updateReplay(REPLAY_OFF);
      propsRef.current.onReplayState?.(null);
    }
    let streaming = false;
    let loaded = false;
    let hasFresh = false;
    let announced = false;
    let lastUpdate = 0;
    let refreshing = false;
    let lastSave = 0;
    let stopExternal: (() => void) | null = null;
    const seconds = intervalToSeconds(interval);

    // Nulstil altid grafvisning, serier og gamle indikatorer ved skift af asset/interval.
    needsResetRef.current = true;
    clearAllSeries();
    setContextMenu(null);
    setError(null);
    setLegend(null);
    setCacheTime(0);
    setLoading(true);
    candlesRef.current = [];
    hoveredBar.current = null;
    liqModelRef.current = null;
    setLiqSummary(null);
    liveLiqsRef.current = [];
    setLiveLiqCount(0);
    setHoverReadout(null);
    setConnected(external);

    const plot = (data: Kline[], isFresh: boolean) => {
      if (replayRef.current.status === 'loading' || replayRef.current.status === 'pick' || replayRef.current.status === 'active') return;
      const isFirstFresh = isFresh && !hasFresh;
      const shouldReset = !loaded || isFirstFresh || replayRef.current.status === 'exiting';
      if (replayRef.current.status === 'exiting') {
        replayFullRef.current = null;
        updateReplay(REPLAY_OFF);
        propsRef.current.onReplayState?.(null);
      }
      if (shouldReset) needsResetRef.current = true;
      candlesRef.current = data;
      const pendingFocus = pendingFocusRef.current;
      const hasPendingFocus = !!pendingFocus && pendingFocus.marketId === propsRef.current.market.id;
      if (hasPendingFocus) needsResetRef.current = false;
      buildSeries(!shouldReset || hasPendingFocus);
      if (hasPendingFocus && pendingFocus) {
        if (isFresh) pendingFocusRef.current = null;
        window.requestAnimationFrame(() => applyFocusTime(pendingFocus.timeSec, isFresh));
      }
      if (isFirstFresh) hasFresh = true;
      setLegend(data[data.length - 1]);
      setCandleVersion(v => v + 1);
      lastIndTickRef.current = Date.now();
      setIndTick(t => t + 1);
      setError(null);
      setLoading(false);
      loaded = true;
      if (!announced) {
        announced = true;
        propsRef.current.onCandles?.(data.slice(), 'load');
      } else if (isFirstFresh) {
        propsRef.current.onCandles?.(data.slice(), 'load');
      }
      scheduleRender();
    };

    if (external) {
      const bars = getExternalBars(market, interval);
      if (!bars.length) {
        setError(`Ingen dagskurser for ${market.base}.`);
        setLoading(false);
        return () => ac.abort();
      }
      plot(bars, true);
      const updateLast = (q: ExtQuote) => {
        if (replayRef.current.status !== 'off') return;
        const arr = candlesRef.current;
        const last = arr[arr.length - 1];
        if (!last) return;
        const k: Kline = { ...last, close: q.mid, high: Math.max(last.high, q.mid), low: Math.min(last.low, q.mid) };
        arr[arr.length - 1] = k;
        const time = k.time as UTCTimestamp;
        const main = mainSeriesRef.current;
        if (main?.seriesType() === 'Candlestick') {
          (main as ISeriesApi<'Candlestick'>).update({ time, open: k.open, high: k.high, low: k.low, close: k.close });
        } else if (main) {
          (main as ISeriesApi<'Line'> | ISeriesApi<'Area'>).update({ time, value: k.close });
        }
        volumeSeriesRef.current?.update({ time, value: k.volume, color: volColor(k, propsRef.current.candleColors) });
        setLegend(k);
        setCandleVersion(v => v + 1);
        setIndTick(t => t + 1);
        scheduleRender();
      };
      stopExternal = subscribeExternalQuote(market.id, updateLast);
      return () => {
        ac.abort();
        stopExternal?.();
      };
    }

    const cached = getChartCache(key);
    if (cached.data.length) {
      setCacheTime(cached.at);
      plot([...cached.data], false);
    }

    const persist = () => {
      const at = Date.now();
      if (at - lastSave < 30_000) return;
      lastSave = at;
      save('tradepulse-last-chart', { key, at, data: candlesRef.current });
    };
    const apply = (k: Kline, closed = false) => {
      if (replayRef.current.status !== 'off') return;
      const arr = candlesRef.current;
      const last = arr[arr.length - 1];
      if (!last || last.time > k.time) return;
      const newBar = k.time > last.time;
      if (newBar) arr.push(k);
      else arr[arr.length - 1] = k;
      if (arr.length > 1000) {
        arr.splice(0, 100);
        buildSeries();
      }
      const time = k.time as UTCTimestamp;
      const main = mainSeriesRef.current;
      if (main?.seriesType() === 'Candlestick') {
        (main as ISeriesApi<'Candlestick'>).update({ time, open: k.open, high: k.high, low: k.low, close: k.close });
      } else if (main) {
        (main as ISeriesApi<'Line'> | ISeriesApi<'Area'>).update({ time, value: k.close });
      }
      volumeSeriesRef.current?.update({ time, value: k.volume, color: volColor(k, propsRef.current.candleColors) });
      if (!hoveredBar.current || hoveredBar.current === k.time) setLegend(k);
      if (newBar || closed) {
        setCandleVersion(v => v + 1);
        lastIndTickRef.current = Date.now();
        setIndTick(t => t + 1);
        propsRef.current.onCandles?.(arr.slice(), 'bar');
      } else {
        const nowMs = Date.now();
        if (nowMs - lastIndTickRef.current >= 1000) {
          lastIndTickRef.current = nowMs;
          setIndTick(t => t + 1);
        }
      }
      scheduleRender();
    };

    const refresh = async (full: boolean) => {
      if (refreshing || replayRef.current.status === 'loading' || replayRef.current.status === 'pick' || replayRef.current.status === 'active') return;
      refreshing = true;
      try {
        const data = await fetchKlines(market.marketType, market.symbol, interval, full ? 500 : 3, ac.signal);
        if (ac.signal.aborted) return;
        if (!data.length) throw new Error('Ingen kurser');
        if (full) plot(data, true);
        else if (!streaming || Date.now() - lastUpdate > 12_000) data.forEach(bar => apply(bar));
        loaded = true;
        lastUpdate = Date.now();
        setCacheTime(0);
        persist();
      } catch {
        if (ac.signal.aborted) return;
        if (!candlesRef.current.length) {
          setError(`Kunne ikke hente ${market.base}/${market.quote} fra Aster DEX.`);
          setLoading(false);
        } else if (!streaming) {
          setCacheTime(lastUpdate || cached.at);
        }
      } finally {
        refreshing = false;
      }
    };

    const start = window.setTimeout(() => void refresh(true), 0);
    const poll = window.setInterval(() => {
      if (!loaded || !streaming || Date.now() - lastUpdate > 20_000) void refresh(!loaded || Date.now() - lastUpdate > seconds * 2000);
    }, 15_000);
    const unsubscribe = subscribeKline(market.marketType, market.symbol, interval, k => {
      if (ac.signal.aborted || !loaded || replayRef.current.status !== 'off') return;
      const arr = candlesRef.current;
      if (k.time - arr[arr.length - 1].time > seconds) {
        void refresh(true);
        return;
      }
      lastUpdate = Date.now();
      setCacheTime(0);
      apply(k, k.closed);
      persist();
    }, connected => {
      streaming = connected;
      setConnected(connected);
    });
    return () => {
      ac.abort();
      window.clearInterval(poll);
      window.clearTimeout(start);
      unsubscribe();
    };
  }, [market.id, market.provider, market.marketType, market.symbol, market.base, market.quote, interval, reloadKey, applyFocusTime, buildSeries, clearAllSeries, scheduleRender]);

  // ─── Replay: afspil historik, step og test Pine undervejs ───────────────────
  function stopReplayTicker() {
    if (replayTimerRef.current !== null) {
      window.clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
    }
  }

  function publishReplay(exiting = false) {
    const full = replayFullRef.current;
    const r = replayRef.current;
    const status = r.status as ReplayState['status'];
    const leaving = exiting || status === 'exiting';
    propsRef.current.onReplayState?.({
      active: true, phase: leaving ? 'exiting' : status === 'loading' || status === 'pick' ? status : 'active',
      index: replayIndexRef.current, total: full?.length ?? r.total,
      playing: r.playing, speed: r.speed, exiting: leaving,
      time: full?.[replayIndexRef.current]?.time ?? null, fromTime: full?.[0]?.time ?? null,
    });
  }

  function renderReplayFrame(index: number, follow: boolean, initial = false) {
    const full = replayFullRef.current;
    if (!full || full.length < 2) return;
    const r = replayRef.current;
    if ((r.status as ReplayState['status']) !== 'active') return;
    const safe = Math.max(1, Math.min(full.length - 1, Math.floor(index)));
    const slice = full.slice(0, safe + 1);
    replayIndexRef.current = safe;
    candlesRef.current = slice;
    hoveredBar.current = null;
    buildSeries();
    setLegend(slice[slice.length - 1]);
    setCandleVersion(v => v + 1);
    setIndTick(t => t + 1);
    setCacheTime(0);
    setError(null);
    setLoading(false);
    updateReplay(prev => prev.status === 'active'
      ? { ...prev, index: safe }
      : { ...prev, status: 'active', index: safe, total: full.length });
    publishReplay(false);
    propsRef.current.onCandles?.(slice.slice(), 'replay');
    window.requestAnimationFrame(() => {
      const chart = chartRef.current;
      if (!chart) return;
      try {
        if (initial) chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, safe - 110), to: safe + 9 });
        else if (follow) {
          // Følg kun med, hvis brugeren ikke har panoreret væk fra højre kant.
          const range = chart.timeScale().getVisibleLogicalRange();
          if (!range || range.to >= safe - 14) chart.timeScale().scrollToRealTime();
        }
      } catch {
        /* tidsaksen kan være midt i en opdatering */
      }
      scheduleRender();
    });
    scheduleRender();
  }

  function startReplayTicker() {
    stopReplayTicker();
    replayAccumRef.current = 0;
    replayTickRef.current = performance.now();
    replayTimerRef.current = window.setInterval(() => {
      const full = replayFullRef.current;
      const r = replayRef.current;
      if (!full || r.status !== 'active' || !r.playing) {
        stopReplayTicker();
        return;
      }
      const now = performance.now();
      const elapsed = Math.min(500, now - replayTickRef.current);
      replayTickRef.current = now;
      // 1x = 2 barer pr. sekund. Højere hastigheder springer flere barer pr. tick.
      replayAccumRef.current += (elapsed / 1000) * (2 * r.speed);
      const advance = Math.floor(replayAccumRef.current);
      if (advance < 1) return;
      replayAccumRef.current -= advance;
      const next = Math.min(full.length - 1, replayIndexRef.current + advance);
      renderReplayFrame(next, true);
      if (next >= full.length - 1) {
        stopReplayTicker();
        updateReplay(prev => ({ ...prev, playing: false, index: next }));
        publishReplay(false);
      }
    }, 80);
  }

  function playReplay() {
    const r = replayRef.current;
    if (r.status !== 'active') return;
    if (r.index >= r.total - 1) renderReplayFrame(replayStartRef.current, true, true);
    updateReplay(prev => ({ ...prev, playing: true }));
    startReplayTicker();
    publishReplay(false);
  }

  function pauseReplay() {
    if (replayRef.current.status !== 'active') return;
    stopReplayTicker();
    updateReplay(prev => ({ ...prev, playing: false }));
    publishReplay(false);
  }

  function stepReplay(delta: number) {
    const r = replayRef.current;
    if (r.status !== 'active') return;
    stopReplayTicker();
    updateReplay(prev => ({ ...prev, playing: false }));
    renderReplayFrame(replayIndexRef.current + delta, true);
    publishReplay(false);
  }

  function seekReplay(index: number) {
    const r = replayRef.current;
    if (r.status !== 'active') return;
    stopReplayTicker();
    updateReplay(prev => ({ ...prev, playing: false }));
    renderReplayFrame(index, true);
    publishReplay(false);
  }

  function changeReplaySpeed(speed: number) {
    if (replayRef.current.status !== 'active') return;
    updateReplay(prev => ({ ...prev, speed }));
    if (replayRef.current.playing) {
      replayAccumRef.current = 0;
      replayTickRef.current = performance.now();
    }
    publishReplay(false);
  }

  async function startReplay(targetTime?: number | null) {
    if (replayRef.current.status !== 'off' || loading || error) return;
    const source = candlesRef.current;
    if (source.length < 20) return;
    propsRef.current.onChangeTool('select');
    stopReplayTicker();
    replayAbortRef.current?.abort();
    const ac = new AbortController();
    replayAbortRef.current = ac;
    const key = `${market.id}|${interval}`;
    replayKeyRef.current = key;
    replayFullRef.current = null;
    setOlderDone(false);
    setOlderLoading(false);
    const speed = replayRef.current.speed || 1;
    updateReplay({ status: 'loading', index: 0, total: 0, playing: false, speed, error: null });
    publishReplay(false);
    let data: Kline[] | null = null;
    if (market.provider === 'tv') {
      data = getExternalBars(market, interval).map(c => ({ ...c }));
    } else {
      try {
        data = await fetchKlinePages(market.marketType, market.symbol, interval, 8, ac.signal);
      } catch {
        data = null;
      }
    }
    if (ac.signal.aborted || (replayRef.current.status as ReplayState['status']) !== 'loading' || replayKeyRef.current !== key) return;
    if (!data || data.length < 20) data = source.map(c => ({ ...c }));
    if (!data || data.length < 20) {
      updateReplay(REPLAY_OFF);
      propsRef.current.onReplayState?.(null);
      setError('Kunne ikke hente nok historik til replay på dette marked.');
      return;
    }
    replayFullRef.current = data;
    replayAccumRef.current = 0;
    if (typeof targetTime === 'number' && Number.isFinite(targetTime)) {
      let idx = data.findIndex(c => c.time >= targetTime);
      if (idx === -1) idx = data.length - 2;
      const safe = Math.max(1, Math.min(data.length - 2, idx));
      replayStartRef.current = safe;
      updateReplay(prev => ({ ...prev, status: 'active', index: safe, total: data!.length, playing: false, error: null }));
      chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
      renderReplayFrame(safe, true, true);
      return;
    }
    showPickFrame();
  }

  /** Viser hele den hentede historik og lader brugeren klikke startpunktet på grafen. */
  function showPickFrame(focus?: number) {
    const full = replayFullRef.current;
    if (!full || full.length < 3) return;
    stopReplayTicker();
    hoveredBar.current = null;
    candlesRef.current = full;
    buildSeries();
    const last = full.length - 1;
    setLegend(full[last]);
    setCandleVersion(v => v + 1);
    setIndTick(t => t + 1);
    setCacheTime(0);
    setError(null);
    setLoading(false);
    replayIndexRef.current = last;
    updateReplay(prev => ({ ...prev, status: 'pick', playing: false, total: full.length, index: last, error: null }));
    publishReplay(false);
    scheduleRender();
    window.requestAnimationFrame(() => {
      const chart = chartRef.current;
      if (!chart || replayRef.current.status !== 'pick') return;
      try {
        chart.priceScale('right').applyOptions({ autoScale: true });
        if (focus === undefined) chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, last - 420), to: last + 6 });
        else chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, focus - 90), to: Math.min(last + 6, focus + 120) });
      } catch {
        /* tidsaksen kan være midt i en opdatering */
      }
      scheduleRender();
    });
  }

  /** Brugeren har klikket en bar: alt til højre skjules, og tælleren står klar ved det valgte punkt. */
  function selectReplayStart(index: number) {
    const full = replayFullRef.current;
    if (!full || replayRef.current.status !== 'pick') return;
    const safe = Math.max(1, Math.min(full.length - 2, Math.floor(index)));
    stopReplayTicker();
    replayAccumRef.current = 0;
    replayStartRef.current = safe;
    updateReplay(prev => ({ ...prev, status: 'active', index: safe, total: full.length, playing: false, error: null }));
    chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
    renderReplayFrame(safe, true, true);
  }

  /** Skift startpunkt: vis historikken igen, så et nyt sted kan klikkes. */
  function reselectReplay() {
    if (replayRef.current.status !== 'active') return;
    showPickFrame(replayStartRef.current);
  }

  /** Henter endnu ældre historik bagud fra den ældste bar, vi allerede har. */
  async function loadOlderReplay() {
    const r = replayRef.current;
    const full = replayFullRef.current;
    if (olderLoading || !full || full.length === 0) return;
    const status = r.status as ReplayState['status'];
    if (status !== 'pick' || market.provider === 'tv') return;
    const key = `${market.id}|${interval}`;
    const oldest = full[0].time;
    setOlderLoading(true);
    const ac = new AbortController();
    replayAbortRef.current?.abort();
    replayAbortRef.current = ac;
    try {
      const older = await fetchKlinePages(market.marketType, market.symbol, interval, 8, ac.signal, oldest * 1000 - 1);
      if (ac.signal.aborted || replayKeyRef.current !== key || !replayFullRef.current) return;
      const seen = new Set(full.map(b => b.time));
      const fresh = older.filter(b => !seen.has(b.time));
      if (fresh.length === 0) {
        setOlderDone(true);
        return;
      }
      const merged = [...fresh, ...full];
      const added = merged.length - full.length;
      if (replayKeyRef.current !== key || (replayRef.current.status as ReplayState['status']) !== 'pick') return;
      replayFullRef.current = merged;
      // Vis de nye, ældre barer omkring sammenføjningen, så de kan ses og vælges.
      showPickFrame(Math.max(0, added - 1));
      setOlderLoading(false);
    } catch {
      if (!ac.signal.aborted) setOlderDone(true);
    } finally {
      if (!ac.signal.aborted) setOlderLoading(false);
    }
  }

  function exitReplay() {
    const r = replayRef.current;
    if (r.status === 'off' || r.status === 'exiting') return;
    stopReplayTicker();
    replayAbortRef.current?.abort();
    if (r.status === 'loading') {
      replayFullRef.current = null;
      updateReplay(REPLAY_OFF);
      propsRef.current.onReplayState?.(null);
      return;
    }
    updateReplay(prev => ({ ...prev, status: 'exiting', playing: false }));
    publishReplay(true);
    replayFullRef.current = null;
    setReloadKey(k => k + 1);
  }

  async function toggleReplay() {
    const status = replayRef.current.status + '';
    if (status === 'off') await startReplay();
    else if (status === 'loading' || status === 'pick' || status === 'active') exitReplay();
  }

  replayActionsRef.current = { toggle: () => { void toggleReplay(); } };
  replayKeyActionsRef.current = { play: playReplay, pause: pauseReplay, step: stepReplay, exit: exitReplay };
  // Klik i grafen i vælgetilstand: find barrens tid og brug den som startpunkt.
  replayPickRef.current = (time, x) => {
    if (replayRef.current.status !== 'pick') return;
    const full = replayFullRef.current;
    if (!full || full.length < 3) return;
    let idx = -1;
    if (typeof time === 'number') idx = full.findIndex(c => c.time === time);
    if (idx < 0 && x !== null) {
      const logical = chartRef.current?.timeScale().coordinateToLogical(x) ?? null;
      if (logical !== null) idx = Math.round(logical);
    }
    if (idx < 0) return;
    selectReplayStart(idx);
  };

  // Tastatur: mellemrum = afspil/pause, piletaster = step, Esc = afslut replay.
  useEffect(() => {
    function onReplayKey(e: KeyboardEvent) {
      const r = replayRef.current;
      const status = r.status as ReplayState['status'];
      if (status === 'off' || status === 'exiting') return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [contenteditable]')) return;
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        replayKeyActionsRef.current.exit();
      } else if (e.key === ' ' && status === 'active') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (r.playing) replayKeyActionsRef.current.pause();
        else replayKeyActionsRef.current.play();
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && status === 'active') {
        e.preventDefault();
        e.stopImmediatePropagation();
        replayKeyActionsRef.current.step(e.key === 'ArrowRight' ? 1 : -1);
      }
    }
    window.addEventListener('keydown', onReplayKey, true);
    return () => window.removeEventListener('keydown', onReplayKey, true);
  }, []);

  // ─── Indikatorer: tekniske lag, Pine-lag og volumenprofil ──────────────────
  useEffect(() => {
    profileRef.current = indData.profile;
    const chart = chartRef.current;
    if (!chart) return;
    const map = overlayRef.current;
    if (candlesRef.current.length === 0) {
      for (const s of map.values()) {
        try { chart.removeSeries(s); } catch { /* allerede fjernet */ }
      }
      map.clear();
      profileRef.current = null;
      return;
    }
    const specs = [...indData.overlays, ...(pine?.overlays ?? [])];
    const wanted = new Set(specs.map(o => o.key));
    for (const [key, series] of Array.from(map.entries())) {
      if (!wanted.has(key)) {
        chart.removeSeries(series);
        map.delete(key);
      }
    }
    const lastVisibleT = candlesRef.current[candlesRef.current.length - 1]?.time ?? Infinity;
    for (const spec of specs) {
      let series = map.get(spec.key);
      if (!series) {
        series = chart.addSeries(LineSeries, {
          color: spec.color,
          lineWidth: spec.lineWidth,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat: { type: 'price', precision: decimals, minMove: Math.pow(10, -decimals) },
        });
        map.set(spec.key, series);
      } else {
        series.applyOptions({
          color: spec.color,
          lineWidth: spec.lineWidth,
          priceFormat: { type: 'price', precision: decimals, minMove: Math.pow(10, -decimals) },
        });
      }
      const aligned = alignSeriesToTimes(candleTimes, spec.data.filter(p => p.time <= lastVisibleT));
      series.setData(
        aligned.map(p => (p.value === undefined ? { time: p.time as UTCTimestamp } : { time: p.time as UTCTimestamp, value: p.value })),
      );
    }
    scheduleRender();
  }, [indData, candleTimes, pine, decimals, scheduleRender]);

  // Genopbyg serier ved chartType / showVolume-skift (bevar zoom, medmindre nyt asset er på vej)
  useEffect(() => {
    if (candlesRef.current.length > 0 && !needsResetRef.current) buildSeries(true);
  }, [chartType, candleColors, showVolume, buildSeries]);

  // ─── Heatmap: Live likvidationer (forceOrder WS) ───────────────────────────
  useEffect(() => {
    if (!effectiveShowLiq || !heatmap.showLiveLiqs) return;
    // Fjern udløbne bobler løbende, så de aldrende prikker forsvinder igen i stedet for at hobe sig op.
    const purge = () => {
      const list = liveLiqsRef.current;
      if (!list.length) return;
      const cutoff = Date.now() - LIVE_LIQ_LIFETIME_MS;
      const before = list.length;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].time < cutoff) list.splice(i, 1);
      }
      if (list.length !== before) setLiveLiqCount(list.length);
    };
    const unsub = subscribeLiquidations(market.symbol, (ev) => {
      purge();
      const list = liveLiqsRef.current;
      list.push(ev);
      if (list.length > 120) list.splice(0, list.length - 120);
      setLiveLiqCount(list.length);
      scheduleRender();
    });
    const ticker = window.setInterval(() => {
      purge();
      scheduleRender();
    }, 4000);
    return () => {
      unsub();
      window.clearInterval(ticker);
    };
  }, [effectiveShowLiq, heatmap.showLiveLiqs, market.symbol, scheduleRender]);

  // ─── Heatmap: Beregn 2D likvidations-model + offscreen canvas ──────────────
  const [liqSummary, setLiqSummary] = useState<{
    scaleMax: number;
    longUsd: number;
    shortUsd: number;
    sweptUsd: number;
    calibrated: boolean;
  } | null>(null);

  // Stabilisér OI/funding-triggers så heatmap kun genberegnes ved meningsfulde ændringer (~1% OI / 0.01% funding)
  const oiKey = openInterestUsd && openInterestUsd > 0 ? Math.round(Math.log(openInterestUsd) * 100) : 0;
  const fundingKey = Math.round((isFinite(fundingRate) ? fundingRate : 0) * 10000);
  const oiRef = useRef(openInterestUsd);
  oiRef.current = openInterestUsd;
  const fundingRef = useRef(fundingRate);
  fundingRef.current = fundingRate;
  const showLiquidated = heatmap.showLiquidated !== false;

  useEffect(() => {
    if (!effectiveShowLiq || candlesRef.current.length < 10) {
      liqModelRef.current = null;
      offscreenHeatmapRef.current = null;
      setLiqSummary(null);
      scheduleRender();
      return;
    }

    const model = computeLiquidationHeatmap(
      candlesRef.current,
      oiRef.current,
      fundingRef.current,
      heatmap.leverages,
      140,
    );
    liqModelRef.current = model;

    if (model) {
      // Pre-render til offscreen canvas (row 0 = minPrice -> nederst i canvas).
      // Aktive zoner bruger cyan/grøn/gul; allerede likviderede zoner (ramt af en senere bar) bruger rød.
      let off = offscreenHeatmapRef.current;
      if (!off) {
        off = document.createElement('canvas');
        offscreenHeatmapRef.current = off;
      }
      off.width = model.cols;
      off.height = model.rows;
      const og = off.getContext('2d');
      if (og) {
        const img = og.createImageData(model.cols, model.rows);
        const data = img.data;
        const inv = 1 / model.scaleMax;
        for (let c = 0; c < model.cols; c++) {
          const colOff = c * model.rows;
          for (let r = 0; r < model.rows; r++) {
            const alive = model.aliveGrid[colOff + r];
            const swept = showLiquidated ? model.sweptGrid[colOff + r] : 0;
            if (alive <= 0 && swept <= 0) continue;

            let cr = 0;
            let cg = 0;
            let cb = 0;
            let ca = 0;

            if (alive > 0 && swept <= 0) {
              [cr, cg, cb, ca] = heatmapColorRgba(Math.min(1, alive * inv), heatmap.opacity);
            } else if (swept > 0 && alive <= 0) {
              [cr, cg, cb, ca] = sweptHeatmapColorRgba(Math.min(1, swept * inv), heatmap.opacity * 0.92);
            } else {
              // Begge overlapper: læg den aktive zone oven på den likviderede.
              const [ar, ag, ab, aa] = heatmapColorRgba(Math.min(1, alive * inv), heatmap.opacity);
              const [sr, sg, sb, sa] = sweptHeatmapColorRgba(Math.min(1, swept * inv), heatmap.opacity * 0.8);
              const aA = aa / 255;
              const sA = sa / 255;
              const outA = aA + sA * (1 - aA);
              if (outA > 0) {
                cr = Math.round((ar * aA + sr * sA * (1 - aA)) / outA);
                cg = Math.round((ag * aA + sg * sA * (1 - aA)) / outA);
                cb = Math.round((ab * aA + sb * sA * (1 - aA)) / outA);
                ca = Math.round(outA * 255);
              }
            }

            if (ca === 0) continue;
            const py = model.rows - 1 - r;
            const idx = (py * model.cols + c) * 4;
            data[idx] = cr;
            data[idx + 1] = cg;
            data[idx + 2] = cb;
            data[idx + 3] = ca;
          }
        }
        og.putImageData(img, 0, 0);
      }
      setLiqSummary({
        scaleMax: model.scaleMax,
        longUsd: model.totalSurvivingLongUsd,
        shortUsd: model.totalSurvivingShortUsd,
        sweptUsd: model.totalLiquidatedUsd,
        calibrated: model.calibratedToOI,
      });
    } else {
      setLiqSummary(null);
    }

    scheduleRender();
  }, [effectiveShowLiq, candleVersion, oiKey, fundingKey, heatmap.leverages, heatmap.opacity, showLiquidated, scheduleRender]);

  // Genrender ved ændringer i heatmap/tegninger
  useEffect(() => {
    scheduleRender();
  }, [overlays, tradeMarkers, drawings, selectedId, drawingsHidden, heatmap.showProfile, heatmap.showLabels, heatmap.showLiveLiqs, showLiquidated, heatmap.enabled, scheduleRender]);

  // Nulstil kladde når værktøj skifter
  useEffect(() => {
    draftRef.current = null;
    draftStepRef.current = 0;
    isBrushingRef.current = false;
    const dc = drawingCanvasRef.current;
    if (dc) {
      if (activeTool !== 'select' && !replayPickMode) {
        dc.style.pointerEvents = 'auto';
        dc.style.cursor = activeTool === 'text' ? 'text' : 'crosshair';
      } else {
        dc.style.pointerEvents = 'none';
        dc.style.cursor = 'default';
      }
    }
    scheduleRender();
  }, [activeTool, replayPickMode, scheduleRender]);

  // Fokusér tekst-editor når den åbner
  useEffect(() => {
    if (!textEditor) return;
    const timer = window.setTimeout(() => textInputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [!!textEditor]);

  // ─── Pointer-håndtering (tegning + drag + hover-passthrough) ───────────────
  const getLocalXY = (e: React.PointerEvent | PointerEvent | React.MouseEvent) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const finishTool = useCallback(() => {
    if (!propsRef.current.stayInMode) {
      propsRef.current.onChangeTool('select');
    }
  }, []);

  const handleWrapperPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // Hold overlays synkroniserede når man trækker i prisaksen eller panorerer
    if (e.buttons !== 0) scheduleRender();

    const { activeTool: tool, drawingsHidden: hidden } = propsRef.current;
    if (tool !== 'select' || dragRef.current) return;

    const dc = drawingCanvasRef.current;
    const ctx = getCoordCtx();
    if (!dc || !ctx || hidden) {
      if (dc) dc.style.pointerEvents = 'none';
      return;
    }
    const { x, y } = getLocalXY(e);
    if (x > ctx.width || y > ctx.height) {
      dc.style.pointerEvents = 'none';
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        scheduleRender();
      }
      return;
    }
    const hit = hitTestDrawings(ctx, drawingsRef.current, x, y, selectedIdRef.current);
    if (hit) {
      dc.style.pointerEvents = 'auto';
      dc.style.cursor = hit.cursor;
      if (hoveredIdRef.current !== hit.drawingId) {
        hoveredIdRef.current = hit.drawingId;
        scheduleRender();
      }
    } else {
      dc.style.pointerEvents = 'none';
      dc.style.cursor = 'default';
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        scheduleRender();
      }
    }
  };

  const handleWrapperPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 0) viewGenRef.current += 1;
    if (propsRef.current.activeTool !== 'select') return;
    if (e.target === drawingCanvasRef.current) return;
    // Klik på tomt chart -> fravælg tegning
    if (selectedIdRef.current !== null) {
      setSelectedId(null);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('.replay-bar, .chart-ctx-menu, textarea, input, button')) return;
    e.preventDefault();

    // Hvis brugeren er midt i en tegne-kladde, afbryd kladden først i stedet for at åbne menu.
    if (draftRef.current) {
      draftRef.current = null;
      draftStepRef.current = 0;
      isBrushingRef.current = false;
      propsRef.current.onChangeTool('select');
      scheduleRender();
      return;
    }

    const ctx = getCoordCtx();
    if (!ctx) return;
    const { x, y } = getLocalXY(e);
    if (x < 0 || y < 0 || x > ctx.width || y > ctx.height) return;

    const pt = screenToPoint(ctx, x, y, false);
    const tick = market.tickSize > 0 ? market.tickSize : Math.pow(10, -decimals);
    const snappedPrice = pt && Number.isFinite(pt.price) && pt.price > 0
      ? Number((Math.round(pt.price / tick) * tick).toFixed(decimals))
      : null;

    let hitDrawing: Drawing | null = null;
    if (!drawingsHidden) {
      const hit = hitTestDrawings(ctx, drawingsRef.current, x, y, selectedIdRef.current);
      if (hit) {
        hitDrawing = drawingsRef.current.find((d) => d.id === hit.drawingId) ?? null;
        if (hitDrawing) setSelectedId(hitDrawing.id);
      }
    }

    setContextMenu({
      clientX: e.clientX,
      clientY: e.clientY,
      price: snappedPrice,
      time: pt?.time ?? null,
      drawing: hitDrawing,
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const ctx = getCoordCtx();
    if (!ctx) return;
    const { x, y } = getLocalXY(e);
    const { activeTool: tool, drawColor: col, magnet: mag, drawingsLocked: allLocked } = propsRef.current;

    if (tool === 'select') {
      const hit = hitTestDrawings(ctx, drawingsRef.current, x, y, selectedIdRef.current);
      if (!hit) {
        setSelectedId(null);
        return;
      }
      e.stopPropagation();
      setSelectedId(hit.drawingId);
      const target = drawingsRef.current.find((d) => d.id === hit.drawingId);
      if (!target || target.locked || allLocked) return;
      const pt = screenToPoint(ctx, x, y, false);
      if (!pt) return;
      dragRef.current = {
        id: target.id,
        handleIndex: hit.handleIndex,
        startPt: pt,
        origPoints: target.points.map((p) => ({ ...p })),
        snapshot: drawingsRef.current,
        moved: false,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Aktivt tegneværktøj
    e.stopPropagation();
    const pt = screenToPoint(ctx, x, y, mag);
    if (!pt) return;
    const dType = tool as DrawingType;

    if (dType === 'text') {
      setTextEditor({ x: Math.max(4, Math.min(x, ctx.width - 230)), y: Math.max(40, Math.min(y, ctx.height - 90)), point: pt, value: '', editingId: null });
      return;
    }

    if (dType === 'long' || dType === 'short') {
      const pos = createPositionDrawing(dType, pt, ctx);
      commitDrawings([...drawingsRef.current, pos]);
      setSelectedId(pos.id);
      finishTool();
      return;
    }

    if (dType === 'hline' || dType === 'vline') {
      const d: Drawing = { id: createDrawingId(), type: dType, points: [pt], color: col, lineWidth: 1.75 };
      commitDrawings([...drawingsRef.current, d]);
      setSelectedId(d.id);
      finishTool();
      return;
    }

    if (dType === 'brush') {
      isBrushingRef.current = true;
      lastBrushScreenRef.current = { x, y };
      draftRef.current = { id: createDrawingId(), type: 'brush', points: [pt], color: col, lineWidth: 2 };
      e.currentTarget.setPointerCapture(e.pointerId);
      scheduleRender();
      return;
    }

    const needed = requiredClicks(dType);
    if (!draftRef.current || draftRef.current.type !== dType) {
      // Første klik
      draftRef.current = {
        id: createDrawingId(),
        type: dType,
        points: [pt, { ...pt }],
        color: col,
        lineWidth: dType === 'rect' ? 1.5 : 1.75,
        fillOpacity: 0.08,
      };
      draftStepRef.current = 1;
      downPosRef.current = { x, y };
      scheduleRender();
    } else if (draftStepRef.current === 1 && needed === 2) {
      // Andet klik afslutter 2-punkts tegning
      const finished: Drawing = { ...draftRef.current, points: [draftRef.current.points[0], pt] };
      draftRef.current = null;
      draftStepRef.current = 0;
      downPosRef.current = null;
      commitDrawings([...drawingsRef.current, finished]);
      setSelectedId(finished.id);
      finishTool();
    } else if (draftStepRef.current === 1 && needed === 3) {
      // Parallelkanal: andet klik låser grundlinje
      draftRef.current = {
        ...draftRef.current,
        points: [draftRef.current.points[0], pt, { ...pt }],
      };
      draftStepRef.current = 2;
      downPosRef.current = null;
      scheduleRender();
    } else if (draftStepRef.current === 2 && needed === 3) {
      // Tredje klik afslutter kanal
      const finished: Drawing = {
        ...draftRef.current,
        points: [draftRef.current.points[0], draftRef.current.points[1], pt],
      };
      draftRef.current = null;
      draftStepRef.current = 0;
      commitDrawings([...drawingsRef.current, finished]);
      setSelectedId(finished.id);
      finishTool();
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = getCoordCtx();
    if (!ctx) return;
    const { x, y } = getLocalXY(e);
    const { magnet: mag } = propsRef.current;

    // Træk eksisterende tegning/handle
    if (dragRef.current) {
      const dr = dragRef.current;
      const pt = screenToPoint(ctx, x, y, dr.handleIndex !== null ? mag : false);
      if (!pt) return;
      dr.moved = true;
      setDrawings((prev) =>
        prev.map((d) => {
          if (d.id !== dr.id) return d;
          if (dr.handleIndex !== null) {
            return applyHandleDrag(d, dr.handleIndex, pt);
          }
          const dt = pt.time - dr.startPt.time;
          const dp = pt.price - dr.startPt.price;
          return {
            ...d,
            points: dr.origPoints.map((op) => ({ time: op.time + dt, price: op.price + dp })),
          };
        }),
      );
      return;
    }

    // Frihåndspensel
    if (isBrushingRef.current && draftRef.current) {
      const last = lastBrushScreenRef.current;
      if (last && Math.hypot(x - last.x, y - last.y) < 3) return;
      const pt = screenToPoint(ctx, x, y, false);
      if (!pt) return;
      lastBrushScreenRef.current = { x, y };
      draftRef.current = { ...draftRef.current, points: [...draftRef.current.points, pt] };
      scheduleRender();
      return;
    }

    // Kladde-preview
    if (draftRef.current) {
      const pt = screenToPoint(ctx, x, y, mag);
      if (!pt) return;
      const pts = [...draftRef.current.points];
      pts[pts.length - 1] = pt;
      draftRef.current = { ...draftRef.current, points: pts };
      scheduleRender();
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) {
      const dr = dragRef.current;
      dragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      if (dr.moved) {
        setUndoStack((s) => [...s.slice(-29), dr.snapshot]);
      }
      return;
    }

    if (isBrushingRef.current && draftRef.current) {
      isBrushingRef.current = false;
      lastBrushScreenRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      const finished = draftRef.current;
      draftRef.current = null;
      if (finished.points.length >= 2) {
        commitDrawings([...drawingsRef.current, finished]);
        setSelectedId(finished.id);
      }
      finishTool();
      scheduleRender();
      return;
    }

    // Understøt også click-and-drag for 2-punkts værktøjer
    if (draftRef.current && draftStepRef.current === 1 && downPosRef.current) {
      const { x, y } = getLocalXY(e);
      const dist = Math.hypot(x - downPosRef.current.x, y - downPosRef.current.y);
      const needed = requiredClicks(draftRef.current.type);
      if (needed === 2 && dist >= 28) {
        const ctx = getCoordCtx();
        const pt = ctx ? screenToPoint(ctx, x, y, propsRef.current.magnet) : null;
        if (pt) {
          const finished: Drawing = { ...draftRef.current, points: [draftRef.current.points[0], pt] };
          draftRef.current = null;
          draftStepRef.current = 0;
          downPosRef.current = null;
          commitDrawings([...drawingsRef.current, finished]);
          setSelectedId(finished.id);
          finishTool();
        }
      }
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const ctx = getCoordCtx();
    if (!ctx) return;
    const { x, y } = getLocalXY(e);
    const hit = hitTestDrawings(ctx, drawingsRef.current, x, y, selectedIdRef.current);
    if (!hit) return;
    const d = drawingsRef.current.find((item) => item.id === hit.drawingId);
    if (d && d.type === 'text') {
      setTextEditor({
        x: Math.max(4, Math.min(x, ctx.width - 230)),
        y: Math.max(40, Math.min(y, ctx.height - 90)),
        point: d.points[0],
        value: d.text ?? '',
        editingId: d.id,
      });
    }
  };

  const saveTextEditor = () => {
    if (!textEditor) return;
    const trimmed = textEditor.value.trim();
    if (trimmed) {
      if (textEditor.editingId) {
        commitDrawings(
          drawingsRef.current.map((d) => (d.id === textEditor.editingId ? { ...d, text: trimmed } : d)),
        );
      } else {
        const d: Drawing = {
          id: createDrawingId(),
          type: 'text',
          points: [textEditor.point],
          color: drawColor,
          lineWidth: 1,
          fontSize: 13,
          text: trimmed,
        };
        commitDrawings([...drawingsRef.current, d]);
        setSelectedId(d.id);
      }
    }
    setTextEditor(null);
    finishTool();
  };

  // Opdater farve på valgt tegning når brugeren vælger ny farve i toolbar
  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selectedId) ?? null,
    [drawings, selectedId],
  );

  const updateSelected = (patch: Partial<Drawing>) => {
    if (!selectedId) return;
    commitDrawings(drawings.map((d) => (d.id === selectedId ? { ...d, ...patch } : d)));
  };

  const duplicateSelected = () => {
    if (!selectedDrawing) return;
    const copy: Drawing = {
      ...selectedDrawing,
      id: createDrawingId(),
      points: selectedDrawing.points.map((p) => ({
        time: p.time + intervalSec * 3,
        price: p.price,
      })),
    };
    commitDrawings([...drawings, copy]);
    setSelectedId(copy.id);
  };

  const legendChange = legend && legend.open > 0 ? ((legend.close - legend.open) / legend.open) * 100 : 0;
  const legendUp = legendChange >= 0;

  return (
    <div className="chart-stack flex min-h-0 flex-1 flex-col">
    <div
      ref={wrapperRef}
      onPointerMove={handleWrapperPointerMove}
      onPointerDown={handleWrapperPointerDown}
      onContextMenu={handleContextMenu}
      onDoubleClick={() => scheduleRender()}
      onWheel={() => {
        viewGenRef.current += 1;
        setContextMenu((prev) => (prev ? null : prev));
        scheduleRender();
      }}
      onPointerLeave={() => {
        setHoverReadout(null);
        if (hoveredIdRef.current !== null) {
          hoveredIdRef.current = null;
          scheduleRender();
        }
      }}
      className={`chart-plot relative min-h-0 flex-1 overflow-hidden${replay.status === 'pick' ? ' replay-picking' : ''}`}
    >
      {/* Lag 0: Heatmap canvas (bag candles) */}
      <canvas ref={heatmapCanvasRef} className="pointer-events-none absolute left-0 top-0 z-0" />

      {/* Lag 1: Lightweight Charts */}
      <div ref={chartContainerRef} className="absolute inset-0 z-[1]" />

      {/* Lag 2: Tegninger + heatmap-labels + live liq-bobler */}
      <canvas
        ref={drawingCanvasRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onDoubleClick={handleCanvasDoubleClick}
        className="absolute left-0 top-0 z-[2]"
        style={{ pointerEvents: 'none', touchAction: 'none' }}
      />

      {/* OHLC-legend (øverst venstre) */}
      {legend && !loading && (
        <div className="chart-legend">
          {!selectedDrawing && (
            <div className="ohlc" style={{ color: legendUp ? candleColors.up : candleColors.down }}>
              <span><b>O</b> {formatPrice(legend.open, decimals)}</span>
              <span><b>H</b> {formatPrice(legend.high, decimals)}</span>
              <span><b>L</b> {formatPrice(legend.low, decimals)}</span>
              <span><b>C</b> {formatPrice(legend.close, decimals)}</span>
              <span className="candle-change">{formatChange(legendChange)}</span>
              {showVolume && <span className="bar-volume"><b>Vol</b> {formatPrice(legend.volume, legend.volume < 10 ? 2 : 1)}</span>}
            </div>
          )}
          {/* Heatmap crosshair-aflæsning */}
          {heatmap.enabled && replay.status === 'off' && hoverReadout && (
            <div className="flex w-fit flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md border border-[#22d3ee]/25 bg-[#0e1420]/90 px-2.5 py-1 text-[10.5px] backdrop-blur-sm">
              <span className="font-mono font-semibold text-[#e8eaf0]">
                @ {formatPrice(hoverReadout.price, decimals)}
                <span
                  className={cn(
                    'ml-1',
                    hoverReadout.distancePct >= 0 ? 'text-[#16c784]' : 'text-[#f6465d]',
                  )}
                >
                  ({hoverReadout.distancePct >= 0 ? '+' : '−'}
                  {Math.abs(hoverReadout.distancePct).toFixed(2)}%)
                </span>
              </span>
              {effectiveShowLiq && hoverReadout.liqSide !== 'none' && (
                <>
                  <span className="text-[#8a93a6]">
                    {hoverReadout.liqSide === 'short' ? 'Short liq' : 'Long liq'}:{' '}
                    <span className="font-mono font-semibold text-[#facc15]">
                      {formatUsdShort(hoverReadout.bucketLiqUsd)}
                    </span>
                  </span>
                  <span className="text-[#8a93a6]">
                    Akk. hertil:{' '}
                    <span className="font-mono font-semibold text-[#67e8f9]">
                      {formatUsdShort(hoverReadout.cumulativeLiqUsd)}
                    </span>
                  </span>
                </>
              )}
              {effectiveShowLiq && showLiquidated && hoverReadout.sweptAtCursorUsd > 0 && (
                <span className="text-[#fda4af]">
                  Likvideret (tabt):{' '}
                  <span className="font-mono font-semibold text-[#ff6b78]">
                    {formatUsdShort(hoverReadout.sweptAtCursorUsd)}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Flydende mini-toolbar for valgt tegning */}
      {selectedDrawing && !loading && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute left-1/2 top-2.5 z-20 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-[#2a3346] bg-[#131824]/95 px-2 py-1 shadow-xl backdrop-blur-sm"
        >
          {(selectedDrawing.type === 'long' || selectedDrawing.type === 'short') && (
            <label className="position-opacity-control" htmlFor={`position-opacity-${selectedDrawing.id}`}>
              <span>Gennemsigtighed</span>
              <input
                id={`position-opacity-${selectedDrawing.id}`}
                type="range"
                min="0"
                max="100"
                step="1"
                value={100 - Math.round(Math.max(0, Math.min(1, selectedDrawing.fillOpacity ?? DEFAULT_POSITION_OPACITY)) * 100)}
                onChange={e => updateSelected({ fillOpacity: (100 - Number(e.target.value)) / 100 })}
                aria-label="Gennemsigtighed for Long/Short-boks"
              />
              <b>{100 - Math.round(Math.max(0, Math.min(1, selectedDrawing.fillOpacity ?? DEFAULT_POSITION_OPACITY)) * 100)}%</b>
            </label>
          )}
          {selectedDrawing.type !== 'long' && selectedDrawing.type !== 'short' && selectedDrawing.type !== 'fib' && (
            <>
              <div className="flex items-center gap-1 pr-1">
                {DRAWING_COLORS.slice(0, 6).map((c) => (
                  <button
                    key={c}
                    onClick={() => {
                      updateSelected({ color: c });
                      onChangeDrawColor(c);
                    }}
                    className={cn(
                      'h-3.5 w-3.5 rounded-full border transition hover:scale-110',
                      selectedDrawing.color === c ? 'border-white ring-1 ring-white/60' : 'border-white/15',
                    )}
                    style={{ background: c }}
                    aria-label={`Skift farve til ${c}`}
                  />
                ))}
              </div>
              <div className="h-4 w-px bg-[#232a38]" />
              {[1, 2, 3].map((w) => (
                <button
                  key={w}
                  onClick={() => updateSelected({ lineWidth: w })}
                  title={`Stregtykkelse ${w}px`}
                  className={cn(
                    'flex h-6 w-6 items-center justify-center rounded text-[10px] font-mono transition',
                    Math.round(selectedDrawing.lineWidth) === w
                      ? 'bg-[#f0b90b]/20 text-[#f0b90b]'
                      : 'text-[#8a93a6] hover:bg-[#1a2130] hover:text-white',
                  )}
                >
                  {w}
                </button>
              ))}
              <div className="h-4 w-px bg-[#232a38]" />
            </>
          )}

          {selectedDrawing.type === 'text' && (
            <button
              onClick={() => {
                const ctx = getCoordCtx();
                const s = ctx ? { x: ctx.width / 2 - 100, y: ctx.height / 2 - 40 } : { x: 120, y: 120 };
                setTextEditor({
                  x: s.x,
                  y: s.y,
                  point: selectedDrawing.points[0],
                  value: selectedDrawing.text ?? '',
                  editingId: selectedDrawing.id,
                });
              }}
              title="Redigér tekst"
              className="flex h-6 w-6 items-center justify-center rounded text-[#8a93a6] transition hover:bg-[#1a2130] hover:text-white"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            onClick={duplicateSelected}
            title="Duplikér"
            className="flex h-6 w-6 items-center justify-center rounded text-[#8a93a6] transition hover:bg-[#1a2130] hover:text-white"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => updateSelected({ locked: !selectedDrawing.locked })}
            title={selectedDrawing.locked ? 'Lås op' : 'Lås'}
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded transition',
              selectedDrawing.locked
                ? 'bg-[#f0b90b]/20 text-[#f0b90b]'
                : 'text-[#8a93a6] hover:bg-[#1a2130] hover:text-white',
            )}
          >
            {selectedDrawing.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={() => {
              commitDrawings(drawings.filter((d) => d.id !== selectedDrawing.id));
              setSelectedId(null);
            }}
            title="Slet (Del)"
            className="flex h-6 w-6 items-center justify-center rounded text-[#f6465d] transition hover:bg-[#f6465d]/15"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Heatmap farveskala-legend (nederst venstre) */}
      {effectiveShowLiq && !loading && !error && (
        <div className="pointer-events-none absolute bottom-9 left-3 z-10 flex flex-wrap items-center gap-2.5 rounded-md border border-[#1e2533] bg-[#0e131d]/88 px-2.5 py-1.5 text-[10px] backdrop-blur-sm">
          <div className="flex items-center gap-1.5">
            <span className="text-[#8a93a6]">Aktiv</span>
            <span
              className="h-2 w-20 rounded-sm"
              style={{
                background:
                  'linear-gradient(90deg, #1e1b4b 0%, #4c1d95 25%, #0891b2 50%, #10b981 72%, #facc15 90%, #fef08a 100%)',
              }}
            />
            <span className="font-mono text-[#d1d4dc]">
              {liqSummary ? formatUsdShort(liqSummary.scaleMax) : '…'}
            </span>
          </div>
          {showLiquidated && (
            <div className="flex items-center gap-1.5">
              <span
                className="h-2 w-10 rounded-sm"
                style={{
                  background: 'linear-gradient(90deg, #601018 0%, #c82230 55%, #ff7c72 100%)',
                }}
              />
              <span className="text-[#fda4af]">
                Likvideret
                {liqSummary && liqSummary.sweptUsd > 0 && (
                  <span className="ml-1 font-mono font-semibold text-[#ff6b78]">
                    {formatUsdShort(liqSummary.sweptUsd)}
                  </span>
                )}
              </span>
            </div>
          )}
          {liqSummary && (
            <>
              <span className="h-3 w-px bg-[#232a38]" />
              <span className="text-[#8a93a6]">
                ▲ Short: <span className="font-mono font-semibold text-[#facc15]">{formatUsdShort(liqSummary.shortUsd)}</span>
              </span>
              <span className="text-[#8a93a6]">
                ▼ Long: <span className="font-mono font-semibold text-[#22d3ee]">{formatUsdShort(liqSummary.longUsd)}</span>
              </span>
              <span className="hidden rounded bg-[#1a2130] px-1.5 py-0.5 text-[9.5px] text-[#8a93a6] sm:inline">
                {liqSummary.calibrated ? 'Est. · OI-kalibreret' : 'Est. · Vol-model'}
              </span>
            </>
          )}
          {liveLiqCount > 0 && heatmap.showLiveLiqs && (
            <span className="rounded bg-[#f6465d]/15 px-1.5 py-0.5 font-mono text-[9.5px] text-[#fda4af]">
              {liveLiqCount} live liq
            </span>
          )}
        </div>
      )}

      {/* Aktivt værktøjs-hint */}
      {activeTool !== 'select' && !textEditor && !loading && (
        <div className="pointer-events-none absolute bottom-9 right-20 z-10 rounded-md border border-[#f0b90b]/30 bg-[#131824]/90 px-2.5 py-1 text-[10.5px] text-[#f0b90b] backdrop-blur-sm">
          {activeTool === 'long' || activeTool === 'short'
            ? 'Klik på chartet for at placere position · Esc for at annullere'
            : activeTool === 'text'
              ? 'Klik på chartet for at skrive en note · Esc for at annullere'
              : activeTool === 'brush'
                ? 'Hold nede og træk for at tegne · Esc for at annullere'
                : activeTool === 'channel'
                  ? 'Klik 3 punkter (grundlinje + bredde) · Esc for at annullere'
                  : 'Klik på chartet for at tegne · Esc for at annullere'}
        </div>
      )}

      {/* Inline tekst-editor */}
      {textEditor && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: textEditor.x, top: textEditor.y }}
          className="absolute z-30 w-56 rounded-lg border border-[#f0b90b]/60 bg-[#131824] p-2 shadow-2xl"
        >
          <textarea
            ref={textInputRef}
            rows={2}
            value={textEditor.value}
            onChange={(e) => setTextEditor({ ...textEditor, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                saveTextEditor();
              } else if (e.key === 'Escape') {
                setTextEditor(null);
                finishTool();
              }
            }}
            placeholder="Skriv note på chartet…"
            className="w-full resize-none rounded border border-[#232a38] bg-[#0b0e14] px-2 py-1.5 text-xs text-[#e8eaf0] outline-none focus:border-[#f0b90b]"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button
              onClick={() => {
                setTextEditor(null);
                finishTool();
              }}
              className="rounded px-2 py-1 text-[11px] text-[#8a93a6] hover:text-white"
            >
              Annullér
            </button>
            <button
              onClick={saveTextEditor}
              className="rounded bg-[#f0b90b] px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-[#ffc61a]"
            >
              Gem
            </button>
          </div>
        </div>
      )}

      {market.provider === 'tv' && !loading && !error && (
        <span className="chart-source" title="Aktier og valuta: dagskurser fra det medfølgende datasæt. Seneste kurs er live fra TradingView Scanner og kan være forsinket.">
          Dagskurser t.o.m. {new Date(externalMeta.barsThrough * 1000).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', timeZone: 'UTC' })} · seneste kurs live
        </span>
      )}

      {!!cacheTime && !loading && !error && replay.status === 'off' && (
        <button className="chart-cache" onClick={() => setReloadKey(k => k + 1)} title="Hent nye kurser">
          <RefreshCw size={12} /> Gemt {dateTime(cacheTime)}
        </button>
      )}

      {/* Replay-kontroller */}
      {replay.status === 'loading' && (
        <div className="replay-bar replay-loading" role="status" aria-live="polite">
          <RefreshCw size={14} className="animate-spin" />
          <span>Henter historik til replay (op til 12.000 barer)…</span>
          <button type="button" onClick={exitReplay} className="replay-exit">Annullér</button>
        </div>
      )}
      {replay.status === 'pick' && (
        <div className="replay-bar replay-pick" role="group" aria-label="Vælg replay-startpunkt">
          <span className="replay-brand"><History size={15} /> Replay</span>
          <span className="replay-pick-hint">
            <b>Klik på en lysestage i grafen.</b> Alt til højre for den skjules, og du kan afspille derfra.
            <small>{replay.total.toLocaleString('da-DK')} barer hentet tilbage til {replayLabel(replayFullRef.current?.[0]?.time, false)} · rul og zoom, eller hent endnu ældre historik</small>
          </span>
          {market.provider !== 'tv' && (
            <button type="button" className="replay-older" onClick={() => void loadOlderReplay()} disabled={olderLoading || olderDone}
              title={olderDone ? 'Der findes ikke ældre historik fra Aster for dette marked' : 'Hent endnu ældre barer bagud fra den ældste, du har nu'}>
              {olderLoading ? <RefreshCw size={13} className="animate-spin" /> : <History size={13} />}
              <span>{olderLoading ? 'Henter…' : olderDone ? 'Ingen ældre historik' : 'Hent ældre historik'}</span>
            </button>
          )}
          <button type="button" className="replay-exit" onClick={exitReplay} title="Annullér replay" aria-label="Annullér replay">
            <X size={14} /> <span>Annullér</span>
          </button>
        </div>
      )}
      {replay.status === 'active' && (
        <div className="replay-bar" role="group" aria-label="Replay-kontroller">
          <span className="replay-brand"><History size={15} /> Replay</span>
          <span className="replay-clock" title="Vist bar (UTC)">
            {replayLabel(replayFullRef.current?.[replay.index]?.time, true)}
          </span>
          <div className="replay-timeline">
            <input type="range" min={1} max={Math.max(1, replay.total - 1)} value={replay.index}
              onChange={e => seekReplay(Number(e.target.value))} aria-label="Replay-position"
              aria-valuetext={`${replay.index + 1} af ${replay.total} barer, ${replayLabel(replayFullRef.current?.[replay.index]?.time, true)}`} />
            <div className="replay-scale">
              <span>{replayLabel(replayFullRef.current?.[0]?.time, false)}</span>
              <span>bar {replay.index + 1} / {replay.total}</span>
              <span>{replayLabel(replayFullRef.current?.[replay.total - 1]?.time, false)}</span>
            </div>
          </div>
          <div className="replay-transport">
            <button type="button" onClick={() => seekReplay(1)} title="Gå til ældste bar" aria-label="Gå til ældste bar"><SkipBack size={16} /></button>
            <button type="button" onClick={() => stepReplay(-1)} title="Én bar tilbage" aria-label="Én bar tilbage"><ChevronLeft size={17} /></button>
            <button type="button" className="replay-play" onClick={() => (replay.playing ? pauseReplay() : playReplay())}
              title={replay.playing ? 'Pause replay' : 'Afspil replay'} aria-label={replay.playing ? 'Pause replay' : 'Afspil replay'}>
              {replay.playing ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <button type="button" onClick={() => stepReplay(1)} title="Én bar frem" aria-label="Én bar frem"><ChevronRight size={17} /></button>
            <button type="button" onClick={() => seekReplay(replay.total - 1)} title="Gå til nyeste bar" aria-label="Gå til nyeste bar"><SkipForward size={16} /></button>
          </div>
          <button type="button" className="replay-reselect" onClick={reselectReplay} title="Skift startpunkt: vælg et nyt sted i grafen" aria-label="Skift startpunkt">
            <Crosshair size={14} /> <span>Skift start</span>
          </button>
          <label className="replay-speed">
            <span>Hastighed</span>
            <select value={replay.speed} onChange={e => changeReplaySpeed(Number(e.target.value))} aria-label="Replay-hastighed">
              {REPLAY_SPEEDS.map(v => <option key={v} value={v}>{v}x</option>)}
            </select>
          </label>
          <button type="button" className="replay-exit" onClick={exitReplay} title="Afslut replay og vend tilbage til live" aria-label="Afslut replay">
            <X size={14} /> <span>Afslut</span>
          </button>
        </div>
      )}

      {/* Højrekliksmenu (TradingView-stil) */}
      {contextMenu && (
        <ChartContextMenu
          menu={contextMenu}
          market={market}
          currentPrice={currentPrice ?? candlesRef.current[candlesRef.current.length - 1]?.close ?? null}
          openPosition={openPosition}
          drawingCount={drawings.length}
          drawingsHidden={drawingsHidden}
          drawingsLocked={drawingsLocked}
          showVolume={showVolume}
          heatmapEnabled={heatmap.enabled}
          heatmapSupported={heatmapSupported}
          indicatorCount={Object.values(indicators).filter(Boolean).length}
          replayStatus={replay.status}
          focus={focus}
          onClose={() => setContextMenu(null)}
          onQuickTrade={(draft) => onQuickTrade?.(draft)}
          onSetStop={(price) => {
            if (openPosition) onUpdatePositionStops?.(openPosition.id, price, openPosition.tp);
          }}
          onSetTakeProfit={(price) => {
            if (openPosition) onUpdatePositionStops?.(openPosition.id, openPosition.sl, price);
          }}
          onQuickAlert={(price) => onQuickAlert?.(price)}
          onAddHLine={(price) => {
            const t = contextMenu.time ?? candlesRef.current[candlesRef.current.length - 1]?.time ?? Math.floor(Date.now() / 1000);
            const d: Drawing = { id: createDrawingId(), type: 'hline', points: [{ time: t, price }], color: drawColor, lineWidth: 1.75 };
            commitDrawings([...drawingsRef.current, d]);
            setSelectedId(d.id);
          }}
          onCopyPrice={(price) => {
            const raw = price.toFixed(decimals);
            if (navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(raw).then(
                () => onNotify?.('Pris kopieret', `${market.base}/${market.quote}: ${formatPrice(price, decimals)}`),
                () => onNotify?.('Pris', `${market.base}/${market.quote}: ${formatPrice(price, decimals)}`),
              );
            } else {
              onNotify?.('Pris', `${market.base}/${market.quote}: ${formatPrice(price, decimals)}`);
            }
          }}
          onEditDrawingText={(d) => {
            const ctx = getCoordCtx();
            const s = ctx ? { x: ctx.width / 2 - 100, y: ctx.height / 2 - 40 } : { x: 120, y: 120 };
            setTextEditor({ x: s.x, y: s.y, point: d.points[0], value: d.text ?? '', editingId: d.id });
          }}
          onDuplicateDrawing={(d) => {
            const copy: Drawing = {
              ...d,
              id: createDrawingId(),
              points: d.points.map((p) => ({ time: p.time + intervalSec * 3, price: p.price })),
            };
            commitDrawings([...drawingsRef.current, copy]);
            setSelectedId(copy.id);
          }}
          onToggleDrawingLock={(d) => {
            commitDrawings(drawingsRef.current.map((item) => (item.id === d.id ? { ...item, locked: !item.locked } : item)));
          }}
          onDeleteDrawing={(d) => {
            commitDrawings(drawingsRef.current.filter((item) => item.id !== d.id));
            if (selectedIdRef.current === d.id) setSelectedId(null);
          }}
          onToggleDrawingsHidden={() => onToggleDrawingsHidden?.()}
          onToggleDrawingsLocked={() => onToggleDrawingsLocked?.()}
          onClearDrawings={() => {
            if (drawingsRef.current.length === 0) return;
            commitDrawings([]);
            setSelectedId(null);
            onNotify?.('Tegninger fjernet', `Alle tegninger på ${market.base}/${market.quote} er slettet.`);
          }}
          onResetView={resetViewToLatest}
          onStartReplayHere={(t) => { void startReplay(t); }}
          onReselectReplay={reselectReplay}
          onExitReplay={exitReplay}
          onToggleVolume={() => onToggleVolume?.()}
          onToggleHeatmap={() => onToggleHeatmap?.()}
          onClearIndicators={() => onClearIndicators?.()}
          onToggleFocus={() => onToggleFocus?.()}
        />
      )}

      {/* Loading */}
      {loading && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0b0e14]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#232a38] border-t-[#f0b90b]" />
          <p className="text-xs text-[#8a93a6]">Henter {market.base}/{market.quote} fra Aster DEX…</p>
        </div>
      )}

      {/* Fejl */}
      {error && !loading && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0b0e14] px-6 text-center">
          <WifiOff className="h-8 w-8 text-[#f6465d]" />
          <p className="max-w-sm text-sm text-[#d1d4dc]">{error}</p>
          <button
            onClick={() => setReloadKey((k) => k + 1)}
            className="mt-1 flex items-center gap-2 rounded-md bg-[#f0b90b] px-4 py-2 text-sm font-semibold text-black transition hover:bg-[#ffc61a]"
          >
            <RefreshCw className="h-4 w-4" /> Prøv igen
          </button>
        </div>
      )}
    </div>
      {allPanes.map(pane => (
        <IndicatorPane
          key={pane.key}
          pane={pane}
          times={candleTimes}
          mainChart={chartRef}
          mainSeries={mainSeriesRef}
          syncKey={`${market.id}|${interval}`}
          onClose={pane.key.startsWith('pine') ? undefined : () => onToggleIndicator(pane.key as IndicatorKey)}
        />
      ))}
    </div>
  );
}
