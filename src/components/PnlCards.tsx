import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bot, CandlestickChart, Check, Clock3, History, Radio, Sparkles } from 'lucide-react';
import bullArt from '../assets/cards/bull.jpg';
import bearArt from '../assets/cards/bear.jpg';
import { marketTypeLabel } from '../lib/aster';
import { formatPrice } from '../lib/format';
import type { Account, CloseReason, Position, Trade } from '../lib/paper';
import * as paper from '../lib/paper';
import { cn } from '../utils/cn';
import Dialog from './Dialog';
import Token from './Token';

export interface PnlCardFocus {
  kind: 'open' | 'closed';
  id: string;
}

interface Props {
  account: Account;
  marks: Record<string, number>;
  accountLabel: string;
  focus?: PnlCardFocus | null;
  onUpdateStops?: (positionId: string, sl: number | null, tp: number | null) => void;
  onSelectMarket?: (marketId: string, timeSec?: number) => void;
  onClose: () => void;
}

type Tab = 'open' | 'closed';

const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}`;
const pct = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}%`;
const when = (ms: number) => new Date(ms).toLocaleString('da-DK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const reasonLabel: Record<CloseReason, string> = {
  manuel: 'Manuel lukning', 'stop-loss': 'Stop-loss', 'take-profit': 'Take-profit', likvideret: 'Likvideret',
};
const reasonShort: Record<CloseReason, string> = {
  manuel: 'Manuel', 'stop-loss': 'Stop', 'take-profit': 'Mål', likvideret: 'Liq.',
};

function duration(from: number, to: number): string {
  const mins = Math.max(0, Math.round((to - from) / 60000));
  if (mins < 1) return '<1 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m ? `${h}t ${m}m` : `${h}t`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}t`;
}

const sideText = (side: 'long' | 'short') => (side === 'long' ? 'LONG' : 'SHORT');

export default function PnlCards({ account, marks, accountLabel, focus = null, onUpdateStops, onSelectMarket, onClose }: Props) {
  const [activeFocus, setActiveFocus] = useState<PnlCardFocus | null>(focus);
  const [tab, setTab] = useState<Tab>(() => (focus ? focus.kind : account.positions.length > 0 ? 'open' : 'closed'));
  const [now, setNow] = useState(() => Date.now());
  const [slText, setSlText] = useState('');
  const [tpText, setTpText] = useState('');
  const [stopError, setStopError] = useState('');
  const [stopSaved, setStopSaved] = useState(false);

  useEffect(() => {
    setActiveFocus(focus);
    if (focus) setTab(focus.kind);
  }, [focus]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const positions = account.positions;
  const trades = useMemo(() => [...account.trades].sort((a, b) => b.closedAt - a.closedAt), [account.trades]);
  const closedNet = useMemo(() => trades.reduce((s, t) => s + t.netPnl, 0), [trades]);
  const openPnl = useMemo(() => positions.reduce((s, p) => s + paper.unrealized(p, marks[p.marketId] ?? p.entry), 0), [positions, marks]);

  const focusedPosition = useMemo(
    () => (activeFocus?.kind === 'open' ? positions.find(p => p.id === activeFocus.id) ?? null : null),
    [activeFocus, positions],
  );
  // Hvis en fokuseret åben position lige er blevet lukket, vis dens afsluttede kort i stedet.
  const focusedTrade = useMemo(() => {
    if (!activeFocus) return null;
    if (activeFocus.kind === 'closed') return trades.find(t => t.id === activeFocus.id) ?? null;
    if (!focusedPosition) return trades.find(t => t.id === activeFocus.id) ?? null;
    return null;
  }, [activeFocus, focusedPosition, trades]);

  const showingSingle = !!(activeFocus && (focusedPosition || focusedTrade));

  useEffect(() => {
    if (focusedPosition) {
      setSlText(focusedPosition.sl === null ? '' : String(focusedPosition.sl));
      setTpText(focusedPosition.tp === null ? '' : String(focusedPosition.tp));
      setStopError('');
      setStopSaved(false);
    }
  }, [focusedPosition?.id, focusedPosition?.sl, focusedPosition?.tp]);

  const saveStops = () => {
    if (!focusedPosition || !onUpdateStops) return;
    if (focusedPosition.closing) {
      setStopError('Positionen er ved at lukke og kan ikke længere ændres.');
      return;
    }
    const sl = paper.parseOptionalPrice(slText);
    const tp = paper.parseOptionalPrice(tpText);
    if (!sl.valid || !tp.valid) {
      setStopError('Indtast gyldige priser over 0, eller lad feltet stå tomt for at fjerne niveauet.');
      return;
    }
    const err = paper.validateStops(focusedPosition, sl.value, tp.value);
    if (err) {
      setStopError(err);
      return;
    }
    onUpdateStops(focusedPosition.id, sl.value, tp.value);
    setStopError('');
    setStopSaved(true);
    window.setTimeout(() => setStopSaved(false), 2000);
  };

  return (
    <Dialog title={showingSingle ? 'Trade PnL-kort' : 'PnL-kort'} onClose={onClose} wide={!showingSingle}>
      <div className="pnl-head">
        <div>
          <span className="pnl-kicker">
            <Sparkles size={13} /> {showingSingle ? (focusedPosition ? 'Aktiv position' : 'Afsluttet handel') : 'Dine paper-trades som kort'}
          </span>
          <h3>{accountLabel}</h3>
          {!showingSingle && <p>{positions.length} åbne · {trades.length} afsluttede · realiseret {signed(closedNet)} USD</p>}
        </div>
        {showingSingle ? (
          <button type="button" className="ghost-btn inline-flex items-center gap-1.5" onClick={() => setActiveFocus(null)}>
            <ArrowLeft size={13} /> Alle PnL-kort
          </button>
        ) : (
          <div className="pnl-tabs" role="tablist" aria-label="Vælg PnL-kort">
            <button type="button" role="tab" aria-selected={tab === 'open'} className={cn(tab === 'open' && 'is-active')} onClick={() => setTab('open')}>
              <Radio size={14} /> Igangværende <span>{positions.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={tab === 'closed'} className={cn(tab === 'closed' && 'is-active')} onClick={() => setTab('closed')}>
              <History size={14} /> Færdige <span>{trades.length}</span>
            </button>
          </div>
        )}
      </div>

      {showingSingle && focusedPosition && (
        <div className="grid gap-3">
          <div className="pnl-grid is-single mx-auto w-full">
            <OpenCard position={focusedPosition} live={marks[focusedPosition.marketId] ?? focusedPosition.entry} now={now} />
          </div>
          <div className="pnl-focus-controls">
            {onUpdateStops && (
              <div className="grid gap-2">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="field min-w-[120px] flex-1">
                    <span className="field-label">Stop-loss (SL)</span>
                    <input
                      className="paper-input"
                      inputMode="decimal"
                      value={slText}
                      placeholder="Tom = fjern"
                      onChange={e => { setSlText(e.target.value); setStopError(''); setStopSaved(false); }}
                    />
                  </label>
                  <label className="field min-w-[120px] flex-1">
                    <span className="field-label">Take-profit (TP)</span>
                    <input
                      className="paper-input"
                      inputMode="decimal"
                      value={tpText}
                      placeholder="Tom = fjern"
                      onChange={e => { setTpText(e.target.value); setStopError(''); setStopSaved(false); }}
                    />
                  </label>
                  <button
                    type="button"
                    className="gold-action h-[36px] px-3"
                    disabled={!!focusedPosition.closing}
                    onClick={saveStops}
                  >
                    {stopSaved ? <><Check size={14} /> Gemt</> : 'Gem SL/TP'}
                  </button>
                </div>
                {stopError && <p className="notice bad">{stopError}</p>}
              </div>
            )}
            {onSelectMarket && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-muted">
                  Indgang {formatPrice(focusedPosition.entry, focusedPosition.decimals)}
                  {focusedPosition.liq !== null ? ` · Liq. ${formatPrice(focusedPosition.liq, focusedPosition.decimals)}` : ''}
                </span>
                <button
                  type="button"
                  className="ghost-btn inline-flex items-center gap-1.5"
                  onClick={() => { onSelectMarket(focusedPosition.marketId, Math.floor(focusedPosition.openedAt / 1000)); onClose(); }}
                >
                  <CandlestickChart size={14} /> Åbn på grafen
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {showingSingle && focusedTrade && (
        <div className="grid gap-3">
          <div className="pnl-grid is-single mx-auto w-full">
            <ClosedCard trade={focusedTrade} />
          </div>
          {onSelectMarket && (
            <div className="flex justify-end">
              <button
                type="button"
                className="ghost-btn inline-flex items-center gap-1.5"
                onClick={() => { onSelectMarket(focusedTrade.marketId, Math.floor(focusedTrade.openedAt / 1000)); onClose(); }}
              >
                <CandlestickChart size={14} /> Se handel på grafen
              </button>
            </div>
          )}
        </div>
      )}

      {!showingSingle && tab === 'open' && (
        positions.length === 0 ? (
          <EmptyCards art={bullArt} text="Ingen åbne positioner endnu." hint="Åbn en paper-position, så dukker dens live PnL-kort op her." />
        ) : (
          <div className={cn('pnl-grid', positions.length === 1 && 'is-single')}>
            {positions.map(p => (
              <div key={p.id} className="cursor-pointer" onClick={() => setActiveFocus({ kind: 'open', id: p.id })} title="Tryk for at åbne kort og rette SL/TP">
                <OpenCard position={p} live={marks[p.marketId] ?? p.entry} now={now} />
              </div>
            ))}
          </div>
        )
      )}
      {!showingSingle && tab === 'closed' && (
        trades.length === 0 ? (
          <EmptyCards art={bearArt} text="Ingen afsluttede handler endnu." hint="Når en position lukkes, kommer dens endelige resultatkort her." />
        ) : (
          <div className={cn('pnl-grid', trades.length === 1 && 'is-single')}>
            {trades.map(t => (
              <div key={t.id} className="cursor-pointer" onClick={() => setActiveFocus({ kind: 'closed', id: t.id })} title="Tryk for at se detaljekort">
                <ClosedCard trade={t} />
              </div>
            ))}
          </div>
        )
      )}

      <div className="pnl-foot">
        <span>Igangværende PnL: <b className={openPnl >= 0 ? 'text-positive' : 'text-negative'}>{signed(openPnl)} USD</b> · Realiseret: <b className={closedNet >= 0 ? 'text-positive' : 'text-negative'}>{signed(closedNet)} USD</b></span>
        <span>Kortene beregnes fra paper-kontoen. Billederne er dekorative illustrationer.</span>
      </div>
    </Dialog>
  );
}

function OpenCard({ position: p, live, now }: { position: Position; live: number; now: number }) {
  const pnl = paper.unrealized(p, live);
  const roi = p.margin > 0 ? (pnl / p.margin) * 100 : 0;
  const up = pnl >= 0;
  const art = p.side === 'long' ? bullArt : bearArt;
  const distanceToLiq = p.liq !== null && live > 0 ? ((p.liq - live) / live) * 100 : null;
  return (
    <article className={cn('pnl-card', p.side === 'long' ? 'is-long' : 'is-short', up ? 'is-win' : 'is-loss', 'is-open')}>
      <div className="pnl-art" style={{ backgroundImage: `url(${art})` }} aria-hidden="true" />
      <div className="pnl-shade" />
      <div className="pnl-card-top">
        <span className="pnl-asset"><Token symbol={p.base} size={34} /><span><strong>{p.base}<i>/{p.quote}</i></strong><small>{marketTypeLabel(p.marketType)}</small></span></span>
        <span className="pnl-live-badge"><i /> ÅBEN</span>
      </div>
      <div className="pnl-card-tags">
        <span className={cn('pnl-side', p.side === 'long' ? 'is-long' : 'is-short')}>{p.side === 'long' ? 'LONG' : 'SHORT'}</span>
        <span className="pnl-lev">{p.leverage}x</span>
        {p.botName && <span className="pnl-bot"><Bot size={11} /> {p.botName}</span>}
      </div>
      <div className="pnl-result">
        <span className="pnl-result-label">Igangværende afkast på margin</span>
        <strong className="pnl-result-big">{pct(roi)}</strong>
        <span className={cn('pnl-result-usd', up ? 'text-positive' : 'text-negative')}>{signed(pnl)} USD</span>
      </div>
      <dl className="pnl-facts">
        <div><dt>Indgang</dt><dd>{formatPrice(p.entry, p.decimals)}</dd></div>
        <div><dt>Nu</dt><dd>{formatPrice(live, p.decimals)}</dd></div>
        <div><dt>Margin</dt><dd>{formatPrice(p.margin, 2)} USD</dd></div>
        {distanceToLiq !== null && <div><dt>Liq.-afstand</dt><dd className="text-negative">{pct(distanceToLiq, 1)}</dd></div>}
      </dl>
      <div className="pnl-card-bottom">
        <span><Clock3 size={11} /> {duration(p.openedAt, now)}</span>
        <span>
          {p.sl !== null || p.tp !== null
            ? `${p.sl !== null ? `SL ${formatPrice(p.sl, p.decimals)}` : ''}${p.sl !== null && p.tp !== null ? ' · ' : ''}${p.tp !== null ? `TP ${formatPrice(p.tp, p.decimals)}` : ''}`
            : p.liq !== null ? `Liq. ${formatPrice(p.liq, p.decimals)}` : 'Spot · 1x'}
        </span>
      </div>
    </article>
  );
}

function ClosedCard({ trade: t }: { trade: Trade }) {
  const up = t.netPnl >= 0;
  const art = t.side === 'long' ? bullArt : bearArt;
  return (
    <article className={cn('pnl-card', t.side === 'long' ? 'is-long' : 'is-short', up ? 'is-win' : 'is-loss', 'is-closed')}>
      <div className="pnl-art" style={{ backgroundImage: `url(${art})` }} aria-hidden="true" />
      <div className="pnl-shade" />
      <div className="pnl-card-top">
        <span className="pnl-asset"><Token symbol={t.base} size={34} /><span><strong>{t.base}<i>/{t.quote}</i></strong><small>{marketTypeLabel(t.marketType)}</small></span></span>
        <span className={cn('pnl-closed-badge', up ? 'is-win' : 'is-loss')}>{reasonShort[t.reason] ?? 'LUKKET'}</span>
      </div>
      <div className="pnl-card-tags">
        <span className={cn('pnl-side', t.side === 'long' ? 'is-long' : 'is-short')}>{sideText(t.side)}</span>
        <span className="pnl-lev">{t.leverage}x</span>
        <span className="pnl-reason">{reasonLabel[t.reason]}</span>
        {t.botName && <span className="pnl-bot"><Bot size={11} /> {t.botName}</span>}
      </div>
      <div className="pnl-result">
        <span className="pnl-result-label">Resultat efter gebyrer og funding</span>
        <strong className={cn('pnl-result-big', up ? 'text-positive' : 'text-negative')}>{signed(t.roi)}%</strong>
        <span className={cn('pnl-result-usd', up ? 'text-positive' : 'text-negative')}>{signed(t.netPnl)} USD</span>
      </div>
      <dl className="pnl-facts">
        <div><dt>Indgang</dt><dd>{formatPrice(t.entry, t.decimals)}</dd></div>
        <div><dt>Udgang</dt><dd>{formatPrice(t.exit, t.decimals)}</dd></div>
        <div><dt>Gebyrer</dt><dd>{formatPrice(t.fees, 2)}</dd></div>
        <div><dt>Funding</dt><dd className={t.funding >= 0 ? 'text-positive' : 'text-negative'}>{signed(t.funding)}</dd></div>
      </dl>
      <div className="pnl-card-bottom">
        <span><Clock3 size={11} /> {duration(t.openedAt, t.closedAt)}</span>
        <span>{when(t.closedAt)}</span>
      </div>
    </article>
  );
}

function EmptyCards({ art, text, hint }: { art: string; text: string; hint: string }) {
  return (
    <div className="pnl-empty">
      <div className="pnl-empty-art" style={{ backgroundImage: `url(${art})` }} aria-hidden="true" />
      <div className="pnl-empty-text">
        <strong>{text}</strong>
        <span>{hint}</span>
      </div>
    </div>
  );
}
