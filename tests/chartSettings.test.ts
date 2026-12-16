import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CANDLE_COLORS, normalizeCandleColors } from '../src/lib/chartSettings';
import { createPositionDrawing, DEFAULT_POSITION_OPACITY, type CoordContext } from '../src/lib/drawings';

test('candle color preferences accept valid hex colors and fall back for malformed values', () => {
  assert.deepEqual(normalizeCandleColors({ up: '#12abef', down: '#abc' }), { up: '#12abef', down: '#abc' });
  assert.deepEqual(normalizeCandleColors({ up: 'red', down: 42 }), DEFAULT_CANDLE_COLORS);
  assert.deepEqual(normalizeCandleColors(null), DEFAULT_CANDLE_COLORS);
});

test('new long and short drawing boxes have an adjustable persisted fill opacity', () => {
  const ctx = {
    height: 100,
    intervalSec: 60,
    series: { coordinateToPrice: (y: number) => 200 - y },
  } as unknown as CoordContext;
  const entry = { time: 1_700_000_000, price: 100 };
  const long = createPositionDrawing('long', entry, ctx);
  const short = createPositionDrawing('short', entry, ctx);
  assert.equal(long.fillOpacity, DEFAULT_POSITION_OPACITY);
  assert.equal(short.fillOpacity, DEFAULT_POSITION_OPACITY);
  assert.equal(long.type, 'long');
  assert.equal(short.type, 'short');
});
