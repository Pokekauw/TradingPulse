const prices = new Map<number, Intl.NumberFormat>();

/** Reuse the same formatters across the chart, watchlist and market picker. */
export function formatPrice(value: number, decimals = 2): string {
  if (!isFinite(value)) return '-';
  const safeDec = Math.max(0, Math.min(10, decimals));
  let formatter = prices.get(safeDec);
  if (!formatter) {
    formatter = new Intl.NumberFormat('da-DK', { minimumFractionDigits: safeDec, maximumFractionDigits: safeDec });
    prices.set(safeDec, formatter);
  }
  return formatter.format(value);
}

/** Smart prisformatering når decimaler ikke kendes eller tallet er meget lille. */
export function formatPriceSmart(value: number, decimals?: number): string {
  if (!isFinite(value)) return '-';
  if (decimals !== undefined) return formatPrice(value, decimals);
  const abs = Math.abs(value);
  if (abs >= 1000) return formatPrice(value, 2);
  if (abs >= 1) return formatPrice(value, 4);
  if (abs >= 0.01) return formatPrice(value, 5);
  return formatPrice(value, 7);
}

/** Formaterer en procentændring med fortegn, f.eks. +2,45 %. */
export function formatChange(pct: number): string {
  if (!isFinite(pct)) return '-';
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return `${sign}${formatPrice(Math.abs(pct), 2)}%`;
}

/** Kompakt volumen-formatering: 1,24 mia. / 345 mio. / 12,4 t. */
export function formatCompact(value: number): string {
  if (!isFinite(value)) return '-';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toLocaleString('da-DK', { maximumFractionDigits: 2 })} mia.`;
  if (abs >= 1e6) return `${(value / 1e6).toLocaleString('da-DK', { maximumFractionDigits: 2 })} mio.`;
  if (abs >= 1e3) return `${(value / 1e3).toLocaleString('da-DK', { maximumFractionDigits: 1 })} t`;
  return value.toLocaleString('da-DK', { maximumFractionDigits: 0 });
}

/** Kort USD-formatering til chart/heatmap (f.eks. $14.2M, $820K, $1.1B). */
export function formatUsdShort(value: number): string {
  if (!isFinite(value) || value <= 0) return '$0';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(abs >= 100e6 ? 0 : abs >= 10e6 ? 1 : 2)}M`;
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(abs >= 100e3 ? 0 : 1)}K`;
  return `$${value.toFixed(0)}`;
}

/** Formaterer funding rate som procent med 4 decimaler. */
export function formatFunding(rate: number): string {
  if (!isFinite(rate)) return '-';
  const pct = rate * 100;
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return `${sign}${formatPrice(Math.abs(pct), 4)}%`;
}

/** Nedtælling til næste funding (HH:MM:SS). */
export function formatCountdown(targetMs: number, nowMs: number): string {
  if (!targetMs || !isFinite(targetMs)) return '-';
  const diff = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Beregner procentændring mellem to værdier. */
export function pctChange(current: number, open: number): number {
  if (!open) return 0;
  return ((current - open) / open) * 100;
}

/** Konverterer interval-streng (f.eks. '15m', '4h', '1d') til sekunder. */
export function intervalToSeconds(interval: string): number {
  const match = /^(\d+)([mhdwM])$/.exec(interval);
  if (!match) return 900;
  const n = parseInt(match[1], 10);
  switch (match[2]) {
    case 'm':
      return n * 60;
    case 'h':
      return n * 3600;
    case 'd':
      return n * 86400;
    case 'w':
      return n * 604800;
    case 'M':
      return n * 2592000;
    default:
      return 900;
  }
}

/** Formaterer varighed i sekunder til kort dansk tekst (til måleværktøj). */
export function formatDuration(seconds: number): string {
  const abs = Math.abs(Math.round(seconds));
  if (abs < 60) return `${abs}s`;
  const mins = Math.floor(abs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return remM ? `${hrs}t ${remM}m` : `${hrs}t`;
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH ? `${days}d ${remH}t` : `${days}d`;
}
