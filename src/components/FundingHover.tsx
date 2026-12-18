import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fundingDirectionLabel, fundingHorizons } from '../lib/funding';
import { formatCountdown, formatFunding, formatPrice } from '../lib/format';

interface Props {
  /** Rå funding-sats pr. afregning (f.eks. 0,0001). */
  rate: number;
  /** Afregningsinterval i timer (1, 4 eller 8). */
  intervalHours: number;
  /** Tidspunkt for næste afregning i ms (optional). */
  nextFundingTime?: number;
  now: number;
  children: ReactNode;
}

const POP_WIDTH = 214;
const POP_HEIGHT = 168;

function fmtApr(rate: number): string {
  if (!Number.isFinite(rate)) return '-';
  const pct = rate * 100;
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return `${sign}${formatPrice(Math.abs(pct), Math.abs(pct) >= 100 ? 0 : 1)}%`;
}

/**
 * Hover-effekt på funding rates: viser hvem der betaler hvem (long/short)
 * og den samlede funding over næste FR, 1 dag, 1 uge, 1 måned og 1 år (APR).
 * Popoveren portales til body, så den ikke klippes af scroll-bokse.
 */
export default function FundingHover({ rate, intervalHours, nextFundingTime, now, children }: Props) {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const close = () => setPos(null);

  useEffect(() => {
    if (!pos) return;
    // Luk pop-overen ved scroll/resize, så den ikke hænger fast i luften.
    const onClose = () => setPos(null);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [pos]);

  const onEnter = (e: MouseEvent<HTMLSpanElement>) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, r.left + r.width / 2 - POP_WIDTH / 2),
      Math.max(8, window.innerWidth - POP_WIDTH - 8),
    );
    const spaceBelow = window.innerHeight - r.bottom;
    const top = spaceBelow >= POP_HEIGHT + 12
      ? r.bottom + 7
      : Math.max(8, r.top - POP_HEIGHT - 7);
    setPos({ left, top });
  };

  const horizons = fundingHorizons(rate, intervalHours);
  const direction = fundingDirectionLabel(rate);
  const positive = rate > 0;
  const neutral = rate === 0 || !Number.isFinite(rate);
  const directionClass = neutral ? 'is-neutral' : positive ? 'is-pos' : 'is-neg';
  const rows: Array<[string, string, boolean]> = [
    ['Næste FR', formatFunding(horizons.next), false],
    ['1 dag', formatFunding(horizons.day), false],
    ['1 uge', formatFunding(horizons.week), false],
    ['1 måned', formatFunding(horizons.month), false],
    ['1 år · APR', fmtApr(horizons.apr), true],
  ];
  const countdown = nextFundingTime && nextFundingTime > now
    ? formatCountdown(nextFundingTime, now)
    : null;

  return (
    <span
      className="funding-hover"
      onMouseEnter={onEnter}
      onMouseLeave={close}
    >
      {children}
      {pos && createPortal(
        <div className="funding-pop" style={{ left: pos.left, top: pos.top, width: POP_WIDTH }} role="tooltip">
          <div className={`funding-pop-dir ${directionClass}`}>{direction}</div>
          <div className="funding-pop-rows">
            {rows.map(([label, value, apr]) => (
              <div key={label} className={apr ? 'is-apr' : ''}>
                <span>{label}</span>
                <b className={neutral ? 'text-muted' : directionClass}>{value}</b>
              </div>
            ))}
          </div>
          {countdown && <div className="funding-pop-foot">Afregning om <b>{countdown}</b></div>}
        </div>,
        document.body,
      )}
    </span>
  );
}
