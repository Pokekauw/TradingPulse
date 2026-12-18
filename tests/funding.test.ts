import assert from 'node:assert/strict';
import test from 'node:test';
import { fundingDirection, fundingDirectionLabel, fundingHorizons } from '../src/lib/funding';

test('positive funding means longs pay shorts, negative means shorts pay longs', () => {
  assert.equal(fundingDirection(0.0001), 'long-pays');
  assert.equal(fundingDirection(-0.0001), 'short-pays');
  assert.equal(fundingDirection(0), 'neutral');
  assert.equal(fundingDirection(Number.NaN), 'neutral');
  assert.equal(fundingDirection(Number.POSITIVE_INFINITY), 'neutral');
});

test('direction labels explain who pays whom in Danish', () => {
  assert.equal(fundingDirectionLabel(0.0001), 'Long betaler short');
  assert.equal(fundingDirectionLabel(-0.0001), 'Short betaler long');
  assert.equal(fundingDirectionLabel(0), 'Ingen funding nu');
});

test('horizons accumulate over next FR, 1 day, 1 week, 1 month and APR', () => {
  const h = fundingHorizons(0.0001, 8);
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ≉ ${b}`);
  assert.equal(h.next, 0.0001);
  close(h.day, 0.0001 / 8 * 24);       // 3 afregninger pr. dag
  close(h.week, 0.0001 / 8 * 24 * 7);
  close(h.month, 0.0001 / 8 * 24 * 30);
  close(h.apr, 0.0001 / 8 * 24 * 365); // 10,95 %
});

test('a 4-hour interval accumulates faster than an 8-hour one', () => {
  const fast = fundingHorizons(0.0001, 4);
  const slow = fundingHorizons(0.0001, 8);
  assert.equal(fast.next, slow.next);
  assert.ok(Math.abs(fast.day - slow.day * 2) < 1e-12);
  assert.ok(Math.abs(fast.apr - slow.apr * 2) < 1e-12);
});

test('non-finite rate becomes zero and a broken interval falls back to 8 hours', () => {
  const zero = fundingHorizons(Number.NaN, 8);
  assert.deepEqual(zero, { next: 0, day: 0, week: 0, month: 0, apr: 0 });
  const fallback = fundingHorizons(0.0001, 0);
  const reference = fundingHorizons(0.0001, 8);
  assert.deepEqual(fallback, reference);
});
