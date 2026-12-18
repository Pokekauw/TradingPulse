import type { ReactNode } from 'react';
import { ChevronDown, TrendingDown, TrendingUp } from 'lucide-react';
import { marketTypeLabel, type MarketInfo, type PremiumIndex, type Ticker24h } from '../lib/aster';
import { formatChange, formatCountdown, formatFunding, formatPrice, formatUsdShort } from '../lib/format';
import snapshot from '../data/snapshot.json';
import FundingHover from './FundingHover';
import Token from './Token';

interface Props {
  market: MarketInfo;
  ticker?: Ticker24h;
  premium?: PremiumIndex;
  openInterestUsd: number | null;
  onOpen: () => void;
  now: number;
}

function Stat({ title, value, className = '', help }: { title: string; value: ReactNode; className?: string; help?: string }) {
  return <div className={`stat ${className}`} title={help}><dt>{title}</dt><dd>{value}</dd></div>;
}

export default function MarketBar({ market: m, ticker, premium, openInterestUsd, onOpen, now }: Props) {
  const external = m.provider === 'tv';
  const up = (ticker?.priceChangePercent ?? 0) >= 0;
  const product = marketTypeLabel(m.marketType);
  const rankingName = external ? m.name : snapshot.ranking.find(c => c.symbol === m.base)?.name ?? m.name;
  const name = rankingName || m.base;
  const price = (value?: number) => (value != null ? formatPrice(value, m.decimals) : '-');
  const arrow = !ticker || ticker.priceChangePercent === 0 ? null : up ? <TrendingUp size={15} /> : <TrendingDown size={15} />;
  const changeClass = !arrow ? 'text-muted' : up ? 'text-positive' : 'text-negative';
  const volume = ticker && ticker.quoteVolume > 0;
  return (
    <section className="instrument" aria-label="Valgt marked">
      <div className="market-price">
        <button className="market-picker" onClick={onOpen} title="Skift marked" aria-label={`Skift marked, ${m.base}/${m.quote} ${product}`}>
          <Token size={38} symbol={m.base} />
          <div className="min-w-0">
            <div className="pair"><strong>{m.base}<span>/{m.quote}</span></strong><ChevronDown size={17} /></div>
            <div className="contract">
              <span title={name}>{external && m.marketType === 'stock' && m.originalCurrency && m.originalCurrency !== 'USD' ? `${name} · ${m.originalCurrency}→USD` : name}</span>
              <b>{product}</b>
            </div>
          </div>
        </button>
        <span className="price-divider" />
        <div className="last-price" title={premium ? `Markpris ${price(premium.markPrice)} · Indeks ${price(premium.indexPrice)}` : external ? `Kurs fra TradingView Scanner. ${m.marketType === 'stock' ? 'Dagskurser omregnet til USD.' : 'Valuta mod USD.'}` : undefined}>
          <strong key={ticker?.close}>{price(ticker?.close)}</strong>
          {ticker && <div className={changeClass}>{arrow}{formatChange(ticker.priceChangePercent)}<span>24t</span></div>}
        </div>
      </div>
      <dl className="market-stats no-scrollbar">
        {premium && <Stat title="Markpris" value={price(premium.markPrice)} className="stat-mark" />}
        <Stat title="24t høj" value={price(ticker?.high)} />
        <Stat title="24t lav" value={price(ticker?.low)} />
        {!external || m.marketType === 'stock' ? (
          <Stat title="24t volumen (USD)" value={volume && ticker ? formatUsdShort(ticker.quoteVolume).replace('.', ',') : '-'}
            help={volume && ticker ? `${formatPrice(ticker.quoteVolume)} USD` : undefined} />
        ) : null}
        {m.marketType === 'futures' && (
          <>
            <Stat title={premium?.fundingIntervalHours ? `Funding (${premium.fundingIntervalHours}t)` : 'Funding'}
              value={premium
                ? (
                  <FundingHover rate={premium.lastFundingRate} intervalHours={premium.fundingIntervalHours || 8}
                    nextFundingTime={premium.nextFundingTime} now={now}>
                    {formatFunding(premium.lastFundingRate)}
                  </FundingHover>
                )
                : '-'}
              className={premium && premium.lastFundingRate < 0 ? 'down' : 'up'}
              help={premium && premium.nextFundingTime > now ? `Næste funding om ${formatCountdown(premium.nextFundingTime, now)}` : undefined} />
            <Stat title="Open interest" className="stat-interest" value={openInterestUsd ? formatUsdShort(openInterestUsd).replace('.', ',') : '-'} />
          </>
        )}
        {external && (
          <Stat title={m.marketType === 'stock' ? `Aktie · ${m.tier === 'large' ? 'stor' : m.tier === 'mid' ? 'mellem' : 'lille'} · ${m.region ?? ''}` : 'Valuta mod USD'}
            value={m.marketType === 'stock' ? (m.region ?? 'Aktie') : 'Valuta'} className="stat-interest" help="Kurser fra TradingView Scanner kan være forsinket" />
        )}
      </dl>
    </section>
  );
}
