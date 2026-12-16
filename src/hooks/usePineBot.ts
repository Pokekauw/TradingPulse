// Pine-bot: lader en Pine-strategi handle på en paper-konto fra det øjeblik,
// den startes. Historiske signaler bruges kun til at kende strategiens stil-
// ling; selve handlen sker til den aktuelle markedskurs.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Kline, MarketInfo } from '../lib/aster';
import { runPine, type PineLiveState } from '../lib/pine';
import type { Account, OrderInput, PaperMarket, Side } from '../lib/paper';
import { readSaved, save } from '../lib/storage';
import { toPaperMarket } from './usePaper';

export interface PineBotConfig {
  id: string;
  accountKey: string;
  accountLabel: string;
  marketKey: string;
  marketLabel: string;
  market: PaperMarket;
  source: string;
  name: string;
  margin: number;
  leverage: number;
  interval: string;
  startedAt: number;
}

export interface PineBotView extends PineBotConfig {
  status: 'paused' | 'running' | 'error';
  message: string;
  side: Side | null;
  pendingEntry: Side | null;
  pendingClose: boolean;
  lastEvalAt: number | null;
  lastClosedTime: number | null;
  positionSide: Side | null;
}

export interface BotAccountApi {
  getAccount: () => Account;
  closeManual: (id: string) => void;
  placeMarket: (input: OrderInput) => Promise<string | null>;
  updateStops: (id: string, sl: number | null, tp: number | null) => void;
}

export interface StartBotInput {
  source: string;
  name?: string;
  margin: number;
  leverage: number;
  /** Nøglen til den paper-konto, botten skal handle på (øve eller liga). */
  accountKey: string;
}

export interface BotAccountOption {
  key: string;
  label: string;
  free: number;
}

interface Args {
  accounts: Record<string, BotAccountApi | undefined>;
  accountOptions: BotAccountOption[];
  chartMarketKey: string;
  chartMarketLabel: string;
  market: MarketInfo;
  interval: string;
  getCandles: () => Kline[];
  barRev: number;
  replayActive: boolean;
  notify?: (title: string, message: string, tone?: 'info' | 'win' | 'loss') => void;
}

const STORAGE_KEY = 'tradepulse-pine-bot-v2';
const DEFAULT_PAUSED = {
  status: 'paused' as const,
  message: 'Starter Pine-bot…',
  side: null as Side | null,
  pendingEntry: null as Side | null,
  pendingClose: false,
  lastEvalAt: null as number | null,
  lastClosedTime: null as number | null,
  positionSide: null as Side | null,
};

function readBot(): PineBotConfig | null {
  const raw = readSaved<Partial<PineBotConfig> | null>(STORAGE_KEY, null);
  if (!raw || typeof raw !== 'object') return null;
  const m = raw.market as Partial<PaperMarket> | undefined;
  if (
    typeof raw.id !== 'string' || typeof raw.accountKey !== 'string' || typeof raw.marketKey !== 'string' ||
    typeof raw.source !== 'string' || !raw.source.trim() || !m || typeof m.id !== 'string' ||
    typeof m.symbol !== 'string' || (m.marketType !== 'futures' && m.marketType !== 'spot') ||
    typeof m.base !== 'string' || typeof m.quote !== 'string' || !(raw.margin as number > 0) ||
    !(raw.leverage as number >= 1) || !Number.isFinite(raw.margin) || !Number.isFinite(raw.leverage)
  ) return null;
  return {
    ...(raw as PineBotConfig),
    source: raw.source.slice(0, 12000),
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'Pine-bot',
    accountLabel: typeof raw.accountLabel === 'string' ? raw.accountLabel : 'Paper-konto',
    marketLabel: typeof raw.marketLabel === 'string' ? raw.marketLabel : `${m.base}/${m.quote}`,
    interval: typeof raw.interval === 'string' ? raw.interval : '',
    leverage: Math.max(1, Math.min(100, Math.round(raw.leverage as number))),
    margin: Math.max(1, raw.margin as number),
  };
}

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

export function usePineBot(args: Args) {
  const [bot, setBot] = useState<PineBotConfig | null>(() => readBot());
  const botRef = useRef(bot);
  botRef.current = bot;
  const [runtime, setRuntime] = useState<{
    status: 'paused' | 'running' | 'error';
    message: string;
    side: Side | null;
    pendingEntry: Side | null;
    pendingClose: boolean;
    lastEvalAt: number | null;
    lastClosedTime: number | null;
    positionSide: Side | null;
  }>(DEFAULT_PAUSED);
  const argsRef = useRef(args);
  argsRef.current = args;
  const busyRef = useRef(false);
  const lastEvalRef = useRef<{ key: string; source: string } | null>(null);

  const commitBot = useCallback((next: PineBotConfig | null) => {
    botRef.current = next;
    setBot(next);
    if (next) save(STORAGE_KEY, next);
    else {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        /* ignorér */
      }
    }
  }, []);

  const stopBot = useCallback(async () => {
    const b = botRef.current;
    if (!b) return;
    lastEvalRef.current = null;
    const accounts = argsRef.current.accounts;
    // Luk de positioner, botten har åbnet. Vi søger i de aktuelt tilgængelige konti.
    const closes: Promise<void>[] = [];
    for (const api of Object.values(accounts)) {
      if (!api) continue;
      const positions = api.getAccount().positions.filter(p => p.botId === b.id);
      for (const p of positions) api.closeManual(p.id);
      if (positions.length) {
        closes.push((async () => {
          const started = Date.now();
          while (Date.now() - started < 4000) {
            if (!api.getAccount().positions.some(p => p.botId === b.id && p.closing === null)) return;
            await sleep(120);
          }
        })());
      }
    }
    await Promise.all(closes);
    commitBot(null);
    setRuntime({ ...DEFAULT_PAUSED, message: 'Botten er stoppet.' });
    argsRef.current.notify?.('Pine-bot stoppet', 'Eventuelle åbne bot-positioner er lukket til markedskurs.', 'info');
  }, [commitBot]);

  const startBot = useCallback((input: StartBotInput): { ok: boolean; error?: string } => {
    const a = argsRef.current;
    if (botRef.current) return { ok: false, error: 'Der kører allerede en Pine-bot. Stop den først.' };
    if (a.replayActive) return { ok: false, error: 'Replay er aktivt. Afslut replay, før du starter en Pine-bot.' };
    if (!(input.margin > 0) || !Number.isFinite(input.margin)) return { ok: false, error: 'Angiv en margin over 0.' };
    const candles = a.getCandles();
    const closed = candles.slice(0, -1);
    const data = closed.length >= 5 ? closed : candles;
    if (data.length < 5) return { ok: false, error: 'Der er ikke nok afsluttede barer endnu.' };
    const check = runPine(input.source, data);
    if (check.error) return { ok: false, error: `Scriptfejl: ${check.error}` };
    if (check.kind !== 'strategy') return { ok: false, error: 'Kun strategier (strategy(...)) kan handle. Vælg eller skriv en strategi.' };
    const chosen = a.accountOptions.find(o => o.key === input.accountKey);
    if (!chosen || !a.accounts[chosen.key]) return { ok: false, error: 'Vælg en tilgængelig konto til botten.' };
    const futures = a.market.marketType === 'futures';
    const leverage = futures ? Math.max(1, Math.min(100, Math.round(input.leverage))) : 1;
    const next: PineBotConfig = {
      id: `pine-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      accountKey: chosen.key,
      accountLabel: chosen.label,
      marketKey: a.chartMarketKey,
      marketLabel: a.chartMarketLabel,
      market: toPaperMarket(a.market),
      source: input.source.slice(0, 12000),
      name: input.name || check.name || 'Pine-strategi',
      margin: input.margin,
      leverage,
      interval: a.interval,
      startedAt: Date.now(),
    };
    lastEvalRef.current = null;
    busyRef.current = false;
    commitBot(next);
    setRuntime({ ...DEFAULT_PAUSED, message: 'Starter Pine-bot…' });
    a.notify?.(`Pine-bot startet: ${next.name}`, `${next.marketLabel} · ${next.accountLabel} · ${input.margin} USD margin${futures ? ` · ${leverage}x` : ' · 1x'}. Følger strategien fra nu.`, 'info');
    return { ok: true };
  }, [commitBot]);

  // Evaluér når en ny bar lukker (eller når bot/kontekst ændrer sig).
  const accountsKey = Object.keys(args.accounts).sort().join('|');
  useEffect(() => {
    const b = botRef.current;
    if (!b) return;
    const a = argsRef.current;
    const pause = (message: string) => setRuntime(prev => (prev.status === 'paused' && prev.message === message ? prev : {
      ...prev, status: 'paused', message, side: null, pendingEntry: null, pendingClose: false,
    }));
    if (a.replayActive) { pause('Pause: replay er aktiv. Afslut replay for at lade botten handle igen.'); return; }
    if (a.chartMarketKey !== b.marketKey) {
      pause(`Pause: grafen viser et andet marked eller tidsinterval. Åbn ${b.marketLabel} for at genoptage.`);
      return;
    }
    const api = a.accounts[b.accountKey];
    if (!api) { pause('Pause: kontoen er ikke tilgængelig. Log ind på den konto, botten tilhører.'); return; }
    const candles = a.getCandles();
    if (candles.length < 8) { pause('Pause: afventer kursdata…'); return; }
    const closed = candles.slice(0, -1);
    if (closed.length < 8) { pause('Pause: afventer nok afsluttede barer…'); return; }
    const lastClosed = closed[closed.length - 1].time;
    const evalKey = `${b.id}|${lastClosed}`;
    if (lastEvalRef.current?.key === evalKey && lastEvalRef.current.source === b.source) return;
    if (busyRef.current) return;
    busyRef.current = true;

    (async () => {
      const out = runPine(b.source, closed);
      if (out.error || out.kind !== 'strategy' || !out.live) {
        lastEvalRef.current = { key: evalKey, source: b.source };
        setRuntime(prev => ({ ...prev, status: 'error', message: `Scriptfejl: ${out.error ?? 'strategien kunne ikke køres'}` }));
        return;
      }
      const live: PineLiveState = out.live;
      let desired: Side | null = live.side;
      if (live.pendingClose) desired = null;
      if (live.pendingEntry) desired = live.pendingEntry;

      const account = api.getAccount();
      const botPositions = account.positions.filter(p => p.botId === b.id);
      const mismatched = botPositions.filter(p => desired === null || p.side !== desired);
      for (const p of mismatched) api.closeManual(p.id);
      if (mismatched.length) {
        const started = Date.now();
        let settled = false;
        while (Date.now() - started < 6000) {
          const positions = api.getAccount().positions.filter(p => p.botId === b.id);
          if (!positions.some(p => desired === null || p.side !== desired)) { settled = true; break; }
          await sleep(130);
        }
        if (!settled) {
          lastEvalRef.current = { key: evalKey, source: b.source };
          setRuntime(prev => ({ ...prev, status: 'error', message: 'Kunne ikke lukke den gamle bot-position i tide. Prøver igen ved næste bar.' }));
          return;
        }
      }

      let current = api.getAccount().positions.find(p => p.botId === b.id && desired !== null && p.side === desired) ?? null;
      if (desired && !current) {
        const err = await api.placeMarket({
          market: b.market, side: desired, kind: 'market', margin: b.margin,
          leverage: b.market.marketType === 'futures' ? b.leverage : 1,
          botId: b.id, botName: b.name,
        });
        if (err) {
          lastEvalRef.current = { key: evalKey, source: b.source };
          setRuntime(prev => ({ ...prev, status: 'error', message: `Kunne ikke åbne ${desired === 'long' ? 'long' : 'short'}: ${err}` }));
          a.notify?.(`Pine-bot kunne ikke åbne position`, err, 'loss');
          return;
        }
        current = api.getAccount().positions.find(p => p.botId === b.id && p.side === desired) ?? null;
        if (current) {
          a.notify?.(
            `Pine-bot åbnede ${desired === 'long' ? 'LONG' : 'SHORT'}`,
            `${b.marketLabel} · ${b.name} · til markedskurs ${current.entry} · margin ${b.margin} USD${b.leverage > 1 ? ` · ${b.leverage}x` : ''}`,
            desired === 'long' ? 'win' : 'loss',
          );
        }
      }

      let positionSide: Side | null = null;
      if (current) {
        positionSide = current.side;
        const entry = current.entry;
        // Pine levels are conditional exit prices; keep them on the paper position,
        // so the live paper engine can execute a stop/target as price crosses.
        const stop = live.stop !== null && Number.isFinite(live.stop) && (current.side === 'long' ? live.stop < entry : live.stop > entry) ? live.stop : null;
        const limit = live.limit !== null && Number.isFinite(live.limit) && (current.side === 'long' ? live.limit > entry : live.limit < entry) ? live.limit : null;
        api.updateStops(current.id, stop, limit);
      }
      lastEvalRef.current = { key: evalKey, source: b.source };
      setRuntime({
        status: 'running', message: current ? `Følger strategien: ${current.side === 'long' ? 'LONG' : 'SHORT'}` : 'Følger strategien: flad',
        side: desired, pendingEntry: live.pendingEntry, pendingClose: live.pendingClose,
        lastEvalAt: Date.now(), lastClosedTime: lastClosed, positionSide,
      });
    })().catch((err: unknown) => {
      lastEvalRef.current = { key: evalKey, source: b.source };
      setRuntime(prev => ({ ...prev, status: 'error', message: `Pine-bot-fejl: ${(err as Error).message}` }));
    }).finally(() => { busyRef.current = false; });
  }, [bot?.id, bot?.source, args.barRev, args.replayActive, args.chartMarketKey, accountsKey]);

  const view: PineBotView | null = bot ? {
    ...bot,
    ...runtime,
    pendingEntry: runtime.pendingEntry,
    pendingClose: runtime.pendingClose,
    side: runtime.side,
    status: runtime.status,
    message: runtime.message,
  } : null;

  return { bot, view, startBot, stopBot };
}

export type PineBot = ReturnType<typeof usePineBot>;
