import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Bot,
  Braces,
  CandlestickChart,
  Check,
  Gauge,
  History,
  Maximize2,
  Minimize2,
  Percent,
  Radar,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type { Kline } from '../lib/aster';
import { formatPrice } from '../lib/format';
import type { Account, Position, Trade } from '../lib/paper';
import * as paper from '../lib/paper';
import type { PineChart } from '../lib/pine';
import { usePreference } from '../lib/storage';
import { cn } from '../utils/cn';
import type { PaperTab } from './PaperDock';
import type { PnlCardFocus } from './PnlCards';
import PinePanel, { type PinePanelProps } from './PinePanel';
import VipPanel from './VipPanel';

export type BottomTab = 'handel' | 'marked' | 'pine' | 'funding' | 'arbitrage' | 'arbbot' | 'vip';

const TABS: { id: BottomTab; label: string; short?: string; icon: ReactNode }[] = [
  { id: 'handel', label: 'Handel & historik', short: 'Handel', icon: <History size={15} /> },
  { id: 'marked', label: 'Marked', icon: <Gauge size={15} /> },
  { id: 'pine', label: 'Pine Script', short: 'Pine', icon: <Braces size={15} /> },
  { id: 'funding', label: 'Funding rates', short: 'Funding', icon: <Percent size={14} /> },
  { id: 'arbitrage', label: 'FR Arbitrage', short: 'Arbitrage', icon: <Radar size={14} /> },
  { id: 'arbbot', label: 'Arb-bot', icon: <Bot size={14} /> },
  { id: 'vip', label: 'VIP', icon: <Sparkles size={14} /> },
];

const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}`;
const when = (ms: number) => new Date(ms).toLocaleString('da-DK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const reasonText: Record<string, string> = {
  manuel: 'Manuel', 'stop-loss': 'Stop-loss', 'take-profit': 'Take-profit', likvideret: 'Likvideret',
};

interface JournalProps {
  account: Account;
  marks: Record<string, number>;
  scope: 'practice' | 'league';
  canSwitchScope: boolean;
  onScope: (scope: 'practice' | 'league') => void;
  season?: string;
  onOpenPaper: (tab?: PaperTab) => void;
  onOpenCards: (focus?: PnlCardFocus | null) => void;
  onSelectMarket: (id: string, timeSec?: number) => void;
  onUpdateStops: (positionId: string, sl: number | null, tp: number | null) => void;
  onClosePosition: (positionId: string) => void;
}

function Journal({
  account, marks, scope, canSwitchScope, onScope, season, onOpenPaper, onOpenCards, onSelectMarket, onUpdateStops, onClosePosition,
}: JournalProps) {
  const stats = useMemo(() => paper.statsOf(account.trades), [account.trades]);
  const equity = useMemo(() => paper.equity(account, marks), [account, marks]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [slDraft, setSlDraft] = useState('');
  const [tpDraft, setTpDraft] = useState('');
  const [stopError, setStopError] = useState('');
  const [showAllTrades, setShowAllTrades] = useState(false);

  const positions = account.positions;
  const sortedTrades = useMemo(() => [...account.trades].sort((a, b) => b.closedAt - a.closedAt), [account.trades]);
  const trades = showAllTrades ? sortedTrades : sortedTrades.slice(0, 60);

  const startEdit = (p: Position) => {
    if (editingId === p.id) {
      setEditingId(null);
      setStopError('');
      return;
    }
    setEditingId(p.id);
    setSlDraft(p.sl === null ? '' : String(p.sl));
    setTpDraft(p.tp === null ? '' : String(p.tp));
    setStopError('');
  };

  const commitEdit = (p: Position) => {
    if (p.closing) {
      setStopError('Positionen er ved at lukke og kan ikke længere ændres.');
      return;
    }
    const sl = paper.parseOptionalPrice(slDraft);
    const tp = paper.parseOptionalPrice(tpDraft);
    if (!sl.valid || !tp.valid) {
      setStopError('Indtast gyldige priser over 0, eller lad feltet stå tomt for at fjerne niveauet.');
      return;
    }
    const err = paper.validateStops(p, sl.value, tp.value);
    if (err) {
      setStopError(err);
      return;
    }
    onUpdateStops(p.id, sl.value, tp.value);
    setEditingId(null);
    setStopError('');
  };

  return (
    <div className="journal">
      <div className="journal-head">
        <div className="flex items-center gap-2">
          <strong>Paper trading</strong>
          {canSwitchScope ? (
            <div className="scope-switch" role="group" aria-label="Vælg paper-konto">
              <button type="button" className={cn(scope === 'league' && 'is-active')} onClick={() => onScope('league')}>Liga</button>
              <button type="button" className={cn(scope === 'practice' && 'is-active')} onClick={() => onScope('practice')}>Øve</button>
            </div>
          ) : <span className="scope-note">Øvekonto</span>}
          {scope === 'league' && season && <span className="scope-note">Sæson {season}</span>}
        </div>
        <div className="journal-stats">
          <span>Equity <b>{formatPrice(equity, 2)}</b></span>
          <span>Handler <b>{stats.count}</b></span>
          <span>Gevinst <b>{stats.count ? `${stats.winRate.toFixed(0)}%` : '-'}</b></span>
          <span>Netto <b className={stats.net >= 0 ? 'text-positive' : 'text-negative'}>{signed(stats.net)}</b></span>
          {account.orders.length > 0 && (
            <button type="button" className="j-orders-btn" onClick={() => onOpenPaper('orders')}>
              Ordrer <b>{account.orders.length}</b>
            </button>
          )}
          <button type="button" className="text-accent hover:underline" onClick={() => onOpenPaper('ticket')}>Åbn Paper trading</button>
          <button type="button" className="pnl-open-btn" onClick={() => onOpenCards(null)}>Alle PnL-kort</button>
        </div>
      </div>
      <div className="journal-grid">
        <section>
          <h4>Åbne positioner <span>{positions.length}</span></h4>
          {positions.length === 0 && <p className="journal-empty">Ingen åbne positioner. Åbn Paper trading for at handle.</p>}
          <ul className="journal-list">
            {positions.map((p: Position) => {
              const mark = marks[p.marketId] ?? p.entry;
              const u = paper.unrealized(p, mark);
              const roi = p.margin > 0 ? (u / p.margin) * 100 : 0;
              const isEditing = editingId === p.id;
              const openSec = Math.floor(p.openedAt / 1000);
              return (
                <li key={p.id} className={cn(isEditing && 'is-editing')}>
                  <div className="j-row">
                    <button
                      type="button"
                      className="j-main"
                      onClick={() => onSelectMarket(p.marketId, openSec)}
                      title="Åbn position på grafen"
                    >
                      <span className="j-name">
                        <b>{p.base}</b>/{p.quote}
                        <em className={p.side === 'long' ? 'is-long' : 'is-short'}>{p.side === 'long' ? 'Long' : 'Short'} {p.leverage}x</em>
                        {p.botName && <span className="j-bot-dot" title={`Bot: ${p.botName}`}><Bot size={11} /></span>}
                      </span>
                      <span className="j-meta">
                        {formatPrice(p.entry, p.decimals)} → {formatPrice(mark, p.decimals)}
                        {p.sl !== null && <span className="j-stop is-sl"> SL {formatPrice(p.sl, p.decimals)}</span>}
                        {p.tp !== null && <span className="j-stop is-tp"> TP {formatPrice(p.tp, p.decimals)}</span>}
                        {p.liq !== null ? ` · liq ${formatPrice(p.liq, p.decimals)}` : ''}
                      </span>
                      <span className={cn('j-pnl', u >= 0 ? 'text-positive' : 'text-negative')}>
                        {signed(u)} <small>({signed(roi, 1)}%)</small>
                      </span>
                    </button>
                    <div className="j-actions">
                      <button
                        type="button"
                        className="j-act"
                        onClick={() => onSelectMarket(p.marketId, openSec)}
                        title="Vis på grafen"
                        aria-label={`Vis ${p.base} på grafen`}
                      >
                        <CandlestickChart size={12} />
                      </button>
                      <button
                        type="button"
                        className={cn('j-act is-text', isEditing && 'is-active')}
                        disabled={!!p.closing}
                        onClick={() => startEdit(p)}
                        title="Redigér stop-loss og take-profit"
                      >
                        <SlidersHorizontal size={11} /><span>SL/TP</span>
                      </button>
                      <button
                        type="button"
                        className="j-act is-pnl"
                        onClick={() => onOpenCards({ kind: 'open', id: p.id })}
                        title="Åbn PnL-kort for denne position"
                      >
                        <Sparkles size={11} /><span>PnL</span>
                      </button>
                      <button
                        type="button"
                        className="j-act is-close"
                        disabled={!!p.closing}
                        onClick={() => onClosePosition(p.id)}
                        title={p.closing ? 'Lukker…' : 'Luk position til markedet'}
                        aria-label={`Luk ${p.base} position`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                  {isEditing && (
                    <div className="j-stop-editor">
                      <label>
                        <span>SL</span>
                        <input
                          inputMode="decimal"
                          value={slDraft}
                          placeholder="Tom = fjern"
                          onChange={e => { setSlDraft(e.target.value); setStopError(''); }}
                          onKeyDown={e => { if (e.key === 'Enter') commitEdit(p); if (e.key === 'Escape') setEditingId(null); }}
                        />
                      </label>
                      <label>
                        <span>TP</span>
                        <input
                          inputMode="decimal"
                          value={tpDraft}
                          placeholder="Tom = fjern"
                          onChange={e => { setTpDraft(e.target.value); setStopError(''); }}
                          onKeyDown={e => { if (e.key === 'Enter') commitEdit(p); if (e.key === 'Escape') setEditingId(null); }}
                        />
                      </label>
                      <button type="button" className="j-stop-save" onClick={() => commitEdit(p)}>
                        <Check size={12} /> Gem
                      </button>
                      <button type="button" className="j-stop-cancel" onClick={() => { setEditingId(null); setStopError(''); }}>
                        Annullér
                      </button>
                      {stopError && <p className="j-stop-err">{stopError}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <section>
          <h4>Afsluttede handler <span>{stats.count}</span></h4>
          {trades.length === 0 && <p className="journal-empty">Ingen afsluttede handler endnu.</p>}
          <ul className="journal-list">
            {trades.map((t: Trade) => {
              const openSec = Math.floor(t.openedAt / 1000);
              return (
                <li key={t.id}>
                  <div className="j-row">
                    <button
                      type="button"
                      className="j-main"
                      onClick={() => onSelectMarket(t.marketId, openSec)}
                      title="Se denne handel på grafen"
                    >
                      <span className="j-name">
                        <b>{t.base}</b>/{t.quote}
                        <em className={t.side === 'long' ? 'is-long' : 'is-short'}>{t.side === 'long' ? 'Long' : 'Short'} {t.leverage}x</em>
                        {t.botName && <span className="j-bot-dot" title={`Bot: ${t.botName}`}><Bot size={11} /></span>}
                      </span>
                      <span className="j-meta">{formatPrice(t.entry, t.decimals)} → {formatPrice(t.exit, t.decimals)} · {reasonText[t.reason] ?? t.reason} · {when(t.closedAt)}</span>
                      <span className={cn('j-pnl', t.netPnl >= 0 ? 'text-positive' : 'text-negative')}>{signed(t.netPnl)} <small>({signed(t.roi, 1)}%)</small></span>
                    </button>
                    <div className="j-actions">
                      <button
                        type="button"
                        className="j-act"
                        onClick={() => onSelectMarket(t.marketId, openSec)}
                        title="Se handel på grafen"
                        aria-label={`Se ${t.base} handel på grafen`}
                      >
                        <CandlestickChart size={12} />
                      </button>
                      <button
                        type="button"
                        className="j-act is-pnl"
                        onClick={() => onOpenCards({ kind: 'closed', id: t.id })}
                        title="Åbn PnL-kort for denne handel"
                      >
                        <Sparkles size={11} /><span>PnL</span>
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
            {!showAllTrades && sortedTrades.length > 60 && (
              <li className="py-1.5 text-center">
                <button type="button" className="text-[11px] text-accent hover:underline" onClick={() => setShowAllTrades(true)}>
                  Vis alle {sortedTrades.length} handler
                </button>
              </li>
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}

interface Props extends JournalProps {
  tab: BottomTab;
  onTab: (tab: BottomTab) => void;
  arbRunning: boolean;
  arbOpenCount: number;
  arbReadyCount: number;
  marketKey: string;
  getCandles: () => Kline[];
  barRev: number;
  onPine: (chart: PineChart | null, key: string) => void;
  pine: Omit<PinePanelProps, 'getCandles' | 'marketKey' | 'barRev' | 'onPine'>;
  fundingView: ReactNode;
  arbitrageView: ReactNode;
  arbBotView: ReactNode;
  children: ReactNode;
}

const DATA_TABS = new Set<BottomTab>(['funding', 'arbitrage', 'arbbot']);

export default function BottomPanel(props: Props) {
  const { tab, onTab, arbRunning, arbOpenCount, arbReadyCount } = props;
  const open = props.account.positions.length;
  const [customHeight, setCustomHeight] = usePreference<number | null>('tradepulse-bottom-h-v1', null);
  const [expanded, setExpanded] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);

  const onResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = sectionRef.current?.getBoundingClientRect().height ?? 280;
    const maxH = Math.round(window.innerHeight * 0.72);
    const minH = 180;
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const next = Math.max(minH, Math.min(maxH, Math.round(startH + (startY - ev.clientY))));
      setExpanded(false);
      setCustomHeight(next);
    };
    const onUp = () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const panelStyle = expanded
    ? { height: 'min(62vh, 620px)' }
    : customHeight !== null
      ? { height: `${customHeight}px` }
      : undefined;

  return (
    <section
      ref={sectionRef}
      className={cn('bottom-panel', DATA_TABS.has(tab) && customHeight === null && !expanded && 'is-tall')}
      style={panelStyle}
      aria-label="Handel, marked, Pine Script, funding og arbitrage"
    >
      <div className="bp-resizer" onPointerDown={onResizeStart} title="Træk for at ændre højde" aria-hidden="true" />
      <div className="bp-tabs" role="tablist">
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={cn(tab === t.id && 'is-active')}
          >
            {t.icon}
            {t.short ? <><span className="hidden sm:inline">{t.label}</span><span className="sm:hidden">{t.short}</span></> : t.label}
            {t.id === 'handel' && open > 0 && <span className="bp-count">{open}</span>}
            {t.id === 'arbitrage' && arbReadyCount > 0 && <span className="bp-count is-green">{arbReadyCount}</span>}
            {t.id === 'arbbot' && arbRunning && <span className="bp-live-dot" title="Arbitrage-bot kører" />}
            {t.id === 'arbbot' && arbOpenCount > 0 && <span className="bp-count">{arbOpenCount}</span>}
          </button>
        ))}
        <span className="bp-hint hidden lg:inline">Paper-handel gemmes lokalt i denne browser</span>
        <button
          type="button"
          className="bp-expand"
          onClick={() => {
            if (expanded) {
              setExpanded(false);
            } else {
              setExpanded(true);
            }
          }}
          title={expanded ? 'Mindsk panel' : 'Udvid panel'}
          aria-label={expanded ? 'Mindsk bundpanel' : 'Udvid bundpanel'}
        >
          {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
      </div>
      <div className="bp-body">
        {tab === 'handel' && <Journal {...props} />}
        {tab === 'marked' && props.children}
        {tab === 'pine' && (
          <PinePanel getCandles={props.getCandles} marketKey={props.marketKey} barRev={props.barRev} onPine={props.onPine} {...props.pine} />
        )}
        {tab === 'funding' && props.fundingView}
        {tab === 'arbitrage' && props.arbitrageView}
        {tab === 'arbbot' && props.arbBotView}
        {tab === 'vip' && <VipPanel />}
      </div>
    </section>
  );
}
