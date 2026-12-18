import { useEffect, useState } from 'react';
import { ExternalLink, Info } from 'lucide-react';
import Dialog from './Dialog';
import Gauge from './Gauge';
import { useReport } from '../hooks/useReport';
import {
  US_POPULATION,
  US_TAXPAYERS,
  fetchCnnFearGreed,
  fetchUsDebtClock,
  interpolateAnchor,
  liveUsDebt,
  type CnnFearGreed,
  type UsDebtClock,
} from '../lib/insights';

const CNN_RATINGS: Record<string, string> = {
  'extreme fear': 'Ekstrem frygt',
  fear: 'Frygt',
  neutral: 'Neutral',
  greed: 'Grådighed',
  'extreme greed': 'Ekstrem grådighed',
};

const usd = (value: number, digits = 0) =>
  `$${Math.round(value * 10 ** digits).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;

const signed = (value: number | null, digits = 1) =>
  value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;

/**
 * Aktier-fanen under Marked: CNN Fear & Greed-indekset og et levende
 * gældsur med samme tal som usdebtclock.org (bygget på US Treasury).
 */
export default function StocksInsights() {
  const cnn = useReport<CnnFearGreed | null>('cnnfg', fetchCnnFearGreed, null,
    data => !!data && Number.isFinite(data.score));
  const debt = useReport<UsDebtClock | null>('usdebt', fetchUsDebtClock, null,
    data => !!data && data.total > 0);
  const [detail, setDetail] = useState<'cnn' | 'debt' | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  const clock = debt.data;
  const live = clock ? liveUsDebt(clock, tick) : 0;
  const population = interpolateAnchor(US_POPULATION, tick);
  const taxpayers = interpolateAnchor(US_TAXPAYERS, tick);
  const perDay = clock ? clock.ratePerSec * 86_400 : 0;
  const perSec = clock?.ratePerSec ?? 0;
  const score = cnn.data ? Math.round(cnn.data.score) : null;
  const rating = cnn.data ? CNN_RATINGS[cnn.data.rating.toLowerCase()] ?? cnn.data.rating : '';

  return (
    <>
      {/* ── CNN Fear & Greed (aktier) ── */}
      <div className="insight sentiment">
        <div className="insight-header">
          <button className="insight-title" onClick={() => setDetail('cnn')}>
            Fear & Greed (aktier) <Info />
          </button>
          {cnn.cached && <span className="cached" title="Seneste kendte værdi">Gemt</span>}
        </div>
        {score !== null ? (
          <button className="insight-button" onClick={() => setDetail('cnn')} aria-label="Vis Fear & Greed-detaljer">
            <Gauge value={score} label={rating} />
          </button>
        ) : (
          <div className="insight-body flex-1">
            <p className="text-muted">{cnn.cached ? 'CNN ikke tilgængelig lige nu.' : 'Henter indeks…'}</p>
          </div>
        )}
        {cnn.data && (
          <div className="mood-history">
            <span>I går <b>{signed(cnn.data.previousClose)}</b></span>
            <span>7d <b>{signed(cnn.data.week)}</b></span>
            <span>1m <b>{signed(cnn.data.month)}</b></span>
            <span>1år <b>{signed(cnn.data.year)}</b></span>
          </div>
        )}
      </div>

      {/* ── Gældsur: US National Debt ── */}
      <div className="insight debt-clock">
        <div className="insight-header">
          <button className="insight-title" onClick={() => setDetail('debt')}>
            US National Debt <Info />
          </button>
          {debt.cached && <span className="cached" title="Seneste kendte tal">Gemt</span>}
        </div>
        {clock ? (
          <div className="debt-live">
            <strong className="debt-total" title="Samlet offentlig gæld — tæller mellem de daglige opdateringer">
              {usd(live)}
            </strong>
            <span className="debt-rate">+{usd(perDay)} / dag · +{usd(perSec, 2)} / sek</span>
          </div>
        ) : (
          <div className="insight-body flex-1">
            <p className="text-muted">
              {debt.cached ? 'Kunne hente gældstal fra US Treasury lige nu.' : 'Henter gældstal…'}
            </p>
          </div>
        )}
        <div className="debt-stats">
          <div><span>Pr. borger</span><b>{usd(live / population)}</b></div>
          <div><span>Pr. skatteyder</span><b>{usd(live / taxpayers)}</b></div>
          <div><span>Befolkning</span><b>{population.toLocaleString('da-DK')}</b></div>
          <div><span>Skatteydere</span><b>{taxpayers.toLocaleString('da-DK')}</b></div>
        </div>
      </div>

      {/* ── Fordeling + kilder ── */}
      <div className="insight debt-split">
        <div className="insight-header">
          <span className="insight-title">Gældsfordeling</span>
        </div>
        {clock ? (
          <div className="insight-body flex-1">
            <div className="debt-rows">
              <div><span>Holdt af offentligheden</span><b>{usd(clock.heldByPublic)}</b></div>
              <div><span>Intra-regeringsgæld</span><b>{usd(clock.intragov)}</b></div>
              <div><span>Stigning pr. dag</span><b>{usd(perDay)}</b></div>
              <div><span>Stigning pr. sekund</span><b>{usd(perSec, 2)}</b></div>
            </div>
            <p className="debt-note">
              Officiel dato: <b>{clock.recordDate}</b> · tallet mellem opdateringer er et estimat
              (samme metode som usdebtclock.org).
            </p>
            <div className="debt-links">
              <a href="https://usdebtclock.org/" target="_blank" rel="noreferrer">
                usdebtclock.org <ExternalLink />
              </a>
              <a href="https://fiscaldata.treasury.gov/datasets/debt-to-the-penny/" target="_blank" rel="noreferrer">
                US Treasury · Debt to the Penny <ExternalLink />
              </a>
            </div>
          </div>
        ) : (
          <div className="insight-body flex-1">
            <p className="text-muted">Afventer gældsdata…</p>
          </div>
        )}
      </div>

      {/* ── Detaljer ── */}
      {detail === 'cnn' && (
      <Dialog onClose={() => setDetail(null)} title="CNN Fear & Greed (aktier)">
        {cnn.data ? (
          <>
            <dl className="detail-list">
              <div><dt>Seneste</dt><dd>{cnn.data.score.toFixed(1)} · {rating}</dd></div>
              <div><dt>I går</dt><dd>{signed(cnn.data.previousClose)}</dd></div>
              <div><dt>Seneste uge</dt><dd>{signed(cnn.data.week)}</dd></div>
              <div><dt>Seneste måned</dt><dd>{signed(cnn.data.month)}</dd></div>
              <div><dt>Seneste år</dt><dd>{signed(cnn.data.year)}</dd></div>
              <div><dt>Opdateret</dt><dd>{cnn.data.updatedAt ? cnn.data.updatedAt.slice(0, 16).replace('T', ' ') : '—'}</dd></div>
            </dl>
            {cnn.data.history.length > 0 && (
              <>
                <h3 className="detail-heading">Historik (seneste 14 dage)</h3>
                <table className="detail-table">
                  <thead><tr><th>Dato</th><th>Score</th><th>Stemning</th></tr></thead>
                  <tbody>
                    {cnn.data.history.slice(-14).reverse().map(point => (
                      <tr key={point.date}>
                        <td>{point.date}</td>
                        <td>{point.value.toFixed(1)}</td>
                        <td>{CNN_RATINGS[point.value < 25 ? 'extreme fear' : point.value < 46 ? 'fear'
                          : point.value <= 54 ? 'neutral' : point.value < 76 ? 'greed' : 'extreme greed']}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <p className="text-muted text-sm">
              Kilde: CNN-markedsfeed · cache periode: 15 min (gemt mellem opdateringer).
            </p>
          </>
        ) : (
          <p className="text-muted">Ingen data — CNN svarer ikke lige nu.</p>
        )}
      </Dialog>
      )}

      {detail === 'debt' && (
      <Dialog onClose={() => setDetail(null)} title="Om gældsuret">
        <p>
          Tallet bygger på US Treasuries officielle <b>Debt to the Penny</b>-serie — den samme
          kilde, som usdebtclock.org spejler. Tallene opdateres én gang i døgnet (hverdage),
          og uret tæller videre mellem opdateringer ud fra den seneste kendte døgnstigning,
          præcis som gældsuret selv gør.
        </p>
        <dl className="detail-list">
          <div><dt>Officiel dato</dt><dd>{clock?.recordDate ?? '—'}</dd></div>
          <div><dt>Officielt total</dt><dd>{clock ? usd(clock.total) : '—'}</dd></div>
          <div><dt>Stigning pr. sekund</dt><dd>{clock ? `${usd(clock.ratePerSec, 2)} (90-dages snit)` : '—'}</dd></div>
          <div><dt>Befolkning</dt><dd>{population.toLocaleString('da-DK')} (estimat)</dd></div>
          <div><dt>Skatteydere</dt><dd>{taxpayers.toLocaleString('da-DK')} (estimat)</dd></div>
        </dl>
        <p className="text-muted text-sm">
          Pr. borger og pr. skatteyder bruger de samme ankre som usdebtclock.org
          (343.378.426 indbyggere · ca. 112,4 mio. skatteydere), linjært interpoleret.
          Kilder: fiscaldata.treasury.gov · usdebtclock.org
        </p>
      </Dialog>
      )}
    </>
  );
}
