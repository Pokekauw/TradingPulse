import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_MARKET, type PremiumIndex } from '../src/lib/aster';
import { compareFunding, selectAltcoins, summarizeFlows, type Session } from '../src/lib/insights';
import { timeToX, type CoordContext } from '../src/lib/drawings';

const start = 1_800_000_000_000;

test('seven calendar days include the latest session and combine Grayscale funds', () => {
  const days: Session[] = [12, 11, 10, 9, 8, 5, 4].map(day => ({
    date: `2025-12-${String(day).padStart(2, '0')}`,
    netFlowUsd: 10 * day,
    perEtfUsd: { IBIT: day, FBTC: -2 * day, BTC: 2 * day, GBTC: 9 * day },
  }));
  const flows = summarizeFlows(days);
  assert.equal(flows.from, '2025-12-06');
  assert.equal(flows.day, 120);
  assert.equal(flows.week, 500);
  assert.equal(flows.sessions.length, 5);
  assert.deepEqual(flows.dayFlows, { inflow: 144, outflow: -24 });
  assert.deepEqual(flows.weekFlows, { inflow: 600, outflow: -100 });
  assert.equal(flows.rows.find(row => row.issuer === 'Grayscale')?.week, 550);
  days[0].perEtfUsd!.IBIT = 0;
  days[2].perEtfUsd!.IBIT = null;
  assert.equal(summarizeFlows(days).rows[0].day, 0);
  assert.equal(summarizeFlows(days).rows[0].week, null);
  assert.equal(summarizeFlows(days).weekFlows, null);
});

test('use the ten largest listed alts only, normalise rates and never substitute zero for missing data', () => {
  const ranking = 'BTC USDT ETH USDC XRP WBTC NONE SOL HYPE LINK XMR BNB DOGE TRX ZEC ADA'.split(' ')
    .map((symbol, rank) => ({ symbol, rank: rank + 1, name: symbol, id: symbol }));
  const markets = ranking.filter(row => row.symbol !== 'NONE').map(row => ({ ...DEFAULT_MARKET, base: row.symbol }));
  const basket = selectAltcoins(ranking, markets);
  assert.deepEqual(basket.map(c => c.symbol), 'ETH XRP SOL HYPE LINK XMR BNB DOGE TRX ZEC'.split(' '));
  const funding: Record<string, PremiumIndex> = {};
  for (const { symbol } of ranking) {
    funding[`${symbol}USDT`] = {
      symbol, markPrice: 100, indexPrice: 100, nextFundingTime: start,
      lastFundingRate: symbol === 'BTC' ? -0.0001 : 0.0001, fundingIntervalHours: symbol === 'HYPE' ? 4 : 8,
    };
  }
  const eight = compareFunding(basket, funding);
  assert.equal(eight.btc, -0.0001);
  assert.ok(Math.abs(eight.average! - 0.00011) < 1e-10);
  assert.ok(Math.abs(compareFunding(basket, funding, 24).average! - 0.00033) < 1e-10);
  delete funding.HYPEUSDT;
  assert.equal(compareFunding(basket, funding).average, null);
});

test('timestamps between integer bars are interpolated for drawings', () => {
  const ctx = {
    candles: [{ time: 600 }, { time: 900 }],
    intervalSec: 300,
    chart: { timeScale: () => ({ timeToCoordinate: () => null, logicalToCoordinate: (x: number) => (Number.isInteger(x) ? 100 + x * 8 : 0) }) },
  } as unknown as CoordContext;
  assert.equal(timeToX(ctx, 750), 104);
  assert.equal(timeToX(ctx, 1050), 112);
});
