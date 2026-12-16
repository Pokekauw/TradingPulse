import { useMemo, type ReactNode } from 'react';
import { Braces, Gauge, History } from 'lucide-react';
import type { Kline } from '../lib/aster';
import { formatPrice } from '../lib/format';
import type { Account, Position, Trade } from '../lib/paper';
import * as paper from '../lib/paper';
import type { PineChart } from '../lib/pine';
import { cn } from '../utils/cn';
import PinePanel, { type PinePanelProps } from './PinePanel';

export type BottomTab = 'handel' | 'marked' | 'pine';

const TABS: { id: BottomTab; label: string; icon: ReactNode }[] = [
  { id: 'handel', label: 'Handel & historik', icon: <History size={15} /> },
  { id: 'marked', label: 'Marked', icon: <Gauge size={15} /> },
  { id: 'pine', label: 'Pine Script', icon: <Braces size={15} /> },
];

const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}`;
const when = (ms: number) => new Date(ms).toLocaleString('da-DK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const reasonText: Record<string, string> = {
  manuel: 'Manuel', 'stop-loss': 'Stop-loss', 'take-profit': 'Take-profit', likvideret: 'Likvideret',
};

function Journal({ account, marks, scope, canSwitchScope, onScope, season, onOpenPaper, onOpenCards, onSelectMarket }: {
  account: Account;
  marks: Record<string, number>;
  scope: 'practice' | 'league';
  canSwitchScope: boolean;
  onOpenCards: () => void;
  onScope: (scope: 'practice' | 'league') => void;
  season?: string;
  onOpenPaper: () => void;
  onSelectMarket: (id: string) => void;
}) {
  const stats = useMemo(() => paper.statsOf(account.trades), [account.trades]);
  const positions = account.positions;
  const trades = account.trades.slice(0, 40);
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
          <span>Equity <b>{formatPrice(account.wallet, 2)}</b></span>
          <span>Handler <b>{stats.count}</b></span>
          <span>Gevinst <b>{stats.count ? `${stats.winRate.toFixed(0)}%` : '-'}</b></span>
          <span>Netto <b className={stats.net >= 0 ? 'text-positive' : 'text-negative'}>{signed(stats.net)}</b></span>
          <button type="button" className="text-accent hover:underline" onClick={onOpenPaper}>Åbn Paper trading</button>
          <button type="button" className="pnl-open-btn" onClick={onOpenCards}>PnL-kort</button>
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
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => onSelectMarket(p.marketId)} title="Vis på grafen">
                    <span className="j-name"><b>{p.base}</b>/{p.quote} <em className={p.side === 'long' ? 'is-long' : 'is-short'}>{p.side === 'long' ? 'Long' : 'Short'} {p.leverage}x</em></span>
                    <span className="j-meta">{formatPrice(p.entry, p.decimals)} → {formatPrice(mark, p.decimals)} · {when(p.openedAt)}{p.liq !== null ? ` · liq ${formatPrice(p.liq, p.decimals)}` : ''}</span>
                    <span className={cn('j-pnl', u >= 0 ? 'text-positive' : 'text-negative')}>{signed(u)} USD</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section>
          <h4>Afsluttede handler <span>{stats.count}</span></h4>
          {trades.length === 0 && <p className="journal-empty">Ingen afsluttede handler endnu.</p>}
          <ul className="journal-list">
            {trades.map((t: Trade) => (
              <li key={t.id}>
                <button type="button" onClick={() => onSelectMarket(t.marketId)} title="Vis på grafen">
                  <span className="j-name"><b>{t.base}</b>/{t.quote} <em className={t.side === 'long' ? 'is-long' : 'is-short'}>{t.side === 'long' ? 'Long' : 'Short'} {t.leverage}x</em></span>
                  <span className="j-meta">{formatPrice(t.entry, t.decimals)} → {formatPrice(t.exit, t.decimals)} · {reasonText[t.reason] ?? t.reason} · {when(t.closedAt)}</span>
                  <span className={cn('j-pnl', t.netPnl >= 0 ? 'text-positive' : 'text-negative')}>{signed(t.netPnl)} <small>({signed(t.roi, 1)}%)</small></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

interface Props {
  tab: BottomTab;
  onTab: (tab: BottomTab) => void;
  account: Account;
  marks: Record<string, number>;
  scope: 'practice' | 'league';
  canSwitchScope: boolean;
  onOpenCards: () => void;
  onScope: (scope: 'practice' | 'league') => void;
  season?: string;
  onOpenPaper: () => void;
  onSelectMarket: (id: string) => void;
  marketKey: string;
  getCandles: () => Kline[];
  barRev: number;
  onPine: (chart: PineChart | null, key: string) => void;
  pine: Omit<PinePanelProps, 'getCandles' | 'marketKey' | 'barRev' | 'onPine'>;
  children: ReactNode;
}

export default function BottomPanel(props: Props) {
  const { tab, onTab } = props;
  const open = props.account.positions.length;
  return (
    <section className="bottom-panel" aria-label="Handel, marked og Pine Script">
      <div className="bp-tabs" role="tablist">
        {TABS.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => onTab(t.id)}
            className={cn(tab === t.id && 'is-active')}>
            {t.icon}
            {t.id === 'handel' ? <><span className="hidden sm:inline">Handel &amp; historik</span><span className="sm:hidden">Handel</span></> : t.label}
            {t.id === 'handel' && open > 0 && <span className="bp-count">{open}</span>}
          </button>
        ))}
        <span className="bp-hint">Paper-handel gemmes lokalt i denne browser</span>
      </div>
      <div className="bp-body">
        {tab === 'handel' && (
          <Journal {...props} />
        )}
        {tab === 'marked' && props.children}
        {tab === 'pine' && (
          <PinePanel getCandles={props.getCandles} marketKey={props.marketKey} barRev={props.barRev} onPine={props.onPine} {...props.pine} />
        )}
      </div>
    </section>
  );
}
