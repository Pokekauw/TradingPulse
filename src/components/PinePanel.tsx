import { useEffect, useRef, useState } from 'react';
import { Bot, Play, Save, Square, Trash2 } from 'lucide-react';
import type { Kline } from '../lib/aster';
import { formatPrice } from '../lib/format';
import { PINE_EXAMPLES, pineToChart, runPine, type PineChart, type PineOutcome } from '../lib/pine';
import type { BotAccountOption, PineBotView, StartBotInput } from '../hooks/usePineBot';

export interface PinePanelProps {
  getCandles: () => Kline[];
  marketKey: string;
  barRev: number;
  onPine: (chart: PineChart | null, key: string) => void;
  /** Den aktive Pine-bot (kan tilhøre en anden konto/marked). */
  bot?: PineBotView | null;
  /** Er replay aktiv? Bot-knappen er så deaktiveret. */
  isReplay?: boolean;
  /** De paper-konti, botten kan vælge imellem (øvekonto og evt. ligakonto). */
  accountOptions?: BotAccountOption[];
  defaultAccountKey?: string;
  leverageAllowed?: boolean;
  onStartBot?: (input: StartBotInput) => { ok: boolean; error?: string };
  onStopBot?: () => Promise<void> | void;
}

const SOURCE_KEY = 'tradepulse-pine-source-v1';
const SAVED_KEY = 'tradepulse-pine-saved-v1';
const MAX_CHARS = 12_000;

function readString(key: string, fallback = ''): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

const pct = (v: number) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), 1)}%`;

export default function PinePanel({ getCandles, marketKey, barRev, onPine, bot, isReplay = false, accountOptions = [], defaultAccountKey = 'practice', leverageAllowed = false, onStartBot, onStopBot }: PinePanelProps) {
  const [botAccount, setBotAccount] = useState(defaultAccountKey);
  const selectedAccount = accountOptions.find(o => o.key === botAccount) ?? accountOptions.find(o => o.key === defaultAccountKey) ?? accountOptions[0];
  useEffect(() => {
    if (!accountOptions.some(o => o.key === botAccount)) setBotAccount(accountOptions.find(o => o.key === defaultAccountKey)?.key ?? accountOptions[0]?.key ?? 'practice');
  }, [accountOptions, defaultAccountKey, botAccount]);
  const [source, setSource] = useState(() => readString(SOURCE_KEY) || PINE_EXAMPLES[3].source);
  const [example, setExample] = useState('');
  const [saved, setSaved] = useState<{ name: string; source: string }[]>(() => {
    try {
      const raw = JSON.parse(readString(SAVED_KEY, '[]'));
      return Array.isArray(raw) ? raw.filter(x => x && typeof x.name === 'string' && typeof x.source === 'string').slice(0, 30) : [];
    } catch {
      return [];
    }
  });
  const [outcome, setOutcome] = useState<PineOutcome | null>(null);
  const [auto, setAuto] = useState(true);
  const [notice, setNotice] = useState('');
  const [marginText, setMarginText] = useState('500');
  const [botLeverage, setBotLeverage] = useState(5);
  const [botBusy, setBotBusy] = useState(false);
  const runRef = useRef<{ source: string; key: string } | null>(null);
  const keyRef = useRef(marketKey);
  const firstRun = useRef(true);
  const onPineRef = useRef(onPine);
  onPineRef.current = onPine;

  useEffect(() => {
    try {
      localStorage.setItem(SOURCE_KEY, source.slice(0, MAX_CHARS));
    } catch {
      /* ignorér */
    }
  }, [source]);

  const run = (src: string) => {
    const candles = getCandles();
    const out = runPine(src, candles);
    setOutcome(out);
    setNotice('');
    if (out.error) {
      runRef.current = { source: src, key: marketKey };
      onPineRef.current(null, marketKey);
      return;
    }
    runRef.current = { source: src, key: marketKey };
    onPineRef.current(pineToChart(out, candles, marketKey), marketKey);
  };

  // Kør igen når en ny bar lukker, og ryd resultatet når marked/timeframe skifter.
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    if (keyRef.current === marketKey) {
      if (!runRef.current || !auto) return;
      const timer = window.setTimeout(() => run(runRef.current!.source), 300);
      return () => window.clearTimeout(timer);
    }
    keyRef.current = marketKey;
    const hadRun = !!runRef.current;
    runRef.current = null;
    setOutcome(null);
    setNotice(hadRun ? 'Kør scriptet igen for det nye marked.' : '');
    onPineRef.current(null, marketKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketKey, barRev, auto]);

  const pickExample = (id: string) => {
    setExample(id);
    const ex = PINE_EXAMPLES.find(e => e.id === id);
    if (ex) setSource(ex.source);
  };

  const saveScript = () => {
    const name = outcome?.name || 'Mit script';
    const next = [{ name, source }, ...saved.filter(s => s.name !== name)].slice(0, 30);
    setSaved(next);
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(next));
    } catch {
      /* ignorér */
    }
    setNotice(`Gemt som "${name}" i denne browser.`);
  };

  const removeFromChart = () => {
    runRef.current = null;
    setOutcome(null);
    setNotice('Fjernet fra grafen.');
    onPine(null, marketKey);
  };

  return (
    <div className="pine-panel">
      <div className="pine-editor">
        <div className="pine-bar">
          <select className="small-select" aria-label="Vælg Pine-eksempel" value={example} onChange={e => pickExample(e.target.value)}>
            <option value="">Eksempler…</option>
            {PINE_EXAMPLES.map(ex => <option key={ex.id} value={ex.id}>{ex.group}: {ex.name}</option>)}
          </select>
          {saved.length > 0 && (
            <select className="small-select" aria-label="Gemte Pine-scripts" value="" onChange={e => { const s = saved.find(x => x.name === e.target.value); if (s) { setSource(s.source); setExample(''); } }}>
              <option value="">Gemte scripts…</option>
              {saved.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
            </select>
          )}
          <button type="button" className="gold-action" onClick={() => run(source)}><Play size={13} /> Kør</button>
          <label className="pine-auto"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Auto ved nye bars</label>
          <button type="button" className="icon-button" onClick={saveScript} title="Gem script i browseren" aria-label="Gem script"><Save size={15} /></button>
          {outcome && !outcome.error && (
            <button type="button" className="icon-button" onClick={removeFromChart} title="Fjern fra grafen" aria-label="Fjern fra grafen"><Trash2 size={15} /></button>
          )}
        </div>
        <textarea value={source} onChange={e => setSource(e.target.value.slice(0, MAX_CHARS))} spellCheck={false}
          aria-label="Pine Script-kildekode" wrap="off" placeholder="Indsæt dit Pine v5-script her…" />
      </div>
      <div className="pine-result" aria-live="polite">
        {bot && (
          <section className={`pine-bot-card ${bot.status}`} aria-label="Aktiv Pine-bot">
            <div className="pine-bot-head">
              <Bot size={15} />
              <strong>Pine-bot</strong>
              <span className={`bot-status ${bot.status}`}>{bot.status === 'running' ? 'Kører' : bot.status === 'error' ? 'Fejl' : 'Pause'}</span>
              <span className="bot-name">{bot.name}</span>
            </div>
            <p className="pine-bot-meta">{bot.accountLabel} · {bot.marketLabel} · {bot.margin} USD margin{bot.market.marketType === 'futures' ? ` · ${bot.leverage}x` : ' · 1x'}{bot.positionSide ? ` · ${bot.positionSide === 'long' ? 'LONG' : 'SHORT'} åben` : ''}</p>
            <p className={`pine-bot-msg ${bot.status}`}>{bot.message}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="ghost-btn" disabled={botBusy} onClick={async () => {
                setBotBusy(true);
                try { await onStopBot?.(); } finally { setBotBusy(false); }
              }}><Square size={12} /> Stop bot og luk position</button>
              <span className="text-[10.5px] text-muted">Botten handler kun, mens appen er åben og grafen viser {bot.marketLabel}. Åbne bot-positioner har badges i historikken.</span>
            </div>
          </section>
        )}
        {!outcome && !notice && !bot && (
          <>
            <strong>Pine Script · understøttet delmængde</strong>
            <p>Indsæt et Pine v5-lignende script eller vælg et eksempel. Indikatorer tegnes på grafen, og strategier backtestes på det viste marked og den viste timeframe.</p>
            <p>Understøttet: <code>= := var</code>, ternær <code>?:</code>, historik <code>[n]</code>, <code>ta.sma/ema/rsi/atr/stdev/highest/lowest/change/crossover/crossunder/wma</code>, <code>math.*</code>, <code>nz</code>, <code>na</code>, <code>plot</code>, <code>hline</code>, <code>input.*</code>, <code>color.*</code> og <code>strategy.entry/close/exit</code>. Ikke understøttet: <code>if</code>, <code>for</code>, egne funktioner, arrays og tuples.</p>
          </>
        )}
        {notice && <p className="pine-notice">{notice}</p>}
        {outcome?.error && <p className="notice bad"><b>Fejl:</b> {outcome.error}</p>}
        {outcome && !outcome.error && (
          <>
            <div className="pine-summary">
              <span className="pine-kind">{outcome.kind === 'strategy' ? 'Strategi' : 'Indikator'}</span>
              <strong>{outcome.name}</strong>
              <span className="text-muted">{outcome.overlay ? 'på hovedgrafen' : 'i egen pane'}</span>
            </div>
            {outcome.stats && (
              <div className="pine-stats">
                <span>Afkast <b className={outcome.stats.netPct >= 0 ? 'text-positive' : 'text-negative'}>{pct(outcome.stats.netPct)}</b></span>
                <span>Køb &amp; behold <b>{pct(outcome.stats.buyHoldPct)}</b></span>
                <span>Handler <b>{outcome.stats.trades}</b></span>
                <span>Gevinst <b>{outcome.stats.trades ? `${outcome.stats.winRate.toFixed(0)}%` : '-'}</b></span>
                <span>Maks. DD <b className="text-negative">{pct(outcome.stats.maxDrawdownPct)}</b></span>
                <span>Profitfaktor <b>{outcome.stats.profitFactor === null ? '∞' : outcome.stats.profitFactor.toFixed(2)}</b></span>
              </div>
            )}
            {outcome.stats && outcome.trades.length > 0 && (
              <div className="pine-trades">
                {outcome.trades.slice(-8).reverse().map((t, i) => (
                  <span key={`${t.entryTime}-${i}`}>
                    <em className={t.side === 'long' ? 'is-long' : 'is-short'}>{t.side === 'long' ? 'Long' : 'Short'}</em>{' '}
                    {formatPrice(t.entry, 2)} → {formatPrice(t.exit, 2)}{' '}
                    <b className={t.pnlPct >= 0 ? 'text-positive' : 'text-negative'}>{pct(t.pnlPct)}</b>{' '}
                    <small className="text-muted">{t.reason}</small>
                  </span>
                ))}
              </div>
            )}
            {!outcome.stats && outcome.plots.length > 0 && (
              <p className="pine-plotlist">Plot: {outcome.plots.map(p => (
                <span key={p.title}><i style={{ background: p.color }} />{p.title}</span>
              ))}</p>
            )}
            {outcome.inputs.length > 0 && <p className="pine-inputs">Input: {outcome.inputs.map(i => `${i.title} = ${i.value}`).join(' · ')}</p>}
            {outcome.kind === 'strategy' && !outcome.error && (
              <div className="pine-bot-setup">
                <strong><Bot size={14} /> Lad strategien handle på en paper-konto</strong>
                <p>Boten starter fra nu og handler kun, mens appen er åben og grafen viser dette marked og tidsinterval. En historisk position i strategien åbnes til den aktuelle markedskurs. Botten bruger lukkede barer og kan ikke handle i baggrunden.</p>
                <p>Vælg om botten skal køre på <b>øvekontoen</b> eller <b>ligakontoen</b> (når du er logget ind). Den valgte konto er uafhængig af, hvilken konto du ser i journalen, og botten bliver på den konto, selv om du skifter visning.</p>
                {bot ? (
                  <p className="pine-note">Der kører allerede en bot: <b>{bot.name}</b> ({bot.accountLabel}). Stop den ovenfor for at starte en ny.</p>
                ) : (
                  <>
                    <div className="pine-bot-fields">
                      <label>Konto
                        {accountOptions.length > 1 ? (
                          <select className="small-select bot-account-select" aria-label="Konto til Pine-bot" value={selectedAccount?.key ?? ''} onChange={e => setBotAccount(e.target.value)}>
                            {accountOptions.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                          </select>
                        ) : (
                          <b>{selectedAccount?.label ?? 'Øvekonto'}</b>
                        )}
                      </label>
                      <label>Margin (USD)<input className="paper-input" inputMode="decimal" value={marginText} onChange={e => setMarginText(e.target.value)} aria-label="Margin til Pine-bot" /></label>
                      {leverageAllowed ? (
                        <label>Gearing<b>{botLeverage}x</b><input type="range" min={1} max={100} value={botLeverage} onChange={e => setBotLeverage(Number(e.target.value))} aria-label="Gearing til Pine-bot" className="accent-[#ffc536]" /></label>
                      ) : (
                        <label>Gearing<b>1x</b><span className="text-[10px] text-muted">Aktier og valuta handles 1x</span></label>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="gold-action" disabled={isReplay || botBusy || !onStartBot || !selectedAccount} title={isReplay ? 'Afslut replay først' : undefined} onClick={() => {
                        const margin = parseFloat(marginText.replace(',', '.'));
                        if (!(margin > 0) || !Number.isFinite(margin)) { setNotice('Angiv en gyldig margin til botten.'); return; }
                        setBotBusy(true);
                        const res = onStartBot?.({ source, name: outcome.name, margin, leverage: botLeverage, accountKey: selectedAccount?.key ?? defaultAccountKey });
                        setBotBusy(false);
                        setNotice(res?.ok ? '' : (res?.error ?? 'Kunne ikke starte botten.'));
                      }}><Play size={13} /> Start Pine-bot</button>
                      <span className="text-[10.5px] text-muted">{isReplay ? 'Replay er aktivt – afslut replay for at starte botten.' : selectedAccount ? `Ledig margin på ${selectedAccount.label}: ${formatPrice(selectedAccount.free, 2)} USD` : ''}</span>
                    </div>
                  </>
                )}
              </div>
            )}
            {outcome.warnings.map(w => <p key={w} className="pine-warn">{w}</p>)}
            {outcome.stats && <p className="pine-note">Backtest på de viste candles. Én position ad gangen, indgange ved næste bars åbning, stop/limit på barrens high/low. Uden gebyrer, funding og slippage.</p>}
          </>
        )}
      </div>
    </div>
  );
}
