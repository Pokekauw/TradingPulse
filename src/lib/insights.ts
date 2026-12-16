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