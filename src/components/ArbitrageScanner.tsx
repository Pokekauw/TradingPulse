import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CandlestickChart,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  ARB_DEXES,
  ARB_MIN_NET_PROFIT_PCT,
  ARB_WINDOW_END_MIN,
  ARB_WINDOW_START_MIN,
  DEX_META,
  clockPhaseOf,
  nextHourBoundaryOf,
  type ArbDex,
  type ArbOpportunity,
  type DexListing,
} from '../lib/arbitrage';
import type { ArbitrageBotApi } from '../hooks/useArbitrageBot';
import { formatCountdown, formatFunding, formatPrice, formatPriceSmart } from '../lib/format';
import { cn } from '../utils/cn';
import Token from './Token';

interface Props {
  arb: ArbitrageBotApi;
  now: number;
  onSelectMarket: (marketId: string) => void;
  onOpenBot: () => void;
}

type FilterMode = 'all' | 'three' | 'ready' | 'settling';
type SortMode = 'net' | 'gross' | 'hourly' | 'apr';

const fmtPct = (v: number, d = 3) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}%`;
const fmtPctUnsigned = (v: number, d = 3) => `${formatPrice(Math.abs(v), d)}%`;
const fmtUsd = (v: number) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), 2)} USD`;

function DexRateCell({ listing }: { listing?: DexListing }) {
  if (!listing) return <td className="num muted">—</td>;
  const tone = listing.settlementRate > 0 ? 'text-positive' : listing.settlementRate < 0 ? 'text-negative' : 'text-muted';
  return (
    <td className="num" title={`${listing.rawSymbol} · ${listing.intervalHours}t interval · mark ${formatPriceSmart(listing.markPrice)}${listing.paysAtNextHour ? ' · afregner kl. hel' : ''}`}>
      <span className={cn('arb-rate', tone)}>{formatFunding(listing.settlementRate)}</span>
      <span className="arb-int">
        {listing.intervalHours}t
        {listing.paysAtNextHour && <i className="arb-due-dot" title="Afregner ved næste hele time (:00)" />}
      </span>
    </td>
  );
}

export default function ArbitrageScanner({ arb, now, onSelectMarket, onOpenBot }: Props) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sort, setSort] = useState<SortMode>('net');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const phase = clockPhaseOf(now);
  const nextHour = nextHourBoundaryOf(now);
  const utc = new Date(now);
  const minuteFrac = (utc.getUTCMinutes() + utc.getUTCSeconds() / 60) / 60;
  const onlineCount = ARB_DEXES.filter(d => arb.statuses[d].state === 'ok').length;
  const threshold = Math.max(ARB_MIN_NET_PROFIT_PCT, arb.state.settings.minNetProfitPct);

  const readyCount = useMemo(
    () => arb.summary.opportunities.filter(o => o.expectedNetCapitalPct >= threshold).length,
    [arb.summary.opportunities, threshold],
  );

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = arb.summary.opportunities.filter(o => {
      if (q && !o.base.includes(q)) return false;
      if (filter === 'three' && o.dexCount !== 3) return false;
      if (filter === 'ready' && o.expectedNetCapitalPct < threshold) return false;
      if (filter === 'settling' && !o.hasNextHourSettlement) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      switch (sort) {
        case 'gross': return b.grossNextHour - a.grossNextHour || b.gross1h - a.gross1h;
        case 'hourly': return b.gross1h - a.gross1h;
        case 'apr': return b.grossAprPct - a.grossAprPct;
        default: return b.expectedNetCapitalPct - a.expectedNetCapitalPct || b.gross1h - a.gross1h;
      }
    });
  }, [arb.summary.opportunities, query, filter, sort, threshold]);

  const toggleExpand = (opp: ArbOpportunity) => {
    if (expanded === opp.base) {
      setExpanded(null);
      return;
    }
    setExpanded(opp.base);
    if (!opp.verifiedBooks) void arb.inspectOpportunity(opp);
  };

  return (
    <div className="arb-pane">
      {/* Telemetri-linje: live DEX-feeds + 60-min cyklus */}
      <div className="arb-telemetry">
        <div className="arb-feeds">
          {ARB_DEXES.map((dex: ArbDex) => {
            const st = arb.statuses[dex];
            return (
              <div key={dex} className={cn('arb-feed', `is-${st.state}`)} title={st.error ?? `${DEX_META[dex].name}: ${st.count} aktive perps${st.viaProxy ? ' (via proxy)' : ''}`}>
                <span className="arb-feed-dot" style={{ background: st.state === 'ok' ? DEX_META[dex].color : undefined }} />
                <b>{DEX_META[dex].name}</b>
                {st.state === 'loading' && <span className="muted">henter…</span>}
                {st.state === 'ok' && <span className="mono">{st.count} <em>{st.latencyMs ?? 0}ms</em></span>}
                {st.state === 'error' && <span className="text-negative">{st.error ?? 'fejl'}</span>}
                {st.state === 'idle' && <span className="muted">klar</span>}
              </div>
            );
          })}
          <div className="arb-match-pill" title="Kun tokens der findes på mindst 2 af 3 DEX'er og har samme underliggende pris (±20%)">
            <Radar size={12} className={cn(arb.scanning && 'animate-spin text-accent')} />
            <span>
              <b>{arb.summary.matchedTokens}</b> tokens (≥2 DEX)
              <small className="hidden xl:inline"> · {arb.summary.count3} på 3/3 · {arb.summary.count2} på 2/3</small>
            </span>
          </div>
        </div>

        <div className="arb-clock-box">
          <div className="arb-phase-wrap">
            <span className={cn('arb-phase', `is-${phase}`)}>
              <Clock3 size={11} />
              {phase === 'window'
                ? `HANDELSVINDUE :${ARB_WINDOW_START_MIN}–:${ARB_WINDOW_END_MIN}`
                : phase === 'settling'
                  ? 'AFREGNING / LUKKER :00:20'
                  : `Venter på :${ARB_WINDOW_START_MIN} · kl. hel om ${formatCountdown(nextHour, now)}`}
            </span>
            <div className="arb-cycle-track" aria-hidden="true" title="Timecyklus (UTC): gylden zone er :53–:58 handelsvinduet">
              <span className="arb-cycle-window" style={{ left: `${(ARB_WINDOW_START_MIN / 60) * 100}%`, width: `${((ARB_WINDOW_END_MIN - ARB_WINDOW_START_MIN + 1) / 60) * 100}%` }} />
              <span className="arb-cycle-now" style={{ left: `${Math.min(99.5, minuteFrac * 100)}%` }} />
            </div>
          </div>

          <button type="button" className={cn('arb-bot-link', arb.state.enabled && 'is-on')} onClick={onOpenBot}>
            <Bot size={13} />
            <span>{arb.state.enabled ? `Bot aktiv · $${formatPrice(arb.equityUsd, 0)}` : 'Åbn Arb-bot'}</span>
            {arb.state.positions.length > 0 && <b>{arb.state.positions.length}</b>}
          </button>

          <button
            type="button"
            className="fr-refresh-btn"
            disabled={arb.scanning}
            onClick={() => void arb.runScan({ forceBooks: true, allowTrade: arb.state.enabled })}
            title={arb.nextScanAt ? `Næste 5-min auto-scan om ${formatCountdown(arb.nextScanAt, now)}` : 'Scan Aster, Lighter og Hyperliquid nu'}
          >
            <RefreshCw size={12} className={cn(arb.scanning && 'animate-spin')} />
            {arb.scanning ? 'Scanner…' : 'Scan nu'}
          </button>
        </div>
      </div>

      {/* Filter-linje */}
      <div className="arb-filters">
        <div className="scope-switch" role="group" aria-label="Filtrér arbitrage">
          <button type="button" className={cn(filter === 'all' && 'is-active')} onClick={() => setFilter('all')}>Alle ({arb.summary.matchedTokens})</button>
          <button type="button" className={cn(filter === 'three' && 'is-active')} onClick={() => setFilter('three')}>Kun 3/3 ({arb.summary.count3})</button>
          <button type="button" className={cn(filter === 'ready' && 'is-active')} onClick={() => setFilter('ready')}>
            ≥{formatPrice(threshold, 2)}% ({readyCount})
          </button>
          <button type="button" className={cn(filter === 'settling' && 'is-active')} onClick={() => setFilter('settling')}>Afregner nu</button>
        </div>

        <label className="fr-search">
          <Search size={12} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Søg token…" aria-label="Søg arbitrage token" />
        </label>

        <select className="arb-select" value={sort} onChange={e => setSort(e.target.value as SortMode)} aria-label="Sortér">
          <option value="net">Sortér: Netto kl. hel</option>
          <option value="gross">Sortér: Brutto kl. hel</option>
          <option value="hourly">Sortér: 1t spread</option>
          <option value="apr">Sortér: APR</option>
        </select>

        <span className="arb-fee-hint hidden lg:inline">
          Størrelse <b>${formatPrice(arb.state.settings.maxPerTradeUsd, 0)}</b> · <b>{arb.state.settings.leverage}x</b> · Taker:
          AST {formatPrice(arb.state.settings.fees.aster * 100, 3)}% ·
          HLP {formatPrice(arb.state.settings.fees.hyperliquid * 100, 3)}% ·
          LTR {formatPrice(arb.state.settings.fees.lighter * 100, 3)}%
          {arb.lastScanAt > 0 && arb.nextScanAt > now && <> · Næste scan {formatCountdown(arb.nextScanAt, now).slice(3)}</>}
        </span>
      </div>

      {/* Indhold */}
      {onlineCount < 2 && !arb.scanning ? (
        <div className="arb-offline">
          <AlertTriangle size={20} className="text-accent shrink-0" />
          <div>
            <strong>Kræver live data fra mindst 2 af 3 DEX&apos;er ({onlineCount}/3 tilgængelige)</strong>
            <p>
              Scanneren trækker udelukkende fra <b>Aster</b>, <b>Lighter</b> og <b>Hyperliquid</b> og bruger aldrig falske eller gemte kurser til arbitrage-signaler.
              {arb.statuses.aster.error && <> Aster: {arb.statuses.aster.error}.</>}
              {arb.statuses.lighter.error && <> Lighter: {arb.statuses.lighter.error}.</>}
              {arb.statuses.hyperliquid.error && <> Hyperliquid: {arb.statuses.hyperliquid.error}.</>}
            </p>
            <p className="muted">Tip: Kør med <code>npm run dev</code> så den lokale proxy hjælper, hvis browseren blokeres af CORS.</p>
          </div>
          <button type="button" className="gold-action shrink-0" onClick={() => void arb.runScan({ forceBooks: true })}>
            <RefreshCw size={13} /> Prøv igen
          </button>
        </div>
      ) : (
        <div className="fr-scroll flex-1">
          <table className="fr-table arb-table">
            <thead>
              <tr>
                <th style={{ width: 22 }} />
                <th>Token</th>
                <th className="num">Aster FR</th>
                <th className="num">Lighter FR</th>
                <th className="num">Hyperliquid FR</th>
                <th>Strategi</th>
                <th className="num">Brutto (:00)</th>
                <th className="num">Taker (4 ben)</th>
                <th className="num">Spread (bog)</th>
                <th className="num">Netto</th>
                <th className="num hidden xl:table-cell">Est. USD</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-muted">
                    {arb.scanning ? 'Scanner Aster, Lighter og Hyperliquid…' : 'Ingen matchende tokens opfylder filteret.'}
                  </td>
                </tr>
              )}
              {rows.slice(0, 120).map(opp => {
                const isOpen = expanded === opp.base;
                const meetsNet = opp.expectedNetCapitalPct >= threshold;
                const asterId = opp.listingsByDex.aster?.asterMarketId;
                return (
                  <Fragment key={opp.base}>
                    <tr className={cn('is-clickable', isOpen && 'is-expanded', opp.qualifies && 'is-qualifies')} onClick={() => toggleExpand(opp)}>
                      <td className="muted">{isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</td>
                      <td>
                        <span className="fr-tok">
                          <Token symbol={opp.base} size={16} />
                          <b>{opp.base}</b>
                          <span className={cn('arb-cov', opp.dexCount === 3 && 'is-three')}>{opp.dexCount}/3</span>
                        </span>
                      </td>
                      <DexRateCell listing={opp.listingsByDex.aster} />
                      <DexRateCell listing={opp.listingsByDex.lighter} />
                      <DexRateCell listing={opp.listingsByDex.hyperliquid} />
                      <td>
                        <span className="arb-dir">
                          <em className="is-long">L</em>
                          <span className={cn('dex-pill', `is-${opp.longListing.dex}`)}>{DEX_META[opp.longListing.dex].short}</span>
                          <ArrowRight size={10} className="text-muted" />
                          <em className="is-short">S</em>
                          <span className={cn('dex-pill', `is-${opp.shortListing.dex}`)}>{DEX_META[opp.shortListing.dex].short}</span>
                        </span>
                      </td>
                      <td className="num">
                        <span className={cn(opp.grossNextHour > 0 ? 'text-positive' : opp.grossNextHour < 0 ? 'text-negative' : 'text-muted')}>
                          {fmtPct(opp.grossNextHour * 100, 3)}
                        </span>
                        {Math.abs(opp.gross1h - opp.grossNextHour) > 1e-6 && (
                          <span className="arb-sub">1t {fmtPct(opp.gross1h * 100, 3)}</span>
                        )}
                      </td>
                      <td className="num text-negative">−{fmtPctUnsigned(opp.totalFeesRate * 100, 3)}</td>
                      <td className="num">
                        <span className="text-muted">−{fmtPctUnsigned(opp.totalSpreadRate * 100, 3)}</span>
                        {opp.verifiedBooks
                          ? <span className="arb-l2 is-ok" title="Verificeret mod live L2-ordrebog på begge DEX'er"><ShieldCheck size={10} />L2</span>
                          : <span className="arb-l2" title="Hurtigt estimat — tryk på linjen for at hente live L2-ordrebog">est</span>}
                      </td>
                      <td className="num">
                        <span className={cn('arb-net', meetsNet ? 'is-ready' : opp.expectedNetCapitalPct > 0 ? 'text-positive' : 'text-negative')}>
                          {fmtPct(opp.expectedNetCapitalPct, 3)}
                        </span>
                        {opp.qualifies && <span className="arb-trade-tag"><CheckCircle2 size={10} /> TRADE</span>}
                      </td>
                      <td className={cn('num hidden xl:table-cell', opp.expectedNetUsd >= 0 ? 'text-positive' : 'text-negative')}>
                        {fmtUsd(opp.expectedNetUsd)}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="arb-detail-row">
                        <td colSpan={11}>
                          <div className="arb-detail">
                            <div className="arb-detail-card">
                              <header>
                                <span className="side-tag is-long">LONG</span>
                                <b>{DEX_META[opp.longListing.dex].name}</b>
                                <code>{opp.longListing.rawSymbol}</code>
                                {opp.longListing.multiplier > 1 && <span className="muted">({opp.longListing.multiplier}x)</span>}
                              </header>
                              <dl>
                                <div><dt>Funding (:00)</dt><dd>{opp.longListing.paysAtNextHour ? formatFunding(opp.longListing.settlementRate) : '0% (senere)'}</dd></div>
                                <div><dt>Bid / Ask</dt><dd>{opp.longQuote.bestBid ? `${formatPriceSmart(opp.longQuote.bestBid)} / ${formatPriceSmart(opp.longQuote.bestAsk ?? 0)}` : 'Ikke hentet'}</dd></div>
                                <div><dt>Køb / Luk gns.</dt><dd>{formatPriceSmart(opp.longQuote.openAvg)} / {formatPriceSmart(opp.longQuote.closeAvg)}</dd></div>
                                <div><dt>Rundtur spread</dt><dd>{fmtPctUnsigned(opp.longQuote.roundTripSpread * 100, 4)}</dd></div>
                                <div><dt>Ordrebogsdybde</dt><dd>{opp.longQuote.verified ? `${Math.round(opp.longQuote.fillFraction * 100)}% (${opp.longQuote.levelsUsed} niv.)` : 'Estimat'}</dd></div>
                              </dl>
                            </div>
                            <div className="arb-detail-card">
                              <header>
                                <span className="side-tag is-short">SHORT</span>
                                <b>{DEX_META[opp.shortListing.dex].name}</b>
                                <code>{opp.shortListing.rawSymbol}</code>
                                {opp.shortListing.multiplier > 1 && <span className="muted">({opp.shortListing.multiplier}x)</span>}
                              </header>
                              <dl>
                                <div><dt>Funding (:00)</dt><dd>{opp.shortListing.paysAtNextHour ? formatFunding(opp.shortListing.settlementRate) : '0% (senere)'}</dd></div>
                                <div><dt>Bid / Ask</dt><dd>{opp.shortQuote.bestBid ? `${formatPriceSmart(opp.shortQuote.bestBid)} / ${formatPriceSmart(opp.shortQuote.bestAsk ?? 0)}` : 'Ikke hentet'}</dd></div>
                                <div><dt>Sælg / Luk gns.</dt><dd>{formatPriceSmart(opp.shortQuote.openAvg)} / {formatPriceSmart(opp.shortQuote.closeAvg)}</dd></div>
                                <div><dt>Rundtur spread</dt><dd>{fmtPctUnsigned(opp.shortQuote.roundTripSpread * 100, 4)}</dd></div>
                                <div><dt>Ordrebogsdybde</dt><dd>{opp.shortQuote.verified ? `${Math.round(opp.shortQuote.fillFraction * 100)}% (${opp.shortQuote.levelsUsed} niv.)` : 'Estimat'}</dd></div>
                              </dl>
                            </div>
                            <div className="arb-detail-summary">
                              <dl>
                                <div><dt>Forv. funding</dt><dd className={opp.expectedFundingUsd >= 0 ? 'text-positive' : 'text-negative'}>{fmtUsd(opp.expectedFundingUsd)}</dd></div>
                                <div><dt>4-bens taker-gebyr</dt><dd className="text-negative">−{formatPrice(opp.expectedFeesUsd, 2)} USD</dd></div>
                                <div><dt>Ordrebogsspread</dt><dd className="text-muted">−{formatPrice(opp.expectedSpreadUsd, 2)} USD</dd></div>
                                <div><dt>Prisbasis (S−L)</dt><dd>{fmtPct(opp.basisPct, 3)}</dd></div>
                                <div><dt>Netto / notional</dt><dd>{fmtPct(opp.expectedNetNotionalPct, 3)}</dd></div>
                                <div><dt>Netto / kapital</dt><dd className={meetsNet ? 'text-positive font-bold' : ''}>{fmtPct(opp.expectedNetCapitalPct, 3)}</dd></div>
                              </dl>
                              <div className="flex flex-wrap gap-2 pt-1">
                                <button
                                  type="button"
                                  className="ghost-btn inline-flex items-center gap-1"
                                  disabled={arb.inspectingBase === opp.base}
                                  onClick={(e) => { e.stopPropagation(); void arb.inspectOpportunity(opp); }}
                                >
                                  <RefreshCw size={11} className={cn(arb.inspectingBase === opp.base && 'animate-spin')} />
                                  {arb.inspectingBase === opp.base ? 'Henter L2…' : 'Opdatér L2-bog'}
                                </button>
                                {asterId && (
                                  <button
                                    type="button"
                                    className="ghost-btn inline-flex items-center gap-1"
                                    onClick={(e) => { e.stopPropagation(); onSelectMarket(asterId); }}
                                  >
                                    <CandlestickChart size={11} /> Åbn på grafen
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
