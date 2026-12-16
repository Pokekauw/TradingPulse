import assert from 'node:assert/strict';
import test from 'node:test';
import * as paper from '../src/lib/paper';
import { rsi } from '../src/lib/technicals';

const mkt = (over: Partial<paper.PaperMarket> = {}): paper.PaperMarket => ({
  id: 'futures:BTCUSDT', symbol: 'BTCUSDT', marketType: 'futures', base: 'BTC', quote: 'USDT', decimals: 1, maintMarginPercent: 0.4, ...over,
});

const book: paper.Depth = {
  time: 0,
  asks: [{ price: 100, qty: 50 }, { price: 101, qty: 100 }, { price: 102, qty: 100 }],
  bids: [{ price: 99.9, qty: 200 }, { price: 99, qty: 200 }],
};
const deepAsk: paper.Depth = { time: 0, asks: [{ price: 100, qty: 500 }], bids: [{ price: 99.9, qty: 500 }] };

test('walk fills level by level and reports the average price', () => {
  const small = paper.walk(book.asks, { quote: 1000 });
  assert.equal(small.levels, 1);
  assert.equal(small.avg, 100);
  const big = paper.walk(book.asks, { quote: 10_000 });
  assert.equal(big.levels, 2);
  assert.ok(big.avg > 100 && big.avg < 101);
  assert.ok(Math.abs(big.quote - 10_000) < 1e-9);
  const empty = paper.walk([], { quote: 100 });
  assert.equal(empty.fraction, 0);
});

test('isolated liquidation price follows the maintenance margin formula', () => {
  assert.ok(Math.abs(paper.liquidationPrice('long', 100, 10, 0.005) - 90.5) < 1e-9);
  assert.ok(Math.abs(paper.liquidationPrice('short', 100, 10, 0.005) - 109.5) < 1e-9);
});

test('100x is allowed where maintenance margin permits it, and blocked where it would liquidate on entry', () => {
  const acc = paper.createAccount(10_000, 0);
  const input = (m: paper.PaperMarket, leverage: number): paper.OrderInput => ({ market: m, side: 'long', kind: 'market', margin: 100, leverage });
  const alt = paper.previewOpen(acc, input(mkt({ maintMarginPercent: 0.4 }), 100), deepAsk, null, {});
  assert.equal(alt.ok, true);
  assert.ok(alt.liq !== null && alt.entry !== null && alt.liq < alt.entry);
  const blocked = paper.previewOpen(acc, input(mkt({ maintMarginPercent: 2.5 }), 100), deepAsk, null, {});
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors.join(' '), /likvideret/);
  assert.equal(paper.previewOpen(acc, input(mkt({ maintMarginPercent: 0.4 }), 101), deepAsk, null, {}).ok, false);
  assert.equal(paper.previewOpen(acc, input(mkt({ maintMarginPercent: 0.4 }), 0), deepAsk, null, {}).ok, false);
});

test('a round trip leaves the wallet equal to start capital plus the net PnL', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const input: paper.OrderInput = { market: mkt(), side: 'long', kind: 'market', margin: 1000, leverage: 10 };
  const opened = paper.openMarket(acc0, input, book, null, {}, null, 1000);
  assert.equal(opened.preview.ok, true);
  const pos = opened.account.positions[0];
  assert.ok(Math.abs(pos.notional - 10_000) < 1e-6);
  const exitBook: paper.Depth = { time: 2000, asks: [], bids: [{ price: 99.9, qty: 500 }] };
  const closed = paper.closePosition(opened.account, pos.id, exitBook, null, 'manuel', 2000);
  const trade = closed.trades[0];
  assert.equal(closed.positions.length, 0);
  assert.ok(Math.abs(closed.wallet - (10_000 + trade.netPnl)) < 1e-6);
  assert.ok(trade.netPnl < 0);
});

test('stop-loss is requested from the bid once, then marked as closing', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const opened = paper.openMarket(acc0, {
    market: mkt(), side: 'long', kind: 'market', margin: 100, leverage: 5, sl: 99, tp: 105,
  }, deepAsk, null, {}, null, 1000).account;
  const quotes = { 'futures:BTCUSDT': { bid: 98.9, ask: 99.1, time: 1500 } };
  const first = paper.tick(opened, quotes, { 'futures:BTCUSDT': 99 }, () => undefined, 1500);
  assert.deepEqual(first.requests, [{ id: opened.positions[0].id, reason: 'stop-loss' }]);
  assert.equal(first.account.positions[0].closing, 'stop-loss');
  const second = paper.tick(first.account, quotes, { 'futures:BTCUSDT': 99 }, () => undefined, 1600);
  assert.equal(second.requests.length, 0);
});

test('open-position SL/TP edits validate direction and liquidation, and can clear either level', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const opened = paper.openMarket(acc0, {
    market: mkt(), side: 'long', kind: 'market', margin: 100, leverage: 5,
  }, deepAsk, null, {}, null, 1000).account;
  const position = opened.positions[0];

  assert.equal(paper.validateStops(position, 90, 110), null);
  assert.match(paper.validateStops(position, 101, 110) ?? '', /tabende side/);
  assert.match(paper.validateStops(position, 90, 100) ?? '', /vindende side/);
  assert.match(paper.validateStops(position, (position.liq ?? 0) - 0.01, 110) ?? '', /likvideringsprisen/);
  assert.match(paper.validateStops(position, Number.NaN, 110) ?? '', /pris over 0/);

  const updated = paper.updateStops(opened, position.id, 90, 110);
  assert.equal(updated.positions[0].sl, 90);
  assert.equal(updated.positions[0].tp, 110);
  assert.equal(paper.updateStops(updated, position.id, null, 110).positions[0].sl, null);
  assert.equal(paper.updateStops(opened, position.id, 101, 110), opened);

  const shortAccount = paper.openMarket(acc0, {
    market: mkt(), side: 'short', kind: 'market', margin: 100, leverage: 5,
  }, deepAsk, null, {}, null, 1000).account;
  const short = shortAccount.positions[0];
  assert.equal(paper.validateStops(short, 105, 90), null);
  assert.match(paper.validateStops(short, (short.liq ?? 0) + 0.01, 90) ?? '', /likvideringsprisen/);
});

test('limit orders reserve margin and fill only once the ask trades through the limit', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const placed = paper.openLimit(acc0, {
    market: mkt(), side: 'long', kind: 'limit', margin: 500, leverage: 4, limit: 98,
  }, { bid: 99, ask: 100, time: 0 }, {}, 0).account;
  assert.equal(placed.orders.length, 1);
  assert.equal(paper.freeFunds(placed, { 'futures:BTCUSDT': 99 }), 9_500);
  const waiting = paper.tick(placed, { 'futures:BTCUSDT': { bid: 97, ask: 98.5, time: 1 } }, {}, () => undefined, 1);
  assert.equal(waiting.account.orders.length, 1);
  const filled = paper.tick(placed, { 'futures:BTCUSDT': { bid: 97, ask: 97.9, time: 1 } }, { 'futures:BTCUSDT': 97.5 }, () => undefined, 1).account;
  assert.equal(filled.orders.length, 0);
  assert.equal(filled.positions[0].entry, 98);
  assert.ok(Math.abs(filled.wallet - (10_000 - filled.positions[0].entryFee)) < 1e-9);
});

test('positive funding is paid by longs at the settlement time', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const f: paper.FundingInfo = { rate: 0.0001, nextFundingTime: 5000, intervalHours: 8 };
  const opened = paper.openMarket(acc0, {
    market: mkt(), side: 'long', kind: 'market', margin: 100, leverage: 10,
  }, deepAsk, null, {}, f, 1000).account;
  const qty = opened.positions[0].qty;
  const after = paper.tick(opened, {}, { 'futures:BTCUSDT': 100 }, () => f, 5000).account;
  const expected = -0.0001 * qty * 100;
  assert.ok(Math.abs(after.positions[0].funding - expected) < 1e-9);
  assert.ok(Math.abs(after.wallet - (opened.wallet + expected)) < 1e-9);
});

test('liquidation closes the position and loses the isolated margin', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const opened = paper.openMarket(acc0, {
    market: mkt(), side: 'long', kind: 'market', margin: 100, leverage: 50,
  }, deepAsk, null, {}, null, 1000).account;
  const liq = opened.positions[0].liq;
  assert.ok(liq !== null);
  const res = paper.tick(opened, {}, { 'futures:BTCUSDT': (liq as number) - 0.01 }, () => undefined, 2000).account;
  assert.equal(res.positions.length, 0);
  assert.equal(res.trades[0].reason, 'likvideret');
  assert.ok(Math.abs(res.wallet - (10_000 - opened.positions[0].entryFee - 100)) < 1e-9);
});

test('spot is buy-only and always 1x without liquidation', () => {
  const acc0 = paper.createAccount(1000, 0);
  const spot = mkt({ id: 'spot:BTCUSDT', marketType: 'spot', maintMarginPercent: undefined });
  assert.equal(paper.previewOpen(acc0, { market: spot, side: 'short', kind: 'market', margin: 100, leverage: 1 }, book, null, {}).ok, false);
  const buy = paper.previewOpen(acc0, { market: spot, side: 'long', kind: 'market', margin: 100, leverage: 50 }, book, null, {});
  assert.equal(buy.ok, true);
  assert.equal(buy.leverage, 1);
  assert.equal(buy.liq, null);
});

test('statistics reflect wins, losses and fees', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const opened = paper.openMarket(acc0, { market: mkt(), side: 'long', kind: 'market', margin: 100, leverage: 5 }, deepAsk, null, {}, null, 1).account;
  const closed = paper.closePosition(opened, opened.positions[0].id, { time: 2, asks: [], bids: [{ price: 110, qty: 1000 }] }, null, 'manuel', 2);
  const stats = paper.statsOf(closed.trades);
  assert.equal(stats.count, 1);
  assert.equal(stats.wins, 1);
  assert.ok(stats.fees > 0);
});

test('RSI rises to 100 in a straight move and has no value during warmup', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + i);
  const r = rsi(closes, 14);
  assert.ok(Number.isNaN(r[13]));
  assert.equal(r[29], 100);
});
