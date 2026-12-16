import assert from 'node:assert/strict';
import test from 'node:test';
import type { Kline } from '../src/lib/aster';
import { PINE_EXAMPLES, pineToChart, runPine } from '../src/lib/pine';

const candles: Kline[] = Array.from({ length: 180 }, (_, i) => {
  const base = 100 + Math.sin(i / 9) * 8 + Math.sin(i / 31) * 4 + i * 0.05;
  const close = base + Math.sin(i * 1.7) * 0.4;
  return {
    time: 1_700_000_000 + i * 900, open: base, high: Math.max(base, close) + 0.6, low: Math.min(base, close) - 0.6,
    close, volume: 100 + ((i * 37) % 50), quoteVolume: 0, takerBuyVolume: 0, takerBuyQuoteVolume: 0,
  };
});

test('all built-in examples run without errors', () => {
  for (const ex of PINE_EXAMPLES) {
    const out = runPine(ex.source, candles);
    assert.equal(out.error, null, `${ex.name}: ${out.error}`);
    assert.equal(out.kind, ex.group === 'Strategi' ? 'strategy' : 'indicator');
    assert.ok(out.plots.length + out.trades.length + out.markers.length > 0, `${ex.name} gav intet output`);
    if (out.kind === 'strategy') {
      assert.ok(out.stats !== null);
      assert.ok(out.stats!.trades > 0, `${ex.name} gav ingen handler`);
    }
  }
});

test('RSI example is placed in its own pane and bounded 0-100', () => {
  const ex = PINE_EXAMPLES.find(e => e.id === 'rsi')!;
  const out = runPine(ex.source, candles);
  assert.equal(out.overlay, false);
  assert.equal(out.plots.length, 1);
  assert.ok(out.lines.length === 3);
  const values = out.plots[0].values.filter(Number.isFinite);
  assert.ok(values.length > 100);
  assert.ok(values.every(v => v >= 0 && v <= 100));
  const chart = pineToChart(out, candles, 'x')!;
  assert.equal(chart.overlays.length, 0);
  assert.equal(chart.panes.length, 1);
  assert.equal(chart.panes[0].levels.length, 3);
});

test('overlay indicator renders as overlays; markers follow strategy entries', () => {
  const ema = runPine(PINE_EXAMPLES.find(e => e.id === 'ema')!.source, candles);
  const chart = pineToChart(ema, candles, 'x')!;
  assert.equal(chart.overlays.length, 2);
  assert.equal(chart.panes.length, 0);
  const strat = runPine(PINE_EXAMPLES.find(e => e.id === 'ema-strategy')!.source, candles);
  assert.ok(strat.markers.length > 0);
  assert.ok(new Set(strat.markers.map(m => m.side)).size >= 1);
  assert.ok(strat.trades.every(t => t.entryTime >= candles[0].time && Number.isFinite(t.pnlPct)));
});

test('unsupported constructs and unknown identifiers give readable errors', () => {
  const loop = runPine('//@version=5\nindicator("x")\nif close > open\n    x = 1\nplot(close)', candles);
  assert.match(loop.error ?? '', /ikke understøttet/);
  const unknown = runPine('indicator("x")\nplot(magic)', candles);
  assert.match(unknown.error ?? '', /Ukendt navn/);
  const syntax = runPine('indicator("x"\nplot(close)', candles);
  assert.ok(syntax.error);
  const empty = runPine('', candles);
  assert.ok(empty.error);
});

test('a long entry fires at the next bar open and stop/limit use high/low', () => {
  const source = `//@version=5
strategy("test", overlay=true)
r = ta.rsi(close, 3)
up = ta.crossover(r, 40)
strategy.entry("L", strategy.long, when=up)
strategy.exit("X", "L", stop=close * 0.9, limit=close * 1.05)
plot(r, title="r")`;
  const out = runPine(source, candles);
  assert.equal(out.error, null);
  assert.ok(out.stats && out.stats.trades > 0);
  for (const t of out.trades) {
    const entryIdx = candles.findIndex(c => c.time === t.entryTime);
    assert.ok(entryIdx >= 0);
    assert.equal(t.entry, candles[entryIdx].open);
  }
});

test('live state exposes open position and exit levels before the forced end-of-test close', () => {
  const hold = `//@version=5
strategy("Hold", overlay=true)
strategy.entry("L", strategy.long, when=bar_index == 0)
atr = ta.atr(14)
strategy.exit("X", "L", stop=close - atr * 2)`;
  const out = runPine(hold, candles);
  assert.equal(out.error, null);
  assert.equal(out.live?.side, 'long');
  assert.equal(out.live?.entry, candles[1].open);
  assert.equal(out.live?.entryTime, candles[1].time);
  assert.ok(typeof out.live?.stop === 'number' && out.live.stop < candles[candles.length - 1].close);
  // statistikken afslutter positionen ved sidste lukkekurs, men live-tilstanden gør ikke
  assert.equal(out.trades.at(-1)?.reason, 'slut');

  const flip = `//@version=5
strategy("Flip", overlay=true)
dir = bar_index % 2 == 0 ? strategy.long : strategy.short
strategy.entry("X", dir)`;
  const f = runPine(flip, candles);
  assert.equal(f.error, null);
  assert.ok(f.live?.side === 'long' || f.live?.side === 'short');
  assert.ok(f.live?.pendingEntry === 'long' || f.live?.pendingEntry === 'short');
});
