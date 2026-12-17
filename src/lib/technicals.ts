// Tekniske indikatorer til grafen. Alle funktioner returnerer arrays af samme længde
// som input. Værdier i opvarmningsperioden er NaN og springes over i grafen.
import type { Kline } from './aster';

export interface Point {
  time: number;
  value: number;
  color?: string;
}

export type AlignedPoint = { time: number; value?: number; color?: string };

/**
 * Tilpasser en indikatorserie 1:1 til hovedgrafens tidsakse ved at indsætte
 * whitespace-punkter ({ time }) for opvarmningsperioder og NaN-huller.
 * Det sikrer at logisk indeks i altid svarer til samme lysestage på hovedgrafen.
 */
export function alignSeriesToTimes(times: readonly number[], data: readonly Point[]): AlignedPoint[] {
  if (times.length === 0) return [];
  const byTime = new Map<number, Point>();
  for (const p of data) {
    if (Number.isFinite(p.value)) byTime.set(p.time, p);
  }
  const out = new Array<AlignedPoint>(times.length);
  for (let i = 0; i < times.length; i++) {
    const time = times[i];
    const hit = byTime.get(time);
    if (!hit) out[i] = { time };
    else if (hit.color !== undefined) out[i] = { time, value: hit.value, color: hit.color };
    else out[i] = { time, value: hit.value };
  }
  return out;
}

/** Vælger passende antal decimaler til en indikatorpane (f.eks. MACD på lavpris-tokens). */
export function inferPanePrecision(pane: PaneSpec): number {
  if (pane.format === 'volume') return 0;
  if (pane.range) {
    const span = Math.abs(pane.range[1] - pane.range[0]);
    return span >= 20 ? 1 : span >= 2 ? 2 : 4;
  }
  let maxAbs = 0;
  for (const s of pane.series) {
    for (const p of s.data) {
      const a = Math.abs(p.value);
      if (Number.isFinite(a) && a > maxAbs) maxAbs = a;
    }
  }
  if (maxAbs === 0) return 2;
  if (maxAbs >= 100) return 1;
  if (maxAbs >= 10) return 2;
  if (maxAbs >= 0.5) return 3;
  if (maxAbs >= 0.05) return 4;
  if (maxAbs >= 0.005) return 5;
  if (maxAbs >= 0.0005) return 6;
  return 8;
}

export type IndicatorKey = 'bollinger' | 'vwap' | 'supertrend' | 'profile' | 'rsi' | 'macd' | 'stoch' | 'mcb' | 'taker';
export type IndicatorSettings = Record<IndicatorKey, boolean>;

export const INDICATOR_DEFAULTS: IndicatorSettings = {
  bollinger: false,
  vwap: false,
  supertrend: false,
  profile: false,
  rsi: false,
  macd: false,
  stoch: false,
  mcb: false,
  taker: false,
};

export interface OverlaySpec {
  key: string;
  color: string;
  lineWidth: 1 | 2;
  data: Point[];
}

export interface PaneSpec {
  key: string;
  title: string;
  legend: string;
  range?: [number, number];
  format?: 'price' | 'volume';
  levels: { value: number; color: string }[];
  series: { kind: 'line' | 'hist'; label?: string; color: string; data: Point[] }[];
}

export interface ProfileSpec {
  min: number;
  max: number;
  volumes: number[];
}

export interface IndicatorData {
  overlays: OverlaySpec[];
  panes: PaneSpec[];
  profile: ProfileSpec | null;
}

const NAN = Number.NaN;
const isNum = (v: number) => Number.isFinite(v);

export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NAN);
  let sum = 0;
  let bad = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (isNum(v)) sum += v;
    else bad++;
    if (i >= period) {
      const old = values[i - period];
      if (isNum(old)) sum -= old;
      else bad--;
    }
    if (i >= period - 1 && bad === 0) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NAN);
  const k = 2 / (period + 1);
  let prev = NAN;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) continue;
    count++;
    prev = isNum(prev) ? v * k + prev * (1 - k) : v;
    if (count >= period) out[i] = prev;
  }
  return out;
}

export function rsi(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(NAN);
  if (closes.length <= period) return out;
  const toRsi = (g: number, l: number) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  let ag = gain / period;
  let al = loss / period;
  out[period] = toRsi(ag, al);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = toRsi(ag, al);
  }
  return out;
}

export function macd(closes: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => (isNum(f[i]) && isNum(s[i]) ? f[i] - s[i] : NAN));
  const sig = ema(line, signal);
  const hist = line.map((v, i) => (isNum(v) && isNum(sig[i]) ? v - sig[i] : NAN));
  return { line, signal: sig, hist };
}

export function bollinger(closes: number[], period = 20, mult = 2) {
  const mid = sma(closes, period);
  const upper = new Array<number>(closes.length).fill(NAN);
  const lower = new Array<number>(closes.length).fill(NAN);
  for (let i = period - 1; i < closes.length; i++) {
    if (!isNum(mid[i])) continue;
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) v += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

export function stochastic(candles: Kline[], k = 14, d = 3) {
  const kv = new Array<number>(candles.length).fill(NAN);
  for (let i = k - 1; i < candles.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - k + 1; j <= i; j++) {
      hh = Math.max(hh, candles[j].high);
      ll = Math.min(ll, candles[j].low);
    }
    kv[i] = hh === ll ? 50 : ((candles[i].close - ll) / (hh - ll)) * 100;
  }
  return { k: kv, d: sma(kv, d) };
}

export function vwap(candles: Kline[]): number[] {
  let pv = 0;
  let vol = 0;
  return candles.map(c => {
    const tp = (c.high + c.low + c.close) / 3;
    pv += tp * c.volume;
    vol += c.volume;
    return vol > 0 ? pv / vol : NAN;
  });
}

export function atr(candles: Kline[], period: number): number[] {
  const out = new Array<number>(candles.length).fill(NAN);
  let prev = NAN;
  let sum = 0;
  candles.forEach((c, i) => {
    const tr = i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close));
    if (i < period) {
      sum += tr;
      if (i === period - 1) {
        prev = sum / period;
        out[i] = prev;
      }
    } else {
      prev = (prev * (period - 1) + tr) / period;
      out[i] = prev;
    }
  });
  return out;
}

export function supertrend(candles: Kline[], period = 10, mult = 3): number[] {
  const a = atr(candles, period);
  const out = new Array<number>(candles.length).fill(NAN);
  let fu = NAN;
  let fl = NAN;
  let trend = 1;
  for (let i = 0; i < candles.length; i++) {
    if (!isNum(a[i])) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const up = hl2 + mult * a[i];
    const lo = hl2 - mult * a[i];
    if (!isNum(fu) || i === 0) {
      fu = up;
      fl = lo;
    } else {
      const prevClose = candles[i - 1].close;
      fu = up < fu || prevClose > fu ? up : fu;
      fl = lo > fl || prevClose < fl ? lo : fl;
    }
    if (trend === 1 && candles[i].close < fl) trend = -1;
    else if (trend === -1 && candles[i].close > fu) trend = 1;
    out[i] = trend === 1 ? fl : fu;
  }
  return out;
}

/** WaveTrend + money flow. Tilnærmelse af Market Cipher B. Den originale formel er proprietær. */
export function waveTrend(candles: Kline[]) {
  const ap = candles.map(c => (c.high + c.low + c.close) / 3);
  const esa = ema(ap, 9);
  const d = ema(ap.map((v, i) => (isNum(esa[i]) ? Math.abs(v - esa[i]) : NAN)), 9);
  const ci = ap.map((v, i) => (isNum(d[i]) && d[i] !== 0 ? (v - esa[i]) / (0.015 * d[i]) : NAN));
  const wt1 = ema(ci, 12);
  const wt2 = sma(wt1, 4);
  const flow = candles.map((c, i) => {
    if (i === 0) return 0;
    const dir = ap[i] > ap[i - 1] ? 1 : ap[i] < ap[i - 1] ? -1 : 0;
    return dir * ap[i] * c.volume;
  });
  const mfi = new Array<number>(candles.length).fill(NAN);
  for (let i = 60; i < candles.length; i++) {
    let pos = 0;
    let neg = 0;
    for (let j = i - 59; j <= i; j++) {
      if (flow[j] > 0) pos += flow[j];
      else neg -= flow[j];
    }
    mfi[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return { wt1, wt2, mfi };
}

/** Taker-volumen: køb-initieret volumen minus sælg-initieret volumen pr. bar. */
export function takerDelta(candles: Kline[]): number[] {
  return candles.map(c => 2 * c.takerBuyVolume - c.volume);
}

export function volumeProfile(candles: Kline[], count = 200, bins = 40): ProfileSpec | null {
  const slice = candles.slice(-count);
  if (slice.length < 5) return null;
  const min = Math.min(...slice.map(c => c.low));
  const max = Math.max(...slice.map(c => c.high));
  if (!(max > min)) return null;
  const volumes = new Array<number>(bins).fill(0);
  const step = (max - min) / bins;
  for (const c of slice) {
    const tp = (c.high + c.low + c.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((tp - min) / step)));
    volumes[idx] += c.volume;
  }
  return { min, max, volumes };
}

const COLORS = {
  white: '#f5f7fb',
  purple: '#a855f7',
  cyan: '#38d4f0',
  amber: '#f5b84a',
  grey: '#8b93a7',
  dim: '#4b5566',
};

export function computeIndicators(candles: Kline[], s: IndicatorSettings): IndicatorData {
  const out: IndicatorData = { overlays: [], panes: [], profile: null };
  if (candles.length < 3) return out;
  const closes = candles.map(c => c.close);
  const pts = (values: number[]): Point[] => {
    const result: Point[] = [];
    values.forEach((v, i) => {
      if (isNum(v)) result.push({ time: candles[i].time, value: v });
    });
    return result;
  };
  const colored = (values: number[], pick: (v: number) => string): Point[] => {
    const result: Point[] = [];
    values.forEach((v, i) => {
      if (isNum(v)) result.push({ time: candles[i].time, value: v, color: pick(v) });
    });
    return result;
  };
  const lastOf = (p: Point[]) => (p.length ? p[p.length - 1].value : NAN);
  const fmt = (v: number, d = 1) => (isNum(v) ? v.toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d }) : '-');
  const fmtAuto = (v: number) => {
    if (!isNum(v)) return '-';
    const a = Math.abs(v);
    const d = a >= 100 ? 1 : a >= 1 ? 2 : a >= 0.01 ? 4 : a >= 0.0001 ? 6 : 8;
    return fmt(v, d);
  };
  const fmtVol = (v: number) => {
    if (!isNum(v)) return '-';
    const a = Math.abs(v);
    const sign = v > 0 ? '+' : v < 0 ? '−' : '';
    if (a >= 1e9) return `${sign}${fmt(a / 1e9, 2)}B`;
    if (a >= 1e6) return `${sign}${fmt(a / 1e6, 2)}M`;
    if (a >= 1e3) return `${sign}${fmt(a / 1e3, 1)}K`;
    return `${sign}${fmt(a, 0)}`;
  };

  if (s.bollinger) {
    const b = bollinger(closes);
    out.overlays.push(
      { key: 'bb-up', color: COLORS.grey, lineWidth: 1, data: pts(b.upper) },
      { key: 'bb-mid', color: COLORS.dim, lineWidth: 1, data: pts(b.mid) },
      { key: 'bb-low', color: COLORS.grey, lineWidth: 1, data: pts(b.lower) },
    );
  }
  if (s.vwap) out.overlays.push({ key: 'vwap', color: COLORS.amber, lineWidth: 1, data: pts(vwap(candles)) });
  if (s.supertrend) {
    const st = supertrend(candles);
    out.overlays.push(
      { key: 'st-up', color: COLORS.cyan, lineWidth: 2, data: pts(st.map((v, i) => (closes[i] >= v ? v : NAN))) },
      { key: 'st-down', color: COLORS.purple, lineWidth: 2, data: pts(st.map((v, i) => (closes[i] < v ? v : NAN))) },
    );
  }
  if (s.profile) out.profile = volumeProfile(candles);

  if (s.rsi) {
    const data = pts(rsi(closes, 14));
    out.panes.push({
      key: 'rsi', title: 'RSI (14)', legend: `RSI ${fmt(lastOf(data))}`, range: [0, 100],
      levels: [{ value: 70, color: COLORS.dim }, { value: 30, color: COLORS.dim }],
      series: [{ kind: 'line', label: 'RSI', color: COLORS.cyan, data }],
    });
  }
  if (s.macd) {
    const m = macd(closes);
    const line = pts(m.line);
    const sig = pts(m.signal);
    const hist = colored(m.hist, v => (v >= 0 ? '#23cfa1' : '#ff6375'));
    out.panes.push({
      key: 'macd', title: 'MACD (12, 26, 9)', legend: `MACD ${fmtAuto(lastOf(line))} · Sig ${fmtAuto(lastOf(sig))}`,
      levels: [{ value: 0, color: COLORS.dim }],
      series: [
        { kind: 'hist', label: 'Hist', color: COLORS.grey, data: hist },
        { kind: 'line', label: 'MACD', color: COLORS.amber, data: line },
        { kind: 'line', label: 'Sig', color: COLORS.purple, data: sig },
      ],
    });
  }
  if (s.stoch) {
    const st = stochastic(candles);
    const k = pts(st.k);
    const d = pts(st.d);
    out.panes.push({
      key: 'stoch', title: 'Stokastisk (14, 3)', legend: `%K ${fmt(lastOf(k))} · %D ${fmt(lastOf(d))}`, range: [0, 100],
      levels: [{ value: 80, color: COLORS.dim }, { value: 20, color: COLORS.dim }],
      series: [
        { kind: 'line', label: '%K', color: COLORS.cyan, data: k },
        { kind: 'line', label: '%D', color: COLORS.amber, data: d },
      ],
    });
  }
  if (s.mcb) {
    const w = waveTrend(candles);
    const wt1 = pts(w.wt1);
    const wt2 = pts(w.wt2);
    // Centrér MFI omkring 0 (-50..+50) så positivt og negativt pengestrømssignal stemmer med WaveTrend.
    const mfiCentered = w.mfi.map(v => (isNum(v) ? v - 50 : NAN));
    out.panes.push({
      key: 'mcb', title: 'Market Cipher B (tilnærmelse)', legend: `WT1 ${fmt(lastOf(wt1))} · WT2 ${fmt(lastOf(wt2))}`, range: [-100, 100],
      levels: [{ value: 60, color: COLORS.dim }, { value: 0, color: COLORS.dim }, { value: -60, color: COLORS.dim }],
      series: [
        { kind: 'hist', label: 'MFI', color: COLORS.dim, data: colored(mfiCentered, v => (v >= 0 ? 'rgba(35,207,161,0.45)' : 'rgba(255,99,117,0.45)')) },
        { kind: 'line', label: 'WT1', color: COLORS.white, data: wt1 },
        { kind: 'line', label: 'WT2', color: COLORS.purple, data: wt2 },
      ],
    });
  }
  if (s.taker) {
    const d = takerDelta(candles);
    const data = colored(d, v => (v >= 0 ? '#23cfa1' : '#ff6375'));
    out.panes.push({
      key: 'taker', title: 'Taker-volumen (TBT)', legend: `Δ ${fmtVol(d[d.length - 1] ?? NAN)}`, format: 'volume',
      levels: [{ value: 0, color: COLORS.dim }],
      series: [{ kind: 'hist', label: 'Δ', color: COLORS.grey, data }],
    });
  }
  return out;
}
