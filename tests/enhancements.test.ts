import assert from 'node:assert/strict';
import test from 'node:test';
import * as paper from '../src/lib/paper';
import { alignSeriesToTimes, computeIndicators, inferPanePrecision, INDICATOR_DEFAULTS } from '../src/lib/technicals';
import type { Kline } from '../src/lib/aster';

const mkt: paper.PaperMarket = {
  id: 'futures:BTCUSDT',
  symbol: 'BTCUSDT',
  marketType: 'futures',
  base: 'BTC',
  quote: 'USDT',
  decimals: 1,
  maintMarginPercent: 0.4,
};

const deep: paper.Depth = {
  time: 0,
  asks: [{ price: 100, qty: 10_000 }],
  bids: [{ price: 99.9, qty: 10_000 }],
};

test('overlaysFor emits labeled hlines only — never a long/short position box when SL and TP are set', () => {
  const acc0 = paper.createAccount(10_000, 0);
  const res = paper.openMarket(
    acc0,
    { market: mkt, side: 'long', kind: 'market', margin: 1000, leverage: 10, sl: 95, tp: 112 },
    deep,
    null,
    {},
    null,
    1000,
  );
  assert.equal(res.error, undefined);
  const overlays = paper.overlaysFor(res.account, mkt.id);
  assert.equal(overlays.some(d => d.type === 'long' || d.type === 'short'), false);
  assert.ok(overlays.every(d => d.type === 'hline'));
  const labels = overlays.map(d => d.text ?? '');
  assert.ok(labels.some(l => l.includes('LONG')));
  assert.ok(labels.some(l => l === 'TP'));
  assert.ok(labels.some(l => l === 'SL'));
  assert.ok(overlays.find(d => d.text === 'TP')?.dashed === true);
});

test('transferWallet respects locked margin and parseOptionalPrice handles Danish commas', () => {
  assert.deepEqual(paper.parseOptionalPrice(''), { valid: true, value: null });
  assert.deepEqual(paper.parseOptionalPrice(' 123,45 '), { valid: true, value: 123.45 });
  assert.equal(paper.parseOptionalPrice('-5').valid, false);
  assert.equal(paper.parseOptionalPrice('abc').valid, false);

  const acc0 = paper.createAccount(1_000, 0);
  const opened = paper.openMarket(acc0, { market: mkt, side: 'long', kind: 'market', margin: 600, leverage: 5 }, deep, null, {}, null, 1000);
  const marks = { [mkt.id]: 100 };
  // Cannot withdraw more than free margin (~400 minus fees)
  const tooMuch = paper.transferWallet(opened.account, marks, -500, 'test', 2000);
  assert.equal(tooMuch.ok, false);
  // Valid withdrawal succeeds
  const okOut = paper.transferWallet(opened.account, marks, -200, 'til bot', 2000);
  assert.equal(okOut.ok, true);
  assert.ok(Math.abs(okOut.account.wallet - (opened.account.wallet - 200)) < 1e-9);
  // Deposit succeeds
  const okIn = paper.transferWallet(okOut.account, marks, 250, 'fra bot', 3000);
  assert.equal(okIn.ok, true);
  assert.ok(Math.abs(okIn.account.wallet - (okOut.account.wallet + 250)) < 1e-9);
});

test('alignSeriesToTimes produces 1:1 candle-aligned output with whitespace for gaps & warmup', () => {
  const times = [100, 200, 300, 400, 500];
  const aligned = alignSeriesToTimes(times, [
    { time: 300, value: 55.2 },
    { time: 400, value: Number.NaN },
    { time: 500, value: 61.8, color: '#23cfa1' },
  ]);
  assert.equal(aligned.length, 5);
  assert.deepEqual(aligned.map(p => p.time), times);
  assert.equal('value' in aligned[0], false);
  assert.equal('value' in aligned[1], false);
  assert.equal(aligned[2].value, 55.2);
  assert.equal('value' in aligned[3], false);
  assert.equal(aligned[4].value, 61.8);
  assert.equal(aligned[4].color, '#23cfa1');
});

test('inferPanePrecision scales for tiny values and computeIndicators marks taker as volume & centers MCB MFI', () => {
  const candles: Kline[] = Array.from({ length: 120 }, (_, i) => {
    const base = 100 + Math.sin(i / 6) * 5;
    return {
      time: 1_700_000_000 + i * 300,
      open: base,
      high: base + 1.5,
      low: base - 1.5,
      close: base + (i % 2 === 0 ? 0.8 : -0.4),
      volume: 1000 + i * 10,
      takerBuyVolume: 600 + i * 5,
    };
  });
  const res = computeIndicators(candles, { ...INDICATOR_DEFAULTS, taker: true, mcb: true, rsi: true });
  const taker = res.panes.find(p => p.key === 'taker');
  assert.equal(taker?.format, 'volume');
  const rsiPane = res.panes.find(p => p.key === 'rsi');
  assert.ok(rsiPane && inferPanePrecision(rsiPane) <= 2);
  const mcbPane = res.panes.find(p => p.key === 'mcb');
  const mfiSeries = mcbPane?.series.find(s => s.label === 'MFI');
  assert.ok(mfiSeries && mfiSeries.data.every(d => d.value >= -50 && d.value <= 50));

  const tinyPane = {
    key: 'macd',
    title: 'MACD',
    legend: '',
    series: [{ kind: 'line' as const, color: '#fff', data: [{ time: 1, value: 0.000012 }, { time: 2, value: -0.000034 }] }],
  };
  assert.ok(inferPanePrecision(tinyPane) >= 6);
});
