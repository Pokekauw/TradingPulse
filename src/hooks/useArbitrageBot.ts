import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARB_MIN_NET_PROFIT_PCT,
  ARB_MIN_TRADE_USD,
  ARB_SCAN_INTERVAL_MS,
  DEX_META,
  appendArbLog,
  bookKey,
  canBotEnter,
  closeArbPosition,
  createArbBotState,
  hourBucketOf,
  isTradeWindow,
  matchAndScoreOpportunities,
  normalizeArbBotState,
  openArbPosition,
  type ArbBotSettings,
  type ArbBotState,
  type ArbDex,
  type ArbOpportunity,
  type ArbPosition,
  type DexListing,
  type DexStatus,
  type OrderbookSnapshot,
} from '../lib/arbitrage';
import { fetchAllDexListings, fetchDexOrderbook } from '../lib/arbitrageApi';
import { walk } from '../lib/paper';
import { readSaved, save } from '../lib/storage';

const BOOK_TTL_MS = 15_000;
const GUEST_SETTINGS_KEY = 'tradepulse-arb-settings-v1';

const idleStatuses = (): Record<ArbDex, DexStatus> => ({
  aster: { dex: 'aster', state: 'idle', count: 0, latencyMs: null, updatedAt: null, error: null },
  lighter: { dex: 'lighter', state: 'idle', count: 0, latencyMs: null, updatedAt: null, error: null },
  hyperliquid: { dex: 'hyperliquid', state: 'idle', count: 0, latencyMs: null, updatedAt: null, error: null },
});

const storageKeyFor = (userId: string, season: string) => `tradepulse-arb-bot-v1:${userId}:${season}`;

async function fetchBooksLimited(
  targets: Array<{ dex: ArbDex; rawSymbol: string; marketId?: number }>,
  cache: Record<string, OrderbookSnapshot>,
  forceFresh: boolean,
  concurrency = 2,
): Promise<Record<string, OrderbookSnapshot>> {
  const now = Date.now();
  const seen = new Set<string>();
  const queue: typeof targets = [];
  for (const t of targets) {
    const key = bookKey(t.dex, t.rawSymbol);
    if (seen.has(key)) continue;
    seen.add(key);
    const cached = cache[key];
    if (!forceFresh && cached && now - cached.fetchedAt < BOOK_TTL_MS) continue;
    queue.push(t);
  }
  if (queue.length === 0) return {};

  const out: Record<string, OrderbookSnapshot> = {};
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const target = queue[cursor++];
      try {
        const snap = await fetchDexOrderbook(target);
        out[bookKey(target.dex, target.rawSymbol)] = snap;
      } catch {
        /* Manglende ordrebog afviser blot automatisk trade for den token. */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  return out;
}

interface Options {
  userId: string | null;
  season: string;
  scannerActive: boolean;
  leagueTransfer: (delta: number, note: string) => { ok: boolean; error?: string };
  notify: (title: string, message: string) => void;
}

export function useArbitrageBot({ userId, season, scannerActive, leagueTransfer, notify }: Options) {
  const activeKey = userId ? storageKeyFor(userId, season) : null;
  const keyRef = useRef<string | null>(activeKey);

  const [state, setState] = useState<ArbBotState>(() => {
    if (activeKey) return normalizeArbBotState(readSaved<unknown>(activeKey, null));
    const guest = createArbBotState();
    const saved = readSaved<Partial<ArbBotSettings> | null>(GUEST_SETTINGS_KEY, null);
    if (saved) return normalizeArbBotState({ ...guest, settings: { ...guest.settings, ...saved } });
    return guest;
  });
  const stateRef = useRef(state);
  stateRef.current = state;

  const commit = useCallback((next: ArbBotState) => {
    stateRef.current = next;
    setState(next);
    if (keyRef.current) save(keyRef.current, next);
    else save(GUEST_SETTINGS_KEY, next.settings);
  }, []);

  // Skift bot-state ved login/logout eller månedsskifte i ligaen.
  useEffect(() => {
    if (activeKey === keyRef.current) return;
    keyRef.current = activeKey;
    if (activeKey) {
      const loaded = normalizeArbBotState(readSaved<unknown>(activeKey, null));
      stateRef.current = loaded;
      setState(loaded);
    } else {
      const guest = createArbBotState();
      const saved = readSaved<Partial<ArbBotSettings> | null>(GUEST_SETTINGS_KEY, null);
      const next = saved ? normalizeArbBotState({ ...guest, settings: { ...guest.settings, ...saved } }) : guest;
      stateRef.current = next;
      setState(next);
    }
  }, [activeKey]);

  const [listings, setListings] = useState<DexListing[]>([]);
  const [statuses, setStatuses] = useState<Record<ArbDex, DexStatus>>(idleStatuses);
  const [books, setBooks] = useState<Record<string, OrderbookSnapshot>>({});
  const booksRef = useRef(books);
  booksRef.current = books;
  const listingsRef = useRef(listings);
  listingsRef.current = listings;

  const [scanning, setScanning] = useState(false);
  const [inspectingBase, setInspectingBase] = useState<string | null>(null);
  const [closingIds, setClosingIds] = useState<Set<string>>(() => new Set());
  const [lastScanAt, setLastScanAt] = useState(0);
  const scanningRef = useRef(false);
  const lastScanRef = useRef(0);
  const closingRef = useRef(new Set<string>());
  const transferRef = useRef(leagueTransfer);
  transferRef.current = leagueTransfer;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const executeClose = useCallback(async (pos: ArbPosition, reason: 'auto' | 'manual') => {
    if (closingRef.current.has(pos.id)) return;
    closingRef.current.add(pos.id);
    setClosingIds(new Set(closingRef.current));
    try {
      const [longBook, shortBook] = await Promise.all([
        fetchDexOrderbook({ dex: pos.longDex, rawSymbol: pos.longRawSymbol, marketId: pos.longMarketId }).catch(() => null),
        fetchDexOrderbook({ dex: pos.shortDex, rawSymbol: pos.shortRawSymbol, marketId: pos.shortMarketId }).catch(() => null),
      ]);

      let longExit = Number.NaN;
      let shortExit = Number.NaN;
      if (longBook && longBook.bids.length > 0) {
        const w = walk(longBook.bids, { qty: pos.longQty });
        longExit = Number.isFinite(w.avg) ? w.avg : longBook.bids[0].price;
      }
      if (shortBook && shortBook.asks.length > 0) {
        const w = walk(shortBook.asks, { qty: pos.shortQty });
        shortExit = Number.isFinite(w.avg) ? w.avg : shortBook.asks[0].price;
      }

      if (!Number.isFinite(longExit) || !Number.isFinite(shortExit)) {
        const attempts = pos.closeAttempts + 1;
        if (reason === 'auto' && attempts < 10) {
          const cur = stateRef.current;
          commit({
            ...cur,
            positions: cur.positions.map(p => (p.id === pos.id ? { ...p, closeAttempts: attempts } : p)),
            log: appendArbLog(cur.log, 'warn', `Kunne ikke hente lukke-ordrebog for ${pos.base} (forsøg ${attempts}/10) — prøver igen.`),
          });
          return;
        }
        // Fallback til seneste markpris ved manuel lukning eller efter 10 mislykkede forsøg.
        const longMark = listingsRef.current.find(l => l.dex === pos.longDex && l.rawSymbol === pos.longRawSymbol)?.markPrice ?? pos.longEntry;
        const shortMark = listingsRef.current.find(l => l.dex === pos.shortDex && l.rawSymbol === pos.shortRawSymbol)?.markPrice ?? pos.shortEntry;
        if (!Number.isFinite(longExit)) longExit = longMark;
        if (!Number.isFinite(shortExit)) shortExit = shortMark;
      }

      const now = Date.now();
      const res = closeArbPosition(stateRef.current, pos.id, longExit, shortExit, reason, now);
      if (res.trade) {
        commit(res.state);
        const sign = res.trade.netPnlUsd >= 0 ? '+' : '−';
        notifyRef.current(
          `Arbitrage lukket: ${res.trade.base}`,
          `Netto ${sign}${Math.abs(res.trade.netPnlUsd).toFixed(2)} USD (${sign}${Math.abs(res.trade.roiPct).toFixed(2)}%) · funding ${res.trade.fundingUsd >= 0 ? '+' : '−'}${Math.abs(res.trade.fundingUsd).toFixed(2)} USD.`,
        );
      }
    } finally {
      closingRef.current.delete(pos.id);
      setClosingIds(new Set(closingRef.current));
    }
  }, [commit]);

  const runScan = useCallback(async (opts?: { forceBooks?: boolean; allowTrade?: boolean; silentLog?: boolean }) => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    setStatuses(prev => ({
      aster: { ...prev.aster, state: 'loading' },
      lighter: { ...prev.lighter, state: 'loading' },
      hyperliquid: { ...prev.hyperliquid, state: 'loading' },
    }));

    try {
      const { listings: nextListings, statuses: nextStatuses } = await fetchAllDexListings();
      const now = Date.now();
      listingsRef.current = nextListings;
      setListings(nextListings);
      setStatuses(nextStatuses);
      lastScanRef.current = now;
      setLastScanAt(now);

      const onlineCount = Object.values(nextStatuses).filter(s => s.state === 'ok').length;
      if (onlineCount < 2) {
        if (keyRef.current && stateRef.current.enabled) {
          commit({
            ...stateRef.current,
            log: appendArbLog(stateRef.current.log, 'warn', `Scan: kun ${onlineCount}/3 DEX'er svarede — kræver mindst 2 for arbitrage.`, now),
          });
        }
        return;
      }

      const st = stateRef.current;
      const inWindow = isTradeWindow(now);
      const effectiveCapital = st.balanceUsd >= ARB_MIN_TRADE_USD
        ? Math.min(st.balanceUsd, st.settings.maxPerTradeUsd)
        : st.settings.maxPerTradeUsd;
      const prelim = matchAndScoreOpportunities(
        nextListings,
        booksRef.current,
        st.settings.fees,
        effectiveCapital,
        st.settings.leverage,
        st.settings.minNetProfitPct,
      );

      // Hent L2-ordrebøger for top-kandidaterne (respekterer Lighters 60 req/min rate limit).
      const maxDeep = inWindow && st.enabled ? 10 : 6;
      const deepTargets: Array<{ dex: ArbDex; rawSymbol: string; marketId?: number }> = [];
      for (const opp of prelim.opportunities) {
        if (deepTargets.length >= maxDeep * 2) break;
        const worthChecking = inWindow
          ? opp.grossNextHour * 100 >= opp.totalFeesRate * 100 + 0.08
          : true;
        if (!worthChecking && deepTargets.length >= 6) continue;
        deepTargets.push(
          { dex: opp.longListing.dex, rawSymbol: opp.longListing.rawSymbol, marketId: opp.longListing.marketId },
          { dex: opp.shortListing.dex, rawSymbol: opp.shortListing.rawSymbol, marketId: opp.shortListing.marketId },
        );
      }

      const freshBooks = await fetchBooksLimited(deepTargets, booksRef.current, Boolean(opts?.forceBooks || (inWindow && st.enabled)), 2);
      const mergedBooks = { ...booksRef.current, ...freshBooks };
      booksRef.current = mergedBooks;
      setBooks(mergedBooks);

      const scored = matchAndScoreOpportunities(
        nextListings,
        mergedBooks,
        st.settings.fees,
        effectiveCapital,
        st.settings.leverage,
        st.settings.minNetProfitPct,
      );

      // Evaluér og udfør automatiske handler KUN hvis botten er aktiv, brugeren er logget ind, og kl. er :53–:58 UTC.
      if (opts?.allowTrade && keyRef.current && stateRef.current.enabled) {
        let cur = stateRef.current;
        const best = scored.opportunities[0];
        if (!opts.silentLog) {
          const bestText = best
            ? ` Bedst: ${best.base} (${best.expectedNetCapitalPct >= 0 ? '+' : '−'}${Math.abs(best.expectedNetCapitalPct).toFixed(2)}%, ${best.verifiedBooks ? 'L2' : 'est.'}).`
            : '';
          cur = {
            ...cur,
            lastWindowScanHour: inWindow ? hourBucketOf(now) : cur.lastWindowScanHour,
            log: appendArbLog(
              cur.log,
              'scan',
              `Scan (${inWindow ? 'vindue :53–:58' : 'overvågning'}): ${scored.matchedTokens} tokens (${scored.count3} på 3/3 · ${scored.count2} på 2/3).${bestText}`,
              now,
            ),
          };
          commit(cur);
        }

        if (inWindow) {
          const threshold = Math.max(ARB_MIN_NET_PROFIT_PCT, cur.settings.minNetProfitPct);
          const qualifying = scored.opportunities.filter(o => o.expectedNetCapitalPct >= threshold);
          if (qualifying.length === 0 && best && best.expectedNetCapitalPct > 0) {
            cur = {
              ...stateRef.current,
              log: appendArbLog(
                stateRef.current.log,
                'info',
                `Ingen trade i dette vindue — bedste kandidat ${best.base} er +${best.expectedNetCapitalPct.toFixed(2)}% (krav: ≥${threshold.toFixed(2)}%).`,
                Date.now(),
              ),
            };
            commit(cur);
          }

          for (const opp of qualifying) {
            cur = stateRef.current;
            const check = canBotEnter(cur, opp, Date.now());
            if (!check.ok) {
              if (check.reason && !check.reason.includes('fri bot-saldo')) {
                commit({ ...cur, log: appendArbLog(cur.log, 'info', `Spring over ${opp.base}: ${check.reason}`) });
              }
              continue;
            }
            // Genhenter friske L2-ordrebøger lige før indgang.
            const [longBook, shortBook] = await Promise.all([
              fetchDexOrderbook({ dex: opp.longListing.dex, rawSymbol: opp.longListing.rawSymbol, marketId: opp.longListing.marketId }).catch(() => null),
              fetchDexOrderbook({ dex: opp.shortListing.dex, rawSymbol: opp.shortListing.rawSymbol, marketId: opp.shortListing.marketId }).catch(() => null),
            ]);
            if (!longBook || !shortBook) {
              commit({ ...stateRef.current, log: appendArbLog(stateRef.current.log, 'warn', `Afbrød ${opp.base}: ordrebog kunne ikke genbekræftes.`) });
              continue;
            }
            const opened = openArbPosition(stateRef.current, opp, longBook, shortBook, Date.now());
            if (opened.position) {
              commit(opened.state);
              notifyRef.current(
                `Arbitrage åbnet: ${opened.position.base}`,
                `LONG ${DEX_META[opened.position.longDex].name} / SHORT ${DEX_META[opened.position.shortDex].name} · ${opened.position.capitalUsd.toFixed(0)} USD · forv. +${opened.position.expectedNetPct.toFixed(2)}%`,
              );
            } else if (opened.error) {
              commit({ ...stateRef.current, log: appendArbLog(stateRef.current.log, 'info', `Afvist ${opp.base}: ${opened.error}`) });
            }
          }
        }
      }
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }, [commit]);

  const inspectOpportunity = useCallback(async (opp: ArbOpportunity) => {
    setInspectingBase(opp.base);
    try {
      const fresh = await fetchBooksLimited(
        [
          { dex: opp.longListing.dex, rawSymbol: opp.longListing.rawSymbol, marketId: opp.longListing.marketId },
          { dex: opp.shortListing.dex, rawSymbol: opp.shortListing.rawSymbol, marketId: opp.shortListing.marketId },
        ],
        booksRef.current,
        true,
        2,
      );
      if (Object.keys(fresh).length > 0) {
        const merged = { ...booksRef.current, ...fresh };
        booksRef.current = merged;
        setBooks(merged);
      }
    } finally {
      setInspectingBase(null);
    }
  }, []);

  // Automatisk opstarts-scan når brugeren åbner en af funding/arbitrage-fanerne første gang.
  useEffect(() => {
    if (scannerActive && lastScanRef.current === 0 && !scanningRef.current) {
      void runScan({ allowTrade: stateRef.current.enabled, silentLog: !stateRef.current.enabled });
    }
  }, [scannerActive, runScan]);

  // 10-sekunders scheduler: lukker positioner kl. :00:20 og scanner hvert 5. min (samt ved indgang i :53–:58).
  useEffect(() => {
    const active = scannerActive || state.enabled || state.positions.length > 0;
    if (!active) return;

    const tick = () => {
      const now = Date.now();
      const cur = stateRef.current;

      // 1) Luk positioner hurtigst muligt efter kl. hel (:00:20 UTC).
      for (const pos of cur.positions) {
        if (now >= pos.targetCloseAt) {
          void executeClose(pos, 'auto');
        }
      }

      // 2) Scan hvert 5. minut + straks når handelsvinduet :53–:58 starter for denne time.
      const duePeriodic = lastScanRef.current > 0 && now - lastScanRef.current >= ARB_SCAN_INTERVAL_MS;
      const dueWindow = cur.enabled && !!keyRef.current && isTradeWindow(now) && cur.lastWindowScanHour !== hourBucketOf(now);
      if ((duePeriodic || dueWindow) && !scanningRef.current) {
        void runScan({ allowTrade: cur.enabled && !!keyRef.current, forceBooks: dueWindow });
      }
    };

    tick();
    const timer = window.setInterval(tick, 10_000);
    return () => window.clearInterval(timer);
  }, [scannerActive, state.enabled, state.positions.length, runScan, executeClose]);

  const deposit = useCallback((amountUsd: number): { ok: boolean; error?: string } => {
    if (!keyRef.current) return { ok: false, error: 'Log ind for at overføre Liga-paperpenge.' };
    const clean = Math.round(amountUsd * 100) / 100;
    if (!Number.isFinite(clean) || clean <= 0) return { ok: false, error: 'Indtast et beløb over 0 USD.' };
    const res = transferRef.current(-clean, `Overført til FR Arbitrage-bot: −${clean.toFixed(2)} USD`);
    if (!res.ok) return res;
    const cur = stateRef.current;
    commit({
      ...cur,
      balanceUsd: cur.balanceUsd + clean,
      totalDepositedUsd: cur.totalDepositedUsd + clean,
      log: appendArbLog(cur.log, 'info', `Indsat fra Liga-konto: +${clean.toFixed(2)} USD.`),
    });
    return { ok: true };
  }, [commit]);

  const withdraw = useCallback((amountUsd: number): { ok: boolean; error?: string } => {
    if (!keyRef.current) return { ok: false, error: 'Log ind først.' };
    const clean = Math.round(amountUsd * 100) / 100;
    const cur = stateRef.current;
    if (!Number.isFinite(clean) || clean <= 0) return { ok: false, error: 'Indtast et beløb over 0 USD.' };
    if (clean > cur.balanceUsd + 1e-6) {
      return { ok: false, error: `Kun ${cur.balanceUsd.toFixed(2)} USD er fri i botten (låste positioner skal lukkes først).` };
    }
    const actual = Math.min(clean, cur.balanceUsd);
    const res = transferRef.current(actual, `Hævet fra FR Arbitrage-bot: +${actual.toFixed(2)} USD`);
    if (!res.ok) return res;
    commit({
      ...cur,
      balanceUsd: Math.max(0, cur.balanceUsd - actual),
      totalWithdrawnUsd: cur.totalWithdrawnUsd + actual,
      log: appendArbLog(cur.log, 'info', `Hævet til Liga-konto: −${actual.toFixed(2)} USD.`),
    });
    return { ok: true };
  }, [commit]);

  const toggleEnabled = useCallback(() => {
    if (!keyRef.current) return;
    const cur = stateRef.current;
    const next = !cur.enabled;
    commit({
      ...cur,
      enabled: next,
      log: appendArbLog(cur.log, 'info', next ? 'Arbitrage-bot startet. Scanner hvert 5. min og handler :53–:58 UTC.' : 'Arbitrage-bot stoppet.'),
    });
    if (next && !scanningRef.current) {
      void runScan({ allowTrade: true });
    }
  }, [commit, runScan]);

  const updateSettings = useCallback((patch: Partial<ArbBotSettings>) => {
    const cur = stateRef.current;
    const merged: ArbBotSettings = {
      ...cur.settings,
      ...patch,
      minNetProfitPct: Math.max(ARB_MIN_NET_PROFIT_PCT, patch.minNetProfitPct ?? cur.settings.minNetProfitPct),
      fees: patch.fees ? { ...cur.settings.fees, ...patch.fees } : cur.settings.fees,
    };
    commit({ ...cur, settings: merged });
  }, [commit]);

  const manualClose = useCallback((posId: string) => {
    const pos = stateRef.current.positions.find(p => p.id === posId);
    if (pos) void executeClose(pos, 'manual');
  }, [executeClose]);

  const clearLog = useCallback(() => {
    commit({ ...stateRef.current, log: [] });
  }, [commit]);

  const summary = useMemo(
    () => matchAndScoreOpportunities(
      listings,
      books,
      state.settings.fees,
      state.settings.maxPerTradeUsd,
      state.settings.leverage,
      state.settings.minNetProfitPct,
    ),
    [listings, books, state.settings],
  );

  const { lockedUsd, unrealizedUsd, equityUsd, stats } = useMemo(() => {
    let locked = 0;
    let unreal = 0;
    const now = Date.now();
    for (const p of state.positions) {
      locked += p.capitalUsd;
      const lMark = listings.find(l => l.dex === p.longDex && l.rawSymbol === p.longRawSymbol)?.markPrice ?? p.longEntry;
      const sMark = listings.find(l => l.dex === p.shortDex && l.rawSymbol === p.shortRawSymbol)?.markPrice ?? p.shortEntry;
      const settled = now >= (p.hourBucket + 1) * 3_600_000;
      const funding = settled ? (-p.longPayoutRate * p.longNotional + p.shortPayoutRate * p.shortNotional) : 0;
      unreal += (lMark - p.longEntry) * p.longQty + (p.shortEntry - sMark) * p.shortQty + funding - p.longEntryFee - p.shortEntryFee;
    }
    const count = state.trades.length;
    const wins = state.trades.filter(t => t.netPnlUsd > 0).length;
    const netPnl = state.trades.reduce((s, t) => s + t.netPnlUsd, 0);
    const totalFunding = state.trades.reduce((s, t) => s + t.fundingUsd, 0);
    const totalFees = state.trades.reduce((s, t) => s + t.feesUsd, 0);
    const totalPricePnl = state.trades.reduce((s, t) => s + t.longPricePnl + t.shortPricePnl, 0);
    return {
      lockedUsd: locked,
      unrealizedUsd: unreal,
      equityUsd: state.balanceUsd + locked + unreal,
      stats: {
        count,
        wins,
        winRate: count ? (wins / count) * 100 : 0,
        netPnl,
        totalFunding,
        totalFees,
        totalPricePnl,
      },
    };
  }, [state.balanceUsd, state.positions, state.trades, listings]);

  const nextScanAt = lastScanAt > 0 ? lastScanAt + ARB_SCAN_INTERVAL_MS : 0;

  return {
    loggedIn: !!userId,
    state,
    listings,
    statuses,
    books,
    summary,
    scanning,
    inspectingBase,
    closingIds,
    lastScanAt,
    nextScanAt,
    lockedUsd,
    unrealizedUsd,
    equityUsd,
    stats,
    runScan,
    inspectOpportunity,
    deposit,
    withdraw,
    toggleEnabled,
    updateSettings,
    manualClose,
    clearLog,
  };
}

export type ArbitrageBotApi = ReturnType<typeof useArbitrageBot>;
