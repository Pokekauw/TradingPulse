// Eksterne aktier og valuta: katalog med dagskurser (medfølgende snapshot) og
// live kurser fra TradingView Scanner. Alle priser omregnes til USD.
import catalog from '../data/markets.json';
import { colorForAsset, marketTypeLabel, type Kline, type MarketInfo, type Ticker24h } from './aster';

interface RawStock { id: string; ticker: string; tv: string; name: string; exchange: string; country: string; region: string; tier: string; currency: string }
interface RawFx { id: string; pair: string; tv: string; base: string; quote: string; name: string; decimals: number; invert?: boolean }

const raw = catalog as unknown as {
  asOf: number; barsThrough: number; usdDkk: number; usdDkkDate: string;
  stocks: RawStock[]; fx: RawFx[]; bars: Record<string, number[][]>;
};

export const externalMeta = {
  asOf: raw.asOf,
  barsThrough: raw.barsThrough,
  usdDkk: raw.usdDkk,
  usdDkkDate: raw.usdDkkDate,
  source: 'TradingView Scanner',
};

export interface ExtQuote {
  id: string;
  mid: number;
  bid: number;
  ask: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
  volume: number;
  time: number;
}

let dkkRate = raw.usdDkk;
const quoteListeners = new Set<(quotes: Record<string, ExtQuote>) => void>();
let quotes: Record<string, ExtQuote> = {};

const rawBars = raw.bars;

function lastRawClose(id: string): number | null {
  const rows = rawBars[id];
  return rows?.length ? rows[rows.length - 1][4] : null;
}

/** Antal USD for 1 enhed af en given valuta. */
export function usdPerCurrency(currency: string): number {
  const cur = currency.toUpperCase();
  if (cur === 'USD' || !cur) return 1;
  if (cur === 'DKK') return 1 / dkkRate;
  return quotes[`fx:${cur}USD`]?.mid ?? lastRawClose(`fx:${cur}USD`) ?? 1;
}

export function setDkkRate(rate: number): void {
  if (rate > 0 && Number.isFinite(rate)) dkkRate = rate;
}

export async function fetchDkkRate(): Promise<{ rate: number; date: string } | null> {
  try {
    const res = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=DKK', { signal: AbortSignal.timeout(9000) });
    if (!res.ok) return null;
    const json = (await res.json()) as { rates?: { DKK?: number }; date?: string };
    const rate = json.rates?.DKK;
    if (!rate || !Number.isFinite(rate)) return null;
    dkkRate = rate;
    return { rate, date: json.date ?? '' };
  } catch {
    return null;
  }
}

function decimalsFor(price: number, fx = false): number {
  if (fx) return price < 0.02 ? 7 : price < 1 ? 5 : price < 3 ? 4 : 5;
  return price >= 1 ? 2 : price >= 0.01 ? 4 : 5;
}

/** Bygger markedslisten for eksterne aktier og valutapar. */
export function getExternalCatalog(): MarketInfo[] {
  const out: MarketInfo[] = [];
  for (const s of raw.stocks) {
    const factor = usdPerCurrency(s.currency);
    const price = (lastRawClose(s.id) ?? 1) * factor;
    const decimalPart = price >= 1 ? 2 : 4;
    out.push({
      id: s.id, symbol: s.ticker, base: s.ticker, quote: 'USD', name: s.name,
      marketType: 'stock', provider: 'tv', tvSymbol: s.tv, decimals: decimalPart, tickSize: Math.pow(10, -decimalPart),
      color: colorForAsset(s.ticker), subTypes: [s.region, s.tier], categories: ['stock'],
      originalCurrency: s.currency, region: s.region, tier: s.tier, assetKey: 'stock:' + s.ticker,
    });
  }
  for (const f of raw.fx) {
    const price = lastRawClose(f.id) ?? 1;
    const dec = decimalsFor(price, true);
    out.push({
      id: f.id, symbol: f.pair, base: f.base, quote: f.quote, name: f.name,
      marketType: 'fx', provider: 'tv', tvSymbol: f.tv, decimals: dec, tickSize: Math.pow(10, -dec),
      color: colorForAsset(f.base), subTypes: [], categories: ['fx'], assetKey: 'fx:' + f.pair, invert: !!f.invert,
    });
  }
  return out;
}

export function getExternalQuote(id: string): ExtQuote | undefined {
  return quotes[id];
}

export function subscribeExternalQuotes(cb: (quotes: Record<string, ExtQuote>) => void): () => void {
  quoteListeners.add(cb);
  cb(quotes);
  return () => {
    quoteListeners.delete(cb);
  };
}

export function subscribeExternalQuote(id: string, cb: (q: ExtQuote) => void): () => void {
  let last = quotes[id];
  if (last) cb(last);
  return subscribeExternalQuotes(all => {
    const next = all[id];
    if (next && next !== last) {
      last = next;
      cb(next);
    }
  });
}

const TV = 'https://scanner.tradingview.com/global/scan';
const COLUMNS = ['name', 'description', 'close', 'change', 'open', 'high', 'low', 'volume'];

/** Henter aktuelle kurser for alle eksterne instrumenter og opdaterer den lokale kursbog. */
export async function pollExternal(markets: MarketInfo[]): Promise<Ticker24h[]> {
  const list = markets.filter(m => m.provider === 'tv' && m.tvSymbol);
  if (!list.length) return [];
  const res = await fetch(TV, {
    // Simpel POST (text/plain) undgår CORS-preflight; TradingView afviser ellers content-type.
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ columns: COLUMNS, symbols: { tickers: list.map(m => m.tvSymbol), query: { types: [] } } }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`TradingView ${res.status}`);
  const json = (await res.json()) as { data?: { s: string; d: (string | number | null)[] }[] };
  const rows = new Map((json.data ?? []).map(row => [row.s, row.d]));
  const now = Date.now();
  const next: Record<string, ExtQuote> = {};
  const ticks: Ticker24h[] = [];
  const seenTv = new Set<string>();
  for (const m of list) {
    const tv = m.tvSymbol!;
    if (seenTv.has(tv)) continue;
    seenTv.add(tv);
    const d = rows.get(tv);
    if (!d) continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN);
    const rawClose = num(d[2]);
    if (!(rawClose > 0)) continue;
    const rawOpen = num(d[4]);
    const rawh = num(d[5]);
    const rawl = num(d[6]);
    const change = num(d[3]);
    const volume = num(d[7]);
    const factor = m.marketType === 'stock' ? usdPerCurrency(m.originalCurrency ?? 'USD') : 1;
    const inv = (v: number) => (m.invert ? (v > 0 ? 1 / v : Number.NaN) : v);
    const mid = inv(rawClose) * factor;
    const open = inv(rawOpen) * factor;
    const high = m.invert ? inv(rawl) * factor : rawh * factor;
    const low = m.invert ? inv(rawh) * factor : rawl * factor;
    if (!(mid > 0)) continue;
    const prevClose = open > 0 ? open : mid / (1 + (Number.isFinite(change) ? change / 100 : 0));
    const spreadBps = m.marketType === 'stock' ? 4 : ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'JPYUSD', 'CHFUSD'].includes(m.symbol) ? 1 : 2;
    const half = spreadBps / 20000;
    const q: ExtQuote = {
      id: m.id, mid, bid: mid * (1 - half), ask: mid * (1 + half),
      open: prevClose, high: Math.max(high || mid, mid), low: Math.min(low || mid, mid),
      prevClose, changePct: prevClose > 0 ? (mid / prevClose - 1) * 100 : 0, volume: Number.isFinite(volume) ? volume : 0, time: now,
    };
    next[m.id] = q;
    ticks.push({
      id: m.id, symbol: m.symbol, marketType: m.marketType, close: mid, open: prevClose,
      high: q.high, low: q.low, volume: q.volume,
      quoteVolume: m.marketType === 'stock' ? q.volume * mid : 0, priceChangePercent: q.changePct,
    });
  }
  if (Object.keys(next).length) {
    quotes = { ...quotes, ...next };
    for (const cb of quoteListeners) cb(quotes);
  }
  return ticks;
}

/** Dagskurser fra det medfølgende cachen, evt. samlet til uger. */
export function getExternalBars(market: MarketInfo, interval: string): Kline[] {
  const rows = rawBars[market.id];
  if (!rows?.length) return [];
  const factor = market.marketType === 'stock' ? usdPerCurrency(market.originalCurrency ?? 'USD') : 1;
  const daily = rows.map(([time, open, high, low, close, volume]) => ({
    time, open: open * factor, high: high * factor, low: low * factor, close: close * factor,
    volume: volume || 0, quoteVolume: (volume || 0) * close * factor, takerBuyVolume: 0, takerBuyQuoteVolume: 0,
  }));
  if (interval !== '1w') return daily;
  const weeks = new Map<number, Kline>();
  for (const k of daily) {
    const date = new Date(k.time * 1000);
    const shift = (date.getUTCDay() + 6) % 7;
    const weekStart = k.time - shift * 86400;
    const w = weeks.get(weekStart);
    if (!w) weeks.set(weekStart, { ...k, time: weekStart });
    else {
      w.high = Math.max(w.high, k.high);
      w.low = Math.min(w.low, k.low);
      w.close = k.close;
      w.volume += k.volume;
      w.quoteVolume += k.quoteVolume;
    }
  }
  return Array.from(weeks.values());
}

/** Startværdier til watchlisten, så eksterne rækker ikke står tomme før første poll. */
export function initialExternalTickers(markets: MarketInfo[]): Record<string, Ticker24h> {
  const out: Record<string, Ticker24h> = {};
  for (const m of markets) {
    const bars = getExternalBars(m, '1d');
    const last = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    if (!last) continue;
    out[m.id] = {
      id: m.id, symbol: m.symbol, marketType: m.marketType, close: last.close, open: prev?.close ?? last.open,
      high: last.high, low: last.low, volume: last.volume, quoteVolume: m.marketType === 'stock' ? last.quoteVolume : 0,
      priceChangePercent: prev?.close ? (last.close / prev.close - 1) * 100 : 0,
    };
  }
  return out;
}

export function externalKindLabel(m: MarketInfo): string {
  return marketTypeLabel(m.marketType);
}
