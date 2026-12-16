// Run with npx tsx scripts/snapshot.ts to refresh the dated, read-only startup cache.
import { writeFileSync, mkdirSync } from 'node:fs';
import { fetchAllFunding, fetchAllMarkets, fetchAllTickers24h, fetchKlines, fetchOpenInterest } from '../src/lib/aster';
import { fetchMood, fetchRanking, fetchSessions } from '../src/lib/insights';

const [markets, prices, funding, mood, ranking, sessions, btcOi] = await Promise.all([
  fetchAllMarkets(), fetchAllTickers24h(), fetchAllFunding(), fetchMood(), fetchRanking(), fetchSessions(),
  fetchOpenInterest('BTCUSDT'),
]);
if (markets.length < 100 || !prices['futures:BTCUSDT'] || !funding.BTCUSDT) throw new Error('Incomplete Aster response');

const candles: Record<string, number[][]> = {};
const requests: [string, string][] = [
  ...['1m','3m','5m','15m','30m','1h','4h','1d','1w'].map(i => ['BTC', i] as [string, string]),
  ...'ETH SOL XRP BNB DOGE ADA ASTER HYPE AVAX LINK DOT SUI NEAR ZEC XMR'.split(' ').map(s => [s, '15m'] as [string, string]),
  ...'ETH SOL XRP BNB DOGE ADA ASTER HYPE AVAX LINK DOT SUI NEAR ZEC XMR'.split(' ').map(s => [s, '5m'] as [string, string]),
];
for (let i = 0; i < requests.length; i += 4) {
  await Promise.all(requests.slice(i, i + 4).map(async ([base, interval]) => {
    const data = await fetchKlines('futures', base + 'USDT', interval, base === 'BTC' ? 200 : 144);
    candles[`${base}USDT:${interval}`] = data.map(c => [c.time,c.open,c.high,c.low,c.close,c.volume,c.quoteVolume,c.takerBuyQuoteVolume]);
  }));
}
const pairs = markets.map(m => {
  const t = prices[m.id];
  const f = m.marketType === 'futures' && funding[m.symbol];
  const close = candles[`${m.symbol}:5m`]?.at(-1)?.[4];
  const last = m.marketType === 'futures' && close ? close : t?.close;
  return [m.marketType,m.symbol,m.base,m.quote,m.decimals,m.tickSize,m.subTypes,
    t ? [last,t.open,Math.min(last,t.low),Math.max(last,t.high),t.volume,t.quoteVolume,t.open ? (last / t.open - 1) * 100 : t.priceChangePercent] : null,
    f ? [f.markPrice,f.indexPrice,f.lastFundingRate,f.nextFundingTime,f.fundingIntervalHours] : null];
});
mkdirSync('src/data', { recursive: true });
writeFileSync('src/data/snapshot.json', JSON.stringify({ asOf: Date.now(), mood, ranking, sessions, pairs, candles, btcOi }) + '\n');
console.log('Cached', pairs.length, 'markets and', Object.keys(candles).length, 'charts. Latest ETF session:', sessions[0].date);