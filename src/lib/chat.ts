// Fælles chat til logget-ind brugere via Cloud Firestore (kollektionen "chatMessages").
// Beskeder kan indeholde tekst, en vedhæftet tekstfil (f.eks. Pine-script) og/eller
// et PnL-kort bygget fra paper-kontoen. Som liga-kort er data selvrapporterede.
import {
  addDoc, collection, limit, onSnapshot, orderBy, query, type Unsubscribe,
} from 'firebase/firestore';
import { firestore } from './firebase';
import * as paper from './paper';

const COLLECTION = 'chatMessages';
export const MAX_TEXT = 4_000;
export const MAX_FILE_TEXT = 60_000;

/** Vedhæftet tekstfil (Pine-script eller notat). */
export interface ChatFile {
  name: string;
  text: string;
}

/** Snapshot af et PnL-kort (åben position eller afsluttet handel). */
export interface ChatCard {
  kind: 'open' | 'closed';
  marketId: string;
  base: string;
  quote: string;
  side: 'long' | 'short';
  leverage: number;
  entry: number;
  /** Lukket kurs for afsluttede handler; null for åbne positioner. */
  exit: number | null;
  /** Seneste mark for åbne positioner; null for afsluttede handler. */
  mark: number | null;
  margin: number;
  /** PnL i USD: realiseret for lukkede, urealiseret for åbne. */
  pnl: number;
  /** Afkast på margin i procent. */
  roi: number;
  openedAt: number;
  closedAt: number | null;
  reason: string | null;
  accountLabel: string;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  color: string;
  text: string;
  at: number;
  file?: ChatFile;
  card?: ChatCard;
}

const str = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function sanitizeFile(raw: unknown): ChatFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = str((raw as ChatFile).name)?.slice(0, 120);
  const text = str((raw as ChatFile).text)?.slice(0, MAX_FILE_TEXT);
  if (!name || text == null) return null;
  return { name, text };
}

function sanitizeCard(raw: unknown): ChatCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<ChatCard>;
  const kind = c.kind === 'open' || c.kind === 'closed' ? c.kind : null;
  const side = c.side === 'long' || c.side === 'short' ? c.side : null;
  const marketId = str(c.marketId);
  const base = str(c.base);
  const quote = str(c.quote);
  if (!kind || !side || !marketId || !base || !quote) return null;
  const entry = num(c.entry);
  const margin = num(c.margin);
  const pnl = num(c.pnl);
  const roi = num(c.roi);
  const openedAt = num(c.openedAt);
  if (entry == null || margin == null || pnl == null || roi == null || openedAt == null) return null;
  return {
    kind,
    marketId,
    base: base.slice(0, 16),
    quote: quote.slice(0, 16),
    side,
    leverage: Math.max(1, Math.min(100, num(c.leverage) ?? 1)),
    entry,
    exit: num(c.exit),
    mark: num(c.mark),
    margin,
    pnl,
    roi,
    openedAt,
    closedAt: num(c.closedAt),
    reason: str(c.reason)?.slice(0, 40) ?? null,
    accountLabel: (str(c.accountLabel) ?? 'Øvekonto').slice(0, 40),
  };
}

/** Validerer et Firestore-dokument til en ChatMessage (ellers null). */
export function sanitizeMessage(id: string, raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<ChatMessage>;
  const userId = str(m.userId)?.slice(0, 64);
  const username = str(m.username)?.slice(0, 32);
  const color = str(m.color)?.slice(0, 16);
  const at = num(m.at);
  if (!userId || !username || !color || at == null) return null;
  const text = (str(m.text) ?? '').slice(0, MAX_TEXT);
  const file = m.file ? sanitizeFile(m.file) : undefined;
  const card = m.card ? sanitizeCard(m.card) : undefined;
  if (!text && !file && !card) return null;
  return { id, userId, username, color, text, at, ...(file ? { file } : {}), ...(card ? { card } : {}) };
}

/** Bygger et PnL-kort ud fra en åben position. */
export function cardFromPosition(p: paper.Position, mark: number, accountLabel: string): ChatCard {
  const pnl = paper.unrealized(p, mark);
  return {
    kind: 'open',
    marketId: p.marketId,
    base: p.base,
    quote: p.quote,
    side: p.side,
    leverage: p.leverage,
    entry: p.entry,
    exit: null,
    mark,
    margin: p.margin,
    pnl,
    roi: p.margin > 0 ? (pnl / p.margin) * 100 : 0,
    openedAt: p.openedAt,
    closedAt: null,
    reason: null,
    accountLabel,
  };
}

/** Bygger et PnL-kort ud fra en afsluttet handel. */
export function cardFromTrade(t: paper.Trade, accountLabel: string): ChatCard {
  return {
    kind: 'closed',
    marketId: t.marketId,
    base: t.base,
    quote: t.quote,
    side: t.side,
    leverage: t.leverage,
    entry: t.entry,
    exit: t.exit,
    mark: null,
    margin: t.margin,
    pnl: t.netPnl,
    roi: t.roi,
    openedAt: t.openedAt,
    closedAt: t.closedAt,
    reason: t.reason,
    accountLabel,
  };
}

function errorText(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: string }).code) : '';
  if (code === 'permission-denied') {
    return 'Firestore afviste adgangen. Åbn sikkerhedsreglerne for projektet, så chatten kan læses og skrives.';
  }
  if (code === 'unavailable' || code === 'failed-precondition') {
    return 'Firestore er ikke tilgængelig lige nu. Prøv igen om et øjeblik.';
  }
  const message = error instanceof Error ? error.message : String(error ?? 'ukendt fejl');
  return `Kunne ikke tale med Firebase: ${message}`;
}

/** Sender en besked til fælleschatten. Returnerer null ved succes, ellers en fejlbesked. */
export async function sendMessage(input: Omit<ChatMessage, 'id'>): Promise<string | null> {
  const db = firestore();
  if (!db) return 'Firebase kunne ikke startes i denne browser.';
  const message = sanitizeMessage('udkast', input);
  if (!message) return 'Beskeden var tom eller ugyldig.';
  try {
    const { id: _drop, ...payload } = message;
    await addDoc(collection(db, COLLECTION), {
      ...payload,
      ...(payload.file ? { file: payload.file } : {}),
      ...(payload.card ? { card: payload.card } : {}),
    });
    return null;
  } catch (error) {
    return errorText(error);
  }
}

/**
 * Abonnerer på de seneste 100 beskeder (ældst først).
 * Callbacken får en ren liste plus en evt. fejlbesked (null ved ok).
 * Returnerer en unsubscribe-funktion, eller null hvis Firebase ikke kan startes.
 */
export function subscribeMessages(
  onChange: (messages: ChatMessage[], error: string | null) => void,
): Unsubscribe | null {
  const db = firestore();
  if (!db) {
    onChange([], 'Firebase kunne ikke startes i denne browser.');
    return null;
  }
  try {
    return onSnapshot(
      query(collection(db, COLLECTION), orderBy('at', 'desc'), limit(100)),
      snapshot => {
        const messages = snapshot.docs.flatMap(doc => {
          const message = sanitizeMessage(doc.id, doc.data());
          return message ? [message] : [];
        });
        onChange(messages.reverse(), null);
      },
      error => onChange([], errorText(error)),
    );
  } catch (error) {
    onChange([], errorText(error));
    return null;
  }
}
