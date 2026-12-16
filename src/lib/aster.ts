// ─── Aster DEX datalag ───────────────────────────────────────────────────────
// Henter live markedsdata fra Aster DEX (Futures/Perpetuals + Spot).
// Offentlige endpoints med CORS (*), ingen API-nøgle påkrævet.
//   Futures REST: https://fapi.asterdex.com  (/fapi/v1, fallback /fapi/v3)
//   Spot REST:    https://sapi.asterdex.com  (/api/v1, fallback /api/v3)
//   Futures WS:   wss://fstream.asterdex.com
//   Spot WS:      wss://sstream.asterdex.com

export type MarketType = 'futures' | 'spot' | 'stock' | 'fx';

export type MarketCategory =
  | 'top'
  | 'crypto'
  | 'stock'
  | 'commodity'
  | 'etf'
  | 'ai'
  | 'meme'
  | 'prelaunch'
  | 'rwa'
  | 'fx';

export interface MarketInfo {
  /** Unikt ID: `${marketType}:${symbol}` */
  id: string;
  symbol: string;
  base: string;
  quote: string;
  name: string;
  marketType: MarketType;
  contractType?: string;
  decimals: number;
  tickSize: number;
  color: string;
  subTypes: string[];
  categories: MarketCategory[];
  maintMarginPercent?: number;
  liquidationFee?: number;
  onboardDate?: number;
  /** Datakilde: Aster (krypto, tokeniserede aktier) eller TradingView (eksterne aktier og valuta). */
  provider?: 'aster' | 'tv';
  /** TradingView-symbol, f.eks. NASDAQ:AAPL eller FX:EURUSD. */
  tvSymbol?: string;
  /** Fælles nøgle for dubletter af samme aktiv (BTC, AAPL, EURUSD). */
  assetKey?: string;
  /** Oprindelig noteringsvaluta for eksterne aktier. */
  originalCurrency?: string;
  region?: string;
  tier?: string;
  /** Sand når det viste kursforløb er det inverterede TradingView-par (f.eks. JPY/USD fra USDJPY). */
  invert?: boolean;
}

export interface Kline {
  time: number; // sekunder (UTCTimestamp)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  takerBuyVolume: number;
  takerBuyQuoteVolume: number;
}

export interface LiveKline extends Kline {
  closed: boolean;
}

export interface Ticker24h {
  id: string; // `${marketType}:${symbol}`
  symbol: string;
  marketType: MarketType;
  close: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  quoteVolume: number;
  priceChangePercent: number;
}

export interface PremiumIndex {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  lastFundingRate: number;
  nextFundingTime: number;
  fundingIntervalHours: number;
}

export interface OrderbookLevel {
  price: number;
  qty: number;
  notional: number; // price * qty (USD/quote)
}

export interface OrderbookDepth {
  lastUpdateId: number;
  time: number;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
}

export interface LiquidationEvent {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL'; // SELL = long likvideret, BUY = short likvideret
  price: number;
  qty: number;
  notional: number;
  time: number; // ms
}

// ─── Konstanter ──────────────────────────────────────────────────────────────

const FUTURES_REST = ['https://fapi.asterdex.com/fapi/v1', 'https://fapi.asterdex.com/fapi/v3'];
const SPOT_REST = ['https://sapi.asterdex.com/api/v1', 'https://sapi.asterdex.com/api/v3'];
const FUTURES_WS = 'wss://fstream.asterdex.com';
const SPOT_WS = 'wss://sstream.asterdex.com';

const BRAND_COLORS: Record<string, string> = {
  BTC: '#f7931a',
  ETH: '#627eea',
  SOL: '#9945ff',
  XRP: '#25a4e8',
  BNB: '#f0b90b',
  ASTER: '#e5b94c',
  DOGE: '#c2a633',
  ADA: '#0033ad',
  AVAX: '#e84142',
  LINK: '#2a5ada',
  DOT: '#e6007a',
  MATIC: '#8247e5',
  POL: '#8247e5',
  SUI: '#4da2ff',
  APT: '#2dd8a7',
  ARB: '#28a0f0',
  OP: '#ff0420',
  PEPE: '#4c9540',
  SHIB: '#ffa409',
  WIF: '#b47b44',
  BONK: '#f97316',
  TON: '#0098ea',
  TRX: '#ef0027',
  LTC: '#bfbbbb',
  BCH: '#0ac18e',
  NEAR: '#00ec97',
  UNI: '#ff007a',
  AAVE: '#b6509e',
  HYPE: '#6ee7b7',
  XAU: '#eab308',
  XAG: '#cbd5e1',
  AAPL: '#a1a1aa',
  TSLA: '#e31937',
  NVDA: '#76b900',
  MSFT: '#00a4ef',
  AMZN: '#ff9900',
  META: '#0668e1',
  GOOGL: '#4285f4',
  USDC: '#2775ca',
  USD1: '#d4af37',
};

const PALETTE = [
  '#f0b90b',
  '#38bdf8',
  '#a78bfa',
  '#34d399',
  '#fb7185',
  '#f97316',
  '#22d3ee',
  '#818cf8',
  '#facc15',
  '#4ade80',
  '#e879f9',
  '#60a5fa',
];

export function colorForAsset(base: string): string {
  const clean = base.replace(/^1000+/, '').toUpperCase();
  if (BRAND_COLORS[clean]) return BRAND_COLORS[clean];
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

export function marketId(marketType: MarketType, symbol: string): string {
  return `${marketType}:${symbol}`;
}

export function parseMarketId(id: string): { marketType: MarketType; symbol: string } {
  const idx = id.indexOf(':');
  if (idx === -1) return { marketType: 'futures', symbol: id };
  const prefix = id.slice(0, idx);
  const marketType: MarketType =
    prefix === 'spot' ? 'spot' : prefix === 'stock' ? 'stock' : prefix === 'fx' ? 'fx' : 'futures';
  return { marketType, symbol: id.slice(idx + 1) };
}

export function isExternalType(type: MarketType): boolean {
  return type === 'stock' || type === 'fx';
}

export function marketTypeLabel(type: MarketType): string {
  return type === 'futures' ? 'Perp' : type === 'spot' ? 'Spot' : type === 'stock' ? 'Aktie' : 'Valuta';
}

/** Aster-endpoints findes kun for futures og spot. */
function asterType(type: MarketType): 'futures' | 'spot' {
  if (type === 'futures' || type === 'spot') return type;
  throw new Error('Aster understøtter ikke denne aktivklasse');
}

function decimalsFromTickSize(tickSizeStr?: string, fallback = 2): { decimals: number; tickSize: number } {
  if (!tickSizeStr) {
    return { decimals: Math.max(0, Math.min(8, fallback)), tickSize: Math.pow(10, -Math.max(0, Math.min(8, fallback))) };
  }
  const num = parseFloat(tickSizeStr);
  if (!isFinite(num) || num <= 0) {
    return { decimals: Math.max(0, Math.min(8, fallback)), tickSize: Math.pow(10, -Math.max(0, Math.min(8, fallback))) };
  }
  // Fjern efterfølgende nuller (f.eks. "0.01000000" -> "0.01")
  const normalized = tickSizeStr.includes('e') || tickSizeStr.includes('E')
    ? num.toFixed(10).replace(/0+$/, '')
    : tickSizeStr.replace(/0+$/, '');
  const dot = normalized.indexOf('.');
  const decimals = dot === -1 ? 0 : Math.min(10, normalized.length - dot - 1);
  return { decimals, tickSize: num };
}

export function mapCategories(subTypes: string[], marketType: MarketType): MarketCategory[] {
  const cats = new Set<MarketCategory>();
  const lower = subTypes.map((s) => s.toLowerCase());
  let isNonCrypto = false;

  for (const s of lower) {
    if (s === 'top') cats.add('top');
    if (s === 'stock' || s === 'semiconductor') {
      cats.add('stock');
      isNonCrypto = true;
    }
    if (s === 'commodities' || s === 'commodity') {
      cats.add('commodity');
      isNonCrypto = true;
    }
    if (s === 'etf') {
      cats.add('etf');
      isNonCrypto = true;
    }
    if (s === 'ai') cats.add('ai');
    if (s === 'meme') cats.add('meme');
    if (s.includes('pre-launch') || s.includes('prelaunch')) cats.add('prelaunch');
    if (s.includes('rwa')) {
      cats.add('rwa');
      isNonCrypto = true;
    }
  }

  if (!isNonCrypto || marketType === 'spot') {
    cats.add('crypto');
  }
  return Array.from(cats);
}

// ─── REST helper ─────────────────────────────────────────────────────────────

async function fetchJson(bases: string[], path: string, signal?: AbortSignal): Promise<unknown> {
  let lastErr: unknown = new Error('Kunne ikke forbinde til Aster');
  for (const base of bases) {
    try {
      const timeout = AbortSignal.timeout(10_000);
      const res = await fetch(`${base}${path}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!res.ok) {
        // Aster returnerer HTML på 404. Tjek status før .json().
        const text = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${text.startsWith('{') ? `: ${text.slice(0, 120)}` : ''}`);
      }
      return await res.json();
    } catch (err) {
      if (signal?.aborted || /HTTP (418|429)/.test(String(err))) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

const basesFor = (mt: MarketType) => (asterType(mt) === 'futures' ? FUTURES_REST : SPOT_REST);
const wsFor = (mt: MarketType) => (asterType(mt) === 'futures' ? FUTURES_WS : SPOT_WS);

// ─── Exchange Info (alle markeder) ───────────────────────────────────────────

interface RawSymbol {
  symbol: string;
  status: string;
  baseAsset: string;
  quoteAsset: string;
  contractType?: string;
  pricePrecision?: number;
  quotePrecision?: number;
  underlyingSubType?: string[];
  name?: string;
  maintMarginPercent?: string;
  liquidationFee?: string;
  onboardDate?: number;
  listingTime?: number;
  filters?: Array<{ filterType: string; tickSize?: string }>;
}

export async function fetchAllMarkets(): Promise<MarketInfo[]> {
  const [fRes, sRes] = await Promise.allSettled([
    fetchJson(FUTURES_REST, '/exchangeInfo') as Promise<{ symbols?: RawSymbol[] }>,
    fetchJson(SPOT_REST, '/exchangeInfo') as Promise<{ symbols?: RawSymbol[] }>,
  ]);

  const markets: MarketInfo[] = [];

  if (fRes.status === 'fulfilled' && Array.isArray(fRes.value?.symbols)) {
    for (const s of fRes.value.symbols) {
      if (s.status !== 'TRADING') continue;
      const pf = s.filters?.find((f) => f.filterType === 'PRICE_FILTER');
      const { decimals, tickSize } = decimalsFromTickSize(pf?.tickSize, s.pricePrecision ?? 2);
      const subTypes = Array.isArray(s.underlyingSubType) ? s.underlyingSubType : [];
      markets.push({
        id: marketId('futures', s.symbol),
        symbol: s.symbol,
        base: s.baseAsset,
        quote: s.quoteAsset,
        name: s.name && s.name.trim() ? s.name.trim() : s.baseAsset,
        marketType: 'futures',
        provider: 'aster',
        contractType: s.contractType || 'PERPETUAL',
        decimals,
        tickSize,
        color: colorForAsset(s.baseAsset),
        subTypes,
        categories: mapCategories(subTypes, 'futures'),
        maintMarginPercent: s.maintMarginPercent ? parseFloat(s.maintMarginPercent) : undefined,
        liquidationFee: s.liquidationFee ? parseFloat(s.liquidationFee) : undefined,
        onboardDate: s.onboardDate,
      });
    }
  }

  if (sRes.status === 'fulfilled' && Array.isArray(sRes.value?.symbols)) {
    for (const s of sRes.value.symbols) {
      if (s.status !== 'TRADING') continue;
      const pf = s.filters?.find((f) => f.filterType === 'PRICE_FILTER');
      const { decimals, tickSize } = decimalsFromTickSize(pf?.tickSize, s.pricePrecision ?? s.quotePrecision ?? 4);
      markets.push({
        id: marketId('spot', s.symbol),
        symbol: s.symbol,
        base: s.baseAsset,
        quote: s.quoteAsset,
        name: s.name && s.name.trim() ? s.name.trim() : s.baseAsset,
        marketType: 'spot',
        provider: 'aster',
        decimals,
        tickSize,
        color: colorForAsset(s.baseAsset),
        subTypes: [],
        categories: ['crypto'],
        onboardDate: s.listingTime,
      });
    }
  }

  if (markets.length === 0) {
    throw new Error('Kunne ikke hente markedsliste fra Aster DEX');
  }
  return markets;
}

// ─── 24h Tickers ─────────────────────────────────────────────────────────────

function parseRestTicker(t: Record<string, string>, mt: MarketType): Ticker24h {
  const close = parseFloat(t.lastPrice);
  const open = parseFloat(t.openPrice);
  const pct = t.priceChangePercent !== undefined
    ? parseFloat(t.priceChangePercent)
    : open
      ? ((close - open) / open) * 100
      : 0;
  return {
    id: marketId(mt, t.symbol),
    symbol: t.symbol,
    marketType: mt,
    close,
    open,
    high: parseFloat(t.highPrice),
    low: parseFloat(t.lowPrice),
    volume: parseFloat(t.volume),
    quoteVolume: parseFloat(t.quoteVolume),
    priceChangePercent: isFinite(pct) ? pct : 0,
  };
}

export async function fetchAllTickers24h(): Promise<Record<string, Ticker24h>> {
  const [fRes, sRes] = await Promise.allSettled([
    fetchJson(FUTURES_REST, '/ticker/24hr') as Promise<Record<string, string>[]>,
    fetchJson(SPOT_REST, '/ticker/24hr') as Promise<Record<string, string>[]>,
  ]);

  const map: Record<string, Ticker24h> = {};
  if (fRes.status === 'fulfilled' && Array.isArray(fRes.value)) {
    for (const t of fRes.value) {
      if (!t.symbol) continue;
      const parsed = parseRestTicker(t, 'futures');
      if (isFinite(parsed.close)) map[parsed.id] = parsed;
    }
  }
  if (sRes.status === 'fulfilled' && Array.isArray(sRes.value)) {
    for (const t of sRes.value) {
      if (!t.symbol) continue;
      const parsed = parseRestTicker(t, 'spot');
      if (isFinite(parsed.close)) map[parsed.id] = parsed;
    }
  }
  return map;
}

// ─── Klines ──────────────────────────────────────────────────────────────────

export async function fetchKlines(
  marketType: MarketType,
  symbol: string,
  interval: string,
  limit = 500,
  signal?: AbortSignal,
): Promise<Kline[]> {
  const raw = (await fetchJson(
    basesFor(marketType),
    `/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`,
    signal,
  )) as unknown[][];

  return raw.map((k) => ({
    time: Math.floor((k[0] as number) / 1000),
    open: parseFloat(k[1] as string),
    high: parseFloat(k[2] as string),
    low: parseFloat(k[3] as string),
    close: parseFloat(k[4] as string),
    volume: parseFloat(k[5] as string),
    quoteVolume: parseFloat((k[7] as string) || '0'),
    takerBuyVolume: parseFloat((k[9] as string) || '0'),
    takerBuyQuoteVolume: parseFloat((k[10] as string) || '0'),
  }));
}

/**
 * Henter en dybere historik ved at hente op til `pages` sider af 1500 barer.
 * Bruges til replay, hvor man kan spole længere tilbage end den normale graf.
 */
export async function fetchKlinePages(
  marketType: MarketType,
  symbol: string,
  interval: string,
  pages = 4,
  signal?: AbortSignal,
  beforeMs?: number,
): Promise<Kline[]> {
  const type = asterType(marketType);
  const all: Kline[] = [];
  let endTime: number | null = beforeMs !== undefined ? beforeMs : null;
  const seen = new Set<number>();
  for (let page = 0; page < pages; page++) {
    const extra = endTime !== null ? `&endTime=${endTime}` : '';
    const raw = (await fetchJson(
      basesFor(type),
      `/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=1500${extra}`,
      signal,
    )) as unknown[][];
    if (!Array.isArray(raw) || raw.length === 0) break;
    const chunk: Kline[] = raw.map((k) => ({
      time: Math.floor((k[0] as number) / 1000),
      open: parseFloat(k[1] as string),
      high: parseFloat(k[2] as string),
      low: parseFloat(k[3] as string),
      close: parseFloat(k[4] as string),
      volume: parseFloat(k[5] as string),
      quoteVolume: parseFloat((k[7] as string) || '0'),
      takerBuyVolume: parseFloat((k[9] as string) || '0'),
      takerBuyQuoteVolume: parseFloat((k[10] as string) || '0'),
    }));
    let added = 0;
    for (const c of chunk) {
      if (seen.has(c.time)) continue;
      seen.add(c.time);
      all.push(c);
      added++;
    }
    if (raw.length < 1500 || added === 0) break;
    endTime = chunk[0].time * 1000 - 1;
    if (endTime <= 0) break;
  }
  all.sort((a, b) => a.time - b.time);
  return all;
}

// ─── Futures ekstra: Funding, Mark Price, Open Interest, Depth ───────────────

export async function fetchAllFunding(): Promise<Record<string, PremiumIndex>> {
  const [premRes, infoRes] = await Promise.allSettled([
    fetchJson(FUTURES_REST, '/premiumIndex') as Promise<Array<Record<string, string | number>>>,
    fetchJson(FUTURES_REST, '/fundingInfo') as Promise<Array<{ symbol: string; fundingIntervalHours?: number }>>,
  ]);

  const intervals = new Map<string, number>();
  if (infoRes.status === 'fulfilled' && Array.isArray(infoRes.value)) {
    for (const row of infoRes.value) {
      if (row.symbol && row.fundingIntervalHours) {
        intervals.set(row.symbol, row.fundingIntervalHours);
      }
    }
  }

  const out: Record<string, PremiumIndex> = {};
  if (premRes.status === 'fulfilled' && Array.isArray(premRes.value)) {
    for (const p of premRes.value) {
      const sym = String(p.symbol || '');
      if (!sym) continue;
      out[sym] = {
        symbol: sym,
        markPrice: parseFloat(String(p.markPrice ?? '0')),
        indexPrice: parseFloat(String(p.indexPrice ?? '0')),
        lastFundingRate: parseFloat(String(p.lastFundingRate ?? '')),
        nextFundingTime: Number(p.nextFundingTime ?? 0),
        fundingIntervalHours: intervals.get(sym) ?? 0,
      };
    }
  }
  return out;
}

export async function fetchOpenInterest(symbol: string, signal?: AbortSignal): Promise<number | null> {
  try {
    const res = (await fetchJson(
      FUTURES_REST,
      `/openInterest?symbol=${encodeURIComponent(symbol)}`,
      signal,
    )) as { openInterest?: string };
    const val = parseFloat(res.openInterest ?? '');
    return isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

export async function fetchDepth(
  marketType: MarketType,
  symbol: string,
  limit: 100 | 500 | 1000 = 1000,
  signal?: AbortSignal,
): Promise<OrderbookDepth> {
  const res = (await fetchJson(
    basesFor(marketType),
    `/depth?symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
    signal,
  )) as { lastUpdateId?: number; E?: number; bids?: [string, string][]; asks?: [string, string][] };

  const parseSide = (rows: [string, string][] = []): OrderbookLevel[] => {
    const out: OrderbookLevel[] = [];
    for (const [ps, qs] of rows) {
      const price = parseFloat(ps);
      const qty = parseFloat(qs);
      if (isFinite(price) && isFinite(qty) && qty > 0) {
        out.push({ price, qty, notional: price * qty });
      }
    }
    return out;
  };

  return {
    lastUpdateId: res.lastUpdateId ?? 0,
    time: res.E ?? Date.now(),
    bids: parseSide(res.bids),
    asks: parseSide(res.asks),
  };
}

// ─── WebSocket helpers ───────────────────────────────────────────────────────

export type Unsubscribe = () => void;

function connectStream(
  urls: string[],
  onMessage: (data: unknown) => void,
  onStatus?: (connected: boolean) => void,
  staleFallbackMs?: number,
): Unsubscribe {
  let ws: WebSocket | null = null;
  let closed = false;
  let urlIndex = 0;
  let attempts = 0;
  let retryTimer: number | undefined;
  let staleTimer: number | undefined;
  let gotMessage = false;

  const clearTimers = () => {
    if (retryTimer !== undefined) {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
    if (staleTimer !== undefined) {
      window.clearTimeout(staleTimer);
      staleTimer = undefined;
    }
  };

  const connect = () => {
    if (closed) return;
    gotMessage = false;
    try {
      ws = new WebSocket(urls[urlIndex]);
    } catch {
      scheduleRetry(true);
      return;
    }

    ws.onopen = () => {
      if (closed) return;
      if (staleFallbackMs && urls.length > 1) {
        staleTimer = window.setTimeout(() => {
          if (!gotMessage && !closed) {
            urlIndex = (urlIndex + 1) % urls.length;
            try {
              ws?.close();
            } catch {
              /* noop */
            }
          }
        }, staleFallbackMs);
      }
    };

    ws.onmessage = (ev) => {
      if (closed) return;
      if (!gotMessage) onStatus?.(true);
      attempts = 0;
      gotMessage = true;
      if (staleFallbackMs) {
        window.clearTimeout(staleTimer);
        staleTimer = window.setTimeout(() => ws?.close(), 45_000);
      }
      try {
        onMessage(JSON.parse(ev.data as string));
      } catch {
        /* ignorér ugyldige beskeder */
      }
    };

    ws.onclose = () => {
      if (closed) return;
      if (staleTimer !== undefined) {
        window.clearTimeout(staleTimer);
        staleTimer = undefined;
      }
      onStatus?.(false);
      scheduleRetry(false);
    };

    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };
  };

  const scheduleRetry = (rotate: boolean) => {
    if (closed) return;
    attempts += 1;
    if (rotate || attempts % 2 === 0) {
      urlIndex = (urlIndex + 1) % urls.length;
    }
    retryTimer = window.setTimeout(connect, Math.min(1200 * 2 ** attempts, 45_000));
  };

  retryTimer = window.setTimeout(connect, 30);

  return () => {
    closed = true;
    clearTimers();
    try {
      ws?.close();
    } catch {
      /* noop */
    }
  };
}

function parseWsTicker(t: Record<string, string>, mt: MarketType): Ticker24h | null {
  const sym = t.s;
  if (!sym) return null;
  const close = parseFloat(t.c);
  const open = parseFloat(t.o);
  if (!isFinite(close)) return null;
  const pct = t.P !== undefined ? parseFloat(t.P) : open ? ((close - open) / open) * 100 : 0;
  return {
    id: marketId(mt, sym),
    symbol: sym,
    marketType: mt,
    close,
    open: isFinite(open) ? open : close,
    high: parseFloat(t.h),
    low: parseFloat(t.l),
    volume: parseFloat(t.v),
    quoteVolume: parseFloat(t.q),
    priceChangePercent: isFinite(pct) ? pct : 0,
  };
}

/** Abonnerer på alle live tickers for Futures eller Spot. */
export function subscribeAllTickers(
  marketType: MarketType,
  onUpdate: (tickers: Ticker24h[]) => void,
  onStatus?: (connected: boolean) => void,
): Unsubscribe {
  const base = wsFor(marketType);
  return connectStream(
    [`${base}/ws/!miniTicker@arr`, `${base}/ws/!ticker@arr`],
    (msg) => {
      if (!Array.isArray(msg)) return;
      const out: Ticker24h[] = [];
      for (const item of msg as Record<string, string>[]) {
        const parsed = parseWsTicker(item, marketType);
        if (parsed) out.push(parsed);
      }
      if (out.length) onUpdate(out);
    },
    onStatus,
    8000,
  );
}

/** Abonnerer på live kline-opdateringer for ét marked. */
export function subscribeKline(
  marketType: MarketType,
  symbol: string,
  interval: string,
  onUpdate: (k: LiveKline) => void,
  onStatus?: (connected: boolean) => void,
): Unsubscribe {
  const base = wsFor(marketType);
  return connectStream(
    [`${base}/ws/${symbol.toLowerCase()}@kline_${interval}`],
    (msg) => {
      const m = msg as { e?: string; k?: Record<string, unknown> };
      if (m.e !== 'kline' || !m.k) return;
      const k = m.k;
      onUpdate({
        time: Math.floor((k.t as number) / 1000),
        open: parseFloat(k.o as string),
        high: parseFloat(k.h as string),
        low: parseFloat(k.l as string),
        close: parseFloat(k.c as string),
        volume: parseFloat(k.v as string),
        quoteVolume: parseFloat((k.q as string) || '0'),
        takerBuyVolume: parseFloat((k.V as string) || '0'),
        takerBuyQuoteVolume: parseFloat((k.Q as string) || '0'),
        closed: k.x === true,
      });
    },
    onStatus,
  );
}

/** Abonnerer på bedste bid/ask (bookTicker) for ét marked. Bruges af paper-trading til fills og stop. */
export function subscribeBookTicker(
  marketType: MarketType,
  symbol: string,
  onUpdate: (q: { bid: number; ask: number; time: number }) => void,
): Unsubscribe {
  const base = wsFor(marketType);
  return connectStream([`${base}/ws/${symbol.toLowerCase()}@bookTicker`], (msg) => {
    const m = msg as { b?: string; a?: string; E?: number; T?: number };
    const bid = parseFloat(String(m.b ?? ''));
    const ask = parseFloat(String(m.a ?? ''));
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) return;
    onUpdate({ bid, ask, time: Number(m.E ?? m.T ?? Date.now()) });
  });
}

/** Abonnerer på live mark price + funding rate for ét futures-symbol. */
export function subscribeMarkPrice(
  symbol: string,
  onUpdate: (data: { markPrice: number; indexPrice: number; lastFundingRate: number; nextFundingTime: number }) => void,
): Unsubscribe {
  return connectStream(
    [`${FUTURES_WS}/ws/${symbol.toLowerCase()}@markPrice@1s`],
    (msg) => {
      const m = msg as Record<string, string | number>;
      if (m.e !== 'markPriceUpdate') return;
      const markPrice = parseFloat(String(m.p ?? ''));
      if (!isFinite(markPrice)) return;
      onUpdate({
        markPrice,
        indexPrice: parseFloat(String(m.i ?? '0')),
        lastFundingRate: parseFloat(String(m.r ?? '')),
        nextFundingTime: Number(m.T ?? 0),
      });
    },
  );
}

/** Abonnerer på live likvidationer (forceOrder) for ét futures-symbol. */
export function subscribeLiquidations(
  symbol: string,
  onEvent: (ev: LiquidationEvent) => void,
): Unsubscribe {
  return connectStream(
    [`${FUTURES_WS}/ws/${symbol.toLowerCase()}@forceOrder`],
    (msg) => {
      const m = msg as { e?: string; E?: number; o?: Record<string, string | number> };
      if (m.e !== 'forceOrder' || !m.o) return;
      const o = m.o;
      const price = parseFloat(String(o.ap || o.p || '0'));
      const qty = parseFloat(String(o.q || '0'));
      if (!isFinite(price) || !isFinite(qty) || price <= 0 || qty <= 0) return;
      const side = o.S === 'BUY' ? 'BUY' : 'SELL';
      const time = Number(o.T || m.E || Date.now());
      onEvent({
        id: `${o.s}-${time}-${price}-${qty}`,
        symbol: String(o.s || symbol),
        side,
        price,
        qty,
        notional: price * qty,
        time,
      });
    },
  );
}

/** Fallback MarketInfo før exchangeInfo er færdigindlæst. */
export const DEFAULT_MARKET: MarketInfo = {
  id: 'futures:BTCUSDT',
  symbol: 'BTCUSDT',
  base: 'BTC',
  quote: 'USDT',
  name: 'Bitcoin',
  marketType: 'futures',
  contractType: 'PERPETUAL',
  decimals: 1,
  tickSize: 0.1,
  color: '#f7931a',
  subTypes: ['Top'],
  categories: ['top', 'crypto'],
  maintMarginPercent: 2.5,
  liquidationFee: 0.025,
};
