import { useMemo, useState } from 'react';
import { Bot, Clock3, History, Radio, Sparkles } from 'lucide-react';
import bullArt from '../assets/cards/bull.jpg';
import bearArt from '../assets/cards/bear.jpg';
import { marketTypeLabel } from '../lib/aster';
import { formatPrice } from '../lib/format';
import type { Account, CloseReason, Position, Trade } from '../lib/paper';
import * as paper from '../lib/paper';
import { cn } from '../utils/cn';
import Dialog from './Dialog';
import Token from './Token';

interface Props {
  account: Account;
  marks: Record<string, number>;
  accountLabel: string;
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

export default function PnlCards({ account, marks, accountLabel, onClose }: Props) {
  const [tab, setTab] = useState<Tab>(() => (account.positions.length > 0 ? 'open' : 'closed'));
  const [now] = useState(() => Date.now());
  const positions = account.positions;
  const trades = useMemo(() => [...account.trades].sort((a, b) => b.closedAt - a.closedAt), [account.trades]);
  const closedNet = useMemo(() => trades.reduce((s, t) => s + t.netPnl, 0), [trades]);
  const openPnl = useMemo(() => positions.reduce((s, p) => s + paper.unrealized(p, marks[p.marketId] ?? p.entry), 0), [positions, marks]);

  return (
    <Dialog title="PnL-kort" onClose={onClose} wide>
      <div className="pnl-head">
        <div>
          <span className="pnl-kicker"><Sparkles size={13} /> Dine paper-trades som kort</span>
          <h3>{accountLabel}</h3>
          <p>{positions.length} åbne · {trades.length} afsluttede · realiseret {signed(closedNet)} USD</p>
        </div>
        <div className="pnl-tabs" role="tablist" aria-label="Vælg PnL-kort">
          <button type="button" role="tab" aria-selected={tab === 'open'} className={cn(tab === 'open' && 'is-active')} onClick={() => setTab('open')}>
            <Radio size={14} /> Igangværende <span>{positions.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'closed'} className={cn(tab === 'closed' && 'is-active')} onClick={() => setTab('closed')}>
            <History size={14} /> Færdige <span>{trades.length}</span>
          </button>
        </div>
      </div>

      {tab === 'open' && (
        positions.length === 0 ? (
          <EmptyCards art={bullArt} text="Ingen åbne positioner endnu." hint="Åbn en paper-position, så dukker dens live PnL-kort op her." />
        ) : (
          <div className={cn('pnl-grid', positions.length === 1 && 'is-single')}>
            {positions.map(p => <OpenCard key={p.id} position={p} live={(marks[p.marketId] ?? p.entry)} now={now} />)}
          </div>
        )
      )}
      {tab === 'closed' && (
        trades.length === 0 ? (
          <EmptyCards art={bearArt} text="Ingen afsluttede handler endnu." hint="Når en position lukkes, kommer dens endelige resultatkort her." />
        ) : (
          <div className={cn('pnl-grid', trades.length === 1 && 'is-single')}>
            {trades.map(t => <ClosedCard key={t.id} trade={t} />)}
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
        <span>{p.liq !== null ? `Liq. ${formatPrice(p.liq, p.decimals)}` : 'Spot · 1x'}</span>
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
