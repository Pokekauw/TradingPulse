// ─── Funding Rate Arbitrage Engine (Aster, Lighter, Hyperliquid) ────────────
// Ren beregnings- og bot-logik uden React og uden netværkskald.
import { walk, type Level } from './paper';

export const ARB_DEXES = ['aster', 'lighter', 'hyperliquid'] as const;
export type ArbDex = (typeof ARB_DEXES)[number];

export const DEX_META: Record<ArbDex, { name: string; short: string; color: string; defaultInterval: string }> = {
  aster: { name: 'Aster', short: 'AST', color: '#ffc536', defaultInterval: '1–8t' },
  lighter: { name: 'Lighter', short: 'LTR', color: '#38d4f0', defaultInterval: '1t' },
  hyperliquid: { name: 'Hyperliquid', short: 'HLP', color: '#6ee7b7', defaultInterval: '1t' },
};

/** Standard taker-gebyrer (decimal pr. side): Aster VIP1 0,04%, Hyperliquid Tier 0 0,045%, Lighter Premium 0,028%. */
export const DEFAULT_ARB_FEES: ArbFeeSchedule = {
  aster: 0.0004,
  hyperliquid: 0.00045,
  lighter: 0.00028,
};
export const LIGHTER_STANDARD_TAKER = 0;
export const LIGHTER_PREMIUM_TAKER = 0.00028;

export const ARB_SCAN_INTERVAL_MS = 5 * 60 * 1000; // Scan hvert 5. minut
export const ARB_WINDOW_START_MIN = 53; // Handelsvindue åbner :53
export const ARB_WINDOW_END_MIN = 58; // Handelsvindue lukker :58:59
/** 20 sek. efter kl. hel så Asters ±15 sek. afregningsvindue er gennemført før lukning. */
export const ARB_CLOSE_DELAY_MS = 20_000;
export const ARB_MIN_NET_PROFIT_PCT = 0.2;
export const ARB_MAX_PRICE_DIVERGENCE = 0.2;
export const ARB_MIN_LIQUIDITY_FRACTION = 0.99;
export const ARB_MIN_TRADE_USD = 10;
export const ARB_LEVERAGE_OPTIONS = [1, 2, 3, 5] as const;

export type ArbFeeSchedule = Record<ArbDex, number>;
export type ClockPhase = 'waiting' | 'window' | 'settling';

export interface DexListing {
  dex: ArbDex;
  /** Råt kontraktsymbol på DEX'en (f.eks. 1000PEPEUSDT, kPEPE, 1000PEPE). */
  rawSymbol: string;
  /** Normaliseret basis-token (f.eks. PEPE, BTC, ETH). */
  base: string;
  /** Antal underliggende tokens pr. 1 kontrakt (f.eks. 1000 for 1000PEPE / kPEPE). */
  multiplier: number;
  /** Lighter market_id til orderBookOrders. */
  marketId?: number;
  /** Aster marketId til direkte graf-åbning (f.eks. futures:BTCUSDT). */
  asterMarketId?: string;
  markPrice: number;
  /** Markpris normaliseret pr. 1 underliggende token (markPrice / multiplier). */
  unitMarkPrice: number;
  /** Funding rate pr. afregningsinterval på DEX'en (decimal, f.eks. 0.0005 = 0.05%). */
  settlementRate: number;
  /** Normaliseret 1-times funding rate (decimal). */
  hourlyRate: number;
  intervalHours: number;
  nextFundingTime: number;
  /** Sand hvis denne DEX afregner funding ved den kommende hele time (:00). */
  paysAtNextHour: boolean;
  volume24hUsd: number;
  openInterestUsd: number | null;
  /** Hurtigt top-of-book spread-estimat (ask - bid) / mid før fuld L2-ordrebog hentes. */
  topSpread: number | null;
  topBid: number | null;
  topAsk: number | null;
}

export interface DexStatus {
  dex: ArbDex;
  state: 'idle' | 'loading' | 'ok' | 'error';
  count: number;
  latencyMs: number | null;
  updatedAt: number | null;
  error: string | null;
  viaProxy?: boolean;
}

export interface OrderbookSnapshot {
  dex: ArbDex;
  rawSymbol: string;
  bids: Level[]; // Sorteret faldende efter pris
  asks: Level[]; // Sorteret stigende efter pris
  fetchedAt: number;
}

export interface ArbLegQuote {
  dex: ArbDex;
  side: 'long' | 'short';
  verified: boolean;
  bestBid: number | null;
  bestAsk: number | null;
  mid: number;
  openAvg: number;
  closeAvg: number;
  /** Fuld rundtur spread + slippage som andel af mid (decimal, >= 0). */
  roundTripSpread: number;
  /** Andel af ønsket ordrestørrelse der kan fyldes i bogen (0..1). */
  fillFraction: number;
  levelsUsed: number;
}

export interface ArbOpportunity {
  base: string;
  dexCount: 2 | 3;
  listingsByDex: Partial<Record<ArbDex, DexListing>>;
  longListing: DexListing;
  shortListing: DexListing;
  longQuote: ArbLegQuote;
  shortQuote: ArbLegQuote;
  verifiedBooks: boolean;
  minFillFraction: number;
  /** Brutto funding-difference ved næste hele time (:00) (decimal). */
  grossNextHour: number;
  /** Normaliseret 1-times funding-difference (decimal). */
  gross1h: number;
  /** Årlig (APR) brutto funding-difference i procent baseret på 1t-rate. */
  grossAprPct: number;
  /** Samlede 4-bens taker-gebyrer (åbn + luk på begge DEX'er) (decimal af notional pr. ben). */
  totalFeesRate: number;
  /** Samlet ordrebogs-spread/slippage på begge ben (decimal af notional pr. ben). */
  totalSpreadRate: number;
  /** Forventet netto ved næste kl. hel (decimal af notional pr. ben). */
  netNextHourRate: number;
  /** Forventet netto afkast i procent af notional pr. ben. */
  expectedNetNotionalPct: number;
  /** Forventet netto afkast i procent af samlet indskudt trade-kapital. */
  expectedNetCapitalPct: number;
  expectedFundingUsd: number;
  expectedFeesUsd: number;
  expectedSpreadUsd: number;
  expectedNetUsd: number;
  /** Procentuel forskel mellem normaliseret short- og long-markpris. */
  basisPct: number;
  /** Sand når alle krav til et trade er opfyldt (netto >= min., L2 verificeret, fuld likviditet). */
  qualifies: boolean;
  /** Afregner mindst ét af benene ved den kommende hele time. */
  hasNextHourSettlement: boolean;
}

export interface ScanSummary {
  matchedTokens: number;
  count3: number;
  count2: number;
  opportunities: ArbOpportunity[];
}

export interface ArbBotSettings {
  maxPerTradeUsd: number;
  leverage: number;
  minNetProfitPct: number;
  fees: ArbFeeSchedule;
}

export interface ArbPosition {
  id: string;
  base: string;
  hourBucket: number;
  openedAt: number;
  targetCloseAt: number;
  capitalUsd: number;
  leverage: number;
  longDex: ArbDex;
  shortDex: ArbDex;
  longRawSymbol: string;
  shortRawSymbol: string;
  longMarketId?: number;
  shortMarketId?: number;
  longMultiplier: number;
  shortMultiplier: number;
  longEntry: number;
  shortEntry: number;
  longQty: number;
  shortQty: number;
  longNotional: number;
  shortNotional: number;
  longTakerFee: number;
  shortTakerFee: number;
  longEntryFee: number;
  shortEntryFee: number;
  longPayoutRate: number;
  shortPayoutRate: number;
  expectedNetPct: number;
  expectedNetUsd: number;
  closeAttempts: number;
}

export interface ArbTrade {
  id: string;
  base: string;
  openedAt: number;
  closedAt: number;
  capitalUsd: number;
  leverage: number;
  longDex: ArbDex;
  shortDex: ArbDex;
  longEntry: number;
  longExit: number;
  shortEntry: number;
  shortExit: number;
  longPricePnl: number;
  shortPricePnl: number;
  fundingUsd: number;
  feesUsd: number;
  netPnlUsd: number;
  roiPct: number;
  reason: 'auto' | 'manual';
  settledFunding: boolean;
}

export interface ArbLogEntry {
  id: string;
  time: number;
  tone: 'info' | 'scan' | 'win' | 'loss' | 'warn';
  text: string;
}

export interface ArbBotState {
  version: 1;
  enabled: boolean;
  balanceUsd: number;
  totalDepositedUsd: number;
  totalWithdrawnUsd: number;
  settings: ArbBotSettings;
  positions: ArbPosition[];
  trades: ArbTrade[];
  /** Kortlægger UTC time-bucket -> tokens der allerede er handlet i den time (maks 1/t pr. token). */
  tradedByHour: Record<string, string[]>;
  lastWindowScanHour: number | null;
  log: ArbLogEntry[];
}

export const bookKey = (dex: ArbDex, rawSymbol: string) => `${dex}:${rawSymbol}`;

export function hourBucketOf(nowMs: number): number {
  return Math.floor(nowMs / 3_600_000);
}

export function nextHourBoundaryOf(nowMs: number): number {
  return (hourBucketOf(nowMs) + 1) * 3_600_000;
}

export function isTradeWindow(nowMs: number): boolean {
  const m = new Date(nowMs).getUTCMinutes();
  return m >= ARB_WINDOW_START_MIN && m <= ARB_WINDOW_END_MIN;
}

export function clockPhaseOf(nowMs: number): ClockPhase {
  const d = new Date(nowMs);
  const m = d.getUTCMinutes();
  const s = d.getUTCSeconds();
  if (m >= ARB_WINDOW_START_MIN && m <= ARB_WINDOW_END_MIN) return 'window';
  if (m === 59 || (m === 0 && s * 1000 < ARB_CLOSE_DELAY_MS + 5_000)) return 'settling';
  return 'waiting';
}

const VALID_MULTIPLIERS = new Set([10, 100, 1000, 10_000, 100_000, 1_000_000]);

/**
 * Normaliserer et kontraktsymbol fra Aster, Lighter eller Hyperliquid til samme
 * kanoniske token og enhedsmultiplikator (f.eks. 1000PEPEUSDT = kPEPE = 1000 * PEPE).
 * Bevarer tokens som 1INCH og KAS uden at fjerne falske præfikser.
 */
export function normalizeContractSymbol(dex: ArbDex, rawSymbol: string): { base: string; multiplier: number } | null {
  const trimmed = rawSymbol.trim();
  if (!trimmed || /[:/@\s_-]/.test(trimmed)) return null;

  let core = trimmed;
  if (dex === 'aster') {
    if (!core.endsWith('USDT') || core.length <= 4) return null;
    core = core.slice(0, -4);
  }

  let multiplier = 1;
  // Hyperliquid bruger lille 'k' for 1.000x-kontrakter (kPEPE, kSHIB, kBONK).
  const kMatch = /^k([A-Z][A-Z0-9]{1,14})$/.exec(core);
  if (kMatch) {
    multiplier = 1000;
    core = kMatch[1];
  } else {
    const numMatch = /^(10{1,6})([A-Z][A-Z0-9]{1,14})$/i.exec(core);
    if (numMatch) {
      const m = Number(numMatch[1]);
      if (VALID_MULTIPLIERS.has(m)) {
        multiplier = m;
        core = numMatch[2];
      }
    }
  }

  const base = core.toUpperCase();
  if (!/^[A-Z0-9]{1,16}$/.test(base)) return null;
  return { base, multiplier };
}

/** Samler individuelle hvilende ordrer (f.eks. Lighter orderBookOrders) til sorterede prisniveauer. */
export function aggregateOrderbookLevels(rows: { price: number; qty: number }[], side: 'bids' | 'asks'): Level[] {
  const grouped = new Map<number, number>();
  for (const row of rows) {
    if (!Number.isFinite(row.price) || !Number.isFinite(row.qty) || row.price <= 0 || row.qty <= 0) continue;
    grouped.set(row.price, (grouped.get(row.price) ?? 0) + row.qty);
  }
  const levels = Array.from(grouped, ([price, qty]) => ({ price, qty }));
  levels.sort((a, b) => (side === 'bids' ? b.price - a.price : a.price - b.price));
  return levels;
}

export function evaluateBookLeg(
  book: OrderbookSnapshot | null,
  listing: DexListing,
  side: 'long' | 'short',
  notionalUsd: number,
): ArbLegQuote {
  const bestBid = book?.bids[0]?.price ?? listing.topBid ?? null;
  const bestAsk = book?.asks[0]?.price ?? listing.topAsk ?? null;
  const mid = bestBid && bestAsk && bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : listing.markPrice;

  if (book && book.bids.length > 0 && book.asks.length > 0 && mid > 0 && notionalUsd > 0) {
    const openWalk = walk(side === 'long' ? book.asks : book.bids, { quote: notionalUsd });
    const closeWalk = openWalk.qty > 0 ? walk(side === 'long' ? book.bids : book.asks, { qty: openWalk.qty }) : null;
    const openAvg = Number.isFinite(openWalk.avg) ? openWalk.avg : side === 'long' ? book.asks[0].price : book.bids[0].price;
    const closeAvg = closeWalk && Number.isFinite(closeWalk.avg) ? closeWalk.avg : side === 'long' ? book.bids[0].price : book.asks[0].price;
    const rawSpread = side === 'long' ? (openAvg - closeAvg) / mid : (closeAvg - openAvg) / mid;
    const fillFraction = Math.min(openWalk.fraction, closeWalk?.fraction ?? 0);
    return {
      dex: listing.dex,
      side,
      verified: true,
      bestBid: book.bids[0].price,
      bestAsk: book.asks[0].price,
      mid,
      openAvg,
      closeAvg,
      roundTripSpread: Math.max(0, Number.isFinite(rawSpread) ? rawSpread : 0),
      fillFraction: Number.isFinite(fillFraction) ? fillFraction : 0,
      levelsUsed: Math.max(openWalk.levels, closeWalk?.levels ?? 0),
    };
  }

  const estSpread = listing.topSpread !== null && Number.isFinite(listing.topSpread) ? Math.max(0, listing.topSpread) : 0;
  return {
    dex: listing.dex,
    side,
    verified: false,
    bestBid,
    bestAsk,
    mid,
    openAvg: side === 'long' ? (bestAsk ?? mid) : (bestBid ?? mid),
    closeAvg: side === 'long' ? (bestBid ?? mid) : (bestAsk ?? mid),
    roundTripSpread: estSpread,
    fillFraction: listing.topSpread !== null ? 1 : 0,
    levelsUsed: 0,
  };
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Matcher KUN tokens der findes på mindst 2 af de 3 DEX'er (Aster, Lighter, Hyperliquid),
 * afviser prisafvigelser > 20% (sikrer samme underliggende token), og beregner den bedste
 * LONG/SHORT-kombination efter 4-bens taker-gebyrer og ordrebogsspread.
 */
export function matchAndScoreOpportunities(
  listings: DexListing[],
  books: Record<string, OrderbookSnapshot>,
  fees: ArbFeeSchedule,
  tradeCapitalUsd: number,
  leverage: number,
  minNetProfitPct = ARB_MIN_NET_PROFIT_PCT,
): ScanSummary {
  const capital = Math.max(1, Number.isFinite(tradeCapitalUsd) ? tradeCapitalUsd : 1000);
  const lev = Math.max(1, Number.isFinite(leverage) ? leverage : 2);
  const notionalPerLeg = (capital / 2) * lev;

  const grouped = new Map<string, Partial<Record<ArbDex, DexListing>>>();
  for (const item of listings) {
    if (!Number.isFinite(item.unitMarkPrice) || item.unitMarkPrice <= 0) continue;
    if (!Number.isFinite(item.settlementRate) || !Number.isFinite(item.hourlyRate)) continue;
    let bucket = grouped.get(item.base);
    if (!bucket) {
      bucket = {};
      grouped.set(item.base, bucket);
    }
    const existing = bucket[item.dex];
    if (!existing || item.volume24hUsd > existing.volume24hUsd) {
      bucket[item.dex] = item;
    }
  }

  let count3 = 0;
  let count2 = 0;
  const opportunities: ArbOpportunity[] = [];

  for (const [base, bucket] of grouped) {
    const rawEntries = ARB_DEXES.map(d => bucket[d]).filter((x): x is DexListing => !!x);
    if (rawEntries.length < 2) continue;

    // Sanitetstjek: normaliseret markpris pr. 1 token skal ligge inden for 20% af hinanden.
    let valid: DexListing[];
    if (rawEntries.length === 2) {
      const [a, b] = rawEntries;
      const diff = Math.abs(a.unitMarkPrice - b.unitMarkPrice) / Math.min(a.unitMarkPrice, b.unitMarkPrice);
      valid = diff <= ARB_MAX_PRICE_DIVERGENCE ? rawEntries : [];
    } else {
      const med = medianOf(rawEntries.map(e => e.unitMarkPrice));
      valid = rawEntries.filter(e => Math.abs(e.unitMarkPrice - med) / med <= ARB_MAX_PRICE_DIVERGENCE);
    }
    if (valid.length < 2) continue;

    const listingsByDex: Partial<Record<ArbDex, DexListing>> = {};
    for (const v of valid) listingsByDex[v.dex] = v;
    const dexCount = valid.length as 2 | 3;
    if (dexCount === 3) count3++;
    else count2++;

    let best: ArbOpportunity | null = null;
    for (const longListing of valid) {
      for (const shortListing of valid) {
        if (longListing.dex === shortListing.dex) continue;
        const longPayout = longListing.paysAtNextHour ? longListing.settlementRate : 0;
        const shortPayout = shortListing.paysAtNextHour ? shortListing.settlementRate : 0;
        const grossNextHour = shortPayout - longPayout;
        const gross1h = shortListing.hourlyRate - longListing.hourlyRate;
        const grossAprPct = gross1h * 24 * 365 * 100;

        const longBook = books[bookKey(longListing.dex, longListing.rawSymbol)] ?? null;
        const shortBook = books[bookKey(shortListing.dex, shortListing.rawSymbol)] ?? null;
        const longQuote = evaluateBookLeg(longBook, longListing, 'long', notionalPerLeg);
        const shortQuote = evaluateBookLeg(shortBook, shortListing, 'short', notionalPerLeg);
        const verifiedBooks = longQuote.verified && shortQuote.verified;
        const minFillFraction = Math.min(longQuote.fillFraction, shortQuote.fillFraction);

        const totalFeesRate = 2 * ((fees[longListing.dex] ?? 0) + (fees[shortListing.dex] ?? 0));
        const totalSpreadRate = longQuote.roundTripSpread + shortQuote.roundTripSpread;
        const netNextHourRate = grossNextHour - totalFeesRate - totalSpreadRate;
        const expectedFundingUsd = notionalPerLeg * grossNextHour;
        const expectedFeesUsd = notionalPerLeg * totalFeesRate;
        const expectedSpreadUsd = notionalPerLeg * totalSpreadRate;
        const expectedNetUsd = notionalPerLeg * netNextHourRate;
        const expectedNetNotionalPct = netNextHourRate * 100;
        const expectedNetCapitalPct = (expectedNetUsd / capital) * 100;
        const basisPct = ((shortListing.unitMarkPrice - longListing.unitMarkPrice) / longListing.unitMarkPrice) * 100;
        const qualifies = verifiedBooks
          && minFillFraction >= ARB_MIN_LIQUIDITY_FRACTION
          && expectedNetCapitalPct >= minNetProfitPct;

        const candidate: ArbOpportunity = {
          base,
          dexCount,
          listingsByDex,
          longListing,
          shortListing,
          longQuote,
          shortQuote,
          verifiedBooks,
          minFillFraction,
          grossNextHour,
          gross1h,
          grossAprPct,
          totalFeesRate,
          totalSpreadRate,
          netNextHourRate,
          expectedNetNotionalPct,
          expectedNetCapitalPct,
          expectedFundingUsd,
          expectedFeesUsd,
          expectedSpreadUsd,
          expectedNetUsd,
          basisPct,
          qualifies,
          hasNextHourSettlement: longListing.paysAtNextHour || shortListing.paysAtNextHour,
        };

        if (
          !best
          || candidate.expectedNetCapitalPct > best.expectedNetCapitalPct
          || (candidate.expectedNetCapitalPct === best.expectedNetCapitalPct && candidate.gross1h > best.gross1h)
        ) {
          best = candidate;
        }
      }
    }
    if (best) opportunities.push(best);
  }

  opportunities.sort((a, b) =>
    b.expectedNetCapitalPct - a.expectedNetCapitalPct
    || b.gross1h - a.gross1h
    || b.dexCount - a.dexCount,
  );

  return { matchedTokens: opportunities.length, count3, count2, opportunities };
}

export function createArbBotState(): ArbBotState {
  return {
    version: 1,
    enabled: false,
    balanceUsd: 0,
    totalDepositedUsd: 0,
    totalWithdrawnUsd: 0,
    settings: {
      maxPerTradeUsd: 1000,
      leverage: 2,
      minNetProfitPct: ARB_MIN_NET_PROFIT_PCT,
      fees: { ...DEFAULT_ARB_FEES },
    },
    positions: [],
    trades: [],
    tradedByHour: {},
    lastWindowScanHour: null,
    log: [],
  };
}

const finitePos = (v: unknown, fallback: number, min = 0, max = 1e9) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;

export function normalizeArbBotState(raw: unknown): ArbBotState {
  const base = createArbBotState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<ArbBotState>;
  if (r.version !== 1) return base;
  const s = (r.settings ?? {}) as Partial<ArbBotSettings>;
  const f = (s.fees ?? {}) as Partial<ArbFeeSchedule>;
  return {
    ...base,
    enabled: Boolean(r.enabled),
    balanceUsd: finitePos(r.balanceUsd, 0),
    totalDepositedUsd: finitePos(r.totalDepositedUsd, 0),
    totalWithdrawnUsd: finitePos(r.totalWithdrawnUsd, 0),
    settings: {
      maxPerTradeUsd: finitePos(s.maxPerTradeUsd, 1000, ARB_MIN_TRADE_USD, 1e8),
      leverage: [1, 2, 3, 5].includes(Number(s.leverage)) ? Number(s.leverage) : 2,
      minNetProfitPct: finitePos(s.minNetProfitPct, ARB_MIN_NET_PROFIT_PCT, ARB_MIN_NET_PROFIT_PCT, 50),
      fees: {
        aster: finitePos(f.aster, DEFAULT_ARB_FEES.aster, 0, 0.05),
        hyperliquid: finitePos(f.hyperliquid, DEFAULT_ARB_FEES.hyperliquid, 0, 0.05),
        lighter: finitePos(f.lighter, DEFAULT_ARB_FEES.lighter, 0, 0.05),
      },
    },
    positions: Array.isArray(r.positions) ? r.positions : [],
    trades: Array.isArray(r.trades) ? r.trades : [],
    tradedByHour: r.tradedByHour && typeof r.tradedByHour === 'object' ? r.tradedByHour : {},
    lastWindowScanHour: typeof r.lastWindowScanHour === 'number' ? r.lastWindowScanHour : null,
    log: Array.isArray(r.log) ? r.log : [],
  };
}

export function appendArbLog(log: ArbLogEntry[], tone: ArbLogEntry['tone'], text: string, now = Date.now()): ArbLogEntry[] {
  const id = `alog-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return [{ id, time: now, tone, text }, ...log].slice(0, 120);
}

export function pruneOldHourBuckets(tradedByHour: Record<string, string[]>, currentBucket: number): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, tokens] of Object.entries(tradedByHour)) {
    const b = Number(k);
    if (Number.isFinite(b) && b >= currentBucket - 24 && Array.isArray(tokens)) {
      out[k] = tokens;
    }
  }
  return out;
}

export function canBotEnter(state: ArbBotState, opp: ArbOpportunity, nowMs: number): { ok: boolean; reason?: string } {
  if (!state.enabled) return { ok: false, reason: 'Botten er stoppet.' };
  if (!isTradeWindow(nowMs)) return { ok: false, reason: 'Uden for handelsvinduet (:53–:58 UTC).' };
  const bucket = String(hourBucketOf(nowMs));
  if (state.tradedByHour[bucket]?.includes(opp.base)) {
    return { ok: false, reason: `${opp.base} er allerede handlet i denne time (maks. 1/t).` };
  }
  if (state.positions.some(p => p.base === opp.base)) {
    return { ok: false, reason: `${opp.base} har allerede en åben arbitrage-position.` };
  }
  if (state.balanceUsd < ARB_MIN_TRADE_USD) {
    return { ok: false, reason: `Utilstrækkelig fri bot-saldo (min. ${ARB_MIN_TRADE_USD} USD).` };
  }
  if (!opp.verifiedBooks) {
    return { ok: false, reason: 'Ordrebogsdybde (L2) ikke verificeret på begge DEX’er.' };
  }
  if (opp.minFillFraction < ARB_MIN_LIQUIDITY_FRACTION) {
    return { ok: false, reason: `For tynd ordrebog (${Math.round(opp.minFillFraction * 100)}% dybde).` };
  }
  const threshold = Math.max(ARB_MIN_NET_PROFIT_PCT, state.settings.minNetProfitPct);
  if (opp.expectedNetCapitalPct < threshold) {
    return { ok: false, reason: `Forventet netto ${opp.expectedNetCapitalPct.toFixed(3)}% < ${threshold.toFixed(2)}%.` };
  }
  return { ok: true };
}

export function openArbPosition(
  state: ArbBotState,
  opp: ArbOpportunity,
  longBook: OrderbookSnapshot,
  shortBook: OrderbookSnapshot,
  nowMs: number,
): { state: ArbBotState; position: ArbPosition | null; error?: string } {
  const capitalUsd = Math.min(state.balanceUsd, state.settings.maxPerTradeUsd);
  if (capitalUsd < ARB_MIN_TRADE_USD) {
    return { state, position: null, error: 'For lav fri bot-saldo.' };
  }
  const leverage = state.settings.leverage;
  const notionalPerLeg = (capitalUsd / 2) * leverage;

  const longQuote = evaluateBookLeg(longBook, opp.longListing, 'long', notionalPerLeg);
  const shortQuote = evaluateBookLeg(shortBook, opp.shortListing, 'short', notionalPerLeg);
  if (!longQuote.verified || !shortQuote.verified) {
    return { state, position: null, error: 'Kunne ikke verificere L2-ordrebøger.' };
  }
  if (Math.min(longQuote.fillFraction, shortQuote.fillFraction) < ARB_MIN_LIQUIDITY_FRACTION) {
    return { state, position: null, error: 'For tynd ordrebog ved aktuel handelsstørrelse.' };
  }

  const longTakerFee = state.settings.fees[opp.longListing.dex];
  const shortTakerFee = state.settings.fees[opp.shortListing.dex];
  const longPayoutRate = opp.longListing.paysAtNextHour ? opp.longListing.settlementRate : 0;
  const shortPayoutRate = opp.shortListing.paysAtNextHour ? opp.shortListing.settlementRate : 0;
  const grossNextHour = shortPayoutRate - longPayoutRate;
  const totalFeesRate = 2 * (longTakerFee + shortTakerFee);
  const totalSpreadRate = longQuote.roundTripSpread + shortQuote.roundTripSpread;
  const netRate = grossNextHour - totalFeesRate - totalSpreadRate;
  const expectedNetUsd = notionalPerLeg * netRate;
  const expectedNetPct = (expectedNetUsd / capitalUsd) * 100;
  const threshold = Math.max(ARB_MIN_NET_PROFIT_PCT, state.settings.minNetProfitPct);

  if (expectedNetPct < threshold) {
    return { state, position: null, error: `Netto faldt til ${expectedNetPct.toFixed(3)}% under ordrebogstjek.` };
  }

  // Delta-neutral mængde i underliggende token-enheder (justeret for f.eks. 1000PEPE vs PEPE).
  const longWalk = walk(longBook.asks, { quote: notionalPerLeg });
  const shortWalk = walk(shortBook.bids, { quote: notionalPerLeg });
  const matchedUnitQty = Math.min(longWalk.qty * opp.longListing.multiplier, shortWalk.qty * opp.shortListing.multiplier);
  if (!(matchedUnitQty > 0)) {
    return { state, position: null, error: 'Ugyldig ordremængde.' };
  }
  const longQty = matchedUnitQty / opp.longListing.multiplier;
  const shortQty = matchedUnitQty / opp.shortListing.multiplier;
  const longEntry = longWalk.avg;
  const shortEntry = shortWalk.avg;
  const longNotional = longQty * longEntry;
  const shortNotional = shortQty * shortEntry;
  const longEntryFee = longNotional * longTakerFee;
  const shortEntryFee = shortNotional * shortTakerFee;

  const bucket = hourBucketOf(nowMs);
  const targetCloseAt = nextHourBoundaryOf(nowMs) + ARB_CLOSE_DELAY_MS;
  const position: ArbPosition = {
    id: `arb-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    base: opp.base,
    hourBucket: bucket,
    openedAt: nowMs,
    targetCloseAt,
    capitalUsd,
    leverage,
    longDex: opp.longListing.dex,
    shortDex: opp.shortListing.dex,
    longRawSymbol: opp.longListing.rawSymbol,
    shortRawSymbol: opp.shortListing.rawSymbol,
    longMarketId: opp.longListing.marketId,
    shortMarketId: opp.shortListing.marketId,
    longMultiplier: opp.longListing.multiplier,
    shortMultiplier: opp.shortListing.multiplier,
    longEntry,
    shortEntry,
    longQty,
    shortQty,
    longNotional,
    shortNotional,
    longTakerFee,
    shortTakerFee,
    longEntryFee,
    shortEntryFee,
    longPayoutRate,
    shortPayoutRate,
    expectedNetPct,
    expectedNetUsd,
    closeAttempts: 0,
  };

  const pruned = pruneOldHourBuckets(state.tradedByHour, bucket);
  const key = String(bucket);
  pruned[key] = Array.from(new Set([...(pruned[key] ?? []), opp.base]));

  const nextState: ArbBotState = {
    ...state,
    balanceUsd: Math.max(0, state.balanceUsd - capitalUsd),
    positions: [position, ...state.positions],
    tradedByHour: pruned,
    log: appendArbLog(
      state.log,
      'win',
      `Åbnede ${opp.base} (${capitalUsd.toFixed(0)} USD · ${leverage}x): LONG ${DEX_META[position.longDex].name} @ ${longEntry.toPrecision(5)} / SHORT ${DEX_META[position.shortDex].name} @ ${shortEntry.toPrecision(5)} · forv. +${expectedNetPct.toFixed(2)}%`,
      nowMs,
    ),
  };
  return { state: nextState, position };
}

export function closeArbPosition(
  state: ArbBotState,
  posId: string,
  longExit: number,
  shortExit: number,
  reason: 'auto' | 'manual',
  nowMs: number,
): { state: ArbBotState; trade: ArbTrade | null } {
  const pos = state.positions.find(p => p.id === posId);
  if (!pos || !Number.isFinite(longExit) || !Number.isFinite(shortExit) || longExit <= 0 || shortExit <= 0) {
    return { state, trade: null };
  }
  const hourBoundary = (pos.hourBucket + 1) * 3_600_000;
  const settledFunding = nowMs >= hourBoundary;
  const longPricePnl = (longExit - pos.longEntry) * pos.longQty;
  const shortPricePnl = (pos.shortEntry - shortExit) * pos.shortQty;
  const fundingUsd = settledFunding
    ? (-pos.longPayoutRate * pos.longNotional + pos.shortPayoutRate * pos.shortNotional)
    : 0;
  const longExitFee = longExit * pos.longQty * pos.longTakerFee;
  const shortExitFee = shortExit * pos.shortQty * pos.shortTakerFee;
  const feesUsd = pos.longEntryFee + pos.shortEntryFee + longExitFee + shortExitFee;
  const netPnlUsd = longPricePnl + shortPricePnl + fundingUsd - feesUsd;
  const roiPct = pos.capitalUsd > 0 ? (netPnlUsd / pos.capitalUsd) * 100 : 0;
  const returned = Math.max(0, pos.capitalUsd + netPnlUsd);

  const trade: ArbTrade = {
    id: pos.id,
    base: pos.base,
    openedAt: pos.openedAt,
    closedAt: nowMs,
    capitalUsd: pos.capitalUsd,
    leverage: pos.leverage,
    longDex: pos.longDex,
    shortDex: pos.shortDex,
    longEntry: pos.longEntry,
    longExit,
    shortEntry: pos.shortEntry,
    shortExit,
    longPricePnl,
    shortPricePnl,
    fundingUsd,
    feesUsd,
    netPnlUsd,
    roiPct,
    reason,
    settledFunding,
  };

  const sign = netPnlUsd >= 0 ? '+' : '−';
  const nextState: ArbBotState = {
    ...state,
    balanceUsd: state.balanceUsd + returned,
    positions: state.positions.filter(p => p.id !== posId),
    trades: [trade, ...state.trades].slice(0, 200),
    log: appendArbLog(
      state.log,
      netPnlUsd >= 0 ? 'win' : 'loss',
      `Lukkede ${pos.base} (${reason === 'auto' ? 'auto kl. hel' : 'manuel'}): netto ${sign}${Math.abs(netPnlUsd).toFixed(2)} USD (${sign}${Math.abs(roiPct).toFixed(2)}%) · funding ${fundingUsd >= 0 ? '+' : '−'}${Math.abs(fundingUsd).toFixed(2)} · gebyr ${feesUsd.toFixed(2)}`,
      nowMs,
    ),
  };
  return { state: nextState, trade };
}
