import type { MarketInfo, PremiumIndex } from './aster';

export const dayMs = 86_400_000;

export type Mood = { date: string; value: number; label: string };
export type Rank = { symbol: string; name: string; rank: number; id: string };
export type Session = {
  date: string;
  netFlowUsd: number;
  perEtfUsd?: Record<string, number | null> | null;
};

async function request<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function fetchMood(): Promise<Mood[]> {
  const result = await request<{ data: { value: string; value_classification: string; timestamp: string }[] }>(
    'https://api.alternative.me/fng/?limit=8',
  );
  const rows = result.data.flatMap(({ value, value_classification: label, timestamp }) => {
    const time = Number(timestamp) * 1000;
    const score = Number(value);
    return time > 0 && value !== '' && score >= 0 && score <= 100
      ? [{ date: new Date(time).toISOString().slice(0, 10), value: score, label }]
      : [];
  });
  if (!rows.length) throw new Error('Mangler daglige indeksdata');
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

export async function fetchSessions(): Promise<Session[]> {
  const { days } = await request<{ days: Session[] }>('https://www.tftc.io/bitcoin-etf-flows/data.json');
  const sessions = days
    .filter(row => Number.isFinite(row.netFlowUsd) && /^\d{4}-\d\d-\d\d$/.test(row.date))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 10)
    .map(({ date, netFlowUsd, perEtfUsd }) => ({ date, netFlowUsd, perEtfUsd }));
  if (!sessions.length) throw new Error('Mangler ETF-rapporter');
  return sessions;
}

export async function fetchRanking(): Promise<Rank[]> {
  const rows = await request<{ id: string; name: string; symbol: string; market_cap_rank: number }[]>(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=false',
  );
  const list = rows.filter(c => c.market_cap_rank > 0 && c.symbol).map(c => ({
    id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, rank: c.market_cap_rank,
  }));
  if (list.length < 12) throw new Error('Ufuldstændig rangliste');
  return list.sort((a, b) => a.rank - b.rank);
}

const issuers: Record<string, string[]> = {
  BlackRock: ['IBIT'],
  Fidelity: ['FBTC'],
  Grayscale: ['GBTC', 'BTC'],
  Bitwise: ['BITB'],
  'ARK / 21Shares': ['ARKB'],
  'Morgan Stanley': ['MSBT'],
  'Invesco / Galaxy': ['BTCO'],
  'Franklin Templeton': ['EZBC'],
  CoinShares: ['BRRR'],
  VanEck: ['HODL'],
  WisdomTree: ['BTCW'],
  Hashdex: ['DEFI'],
};

// The source publishes daily sessions, not intraday flows. Include calendar
// days in (last report - 7d, last report], never the last 7 sessions.
export function summarizeFlows(sessions: Session[]) {
  const last = sessions[0];
  const start = Date.parse(last.date) - 6 * dayMs;
  const week = sessions.filter(row => Date.parse(row.date) >= start);
  const completeWeek = Date.parse(sessions[sessions.length - 1].date) <= start;
  const known = new Set(Object.values(issuers).flat());
  const reported = new Set(week.flatMap(row => Object.keys(row.perEtfUsd ?? {})));
  const other = Array.from(reported).filter(t => !known.has(t));
  function sum(rows: Session[], tickers: string[]) {
    let total = 0;
    for (const row of rows) {
      for (const t of tickers) {
        const value = row.perEtfUsd?.[t];
        // A missing report is distinct from a confirmed zero flow.
        if (value == null || !Number.isFinite(value)) return null;
        total += value;
      }
    }
    return total;
  }
  const rows = Object.entries({ ...issuers, Andre: other })
    .filter(([, tickers]) => tickers.some(t => reported.has(t)))
    .map(([issuer, tickers]) => ({
      issuer, tickers, day: sum([last], tickers), week: completeWeek ? sum(week, tickers) : null,
    }));
  // These are sums of signed daily fund flows, not trading volume or gross orders.
  function breakdown(days: Session[]) {
    let inflow = 0;
    let outflow = 0;
    for (const day of days) {
      if (!day.perEtfUsd || !reported.size) return null;
      const total = sum([day], Array.from(reported));
      if (total === null || Math.abs(total - day.netFlowUsd) > 1) return null;
      for (const value of Object.values(day.perEtfUsd)) {
        if (value == null) return null;
        if (value > 0) inflow += value;
        else outflow += value;
      }
    }
    return { inflow, outflow };
  }
  return {
    rows,
    date: last.date,
    from: new Date(start).toISOString().slice(0, 10),
    sessions: week, dayFlows: breakdown([last]), weekFlows: completeWeek ? breakdown(week) : null,
    day: last.netFlowUsd,
    week: completeWeek ? week.reduce((s, row) => s + row.netFlowUsd, 0) : null,
  };
}

const exclusions = new Set([
  'BTC', 'WBTC', 'CBBTC', 'BTCB', 'TBTC', 'LBTC', 'WETH', 'STETH', 'WSTETH', 'WEETH', 'RETH',
  'USDT', 'USDC', 'USDS', 'USDE', 'DAI', 'TUSD', 'USDD', 'USD1', 'RLUSD', 'USDT0', 'USDF', 'FDUSD',
  'USDG', 'USYC', 'PYUSD', 'USDP', 'USDX', 'USDY', 'SUSDE', 'U', 'XAUT', 'PAXG', 'FIGR_HELOC',
]);

export function selectAltcoins(ranking: Rank[], markets: MarketInfo[]) {
  const listed = new Set(markets.filter(m => m.marketType === 'futures' && m.quote === 'USDT'
    && m.categories.includes('crypto')).map(m => m.base));
  const found = new Set<string>();
  return ranking.filter(({ symbol, name }) => {
    if (!listed.has(symbol) || found.has(symbol) || exclusions.has(symbol) || /wrapped|staked|stablecoin/i.test(name)) return false;
    found.add(symbol);
    return true;
  }).slice(0, 10);
}

export function compareFunding(basket: Rank[], funding: Record<string, PremiumIndex>, hours = 8) {
  // Rates are simple percentages per settlement, not annualised yields.
  function rate(symbol: string) {
    const entry = funding[`${symbol}USDT`];
    if (!entry || !(entry.fundingIntervalHours > 0) || !Number.isFinite(entry.lastFundingRate)) return null;
    return entry.lastFundingRate * hours / entry.fundingIntervalHours;
  }
  const rows = basket.map(coin => ({ ...coin, rate: rate(coin.symbol) }));
  const rates = rows.flatMap(row => row.rate === null ? [] : [row.rate]);
  return {
    rows, btc: rate('BTC'), available: rates.length,
    average: rates.length === 10 ? rates.reduce((sum, value) => sum + value, 0) / 10 : null,
  };
}
// ─── CNN Fear & Greed (aktier) ──────────────────────────────────────────────
// CNN tilbyder ikke et dokumenteret API; graphdata-endpointet er det samme,
// som cnn.com/markets/fear-and-greed selv henter. Browser-forespørgsler
// (Origin/Referer) accepteres; fejler det (CORS), prøves en proxy og til sidst
// et dagligt snapshot på raw.githubusercontent.com (CORS-frit).

export interface CnnFearGreed {
  score: number;
  rating: string;
  previousClose: number | null;
  week: number | null;
  month: number | null;
  year: number | null;
  /** CNNs seneste opdatering (ISO), hvis kendt. */
  updatedAt: string | null;
  history: { date: string; value: number }[];
}

const CNN_URL = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
const CNN_PROXY = `https://api.allorigins.win/raw?url=${encodeURIComponent(CNN_URL)}`;
const CNN_MIRROR = 'https://raw.githubusercontent.com/jbollenz/momentum-data/main/data/market.json';

const cnnNumber = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Finder værdien ca. `days` før den seneste datapoint i historikken. */
function valueDaysAgo(history: { date: string; value: number }[], days: number): number | null {
  if (!history.length) return null;
  const latest = Date.parse(history[history.length - 1].date);
  const target = latest - days * dayMs;
  let best: { date: string; value: number } | null = null;
  for (const point of history) {
    const t = Date.parse(point.date);
    if (t <= target && (!best || t > Date.parse(best.date))) best = point;
  }
  return best ? best.value : history[0].value;
}

function historyFromPoints(points: unknown): { date: string; value: number }[] {
  if (!Array.isArray(points)) return [];
  return points.flatMap(p => {
    if (!p || typeof p !== 'object') return [];
    const { x, y } = p as { x?: unknown; y?: unknown };
    const time = Number(x);
    const value = Number(y);
    return Number.isFinite(time) && Number.isFinite(value) && value >= 0 && value <= 100
      ? [{ date: new Date(time).toISOString().slice(0, 10), value }]
      : [];
  });
}

function parseCnnDirect(payload: unknown): CnnFearGreed | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as {
    fear_and_greed?: Record<string, unknown>;
    fear_and_greed_historical?: { data?: unknown };
  };
  const fg = root.fear_and_greed;
  const score = fg ? cnnNumber(fg.score) : null;
  if (!fg || score === null || score < 0 || score > 100 || typeof fg.rating !== 'string') return null;
  const history = historyFromPoints(root.fear_and_greed_historical?.data);
  const prev = (key: string, days: number) => cnnNumber(fg[key]) ?? valueDaysAgo(history, days);
  return {
    score,
    rating: fg.rating,
    previousClose: prev('previous_close', 1),
    week: prev('previous_1_week', 7),
    month: prev('previous_1_month', 30),
    year: prev('previous_1_year', 365),
    updatedAt: typeof fg.timestamp === 'string' ? fg.timestamp : null,
    history,
  };
}

function parseCnnMirror(payload: unknown): CnnFearGreed | null {
  if (!payload || typeof payload !== 'object') return null;
  const source = (payload as { sources?: Record<string, unknown> }).sources?.cnn_fear_greed;
  if (!source || typeof source !== 'object') return null;
  const s = source as Record<string, unknown>;
  const score = cnnNumber(s.score);
  if (score === null || score < 0 || score > 100 || typeof s.rating !== 'string') return null;
  const historical = s.historical as { dates?: unknown; values?: unknown } | undefined;
  const dates = Array.isArray(historical?.dates) ? historical.dates : [];
  const values = Array.isArray(historical?.values) ? historical.values : [];
  const history = dates.flatMap((date, i) => {
    const value = Number(values[i]);
    return typeof date === 'string' && Number.isFinite(value) ? [{ date, value }] : [];
  });
  return {
    score,
    rating: s.rating,
    previousClose: valueDaysAgo(history, 1),
    week: valueDaysAgo(history, 7),
    month: valueDaysAgo(history, 30),
    year: valueDaysAgo(history, 365),
    updatedAt: typeof s.timestamp === 'string' ? s.timestamp : null,
    history,
  };
}

async function getCnn(url: string, timeoutMs = 12_000): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function fetchCnnFearGreed(): Promise<CnnFearGreed> {
  const attempts: Array<() => Promise<unknown>> = [
    () => getCnn(CNN_URL),
    () => getCnn(CNN_PROXY, 15_000),
    () => getCnn(CNN_MIRROR),
  ];
  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const payload = await attempt();
      const parsed = parseCnnDirect(payload) ?? parseCnnMirror(payload);
      if (parsed) return parsed;
      lastError = new Error('Ukendt CNN-format');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('CNN ikke tilgængelig');
}

// ─── US gældsur (usdebtclock-tal fra US Treasury) ───────────────────────────
// usdebtclock.org har ikke et åbent API, så tallene bygges af den officielle
// Treasury "Debt to the Penny"-serie (CORS-fri) og tæller løbende videre
// mellem de daglige opdateringer — præcis som gældsuret selv gør.

export interface UsDebtClock {
  /** Seneste officielle record_date (YYYY-MM-DD). */
  recordDate: string;
  /** Total offentlig gæld (USD) pr. record_date. */
  total: number;
  heldByPublic: number;
  intragov: number;
  /** Gennemsnitlig stigning pr. sekund over de seneste ~90 dage. */
  ratePerSec: number;
  at: number;
}

const TREASURY_DEBT =
  'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny';

export async function fetchUsDebtClock(): Promise<UsDebtClock> {
  const cutoff = new Date(Date.now() - 90 * dayMs).toISOString().slice(0, 10);
  const url = `${TREASURY_DEBT}?filter=record_date:gte:${cutoff}&sort=-record_date&page[size]=100`
    + '&fields=record_date,tot_pub_debt_out_amt,debt_held_pub_amt,intragov_hold_amt';
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as { data?: Record<string, string>[] };
  const rows = Array.isArray(body.data) ? body.data : [];
  const parsed = rows.flatMap(row => {
    const recordDate = row.record_date;
    const total = Number(row.tot_pub_debt_out_amt);
    return typeof recordDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(recordDate) && Number.isFinite(total) && total > 0
      ? [{ recordDate, total, held: Number(row.debt_held_pub_amt) || 0, intra: Number(row.intragov_hold_amt) || 0 }]
      : [];
  });
  if (!parsed.length) throw new Error('Mangler gældsdata');
  const latest = parsed[0];
  const oldest = parsed[parsed.length - 1];
  const days = (Date.parse(latest.recordDate) - Date.parse(oldest.recordDate)) / 1000;
  const ratePerSec = days > 0 ? (latest.total - oldest.total) / days : 0;
  return {
    recordDate: latest.recordDate,
    total: latest.total,
    heldByPublic: latest.held,
    intragov: latest.intra,
    ratePerSec: Number.isFinite(ratePerSec) && ratePerSec > 0 ? ratePerSec : 0,
    at: Date.now(),
  };
}

/**
 * Ankre i stil med usdebtclock.org (snapshot 18. dec 2026). Mellem officielle
 * opdateringer tæller befolkning og skatteydere videre med den kendte vækstrate.
 */
export const US_POPULATION = { at: Date.UTC(2026, 11, 18), value: 343_378_426, perYear: 1_720_000 };
export const US_TAXPAYERS = { at: Date.UTC(2026, 11, 18), value: 112_350_000, perYear: 420_000 };

/** Lineær interpolation af et anker med årlig vækst. */
export function interpolateAnchor(anchor: { at: number; value: number; perYear: number }, now: number): number {
  const years = (now - anchor.at) / (365.25 * dayMs);
  return Math.round(anchor.value + anchor.perYear * years);
}

/** Treasury offentliggør slutningen af hverdagen (ca. 22:00 UTC). */
export function debtAnchorMs(recordDate: string): number {
  const parsed = Date.parse(`${recordDate}T22:00:00Z`);
  return Number.isFinite(parsed) ? parsed : Date.parse(recordDate);
}

/** Live-estimat af den samlede gæld mellem officielle opdateringer. */
export function liveUsDebt(clock: UsDebtClock, now: number): number {
  const seconds = Math.max(0, (now - debtAnchorMs(clock.recordDate)) / 1000);
  return clock.total + clock.ratePerSec * seconds;
}
