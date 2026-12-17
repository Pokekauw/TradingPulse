// ─── TA Tegneværktøjer (datamodel, rendering, hit-testing & persistence) ─────

import type { IChartApi, ISeriesApi, Logical, UTCTimestamp } from 'lightweight-charts';
import type { Kline } from './aster';
import { formatDuration, formatPrice } from './format';

export type DrawingTool =
  | 'select'
  | 'trendline'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'arrow'
  | 'rect'
  | 'channel'
  | 'fib'
  | 'long'
  | 'short'
  | 'text'
  | 'brush'
  | 'measure';

export type DrawingType = Exclude<DrawingTool, 'select'>;

export interface ChartPoint {
  time: number; // UNIX sekunder (kan ligge i fremtiden!)
  price: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface Drawing {
  id: string;
  type: DrawingType;
  points: ChartPoint[];
  color: string;
  lineWidth: number;
  text?: string;
  fontSize?: number;
  fillOpacity?: number;
  dashed?: boolean;
  locked?: boolean;
  visible?: boolean;
}

export const DEFAULT_POSITION_OPACITY = 0.10;

export const DRAWING_COLORS = [
  '#f0b90b', // guld
  '#38bdf8', // himmelblå
  '#16c784', // grøn
  '#f6465d', // rød
  '#a78bfa', // violet
  '#f97316', // orange
  '#22d3ee', // cyan
  '#e879f9', // magenta
  '#e8eaf0', // hvid
  '#94a3b8', // skifer
];

export const FIB_LEVELS = [
  { level: 0, color: '#94a3b8' },
  { level: 0.236, color: '#f6465d' },
  { level: 0.382, color: '#f97316' },
  { level: 0.5, color: '#16c784' },
  { level: 0.618, color: '#f0b90b' },
  { level: 0.786, color: '#38bdf8' },
  { level: 1, color: '#94a3b8' },
];

export function requiredClicks(tool: DrawingType): number {
  switch (tool) {
    case 'hline':
    case 'vline':
    case 'text':
    case 'long':
    case 'short':
      return 1;
    case 'channel':
      return 3;
    case 'brush':
      return -1; // click-drag
    default:
      return 2;
  }
}

export function createDrawingId(): string {
  return `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// ─── Persistence ─────────────────────────────────────────────────────────────

const STORAGE_PREFIX = 'tradepulse-drawings-v2:';

export function loadDrawings(marketId: string): Drawing[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${marketId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Drawing[]) : [];
  } catch {
    return [];
  }
}

export function saveDrawings(marketId: string, drawings: Drawing[]): void {
  try {
    if (drawings.length === 0) {
      localStorage.removeItem(`${STORAGE_PREFIX}${marketId}`);
    } else {
      localStorage.setItem(`${STORAGE_PREFIX}${marketId}`, JSON.stringify(drawings));
    }
  } catch {
    /* ignorér quota-fejl */
  }
}

// ─── Koordinat-konvertering (med fremtids-ekstrapolering) ────────────────────

export type MainSeries = ISeriesApi<'Candlestick'> | ISeriesApi<'Line'> | ISeriesApi<'Area'>;

export interface CoordContext {
  chart: IChartApi;
  series: MainSeries;
  candles: Kline[];
  intervalSec: number;
  width: number; // pane-bredde (ekskl. højre prisakse)
  height: number; // pane-højde (ekskl. bund tidsakse)
  decimals: number;
  currentPrice: number;
}

export function timeToX(ctx: CoordContext, time: number): number | null {
  const ts = ctx.chart.timeScale();
  const direct = ts.timeToCoordinate(time as UTCTimestamp);
  if (direct !== null) return direct;

  const { candles, intervalSec } = ctx;
  if (candles.length === 0 || intervalSec <= 0) return null;

  const first = candles[0].time;
  const last = candles[candles.length - 1].time;

  // Lightweight Charts returns zero for a fractional logical index. Interpolate
  // between integer bar coordinates for live events and other timeframes.
  const interpolate = (logical: number) => {
    const before = Math.floor(logical);
    const x0 = ts.logicalToCoordinate(before as Logical);
    const x1 = ts.logicalToCoordinate((before + 1) as Logical);
    return x0 == null || x1 == null ? null : x0 + (logical - before) * (x1 - x0);
  };

  if (time > last) {
    const lastIdx = candles.length - 1;
    const diffBars = (time - last) / intervalSec;
    return interpolate(lastIdx + diffBars);
  }
  if (time < first) {
    const diffBars = (time - first) / intervalSec;
    return interpolate(diffBars);
  }

  // Mellem to bars ved skift af timeframe.
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = candles[lo].time;
  const t1 = candles[hi].time;
  const frac = t1 > t0 ? (time - t0) / (t1 - t0) : 0;
  return interpolate(lo + frac);
}

export function xToTime(ctx: CoordContext, x: number): number | null {
  const ts = ctx.chart.timeScale();
  const direct = ts.coordinateToTime(x);
  if (direct !== null && typeof direct === 'number') return direct;

  const { candles, intervalSec } = ctx;
  if (candles.length === 0 || intervalSec <= 0) return null;

  const logical = ts.coordinateToLogical(x);
  if (logical === null) return null;

  const lastIdx = candles.length - 1;
  if (logical >= lastIdx) {
    return Math.round(candles[lastIdx].time + (logical - lastIdx) * intervalSec);
  }
  if (logical <= 0) {
    return Math.round(candles[0].time + logical * intervalSec);
  }
  const lo = Math.floor(logical);
  const hi = Math.min(lastIdx, lo + 1);
  const frac = logical - lo;
  return Math.round(candles[lo].time + (candles[hi].time - candles[lo].time) * frac);
}

export function pointToScreen(ctx: CoordContext, p: ChartPoint): ScreenPoint | null {
  const x = timeToX(ctx, p.time);
  const y = ctx.series.priceToCoordinate(p.price);
  if (x === null || y === null) return null;
  return { x, y };
}

export function screenToPoint(ctx: CoordContext, x: number, y: number, magnet = false): ChartPoint | null {
  const time = xToTime(ctx, x);
  const price = ctx.series.coordinateToPrice(y);
  if (time === null || price === null || !isFinite(price)) return null;

  if (!magnet || ctx.candles.length === 0) {
    return { time, price };
  }

  // Find nærmeste candle og snap til OHLC hvis inden for 20px
  const ts = ctx.chart.timeScale();
  const logical = ts.coordinateToLogical(x);
  if (logical !== null) {
    const idx = Math.round(logical);
    if (idx >= 0 && idx < ctx.candles.length) {
      const c = ctx.candles[idx];
      const cx = ts.logicalToCoordinate(idx as Logical);
      if (cx !== null && Math.abs(cx - x) < 28) {
        let bestPrice: number = price;
        let bestDist = 20;
        for (const v of [c.open, c.high, c.low, c.close]) {
          const vy = ctx.series.priceToCoordinate(v);
          if (vy !== null) {
            const d = Math.abs(vy - y);
            if (d < bestDist) {
              bestDist = d;
              bestPrice = v;
            }
          }
        }
        if (bestDist < 20) {
          return { time: c.time, price: bestPrice };
        }
      }
    }
  }
  return { time, price };
}

// ─── Farve-helper ────────────────────────────────────────────────────────────

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (!isFinite(n)) return `rgba(240,185,11,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

// ─── Geometri & hit-testing ──────────────────────────────────────────────────

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function channelOffsetPrice(d: Drawing): number {
  if (d.points.length < 3) return 0;
  const [p0, p1, p2] = d.points;
  const dt = p1.time - p0.time;
  const baseAtP2 = dt === 0 ? p0.price : p0.price + ((p1.price - p0.price) * (p2.time - p0.time)) / dt;
  return p2.price - baseAtP2;
}

function extendRay(a: ScreenPoint, b: ScreenPoint, w: number, h: number): ScreenPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return b;
  const scale = Math.max(w, h) * 4 / Math.hypot(dx, dy);
  return { x: a.x + dx * scale, y: a.y + dy * scale };
}

export interface HandleInfo {
  index: number;
  x: number;
  y: number;
  cursor: string;
}

export function getDrawingHandles(ctx: CoordContext, d: Drawing): HandleInfo[] {
  const out: HandleInfo[] = [];
  if (d.type === 'hline') {
    const y = ctx.series.priceToCoordinate(d.points[0].price);
    if (y !== null) out.push({ index: 0, x: ctx.width * 0.5, y, cursor: 'ns-resize' });
    return out;
  }
  if (d.type === 'vline') {
    const x = timeToX(ctx, d.points[0].time);
    if (x !== null) out.push({ index: 0, x, y: ctx.height * 0.5, cursor: 'ew-resize' });
    return out;
  }
  if (d.type === 'long' || d.type === 'short') {
    if (d.points.length < 3) return out;
    const x1 = timeToX(ctx, d.points[0].time);
    const x2 = timeToX(ctx, d.points[1].time);
    const yEntry = ctx.series.priceToCoordinate(d.points[0].price);
    const yTp = ctx.series.priceToCoordinate(d.points[1].price);
    const ySl = ctx.series.priceToCoordinate(d.points[2].price);
    if (x1 === null || x2 === null || yEntry === null || yTp === null || ySl === null) return out;
    const xm = (x1 + x2) / 2;
    out.push({ index: 0, x: x1, y: yEntry, cursor: 'ew-resize' });
    out.push({ index: 1, x: x2, y: yEntry, cursor: 'ew-resize' });
    out.push({ index: 2, x: xm, y: yTp, cursor: 'ns-resize' });
    out.push({ index: 3, x: xm, y: ySl, cursor: 'ns-resize' });
    out.push({ index: 4, x: xm, y: yEntry, cursor: 'ns-resize' });
    return out;
  }
  if (d.type === 'rect' || d.type === 'measure') {
    if (d.points.length < 2) return out;
    const s0 = pointToScreen(ctx, d.points[0]);
    const s1 = pointToScreen(ctx, d.points[1]);
    if (!s0 || !s1) return out;
    out.push({ index: 0, x: s0.x, y: s0.y, cursor: 'nwse-resize' });
    out.push({ index: 1, x: s1.x, y: s1.y, cursor: 'nwse-resize' });
    out.push({ index: 2, x: s1.x, y: s0.y, cursor: 'nesw-resize' });
    out.push({ index: 3, x: s0.x, y: s1.y, cursor: 'nesw-resize' });
    return out;
  }
  if (d.type === 'brush') {
    return out; // flyt som helhed
  }
  for (let i = 0; i < d.points.length; i++) {
    const s = pointToScreen(ctx, d.points[i]);
    if (s) out.push({ index: i, x: s.x, y: s.y, cursor: 'grab' });
  }
  return out;
}

export interface HitResult {
  drawingId: string;
  handleIndex: number | null; // null = body
  cursor: string;
}

function measureTextBox(d: Drawing, s: ScreenPoint): { x: number; y: number; w: number; h: number } {
  const fontSize = d.fontSize ?? 13;
  const lines = (d.text || 'Tekst').split('\n');
  const maxLen = Math.max(...lines.map((l) => l.length), 4);
  const w = Math.max(54, maxLen * fontSize * 0.6 + 20);
  const h = lines.length * (fontSize + 5) + 12;
  return { x: s.x, y: s.y - h, w, h };
}

export function hitTestDrawings(
  ctx: CoordContext,
  drawings: Drawing[],
  px: number,
  py: number,
  selectedId: string | null,
): HitResult | null {
  const HANDLE_R = 8;
  const TOL = 7;

  // 1) Tjek handles på valgt tegning først
  if (selectedId) {
    const sel = drawings.find((d) => d.id === selectedId && d.visible !== false);
    if (sel && !sel.locked) {
      for (const h of getDrawingHandles(ctx, sel)) {
        if (Math.hypot(px - h.x, py - h.y) <= HANDLE_R) {
          return { drawingId: sel.id, handleIndex: h.index, cursor: h.cursor };
        }
      }
    }
  }

  // 2) Tjek bodies bagfra (øverste først)
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    if (d.visible === false) continue;

    switch (d.type) {
      case 'hline': {
        const y = ctx.series.priceToCoordinate(d.points[0].price);
        if (y !== null && Math.abs(py - y) <= TOL) {
          return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'ns-resize' };
        }
        break;
      }
      case 'vline': {
        const x = timeToX(ctx, d.points[0].time);
        if (x !== null && Math.abs(px - x) <= TOL) {
          return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'ew-resize' };
        }
        break;
      }
      case 'trendline':
      case 'arrow': {
        if (d.points.length < 2) break;
        const a = pointToScreen(ctx, d.points[0]);
        const b = pointToScreen(ctx, d.points[1]);
        if (a && b && distToSegment(px, py, a.x, a.y, b.x, b.y) <= TOL) {
          return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
        }
        break;
      }
      case 'ray': {
        if (d.points.length < 2) break;
        const a = pointToScreen(ctx, d.points[0]);
        const b = pointToScreen(ctx, d.points[1]);
        if (a && b) {
          const end = extendRay(a, b, ctx.width, ctx.height);
          if (distToSegment(px, py, a.x, a.y, end.x, end.y) <= TOL) {
            return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
          }
        }
        break;
      }
      case 'rect':
      case 'measure': {
        if (d.points.length < 2) break;
        const a = pointToScreen(ctx, d.points[0]);
        const b = pointToScreen(ctx, d.points[1]);
        if (!a || !b) break;
        const left = Math.min(a.x, b.x);
        const right = Math.max(a.x, b.x);
        const top = Math.min(a.y, b.y);
        const bottom = Math.max(a.y, b.y);
        const nearEdge =
          distToSegment(px, py, left, top, right, top) <= TOL ||
          distToSegment(px, py, right, top, right, bottom) <= TOL ||
          distToSegment(px, py, right, bottom, left, bottom) <= TOL ||
          distToSegment(px, py, left, bottom, left, top) <= TOL;
        const inside = px >= left && px <= right && py >= top && py <= bottom;
        if (nearEdge || (inside && selectedId === d.id)) {
          return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
        }
        break;
      }
      case 'channel': {
        if (d.points.length < 3) break;
        const a = pointToScreen(ctx, d.points[0]);
        const b = pointToScreen(ctx, d.points[1]);
        const off = channelOffsetPrice(d);
        const c = pointToScreen(ctx, { time: d.points[0].time, price: d.points[0].price + off });
        const e = pointToScreen(ctx, { time: d.points[1].time, price: d.points[1].price + off });
        if (a && b && c && e) {
          if (
            distToSegment(px, py, a.x, a.y, b.x, b.y) <= TOL ||
            distToSegment(px, py, c.x, c.y, e.x, e.y) <= TOL
          ) {
            return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
          }
        }
        break;
      }
      case 'fib': {
        if (d.points.length < 2) break;
        const a = pointToScreen(ctx, d.points[0]);
        const b = pointToScreen(ctx, d.points[1]);
        if (!a || !b) break;
        const left = Math.min(a.x, b.x);
        const right = Math.max(a.x, b.x);
        if (px >= left - TOL && px <= right + TOL) {
          for (const fl of FIB_LEVELS) {
            const p = d.points[1].price + (d.points[0].price - d.points[1].price) * fl.level;
            const y = ctx.series.priceToCoordinate(p);
            if (y !== null && Math.abs(py - y) <= TOL) {
              return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
            }
          }
        }
        break;
      }
      case 'long':
      case 'short': {
        if (d.points.length < 3) break;
        const x1 = timeToX(ctx, d.points[0].time);
        const x2 = timeToX(ctx, d.points[1].time);
        const yEntry = ctx.series.priceToCoordinate(d.points[0].price);
        const yTp = ctx.series.priceToCoordinate(d.points[1].price);
        const ySl = ctx.series.priceToCoordinate(d.points[2].price);
        if (x1 === null || x2 === null || yEntry === null || yTp === null || ySl === null) break;
        const left = Math.min(x1, x2);
        const right = Math.max(x1, x2);
        const top = Math.min(yTp, ySl, yEntry);
        const bottom = Math.max(yTp, ySl, yEntry);
        if (px >= left - 4 && px <= right + 4 && py >= top - 4 && py <= bottom + 4) {
          return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
        }
        break;
      }
      case 'text': {
        const s = pointToScreen(ctx, d.points[0]);
        if (!s) break;
        const box = measureTextBox(d, s);
        if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
          return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
        }
        break;
      }
      case 'brush': {
        for (let j = 1; j < d.points.length; j++) {
          const a = pointToScreen(ctx, d.points[j - 1]);
          const b = pointToScreen(ctx, d.points[j]);
          if (a && b && distToSegment(px, py, a.x, a.y, b.x, b.y) <= TOL + 1) {
            return { drawingId: d.id, handleIndex: null, cursor: d.locked ? 'pointer' : 'move' };
          }
        }
        break;
      }
    }
  }
  return null;
}

/** Opdaterer en tegning når et handle trækkes til et nyt chart-punkt. */
export function applyHandleDrag(d: Drawing, handleIndex: number, pt: ChartPoint): Drawing {
  const pts = d.points.map((p) => ({ ...p }));
  if (d.type === 'hline') {
    pts[0].price = pt.price;
    return { ...d, points: pts };
  }
  if (d.type === 'vline') {
    pts[0].time = pt.time;
    return { ...d, points: pts };
  }
  if (d.type === 'long' || d.type === 'short') {
    const isLong = d.type === 'long';
    const minGap = Math.max(Math.abs(pts[0].price) * 0.0005, 1e-9);
    if (handleIndex === 0) {
      pts[0].time = pt.time;
    } else if (handleIndex === 1) {
      pts[1].time = pt.time;
      pts[2].time = pt.time;
    } else if (handleIndex === 2) {
      // TP
      pts[1].price = isLong ? Math.max(pts[0].price + minGap, pt.price) : Math.min(pts[0].price - minGap, pt.price);
    } else if (handleIndex === 3) {
      // SL
      pts[2].price = isLong ? Math.min(pts[0].price - minGap, pt.price) : Math.max(pts[0].price + minGap, pt.price);
    } else if (handleIndex === 4) {
      // Entry
      pts[0].price = isLong
        ? Math.min(pts[1].price - minGap, Math.max(pts[2].price + minGap, pt.price))
        : Math.max(pts[1].price + minGap, Math.min(pts[2].price - minGap, pt.price));
    }
    return { ...d, points: pts };
  }
  if (d.type === 'rect' || d.type === 'measure') {
    if (handleIndex === 0) {
      pts[0] = pt;
    } else if (handleIndex === 1) {
      pts[1] = pt;
    } else if (handleIndex === 2) {
      pts[1].time = pt.time;
      pts[0].price = pt.price;
    } else if (handleIndex === 3) {
      pts[0].time = pt.time;
      pts[1].price = pt.price;
    }
    return { ...d, points: pts };
  }
  if (pts[handleIndex]) {
    pts[handleIndex] = pt;
  }
  return { ...d, points: pts };
}

/** Opretter en ny Long/Short-position med fornuftig standardstørrelse ud fra synligt prisinterval. */
export function createPositionDrawing(
  type: 'long' | 'short',
  entry: ChartPoint,
  ctx: CoordContext,
): Drawing {
  const topP = ctx.series.coordinateToPrice(0);
  const botP = ctx.series.coordinateToPrice(ctx.height);
  const visibleSpan = topP !== null && botP !== null ? Math.abs(topP - botP) : entry.price * 0.06;
  const risk = Math.max(visibleSpan * 0.12, entry.price * 0.002);
  const reward = risk * 2;
  const widthSec = ctx.intervalSec * 28;
  const isLong = type === 'long';
  return {
    id: createDrawingId(),
    type,
    color: isLong ? '#16c784' : '#f6465d',
    lineWidth: 1.5,
    fillOpacity: DEFAULT_POSITION_OPACITY,
    points: [
      { time: entry.time, price: entry.price },
      { time: entry.time + widthSec, price: isLong ? entry.price + reward : entry.price - reward },
      { time: entry.time + widthSec, price: isLong ? entry.price - risk : entry.price + risk },
    ],
  };
}

// ─── Canvas-rendering ────────────────────────────────────────────────────────

function drawRoundedRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function drawPill(
  g: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  bg: string,
  fg: string,
  align: 'center' | 'left' | 'right' = 'center',
  font = '600 10.5px "JetBrains Mono", ui-monospace, monospace',
) {
  g.save();
  g.font = font;
  const tw = g.measureText(text).width;
  const padX = 7;
  const h = 19;
  const w = tw + padX * 2;
  const x = align === 'center' ? cx - w / 2 : align === 'left' ? cx : cx - w;
  const y = cy - h / 2;
  g.fillStyle = bg;
  drawRoundedRect(g, x, y, w, h, 4);
  g.fill();
  g.fillStyle = fg;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(text, x + padX, cy + 0.5);
  g.restore();
}

export function renderDrawing(
  g: CanvasRenderingContext2D,
  ctx: CoordContext,
  d: Drawing,
  selected: boolean,
  hovered: boolean,
) {
  if (d.visible === false || d.points.length === 0) return;
  g.save();
  const lw = d.lineWidth || 1.75;
  const boost = selected ? 0.6 : hovered ? 0.35 : 0;
  g.strokeStyle = d.color;
  g.fillStyle = d.color;
  g.lineWidth = lw + boost;
  g.lineCap = 'round';
  g.lineJoin = 'round';

  switch (d.type) {
    case 'hline': {
      const y = ctx.series.priceToCoordinate(d.points[0].price);
      if (y === null) break;
      if (d.dashed) g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(ctx.width, y);
      g.stroke();
      g.setLineDash([]);
      const priceText = formatPrice(d.points[0].price, ctx.decimals);
      const label = d.text ? `${d.text} ${priceText}` : priceText;
      drawPill(g, label, ctx.width - 4, y, d.color, '#0b0e14', 'right');
      break;
    }

    case 'vline': {
      const x = timeToX(ctx, d.points[0].time);
      if (x === null) break;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, ctx.height);
      g.stroke();
      const dt = new Date(d.points[0].time * 1000);
      const label = dt.toLocaleString('da-DK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      drawPill(g, label, x, ctx.height - 12, d.color, '#0b0e14', 'center');
      break;
    }

    case 'trendline':
    case 'arrow':
    case 'ray': {
      if (d.points.length < 2) break;
      const a = pointToScreen(ctx, d.points[0]);
      const b = pointToScreen(ctx, d.points[1]);
      if (!a || !b) break;
      const end = d.type === 'ray' ? extendRay(a, b, ctx.width, ctx.height) : b;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(end.x, end.y);
      g.stroke();

      if (d.type === 'arrow') {
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        const head = 11 + lw;
        g.beginPath();
        g.moveTo(b.x, b.y);
        g.lineTo(b.x - head * Math.cos(angle - Math.PI / 6), b.y - head * Math.sin(angle - Math.PI / 6));
        g.moveTo(b.x, b.y);
        g.lineTo(b.x - head * Math.cos(angle + Math.PI / 6), b.y - head * Math.sin(angle + Math.PI / 6));
        g.stroke();
      }
      break;
    }

    case 'rect': {
      if (d.points.length < 2) break;
      const a = pointToScreen(ctx, d.points[0]);
      const b = pointToScreen(ctx, d.points[1]);
      if (!a || !b) break;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      g.fillStyle = hexToRgba(d.color, d.fillOpacity ?? 0.08);
      g.fillRect(x, y, w, h);
      g.strokeRect(x, y, w, h);
      break;
    }

    case 'channel': {
      if (d.points.length < 2) break;
      const a = pointToScreen(ctx, d.points[0]);
      const b = pointToScreen(ctx, d.points[1]);
      if (!a || !b) break;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();

      if (d.points.length >= 3) {
        const off = channelOffsetPrice(d);
        const c = pointToScreen(ctx, { time: d.points[0].time, price: d.points[0].price + off });
        const e = pointToScreen(ctx, { time: d.points[1].time, price: d.points[1].price + off });
        if (c && e) {
          g.fillStyle = hexToRgba(d.color, 0.06);
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.lineTo(e.x, e.y);
          g.lineTo(c.x, c.y);
          g.closePath();
          g.fill();

          g.beginPath();
          g.moveTo(c.x, c.y);
          g.lineTo(e.x, e.y);
          g.stroke();

          // Stiplet midterlinje
          g.save();
          g.setLineDash([5, 5]);
          g.strokeStyle = hexToRgba(d.color, 0.55);
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo((a.x + c.x) / 2, (a.y + c.y) / 2);
          g.lineTo((b.x + e.x) / 2, (b.y + e.y) / 2);
          g.stroke();
          g.restore();
        }
      }
      break;
    }

    case 'fib': {
      if (d.points.length < 2) break;
      const a = pointToScreen(ctx, d.points[0]);
      const b = pointToScreen(ctx, d.points[1]);
      if (!a || !b) break;
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      const p0 = d.points[0].price;
      const p1 = d.points[1].price;

      // Diagonal stiplet grundlinje
      g.save();
      g.setLineDash([4, 4]);
      g.strokeStyle = 'rgba(148,163,184,0.45)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
      g.restore();

      const coords = FIB_LEVELS.map((fl) => {
        const price = p1 + (p0 - p1) * fl.level;
        return { ...fl, price, y: ctx.series.priceToCoordinate(price) };
      });

      for (let i = 0; i < coords.length - 1; i++) {
        const c0 = coords[i];
        const c1 = coords[i + 1];
        if (c0.y !== null && c1.y !== null) {
          g.fillStyle = hexToRgba(c0.color, 0.075);
          g.fillRect(left, Math.min(c0.y, c1.y), right - left, Math.abs(c1.y - c0.y));
        }
      }

      g.font = '500 10.5px "JetBrains Mono", ui-monospace, monospace';
      g.textBaseline = 'bottom';
      for (const c of coords) {
        if (c.y === null) continue;
        g.strokeStyle = c.color;
        g.lineWidth = c.level === 0 || c.level === 1 || c.level === 0.618 ? 1.3 : 1;
        g.beginPath();
        g.moveTo(left, c.y);
        g.lineTo(right, c.y);
        g.stroke();

        g.fillStyle = c.color;
        g.textAlign = 'left';
        g.fillText(`${c.level} (${formatPrice(c.price, ctx.decimals)})`, left + 4, c.y - 2);
      }
      break;
    }

    case 'long':
    case 'short': {
      if (d.points.length < 3) break;
      const isLong = d.type === 'long';
      const x1 = timeToX(ctx, d.points[0].time);
      const x2 = timeToX(ctx, d.points[1].time);
      const yEntry = ctx.series.priceToCoordinate(d.points[0].price);
      const yTp = ctx.series.priceToCoordinate(d.points[1].price);
      const ySl = ctx.series.priceToCoordinate(d.points[2].price);
      if (x1 === null || x2 === null || yEntry === null || yTp === null || ySl === null) break;

      const left = Math.min(x1, x2);
      const w = Math.max(24, Math.abs(x2 - x1));
      const entry = d.points[0].price;
      const tp = d.points[1].price;
      const sl = d.points[2].price;

      const rewardAbs = Math.abs(tp - entry);
      const riskAbs = Math.abs(entry - sl);
      const rr = riskAbs > 0 ? rewardAbs / riskAbs : 0;
      const tpPct = entry > 0 ? ((tp - entry) / entry) * 100 : 0;
      const slPct = entry > 0 ? ((sl - entry) / entry) * 100 : 0;

      const boxOpacity = Math.max(0, Math.min(1, d.fillOpacity ?? DEFAULT_POSITION_OPACITY));

      // Profit zone (grøn)
      const tpTop = Math.min(yEntry, yTp);
      const tpH = Math.abs(yTp - yEntry);
      g.fillStyle = hexToRgba('#16c784', boxOpacity);
      g.fillRect(left, tpTop, w, tpH);
      g.strokeStyle = 'rgba(22, 199, 132, 0.85)';
      g.lineWidth = 1.25;
      g.beginPath();
      g.moveTo(left, yTp);
      g.lineTo(left + w, yTp);
      g.stroke();

      // Stop zone (rød)
      const slTop = Math.min(yEntry, ySl);
      const slH = Math.abs(ySl - yEntry);
      g.fillStyle = hexToRgba('#f6465d', boxOpacity);
      g.fillRect(left, slTop, w, slH);
      g.strokeStyle = 'rgba(246, 70, 93, 0.85)';
      g.beginPath();
      g.moveTo(left, ySl);
      g.lineTo(left + w, ySl);
      g.stroke();

      // Entry-linje
      g.strokeStyle = '#e8eaf0';
      g.lineWidth = 1.5;
      g.setLineDash([5, 3]);
      g.beginPath();
      g.moveTo(left, yEntry);
      g.lineTo(left + w, yEntry);
      g.stroke();
      g.setLineDash([]);

      // Ydre ramme ved hover/selection
      if (selected || hovered) {
        g.strokeStyle = 'rgba(232,234,240,0.45)';
        g.lineWidth = 1;
        g.strokeRect(left, Math.min(yTp, ySl), w, Math.abs(yTp - ySl));
      }

      const cx = left + w / 2;
      const tpSign = tpPct >= 0 ? '+' : '−';
      const slSign = slPct >= 0 ? '+' : '−';
      drawPill(
        g,
        `Mål ${formatPrice(tp, ctx.decimals)} (${tpSign}${Math.abs(tpPct).toFixed(2)}%)`,
        cx,
        yTp + (isLong ? -11 : 11),
        'rgba(22,199,132,0.72)',
        '#061710',
      );
      drawPill(
        g,
        `Stop ${formatPrice(sl, ctx.decimals)} (${slSign}${Math.abs(slPct).toFixed(2)}%)`,
        cx,
        ySl + (isLong ? 11 : -11),
        'rgba(246,70,93,0.72)',
        '#1f060a',
      );

      // Live PnL % hvis aktiv pris findes
      let pnlStr = '';
      if (ctx.currentPrice > 0) {
        const rawPnl = ((ctx.currentPrice - entry) / entry) * 100 * (isLong ? 1 : -1);
        pnlStr = ` · PnL ${rawPnl >= 0 ? '+' : '−'}${Math.abs(rawPnl).toFixed(2)}%`;
      }
      drawPill(
        g,
        `${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)}${pnlStr}`,
        cx,
        yEntry,
        'rgba(16,20,29,0.55)',
        '#e8eaf0',
      );
      break;
    }

    case 'text': {
      const s = pointToScreen(ctx, d.points[0]);
      if (!s) break;
      const fontSize = d.fontSize ?? 13;
      const lines = (d.text || 'Tekst').split('\n');
      g.font = `500 ${fontSize}px "Inter", system-ui, sans-serif`;
      const maxW = Math.max(...lines.map((l) => g.measureText(l).width), 36);
      const padX = 10;
      const padY = 6;
      const lineH = fontSize + 5;
      const w = maxW + padX * 2;
      const h = lines.length * lineH + padY * 2 - 4;
      const x = s.x;
      const y = s.y - h;

      g.fillStyle = 'rgba(16, 20, 29, 0.5)';
      drawRoundedRect(g, x, y, w, h, 6);
      g.fill();
      g.strokeStyle = selected ? '#ffffff' : hexToRgba(d.color, 0.75);
      g.lineWidth = selected ? 1.5 : 1;
      g.stroke();

      // Lille venstre accent-stribe
      g.fillStyle = d.color;
      g.fillRect(x + 2, y + 4, 2.5, h - 8);

      g.fillStyle = '#e8eaf0';
      g.textBaseline = 'top';
      g.textAlign = 'left';
      for (let i = 0; i < lines.length; i++) {
        g.fillText(lines[i], x + padX, y + padY + i * lineH);
      }
      break;
    }

    case 'brush': {
      if (d.points.length < 2) break;
      g.beginPath();
      let started = false;
      for (const p of d.points) {
        const s = pointToScreen(ctx, p);
        if (!s) continue;
        if (!started) {
          g.moveTo(s.x, s.y);
          started = true;
        } else {
          g.lineTo(s.x, s.y);
        }
      }
      if (started) g.stroke();
      break;
    }

    case 'measure': {
      if (d.points.length < 2) break;
      const a = pointToScreen(ctx, d.points[0]);
      const b = pointToScreen(ctx, d.points[1]);
      if (!a || !b) break;
      const left = Math.min(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      const dp = d.points[1].price - d.points[0].price;
      const pct = d.points[0].price > 0 ? (dp / d.points[0].price) * 100 : 0;
      const up = dp >= 0;
      const col = up ? '#16c784' : '#f6465d';
      const dt = Math.abs(d.points[1].time - d.points[0].time);
      const bars = Math.max(0, Math.round(dt / (ctx.intervalSec || 60)));

      g.fillStyle = hexToRgba(col, 0.08);
      g.fillRect(left, top, w, h);
      g.strokeStyle = col;
      g.lineWidth = 1.25;
      g.setLineDash([4, 3]);
      g.strokeRect(left, top, w, h);
      g.setLineDash([]);

      // Kryds-pile
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      g.beginPath();
      g.moveTo(midX, a.y);
      g.lineTo(midX, b.y);
      g.moveTo(a.x, midY);
      g.lineTo(b.x, midY);
      g.stroke();

      const sign = up ? '+' : '−';
      const label = `${sign}${formatPrice(Math.abs(dp), ctx.decimals)} (${sign}${Math.abs(pct).toFixed(2)}%) · ${bars} bars · ${formatDuration(dt)}`;
      drawPill(g, label, midX, up ? top - 13 : top + h + 13, 'rgba(16,20,29,0.6)', col);
      break;
    }
  }

  // Tegn handles hvis valgt
  if (selected && !d.locked) {
    const handles = getDrawingHandles(ctx, d);
    for (const h of handles) {
      g.beginPath();
      g.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
      g.fillStyle = '#0d1017';
      g.fill();
      g.lineWidth = 1.8;
      g.strokeStyle = '#f0b90b';
      g.stroke();
    }
  }

  g.restore();
}
