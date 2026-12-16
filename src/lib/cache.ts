import snapshot from '../data/snapshot.json';
import { colorForAsset, mapCategories, marketId, type Kline, type MarketInfo, type MarketType, type PremiumIndex, type Ticker24h } from './aster';
import { readSaved } from './storage';

type Packed = [MarketType, string, string, string, number, number, string[], number[] | null, number[] | null];
export const initialTickers: Record<string, Ticker24h> = {};
export const initialFunding: Record<string, PremiumIndex> = {};
export const initialMarkets: MarketInfo[] = [];
export const asOf = snapshot.asOf;

for (const [marketType, symbol, base, quote, decimals, tickSize, subTypes, t, f] of snapshot.pairs as Packed[]) {
  const id = marketId(marketType, symbol);
  initialMarkets.push({
    id, symbol, marketType, base, quote, name: base, decimals, tickSize, subTypes,
    categories: mapCategories(subTypes, marketType), color: colorForAsset(base),
  });
  if (t) {
    const [close, open, low, high, volume, quoteVolume, priceChangePercent] = t;
    initialTickers[id] = { id, marketType, symbol, close, open, low, high, volume, quoteVolume, priceChangePercent };
  }
  if (f) {
    const [markPrice, indexPrice, lastFundingRate, nextFundingTime, fundingIntervalHours] = f;
    initialFunding[symbol] = { symbol, markPrice, indexPrice, lastFundingRate, nextFundingTime, fundingIntervalHours };
  }
}

export const cachedBars: Record<string, Kline[]> = {};
for (const [key, rows] of Object.entries(snapshot.candles)) {
  cachedBars[`futures:${key}`] = rows.map(([time, open, high, low, close, volume, quoteVolume, takerBuyQuoteVolume]) => ({
    time, open, high, low, close, volume, quoteVolume, takerBuyQuoteVolume,
    takerBuyVolume: quoteVolume > 0 ? (takerBuyQuoteVolume / quoteVolume) * volume : 0,
  }));
}

export function getChartCache(key: string) {
  const saved = readSaved<{ key: string; at: number; data: Kline[] } | null>('tradepulse-last-chart', null);
  if (saved?.key === key && saved.at > asOf && Array.isArray(saved.data) && saved.data.length) return saved;
  return { key, at: asOf, data: cachedBars[key] ?? [] };
}

export function dateTime(ms: number) {
  const date = new Date(ms);
  return date.toLocaleString('da-DK', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
    + ' ' + date.toISOString().slice(11, 16) + ' UTC';
}