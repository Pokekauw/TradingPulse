// ─── Liquidation Heatmap Engine ──────────────────────────────────────────────
// Beregner 2D likvidations-heatmap (tid × pris) ud fra Aster klines, taker-buy
// ratio, funding-skew og leverage-niveauer (5x–100x), kalibreret mod live Open
// Interest (USD). Adskiller aktive (overlevende) zoner fra allerede likviderede
// zoner (hvor prisen senere i historikken handlede igennem og udløste dem).

import type { Kline } from './aster';

export const ALL_LEVERAGES = [5, 10, 25, 50, 100] as const;
export type LeverageTier = (typeof ALL_LEVERAGES)[number];

export interface HeatmapSettings {
  enabled: boolean;
  leverages: LeverageTier[];
  opacity: number; // 0.2 - 1.0
  showProfile: boolean;
  showLabels: boolean;
  showLiveLiqs: boolean;
  showLiquidated: boolean;
}

export const DEFAULT_HEATMAP_SETTINGS: HeatmapSettings = {
  enabled: false,
  leverages: [10, 25, 50, 100],
  opacity: 0.72,
  showProfile: true,
  showLabels: true,
  showLiveLiqs: true,
  showLiquidated: true,
};

const LEVERAGE_WEIGHTS: Record<LeverageTier, number> = {
  5: 0.12,
  10: 0.24,
  25: 0.29,
  50: 0.22,
  100: 0.13,
};

export interface LiquidityCluster {
  price: number;
  usd: number;
  side: 'long' | 'short';
  row: number;
}

export interface LiquidationHeatmapModel {
  times: number[]; // candle timestamps (sekunder), længde = cols
  cols: number;
  rows: number;
  minPrice: number;
  maxPrice: number;
  step: number;
  /** Samlet (aktiv + likvideret) estimeret liq-USD [col * rows + row]. */
  grid: Float32Array;
  /** Likvidationer ved tid col, som stadig overlever frem til seneste bar. */
  aliveGrid: Float32Array;
  /** Likvidationer ved tid col, som prisen senere har ramt og likvideret (tabte penge). */
  sweptGrid: Float32Array;
  /** Overlevende long-likvidationer ved seneste bar (under nuværende pris). */
  profileLong: Float32Array;
  /** Overlevende short-likvidationer ved seneste bar (over nuværende pris). */
  profileShort: Float32Array;
  maxCell: number;
  scaleMax: number; // p97-baseret loft for god visuel kontrast
  maxProfile: number;
  totalSurvivingLongUsd: number;
  totalSurvivingShortUsd: number;
  totalLiquidatedLongUsd: number;
  totalLiquidatedShortUsd: number;
  totalLiquidatedUsd: number;
  calibratedToOI: boolean;
  openInterestUsd: number;
  topClusters: LiquidityCluster[];
}

export interface HeatmapHoverReadout {
  price: number;
  liqSide: 'long' | 'short' | 'none';
  bucketLiqUsd: number;
  cumulativeLiqUsd: number;
  sweptAtCursorUsd: number;
  distancePct: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function depositGaussian(arr: Float32Array, rowFloat: number, amount: number, rows: number) {
  const r = Math.round(rowFloat);
  if (r < 0 || r >= rows) return;
  arr[r] += amount * 0.62;
  if (r > 0) arr[r - 1] += amount * 0.19;
  if (r < rows - 1) arr[r + 1] += amount * 0.19;
}

export function computeLiquidationHeatmap(
  candles: Kline[],
  openInterestUsd: number | null,
  fundingRate: number,
  leverages: LeverageTier[],
  rows = 140,
): LiquidationHeatmapModel | null {
  if (candles.length < 10) return null;
  const activeLevs: LeverageTier[] = leverages.length > 0 ? leverages : [10, 25, 50, 100];

  // Brug op til de seneste 400 candles for skarphed og hastighed
  const slice = candles.length > 400 ? candles.slice(candles.length - 400) : candles;
  const cols = slice.length;
  const lastPrice = slice[cols - 1].close;
  if (!isFinite(lastPrice) || lastPrice <= 0) return null;

  let cMin = Infinity;
  let cMax = -Infinity;
  for (let i = 0; i < cols; i++) {
    if (slice[i].low < cMin) cMin = slice[i].low;
    if (slice[i].high > cMax) cMax = slice[i].high;
  }

  const minLev = Math.min(...activeLevs);
  const pad = Math.min(0.22, Math.max(0.055, 1 / minLev + 0.012));
  let minPrice = Math.min(cMin * 0.992, lastPrice * (1 - pad));
  let maxPrice = Math.max(cMax * 1.008, lastPrice * (1 + pad));

  // Undgå at ekstreme wicks ødelægger opløsningen omkring nuværende pris
  minPrice = Math.max(minPrice, lastPrice * 0.58);
  maxPrice = Math.min(maxPrice, lastPrice * 1.55);
  if (maxPrice <= minPrice) return null;

  const step = (maxPrice - minPrice) / rows;
  const invStep = 1 / step;

  // Normalisér leverage-vægte
  let wSum = 0;
  for (const l of activeLevs) wSum += LEVERAGE_WEIGHTS[l];
  const levSpecs = activeLevs.map((l) => ({
    lev: l,
    weight: LEVERAGE_WEIGHTS[l] / (wSum || 1),
    // Effektiv maintenance margin rate skalerer med leverage
    mmr: Math.min(0.004 + (1 / l) * 0.11, 0.045),
  }));

  const fundingSkew = clamp((isFinite(fundingRate) ? fundingRate : 0) * 90, -0.14, 0.14);

  const longGrid = new Float32Array(cols * rows);
  const shortGrid = new Float32Array(cols * rows);
  const lowRows = new Int32Array(cols);
  const highRows = new Int32Array(cols);
  const longB = new Float32Array(rows);
  const shortB = new Float32Array(rows);
  const times = new Array<number>(cols);

  // Svag naturlig decay pr. bar (organisk lukning af positioner / TP)
  const decay = 0.995;
  let rawSweptLong = 0;
  let rawSweptShort = 0;

  for (let t = 0; t < cols; t++) {
    const c = slice[t];
    times[t] = c.time;

    // 1) Decay + sweep af likvidationer som prisen rammer i denne bar
    const lowRow = Math.floor((c.low - minPrice) * invStep);
    const highRow = Math.ceil((c.high - minPrice) * invStep);
    lowRows[t] = lowRow;
    highRows[t] = highRow;

    for (let r = 0; r < rows; r++) {
      // Long-likvidationer ligger under entry. Hvis prisen falder ned til/under r, likvideres de.
      if (r >= lowRow) {
        if (longB[r] > 0) {
          rawSweptLong += longB[r];
          longB[r] = 0;
        }
      } else {
        longB[r] *= decay;
      }
      // Short-likvidationer ligger over entry. Hvis prisen stiger op til/over r, likvideres de.
      if (r <= highRow) {
        if (shortB[r] > 0) {
          rawSweptShort += shortB[r];
          shortB[r] = 0;
        }
      } else {
        shortB[r] *= decay;
      }
    }

    // 2) Tilføj nye estimerede positioner åbnet i bar t
    const qVol = c.quoteVolume > 0 ? c.quoteVolume : c.volume * c.close;
    if (qVol > 0 && isFinite(qVol)) {
      const rawBuy = c.quoteVolume > 0 && c.takerBuyQuoteVolume > 0
        ? clamp(c.takerBuyQuoteVolume / c.quoteVolume, 0.22, 0.78)
        : 0.5;
      const longShare = clamp(rawBuy * 0.65 + (0.5 + fundingSkew) * 0.35, 0.2, 0.8);
      const shortShare = 1 - longShare;

      const typical = (c.high + c.low + c.close) / 3;
      const anchors: Array<[number, number]> = [
        [typical, 0.5],
        [c.close, 0.3],
        [c.open, 0.2],
      ];

      for (const [entry, aWeight] of anchors) {
        for (const spec of levSpecs) {
          const baseAmt = qVol * aWeight * spec.weight;
          const longLiq = entry * (1 - 1 / spec.lev + spec.mmr);
          if (longLiq < c.low && longLiq >= minPrice && longLiq <= maxPrice) {
            depositGaussian(longB, (longLiq - minPrice) * invStep, baseAmt * longShare, rows);
          }
          const shortLiq = entry * (1 + 1 / spec.lev - spec.mmr);
          if (shortLiq > c.high && shortLiq >= minPrice && shortLiq <= maxPrice) {
            depositGaussian(shortB, (shortLiq - minPrice) * invStep, baseAmt * shortShare, rows);
          }
        }
      }
    }

    // 3) Gem snapshot for long og short separat så vi kan splitte i aktive vs. likviderede
    const offset = t * rows;
    longGrid.set(longB, offset);
    shortGrid.set(shortB, offset);
  }

  // 4) Kalibrér mod faktisk Open Interest (USD)
  let rawSurvLong = 0;
  let rawSurvShort = 0;
  for (let r = 0; r < rows; r++) {
    rawSurvLong += longB[r];
    rawSurvShort += shortB[r];
  }
  const rawTotal = rawSurvLong + rawSurvShort;
  const hasOI = openInterestUsd !== null && isFinite(openInterestUsd) && openInterestUsd > 0;
  // Hvis OI kendes: skaler samlede overlevende likvidationer til OI (konservativt & realistisk).
  // Ellers: brug 8% af akkumuleret overlevende volumen som rimelig proxy.
  const scale = rawTotal > 0 ? (hasOI ? openInterestUsd / rawTotal : 0.08) : 1;

  for (let r = 0; r < rows; r++) {
    longB[r] *= scale;
    shortB[r] *= scale;
  }

  // 5) Opdel 2D-grid i aktive (overlever til højre kant) og likviderede (ramt af en senere bar)
  const grid = new Float32Array(cols * rows);
  const aliveGrid = new Float32Array(cols * rows);
  const sweptGrid = new Float32Array(cols * rows);

  let minFutureLow = 0x7fffffff;
  let maxFutureHigh = -0x7fffffff;

  for (let t = cols - 1; t >= 0; t--) {
    const offset = t * rows;
    for (let r = 0; r < rows; r++) {
      const l = longGrid[offset + r] * scale;
      const s = shortGrid[offset + r] * scale;
      if (l === 0 && s === 0) continue;

      const lSwept = l > 0 && r >= minFutureLow;
      const sSwept = s > 0 && r <= maxFutureHigh;

      const alive = (lSwept ? 0 : l) + (sSwept ? 0 : s);
      const swept = (lSwept ? l : 0) + (sSwept ? s : 0);
      aliveGrid[offset + r] = alive;
      sweptGrid[offset + r] = swept;
      grid[offset + r] = alive + swept;
    }
    if (lowRows[t] < minFutureLow) minFutureLow = lowRows[t];
    if (highRows[t] > maxFutureHigh) maxFutureHigh = highRows[t];
  }

  // 6) Find max og p97 for skarp kontrast
  let maxCell = 0;
  const nonZero: number[] = [];
  const sampleStride = Math.max(1, Math.floor(grid.length / 8000));
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v > maxCell) maxCell = v;
    if (i % sampleStride === 0 && v > 0) nonZero.push(v);
  }
  nonZero.sort((a, b) => a - b);
  const p97 = nonZero.length > 0 ? nonZero[Math.floor(nonZero.length * 0.97)] : maxCell;
  const scaleMax = Math.max(p97, maxCell * 0.35, 1);

  let maxProfile = 0;
  for (let r = 0; r < rows; r++) {
    if (longB[r] > maxProfile) maxProfile = longB[r];
    if (shortB[r] > maxProfile) maxProfile = shortB[r];
  }

  // 7) Find top 3 lokale klynger (magneter) over og under nuværende pris
  const findPeaks = (arr: Float32Array, side: 'long' | 'short'): LiquidityCluster[] => {
    const candidates: LiquidityCluster[] = [];
    for (let r = 1; r < rows - 1; r++) {
      const v = arr[r];
      if (v <= 0) continue;
      if (v >= arr[r - 1] && v >= arr[r + 1]) {
        const clusterUsd = arr[r - 1] + arr[r] + arr[r + 1];
        candidates.push({
          price: minPrice + (r + 0.5) * step,
          usd: clusterUsd,
          side,
          row: r,
        });
      }
    }
    candidates.sort((a, b) => b.usd - a.usd);
    const chosen: LiquidityCluster[] = [];
    for (const c of candidates) {
      if (chosen.every((x) => Math.abs(x.row - c.row) >= 7)) {
        chosen.push(c);
        if (chosen.length >= 3) break;
      }
    }
    return chosen;
  };

  const topClusters = [...findPeaks(shortB, 'short'), ...findPeaks(longB, 'long')];
  const totalLiquidatedLongUsd = rawSweptLong * scale;
  const totalLiquidatedShortUsd = rawSweptShort * scale;

  return {
    times,
    cols,
    rows,
    minPrice,
    maxPrice,
    step,
    grid,
    aliveGrid,
    sweptGrid,
    profileLong: longB,
    profileShort: shortB,
    maxCell,
    scaleMax,
    maxProfile,
    totalSurvivingLongUsd: rawSurvLong * scale,
    totalSurvivingShortUsd: rawSurvShort * scale,
    totalLiquidatedLongUsd,
    totalLiquidatedShortUsd,
    totalLiquidatedUsd: totalLiquidatedLongUsd + totalLiquidatedShortUsd,
    calibratedToOI: hasOI,
    openInterestUsd: hasOI ? openInterestUsd : rawTotal * scale,
    topClusters,
  };
}

/** Perceptuel farveskala til aktive likvidationszoner: indigo -> violet -> cyan -> smaragd -> gul -> hvidgul. */
const ACTIVE_STOPS: Array<[number, number, number, number]> = [
  [0.0, 13, 16, 28],
  [0.14, 30, 27, 75],
  [0.32, 76, 29, 149],
  [0.52, 8, 145, 178],
  [0.72, 16, 185, 129],
  [0.88, 250, 204, 21],
  [1.0, 254, 240, 138],
];

/** Rødlig farveskala til allerede likviderede zoner (tabte penge til venstre på grafen). */
const SWEPT_STOPS: Array<[number, number, number, number]> = [
  [0.0, 48, 10, 14],
  [0.18, 96, 16, 24],
  [0.42, 156, 22, 34],
  [0.66, 212, 34, 48],
  [0.86, 244, 63, 76],
  [1.0, 255, 124, 114],
];

function sampleStops(
  stops: Array<[number, number, number, number]>,
  normalized: number,
  maxAlpha: number,
  gamma = 0.72,
): [number, number, number, number] {
  const t = clamp(normalized, 0, 1);
  if (t <= 0.015) return [0, 0, 0, 0];
  let i = 0;
  while (i < stops.length - 2 && t > stops[i + 1][0]) i++;
  const a = stops[i];
  const b = stops[i + 1];
  const f = (t - a[0]) / (b[0] - a[0] || 1);
  const r = Math.round(a[1] + (b[1] - a[1]) * f);
  const g = Math.round(a[2] + (b[2] - a[2]) * f);
  const bl = Math.round(a[3] + (b[3] - a[3]) * f);
  const alpha = Math.round(clamp(Math.pow(t, gamma) * maxAlpha, 0, 1) * 255);
  return [r, g, bl, alpha];
}

export function heatmapColorRgba(normalized: number, maxAlpha: number): [number, number, number, number] {
  return sampleStops(ACTIVE_STOPS, normalized, maxAlpha, 0.72);
}

export function sweptHeatmapColorRgba(normalized: number, maxAlpha: number): [number, number, number, number] {
  return sampleStops(SWEPT_STOPS, normalized, maxAlpha, 0.68);
}

export function heatmapCssColor(normalized: number, maxAlpha: number): string {
  const [r, g, b, a] = heatmapColorRgba(normalized, maxAlpha);
  if (a === 0) return 'transparent';
  return `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`;
}

function findColForTime(times: number[], hoverTime: number): number {
  const n = times.length;
  if (n === 0 || hoverTime < times[0] || hoverTime > times[n - 1]) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= hoverTime) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Beregner likvidations-aflæsning ved en given pris (og evt. historisk tidspunkt for likviderede zoner). */
export function queryHeatmapAtPrice(
  liq: LiquidationHeatmapModel | null,
  hoverPrice: number,
  currentPrice: number,
  hoverTime?: number | null,
): HeatmapHoverReadout {
  let liqSide: 'long' | 'short' | 'none' = 'none';
  let bucketLiqUsd = 0;
  let cumulativeLiqUsd = 0;
  let sweptAtCursorUsd = 0;

  if (liq && hoverPrice >= liq.minPrice && hoverPrice <= liq.maxPrice) {
    const rHover = clamp(Math.floor((hoverPrice - liq.minPrice) / liq.step), 0, liq.rows - 1);
    const rCur = clamp(Math.floor((currentPrice - liq.minPrice) / liq.step), 0, liq.rows - 1);
    if (hoverPrice >= currentPrice) {
      liqSide = 'short';
      bucketLiqUsd = liq.profileShort[rHover];
      for (let r = rCur; r <= rHover; r++) cumulativeLiqUsd += liq.profileShort[r];
    } else {
      liqSide = 'long';
      bucketLiqUsd = liq.profileLong[rHover];
      for (let r = rHover; r <= rCur; r++) cumulativeLiqUsd += liq.profileLong[r];
    }

    if (hoverTime !== undefined && hoverTime !== null) {
      const col = findColForTime(liq.times, hoverTime);
      if (col >= 0) {
        sweptAtCursorUsd = liq.sweptGrid[col * liq.rows + rHover];
      }
    }
  }

  const distancePct = currentPrice > 0 ? ((hoverPrice - currentPrice) / currentPrice) * 100 : 0;

  return {
    price: hoverPrice,
    liqSide,
    bucketLiqUsd,
    cumulativeLiqUsd,
    sweptAtCursorUsd,
    distancePct,
  };
}
