import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchKlinePages } from '../src/lib/aster';

test('replay history pages backwards and stops when the source runs out', async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  // Syntetisk Aster-svar: 1500 barer pr. side, startende ved et fast tidspunkt.
  const base = 1_700_000_000_000;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const end = /endTime=(\d+)/.exec(url);
    const lastOpen = end ? Number(end[1]) + 1000 : base + 1500 * 300_000 * 3;
    const bars = Array.from({ length: 1500 }, (_, i) => {
      const open = lastOpen - (1500 - i) * 300_000;
      return [open, '100', '101', '99', '100.5', '10', open + 299_999, '1000', 0, '5', '500', '0'];
    });
    return new Response(JSON.stringify(bars.map(b => b.map(v => String(v)))), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const one = await fetchKlinePages('futures', 'BTCUSDT', '5m', 1);
    assert.equal(one.length, 1500);
    assert.equal(calls.length, 1);
    const merged = await fetchKlinePages('futures', 'BTCUSDT', '5m', 2, undefined, one[0].time * 1000 - 1);
    assert.equal(merged.length, 3000);
    assert.equal(new Set(merged.map(c => c.time)).size, 3000);
    assert.ok(merged[0].time < one[0].time);
    assert.ok(merged[merged.length - 1].time <= one[0].time);
    // Sorteret stigende
    for (let i = 1; i < merged.length; i++) assert.ok(merged[i].time > merged[i - 1].time);
  } finally {
    globalThis.fetch = original;
  }
});

test('an empty or too-short page ends paging without inventing data', async () => {
  const original = globalThis.fetch;
  let count = 0;
  globalThis.fetch = (async () => {
    count++;
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    assert.deepEqual(await fetchKlinePages('futures', 'BTCUSDT', '5m', 4), []);
    assert.equal(count, 1);
  } finally {
    globalThis.fetch = original;
  }
});
