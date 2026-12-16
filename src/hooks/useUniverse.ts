import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_MARKET, isExternalType, parseMarketId, type MarketInfo, type PremiumIndex, type Ticker24h } from '../lib/aster';
import {
  externalMeta, fetchDkkRate, getExternalCatalog, initialExternalTickers, pollExternal, setDkkRate,
} from '../lib/external';
import { useAster } from './useAster';

const isExternalId = (id: string) => isExternalType(parseMarketId(id).marketType);

/** Fælles nøgle for dubletter af samme aktiv. Tokeniserede aktier på Aster deler nøgle med den rigtige aktie. */
export function assetKeyOf(m: MarketInfo): string {
  if (m.assetKey) return m.assetKey;
  if (m.marketType === 'futures' || m.marketType === 'spot') {
    const base = m.base.toUpperCase();
    if (m.categories.includes('etf')) return `etf:${base}`;
    if (m.categories.includes('stock')) return `stock:${base}`;
    if (m.categories.includes('commodity')) return `commodity:${base}`;
    return `crypto:${base.replace(/^1000/, '')}`;
  }
  return `${m.marketType}:${m.base.toUpperCase()}`;
}

/**
 * Samler Aster-markeder (krypto + tokeniserede aktier) med eksterne aktier og valuta.
 * Vælger den mest likvide notering som primær for hvert aktiv, så watchlisten ikke fyldes af dubletter.
 */
export function useUniverse(selectedId: string, onTicks: (updates: Ticker24h[]) => void) {
  const catalog = useMemo(() => getExternalCatalog(), []);
  const asterSelected = isExternalId(selectedId) ? DEFAULT_MARKET.id : selectedId;
  const aster = useAster(asterSelected, onTicks);

  const [external, setExternal] = useState<Record<string, Ticker24h>>(() => initialExternalTickers(catalog));
  const [dkk, setDkk] = useState({ rate: externalMeta.usdDkk, date: externalMeta.usdDkkDate });
  const [extAt, setExtAt] = useState(0);
  const [extError, setExtError] = useState(false);
  const ticksRef = useRef(onTicks);
  ticksRef.current = onTicks;

  // Eksterne kurser: TradingView Scanner hvert 8. sekund. Ingen kilder til falske signaler ved fejl.
  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const updates = await pollExternal(catalog);
        if (disposed) return;
        setExtError(false);
        setExtAt(Date.now());
        if (updates.length) {
          setExternal(prev => {
            const next = { ...prev };
            for (const t of updates) next[t.id] = t;
            return next;
          });
          ticksRef.current(updates);
        }
      } catch {
        if (!disposed) setExtError(true);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 8000);
    const loadRate = async () => {
      const result = await fetchDkkRate();
      if (!disposed && result) {
        setDkk({ rate: result.rate, date: result.date });
        setDkkRate(result.rate);
      }
    };
    void loadRate();
    const rateTimer = window.setInterval(loadRate, 600_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.clearInterval(rateTimer);
    };
  }, [catalog]);

  const markets = useMemo(() => {
    const merged = [...aster.markets, ...catalog];
    return merged.map(m => (m.assetKey ? m : { ...m, assetKey: assetKeyOf(m) }));
  }, [aster.markets, catalog]);

  const marketMap = useMemo(() => new Map(markets.map(m => [m.id, m])), [markets]);
  const tickers = useMemo(() => ({ ...aster.tickers, ...external }), [aster.tickers, external]);

  // Primær notering pr. aktiv: højst 24-timers omsætning. Ved lige vilkår foretrækkes den eksterne børs for aktier.
  const { primaries, primaryByAsset } = useMemo(() => {
    const best = new Map<string, { m: MarketInfo; liq: number }>();
    for (const m of markets) {
      const liq = tickers[m.id]?.quoteVolume ?? 0;
      const key = m.assetKey ?? assetKeyOf(m);
      const cur = best.get(key);
      if (!cur) {
        best.set(key, { m, liq });
        continue;
      }
      const curLiq = cur.liq;
      const prefer =
        liq > curLiq ||
        (liq === curLiq &&
          ((m.marketType === 'stock' && m.provider === 'tv' && cur.m.provider !== 'tv') ||
            (m.provider === cur.m.provider && m.marketType === 'futures' && cur.m.marketType !== 'futures')));
      if (prefer) best.set(key, { m, liq });
    }
    const byAsset = new Map<string, string>();
    for (const [key, value] of best) byAsset.set(key, value.m.id);
    const list = Array.from(best.values()).map(v => v.m).sort((a, b) => (tickers[b.id]?.quoteVolume ?? 0) - (tickers[a.id]?.quoteVolume ?? 0));
    return { primaries: list, primaryByAsset: byAsset };
  }, [markets, tickers]);

  const fallback = marketMap.get(primaryByAsset.get('crypto:BTC') ?? '') ?? markets[0];
  const market = marketMap.get(selectedId) ?? fallback;
  const ticker = tickers[market.id];
  const premium: PremiumIndex | undefined = market.marketType === 'futures' ? aster.funding[market.symbol] : undefined;
  const openInterestUsd = market.marketType === 'futures' ? aster.openInterestUsd : null;

  return {
    markets, marketMap, primaries, primaryByAsset, market, ticker, tickers,
    premium, funding: aster.funding, fundingAt: aster.fundingAt, openInterestUsd,
    stream: aster.stream, quotesAt: aster.quotesAt,
    dkk, extAt, extError, externalMeta,
  };
}
