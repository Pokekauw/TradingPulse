import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MARKET, fetchAllFunding, fetchAllMarkets, fetchAllTickers24h, fetchOpenInterest,
  subscribeAllTickers, subscribeMarkPrice, type PremiumIndex, type Ticker24h,
} from '../lib/aster';
import { initialFunding, initialMarkets, initialTickers } from '../lib/cache';
import snapshot from '../data/snapshot.json';
import { readSaved, save } from '../lib/storage';

const fundingKey = 'tradepulse-funding';
const products = ['futures', 'spot'] as const;

export function useAster(selected: string, onTicks: (ticks: Ticker24h[]) => void) {
  const [markets, setMarkets] = useState(initialMarkets);
  const [tickers, setTickers] = useState(initialTickers);
  const [fundingData, setFundingData] = useState(() => {
    const fallback = { at: snapshot.asOf, rates: initialFunding };
    const saved = readSaved(fundingKey, fallback);
    return saved?.at > snapshot.asOf && saved.rates?.BTCUSDT ? saved : fallback;
  });
  const [oi, setOi] = useState<{ id: string; value: number | null }>({ id: DEFAULT_MARKET.id, value: snapshot.btcOi });
  const [stream, setStream] = useState({ futures: false, spot: false });
  const [quotesAt, setQuotesAt] = useState({ futures: 0, spot: 0 });
  const callback = useRef(onTicks);
  callback.current = onTicks;

  const marketMap = useMemo(() => new Map(markets.map(m => [m.id, m])), [markets]);
  const market = marketMap.get(selected) ?? marketMap.get(DEFAULT_MARKET.id) ?? markets[0];
  const premium = market.marketType === 'futures' ? fundingData.rates[market.symbol] : undefined;
  const ticker = tickers[market.id];
  const reference = premium?.markPrice || ticker?.close;
  const openInterestUsd = reference && oi.id === market.id && oi.value !== null ? reference * oi.value : null;

  useEffect(() => {
    let canceled = false;
    const live: { futures: boolean; spot: boolean } = { futures: false, spot: false };
    let pending: Record<string, Ticker24h> = {};
    const receive = (updates: Ticker24h[]) => {
      for (const t of updates) pending[t.id] = t;
      callback.current(updates);
    };

    const sockets = products.map(type => subscribeAllTickers(type, receive, connected => {
      live[type] = connected;
      setStream({ ...live });
    }));
    const flush = window.setInterval(() => {
      if (!Object.keys(pending).length) return;
      const batch = pending;
      pending = {};
      setTickers(prev => ({ ...prev, ...batch }));
    }, 450);

    const loadMarkets = async () => {
      try {
        const list = await fetchAllMarkets();
        if (canceled) return;
        setMarkets(prev => products.flatMap(type => {
          const updated = list.filter(m => m.marketType === type);
          return updated.length ? updated : prev.filter(m => m.marketType === type);
        }));
      } catch { /* Preserve the last successful listings. */ }
    };

    const loadFunding = async () => {
      const rates = await fetchAllFunding();
      if (canceled || !rates.BTCUSDT?.fundingIntervalHours) return;
      const data = { at: Date.now(), rates };
      setFundingData(data);
      save(fundingKey, data);
    };

    // Snapshot on first load and REST fallback when WebSocket access is restricted.
    const refresh = async (initial = false) => {
      if (!initial && live.spot && live.futures) return;
      const snapshot = await fetchAllTickers24h();
      if (canceled) return;
      const isLiveType = (t: Ticker24h) => (t.marketType === 'spot' ? live.spot : live.futures);
      const updates = Object.values(snapshot).filter(t => initial || !isLiveType(t));
      const now = Date.now();
      const times: { futures?: number; spot?: number } = {};
      for (const t of updates) {
        if (t.marketType === 'spot') times.spot = now;
        else times.futures = now;
      }
      if (!updates.length) return;
      setQuotesAt(prev => ({ ...prev, ...times }));
      setTickers(prev => {
        const next = { ...prev };
        for (const t of updates) {
          if (!initial || !isLiveType(t) || prev[t.id] === initialTickers[t.id]) next[t.id] = t;
        }
        return next;
      });
      if (!initial) callback.current(updates);
    };
    const start = window.setTimeout(() => { void loadMarkets(); void loadFunding(); void refresh(true); }, 0);
    const listingsTimer = window.setInterval(loadMarkets, 900_000);
    const fundingTimer = window.setInterval(loadFunding, 60_000);
    const quotesTimer = window.setInterval(() => void refresh(), 20_000);
    return () => {
      canceled = true;
      sockets.forEach(close => close());
      window.clearTimeout(start);
      for (const timer of [listingsTimer, fundingTimer, quotesTimer, flush]) window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (market.marketType !== 'futures') return;
    const ac = new AbortController();
    const refresh = async () => {
      const value = await fetchOpenInterest(market.symbol, ac.signal);
      if (!ac.signal.aborted && value !== null) setOi({ id: market.id, value });
    };
    const start = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 20_000);
    const close = subscribeMarkPrice(market.symbol, data => {
      setFundingData(prev => {
        const current = prev.rates[market.symbol];
        const updated: PremiumIndex = { symbol: market.symbol, ...data, fundingIntervalHours: current?.fundingIntervalHours ?? 0 };
        return { ...prev, rates: { ...prev.rates, [market.symbol]: updated } };
      });
    });
    return () => {
      ac.abort();
      window.clearTimeout(start);
      window.clearInterval(timer);
      close();
    };
  }, [market]);

  return {
    markets, marketMap, market, premium, ticker, tickers, funding: fundingData.rates,
    fundingAt: fundingData.at, openInterestUsd, stream, quotesAt,
  };
}