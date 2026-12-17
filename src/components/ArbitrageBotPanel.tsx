import { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Bot,
  Clock3,
  Lock,
  Play,
  Radar,
  ScrollText,
  Settings2,
  Square,
  Trash2,
} from 'lucide-react';
import {
  ARB_LEVERAGE_OPTIONS,
  ARB_MIN_NET_PROFIT_PCT,
  ARB_WINDOW_END_MIN,
  ARB_WINDOW_START_MIN,
  DEX_META,
  LIGHTER_PREMIUM_TAKER,
  LIGHTER_STANDARD_TAKER,
  clockPhaseOf,
  nextHourBoundaryOf,
} from '../lib/arbitrage';
import type { ArbitrageBotApi } from '../hooks/useArbitrageBot';
import { formatCountdown, formatFunding, formatPrice, formatPriceSmart } from '../lib/format';
import { cn } from '../utils/cn';
import Token from './Token';

interface Props {
  arb: ArbitrageBotApi;
  leagueFreeUsd: number;
  dkkRate: number;
  seasonLabel?: string;
  username?: string | null;
  now: number;
  onOpenAuth: () => void;
  onOpenScanner: () => void;
}

type RightTab = 'positions' | 'history' | 'log';

const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}`;
const when = (ms: number) => new Date(ms).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const whenShort = (ms: number) => new Date(ms).toLocaleString('da-DK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function ArbitrageBotPanel({
  arb, leagueFreeUsd, dkkRate, seasonLabel, username, now, onOpenAuth, onOpenScanner,
}: Props) {
  const [rightTab, setRightTab] = useState<RightTab>('positions');
  const [transferMode, setTransferMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [amountText, setAmountText] = useState('500');
  const [transferMsg, setTransferMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const { state, settings } = { state: arb.state, settings: arb.state.settings };
  const phase = clockPhaseOf(now);
  const nextHour = nextHourBoundaryOf(now);

  if (!arb.loggedIn) {
    return (
      <div className="bot-locked">
        <Lock size={22} className="text-accent" />
        <div>
          <strong>FR Arbitrage-bot bruger dine Liga-paperpenge</strong>
          <p>
            Log ind eller opret en lokal profil for at overføre en valgfri del af din Liga-saldo til Arbitrage-botten.
            Botten scanner Aster, Lighter og Hyperliquid hvert 5. minut og handler automatisk mellem :{ARB_WINDOW_START_MIN}–:{ARB_WINDOW_END_MIN} UTC, når netto afkast efter taker-gebyrer og ordrebogsspread er mindst 0,20%.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" className="gold-action" onClick={onOpenAuth}>Log ind / Opret profil</button>
            <button type="button" className="ghost-btn inline-flex items-center gap-1.5" onClick={onOpenScanner}>
              <Radar size={13} /> Åbn scanner
            </button>
          </div>
        </div>
      </div>
    );
  }

  const maxTransfer = transferMode === 'deposit' ? Math.max(0, leagueFreeUsd) : Math.max(0, state.balanceUsd);
  const parsedAmount = parseFloat(amountText.replace(',', '.')) || 0;
  const dkkPreview = parsedAmount * dkkRate;

  const submitTransfer = () => {
    setTransferMsg(null);
    const res = transferMode === 'deposit' ? arb.deposit(parsedAmount) : arb.withdraw(parsedAmount);
    if (res.ok) {
      setTransferMsg({
        text: transferMode === 'deposit'
          ? `Indsat ${formatPrice(parsedAmount, 2)} USD i Arbitrage-botten.`
          : `Hævet ${formatPrice(parsedAmount, 2)} USD tilbage til Liga-kontoen.`,
        ok: true,
      });
    } else {
      setTransferMsg({ text: res.error ?? 'Overførsel fejlede.', ok: false });
    }
  };

  const setFeeBps = (dex: 'aster' | 'hyperliquid' | 'lighter', rawPct: string) => {
    const v = parseFloat(rawPct.replace(',', '.'));
    if (!Number.isFinite(v) || v < 0 || v > 5) return;
    arb.updateSettings({ fees: { ...settings.fees, [dex]: v / 100 } });
  };

  const realizedNet = arb.stats.netPnl;

  return (
    <div className="arb-bot-grid">
      {/* Venstre side: Kapital, overførsel og styring */}
      <section className="arb-bot-left">
        <div className="arb-bot-head">
          <div className="flex items-center gap-2 min-w-0">
            <Bot size={16} className="text-accent shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <strong>FR Arbitrage-bot</strong>
                <span className={cn('bot-status', state.enabled ? 'running' : 'paused')}>
                  {state.enabled ? (phase === 'window' ? 'Vindue' : 'Kører') : 'Stoppet'}
                </span>
              </div>
              <small className="text-muted">Liga · {username}{seasonLabel ? ` · ${seasonLabel}` : ''}</small>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" className="icon-button" onClick={() => setShowSettings(v => !v)} title="Indstillinger & taker-gebyrer" aria-pressed={showSettings}>
              <Settings2 size={15} />
            </button>
            <button
              type="button"
              className={cn(state.enabled ? 'arb-stop-btn' : 'arb-start-btn')}
              onClick={arb.toggleEnabled}
            >
              {state.enabled ? <><Square size={11} /> Stop bot</> : <><Play size={11} /> Start bot</>}
            </button>
          </div>
        </div>

        <div className="arb-kpis">
          <div>
            <span>Fri i bot</span>
            <b>{formatPrice(state.balanceUsd, 2)}</b>
            <small>{formatPrice(state.balanceUsd * dkkRate, 0)} kr.</small>
          </div>
          <div>
            <span>Låst i handler</span>
            <b>{formatPrice(arb.lockedUsd, 2)}</b>
            <small>{state.positions.length} aktive</small>
          </div>
          <div>
            <span>Realiseret PnL</span>
            <b className={realizedNet >= 0 ? 'text-positive' : 'text-negative'}>{signed(realizedNet)}</b>
            <small>{arb.stats.count} handler · {arb.stats.count ? `${arb.stats.winRate.toFixed(0)}%` : '-'}</small>
          </div>
          <div>
            <span>Liga fri</span>
            <b>{formatPrice(Math.max(0, leagueFreeUsd), 2)}</b>
            <small>{formatPrice(Math.max(0, leagueFreeUsd) * dkkRate, 0)} kr.</small>
          </div>
        </div>

        {/* Liga ↔ Bot overførsel */}
        <div className="arb-transfer">
          <div className="flex items-center justify-between gap-2">
            <div className="scope-switch" role="group" aria-label="Overførselsretning">
              <button type="button" className={cn(transferMode === 'deposit' && 'is-active')} onClick={() => { setTransferMode('deposit'); setTransferMsg(null); }}>
                <ArrowDownToLine size={11} className="inline mr-1" />Indsæt fra Liga
              </button>
              <button type="button" className={cn(transferMode === 'withdraw' && 'is-active')} onClick={() => { setTransferMode('withdraw'); setTransferMsg(null); }}>
                <ArrowUpFromLine size={11} className="inline mr-1" />Hæv til Liga
              </button>
            </div>
            <span className="text-[10.5px] font-mono text-muted">≈ {formatPrice(Math.max(0, dkkPreview), 0)} kr.</span>
          </div>

          <div className="flex gap-1.5">
            <input
              className="paper-input arb-amt-input"
              inputMode="decimal"
              value={amountText}
              onChange={e => { setAmountText(e.target.value); setTransferMsg(null); }}
              placeholder="Beløb i USD"
              aria-label="Beløb i USD"
            />
            <button type="button" className="gold-action shrink-0" disabled={parsedAmount <= 0 || parsedAmount > maxTransfer + 0.01} onClick={submitTransfer}>
              {transferMode === 'deposit' ? 'Overfør' : 'Hæv'}
            </button>
          </div>

          <div className="chips">
            {[10, 25, 50, 100].map(p => (
              <button key={p} type="button" onClick={() => setAmountText(String(Math.floor(maxTransfer * p) / 100))}>
                {p === 100 ? 'Maks' : `${p}%`}
              </button>
            ))}
          </div>
          {transferMsg && <p className={cn('notice py-1 text-[11px]', transferMsg.ok ? 'ok' : 'bad')}>{transferMsg.text}</p>}
        </div>

        {/* Regler + evt. indstillinger */}
        {showSettings ? (
          <div className="arb-settings">
            <div className="grid grid-cols-3 gap-2">
              <label className="field">
                <span className="field-label">Maks/trade ($)</span>
                <input
                  key={settings.maxPerTradeUsd}
                  className="paper-input arb-sm-input"
                  inputMode="decimal"
                  defaultValue={settings.maxPerTradeUsd}
                  onBlur={e => {
                    const v = parseFloat(e.target.value.replace(',', '.'));
                    if (Number.isFinite(v) && v >= 10) arb.updateSettings({ maxPerTradeUsd: v });
                  }}
                />
              </label>
              <label className="field">
                <span className="field-label">Gearing</span>
                <select className="small-select arb-sm-input" value={settings.leverage} onChange={e => arb.updateSettings({ leverage: Number(e.target.value) })}>
                  {ARB_LEVERAGE_OPTIONS.map(l => <option key={l} value={l}>{l}x</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Min. netto (%)</span>
                <input
                  key={settings.minNetProfitPct}
                  className="paper-input arb-sm-input"
                  inputMode="decimal"
                  defaultValue={settings.minNetProfitPct.toFixed(2)}
                  onBlur={e => {
                    const v = parseFloat(e.target.value.replace(',', '.'));
                    if (Number.isFinite(v)) arb.updateSettings({ minNetProfitPct: Math.max(ARB_MIN_NET_PROFIT_PCT, v) });
                  }}
                />
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="field">
                <span className="field-label">Aster taker %</span>
                <input key={settings.fees.aster} className="paper-input arb-sm-input" inputMode="decimal" defaultValue={(settings.fees.aster * 100).toFixed(3)} onBlur={e => setFeeBps('aster', e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">HL taker %</span>
                <input key={settings.fees.hyperliquid} className="paper-input arb-sm-input" inputMode="decimal" defaultValue={(settings.fees.hyperliquid * 100).toFixed(3)} onBlur={e => setFeeBps('hyperliquid', e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Lighter taker %</span>
                <input key={settings.fees.lighter} className="paper-input arb-sm-input" inputMode="decimal" defaultValue={(settings.fees.lighter * 100).toFixed(3)} onBlur={e => setFeeBps('lighter', e.target.value)} />
              </label>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
              <span>Lighter profil:</span>
              <div className="chips">
                <button type="button" className={cn(settings.fees.lighter === LIGHTER_STANDARD_TAKER && 'is-active')} onClick={() => arb.updateSettings({ fees: { ...settings.fees, lighter: LIGHTER_STANDARD_TAKER } })}>Std 0%</button>
                <button type="button" className={cn(settings.fees.lighter === LIGHTER_PREMIUM_TAKER && 'is-active')} onClick={() => arb.updateSettings({ fees: { ...settings.fees, lighter: LIGHTER_PREMIUM_TAKER } })}>Pro 0,028%</button>
              </div>
            </div>
            <p className="muted-note">
              Kapital deles 50/50 som margin på Long- og Short-DEX. Ved 2x svarer notional pr. ben til 100% af indskudt kapital. Min. netto kan ikke sættes under 0,20%.
            </p>
          </div>
        ) : (
          <div className="arb-rules">
            <span>Scan: <b>hvert 5. min</b></span>
            <span>Handel: <b>:{ARB_WINDOW_START_MIN}–:{ARB_WINDOW_END_MIN} UTC</b></span>
            <span>Lukning: <b>:00:20 UTC</b></span>
            <span>Krav: <b>≥{formatPrice(settings.minNetProfitPct, 2)}%</b> netto</span>
            <span>Grænse: <b>1 trade/t</b> pr. token</span>
            <span>Størrelse: <b>${formatPrice(settings.maxPerTradeUsd, 0)}</b> · <b>{settings.leverage}x</b></span>
          </div>
        )}

        <p className="muted-note">
          Botten kører i denne åbne browser-session (paper-penge) og regner altid med fuld taker-fee + L2-ordrebogsspread. Hold fanen åben omkring :53–:01 UTC.
          Bot-formuen tæller med i din samlede Liga-formue.
        </p>
      </section>

      {/* Højre side: Aktive positioner, historik & log */}
      <section className="arb-bot-right">
        <div className="arb-bot-rtabs">
          <div className="scope-switch" role="tablist">
            <button type="button" role="tab" aria-selected={rightTab === 'positions'} className={cn(rightTab === 'positions' && 'is-active')} onClick={() => setRightTab('positions')}>
              Aktive ({state.positions.length})
            </button>
            <button type="button" role="tab" aria-selected={rightTab === 'history'} className={cn(rightTab === 'history' && 'is-active')} onClick={() => setRightTab('history')}>
              Historik ({state.trades.length})
            </button>
            <button type="button" role="tab" aria-selected={rightTab === 'log'} className={cn(rightTab === 'log' && 'is-active')} onClick={() => setRightTab('log')}>
              <ScrollText size={11} className="inline mr-1" />Log ({state.log.length})
            </button>
          </div>
          <span className="arb-rclock">
            <Clock3 size={11} />
            {phase === 'window' ? 'Vindue åbent!' : `Næste :00 om ${formatCountdown(nextHour, now)}`}
            {arb.nextScanAt > now && <> · scan {formatCountdown(arb.nextScanAt, now).slice(3)}</>}
          </span>
          {rightTab === 'log' && state.log.length > 0 && (
            <button type="button" className="text-[11px] text-muted hover:text-white inline-flex items-center gap-1" onClick={arb.clearLog}>
              <Trash2 size={11} /> Ryd
            </button>
          )}
        </div>

        <div className="fr-scroll flex-1">
          {rightTab === 'positions' && (
            state.positions.length === 0 ? (
              <div className="arb-empty">
                <p>Ingen åbne arbitrage-positioner.</p>
                <span>
                  {state.balanceUsd < 10
                    ? 'Overfør Liga-paperpenge til venstre for at aktivere handler.'
                    : state.enabled
                      ? `Botten scanner hvert 5. minut og åbner automatisk mellem :${ARB_WINDOW_START_MIN}–:${ARB_WINDOW_END_MIN} UTC, hvis netto afkast efter taker-gebyrer og ordrebogsspread er ≥ ${formatPrice(settings.minNetProfitPct, 2)}%.`
                      : 'Tryk "Start bot" når du er klar.'}
                </span>
              </div>
            ) : (
              <ul className="arb-pos-list">
                {state.positions.map(p => {
                  const closing = arb.closingIds.has(p.id);
                  const remaining = Math.max(0, p.targetCloseAt - now);
                  const beforeHour = now < (p.hourBucket + 1) * 3_600_000;
                  return (
                    <li key={p.id} className="arb-pos-card">
                      <div className="flex items-center justify-between gap-2">
                        <span className="fr-tok">
                          <Token symbol={p.base} size={18} />
                          <b>{p.base}</b>
                          <span className="arb-dir">
                            <em className="is-long">L</em><span className={cn('dex-pill', `is-${p.longDex}`)}>{DEX_META[p.longDex].short}</span>
                            <ArrowRight size={10} className="text-muted" />
                            <em className="is-short">S</em><span className={cn('dex-pill', `is-${p.shortDex}`)}>{DEX_META[p.shortDex].short}</span>
                          </span>
                          <span className="muted text-[10.5px] font-mono">${formatPrice(p.capitalUsd, 0)} · {p.leverage}x</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="arb-close-eta">
                            {remaining > 0 ? `Lukker om ${formatCountdown(p.targetCloseAt, now)}` : 'Lukker nu…'}
                          </span>
                          <button
                            type="button"
                            className="ghost-btn py-1 px-2 text-[11px]"
                            disabled={closing}
                            onClick={() => arb.manualClose(p.id)}
                            title={beforeHour ? 'Lukker før kl. hel — funding for denne time udbetales ikke!' : 'Luk position nu'}
                          >
                            {closing ? 'Lukker…' : 'Luk nu'}
                          </button>
                        </div>
                      </div>
                      <div className="arb-pos-meta">
                        <span>Long @ <b>{formatPriceSmart(p.longEntry)}</b> (FR {formatFunding(p.longPayoutRate)})</span>
                        <span>Short @ <b>{formatPriceSmart(p.shortEntry)}</b> (FR {formatFunding(p.shortPayoutRate)})</span>
                        <span>Forv. netto <b className="text-positive">{signed(p.expectedNetUsd)} USD ({signed(p.expectedNetPct, 2)}%)</b></span>
                        <span>Åbnet {when(p.openedAt)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          )}

          {rightTab === 'history' && (
            state.trades.length === 0 ? (
              <div className="arb-empty"><p>Ingen afsluttede arbitrage-handler endnu.</p></div>
            ) : (
              <table className="fr-table compact">
                <thead>
                  <tr>
                    <th>Tid</th>
                    <th>Token</th>
                    <th>Par</th>
                    <th className="num">Kapital</th>
                    <th className="num">Funding</th>
                    <th className="num">Pris PnL</th>
                    <th className="num">Gebyr</th>
                    <th className="num">Netto</th>
                    <th>Årsag</th>
                  </tr>
                </thead>
                <tbody>
                  {state.trades.map(t => {
                    const pricePnl = t.longPricePnl + t.shortPricePnl;
                    return (
                      <tr key={t.id}>
                        <td className="num muted">{whenShort(t.closedAt)}</td>
                        <td><span className="fr-tok"><Token symbol={t.base} size={15} /><b>{t.base}</b></span></td>
                        <td>
                          <span className="arb-dir">
                            <span className={cn('dex-pill', `is-${t.longDex}`)}>{DEX_META[t.longDex].short}</span>
                            <ArrowRight size={9} className="text-muted" />
                            <span className={cn('dex-pill', `is-${t.shortDex}`)}>{DEX_META[t.shortDex].short}</span>
                          </span>
                        </td>
                        <td className="num">${formatPrice(t.capitalUsd, 0)}</td>
                        <td className={cn('num', t.fundingUsd >= 0 ? 'text-positive' : 'text-negative')}>{signed(t.fundingUsd)}</td>
                        <td className={cn('num', pricePnl >= 0 ? 'text-positive' : 'text-negative')}>{signed(pricePnl)}</td>
                        <td className="num text-negative">−{formatPrice(t.feesUsd, 2)}</td>
                        <td className={cn('num font-semibold', t.netPnlUsd >= 0 ? 'text-positive' : 'text-negative')}>
                          {signed(t.netPnlUsd)} <small>({signed(t.roiPct, 2)}%)</small>
                        </td>
                        <td className="muted">{t.reason === 'auto' ? 'Auto :00' : t.settledFunding ? 'Manuel' : 'Tidlig'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          )}

          {rightTab === 'log' && (
            state.log.length === 0 ? (
              <div className="arb-empty"><p>Ingen loghændelser endnu.</p><span>Start botten eller indsæt kapital for at se scan- og handelsloggen.</span></div>
            ) : (
              <ul className="arb-log">
                {state.log.map(entry => (
                  <li key={entry.id} className={cn('arb-log-item', `is-${entry.tone}`)}>
                    <span className="arb-log-time">{when(entry.time)}</span>
                    <span className="arb-log-text">{entry.text}</span>
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
      </section>
    </div>
  );
}
