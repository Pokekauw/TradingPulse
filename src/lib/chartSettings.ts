export interface CandleColors {
  up: string;
  down: string;
}

export const DEFAULT_CANDLE_COLORS: CandleColors = {
  up: '#ffffff',
  down: '#a855f7',
};

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function normalizeCandleColors(value: unknown): CandleColors {
  if (!value || typeof value !== 'object') return { ...DEFAULT_CANDLE_COLORS };
  const colors = value as Partial<CandleColors>;
  return {
    up: typeof colors.up === 'string' && HEX_COLOR.test(colors.up) ? colors.up : DEFAULT_CANDLE_COLORS.up,
    down: typeof colors.down === 'string' && HEX_COLOR.test(colors.down) ? colors.down : DEFAULT_CANDLE_COLORS.down,
  };
}
