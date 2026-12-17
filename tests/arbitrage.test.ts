import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARB_DEXES,
  ARB_MIN_NET_PROFIT_PCT,
  DEFAULT_ARB_FEES,
  aggregateOrderbookLevels,
  bookKey,
  canBotEnter,
  clockPhaseOf,
  closeArbPosition,
  createArbBotState,
  isTradeWindow,
  matchAndScoreOpportunities,
  normalizeArbBotState,
  normalizeContractSymbol,
  openArbPosition,
  type DexListing,
  type OrderbookSnapshot,
} from '../src/lib/arbitrage';

const HOUR_MS = 3_600_000;
const BASE_HOUR = Date.UTC(2026, 11, 16, 14, 0, 0);

function makeListing(over: Partial<DexListing> & { dex: DexListing['dex']; base: string; rawSymbol: string }): DexListing {
  const multiplier = over.multiplier ?? 1;
  const markPrice = over.markPrice ?? 100;
  const intervalHours = over.intervalHours ?? 1;
  const settlementRate = over.settlementRate ?? 0;
  return {
    dex: over.dex,
    base: over.base,
    rawSymbol: over.rawSymbol,
    multiplier,
    markPrice,
    unitMarkPrice: markPrice / multiplier,
    settlementRate,
    hourlyRate: settlementRate / intervalHours,
    intervalHours,
    nextFundingTime: BASE_HOUR + HOUR_MS,
    paysAtNextHour: over.paysAtNextHour ?? true,
    volume24hUsd: 1_000_000,
    openInterestUsd: 1_000_000,
    ...over,
  };
}

function makeBook(dex: DexListing['dex'], rawSymbol: string, bid: number, ask: number, qty = 1_000_000): OrderbookSnapshot {
  return {
    dex,
    rawSymbol,
    fetchedAt: BASE_HOUR + 55 * 60_000,
    bids: [{ price: bid, qty }],
    asks: [{ price: ask, qty }],
  };
}

test('arbitrage scope is strictly Aster, Lighter, and Hyperliquid', () => {
  assert.deepEqual([...ARB_DEXES], ['aster', 'lighter', 'hyperliquid']);
});

test('normalizeContractSymbol matches 1000/k prefixes without mangling 1INCH or KAS', () => {
  assert.deepEqual(normalizeContractSymbol('aster', 'BTCUSDT'), { base: 'BTC', multiplier: 1 });
  assert.deepEqual(normalizeContractSymbol('aster', '1000PEPEUSDT'), { base: 'PEPE', multiplier: 1000 });
  assert.deepEqual(normalizeContractSymbol('hyperliquid', 'kPEPE'), { base: 'PEPE', multiplier: 1000 });
  assert.deepEqual(normalizeContractSymbol('lighter', '1000PEPE'), { base: 'PEPE', multiplier: 1000 });
  assert.deepEqual(normalizeContractSymbol('aster', '1INCHUSDT'), { base: '1INCH', multiplier: 1 });
  assert.deepEqual(normalizeContractSymbol('hyperliquid', 'KAS'), { base: 'KAS', multiplier: 1 });
  assert.equal(normalizeContractSymbol('aster', 'BTCUSDC'), null);
  assert.equal(normalizeContractSymbol('aster', 'BTC/USDT'), null);
});

test('aggregateOrderbookLevels merges resting orders and sorts bids desc / asks asc', () => {
  const bids = aggregateOrderbookLevels(
    [{ price: 99, qty: 2 }, { price: 100, qty: 1 }, { price: 100, qty: 3 }, { price: -1, qty: 5 }],
    'bids',
  );
  assert.deepEqual(bids, [{ price: 100, qty: 4 }, { price: 99, qty: 2 }]);
  const asks = aggregateOrderbookLevels([{ price: 102, qty: 2 }, { price: 101, qty: 5 }], 'asks');
  assert.deepEqual(asks, [{ price: 101, qty: 5 }, { price: 102, qty: 2 }]);
});

test('matchAndScoreOpportunities keeps only tokens on >= 2 DEXs and rejects >20% price collisions', () => {
  const listings: DexListing[] = [
    makeListing({ dex: 'aster', base: 'SOLO', rawSymbol: 'SOLOUSDT', markPrice: 10 }),
    makeListing({ dex: 'aster', base: 'BTC', rawSymbol: 'BTCUSDT', markPrice: 100_000, settlementRate: -0.0001 }),
    makeListing({ dex: 'hyperliquid', base: 'BTC', rawSymbol: 'BTC', markPrice: 100_010, settlementRate: 0.0004 }),
    makeListing({ dex: 'lighter', base: 'BTC', rawSymbol: 'BTC', markPrice: 99_990, settlementRate: 0.0001 }),
    makeListing({ dex: 'aster', base: 'ETH', rawSymbol: 'ETHUSDT', markPrice: 3_000 }),
    makeListing({ dex: 'lighter', base: 'ETH', rawSymbol: 'ETH', markPrice: 3_002 }),
    // Same ticker collision (>20% unit price gap) -> dropped
    makeListing({ dex: 'aster', base: 'FAKE', rawSymbol: 'FAKEUSDT', markPrice: 1.0 }),
    makeListing({ dex: 'hyperliquid', base: 'FAKE', rawSymbol: 'FAKE', markPrice: 2.5 }),
  ];

  const summary = matchAndScoreOpportunities(listings, {}, DEFAULT_ARB_FEES, 1000, 2, ARB_MIN_NET_PROFIT_PCT);
  assert.equal(summary.matchedTokens, 2);
  assert.equal(summary.count3, 1);
  assert.equal(summary.count2, 1);
  assert.deepEqual(summary.opportunities.map(o => o.base).sort(), ['BTC', 'ETH']);
});

test('trade window is strictly :53 through :58 UTC and closes after :00', () => {
  assert.equal(isTradeWindow(Date.UTC(2026, 11, 16, 14, 52, 59)), false);
  assert.equal(isTradeWindow(Date.UTC(2026, 11, 16, 14, 53, 0)), true);
  assert.equal(isTradeWindow(Date.UTC(2026, 11, 16, 14, 55, 30)), true);
  assert.equal(isTradeWindow(Date.UTC(2026, 11, 16, 14, 58, 59)), true);
  assert.equal(isTradeWindow(Date.UTC(2026, 11, 16, 14, 59, 0)), false);
  assert.equal(clockPhaseOf(Date.UTC(2026, 11, 16, 14, 55, 0)), 'window');
  assert.equal(clockPhaseOf(Date.UTC(2026, 11, 16, 15, 0, 10)), 'settling');
  assert.equal(clockPhaseOf(Date.UTC(2026, 11, 16, 15, 1, 0)), 'waiting');
});

test('bot requires >=0.20% net after taker fees & spread, respects 1 trade/hour/token, and settles funding only >= :00', () => {
  const listings: DexListing[] = [
    // Long on Aster (receives 0.25% because rate is -0.0025), short on Hyperliquid (receives 0.25%) -> gross 0.50%
    makeListing({ dex: 'aster', base: 'PEPE', rawSymbol: '1000PEPEUSDT', multiplier: 1000, markPrice: 0.01, settlementRate: -0.0025 }),
    makeListing({ dex: 'hyperliquid', base: 'PEPE', rawSymbol: 'kPEPE', multiplier: 1000, markPrice: 0.01, settlementRate: 0.0025 }),
  ];
  const books: Record<string, OrderbookSnapshot> = {
    [bookKey('aster', '1000PEPEUSDT')]: makeBook('aster', '1000PEPEUSDT', 0.009998, 0.010002, 100_000_000),
    [bookKey('hyperliquid', 'kPEPE')]: makeBook('hyperliquid', 'kPEPE', 0.009998, 0.010002, 100_000_000),
  };

  const fees = { aster: 0.0004, hyperliquid: 0.00045, lighter: 0.00028 };
  const summary = matchAndScoreOpportunities(listings, books, fees, 1000, 2, ARB_MIN_NET_PROFIT_PCT);
  assert.equal(summary.opportunities.length, 1);
  const opp = summary.opportunities[0];
  assert.equal(opp.longListing.dex, 'aster');
  assert.equal(opp.shortListing.dex, 'hyperliquid');
  assert.equal(opp.verifiedBooks, true);
  assert.ok(Math.abs(opp.expectedNetCapitalPct - 0.25) < 1e-6, `expected net ~0.25%, got ${opp.expectedNetCapitalPct}`);
  assert.equal(opp.qualifies, true);

  // Blocked outside window
  const baseState = { ...createArbBotState(), enabled: true, balanceUsd: 2000 };
  assert.equal(canBotEnter(baseState, opp, BASE_HOUR + 50 * 60_000).ok, false);

  // Allowed inside :53-:58
  const inWindow = BASE_HOUR + 55 * 60_000;
  assert.equal(canBotEnter(baseState, opp, inWindow).ok, true);

  // Wide fresh book at execution causes rejection if net falls < 0.20%
  const wideBook = makeBook('hyperliquid', 'kPEPE', 0.0098, 0.0102, 100_000_000);
  const rejected = openArbPosition(baseState, opp, books[bookKey('aster', '1000PEPEUSDT')], wideBook, inWindow);
  assert.equal(rejected.position, null);

  // Clean execution succeeds & deducts capital
  const opened = openArbPosition(baseState, opp, books[bookKey('aster', '1000PEPEUSDT')], books[bookKey('hyperliquid', 'kPEPE')], inWindow);
  assert.ok(opened.position);
  assert.equal(opened.state.balanceUsd, 1000);
  assert.equal(opened.position.targetCloseAt, BASE_HOUR + HOUR_MS + 20_000);

  // Early close before :00 gives zero funding
  const early = closeArbPosition(opened.state, opened.position.id, 0.009998, 0.010002, 'manual', BASE_HOUR + 59 * 60_000);
  assert.ok(early.trade);
  assert.equal(early.trade.settledFunding, false);
  assert.equal(early.trade.fundingUsd, 0);

  // Even after closing, same token cannot be traded again within the same hour (:53-:58)
  assert.equal(canBotEnter(early.state, opp, BASE_HOUR + 59 * 60_000 - 120_000).ok, false);
  // Next hour window IS allowed
  assert.equal(canBotEnter(early.state, opp, BASE_HOUR + HOUR_MS + 55 * 60_000).ok, true);

  // Auto close at :00:20 credits funding and returns capital + netPnl
  const settled = closeArbPosition(opened.state, opened.position.id, 0.009998, 0.010002, 'auto', BASE_HOUR + HOUR_MS + 20_000);
  assert.ok(settled.trade);
  assert.equal(settled.trade.settledFunding, true);
  assert.ok(settled.trade.fundingUsd > 4.9);
  assert.ok(settled.trade.netPnlUsd > 2.4 && settled.trade.netPnlUsd < 2.6);
  assert.ok(Math.abs(settled.state.balanceUsd - (2000 + settled.trade.netPnlUsd)) < 1e-6);
});

test('normalizeArbBotState enforces minimum 0.20% profit floor', () => {
  const s = normalizeArbBotState({ version: 1, settings: { minNetProfitPct: 0.01 } });
  assert.equal(s.settings.minNetProfitPct, 0.2);
});
