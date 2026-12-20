import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, BarChart3, ShieldAlert } from 'lucide-react';

const plans = [
  { name: 'Trend + pullback', signal: '4h EMA 20/50 trend; enter a 1h pullback when RSI(14) reclaims 50 and volume exceeds its 20-bar average.', exit: '1.5R target; stop below the pullback low.', filters: 'ADX(14) above 20; skip if spread or funding is extreme.' },
  { name: 'Breakout + retest', signal: 'Close above the previous 20-bar high, then enter a successful retest with rising spot volume.', exit: '2R target; stop below the retest low.', filters: 'Require BTC market regime confirmation and avoid low-liquidity pairs.' },
  { name: 'Mean reversion', signal: 'In a range (ADX below 18), buy lower Bollinger Band recovery with RSI(2) below 10 and a bullish close.', exit: 'Mid-band target; stop 1 ATR below entry.', filters: 'Do not use during strong directional moves; use liquid spot pairs.' },
  { name: 'Momentum continuation', signal: 'Daily close above 20-day high, positive MACD histogram, and relative strength versus BTC.', exit: '2 ATR trailing stop; no fixed return assumption.', filters: 'Rank tokens by volume and relative strength; cap correlated exposure.' },
  { name: 'Funding-neutral carry', signal: 'Only consider a hedged spot/perpetual basis when funding and executable order-book quotes support positive net carry.', exit: 'Close if net carry turns negative or hedge diverges.', filters: 'Include fees, slippage, borrow costs and venue risk before entry.' },
];

export default function VipPanel() {
  const [selected, setSelected] = useState(0);
  const daily = useMemo(() => Array.from({ length: 21 }, (_, i) => ({ day: i + 1, value: 2 ** (i + 1) })), []);
  return <div className="vip-panel">
    <header className="vip-header"><div><div className="vip-eyebrow">VIP · STRATEGY LAB</div><h2>Five rule-based paths. No guaranteed outcomes.</h2><p>Starting with $1 and doubling every day would require a 100% return each day. This is a mathematical illustration—not a forecast, backtest, or trading recommendation.</p></div><div className="vip-target"><span>Day 21 target (hypothetical)</span><strong>$1,048,576</strong></div></header>
    <div className="vip-warning"><AlertTriangle size={17}/><span>There is no verified 21-trade winning history here. We will not fabricate past trades or claim that any strategy can double reliably. Historical performance requires timestamped market data, fees, slippage and reproducible testing.</span></div>
    <div className="vip-layout"><div className="vip-strategies"><div className="vip-section-title"><BarChart3 size={16}/> Strategy playbooks</div>{plans.map((p, i) => <button key={p.name} className={`vip-strategy ${selected === i ? 'selected' : ''}`} onClick={() => setSelected(i)}><span className="vip-index">0{i + 1}</span><span><b>{p.name}</b><small>{p.signal}</small></span>{selected === i ? <ArrowUp size={15}/> : <ArrowDown size={15}/>}</button>)}</div>
      <article className="vip-detail"><div className="vip-section-title">Selected framework <span className="vip-badge">Research template</span></div><h3>{plans[selected].name}</h3><dl><dt>Entry signal</dt><dd>{plans[selected].signal}</dd><dt>Exit and risk</dt><dd>{plans[selected].exit}</dd><dt>Filters</dt><dd>{plans[selected].filters}</dd></dl><p className="vip-note"><ShieldAlert size={16}/> Signals are conditions to evaluate, not active trade calls. Risk per trade, position sizing, and out-of-sample testing matter more than an arbitrary target.</p></article></div>
    <section className="vip-history"><div className="vip-section-title">21-day compounding illustration <span>Not historical trades</span></div><div className="vip-days">{daily.map(({day, value}) => <div className="vip-day" key={day}><span>DAY {day}</span><b>${value.toLocaleString('en-US')}</b><i style={{ height: `${Math.max(5, Math.log2(value) * 4)}px` }}/></div>)}</div><div className="vip-footnote">Each row assumes a perfect +100% daily return with no losses, fees, slippage, liquidity constraints, taxes, or withdrawals. Actual results can differ substantially, including total loss.</div></section>
  </div>;
}
