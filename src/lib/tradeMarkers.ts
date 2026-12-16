// Pile på grafen for egne handler: grøn pil under indgangen på long, rød pil
// over indgangen på short, og en mindre hul pil ved lukningen (grøn ved gevinst,
// rød ved tab). Tiderne er UTC-sekunder, som lightweight-charts forstår.
import type { Account } from './paper';

export interface TradeMarker {
  id: string;
  time: number;
  price: number;
  side: 'long' | 'short';
  kind: 'entry' | 'exit';
  /** Kun for exit-pile: true hvis handlen gav gevinst. */
  win?: boolean;
}

/** Bygger markører for et marked ud fra kontoens positioner og afsluttede handler. */
export function markersFor(account: Account, marketId: string, limit = 150): TradeMarker[] {
  const out: TradeMarker[] = [];
  for (const p of account.positions) {
    if (p.marketId !== marketId) continue;
    out.push({ id: `pos-${p.id}`, time: Math.floor(p.openedAt / 1000), price: p.entry, side: p.side, kind: 'entry' });
  }
  for (const t of account.trades.filter(x => x.marketId === marketId).slice(0, limit)) {
    out.push({ id: `in-${t.id}`, time: Math.floor(t.openedAt / 1000), price: t.entry, side: t.side, kind: 'entry' });
    out.push({
      id: `out-${t.id}`, time: Math.floor(t.closedAt / 1000), price: t.exit, side: t.side, kind: 'exit',
      win: t.netPnl >= 0,
    });
  }
  return out;
}
