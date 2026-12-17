import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchDepth, isExternalType, parseMarketId, subscribeBookTicker, type MarketInfo, type PremiumIndex } from '../lib/aster';
import { subscribeExternalQuote } from '../lib/external';
import * as paper from '../lib/paper';
import { readSaved, save } from '../lib/storage';

const DEFAULT_KEY = 'tradepulse-paper-v2';

export interface PaperConfig {
  storageKey?: string;
  startCapital?: number | (() => number);
}

/** Kobler et Aster-marked til paper-motorens format. Eksterne aktier/valuta handles 1x som spot. */
export function toPaperMarket(m: MarketInfo): paper.PaperMarket {
  const leveraged = m.marketType === 'futures';
  return {
    id: m.id,
    symbol: m.symbol,
    marketType: leveraged ? 'futures' : 'spot',
    base: m.base,
    quote: leveraged ? m.quote : m.quote,
    decimals: m.decimals,
    maintMarginPercent: leveraged ? m.maintMarginPercent : undefined,
  };
}

const midOf = (q?: paper.Quote) => (q ? (q.bid + q.ask) / 2 : Number.NaN);

function sameMarks(a: Record<string, number>, b: Record<string, number>) {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every(k => a[k] === b[k]);
}

function syntheticDepth(q: paper.Quote): paper.Depth {
  return {
    time: q.time,
    bids: [{ price: q.bid, qty: 1e9 }],
    asks: [{ price: q.ask, qty: 1e9 }],
  };
}

function capitalOf(config?: PaperConfig): number {
  const c = config?.startCapital;
  if (typeof c === 'function') return c();
  if (typeof c === 'number' && c > 0) return c;
  return paper.DEFAULT_START;
}

function loadSavedAccount(storageKey: string): paper.Account | null {
  const raw = readSaved<unknown>(storageKey, null);
  if (!raw || typeof raw !== 'object') return null;
  // Ligakontoen gemmes også indpakket som { userId, season, account, ... } under samme nøgle.
  return paper.normalize(raw) ?? paper.normalize((raw as { account?: unknown }).account);
}

/**
 * Paper-kontoen. Markedsordrer fyldes mod Asters ordrebog (eller syntetisk top-of-book for
 * eksterne instrumenter). Stop, take-profit og likvidering overvåges løbende, og funding
 * betales på de rigtige afregningstidspunkter.
 */
export function usePaper(
  market: MarketInfo,
  markPrice: number | undefined,
  funding: Record<string, PremiumIndex>,
  active: boolean,
  config?: PaperConfig,
) {
  const storageKey = config?.storageKey ?? DEFAULT_KEY;
  const keyRef = useRef(storageKey);
  const [account, setAccount] = useState<paper.Account>(
    () => loadSavedAccount(storageKey) ?? paper.createAccount(capitalOf(config)),
  );
  const accRef = useRef(account);
  const quotesRef = useRef<Record<string, paper.Quote>>({});
  const marketRef = useRef(market);
  const markRef = useRef(markPrice);
  const fundingRef = useRef(funding);
  marketRef.current = market;
  markRef.current = markPrice;
  fundingRef.current = funding;

  const [marks, setMarks] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<paper.Quote | null>(null);
  const [book, setBook] = useState<{ depth: paper.Depth | null; at: number }>({ depth: null, at: 0 });
  const subs = useRef(new Map<string, () => void>());

  const commit = useCallback((next: paper.Account) => {
    if (next === accRef.current) return;
    accRef.current = next;
    setAccount(next);
    save(keyRef.current, next);
  }, []);

  // Skift mellem øvekonto og ligakonto (eller ny sæson): hent den gemte konto eller opret en ny.
  useEffect(() => {
    if (storageKey === keyRef.current) return;
    keyRef.current = storageKey;
    const saved = loadSavedAccount(storageKey);
    const next = saved ?? paper.createAccount(capitalOf(config));
    accRef.current = next;
    setAccount(next);
    save(storageKey, next);
    // config.startCapital læses kun ved oprettelse af en ny konto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const fundingOf = useCallback((symbol: string): paper.FundingInfo | undefined => {
    const f = fundingRef.current[symbol];
    if (!f) return undefined;
    return { rate: f.lastFundingRate, nextFundingTime: f.nextFundingTime, intervalHours: f.fundingIntervalHours || 8 };
  }, []);

  const fundingFor = useCallback((id: string, symbol: string): paper.FundingInfo | null => {
    if (isExternalType(parseMarketId(id).marketType)) return null;
    return fundingOf(symbol) ?? null;
  }, [fundingOf]);

  const computeMarks = useCallback((acc: paper.Account) => {
    const out: Record<string, number> = {};
    const ids = new Set([...acc.positions.map(p => p.marketId), ...acc.orders.map(o => o.marketId)]);
    for (const id of ids) {
      const value = id === marketRef.current.id && markRef.current ? markRef.current : midOf(quotesRef.current[id]);
      if (Number.isFinite(value)) out[id] = value;
    }
    return out;
  }, []);

  const settle = useCallback(async (id: string, reason: paper.CloseReason) => {
    const pos = accRef.current.positions.find(p => p.id === id);
    if (!pos) return;
    let depth: paper.Depth | null = null;
    if (isExternalType(parseMarketId(pos.marketId).marketType)) {
      const q = quotesRef.current[pos.marketId];
      depth = q ? syntheticDepth(q) : null;
    } else {
      try {
        depth = await fetchDepth(pos.marketType, pos.symbol, 1000);
      } catch {
        depth = null;
      }
    }
    const q = quotesRef.current[pos.marketId] ?? null;
    commit(paper.closePosition(accRef.current, id, depth, q, reason, Date.now()));
  }, [commit]);

  const idKey = useMemo(
    () => Array.from(new Set([market.id, ...account.positions.map(p => p.marketId), ...account.orders.map(o => o.marketId)])).sort().join('|'),
    [market.id, account],
  );

  // Live bid/ask: Aster bookTicker for krypto, eksterne scanner-kurser for aktier og valuta.
  useEffect(() => {
    const map = subs.current;
    const wanted = idKey.split('|');
    for (const id of wanted) {
      if (map.has(id)) continue;
      const { marketType, symbol } = parseMarketId(id);
      const handler = (q: paper.Quote) => {
        quotesRef.current[id] = q;
      };
      map.set(id, isExternalType(marketType)
        ? subscribeExternalQuote(id, q => handler({ bid: q.bid, ask: q.ask, time: q.time }))
        : subscribeBookTicker(marketType, symbol, handler));
    }
    for (const [id, close] of Array.from(map.entries())) {
      if (!wanted.includes(id)) {
        close();
        map.delete(id);
        delete quotesRef.current[id];
      }
    }
  }, [idKey]);

  useEffect(() => () => {
    for (const close of subs.current.values()) close();
    subs.current.clear();
  }, []);

  // Motor: fire gange i sekundet, uanset om panelet er åbent.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      const acc = accRef.current;
      const m = computeMarks(acc);
      const res = paper.tick(acc, quotesRef.current, m, fundingOf, now);
      if (res.account !== acc) commit(res.account);
      for (const r of res.requests) void settle(r.id, r.reason);
      const q = quotesRef.current[marketRef.current.id] ?? null;
      setQuote(prev => (prev && q && prev.bid === q.bid && prev.ask === q.ask ? prev : q));
      setMarks(prev => (sameMarks(prev, m) ? prev : m));
    }, 250);
    return () => window.clearInterval(timer);
  }, [commit, computeMarks, fundingOf, settle]);

  // Dybde til forhåndsvisning og markedsfyldning. Opdateres hvert andet sekund, når panelet er åbent.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const external = isExternalType(market.marketType);
    const load = async () => {
      if (external) {
        const q = quotesRef.current[market.id];
        setBook(prev => (prev.depth && prev.depth.bids[0]?.price === q?.bid && prev.depth.asks[0]?.price === q?.ask ? prev : { depth: q ? syntheticDepth(q) : null, at: q ? Date.now() : 0 }));
        return;
      }
      try {
        const depth = await fetchDepth(market.marketType, market.symbol, 1000);
        if (!cancelled) setBook({ depth, at: Date.now() });
      } catch {
        /* Behold den sidste ordrebog. */
      }
    };
    void load();
    const timer = window.setInterval(load, external ? 1000 : 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, market.id, market.marketType, market.symbol]);

  const placeMarket = useCallback(async (input: paper.OrderInput): Promise<string | null> => {
    const pm = toPaperMarket(input.market as MarketInfo);
    const marketId = pm.id;
    const external = isExternalType(parseMarketId(marketId).marketType);
    let depth: paper.Depth | null = null;
    if (external) {
      const q = quotesRef.current[marketId];
      depth = q ? syntheticDepth(q) : null;
    } else {
      try {
        depth = await fetchDepth(pm.marketType, pm.symbol, 1000);
      } catch {
        depth = null;
      }
    }
    const acc = accRef.current;
    const res = paper.openMarket(
      acc, { ...input, market: pm }, depth, quotesRef.current[marketId] ?? null, computeMarks(acc),
      fundingFor(marketId, pm.symbol), Date.now(),
    );
    commit(res.account);
    return res.preview.ok ? null : res.preview.errors.join(' ') || 'Ordren kunne ikke udføres';
  }, [commit, computeMarks, fundingFor]);

  const placeLimit = useCallback(async (input: paper.OrderInput): Promise<string | null> => {
    const pm = toPaperMarket(input.market as MarketInfo);
    const acc = accRef.current;
    const res = paper.openLimit(acc, { ...input, market: pm }, quotesRef.current[pm.id] ?? null, computeMarks(acc), Date.now());
    commit(res.account);
    return res.preview.ok ? null : res.preview.errors.join(' ') || 'Limitordren kunne ikke oprettes';
  }, [commit, computeMarks]);

  const closeManual = useCallback((id: string) => {
    commit(paper.markClosing(accRef.current, id, 'manuel'));
    void settle(id, 'manuel');
  }, [commit, settle]);

  const getAccount = useCallback(() => accRef.current, []);

  const updateStops = useCallback((id: string, sl: number | null, tp: number | null) => {
    commit(paper.updateStops(accRef.current, id, sl, tp));
  }, [commit]);

  const cancelOrderById = useCallback((id: string) => {
    commit(paper.cancelOrder(accRef.current, id));
  }, [commit]);

  const resetAccount = useCallback((startCapital: number) => {
    commit(paper.createAccount(startCapital));
  }, [commit]);

  const setFees = useCallback((taker: number, maker: number) => {
    commit(paper.setFees(accRef.current, taker, maker));
  }, [commit]);

  const transfer = useCallback((delta: number, note: string): { ok: boolean; error?: string } => {
    const acc = accRef.current;
    const res = paper.transferWallet(acc, computeMarks(acc), delta, note, Date.now());
    if (res.ok) commit(res.account);
    return { ok: res.ok, error: res.error };
  }, [commit, computeMarks]);

  const overlays = useMemo(() => paper.overlaysFor(account, market.id), [account, market.id]);

  return {
    account,
    marks,
    quote,
    book,
    free: paper.freeFunds(account, marks),
    equity: paper.equity(account, marks),
    overlays,
    placeMarket,
    placeLimit,
    closeManual,
    getAccount,
    updateStops,
    cancelOrder: cancelOrderById,
    resetAccount,
    setFees,
    transfer,
  };
}
