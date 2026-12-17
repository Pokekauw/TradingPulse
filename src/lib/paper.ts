// Paper-trading med Aster-ordrebogen som fyldekilde.
// Ren logik uden React og uden netværkskald. Hook og UI kalder funktionerne.
import type { Drawing } from './drawings';

export type Side = 'long' | 'short';
export type Kind = 'market' | 'limit';
export type CloseReason = 'manuel' | 'stop-loss' | 'take-profit' | 'likvideret';

export interface Level {
  price: number;
  qty: number;
}
export interface Depth {
  bids: Level[];
  asks: Level[];
  time: number;
}
export interface Quote {
  bid: number;
  ask: number;
  time: number;
}
export interface FundingInfo {
  rate: number;
  nextFundingTime: number;
  intervalHours: number;
}

export const MIN_LEVERAGE = 1;
export const MAX_LEVERAGE = 100;
export const LEVERAGE_PRESETS = [1, 2, 5, 10, 20, 25, 50, 75, 100];
export const DEFAULT_START = 10_000;
export const DEFAULT_TAKER = 0.0005;
export const DEFAULT_MAKER = 0.0002;
const DEFAULT_MAINT = 0.005;

export interface PaperMarket {
  id: string;
  symbol: string;
  marketType: 'futures' | 'spot';
  base: string;
  quote: string;
  decimals: number;
  maintMarginPercent?: number;
}

export interface OrderInput {
  market: PaperMarket;
  side: Side;
  kind: Kind;
  margin: number;
  leverage: number;
  limit?: number | null;
  sl?: number | null;
  tp?: number | null;
  /** Sættes på positioner, der styres af en Pine-bot. */
  botId?: string | null;
  botName?: string | null;
}

interface Common {
  id: string;
  marketId: string;
  marketType: 'futures' | 'spot';
  symbol: string;
  base: string;
  quote: string;
  decimals: number;
  side: Side;
  leverage: number;
  margin: number;
  sl: number | null;
  tp: number | null;
  maintRate: number;
  botId?: string | null;
  botName?: string | null;
}

export interface Position extends Common {
  qty: number;
  entry: number;
  notional: number;
  liq: number | null;
  entryFee: number;
  funding: number;
  nextFunding: number | null;
  fundingMs: number;
  openedAt: number;
  closing: CloseReason | null;
}

export interface Order extends Common {
  limit: number;
  createdAt: number;
}

export interface Trade {
  id: string;
  marketId: string;
  marketType: 'futures' | 'spot';
  symbol: string;
  base: string;
  quote: string;
  decimals: number;
  side: Side;
  leverage: number;
  margin: number;
  qty: number;
  entry: number;
  exit: number;
  openedAt: number;
  closedAt: number;
  grossPnl: number;
  fees: number;
  funding: number;
  netPnl: number;
  roi: number;
  reason: CloseReason;
  slippagePct: number;
  botId?: string | null;
  botName?: string | null;
}

export interface LogEntry {
  time: number;
  text: string;
  tone: 'info' | 'win' | 'loss';
}

export interface Account {
  version: 1;
  startCapital: number;
  wallet: number;
  takerFee: number;
  makerFee: number;
  createdAt: number;
  positions: Position[];
  orders: Order[];
  trades: Trade[];
  log: LogEntry[];
}

export interface Walk {
  qty: number;
  quote: number;
  avg: number;
  best: number;
  worst: number;
  fraction: number;
  levels: number;
}

export interface Preview {
  ok: boolean;
  errors: string[];
  warnings: string[];
  leverage: number;
  notional: number;
  margin: number;
  qty: number;
  entry: number | null;
  fee: number;
  liq: number | null;
  slippagePct: number;
  fraction: number;
  free: number;
  levels: number;
}

export interface TickResult {
  account: Account;
  requests: { id: string; reason: CloseReason }[];
}

const REASON: Record<CloseReason, string> = {
  manuel: 'Manuel lukning',
  'stop-loss': 'Stop-loss',
  'take-profit': 'Take-profit',
  likvideret: 'Likvideret',
};

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const addLog = (log: LogEntry[], entry: LogEntry): LogEntry[] => [entry, ...log].slice(0, 80);

export function createAccount(startCapital: number, now = Date.now()): Account {
  return {
    version: 1,
    startCapital,
    wallet: startCapital,
    takerFee: DEFAULT_TAKER,
    makerFee: DEFAULT_MAKER,
    createdAt: now,
    positions: [],
    orders: [],
    trades: [],
    log: [],
  };
}

export function normalize(raw: unknown): Account | null {
  const a = raw as Partial<Account> | null;
  if (!a || a.version !== 1 || typeof a.startCapital !== 'number' || typeof a.wallet !== 'number') return null;
  if (!Number.isFinite(a.startCapital) || !Number.isFinite(a.wallet)) return null;
  return {
    ...createAccount(a.startCapital),
    ...a,
    positions: Array.isArray(a.positions) ? a.positions : [],
    orders: Array.isArray(a.orders) ? a.orders : [],
    trades: Array.isArray(a.trades) ? a.trades : [],
    log: Array.isArray(a.log) ? a.log : [],
  } as Account;
}

export function setFees(acc: Account, taker: number, maker: number): Account {
  return { ...acc, takerFee: taker, makerFee: maker };
}

/** Flytter paper-midler ind i eller ud af kontoens wallet (f.eks. til/fra FR Arbitrage-botten). */
export function transferWallet(
  acc: Account,
  marks: Record<string, number>,
  delta: number,
  note: string,
  now = Date.now(),
): { account: Account; ok: boolean; error?: string } {
  if (!Number.isFinite(delta) || delta === 0) {
    return { account: acc, ok: false, error: 'Indtast et gyldigt beløb over 0.' };
  }
  if (delta < 0) {
    const free = Math.max(0, freeFunds(acc, marks));
    if (Math.abs(delta) > free + 1e-6) {
      return { account: acc, ok: false, error: `Ikke nok fri margin (${free.toFixed(2)} USD tilgængelig).` };
    }
    const actual = Math.min(Math.abs(delta), free);
    return {
      ok: true,
      account: {
        ...acc,
        wallet: Math.max(0, acc.wallet - actual),
        log: addLog(acc.log, { time: now, tone: 'info', text: note }),
      },
    };
  }
  return {
    ok: true,
    account: {
      ...acc,
      wallet: acc.wallet + delta,
      log: addLog(acc.log, { time: now, tone: 'info', text: note }),
    },
  };
}

export function markClosing(acc: Account, id: string, reason: CloseReason): Account {
  return { ...acc, positions: acc.positions.map(p => (p.id === id ? { ...p, closing: reason } : p)) };
}

function clearClosing(acc: Account, id: string): Account {
  return { ...acc, positions: acc.positions.map(p => (p.id === id ? { ...p, closing: null } : p)) };
}

/** Gennemsnitlig fyldepris ved at gå op i ordrebogen, til et beløb eller en mængde. */
export function walk(levels: Level[], target: { quote: number } | { qty: number }): Walk {
  const byQuote = 'quote' in target;
  const goal = byQuote ? target.quote : target.qty;
  let qty = 0;
  let quote = 0;
  let used = 0;
  let worst = Number.NaN;
  for (const lvl of levels) {
    const left = byQuote ? goal - quote : goal - qty;
    if (left <= 1e-9) break;
    const take = byQuote ? Math.min(lvl.qty, left / lvl.price) : Math.min(lvl.qty, left);
    if (take <= 0) continue;
    qty += take;
    quote += take * lvl.price;
    used++;
    worst = lvl.price;
  }
  const best = levels[0]?.price ?? Number.NaN;
  const filled = byQuote ? quote : qty;
  return {
    qty,
    quote,
    avg: qty > 0 ? quote / qty : Number.NaN,
    best,
    worst,
    fraction: goal > 0 ? Math.min(1, filled / goal) : 0,
    levels: used,
  };
}

/** Isoleret likvideringspris ud fra gearing og vedligeholdelsesmargin. */
export function liquidationPrice(side: Side, entry: number, leverage: number, maintRate: number): number {
  return side === 'long' ? entry * (1 - 1 / leverage + maintRate) : entry * (1 + 1 / leverage - maintRate);
}

const entryLevels = (d: Depth, side: Side) => (side === 'long' ? d.asks : d.bids);
const exitLevels = (d: Depth, side: Side) => (side === 'long' ? d.bids : d.asks);

export function unrealized(p: Position, mark: number): number {
  return (mark - p.entry) * p.qty * (p.side === 'long' ? 1 : -1);
}

export function marginInUse(acc: Account): number {
  return acc.positions.reduce((s, p) => s + p.margin, 0) + acc.orders.reduce((s, o) => s + o.margin, 0);
}

export function freeFunds(acc: Account, marks: Record<string, number>): number {
  const u = acc.positions.reduce((s, p) => s + unrealized(p, marks[p.marketId] ?? p.entry), 0);
  return acc.wallet + u - marginInUse(acc);
}

export function equity(acc: Account, marks: Record<string, number>): number {
  const u = acc.positions.reduce((s, p) => s + unrealized(p, marks[p.marketId] ?? p.entry), 0);
  return acc.wallet + u;
}

const pctText = (fraction: number) => `${Math.round(fraction * 100)}%`;

export function previewOpen(
  acc: Account,
  input: OrderInput,
  book: Depth | null,
  quote: Quote | null,
  marks: Record<string, number>,
): Preview {
  const m = input.market;
  const spot = m.marketType === 'spot';
  const errors: string[] = [];
  const warnings: string[] = [];
  const free = freeFunds(acc, marks);
  const leverage = spot ? 1 : Math.round(input.leverage);
  const maintRate = (m.maintMarginPercent ?? DEFAULT_MAINT * 100) / 100;
  const notional = input.margin * leverage;

  if (!(input.margin > 0) || !Number.isFinite(input.margin)) errors.push('Angiv en margin over 0');
  if (spot && input.side === 'short') errors.push('Spot kan kun købes. Short kræver futures.');
  if (!spot && (!(leverage >= MIN_LEVERAGE) || leverage > MAX_LEVERAGE)) {
    errors.push(`Gearing skal være mellem ${MIN_LEVERAGE}x og ${MAX_LEVERAGE}x`);
  }

  let entry: number | null = null;
  let filled = 0;
  let qty = 0;
  let fee = 0;
  let slip = 0;
  let fraction = 0;
  let levels = 0;

  if (errors.length === 0) {
    if (input.kind === 'market') {
      if (!book) errors.push('Ingen ordrebog tilgængelig. Prøv igen om et øjeblik.');
      else {
        const w = walk(entryLevels(book, input.side), { quote: notional });
        if (w.quote <= 0) errors.push('Ingen likviditet i ordrebogen');
        else {
          entry = w.avg;
          filled = w.quote;
          qty = w.qty;
          fraction = w.fraction;
          levels = w.levels;
          slip = input.side === 'long' ? (w.avg / w.best - 1) * 100 : (1 - w.avg / w.best) * 100;
          fee = w.quote * acc.takerFee;
          if (fraction < 0.999) warnings.push(`Kun ${pctText(fraction)} af ordren kan fyldes i ordrebogen`);
        }
      }
    } else {
      const limit = input.limit ?? Number.NaN;
      if (!(limit > 0)) errors.push('Angiv en limitpris');
      else if (!quote) errors.push('Afventer live bid/ask til limitordre');
      else if (input.side === 'long' ? limit >= quote.ask : limit <= quote.bid) {
        errors.push('Limitprisen krydser markedet. Brug markedsordre.');
      } else {
        entry = limit;
        filled = notional;
        qty = notional / limit;
        fraction = 1;
        fee = notional * acc.makerFee;
      }
    }
  }

  const margin = spot ? filled : filled / leverage;
  let liq: number | null = null;

  if (entry !== null) {
    if (!spot) {
      liq = liquidationPrice(input.side, entry, leverage, maintRate);
      if (input.side === 'long' ? liq >= entry : liq <= entry) {
        errors.push('Positionen ville blive likvideret med det samme. Vælg lavere gearing.');
      }
      const distance = (Math.abs(entry - liq) / entry) * 100;
      if (distance < 1) warnings.push(`Likvidering ved ca. ${distance.toFixed(2)}% kursbevægelse`);
      if (input.sl && (input.side === 'long' ? input.sl <= liq : input.sl >= liq)) {
        errors.push('Stop-loss ligger efter likvideringsprisen');
      }
    }
    if (input.sl && (input.side === 'long' ? input.sl >= entry : input.sl <= entry)) {
      errors.push('Stop-loss skal ligge på den tabende side af indgangen');
    }
    if (input.tp && (input.side === 'long' ? input.tp <= entry : input.tp >= entry)) {
      errors.push('Take-profit skal ligge på den vindende side af indgangen');
    }
    if (slip > 0.25) warnings.push(`Estimeret slippage ${slip.toFixed(3)}%`);
    if (margin > free + 1e-9) errors.push(`Ikke nok fri margin. Du har ${free.toFixed(2)} USDT.`);
  }

  return {
    ok: errors.length === 0 && entry !== null,
    errors,
    warnings,
    leverage,
    notional: filled,
    margin,
    qty,
    entry,
    fee,
    liq,
    slippagePct: slip,
    fraction,
    free,
    levels,
  };
}

function commonOf(input: OrderInput, leverage: number, margin: number): Common {
  const m = input.market;
  return {
    id: uid(input.kind === 'limit' ? 'ord' : 'pos'),
    marketId: m.id,
    marketType: m.marketType,
    symbol: m.symbol,
    base: m.base,
    quote: m.quote,
    decimals: m.decimals,
    side: m.marketType === 'spot' ? 'long' : input.side,
    leverage,
    margin,
    sl: input.sl || null,
    tp: input.tp || null,
    maintRate: (m.maintMarginPercent ?? DEFAULT_MAINT * 100) / 100,
    botId: input.botId ?? null,
    botName: input.botName ?? null,
  };
}

function scheduleFunding(funding: FundingInfo | null | undefined, now: number): { next: number | null; ms: number } {
  if (!funding) return { next: null, ms: 0 };
  const ms = (funding.intervalHours || 8) * 3_600_000;
  const next = funding.nextFundingTime > now ? funding.nextFundingTime : now + ms;
  return { next, ms };
}

export function openMarket(
  acc: Account,
  input: OrderInput,
  book: Depth | null,
  quote: Quote | null,
  marks: Record<string, number>,
  funding: FundingInfo | null,
  now: number,
): { account: Account; preview: Preview } {
  const preview = previewOpen(acc, input, book, quote, marks);
  if (!preview.ok || preview.entry === null) return { account: acc, preview };
  const c = commonOf(input, preview.leverage, preview.margin);
  const entry = preview.entry;
  const futures = c.marketType === 'futures';
  const sched = futures ? scheduleFunding(funding, now) : { next: null, ms: 0 };
  const pos: Position = {
    ...c,
    qty: preview.qty,
    entry,
    notional: preview.notional,
    liq: futures ? liquidationPrice(c.side, entry, preview.leverage, c.maintRate) : null,
    entryFee: preview.fee,
    funding: 0,
    nextFunding: sched.next,
    fundingMs: sched.ms,
    openedAt: now,
    closing: null,
  };
  const account: Account = {
    ...acc,
    wallet: acc.wallet - preview.fee,
    positions: [pos, ...acc.positions],
    log: addLog(acc.log, {
      time: now,
      tone: 'info',
      text: `Åbnede ${c.side === 'long' ? 'long' : 'short'} ${c.symbol} ${preview.leverage}x @ ${entry} (slippage ${preview.slippagePct.toFixed(3)}%)`,
    }),
  };
  return { account, preview };
}

export function openLimit(
  acc: Account,
  input: OrderInput,
  quote: Quote | null,
  marks: Record<string, number>,
  now: number,
): { account: Account; preview: Preview } {
  const preview = previewOpen(acc, input, null, quote, marks);
  if (!preview.ok) return { account: acc, preview };
  const order: Order = {
    ...commonOf({ ...input, kind: 'limit' }, preview.leverage, preview.margin),
    limit: input.limit ?? 0,
    createdAt: now,
  };
  const account: Account = {
    ...acc,
    orders: [order, ...acc.orders],
    log: addLog(acc.log, { time: now, tone: 'info', text: `Limitordre ${order.side === 'long' ? 'køb' : 'salg'} ${order.symbol} @ ${order.limit}` }),
  };
  return { account, preview };
}

export function cancelOrder(acc: Account, id: string, now = Date.now()): Account {
  const order = acc.orders.find(o => o.id === id);
  if (!order) return acc;
  return {
    ...acc,
    orders: acc.orders.filter(o => o.id !== id),
    log: addLog(acc.log, { time: now, tone: 'info', text: `Limitordre annulleret: ${order.symbol} @ ${order.limit}` }),
  };
}

function finishClose(
  acc: Account,
  p: Position,
  c: { exit: number; gross: number; exitFee: number; reason: CloseReason; slip: number; now: number },
): Account {
  const net = c.gross - p.entryFee - c.exitFee + p.funding;
  const trade: Trade = {
    id: p.id,
    marketId: p.marketId,
    marketType: p.marketType,
    symbol: p.symbol,
    base: p.base,
    quote: p.quote,
    decimals: p.decimals,
    side: p.side,
    leverage: p.leverage,
    margin: p.margin,
    qty: p.qty,
    entry: p.entry,
    exit: c.exit,
    openedAt: p.openedAt,
    closedAt: c.now,
    grossPnl: c.gross,
    fees: p.entryFee + c.exitFee,
    funding: p.funding,
    netPnl: net,
    roi: p.margin > 0 ? (net / p.margin) * 100 : 0,
    reason: c.reason,
    slippagePct: c.slip,
    botId: p.botId ?? null,
    botName: p.botName ?? null,
  };
  return {
    ...acc,
    wallet: acc.wallet + c.gross - c.exitFee,
    positions: acc.positions.filter(x => x.id !== p.id),
    trades: [trade, ...acc.trades].slice(0, 500),
    log: addLog(acc.log, {
      time: c.now,
      tone: net >= 0 ? 'win' : 'loss',
      text: `${REASON[c.reason]} · ${p.symbol} ${p.side} ${p.leverage}x · netto ${net >= 0 ? '+' : ''}${net.toFixed(2)} USDT`,
    }),
  };
}

/** Parser et valgfrit pris-input (SL/TP). Tom streng fjerner niveauet. */
export function parseOptionalPrice(raw: string): { valid: boolean; value: number | null } {
  if (!raw.trim()) return { valid: true, value: null };
  const value = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? { valid: true, value } : { valid: false, value: null };
}

/** Validerer SL/TP i forhold til positionens retning og likvideringspris. */
export function validateStops(p: Position, sl: number | null, tp: number | null): string | null {
  if (sl !== null && (!Number.isFinite(sl) || sl <= 0)) return 'Stop-loss skal være en pris over 0.';
  if (tp !== null && (!Number.isFinite(tp) || tp <= 0)) return 'Take-profit skal være en pris over 0.';
  if (sl !== null && (p.side === 'long' ? sl >= p.entry : sl <= p.entry)) {
    return 'Stop-loss skal ligge på den tabende side af indgangen.';
  }
  if (tp !== null && (p.side === 'long' ? tp <= p.entry : tp >= p.entry)) {
    return 'Take-profit skal ligge på den vindende side af indgangen.';
  }
  if (sl !== null && p.liq !== null && (p.side === 'long' ? sl <= p.liq : sl >= p.liq)) {
    return 'Stop-loss skal ligge før likvideringsprisen.';
  }
  return null;
}

/** Justerer stop-loss og take-profit på en åben position (bruges af brugerfladen og Pine-botten). */
export function updateStops(acc: Account, id: string, sl: number | null, tp: number | null): Account {
  const target = acc.positions.find(p => p.id === id);
  if (!target || target.closing || validateStops(target, sl, tp)) return acc;
  let changed = false;
  const positions = acc.positions.map(p => {
    if (p.id !== id) return p;
    if (sl === p.sl && tp === p.tp) return p;
    changed = true;
    return { ...p, sl, tp };
  });
  return changed ? { ...acc, positions } : acc;
}

/** Lukker en position mod ordrebogen. Det der ikke kan fyldes i bogen lukkes til det dårligste synlige niveau. */
export function closePosition(
  acc: Account,
  id: string,
  book: Depth | null,
  quote: Quote | null,
  reason: CloseReason,
  now: number,
): Account {
  const p = acc.positions.find(x => x.id === id);
  if (!p) return acc;
  const fallback = quote ? (p.side === 'long' ? quote.bid : quote.ask) : Number.NaN;
  const w = book ? walk(exitLevels(book, p.side), { qty: p.qty }) : null;
  const worst = w && Number.isFinite(w.worst) ? w.worst : fallback;
  if (!Number.isFinite(worst)) return clearClosing(acc, id);
  const remainder = p.qty - (w?.qty ?? 0);
  const exitQuote = (w?.quote ?? 0) + remainder * worst;
  const exit = exitQuote / p.qty;
  const sign = p.side === 'long' ? 1 : -1;
  const gross = (exit - p.entry) * p.qty * sign;
  const exitFee = exitQuote * acc.takerFee;
  const best = w && Number.isFinite(w.best) ? w.best : exit;
  const slip = (p.side === 'long' ? 1 - exit / best : exit / best - 1) * 100;
  return finishClose(acc, p, { exit, gross, exitFee, reason, slip, now });
}

/** Opdaterer kontoen med nye kurser: limitfills, likvidering, stop/take-profit-forespørgsler og funding. */
export function tick(
  acc: Account,
  quotes: Record<string, Quote>,
  marks: Record<string, number>,
  fundingOf: (symbol: string) => FundingInfo | undefined,
  now: number,
): TickResult {
  let cur = acc;
  let changed = false;
  const requests: TickResult['requests'] = [];

  const resting: Order[] = [];
  for (const o of acc.orders) {
    const q = quotes[o.marketId];
    const hit = !!q && (o.side === 'long' ? q.ask <= o.limit : q.bid >= o.limit);
    if (!hit) {
      resting.push(o);
      continue;
    }
    changed = true;
    const notional = o.margin * o.leverage;
    const futures = o.marketType === 'futures';
    const sched = futures ? scheduleFunding(fundingOf(o.symbol), now) : { next: null, ms: 0 };
    const fee = notional * acc.makerFee;
    const pos: Position = {
      id: o.id.replace(/^ord-/, 'pos-'),
      marketId: o.marketId,
      marketType: o.marketType,
      symbol: o.symbol,
      base: o.base,
      quote: o.quote,
      decimals: o.decimals,
      side: o.side,
      leverage: o.leverage,
      margin: o.margin,
      sl: o.sl,
      tp: o.tp,
      maintRate: o.maintRate,
      qty: notional / o.limit,
      entry: o.limit,
      notional,
      liq: futures ? liquidationPrice(o.side, o.limit, o.leverage, o.maintRate) : null,
      entryFee: fee,
      funding: 0,
      nextFunding: sched.next,
      fundingMs: sched.ms,
      openedAt: now,
      closing: null,
    };
    cur = {
      ...cur,
      wallet: cur.wallet - fee,
      positions: [pos, ...cur.positions],
      log: addLog(cur.log, { time: now, tone: 'info', text: `Limitordre fyldt: ${o.symbol} @ ${o.limit}` }),
    };
  }
  if (resting.length !== acc.orders.length) cur = { ...cur, orders: resting };

  const next: Position[] = [];
  // Iterér over den opdaterede liste, så ordrer der lige er fyldt også overvåges.
  for (let p of cur.positions) {
    const mark = marks[p.marketId] ?? p.entry;
    const q = quotes[p.marketId];
    if (p.marketType === 'futures' && p.liq !== null && (p.side === 'long' ? mark <= p.liq : mark >= p.liq)) {
      changed = true;
      cur = finishClose(cur, p, { exit: p.liq, gross: -p.margin, exitFee: 0, reason: 'likvideret', slip: 0, now });
      continue;
    }
    if (p.closing === null && q) {
      const hitSl = p.sl !== null && (p.side === 'long' ? q.bid <= p.sl : q.ask >= p.sl);
      const hitTp = !hitSl && p.tp !== null && (p.side === 'long' ? q.bid >= p.tp : q.ask <= p.tp);
      if (hitSl || hitTp) {
        const reason: CloseReason = hitSl ? 'stop-loss' : 'take-profit';
        requests.push({ id: p.id, reason });
        p = { ...p, closing: reason };
        changed = true;
      }
    }
    if (p.marketType === 'futures' && p.nextFunding !== null) {
      const info = fundingOf(p.symbol);
      let guard = 0;
      while (info && p.nextFunding !== null && now >= p.nextFunding && guard++ < 48) {
        const payment = -(p.side === 'long' ? 1 : -1) * info.rate * p.qty * mark;
        changed = true;
        cur = {
          ...cur,
          wallet: cur.wallet + payment,
          log: addLog(cur.log, {
            time: now,
            tone: payment < 0 ? 'loss' : 'info',
            text: `Funding ${p.symbol}: ${payment >= 0 ? '+' : ''}${payment.toFixed(3)} USDT`,
          }),
        };
        p = { ...p, funding: p.funding + payment, nextFunding: p.nextFunding + p.fundingMs };
      }
    }
    next.push(p);
  }

  if (!changed) return { account: acc, requests: [] };
  return { account: { ...cur, positions: next }, requests };
}

export function overlaysFor(acc: Account, marketId: string, _now = Date.now()): Drawing[] {
  const out: Drawing[] = [];
  for (const p of acc.positions) {
    if (p.marketId !== marketId) continue;
    const start = Math.floor(p.openedAt / 1000);
    const sideLabel = `${p.side === 'long' ? 'LONG' : 'SHORT'} ${p.leverage}x`;
    out.push({
      id: `paper-${p.id}`,
      type: 'hline',
      color: '#e8eaf0',
      lineWidth: 1,
      visible: true,
      text: sideLabel,
      points: [{ time: start, price: p.entry }],
    });
    if (p.tp !== null) {
      out.push({
        id: `paper-tp-${p.id}`,
        type: 'hline',
        color: '#23cfa1',
        lineWidth: 1,
        dashed: true,
        visible: true,
        text: 'TP',
        points: [{ time: start, price: p.tp }],
      });
    }
    if (p.sl !== null) {
      out.push({
        id: `paper-sl-${p.id}`,
        type: 'hline',
        color: '#ff6375',
        lineWidth: 1,
        dashed: true,
        visible: true,
        text: 'SL',
        points: [{ time: start, price: p.sl }],
      });
    }
    if (p.liq !== null) {
      out.push({
        id: `paper-liq-${p.id}`,
        type: 'hline',
        color: '#ff9451',
        lineWidth: 1,
        dashed: true,
        visible: true,
        text: 'LIQ',
        points: [{ time: start, price: p.liq }],
      });
    }
  }
  for (const o of acc.orders) {
    if (o.marketId !== marketId) continue;
    out.push({
      id: `paper-ord-${o.id}`,
      type: 'hline',
      color: '#38d4f0',
      lineWidth: 1,
      dashed: true,
      visible: true,
      text: 'LIMIT',
      points: [{ time: Math.floor(o.createdAt / 1000), price: o.limit }],
    });
  }
  return out;
}

export interface TradeStats {
  count: number;
  wins: number;
  winRate: number;
  net: number;
  fees: number;
  funding: number;
  avgRoi: number;
  avgSlip: number;
  profitFactor: number;
}

export function statsOf(trades: Trade[]): TradeStats {
  const count = trades.length;
  const wins = trades.filter(t => t.netPnl > 0);
  const losses = trades.filter(t => t.netPnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const mean = (values: number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0);
  return {
    count,
    wins: wins.length,
    winRate: count ? (wins.length / count) * 100 : 0,
    net: trades.reduce((s, t) => s + t.netPnl, 0),
    fees: trades.reduce((s, t) => s + t.fees, 0),
    funding: trades.reduce((s, t) => s + t.funding, 0),
    avgRoi: mean(trades.map(t => t.roi)),
    avgSlip: mean(trades.map(t => t.slippagePct)),
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Number.POSITIVE_INFINITY : 0,
  };
}
