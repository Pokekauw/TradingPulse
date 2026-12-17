// Pine Script-delmaengde (v5-lignende): indikatorer og strategier.
// Understøtter globalt niveau: tildelinger, var, ternær, historik [n], ta.*, math.*,
// plot, hline, input.*, strategy.entry/close/exit/close_all og nz/na.
// Ikke understøttet: if/for/while-blokke, egne funktioner, arrays, objekter og tuples.
// Fejl rapporteres med linjenummer, så brugeren kan rette scriptet.
import type { Kline } from './aster';
import type { OverlaySpec, PaneSpec, Point } from './technicals';

export interface PineTrade {
  side: 'long' | 'short';
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  pnlPct: number;
  reason: string;
}
export interface PineStats {
  netPct: number;
  buyHoldPct: number;
  maxDrawdownPct: number;
  trades: number;
  winRate: number;
  profitFactor: number | null;
  avgTradePct: number;
}
export interface PineLiveState {
  side: 'long' | 'short' | null;
  entry: number | null;
  entryTime: number | null;
  stop: number | null;
  limit: number | null;
  pendingEntry: 'long' | 'short' | null;
  pendingClose: boolean;
}

export interface PineOutcome {
  kind: 'indicator' | 'strategy';
  name: string;
  overlay: boolean;
  error: string | null;
  warnings: string[];
  plots: { title: string; color: string; lineWidth: 1 | 2; values: number[]; overlay: boolean }[];
  lines: { value: number; color: string }[];
  inputs: { title: string; value: number }[];
  trades: PineTrade[];
  stats: PineStats | null;
  markers: { time: number; price: number; side: 'buy' | 'sell' }[];
  /** Tilstand efter sidste bar, før resultatet afsluttes til statistik. Bruges af Pine-botten. */
  live: PineLiveState | null;
}
export interface PineChart {
  overlays: OverlaySpec[];
  panes: PaneSpec[];
  markers: { time: number; price: number; side: 'buy' | 'sell' }[];
}

const PALETTE = ['#38d4f0', '#f5b84a', '#b180f5', '#f17bbb', '#37d6a4', '#ff8b66', '#7ea6ff'];
const COLORS: Record<string, string> = {
  red: '#ef5350', green: '#26a69a', blue: '#2962ff', white: '#ffffff', black: '#000000', gray: '#9aa4b6',
  silver: '#b2b5be', yellow: '#ffeb3b', orange: '#ff9800', purple: '#b180f5', aqua: '#00bcd4', lime: '#00e676',
  fuchsia: '#e040fb', navy: '#311b92', teal: '#00897b', maroon: '#880e4f', olive: '#a9a94e',
};

export class PineError extends Error {
  line: number;
  constructor(message: string, line = 0) {
    super(message);
    this.name = 'PineError';
    this.line = line;
  }
}

// ─── Lexer ──────────────────────────────────────────────────────────────────
interface Tok { t: 'num' | 'str' | 'id' | 'op' | 'nl' | 'eof'; v: string; n: number; line: number }
const OPS = ['?', ':', '(', ')', '[', ']', ',', '+', '-', '*', '/', '%', '^', '>', '<', '='];

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      if (out.length && out[out.length - 1].t !== 'nl') out.push({ t: 'nl', v: '\\n', n: 0, line });
      line++;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      let value = '';
      while (j < src.length && src[j] !== quote) {
        if (src[j] === '\\') {
          const esc = src[j + 1];
          value += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc ?? '';
          j += 2;
        } else {
          if (src[j] === '\n') throw new PineError('Strengen er ikke afsluttet', line);
          value += src[j++];
        }
      }
      if (j >= src.length) throw new PineError('Strengen er ikke afsluttet', line);
      out.push({ t: 'str', v: value, n: 0, line });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9_]/.test(src[j])) j++;
      if (src[j] === '.' && /[0-9]/.test(src[j + 1] ?? '')) {
        j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      const raw = src.slice(i, j).replace(/_/g, '');
      out.push({ t: 'num', v: raw, n: parseFloat(raw), line });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j), n: 0, line });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if ([':=', '==', '!=', '>=', '<=', '=>'].includes(two)) {
      out.push({ t: 'op', v: two, n: 0, line });
      i += 2;
      continue;
    }
    if (OPS.includes(c)) {
      out.push({ t: 'op', v: c, n: 0, line });
      i++;
      continue;
    }
    throw new PineError(`Uventet tegn '${c}'`, line);
  }
  out.push({ t: 'eof', v: '', n: 0, line });
  return out;
}

// ─── AST ────────────────────────────────────────────────────────────────────
type Expr =
  | { k: 'num'; v: number; line: number }
  | { k: 'str'; v: string; line: number }
  | { k: 'id'; v: string; line: number }
  | { k: 'bin'; op: string; a: Expr; b: Expr; line: number }
  | { k: 'un'; op: string; a: Expr; line: number }
  | { k: 'cond'; c: Expr; a: Expr; b: Expr; line: number }
  | { k: 'hist'; a: Expr; off: Expr; line: number }
  | { k: 'call'; name: string; args: Expr[]; kw: Record<string, Expr>; line: number };
type Stmt = { k: 'assign'; name: string; op: '=' | ':='; varInit: boolean; e: Expr; line: number } | { k: 'expr'; e: Expr; line: number };

class Parser {
  p = 0;
  constructor(private toks: Tok[]) {}
  peek(o = 0) {
    return this.toks[Math.min(this.p + o, this.toks.length - 1)];
  }
  take() {
    return this.toks[this.p++];
  }
  isOp(v: string) {
    const t = this.peek();
    return t.t === 'op' && t.v === v;
  }
  eatOp(v: string) {
    if (this.isOp(v)) {
      this.p++;
      return true;
    }
    return false;
  }
  expectOp(v: string) {
    if (!this.eatOp(v)) throw new PineError(`Forventede '${v}', fandt '${this.peek().v || 'linjeskift'}'`, this.peek().line);
  }
  skipNl() {
    while (this.peek().t === 'nl') this.p++;
  }
  program(): Stmt[] {
    const out: Stmt[] = [];
    this.skipNl();
    while (this.peek().t !== 'eof') {
      out.push(this.statement());
      if (this.peek().t === 'nl') this.skipNl();
      else if (this.peek().t !== 'eof') throw new PineError(`Forventede linjeskift, fandt '${this.peek().v}'`, this.peek().line);
    }
    return out;
  }
  statement(): Stmt {
    const tok = this.peek();
    if (tok.t === 'id' && ['if', 'for', 'while', 'switch', 'import', 'export', 'type', 'method', 'enum'].includes(tok.v)) {
      throw new PineError(`'${tok.v}' er ikke understøttet. Scriptet må kun bruge globale linjer (ingen blokke).`, tok.line);
    }
    let varInit = false;
    if (tok.t === 'id' && (tok.v === 'var' || tok.v === 'varip')) {
      varInit = true;
      this.take();
    }
    const a = this.peek();
    const b = this.peek(1);
    if (a.t === 'id' && b.t === 'op' && (b.v === '=' || b.v === ':=')) {
      this.take();
      this.take();
      return { k: 'assign', name: a.v, op: b.v as '=' | ':=', varInit, e: this.expr(), line: a.line };
    }
    if (varInit) throw new PineError("Forventede 'navn = udtryk' efter var", a.line);
    const e = this.expr();
    if (this.peek().t === 'op' && this.peek().v === '=>') throw new PineError('Egne funktioner er ikke understøttet.', a.line);
    return { k: 'expr', e, line: a.line };
  }
  expr(): Expr {
    return this.ternary();
  }
  ternary(): Expr {
    const c = this.or();
    if (this.eatOp('?')) {
      const a = this.ternary();
      this.expectOp(':');
      const b = this.ternary();
      return { k: 'cond', c, a, b, line: c.line };
    }
    return c;
  }
  or(): Expr {
    let a = this.and();
    while (this.peek().t === 'id' && this.peek().v === 'or') {
      const t = this.take();
      a = { k: 'bin', op: 'or', a, b: this.and(), line: t.line };
    }
    return a;
  }
  and(): Expr {
    let a = this.not();
    while (this.peek().t === 'id' && this.peek().v === 'and') {
      const t = this.take();
      a = { k: 'bin', op: 'and', a, b: this.not(), line: t.line };
    }
    return a;
  }
  not(): Expr {
    if (this.peek().t === 'id' && this.peek().v === 'not') {
      const t = this.take();
      return { k: 'un', op: 'not', a: this.not(), line: t.line };
    }
    return this.compare();
  }
  compare(): Expr {
    let a = this.add();
    while (this.peek().t === 'op' && ['==', '!=', '>', '<', '>=', '<='].includes(this.peek().v)) {
      const t = this.take();
      a = { k: 'bin', op: t.v, a, b: this.add(), line: t.line };
    }
    return a;
  }
  add(): Expr {
    let a = this.mul();
    while (this.isOp('+') || this.isOp('-')) {
      const t = this.take();
      a = { k: 'bin', op: t.v, a, b: this.mul(), line: t.line };
    }
    return a;
  }
  mul(): Expr {
    let a = this.pow();
    while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
      const t = this.take();
      a = { k: 'bin', op: t.v, a, b: this.pow(), line: t.line };
    }
    return a;
  }
  pow(): Expr {
    const a = this.unary();
    if (this.eatOp('^')) return { k: 'bin', op: '^', a, b: this.pow(), line: a.line };
    return a;
  }
  unary(): Expr {
    if (this.isOp('-') || this.isOp('+')) {
      const t = this.take();
      return { k: 'un', op: t.v === '-' ? '-' : '+', a: this.unary(), line: t.line };
    }
    return this.postfix();
  }
  postfix(): Expr {
    let a = this.primary();
    while (this.eatOp('[')) {
      const off = this.expr();
      this.expectOp(']');
      a = { k: 'hist', a, off, line: a.line };
    }
    return a;
  }
  primary(): Expr {
    const t = this.peek();
    if (t.t === 'num') {
      this.take();
      return { k: 'num', v: t.n, line: t.line };
    }
    if (t.t === 'str') {
      this.take();
      return { k: 'str', v: t.v, line: t.line };
    }
    if (t.t === 'op' && t.v === '(') {
      this.take();
      const e = this.expr();
      this.expectOp(')');
      return e;
    }
    if (t.t === 'id') {
      this.take();
      if (this.eatOp('(')) {
        const args: Expr[] = [];
        const kw: Record<string, Expr> = {};
        while (!this.isOp(')')) {
          const n = this.peek();
          const after = this.peek(1);
          if (n.t === 'id' && after.t === 'op' && after.v === '=') {
            this.take();
            this.take();
            kw[n.v] = this.expr();
          } else {
            args.push(this.expr());
          }
          if (!this.eatOp(',')) break;
        }
        this.expectOp(')');
        return { k: 'call', name: t.v, args, kw, line: t.line };
      }
      return { k: 'id', v: t.v, line: t.line };
    }
    throw new PineError(`Forventede et udtryk, fandt '${t.v || 'linjeskift'}'`, t.line);
  }
}

// ─── Runtime ────────────────────────────────────────────────────────────────
interface PlotDef { node: Expr & { k: 'call' }; title: string; color: string; lineWidth: 1 | 2; values: number[]; line: number }
interface LineDef { value: number; color: string }
type Pending = { type: 'entry'; side: 'long' | 'short' } | { type: 'close' };

const num = (v: number | string): number => (typeof v === 'number' ? v : NaN);
const ok = (v: number): boolean => Number.isFinite(v);
const truth = (v: number | string): boolean => (typeof v === 'number' ? Number.isFinite(v) && v !== 0 : v.length > 0);

function builtinSeries(candles: Kline[]): Record<string, number[]> {
  return {
    open: candles.map(c => c.open), high: candles.map(c => c.high), low: candles.map(c => c.low),
    close: candles.map(c => c.close), volume: candles.map(c => c.volume),
    hl2: candles.map(c => (c.high + c.low) / 2), hlc3: candles.map(c => (c.high + c.low + c.close) / 3),
    ohlc4: candles.map(c => (c.open + c.high + c.low + c.close) / 4), hlcc4: candles.map(c => (c.high + c.low + c.close * 2) / 4),
    time: candles.map(c => c.time * 1000), bar_index: candles.map((_, i) => i),
  };
}

const UNSUPPORTED = ['request.security', 'ta.macd', 'ta.bb', 'ta.bbw', 'ta.kc', 'ta.supertrend', 'ta.pivothigh', 'ta.pivotlow', 'ta.valuewhen', 'ta.barssince', 'ta.adx', 'ta.dmi', 'ta.mfi', 'array', 'matrix', 'map', 'label', 'line', 'box', 'table'];

class Runtime {
  readonly env = new Map<string, number[]>();
  private readonly cache = new Map<Expr, number[]>();
  private readonly plots = new Map<Expr, PlotDef>();
  readonly plotOrder: PlotDef[] = [];
  readonly lines: LineDef[] = [];
  readonly inputs: { title: string; value: number }[] = [];
  private readonly inputNodes = new Set<Expr>();
  readonly warnings: string[] = [];
  private readonly warnOnce = new Set<string>();
  bar = 0;
  line = 1;
  kind: 'indicator' | 'strategy' = 'indicator';
  name = 'Pine-script';
  overlay: boolean | null = null;
  headerSeen = false;
  pending: Pending[] = [];
  position: { side: 'long' | 'short'; entry: number; entryTime: number } | null = null;
  trades: PineTrade[] = [];
  markers: { time: number; price: number; side: 'buy' | 'sell' }[] = [];
  exitStop: number | null = null;
  exitLimit: number | null = null;
  private readonly series: Record<string, number[]>;

  constructor(readonly candles: Kline[]) {
    this.series = builtinSeries(candles);
  }

  warn(key: string, text: string) {
    if (this.warnOnce.has(key)) return;
    this.warnOnce.add(key);
    this.warnings.push(text);
  }

  idValue(name: string): number | string {
    const arr = this.env.get(name);
    if (arr) return arr[this.bar] ?? NaN;
    if (name in this.series) return this.series[name][this.bar] ?? NaN;
    if (name === 'true') return 1;
    if (name === 'false') return 0;
    if (name === 'na') return NaN;
    if (name === 'strategy.long') return 'long';
    if (name === 'strategy.short') return 'short';
    if (name === 'pi') return Math.PI;
    if (name.startsWith('color.')) {
      const key = name.slice(6);
      if (COLORS[key]) return COLORS[key];
      if (key.startsWith('rgb')) return '#38d4f0';
    }
    throw new PineError(`Ukendt navn '${name}'. Det er ikke en del af den understøttede Pine-delmaengde.`, this.line);
  }

  seriesOf(e: Expr): number[] {
    if (e.k === 'id') {
      const arr = this.env.get(e.v);
      if (arr) return arr;
      if (e.v in this.series) return this.series[e.v];
      throw new PineError(`'${e.v}' er ikke en tidsserie`, e.line);
    }
    if (e.k === 'num') return new Array(this.bar + 1).fill(e.v);
    const cached = this.cache.get(e);
    if (cached) return cached;
    const arr = new Array(this.candles.length).fill(NaN);
    if (e.k === 'call') {
      for (let i = 0; i <= this.bar; i++) {
        this.bar = i;
        arr[i] = num(evalCall(this, e, i));
      }
      this.bar = Math.max(0, this.bar);
      this.cache.set(e, arr);
      return arr;
    }
    for (let i = 0; i <= this.bar; i++) arr[i] = num(evalAt(this, e, i));
    this.cache.set(e, arr);
    return arr;
  }

  input(kind: string, e: Expr): number {
    const g = (key: string, index: number): Expr | undefined => e.k === 'call' ? e.kw[key] ?? e.args[index] : undefined;
    if (kind === 'source') {
      const v = g('def', 0);
      return v ? num(evalAt(this, v, this.bar)) : this.series.close[this.bar];
    }
    const defNode = g('def', 0);
    let value = defNode ? num(evalAt(this, defNode, this.bar)) : kind === 'bool' ? 1 : NaN;
    if (!ok(value)) value = 0;
    if (!this.inputNodes.has(e)) {
      this.inputNodes.add(e);
      const titleNode = g('title', 1);
      const title = titleNode && titleNode.k === 'str' ? titleNode.v : 'Input';
      if (!this.inputs.some(i => i.title === title)) this.inputs.push({ title, value: kind === 'bool' ? value : value });
    }
    return value;
  }

  plot(e: Expr & { k: 'call' }): number {
    let def = this.plots.get(e);
    if (!def) {
      const titleNode = e.kw.title ?? e.args[1];
      const title = titleNode && titleNode.k === 'str' ? titleNode.v : `Plot ${this.plots.size + 1}`;
      const colorNode = e.kw.color ?? e.args[2];
      const color = colorNode ? colorOf(evalAt(this, colorNode, this.bar)) : PALETTE[this.plots.size % PALETTE.length];
      const widthNode = e.kw.linewidth ?? e.args[3];
      const width = widthNode ? num(evalAt(this, widthNode, this.bar)) : 2;
      def = { node: e, title, color, lineWidth: width > 1.5 ? 2 : 1, values: new Array(this.candles.length).fill(NaN), line: e.line };
      this.plots.set(e, def);
      this.plotOrder.push(def);
    }
    if (e.args.length < 1) throw new PineError('plot() kræver en serie', e.line);
    def.values[this.bar] = num(evalAt(this, e.args[0], this.bar));
    return NaN;
  }
}

function colorOf(v: number | string): string {
  return typeof v === 'string' && v ? v : PALETTE[0];
}

function rgbaFromHex(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** EMA over et array frem til indeks `end`. Pine-lignende seedning med SMA. */
function emaArray(src: number[], length: number, end: number): number {
  if (!(length >= 1) || end < 0) return NaN;
  const vals: number[] = [];
  for (let i = 0; i <= end; i++) if (Number.isFinite(src[i])) vals.push(src[i]);
  if (vals.length < length) return NaN;
  const k = 2 / (length + 1);
  let e = vals.slice(0, length).reduce((s, v) => s + v, 0) / length;
  for (let j = length; j < vals.length; j++) e = vals[j] * k + e * (1 - k);
  return e;
}
function smaArray(src: number[], length: number, end: number): number {
  if (!(length >= 1) || end - length + 1 < 0) return NaN;
  let sum = 0;
  for (let j = end - length + 1; j <= end; j++) {
    if (!Number.isFinite(src[j])) return NaN;
    sum += src[j];
  }
  return sum / length;
}
function rsiArray(src: number[], length: number, end: number): number {
  if (end < length) return NaN;
  let g = 0;
  let l = 0;
  for (let j = 1; j <= length; j++) {
    const d = src[j] - src[j - 1];
    if (!Number.isFinite(d)) return NaN;
    if (d > 0) g += d;
    else l -= d;
  }
  let ag = g / length;
  let al = l / length;
  for (let j = length + 1; j <= end; j++) {
    const d = src[j] - src[j - 1];
    if (!Number.isFinite(d)) return NaN;
    ag = (ag * (length - 1) + Math.max(d, 0)) / length;
    al = (al * (length - 1) + Math.max(-d, 0)) / length;
  }
  if (al === 0) return ag === 0 ? 50 : 100;
  return 100 - 100 / (1 + ag / al);
}

function evalCall(rt: Runtime, node: Expr & { k: 'call' }, i: number): number | string {
  const { name, args, kw } = node;
  rt.bar = i;
  rt.line = node.line;
  const arg = (idx: number, key?: string): Expr | undefined => (key ? kw[key] ?? args[idx] : args[idx]);
  const scalar = (e: Expr | undefined, fallback = NaN): number => (e ? num(evalAt(rt, e, i)) : fallback);
  const str = (e: Expr | undefined, fallback = ''): string => {
    const v = e ? evalAt(rt, e, i) : fallback;
    return typeof v === 'string' ? v : fallback;
  };
  switch (name) {
    case 'indicator':
    case 'strategy': {
      if (i === 0 && !rt.headerSeen) {
        rt.headerSeen = true;
        rt.kind = name === 'strategy' ? 'strategy' : 'indicator';
        rt.name = str(args[0], 'Pine-script');
        const overlayNode = arg(1, 'overlay');
        if (overlayNode) rt.overlay = truth(evalAt(rt, overlayNode, 0));
      }
      return NaN;
    }
    case 'plot':
      return rt.plot(node);
    case 'hline': {
      if (i === 0 && rt.lines.length < 8) {
        const v = scalar(args[0]);
        const colorNode = arg(1, 'color') ?? args[2];
        if (ok(v)) rt.lines.push({ value: v, color: colorNode ? colorOf(evalAt(rt, colorNode, 0)) : '#5a6476' });
      }
      return NaN;
    }
    case 'plotshape':
    case 'bgcolor':
    case 'barcolor':
    case 'alertcondition':
    case 'alert':
      return NaN;
    case 'input':
    case 'input.int':
    case 'input.float':
    case 'input.source':
    case 'input.bool':
    case 'input.string':
      return rt.input(name.split('.')[1] ?? 'float', node);
    case 'nz':
      return ok(scalar(args[0])) ? scalar(args[0]) : ok(scalar(args[1])) ? scalar(args[1]) : 0;
    case 'na':
      return ok(scalar(args[0])) ? 0 : 1;
    case 'color.new': {
      const base = str(args[0], '#38d4f0');
      const transp = scalar(args[1], 0);
      return transp > 0 ? rgbaFromHex(base, Math.max(0, Math.min(1, (100 - transp) / 100))) : base;
    }
    case 'color.rgb': {
      const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
      return `#${toHex(scalar(args[0]))}${toHex(scalar(args[1]))}${toHex(scalar(args[2]))}`;
    }
    case 'ta.sma':
      return smaArray(rt.seriesOf(arg(0) as Expr), Math.trunc(scalar(args[1], 14)), i);
    case 'ta.ema':
      return emaArray(rt.seriesOf(arg(0) as Expr), Math.trunc(scalar(args[1], 14)), i);
    case 'ta.rsi':
      return rsiArray(rt.seriesOf(arg(0) as Expr), Math.trunc(scalar(args[1], 14)), i);
    case 'ta.wma': {
      const s = rt.seriesOf(arg(0) as Expr);
      const n = Math.trunc(scalar(args[1], 14));
      if (i - n + 1 < 0) return NaN;
      let sum = 0;
      let w = 0;
      for (let j = 0; j < n; j++) {
        const v = s[i - n + 1 + j];
        if (!Number.isFinite(v)) return NaN;
        sum += v * (j + 1);
        w += j + 1;
      }
      return sum / w;
    }
    case 'ta.stdev': {
      const s = rt.seriesOf(arg(0) as Expr);
      const n = Math.trunc(scalar(args[1], 14));
      if (i - n + 1 < 0) return NaN;
      const mean = smaArray(s, n, i);
      if (!ok(mean)) return NaN;
      let v = 0;
      for (let j = i - n + 1; j <= i; j++) v += (s[j] - mean) ** 2;
      return Math.sqrt(v / n);
    }
    case 'ta.highest':
    case 'ta.lowest': {
      const s = rt.seriesOf(arg(0) as Expr);
      const n = Math.trunc(scalar(args[1], 14));
      if (i - n + 1 < 0) return NaN;
      let v = name === 'ta.highest' ? -Infinity : Infinity;
      for (let j = i - n + 1; j <= i; j++) {
        if (!Number.isFinite(s[j])) return NaN;
        v = name === 'ta.highest' ? Math.max(v, s[j]) : Math.min(v, s[j]);
      }
      return v;
    }
    case 'ta.change': {
      const s = rt.seriesOf(arg(0) as Expr);
      const n = Math.trunc(scalar(args[1], 1));
      return i - n >= 0 ? s[i] - s[i - n] : NaN;
    }
    case 'ta.crossover':
    case 'ta.crossunder': {
      const a = rt.seriesOf(arg(0) as Expr);
      const b = rt.seriesOf(arg(1) as Expr);
      if (i < 1) return 0;
      const [a0, a1, b0, b1] = [a[i - 1], a[i], b[i - 1], b[i]];
      if (![a0, a1, b0, b1].every(Number.isFinite)) return 0;
      return name === 'ta.crossover' ? (a0 <= b0 && a1 > b1 ? 1 : 0) : (a0 >= b0 && a1 < b1 ? 1 : 0);
    }
    case 'ta.atr': {
      const len = Math.trunc(scalar(args[0], 14));
      if (i < len) return NaN;
      const tr: number[] = [];
      for (let j = 1; j <= i; j++) {
        const c = rt.candles[j];
        const p = rt.candles[j - 1].close;
        tr.push(Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p)));
      }
      let atr = tr.slice(0, len).reduce((s, v) => s + v, 0) / len;
      for (let j = len; j < tr.length; j++) atr = (atr * (len - 1) + tr[j]) / len;
      return atr;
    }
    case 'math.abs':
      return Math.abs(scalar(args[0]));
    case 'math.max':
      return Math.max(scalar(args[0]), scalar(args[1]));
    case 'math.min':
      return Math.min(scalar(args[0]), scalar(args[1]));
    case 'math.round':
      return Math.round(scalar(args[0]) * Math.pow(10, scalar(args[1], 0))) / Math.pow(10, scalar(args[1], 0));
    case 'math.floor':
      return Math.floor(scalar(args[0]));
    case 'math.ceil':
      return Math.ceil(scalar(args[0]));
    case 'math.sqrt':
      return Math.sqrt(scalar(args[0]));
    case 'math.pow':
      return Math.pow(scalar(args[0]), scalar(args[1]));
    case 'math.log':
      return Math.log(scalar(args[0]));
    case 'strategy.entry': {
      if (truth(scalar(arg(2, 'when'), 1))) {
        const dirNode = arg(1, 'direction');
        const dir = dirNode ? evalAt(rt, dirNode, i) : 'long';
        rt.pending.push({ type: 'entry', side: dir === 'short' ? 'short' : 'long' });
      }
      return NaN;
    }
    case 'strategy.close':
    case 'strategy.close_all': {
      if (truth(scalar(arg(1, 'when'), 1))) rt.pending.push({ type: 'close' });
      return NaN;
    }
    case 'strategy.exit': {
      if (!truth(scalar(arg(4, 'when'), 1))) return NaN;
      const stop = scalar(arg(2, 'stop'));
      const limit = scalar(arg(3, 'limit'));
      rt.exitStop = ok(stop) ? stop : null;
      rt.exitLimit = ok(limit) ? limit : null;
      return NaN;
    }
    case 'strategy.cancel':
    case 'strategy.cancel_all':
      return NaN;
    default:
      if (UNSUPPORTED.some(p => name === p || name.startsWith(p + '.'))) throw new PineError(`'${name}' understøttes ikke i denne Pine-delmaengde.`, node.line);
      throw new PineError(`Ukendt funktion '${name}'.`, node.line);
  }
}

function evalAt(rt: Runtime, e: Expr, i: number): number | string {
  switch (e.k) {
    case 'num':
      return e.v;
    case 'str':
      return e.v;
    case 'id': {
      const prev = rt.bar;
      rt.bar = i;
      try {
        return rt.idValue(e.v);
      } finally {
        rt.bar = prev;
      }
    }
    case 'un': {
      const a = num(evalAt(rt, e.a, i));
      return e.op === '-' ? -a : e.op === '+' ? a : (ok(a) && a !== 0 ? 0 : 1);
    }
    case 'bin': {
      const a = num(evalAt(rt, e.a, i));
      const b = num(evalAt(rt, e.b, i));
      switch (e.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '%': return a % b;
        case '^': return Math.pow(a, b);
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '<': return a < b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case 'and': return truth(a) && truth(b) ? 1 : 0;
        case 'or': return truth(a) || truth(b) ? 1 : 0;
        default: throw new PineError(`Ukendt operator '${e.op}'`, e.line);
      }
    }
    case 'cond': {
      const c = evalAt(rt, e.c, i);
      return truth(c) ? evalAt(rt, e.a, i) : evalAt(rt, e.b, i);
    }
    case 'hist': {
      const off = num(evalAt(rt, e.off, i));
      if (!ok(off) || off < 0 || off !== Math.trunc(off)) throw new PineError('Historik-offset skal være et helt tal ≥ 0', e.line);
      if (i - off < 0) return NaN;
      return evalAt(rt, e.a, i - off);
    }
    case 'call': {
      const prev = rt.bar;
      rt.bar = i;
      try {
        return evalCall(rt, e, i);
      } finally {
        rt.bar = prev;
      }
    }
  }
}

// ─── Offentlig kørsel ───────────────────────────────────────────────────────
export function runPine(source: string, candles: Kline[]): PineOutcome {
  const empty: PineOutcome = {
    kind: 'indicator', name: 'Pine-script', overlay: true, error: null, warnings: [], plots: [], lines: [], inputs: [], trades: [], stats: null, markers: [], live: null,
  };
  const text = source.trim();
  if (!text) return { ...empty, error: 'Skriv et script eller vælg et eksempel.' };
  if (candles.length < 5) return { ...empty, error: 'Der er ikke nok kursdata på det valgte marked til at køre scriptet.' };
  let statements: Stmt[];
  try {
    statements = new Parser(lex(text)).program();
  } catch (err) {
    const pe = err as PineError;
    return { ...empty, error: `${pe.message}${pe.line ? ` (linje ${pe.line})` : ''}` };
  }
  const rt = new Runtime(candles);
  let liveState: PineLiveState | null = null;
  const close = (price: number, i: number, reason: string) => {
    const p = rt.position;
    if (!p) return;
    const exit = price;
    const ret = (() => {
      if (p.side === 'long') return (exit / p.entry - 1) * 100;
      return (1 - exit / p.entry) * 100;
    })();
    rt.trades.push({ side: p.side, entryTime: candles[p.entryTime].time, exitTime: candles[i].time, entry: p.entry, exit, pnlPct: ret, reason });
    rt.position = null;
    rt.exitStop = null;
    rt.exitLimit = null;
  };
  const open = (side: 'long' | 'short', i: number) => {
    const p = candles[i].open;
    if (rt.position) {
      if (rt.position.side === side) return;
      close(p, i, 'vending');
    }
    rt.position = { side, entry: p, entryTime: i };
    rt.markers.push({ time: candles[i].time, price: p, side: side === 'long' ? 'buy' : 'sell' });
  };
  try {
    for (let i = 0; i < candles.length; i++) {
      rt.bar = i;
      const c = candles[i];
      // Afventende signaler fra forrige bar udføres ved åbningskursen.
      const pend = rt.pending;
      rt.pending = [];
      for (const p of pend) {
        if (p.type === 'entry') open(p.side, i);
        else if (rt.position) close(c.open, i, 'signal');
      }
      for (const st of statements) {
        rt.line = st.line;
        if (st.k === 'assign') {
          const value = num(evalAt(rt, st.e, i));
          let arr = rt.env.get(st.name);
          if (st.varInit) {
            if (!arr) {
              arr = new Array(candles.length).fill(NaN);
              rt.env.set(st.name, arr);
            }
            if (i === 0) arr[0] = value;
            else if (!Number.isFinite(arr[i])) arr[i] = arr[i - 1];
            continue;
          }
          if (st.op === ':=') {
            if (!arr) throw new PineError(`'${st.name}' er ikke erklæret. Brug = første gang.`, st.line);
            arr[i] = value;
          } else {
            if (!arr) {
              arr = new Array(candles.length).fill(NaN);
              rt.env.set(st.name, arr);
            }
            arr[i] = value;
          }
        } else {
          evalAt(rt, st.e, i);
        }
      }
      // Stop og limit testes på barrens high/low. Stop antages først, hvis begge rammes.
      const p = rt.position;
      if (p) {
        const hitStop = rt.exitStop !== null && (p.side === 'long' ? c.low <= rt.exitStop : c.high >= rt.exitStop);
        const hitLimit = rt.exitLimit !== null && (p.side === 'long' ? c.high >= rt.exitLimit : c.low <= rt.exitLimit);
        if (hitStop) close(rt.exitStop as number, i, 'stop');
        else if (hitLimit) close(rt.exitLimit as number, i, 'limit');
      }
    }
    rt.bar = candles.length - 1;
    liveState = {
      side: rt.position?.side ?? null,
      entry: rt.position?.entry ?? null,
      entryTime: rt.position ? candles[rt.position.entryTime].time : null,
      stop: rt.exitStop,
      limit: rt.exitLimit,
      pendingEntry: rt.pending.find(p => p.type === 'entry')?.side ?? null,
      pendingClose: rt.pending.some(p => p.type === 'close'),
    };
    if (rt.position) close(candles[candles.length - 1].close, candles.length - 1, 'slut');
  } catch (err) {
    const pe = err as PineError;
    const msg = pe instanceof PineError ? `${pe.message}${pe.line ? ` (linje ${pe.line})` : ''}` : `Kunne ikke køre scriptet: ${(err as Error).message}`;
    return { ...empty, error: msg, warnings: rt.warnings };
  }

  const overlay = rt.overlay ?? (rt.kind === 'strategy' || /\b(close|open|high|low|hl2|hlc3|ohlc4)\b/.test(text));
  const plots = rt.plotOrder.map(p => ({ title: p.title, color: p.color, lineWidth: p.lineWidth, values: p.values, overlay }));
  if (!rt.plotOrder.length && !rt.trades.length && rt.kind === 'indicator') rt.warn('no-plot', 'Scriptet kørte uden plot eller handler. Brug plot() eller strategy.entry() for at se noget.');
  let stats: PineStats | null = null;
  if (rt.kind === 'strategy') {
    const returns = rt.trades.map(t => t.pnlPct / 100);
    let eq = 1;
    let peak = 1;
    let maxDd = 0;
    for (const r of returns) {
      eq *= 1 + r;
      peak = Math.max(peak, eq);
      maxDd = Math.min(maxDd, eq / peak - 1);
    }
    const wins = rt.trades.filter(t => t.pnlPct > 0);
    const losses = rt.trades.filter(t => t.pnlPct < 0);
    const grossWin = wins.reduce((s, t) => s + t.pnlPct, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlPct, 0));
    stats = {
      netPct: (eq - 1) * 100,
      buyHoldPct: (candles[candles.length - 1].close / candles[0].close - 1) * 100,
      maxDrawdownPct: maxDd * 100,
      trades: rt.trades.length,
      winRate: rt.trades.length ? (wins.length / rt.trades.length) * 100 : 0,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0,
      avgTradePct: rt.trades.length ? rt.trades.reduce((s, t) => s + t.pnlPct, 0) / rt.trades.length : 0,
    };
  }
  return {
    kind: rt.kind, name: rt.name, overlay, error: null, warnings: rt.warnings,
    plots, lines: overlay ? [] : rt.lines, inputs: rt.inputs, trades: rt.trades, stats, markers: rt.markers, live: liveState,
  };
}

/** Oversætter resultatet til graflag (linjer, paner og markører). */
export function pineToChart(outcome: PineOutcome, candles: Kline[], key: string): PineChart | null {
  if (outcome.error) return null;
  let panes: PaneSpec[] = [];
  const overlays: OverlaySpec[] = [];
  const plots = outcome.plots.filter(p => p.values.some(Number.isFinite));
  if (outcome.overlay) {
    for (const p of plots) {
      overlays.push({
        key: `pine:${key}:${p.title}`,
        color: p.color, lineWidth: p.lineWidth,
        data: p.values.map((v, i) => (Number.isFinite(v) ? { time: candles[i].time, value: v } : null)).filter((x): x is Point => !!x),
      });
    }
  } else if (plots.length) {
    let last: number | undefined;
    for (let i = plots[0].values.length - 1; i >= 0; i--) {
      if (Number.isFinite(plots[0].values[i])) { last = plots[0].values[i]; break; }
    }
    const levels = outcome.lines.map(l => ({ value: l.value, color: l.color }));
    panes = [{
      key: 'pine',
      title: `${outcome.name} · ${outcome.kind === 'strategy' ? 'strategi' : 'indikator'}`,
      legend: Number.isFinite(last) ? `${plots[0].title}: ${(last as number).toLocaleString('da-DK', { maximumFractionDigits: 4 })}` : '',
      levels,
      series: plots.map(p => ({
        kind: 'line' as const, label: p.title, color: p.color,
        data: p.values.map((v, i) => (Number.isFinite(v) ? { time: candles[i].time, value: v } : null)).filter((x): x is Point => !!x),
      })),
    }];
  }
  return { overlays, panes, markers: outcome.markers };
}

export const PINE_EXAMPLES: { id: string; name: string; group: 'Indikator' | 'Strategi'; source: string }[] = [
  {
    id: 'rsi', name: 'RSI med niveauer', group: 'Indikator',
    source: `//@version=5
indicator("RSI (14)", overlay=false)
length = input.int(14, "Længde")
r = ta.rsi(close, length)
plot(r, title="RSI", color=color.purple, linewidth=2)
hline(70, "Overkøbt", color=color.red)
hline(30, "Oversolgt", color=color.green)
hline(50, "Midte", color=color.gray)`,
  },
  {
    id: 'ema', name: 'EMA-kryds (plot)', group: 'Indikator',
    source: `//@version=5
indicator("EMA 9 / 21", overlay=true)
fast = ta.ema(close, 9)
slow = ta.ema(close, 21)
plot(fast, title="EMA 9", color=color.aqua, linewidth=2)
plot(slow, title="EMA 21", color=color.orange, linewidth=2)`,
  },
  {
    id: 'bollinger', name: 'Bollinger-bånd', group: 'Indikator',
    source: `//@version=5
indicator("Bollinger 20 / 2", overlay=true)
basis = ta.sma(close, 20)
dev = ta.stdev(close, 20) * 2
plot(basis, title="Midte", color=color.gray)
plot(basis + dev, title="Øvre", color=color.aqua)
plot(basis - dev, title="Nedre", color=color.aqua)`,
  },
  {
    id: 'ema-strategy', name: 'EMA-kryds med stop', group: 'Strategi',
    source: `//@version=5
strategy("EMA-kryds 9/21", overlay=true)
fast = ta.ema(close, 9)
slow = ta.ema(close, 21)
long = ta.crossover(fast, slow)
short = ta.crossunder(fast, slow)
atr = ta.atr(14)
strategy.entry("Long", strategy.long, when=long)
strategy.entry("Short", strategy.short, when=short)
strategy.exit("Exit", "Long", stop=close - atr * 2)
strategy.exit("Exit", "Short", stop=close + atr * 2)
plot(fast, title="EMA 9", color=color.aqua)
plot(slow, title="EMA 21", color=color.orange)`,
  },
  {
    id: 'rsi-strategy', name: 'RSI-gennemsnit (strategi)', group: 'Strategi',
    source: `//@version=5
strategy("RSI over 50", overlay=false)
r = ta.rsi(close, 14)
strategy.entry("Long", strategy.long, when=ta.crossover(r, 50))
strategy.close("Long", when=ta.crossunder(r, 50))
plot(r, title="RSI", color=color.aqua)
hline(50, color=color.gray)`,
  },
];
