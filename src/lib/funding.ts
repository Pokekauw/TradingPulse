// Fælles funding-matematik til hover-oversigter (Funding rates + MarketBar).
// Alle satser er akkumulerede (kumulative) over det angivne tidsrum ud fra den
// rå afregningssats og kontraktens interval — samme model som APR-kolonnen.

export interface FundingHorizons {
  /** Næste afregning (rå satser pr. interval). */
  next: number;
  /** Akkumuleret funding de seneste 24 timer. */
  day: number;
  /** Akkumuleret funding de seneste 7 dage. */
  week: number;
  /** Akkumuleret funding de seneste 30 dage. */
  month: number;
  /** Årlig sats (APR) — time-sats × 24 × 365. */
  apr: number;
}

/** Retningen af betalingen ved en given sats. */
export type FundingDirection = 'long-pays' | 'short-pays' | 'neutral';

export function fundingDirection(rate: number): FundingDirection {
  if (!Number.isFinite(rate) || rate === 0) return 'neutral';
  // Positiv funding: longs betaler shorts. Negativ: shorts betaler longs.
  return rate > 0 ? 'long-pays' : 'short-pays';
}

export function fundingDirectionLabel(rate: number): string {
  switch (fundingDirection(rate)) {
    case 'long-pays': return 'Long betaler short';
    case 'short-pays': return 'Short betaler long';
    default: return 'Ingen funding nu';
  }
}

/**
 * Beregner akkumulerede funding-satser for næste FR, 1 dag, 1 uge, 1 måned og 1 år (APR).
 * @param settlementRate Rå sats pr. afregning (f.eks. 0.0001 = 0,01 %).
 * @param intervalHours Kontraktens afregningsinterval i timer (typisk 1, 4 eller 8).
 */
export function fundingHorizons(settlementRate: number, intervalHours: number): FundingHorizons {
  const rate = Number.isFinite(settlementRate) ? settlementRate : 0;
  const hours = Number.isFinite(intervalHours) && intervalHours > 0 ? intervalHours : 8;
  const hourly = rate / hours;
  return {
    next: rate,
    day: hourly * 24,
    week: hourly * 24 * 7,
    month: hourly * 24 * 30,
    apr: hourly * 24 * 365,
  };
}
