import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, CircleHelp, Info } from 'lucide-react';
import type { MarketInfo, PremiumIndex } from '../lib/aster';
import { compareFunding, fetchMood, fetchRanking, fetchSessions, selectAltcoins, summarizeFlows, type Session } from '../lib/insights';
import { dateTime } from '../lib/cache';
import { formatFunding, formatPrice } from '../lib/format';
import { readSaved, save } from '../lib/storage';
import snapshot from '../data/snapshot.json';
import Dialog from './Dialog';
import Token from './Token';

const moodLabels: Record<string, string> = {
  'Extreme Fear': 'Ekstrem frygt', Fear: 'Frygt', Neutral: 'Neutral', Greed: 'Grådighed', 'Extreme Greed': 'Ekstrem grådighed',
};

function useReport<T>(name: string, load: () => Promise<T>, initial: T) {
  const key = `tradepulse-insight-${name}`;
  const [report, setReport] = useState(() => {
    const fallback = { data: initial, at: snapshot.asOf };
    const local = readSaved(key, fallback);
    return local?.at > fallback.at && Array.isArray(local.data) && local.data.length ? local : fallback;
  });
  const [cached, setCached] = useState(true);
  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const result = { at: Date.now(), data: await load() };
        if (disposed) return;
        setReport(result);
        setCached(false);
        save(key, result);
      } catch {
        if (!disposed) setCached(true);
      }
    };
    const start = window.setTimeout(refresh, 10);
    const timer = window.setInterval(refresh, 900_000);
    return () => {
      disposed = true;
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [key, load]);
  return { ...report, cached };
}

const shortDate = (date: string) => new Date(date).toLocaleDateString('da-DK', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});

function shade(value: number | null) {
  return !value ? 'text-muted' : value > 0 ? 'text-positive' : 'text-negative';
}

function Flow({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted" title="Ikke rapporteret">-</span>;
  const size = Math.abs(value);
  const [unit, divisor] = size >= 1e9 ? ['B', 1e9] : size >= 1e6 ? ['M', 1e6] : size >= 1e3 ? ['K', 1e3] : ['', 1];
  return (
    <span className={`flow-number ${shade(value)}`} title={`${formatPrice(value, 0)} USD`}>
      {value > 0 ? '+' : value < 0 ? '−' : ''}${formatPrice(size / divisor, unit === 'B' ? 2 : unit ? 1 : 0)}{unit}
    </span>
  );
}

function Gauge({ value, label }: { value: number; label: string }) {
  const segments = ['#ff5a63', '#ff9451', '#ffd054', '#adc957', '#24ce95'];
  const angle = (index: number) => Math.PI * index / 100;
  const point = (i: number) => `${88 - 72 * Math.cos(angle(i))} ${84 - 72 * Math.sin(angle(i))}`;
  return (
    <div className="mood-gauge" aria-label={`${value} af 100, ${label}`}>
      <svg viewBox="0 0 176 95" role="img" aria-hidden="true">
        {segments.map((color, i) => <path key={color} d={`M${point(i * 20 + 1)} A72 72 0 0 1 ${point(i * 20 + 19)}`}
          stroke={color} strokeWidth="11.5" fill="none" />)}
        <g className="gauge-needle" style={{ transform: `rotate(${1.8 * value}deg)` }}>
          <circle cx="16" cy="84" r="8.5" fill="#11151e" />
          <circle cx="16" cy="84" r="6.6" fill="white" />
        </g>
      </svg>
      <strong>{value}</strong>
      <span style={{ color: value < 25 ? segments[0] : value < 46 ? segments[1] : value <= 54 ? segments[2] : segments[4] }}>{label}</span>
    </div>
  );
}

function IssuerMark({ name }: { name: string }) {
  if (name === 'BlackRock') return <span aria-hidden className="issuer-mark blackrock">B</span>;
  if (name === 'Fidelity') return <span aria-hidden className="issuer-mark fidelity"><svg viewBox="0 0 24 24">
    <g stroke="white" strokeWidth="1.1">{Array.from({ length: 15 }, (_, i) => <path key={i} d="M12 5.8V2.3" transform={`rotate(${i * 14 - 98} 12 12)`} />)}</g>
    <path fill="white" d="M4.5 18.4 12 6.5l1.5 2.4-4.6 7.5h6.4l-1-1.6h-3l1.2-2h6.7l-1.2 2h-1.5l2.4 3.6z" />
  </svg></span>;
  if (name === 'Grayscale') return <span aria-hidden className="issuer-mark grayscale"><svg viewBox="0 0 24 24"><path d="M17.9 7 12 3.8 4.8 8v8l7.2 4.2 7.2-4.2v-4L12 16.2l-3.9-2.3V10l7.1-4.4m-6.9 8.2 7.3-4.2m-3.8 6.7 7.3-4.2" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg></span>;
  return null;
}

type Detail = 'mood' | 'flows' | 'rates';
const titles = { mood: 'Fear & Greed', flows: 'Bitcoin ETF-flow', rates: 'Funding rates' };

function Rate({ label, icons, rate, scale, accent }: {
  label: string; icons: string[]; rate: number | null; scale: number; accent: string;
}) {
  return (
    <div className="compare-rate">
      <div className="flex items-center gap-2">
        <span className="flex -space-x-[7px]">{icons.map(symbol => <Token key={symbol} symbol={symbol} size={19} />)}</span>
        <span className="rate-label">{label}{icons.length > 1 && <small className="average-label"> (gns.)</small>}</span>
        <strong className={`ml-auto ${shade(rate)}`}>{rate === null ? '-' : formatFunding(rate)}</strong>
      </div>
      <div className="rate-track"><span style={{ width: `${Math.abs(rate || 0) * 100 / scale}%`, background: accent }} /></div>
    </div>
  );
}

interface Props {
  markets: MarketInfo[];
  funding: Record<string, PremiumIndex>;
  fundingAt: number;
}

export default function MarketInsights({ markets, funding, fundingAt }: Props) {
  const mood = useReport('mood', fetchMood, snapshot.mood);
  const reports = useReport<Session[]>('etfs', fetchSessions, snapshot.sessions);
  const ranking = useReport('ranking', fetchRanking, snapshot.ranking);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [hours, setHours] = useState(8);
  const flows = useMemo(() => summarizeFlows(reports.data), [reports.data]);
  const basket = useMemo(() => selectAltcoins(ranking.data, markets), [markets, ranking.data]);
  const comparison = compareFunding(basket, funding, hours);
  const { btc, average } = comparison;
  const scale = Math.max(Math.abs(btc || 0), Math.abs(average || 0), 0.0001 * hours / 8);
  const today = mood.data[0];
  const staleFunding = Date.now() - fundingAt > 180_000;

  const heading = (key: Detail, cached: boolean) => (
    <button type="button" className="insight-title" onClick={() => setDetail(key)} title={`Vis detaljer: ${titles[key]}`}>
      {titles[key]} <Info size={14} />{cached && <span className="cached">Gemt</span>}
    </button>
  );

  return (
    <section aria-label="Markedsoversigt" className="insights">
      <div className="insight sentiment">
        <div className="insight-header">{heading('mood', mood.cached)}</div>
        <button className="flex flex-1 items-center justify-center" onClick={() => setDetail('mood')} aria-label="Vis Fear & Greed-indeks for den seneste uge">
          <Gauge value={today.value} label={moodLabels[today.label] || today.label} />
        </button>
        <div className="mood-history">
          <span>I går <b>{mood.data[1]?.value ?? '-'}</b></span>
          <span>7d siden <b>{mood.data[7]?.value ?? '-'}</b></span>
        </div>
      </div>

      <div className="insight flows">
        <div className="insight-header flow-line">
          {heading('flows', reports.cached)}
          <span title={`Seneste handelsdag: ${flows.date}`}>24t</span>
          <span title={`${flows.from} til ${flows.date}`}>7d</span>
        </div>
        <div className="flow-issuers">
          {flows.rows.slice(0, 3).map(row => (
            <button key={row.issuer} className="flow-line" onClick={() => setDetail('flows')}>
              <span className="flex items-center gap-2"><IssuerMark name={row.issuer} />{row.issuer}</span>
              <Flow value={row.day} /><Flow value={row.week} />
            </button>
          ))}
        </div>
        <button className="flow-line flow-total" onClick={() => setDetail('flows')} title="Se alle udstedere og nettobeløb">
          <span className="flex items-center gap-1">Netto <small>{shortDate(flows.date)}</small></span>
          <Flow value={flows.day} /><Flow value={flows.week} />
        </button>
      </div>

      <div className="insight funding">
        <div className="insight-header">
          {heading('rates', staleFunding || ranking.cached)}
          <label className="period-picker">
            <select aria-label="Sammenlign funding pr. interval" value={hours} onChange={e => setHours(+e.target.value)}>
              {[1, 4, 8, 24].map(h => <option key={h} value={h}>{h}t</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-[6px]" size={13} />
          </label>
        </div>
        <button className="funding-body" onClick={() => setDetail('rates')} title="Se de individuelle fundingrater på Aster" aria-label="Se Bitcoin og gennemsnittet af de 10 største altcoins">
          <Rate label="Bitcoin" icons={['BTC']} rate={btc} scale={scale} accent="#ffb632" />
          <Rate label="Top 10 altcoins" icons={basket.slice(0, 3).map(row => row.symbol)} rate={average} scale={scale} accent="#9380ff" />
        </button>
      </div>

      {detail && (
        <Dialog title={titles[detail]} onClose={() => setDetail(null)}>
          {detail === 'mood' && (
            <>
              <p className="explanation">Indekset går fra 0 (ekstrem frygt) til 100 (ekstrem grådighed). Det opdateres dagligt, uafhængigt af dit valgte marked.</p>
              <table className="detail-table">
                <thead><tr><th>Dato</th><th>Stemning</th><th>Indeks</th></tr></thead>
                <tbody>{mood.data.map(row => (
                  <tr key={row.date}><td>{shortDate(row.date)}</td><td>{moodLabels[row.label] || row.label}</td><td>{row.value}</td></tr>
                ))}</tbody>
              </table>
              <p className="source-line"><a href="https://alternative.me/crypto/fear-and-greed-index/" target="_blank" rel="noreferrer">Alternative.me</a> · Hentet {dateTime(mood.at)}</p>
            </>
          )}
          {detail === 'flows' && (
            <>
              <p className="explanation">Amerikanske spot-ETF'er for bitcoin rapporterer efter børslukning. 24t viser seneste rapporterede handelsdag ({flows.date}), ikke et rullende intradagstal. 7d dækker {shortDate(flows.from)} til {shortDate(flows.date)} {flows.date.slice(0, 4)}.</p>
              <div className="flex flex-wrap gap-5 py-1 text-xs"><span className="text-positive">+ Indstrømning</span><span className="text-negative">− Udstrømning</span><span className="text-muted">USD · Netto pr. udsteder</span></div>
              <table className="detail-table">
                <thead><tr><th>Udsteder</th><th>24t</th><th>7d</th></tr></thead>
                <tbody>{flows.rows.map(row => (
                  <tr key={row.issuer}><td>{row.issuer} <span className="issuer-code">{row.tickers.join(', ')}</span></td><td><Flow value={row.day} /></td><td><Flow value={row.week} /></td></tr>
                ))}</tbody>
                <tfoot>
                  <tr><td>Indstrømning</td><td><Flow value={flows.dayFlows?.inflow ?? null} /></td><td><Flow value={flows.weekFlows?.inflow ?? null} /></td></tr>
                  <tr><td>Udstrømning</td><td><Flow value={flows.dayFlows?.outflow ?? null} /></td><td><Flow value={flows.weekFlows?.outflow ?? null} /></td></tr>
                  <tr><td>Netto, alle fonde</td><td><Flow value={flows.day} /></td><td><Flow value={flows.week} /></td></tr>
                </tfoot>
              </table>
              <p className="source-line">Ind- og udstrømning summerer positive og negative dagsflow pr. fond for {flows.sessions.length} rapporterede dage. Manglende beløb vises som en streg, ikke som nul.<br />
                <a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noreferrer">The Commoner Bitcoin ETF Tracker by TFTC</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>). Data provided by SoSoValue. Beløb grupperet og afrundet i TradePulse. Hentet {dateTime(reports.at)}.
              </p>
            </>
          )}
          {detail === 'rates' && (
            <>
              <p className="explanation">Ligevægtet gennemsnit af de ti største altcoins målt på markedsværdi med aktive USDT-perpetuals på Aster. Bitcoin, stablecoins og indpakkede aktiver er udeladt.</p>
              <p className="explanation flex gap-2"><CircleHelp size={15} className="mt-0.5 shrink-0" />Aktuel rate pr. {hours}t = rate fra Aster × {hours} / kontraktens interval i timer. Sammenligningen viser ikke historisk afregnet funding. Søjlerne viser absolut størrelse.</p>
              <table className="detail-table">
                <thead><tr><th>Marked</th><th>Interval</th><th>Pr. {hours}t</th></tr></thead>
                <tbody>{[{ symbol: 'BTC', rate: btc }, ...comparison.rows].map(({ symbol, rate }) => (
                  <tr key={symbol}>
                    <td><span className="flex items-center gap-2"><Token symbol={symbol} size={18} />{symbol}</span></td>
                    <td>{funding[`${symbol}USDT`]?.fundingIntervalHours ? `${funding[`${symbol}USDT`].fundingIntervalHours}t` : '-'}</td>
                    <td className={shade(rate)}>{rate == null ? '-' : formatFunding(rate)}</td>
                  </tr>
                ))}</tbody>
                <tfoot><tr><td colSpan={2}>Altcoin-gennemsnit ({comparison.available}/10)</td><td className={shade(average)}>{average === null ? '-' : formatFunding(average)}</td></tr></tfoot>
              </table>
              <p className="source-line">Funding: Aster DEX, {dateTime(fundingAt)}.<br />Rangliste: <a target="_blank" rel="noreferrer" href="https://www.coingecko.com/">CoinGecko</a>, {dateTime(ranking.at)}.</p>
            </>
          )}
        </Dialog>
      )}
    </section>
  );
}