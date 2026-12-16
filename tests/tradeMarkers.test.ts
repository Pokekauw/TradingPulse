import assert from 'node:assert/strict';
import test from 'node:test';
import * as paper from '../src/lib/paper';
import { markersFor } from '../src/lib/tradeMarkers';

const mkt = (over: Partial<paper.PaperMarket> = {}): paper.PaperMarket => ({
  id: 'futures:BTCUSDT', symbol: 'BTCUSDT', marketType: 'futures', base: 'BTC', quote: 'USDT', decimals: 1, ...over,
});
const askBook: paper.Depth = { time: 0, asks: [{ price: 100, qty: 500 }], bids: [{ price: 99, qty: 500 }] };
const bidBook: paper.Depth = { time: 0, asks: [{ price: 101, qty: 500 }], bids: [{ price: 100, qty: 500 }] };

test('open position becomes a single entry marker on its own market', () => {
  const opened = paper.openMarket(
    paper.createAccount(10_000),
    { market: mkt(), side: 'long', kind: 'market', margin: 100, leverage: 5 },
    askBook, null, {}, null, 1_700_000_000_000,
  );
  assert.equal(opened.preview.ok, true);
  const pos = opened.account.positions[0];

  const markers = markersFor(opened.account, 'futures:BTCUSDT');
  assert.equal(markers.length, 1);
  assert.equal(markers[0].kind, 'entry');
  assert.equal(markers[0].side, 'long');
  assert.equal(markers[0].time, Math.floor(pos.openedAt / 1000));
  assert.equal(markers[0].price, pos.entry);

  assert.deepEqual(markersFor(opened.account, 'futures:ETHUSDT'), []);
});

test('closed short trade gets an entry and an exit marker', () => {
  const opened = paper.openMarket(
    paper.createAccount(10_000),
    { market: mkt(), side: 'short', kind: 'market', margin: 100, leverage: 5 },
    bidBook, null, {}, null, 1_700_000_000_000,
  );
  assert.equal(opened.preview.ok, true);
  const pos = opened.account.positions[0];
  const closed = paper.closePosition(opened.account, pos.id, askBook, null, 'manuel', 1_700_000_600_000);
  assert.equal(closed.trades.length, 1);

  const markers = markersFor(closed, 'futures:BTCUSDT');
  assert.equal(markers.length, 2);
  const [entry, exit] = markers;
  assert.equal(entry.kind, 'entry');
  assert.equal(entry.side, 'short');
  assert.equal(entry.price, pos.entry);
  assert.equal(exit.kind, 'exit');
  assert.equal(exit.side, 'short');
  assert.equal(exit.time, Math.floor(closed.trades[0].closedAt / 1000));
  assert.equal(exit.win, closed.trades[0].netPnl >= 0);
});
