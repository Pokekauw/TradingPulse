import { useEffect, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { MarketInfo } from '../lib/aster';
import { formatPrice } from '../lib/format';
import { toPaperMarket } from '../hooks/usePaper';
import * as paper from '../lib/paper';
import type { Account, CloseReason, Depth, OrderInput, Quote, Side, Kind } from '../lib/paper';
import { cn } from '../utils/cn';

type Tab = 'ticket' | 'positions' | 'orders' | 'history' | 'account';

interface LeagueInfo {
  season: string;
  resetLabel: string;
  startDkk: number;
  rate: number;
}

export interface PaperOrderDraft {
  id: number;
  side: Side;
  kind: Kind;
  limit?: number;
}

interface Props {
  open: boolean;
  onDismiss: () => void;
  market: MarketInfo;
  account: Account;
  marks: Record<string, number>;
  quote: Quote | null;
  book: { depth: Depth | null; at: number };
  scope: 'practice' | 'league';
  scopeAvailable: boolean;
  onScope?: (scope: 'practice' | 'league') => void;
  league?: LeagueInfo | null;
  draft?: PaperOrderDraft | null;
  onMarket: (input: OrderInput) => Promise<string | null>;
  onLimit: (input: OrderInput) => Promise<string | null>;
  onClosePosition: (id: string) => void;
  onUpdateStops: (id: string, sl: number | null, tp: number | null) => void;
  onCancelOrder: (id: string) => void;
  onReset: (startCapital: number) => void;
  onFees: (taker: number, maker: number) => void;
}

const num = (s: string) => {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
};
const parseOptionalPrice = (s: string): { valid: boolean; value: number | null } => {
  if (!s.trim()) return { valid: true, value: null };
  const value = Number(s.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? { valid: true, value } : { valid: false, value: null };
};
const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}`;
const tone = (v: number) => (v >= 0 ? 'text-positive' : 'text-negative');

export default function PaperDock({
  open, onDismiss, market, account, marks, quote, book, scope, scopeAvailable, onScope, league, draft,
  onMarket, onLimit, onClosePosition, onUpdateStops, onCancelOrder, onReset, onFees,
}: Props) {
  const [tab, setTab] = useState<Tab>('ticket');
  const [side, setSide] = useState<Side>('long');
  const [kind, setKind] = useState<Kind>('market');
  const [margin, setMargin] = useState('100');
  const [leverage, setLeverage] = useState(10);
  const [limit, setLimit] = useState('');
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [editingStopsId, setEditingStopsId] = useState<string | null>(null);
  const [stopDraft, setStopDraft] = useState({ sl: '', tp: '' });
  const [stopError, setStopError] = useState('');
  const [startText, setStartText] = useState(String(account.startCapital));
  const [takerText, setTakerText] = useState(String(account.takerFee * 100));
  const [makerText, setMakerText] = useState(String(account.makerFee * 100));

  const leveraged = market.marketType === 'futures';
  const spot = !leveraged;
  const pm = toPaperMarket(market);
  const mid = quote ? (quote.bid + quote.ask) / 2 : Number.NaN;
  const free = paper.freeFunds(account, marks);
  const equity = paper.equity(account, marks);
  const used = paper.marginInUse(account);
  const unrealized = equity - account.wallet;

  useEffect(() => {
    setLimit('');
    setSl('');
    setTp('');
    setMessage(null);
  }, [market.id, scope]);
  useEffect(() => {
    setMessage(null);
  }, [kind]);
  useEffect(() => {
    setTab('ticket');
    setEditingStopsId(null);
    setStopError('');
  }, [scope]);

  // Udfyld ordrevinduet når brugeren vælger en handel via højreklik på grafen.
  useEffect(() => {
    if (!draft) return;
    setTab('ticket');
    setSide(spot ? 'long' : draft.side);
    setKind(draft.kind);
    if (draft.kind === 'limit' && draft.limit !== undefined && Number.isFinite(draft.limit)) {
      setLimit(draft.limit.toFixed(market.decimals));
    }
    setMessage(null);
  }, [draft, spot, market.decimals]);

  useEffect(() => {
    if (kind === 'limit' && !limit && Number.isFinite(mid)) setLimit(mid.toFixed(market.decimals));
  }, [kind, mid, limit, market.decimals]);

  if (!open) return null;

  const lev = spot ? 1 : leverage;
  const input: OrderInput = {
    market: pm,
    side: spot ? 'long' : side,
    kind,
    margin: parseFloat(margin.replace(',', '.')) || 0,
    leverage: lev,
    limit: kind === 'limit' ? num(limit) : null,
    sl: num(sl),
    tp: num(tp),
  };
  const pv = paper.previewOpen(account, input, book.depth, quote, marks);
  const dec = market.decimals;

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    const err = kind === 'market' ? await onMarket(input) : await onLimit(input);
    setBusy(false);
    setMessage(err ? { text: err, ok: false } : {
      text: kind === 'market' ? 'Ordren er fyldt.' : 'Limitordren er lagt i bogen.',
      ok: true,
    });
  };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'ticket', label: 'Handel' },
    { id: 'positions', label: 'Positioner', count: account.positions.length },
    { id: 'orders', label: 'Ordrer', count: account.orders.length },
    { id: 'history', label: 'Historik', count: account.trades.length },
    { id: 'account', label: 'Konto' },
  ];
  const stats = paper.statsOf(account.trades);
  const sourceNote = market.provider === 'tv'
    ? 'Kursen er midt mellem bid og ask fra TradingView. Der er ingen Aster-ordrebog, så fyldningen sker til top-of-book med et lille tillæg for køb og afslag for salg.'
    : 'Markedsordrer går op i Asters ordrebog med estimeret slippage. Likvidering og stop-loss ses mod bid/ask.';

  const savePositionStops = (position: paper.Position) => {
    if (position.closing) {
      setStopError('Positionen er ved at lukke og kan ikke længere ændres.');
      return;
    }
    const sl = parseOptionalPrice(stopDraft.sl);
    const tp = parseOptionalPrice(stopDraft.tp);
    if (!sl.valid || !tp.valid) {
      setStopError('Indtast gyldige priser over 0, eller lad feltet stå tomt for at fjerne niveauet.');
      return;
    }
    const error = paper.validateStops(position, sl.value, tp.value);
    if (error) {
      setStopError(error);
      return;
    }
    onUpdateStops(position.id, sl.value, tp.value);
    setEditingStopsId(null);
    setStopError('');
  };

  return (
    <aside className="paper-dock" aria-label="Paper trading">
      <header className="paper-head">
        <div>
          <strong>Paper trading</strong>
          <span className="paper-badge">{scope === 'league' ? 'Liga' : 'Simuleret'}</span>
        </div>
        <button type="button" className="icon-button" onClick={onDismiss} aria-label="Luk paper trading">
          <X size={17} />
        </button>
      </header>

      {scopeAvailable && onScope && (
        <div className="scope-switch paper-scope" role="group" aria-label="Vælg paper-konto">
          <button type="button" className={cn(scope === 'league' && 'is-active')} onClick={() => onScope('league')}>Liga</button>
          <button type="button" className={cn(scope === 'practice' && 'is-active')} onClick={() => onScope('practice')}>Øve</button>
        </div>
      )}

      <nav className="paper-tabs" role="tablist">
        {tabs.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn(tab === t.id && 'is-active')}>
            {t.label}
            {t.count ? <span>{t.count}</span> : null}
          </button>
        ))}
      </nav>

      <div className="paper-body">
        {tab === 'ticket' && (
          <div className="grid gap-3">
            <div className="quote-line">
              <span>Bid <b className="text-positive">{quote ? formatPrice(quote.bid, dec) : '-'}</b></span>
              <span>Ask <b className="text-negative">{quote ? formatPrice(quote.ask, dec) : '-'}</b></span>
              <span className="text-muted">{market.provider === 'tv' ? 'TradingView' : 'Aster'} {book.at ? new Date(book.at).toLocaleTimeString('da-DK', { timeZone: 'UTC' }) : '-'} UTC</span>
            </div>

            <div className="seg two" role="group" aria-label="Retning">
              <button type="button" className={cn((side === 'long' || spot) && 'is-long')} onClick={() => setSide('long')}>{spot ? 'Køb' : 'Long'}</button>
              {!spot && <button type="button" className={cn(side === 'short' && 'is-short')} onClick={() => setSide('short')}>Short</button>}
            </div>

            <div className="seg two" role="group" aria-label="Ordretype">
              <button type="button" className={cn(kind === 'market' && 'is-active')} onClick={() => setKind('market')}>Marked</button>
              <button type="button" className={cn(kind === 'limit' && 'is-active')} onClick={() => setKind('limit')}>Limit</button>
            </div>

            <Field label="Margin (USD)" hint={`Fri: ${formatPrice(free, 2)}`}>
              <input className="paper-input" inputMode="decimal" value={margin} onChange={e => setMargin(e.target.value)} />
              <div className="chips">
                {[10, 25, 50, 100].map(p => (
                  <button key={p} type="button" onClick={() => setMargin(String(Math.max(0, Math.floor(free * p) / 100)))}>{p}%</button>
                ))}
              </div>
            </Field>

            {!spot && (
              <Field label="Gearing" hint={<b className="font-mono text-accent">{leverage}x</b>}>
                <input type="range" min={1} max={100} value={leverage} onChange={e => setLeverage(Number(e.target.value))}
                  className="w-full accent-[#ffc536]" aria-label="Gearing" />
                <div className="chips">
                  {paper.LEVERAGE_PRESETS.map(p => (
                    <button key={p} type="button" className={cn(leverage === p && 'is-active')} onClick={() => setLeverage(p)}>{p}x</button>
                  ))}
                </div>
              </Field>
            )}

            {kind === 'limit' && (
              <Field label="Limitpris (USD)">
                <input className="paper-input" inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value)} />
              </Field>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Field label="Stop-loss">
                <input className="paper-input" inputMode="decimal" value={sl} placeholder="Valgfri" onChange={e => setSl(e.target.value)} />
              </Field>
              <Field label="Take-profit">
                <input className="paper-input" inputMode="decimal" value={tp} placeholder="Valgfri" onChange={e => setTp(e.target.value)} />
              </Field>
            </div>

            <div className="preview-box">
              <Row label="Pris (gns. fyldning)" value={pv.entry !== null ? formatPrice(pv.entry, dec) : '-'} />
              <Row label={market.provider === 'tv' ? 'Spread-tillæg' : 'Slippage mod bogen'} value={pv.entry !== null ? `${pv.slippagePct.toFixed(3)}%` : '-'} />
              <Row label="Position" value={pv.notional ? `${formatPrice(pv.notional, 2)} USD` : '-'} />
              <Row label="Størrelse" value={pv.qty ? `${formatPrice(pv.qty, 4)} ${market.base}` : '-'} />
              <Row label="Gebyr" value={pv.fee ? `${formatPrice(pv.fee, 3)} USD` : '-'} />
              {!spot && <Row label="Likvideringspris" value={pv.liq !== null ? formatPrice(pv.liq, dec) : '-'} tone="text-negative" />}
              <Row label="Fyldt" value={pv.entry !== null ? `${Math.round(pv.fraction * 100)}% · ${pv.levels} ${market.provider === 'tv' ? 'niveau' : 'niveauer'}` : '-'} />
            </div>

            {pv.errors.map(e => <p key={e} className="notice bad">{e}</p>)}
            {pv.warnings.map(w => <p key={w} className="notice warn">{w}</p>)}

            <button type="button" disabled={busy || !pv.ok} onClick={submit} className={cn('submit', side === 'long' || spot ? 'is-long' : 'is-short')}>
              {busy ? 'Behandler…' : kind === 'market'
                ? `${spot ? 'Køb' : side === 'long' ? 'Long' : 'Short'} ${spot ? '' : `${lev}x `}til markedet`
                : `Læg ${spot || side === 'long' ? 'køb' : 'salg'}sordre`}
            </button>
            {message && <p className={cn('notice', message.ok ? 'ok' : 'bad')}>{message.text}</p>}
            <p className="muted-note">{sourceNote}</p>
          </div>
        )}

        {tab === 'positions' && (
          <div className="grid gap-2">
            {account.positions.length === 0 && <Empty text="Ingen åbne positioner." />}
            {account.positions.map(p => {
              const mark = marks[p.marketId] ?? p.entry;
              const u = paper.unrealized(p, mark);
              const roi = p.margin > 0 ? (u / p.margin) * 100 : 0;
              const dist = p.liq !== null ? Math.abs(mark - p.liq) / mark * 100 : null;
              const d = p.decimals;
              return (
                <div key={p.id} className="list-card">
                  <div className="flex items-center justify-between">
                    <strong>{p.base}/{p.quote} <span className={cn('side-tag', p.side === 'long' ? 'is-long' : 'is-short')}>{p.side === 'long' ? 'Long' : 'Short'} {p.leverage}x</span></strong>
                    {p.closing ? <span className="text-muted text-[11px]">Lukker…</span> : null}
                  </div>
                  <div className="card-grid">
                    <span>Indgang<b>{formatPrice(p.entry, d)}</b></span>
                    <span>Mark<b>{formatPrice(mark, d)}</b></span>
                    <span>PnL<b className={tone(u)}>{signed(u)} · {signed(roi, 1)}%</b></span>
                    <span>Margin<b>{formatPrice(p.margin, 2)}</b></span>
                    {p.liq !== null && <span>Likvidering<b className="text-negative">{formatPrice(p.liq, d)}{dist !== null ? ` (${dist.toFixed(1)}%)` : ''}</b></span>}
                    <span>Funding<b className={tone(p.funding)}>{signed(p.funding, 3)}</b></span>
                    <span>Stop<b>{p.sl !== null ? formatPrice(p.sl, d) : '-'}</b></span>
                    <span>Take-profit<b>{p.tp !== null ? formatPrice(p.tp, d) : '-'}</b></span>
                  </div>
                  {editingStopsId === p.id && (
                    <div className="mt-2 grid gap-2 rounded-lg border border-[#2b3445] bg-[#0c1017] p-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Stop-loss">
                          <input className="paper-input" inputMode="decimal" value={stopDraft.sl}
                            placeholder="Tom = fjern" onChange={event => { setStopDraft(prev => ({ ...prev, sl: event.target.value })); setStopError(''); }} />
                        </Field>
                        <Field label="Take-profit">
                          <input className="paper-input" inputMode="decimal" value={stopDraft.tp}
                            placeholder="Tom = fjern" onChange={event => { setStopDraft(prev => ({ ...prev, tp: event.target.value })); setStopError(''); }} />
                        </Field>
                      </div>
                      <p className="text-[10.5px] leading-relaxed text-muted">Tomme felter fjerner det pågældende niveau. Stop-loss skal være før likvidering.</p>
                      {stopError && <p className="notice bad">{stopError}</p>}
                      <div className="flex gap-2">
                        <button type="button" className="ghost-btn flex-1" onClick={() => savePositionStops(p)}>Gem SL/TP</button>
                        <button type="button" className="ghost-btn" onClick={() => { setEditingStopsId(null); setStopError(''); }}>Annullér</button>
                      </div>
                    </div>
                  )}
                  <div className="mt-2 flex gap-2">
                    <button type="button" className="ghost-btn flex-1" disabled={!!p.closing}
                      onClick={() => {
                        setEditingStopsId(p.id);
                        setStopDraft({ sl: p.sl === null ? '' : String(p.sl), tp: p.tp === null ? '' : String(p.tp) });
                        setStopError('');
                      }}>
                      Ret SL/TP
                    </button>
                    <button type="button" className="ghost-btn flex-1" disabled={!!p.closing} onClick={() => onClosePosition(p.id)}>Luk til markedet</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'orders' && (
          <div className="grid gap-2">
            {account.orders.length === 0 && <Empty text="Ingen åbne limitordrer. De reserverer margin, indtil de fyldes." />}
            {account.orders.map(o => (
              <div key={o.id} className="list-card">
                <div className="flex items-center justify-between">
                  <strong>{o.base}/{o.quote} <span className={cn('side-tag', o.side === 'long' ? 'is-long' : 'is-short')}>{o.side === 'long' ? 'Køb' : 'Salg'} {o.leverage}x</span></strong>
                  <button type="button" className="text-[11.5px] text-negative hover:underline" onClick={() => onCancelOrder(o.id)}>Annullér</button>
                </div>
                <div className="card-grid">
                  <span>Limit<b>{formatPrice(o.limit, o.decimals)}</b></span>
                  <span>Margin<b>{formatPrice(o.margin, 2)}</b></span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'history' && (
          <div className="grid gap-3">
            <div className="stat-grid">
              <Stat label="Handler" value={String(stats.count)} />
              <Stat label="Gevinst" value={stats.count ? `${stats.winRate.toFixed(0)}%` : '-'} tone={stats.winRate >= 50 ? 'text-positive' : 'text-negative'} />
              <Stat label="Netto" value={signed(stats.net)} tone={tone(stats.net)} />
              <Stat label="Gebyrer" value={formatPrice(stats.fees, 2)} />
              <Stat label="Funding" value={signed(stats.funding)} tone={tone(stats.funding)} />
              <Stat label="Gns. slippage" value={`${stats.avgSlip.toFixed(3)}%`} />
            </div>
            {account.trades.length === 0 && <Empty text="Ingen afsluttede handler endnu." />}
            {account.trades.slice(0, 60).map(t => (
              <div key={t.id} className="list-card compact">
                <div className="flex items-center justify-between">
                  <span className="text-[12px]"><b>{t.base}</b> <span className={cn('side-tag', t.side === 'long' ? 'is-long' : 'is-short')}>{t.side === 'long' ? 'Long' : 'Short'} {t.leverage}x</span></span>
                  <b className={cn('font-mono text-[12.5px]', tone(t.netPnl))}>{signed(t.netPnl)} USD</b>
                </div>
                <div className="flex justify-between text-[11px] text-muted">
                  <span>{formatPrice(t.entry, t.decimals)} → {formatPrice(t.exit, t.decimals)}</span>
                  <span>{reasonText(t.reason)} · {signed(t.roi, 1)}% af margin</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'account' && (
          <div className="grid gap-3">
            <div className="stat-grid">
              <Stat label="Saldo" value={formatPrice(account.wallet, 2)} />
              <Stat label="Equity" value={formatPrice(equity, 2)} />
              <Stat label="Fri margin" value={formatPrice(free, 2)} />
              <Stat label="Margin i brug" value={formatPrice(used, 2)} />
              <Stat label="Urealiseret" value={signed(unrealized)} tone={tone(unrealized)} />
              <Stat label="Realiseret" value={signed(account.wallet - account.startCapital)} tone={tone(account.wallet - account.startCapital)} />
            </div>

            {scope === 'league' && league ? (
              <div className="list-card">
                <strong className="text-[12.5px]">Ligakonto · {league.season}</strong>
                <p className="muted-note">Start {formatPrice(league.startDkk, 0)} kr. den 1. i måneden. Kontoen nulstilles automatisk {league.resetLabel}. Formuen omregnes til DKK med USD/DKK {formatPrice(league.rate, 4)}.</p>
                <p className="muted-note">Saldoen her er i USD. Se stilling, historik og eksport under Liga i topbaren.</p>
              </div>
            ) : (
              <div className="list-card">
                <strong className="text-[12.5px]">Startkapital (øvekonto)</strong>
                <div className="flex gap-2">
                  <input className="paper-input" inputMode="decimal" value={startText} onChange={e => setStartText(e.target.value)} />
                  <button type="button" className="ghost-btn nowrap" onClick={() => {
                    const v = num(startText);
                    if (v && window.confirm('Nulstil øvekontoen? Positioner, ordrer og historik slettes.')) onReset(v);
                  }}>Nulstil</button>
                </div>
                <p className="muted-note">Nulstilling sletter øvekontoens positioner, ordrer og handler i denne browser.</p>
              </div>
            )}

            <div className="list-card">
              <strong className="text-[12.5px]">Gebyrer (%)</strong>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Taker">
                  <input className="paper-input" inputMode="decimal" value={takerText} onChange={e => setTakerText(e.target.value)} />
                </Field>
                <Field label="Maker">
                  <input className="paper-input" inputMode="decimal" value={makerText} onChange={e => setMakerText(e.target.value)} />
                </Field>
              </div>
              <button type="button" className="ghost-btn" onClick={() => {
                const t = parseFloat(takerText.replace(',', '.'));
                const m = parseFloat(makerText.replace(',', '.'));
                if (Number.isFinite(t) && Number.isFinite(m) && t >= 0 && m >= 0) onFees(t / 100, m / 100);
              }}>Gem gebyrer</button>
              <p className="muted-note">Standard er 0,05% taker og 0,02% maker. Ret det til dine faktiske satser. Gebyrerne gælder den viste konto.</p>
            </div>

            <div className="list-card text-[11.5px] leading-relaxed text-muted">
              <strong className="mb-1 block text-[12.5px] text-[#e8edf5]">Sådan er den realistisk</strong>
              Krypto og tokeniserede aktiver fyldes mod Asters ordrebog, niveau for niveau. Aktier og valuta har ingen Aster-ordrebog og fyldes i stedet til den aktuelle bid/ask med et lille spreadtillæg. Limitordrer fyldes først, når kursen passerer prisen. Stop og likvidering følger bid/ask og markpris. Funding betales på afregningstidspunkterne. Gearing op til 100x beregnes med Asters vedligeholdelsesmargin. Den maksimale gearing pr. marked kan ikke læses offentligt, så ordrer der likviderer ved åbning afvises.
            </div>
          </div>
        )}
      </div>

      <footer className="paper-foot">
        <span>Equity <b>{formatPrice(equity, 2)}</b></span>
        <span>Fri <b>{formatPrice(free, 2)}</b></span>
      </footer>
    </aside>
  );
}

function reasonText(r: CloseReason) {
  return { manuel: 'Manuel', 'stop-loss': 'Stop-loss', 'take-profit': 'Take-profit', likvideret: 'Likvideret' }[r];
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}{hint && <em>{hint}</em>}</span>
      {children}
    </label>
  );
}

function Row({ label, value, tone: t }: { label: string; value: string; tone?: string }) {
  return (
    <div className="preview-row">
      <span>{label}</span>
      <b className={cn('font-mono', t)}>{value}</b>
    </div>
  );
}

function Stat({ label, value, tone: t }: { label: string; value: string; tone?: string }) {
  return (
    <div className="stat-cell">
      <span>{label}</span>
      <b className={cn('font-mono', t)}>{value}</b>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-[12px] text-muted">{text}</p>;
}
