import { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpDown, ArrowUpWideNarrow, CandlestickChart, RefreshCw, Search, TrendingDown, TrendingUp } from 'lucide-react';
import type { MarketInfo, PremiumIndex, Ticker24h } from '../lib/aster';
import { DEX_META, type ArbDex, type DexListing } from '../lib/arbitrage';
import { formatCompact, formatCountdown, formatFunding, formatPrice, formatPriceSmart } from '../lib/format';
import { cn } from '../utils/cn';
import FundingHover from './FundingHover';
import Token from './Token';

interface Props {
  markets: MarketInfo[];
  tickers: Record<string, Ticker24h>;
  funding: Record<string, PremiumIndex>;
  fundingAt: number;
  dexListings: DexListing[];
  scanning: boolean;
  now: number;
  onRefresh: () => void;
  onSelectMarket: (marketId: string) => void;
}

type ViewMode = 'split' | 'abs' | 'pos' | 'neg';
type Horizon = 'raw' | '1h' | '4h' | '8h' | '24h' | 'apr';
type VenueFilter = 'all' | ArbDex;
type SortCol = 'abs' | 'base' | 'rate' | 'interval' | 'apr' | 'mark' | 'vol';

interface FundingRow {
  key: string;
  base: string;
  rawSymbol: string;
  dex: ArbDex;
  settlementRate: number;
  hourlyRate: number;
  intervalHours: number;
  aprPct: number;
  nextFundingTime: number;
  markPrice: number;
  changePct: number | null;
  volume24hUsd: number;
  asterMarketId: string | null;
}

const HORIZONS: { id: Horizon; label: string }[] = [
  { id: '1h', label: '1t' },
  { id: '8h', label: '8t' },
  { id: '24h', label: '24t' },
  { id: 'raw', label: 'Rå' },
  { id: 'apr', label: 'APR' },
];

function displayRate(row: FundingRow, horizon: Horizon): number {
  switch (horizon) {
    case 'raw': return row.settlementRate;
    case '1h': return row.hourlyRate;
    case '4h': return row.hourlyRate * 4;
    case '8h': return row.hourlyRate * 8;
    case '24h': return row.hourlyRate * 24;
    case 'apr': return row.hourlyRate * 24 * 365;
  }
}

function fmtRate(rate: number, horizon: Horizon): string {
  if (!Number.isFinite(rate)) return '-';
  if (horizon === 'apr') {
    const pct = rate * 100;
    const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
    return `${sign}${formatPrice(Math.abs(pct), Math.abs(pct) >= 100 ? 0 : 1)}%`;
  }
  return formatFunding(rate);
}

const rateTone = (r: number) => (r > 0 ? 'text-positive' : r < 0 ? 'text-negative' : 'text-muted');

export default function FundingOverview({
  markets, tickers, funding, fundingAt, dexListings, scanning, now, onRefresh, onSelectMarket,
}: Props) {
  const [view, setView] = useState<ViewMode>('split');
  const [horizon, setHorizon] = useState<Horizon>('8h');
  const [venue, setVenue] = useState<VenueFilter>('all');
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState<SortCol>('abs');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const selectView = (next: ViewMode) => {
    setView(next);
    if (next === 'abs') { setSortCol('abs'); setSortDir('desc'); }
    else if (next === 'pos') { setSortCol('rate'); setSortDir('desc'); }
    else if (next === 'neg') { setSortCol('rate'); setSortDir('asc'); }
  };

  const asterByBase = useMemo(() => {
    const map = new Map<string, MarketInfo>();
    for (const m of markets) {
      if (m.marketType !== 'futures' || m.quote !== 'USDT') continue;
      const clean = m.base.replace(/^1000+/, '').toUpperCase();
      if (!map.has(clean)) map.set(clean, m);
    }
    return map;
  }, [markets]);

  const rows = useMemo<FundingRow[]>(() => {
    const out: FundingRow[] = [];
    const seenAster = new Set<string>();

    // Brug friske multi-DEX data (Aster, Lighter, Hyperliquid) når scanneren har hentet dem.
    for (const l of dexListings) {
      const asterM = l.dex === 'aster'
        ? markets.find(m => m.id === l.asterMarketId) ?? asterByBase.get(l.base)
        : asterByBase.get(l.base);
      const tick = l.dex === 'aster' && l.asterMarketId ? tickers[l.asterMarketId] : undefined;
      if (l.dex === 'aster') seenAster.add(l.rawSymbol);
      out.push({
        key: `${l.dex}:${l.rawSymbol}`,
        base: l.base,
        rawSymbol: l.rawSymbol,
        dex: l.dex,
        settlementRate: l.settlementRate,
        hourlyRate: l.hourlyRate,
        intervalHours: l.intervalHours,
        aprPct: l.hourlyRate * 24 * 365 * 100,
        nextFundingTime: l.nextFundingTime,
        markPrice: l.markPrice,
        changePct: tick?.priceChangePercent ?? null,
        volume24hUsd: l.volume24hUsd || tick?.quoteVolume || 0,
        asterMarketId: l.dex === 'aster' ? (l.asterMarketId ?? asterM?.id ?? null) : (asterM?.id ?? null),
      });
    }

    // Fald øjeblikkeligt tilbage til appens Aster funding-map så fanen aldrig er tom ved åbning.
    for (const [sym, p] of Object.entries(funding)) {
      if (seenAster.has(sym) || !Number.isFinite(p.lastFundingRate)) continue;
      if (!sym.endsWith('USDT')) continue;
      const id = `futures:${sym}`;
      const m = markets.find(x => x.id === id);
      const tick = tickers[id];
      const base = (m?.base ?? sym.slice(0, -4)).replace(/^1000+/, '').toUpperCase();
      const intervalHours = p.fundingIntervalHours > 0 ? p.fundingIntervalHours : 8;
      const hourlyRate = p.lastFundingRate / intervalHours;
      out.push({
        key: `aster:${sym}`,
        base,
        rawSymbol: sym,
        dex: 'aster',
        settlementRate: p.lastFundingRate,
        hourlyRate,
        intervalHours,
        aprPct: hourlyRate * 24 * 365 * 100,
        nextFundingTime: p.nextFundingTime,
        markPrice: p.markPrice || tick?.close || 0,
        changePct: tick?.priceChangePercent ?? null,
        volume24hUsd: tick?.quoteVolume ?? 0,
        asterMarketId: m ? m.id : id,
      });
    }
    return out;
  }, [dexListings, funding, markets, tickers, asterByBase]);

  const hasMultiDex = useMemo(() => rows.some(r => r.dex !== 'aster'), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return rows.filter(r => {
      if (venue !== 'all' && r.dex !== venue) return false;
      if (q && !r.base.includes(q) && !r.rawSymbol.toUpperCase().includes(q)) return false;
      return true;
    });
  }, [rows, venue, query]);

  const summary = useMemo(() => {
    if (!filtered.length) return null;
    let highest = filtered[0];
    let lowest = filtered[0];
    let sum = 0;
    let pos = 0;
    let neg = 0;
    for (const r of filtered) {
      const v = displayRate(r, horizon);
      if (v > displayRate(highest, horizon)) highest = r;
      if (v < displayRate(lowest, horizon)) lowest = r;
      sum += v;
      if (v > 0) pos++;
      else if (v < 0) neg++;
    }
    return { highest, lowest, avg: sum / filtered.length, pos, neg, total: filtered.length };
  }, [filtered, horizon]);

  const topPositive = useMemo(
    () => [...filtered].sort((a, b) => displayRate(b, horizon) - displayRate(a, horizon)).slice(0, 60),
    [filtered, horizon],
  );
  const topNegative = useMemo(
    () => [...filtered].sort((a, b) => displayRate(a, horizon) - displayRate(b, horizon)).slice(0, 60),
    [filtered, horizon],
  );

  const sortedAll = useMemo(() => {
    const list = [...filtered];
    return list.sort((a, b) => {
      const mul = sortDir === 'desc' ? -1 : 1;
      switch (sortCol) {
        case 'abs': return mul * (Math.abs(displayRate(a, horizon)) - Math.abs(displayRate(b, horizon)));
        case 'base': return mul * a.base.localeCompare(b.base);
        case 'interval': return mul * (a.intervalHours - b.intervalHours);
        case 'apr': return mul * (a.aprPct - b.aprPct);
        case 'mark': return mul * (a.markPrice - b.markPrice);
        case 'vol': return mul * (a.volume24hUsd - b.volume24hUsd);
        default: return mul * (displayRate(a, horizon) - displayRate(b, horizon));
      }
    }).slice(0, 180);
  }, [filtered, horizon, sortCol, sortDir]);

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    else { setSortCol(col); setSortDir('desc'); }
  };

  const stale = !hasMultiDex && now - fundingAt > 180_000;
  const maxAbs = useMemo(() => {
    if (!summary) return 0.001;
    return Math.max(Math.abs(displayRate(summary.highest, horizon)), Math.abs(displayRate(summary.lowest, horizon)), 0.0001);
  }, [summary, horizon]);

  return (
    <div className="fr-pane">
      <div className="fr-toolbar">
        <div className="fr-controls">
          <div className="scope-switch" role="group" aria-label="Visning og sortering">
            <button type="button" className={cn(view === 'split' && 'is-active')} onClick={() => selectView('split')}>Top + / −</button>
            <button type="button" className={cn(view === 'abs' && 'is-active')} onClick={() => selectView('abs')}>Størst |FR|</button>
            <button type="button" className={cn(view === 'pos' && 'is-active')} onClick={() => selectView('pos')}>
              <ArrowDownWideNarrow size={11} className="inline mr-0.5" />Højest +
            </button>
            <button type="button" className={cn(view === 'neg' && 'is-active')} onClick={() => selectView('neg')}>
              <ArrowUpWideNarrow size={11} className="inline mr-0.5" />Lavest −
            </button>
          </div>

          <div className="scope-switch" role="group" aria-label="Tidsperiode">
            {HORIZONS.map(h => (
              <button key={h.id} type="button" className={cn(horizon === h.id && 'is-active')} onClick={() => setHorizon(h.id)}>{h.label}</button>
            ))}
          </div>

          <div className="scope-switch" role="group" aria-label="Vælg DEX">
            <button type="button" className={cn(venue === 'all' && 'is-active')} onClick={() => setVenue('all')}>
              {hasMultiDex ? 'Alle (3)' : 'Alle'}
            </button>
            {(['aster', 'lighter', 'hyperliquid'] as ArbDex[]).map(d => (
              <button key={d} type="button" className={cn(venue === d && 'is-active')} onClick={() => setVenue(d)}>
                {DEX_META[d].short}
              </button>
            ))}
          </div>

          <label className="fr-search">
            <Search size={12} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Søg token…" aria-label="Søg funding rate" />
          </label>
        </div>

        <div className="fr-summary">
          {summary && (
            <>
              <span className="hidden xl:inline">
                Højest <b className="text-positive">{summary.highest.base} {fmtRate(displayRate(summary.highest, horizon), horizon)}</b>
              </span>
              <span className="hidden xl:inline">
                Lavest <b className="text-negative">{summary.lowest.base} {fmtRate(displayRate(summary.lowest, horizon), horizon)}</b>
              </span>
              <span className="hidden lg:inline">
                Gns. <b className={rateTone(summary.avg)}>{fmtRate(summary.avg, horizon)}</b>
              </span>
              <span className="text-muted">{summary.pos}+ / {summary.neg}−</span>
            </>
          )}
          {stale && <span className="cached">Gemt</span>}
          <button type="button" className="fr-refresh-btn" disabled={scanning} onClick={onRefresh} title="Opdatér Aster, Lighter og Hyperliquid">
            <RefreshCw size={12} className={cn(scanning && 'animate-spin')} /> {scanning ? 'Henter…' : 'Opdatér'}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="journal-empty px-4 py-8 text-center">Ingen funding rates matcher filteret.</p>
      ) : view === 'split' ? (
        <div className="fr-split">
          <section className="fr-col">
            <h4 className="text-positive"><TrendingUp size={12} /> Højest positive FR <span>Longs betaler shorts</span></h4>
            <div className="fr-scroll">
              <table className="fr-table compact">
                <thead>
                  <tr><th>#</th><th>Token</th><th>DEX</th><th className="num">Int.</th><th className="num">Rate ({horizon === 'raw' ? 'rå' : horizon})</th><th className="num">APR</th><th className="num">Afregn.</th><th /></tr>
                </thead>
                <tbody>
                  {topPositive.map((r, i) => {
                    const val = displayRate(r, horizon);
                    const pctW = Math.min(100, (Math.abs(val) / maxAbs) * 100);
                    return (
                      <tr key={r.key} className={cn(r.asterMarketId && 'is-clickable')} onClick={() => r.asterMarketId && onSelectMarket(r.asterMarketId)}>
                        <td className="num muted">{i + 1}</td>
                        <td><span className="fr-tok"><Token symbol={r.base} size={15} /><b>{r.base}</b></span></td>
                        <td><span className={cn('dex-pill', `is-${r.dex}`)}>{DEX_META[r.dex].short}</span></td>
                        <td className="num muted">{r.intervalHours}t</td>
                        <td className="num fr-bar-cell">
                          <span className="fr-bar is-pos" style={{ width: `${pctW}%` }} />
                          <FundingHover rate={r.settlementRate} intervalHours={r.intervalHours} nextFundingTime={r.nextFundingTime} now={now}>
                            <b className={rateTone(val)}>{fmtRate(val, horizon)}</b>
                          </FundingHover>
                        </td>
                        <td className={cn('num', rateTone(r.aprPct))}>{fmtRate(r.aprPct / 100, 'apr')}</td>
                        <td className="num muted">{r.nextFundingTime ? formatCountdown(r.nextFundingTime, now).slice(0, 5) : '-'}</td>
                        <td className="act">{r.asterMarketId && <CandlestickChart size={12} className="text-muted" />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="fr-col">
            <h4 className="text-negative"><TrendingDown size={12} /> Lavest / mest negative FR <span>Shorts betaler longs</span></h4>
            <div className="fr-scroll">
              <table className="fr-table compact">
                <thead>
                  <tr><th>#</th><th>Token</th><th>DEX</th><th className="num">Int.</th><th className="num">Rate ({horizon === 'raw' ? 'rå' : horizon})</th><th className="num">APR</th><th className="num">Afregn.</th><th /></tr>
                </thead>
                <tbody>
                  {topNegative.map((r, i) => {
                    const val = displayRate(r, horizon);
                    const pctW = Math.min(100, (Math.abs(val) / maxAbs) * 100);
                    return (
                      <tr key={r.key} className={cn(r.asterMarketId && 'is-clickable')} onClick={() => r.asterMarketId && onSelectMarket(r.asterMarketId)}>
                        <td className="num muted">{i + 1}</td>
                        <td><span className="fr-tok"><Token symbol={r.base} size={15} /><b>{r.base}</b></span></td>
                        <td><span className={cn('dex-pill', `is-${r.dex}`)}>{DEX_META[r.dex].short}</span></td>
                        <td className="num muted">{r.intervalHours}t</td>
                        <td className="num fr-bar-cell">
                          <span className="fr-bar is-neg" style={{ width: `${pctW}%` }} />
                          <FundingHover rate={r.settlementRate} intervalHours={r.intervalHours} nextFundingTime={r.nextFundingTime} now={now}>
                            <b className={rateTone(val)}>{fmtRate(val, horizon)}</b>
                          </FundingHover>
                        </td>
                        <td className={cn('num', rateTone(r.aprPct))}>{fmtRate(r.aprPct / 100, 'apr')}</td>
                        <td className="num muted">{r.nextFundingTime ? formatCountdown(r.nextFundingTime, now).slice(0, 5) : '-'}</td>
                        <td className="act">{r.asterMarketId && <CandlestickChart size={12} className="text-muted" />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <div className="fr-scroll flex-1">
          <table className="fr-table">
            <thead>
              <tr>
                <th>#</th>
                <th><button type="button" onClick={() => toggleSort('base')}>Token <ArrowUpDown size={10} /></button></th>
                <th>DEX</th>
                <th className="num"><button type="button" onClick={() => toggleSort('interval')}>Interval <ArrowUpDown size={10} /></button></th>
                <th className="num">Rå rate</th>
                <th className="num"><button type="button" onClick={() => toggleSort('rate')}>Rate ({horizon}) <ArrowUpDown size={10} /></button></th>
                <th className="num"><button type="button" onClick={() => toggleSort('apr')}>APR <ArrowUpDown size={10} /></button></th>
                <th className="num"><button type="button" onClick={() => toggleSort('mark')}>Markpris <ArrowUpDown size={10} /></button></th>
                <th className="num"><button type="button" onClick={() => toggleSort('vol')}>24t vol <ArrowUpDown size={10} /></button></th>
                <th className="num">Næste</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sortedAll.map((r, i) => {
                const val = displayRate(r, horizon);
                return (
                  <tr key={r.key} className={cn(r.asterMarketId && 'is-clickable')} onClick={() => r.asterMarketId && onSelectMarket(r.asterMarketId)}>
                    <td className="num muted">{i + 1}</td>
                    <td><span className="fr-tok"><Token symbol={r.base} size={16} /><b>{r.base}</b><small>{r.rawSymbol !== r.base ? r.rawSymbol : ''}</small></span></td>
                    <td><span className={cn('dex-pill', `is-${r.dex}`)}>{DEX_META[r.dex].name}</span></td>
                    <td className="num muted">{r.intervalHours}t</td>
                    <td className={cn('num', rateTone(r.settlementRate))}>{formatFunding(r.settlementRate)}</td>
                    <td className={cn('num font-semibold', rateTone(val))}>
                      <FundingHover rate={r.settlementRate} intervalHours={r.intervalHours} nextFundingTime={r.nextFundingTime} now={now}>
                        {fmtRate(val, horizon)}
                      </FundingHover>
                    </td>
                    <td className={cn('num', rateTone(r.aprPct))}>{fmtRate(r.aprPct / 100, 'apr')}</td>
                    <td className="num">{r.markPrice > 0 ? formatPriceSmart(r.markPrice) : '-'}</td>
                    <td className="num muted">{r.volume24hUsd > 0 ? `$${formatCompact(r.volume24hUsd)}` : '-'}</td>
                    <td className="num muted">{r.nextFundingTime ? formatCountdown(r.nextFundingTime, now) : '-'}</td>
                    <td className="act">{r.asterMarketId && <CandlestickChart size={13} className="text-muted" />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
