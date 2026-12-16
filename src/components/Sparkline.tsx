import { useEffect, useId, useState } from 'react';
import { fetchKlines, type MarketInfo } from '../lib/aster';
import { cachedBars } from '../lib/cache';
import { getExternalBars } from '../lib/external';

const cache = new Map<string, { until: number; values: number[] }>();
const lifetime = 15 * 60_000;

export default function Sparkline({ market, live, up }: { market: MarketInfo; live?: number; up: boolean }) {
  const { symbol, marketType, id, provider } = market;
  const external = provider === 'tv';
  const colorId = useId();
  const [values, setValues] = useState<number[]>(() => {
    if (external) return getExternalBars(market, '1d').slice(-48).map(c => c.close);
    return cache.get(id)?.values ?? cachedBars[`${id}:15m`]?.slice(-96).filter((_, i) => i % 2 === 1).map(c => c.close) ?? [];
  });

  useEffect(() => {
    if (external) {
      setValues(getExternalBars(market, '1d').slice(-48).map(c => c.close));
      return;
    }
    const ac = new AbortController();
    const refresh = async () => {
      if ((cache.get(id)?.until ?? 0) > Date.now()) return;
      try {
        const history = await fetchKlines(marketType, symbol, '30m', 48, ac.signal);
        if (ac.signal.aborted) return;
        const next = history.map(c => c.close);
        cache.set(id, { until: Date.now() + lifetime, values: next });
        setValues(next);
      } catch {
        /* Behold kendte Aster-candles. */
      }
    };
    const start = window.setTimeout(refresh, 450);
    const timer = window.setInterval(refresh, lifetime + 4000);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      ac.abort();
    };
  }, [id, marketType, symbol, external, market]);

  if (values.length < 2) return <span className="sparkline" />;
  const prices = live ? [...values.slice(0, -1), live] : values;
  const min = Math.min(...prices);
  const range = Math.max(...prices) - min;
  const path = prices.map((p, index) => {
    const y = range ? 25 - 22 * (p - min) / range : 14;
    return `${index ? 'L' : 'M'}${(index / (prices.length - 1) * 74).toFixed(1)} ${y.toFixed(1)}`;
  }).join('');
  return (
    <svg aria-hidden="true" className={`sparkline ${up ? 'text-positive' : 'text-negative'}`} viewBox="0 0 74 30" preserveAspectRatio="none">
      <defs>
        <linearGradient id={colorId} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity="0.23" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path}L74 30H0Z`} fill={`url(#${colorId})`} />
      <path d={path} stroke="currentColor" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.35" fill="none" />
    </svg>
  );
}
