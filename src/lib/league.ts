// Månedsliga for paper-handel. Alt ligger lokalt i browseren. Deltagere sammenlignes
// ved at udveksle selvrapporterede "liga-kort" (JSON). Der er ingen server.
import * as paper from './paper';

export const LEAGUE_START_DKK = 100_000;
export const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const seasonFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit' });
const ARCHIVE = 'tradepulse-league-archive-v1:';
const IMPORTS = 'tradepulse-league-imports-v1';

export type Season = string; // YYYY-MM

export function seasonOf(now = Date.now()): Season {
  const parts = seasonFormat.formatToParts(now);
  const year = parts.find(p => p.type === 'year')?.value ?? '0000';
  const month = parts.find(p => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

export function shiftSeason(season: Season, months: number): Season {
  const [y, m] = season.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function seasonLabel(season: Season): string {
  const [y, m] = season.split('-').map(Number);
  return `${MONTHS[Math.max(0, Math.min(11, m - 1))]} ${y}`;
}

export function resetLabel(season: Season): string {
  const next = shiftSeason(season, 1);
  const [, m] = next.split('-').map(Number);
  return `1. ${MONTHS[m - 1]}`;
}

export function leagueKey(userId: string, season: Season): string {
  return `tradepulse-league-v1:${userId}:${season}`;
}

export interface LeagueAccount {
  userId: string;
  season: Season;
  account: paper.Account;
  startRate: number;
  startDkk: number;
}

export function loadLeagueAccount(userId: string, season: Season): LeagueAccount | null {
  try {
    const raw = JSON.parse(localStorage.getItem(leagueKey(userId, season)) ?? 'null');
    if (!raw || raw.season !== season || raw.userId !== userId) return null;
    const account = paper.normalize(raw.account);
    if (!account) return null;
    return { userId, season, account, startRate: raw.startRate, startDkk: raw.startDkk };
  } catch {
    return null;
  }
}

export function saveLeagueAccount(entry: LeagueAccount) {
  try {
    localStorage.setItem(leagueKey(entry.userId, entry.season), JSON.stringify(entry));
  } catch {
    /* ignorér */
  }
}

export interface CardPosition {
  symbol: string; base: string; side: 'long' | 'short'; leverage: number;
  entry: number; margin: number; openedAt: number; reason?: string;
}
export interface CardTrade {
  symbol: string; base: string; side: 'long' | 'short'; leverage: number; margin: number;
  entry: number; exit: number; openedAt: number; closedAt: number; netPnl: number; roi: number; reason: string;
}
export interface LeagueCard {
  protocol: 'tradepulse-league-card';
  version: 1;
  username: string;
  season: Season;
  exportedAt: number;
  currency: 'DKK';
  startDkk: number;
  equityDkk: number;
  roiPct: number;
  tradeCount: number;
  winRate: number;
  openPositions: CardPosition[];
  trades: CardTrade[];
}

const finite = (v: unknown, min = -1e15, max = 1e15): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const text = (v: unknown, max = 24) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Laver et kort over den aktuelle ligakonto. */
export function buildOwnCard(
  user: { username: string }, season: Season, account: paper.Account, equityUsd: number, rate: number,
): LeagueCard {
  const stats = paper.statsOf(account.trades);
  return {
    protocol: 'tradepulse-league-card', version: 1, username: user.username, season,
    exportedAt: Date.now(), currency: 'DKK', startDkk: LEAGUE_START_DKK,
    equityDkk: equityUsd * rate, roiPct: (equityUsd * rate / LEAGUE_START_DKK - 1) * 100,
    tradeCount: stats.count, winRate: stats.winRate,
    openPositions: account.positions.map(p => ({
      symbol: p.symbol, base: p.base, side: p.side, leverage: p.leverage, entry: p.entry, margin: p.margin, openedAt: p.openedAt,
    })),
    trades: account.trades.slice(0, 200).map(t => ({
      symbol: t.symbol, base: t.base, side: t.side, leverage: t.leverage, margin: t.margin, entry: t.entry, exit: t.exit,
      openedAt: t.openedAt, closedAt: t.closedAt, netPnl: t.netPnl, roi: t.roi, reason: t.reason,
    })),
  };
}

/** Validerer et importeret kort. Ukendte felter kasseres. */
export function sanitizeCard(raw: unknown): LeagueCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (c.protocol !== 'tradepulse-league-card' || c.version !== 1) return null;
  const username = text(c.username).trim();
  if (username.length < 1) return null;
  if (typeof c.season !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(c.season)) return null;
  if (!finite(c.equityDkk, -1e12, 1e12) || !finite(c.startDkk, 1, 1e12) || !finite(c.roiPct, -1e4, 1e4)) return null;
  const positions: CardPosition[] = Array.isArray(c.openPositions) ? c.openPositions.slice(0, 60).flatMap(raw => {
    const p = raw as Record<string, unknown>;
    if (!text(p.symbol) || (p.side !== 'long' && p.side !== 'short') || !finite(p.entry, 0, 1e12) || !finite(p.margin, 0, 1e12)) return [];
    return [{ symbol: text(p.symbol).toUpperCase(), base: text(p.base, 12) || text(p.symbol).toUpperCase(), side: p.side, leverage: Math.max(1, Math.min(100, finite(p.leverage) ? p.leverage : 1)), entry: p.entry, margin: p.margin, openedAt: finite(p.openedAt) ? p.openedAt : 0 }];
  }) : [];
  const trades: CardTrade[] = Array.isArray(c.trades) ? c.trades.slice(0, 200).flatMap(raw => {
    const t = raw as Record<string, unknown>;
    if (!text(t.symbol) || (t.side !== 'long' && t.side !== 'short') || !finite(t.entry, 0, 1e12) || !finite(t.exit, 0, 1e12) || !finite(t.netPnl)) return [];
    return [{
      symbol: text(t.symbol).toUpperCase(), base: text(t.base, 12) || text(t.symbol).toUpperCase(), side: t.side,
      leverage: Math.max(1, Math.min(100, finite(t.leverage) ? t.leverage : 1)),
      margin: finite(t.margin, 0, 1e12) ? t.margin : 0, entry: t.entry, exit: t.exit,
      openedAt: finite(t.openedAt) ? t.openedAt : 0, closedAt: finite(t.closedAt) ? t.closedAt : 0,
      netPnl: t.netPnl, roi: finite(t.roi) ? t.roi : 0, reason: text(t.reason) || 'manuel',
    }];
  }) : [];
  return {
    protocol: 'tradepulse-league-card', version: 1, username, season: c.season, exportedAt: finite(c.exportedAt) ? c.exportedAt : Date.now(),
    currency: 'DKK', startDkk: c.startDkk, equityDkk: c.equityDkk, roiPct: c.roiPct,
    tradeCount: finite(c.tradeCount, 0, 100000) ? c.tradeCount : trades.length,
    winRate: finite(c.winRate, 0, 100) ? c.winRate : 0, openPositions: positions, trades,
  };
}

export function loadImports(): LeagueCard[] {
  try {
    const raw = JSON.parse(localStorage.getItem(IMPORTS) ?? '[]');
    return Array.isArray(raw) ? raw.flatMap(x => { const c = sanitizeCard(x); return c ? [c] : []; }) : [];
  } catch {
    return [];
  }
}
export function saveImports(cards: LeagueCard[]) {
  try {
    localStorage.setItem(IMPORTS, JSON.stringify(cards.slice(0, 80)));
  } catch {
    /* ignorér */
  }
}

export interface Standing {
  username: string;
  equityDkk: number;
  roiPct: number;
  tradeCount: number;
  winRate: number;
  own: boolean;
  card: LeagueCard;
}

export function standings(ownCard: LeagueCard | null, imports: LeagueCard[], season: Season): Standing[] {
  const rows: Standing[] = [];
  if (ownCard) {
    rows.push({ username: ownCard.username, equityDkk: ownCard.equityDkk, roiPct: ownCard.roiPct, tradeCount: ownCard.tradeCount, winRate: ownCard.winRate, own: true, card: ownCard });
  }
  for (const card of imports) {
    if (card.season !== season) continue;
    if (ownCard && card.username.toLocaleLowerCase('da') === ownCard.username.toLocaleLowerCase('da')) continue;
    rows.push({ username: card.username, equityDkk: card.equityDkk, roiPct: card.roiPct, tradeCount: card.tradeCount, winRate: card.winRate, own: false, card });
  }
  return rows.sort((a, b) => b.equityDkk - a.equityDkk || b.roiPct - a.roiPct);
}

export interface ArchiveEntry {
  season: Season; startDkk: number; endDkk: number; roiPct: number; trades: number; wins: number; closedAt: number;
}

export function loadArchive(userId: string): ArchiveEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ARCHIVE + userId) ?? '[]');
    return Array.isArray(raw) ? raw.filter(e => e && typeof e.season === 'string' && Number.isFinite(e.endDkk)) : [];
  } catch {
    return [];
  }
}
export function saveArchive(userId: string, entries: ArchiveEntry[]) {
  try {
    localStorage.setItem(ARCHIVE + userId, JSON.stringify(entries.slice(-24)));
  } catch {
    /* ignorér */
  }
}
export function archiveSeason(userId: string, season: Season) {
  const entry = loadLeagueAccount(userId, season);
  if (!entry) return;
  if (loadArchive(userId).some(e => e.season === season)) return;
  const account = entry.account;
  const wins = account.trades.filter(t => t.netPnl > 0).length;
  const equityDkk = account.wallet * entry.startRate; // åbne positioner indgår ikke i den afsluttede saldo
  saveArchive(userId, [...loadArchive(userId), {
    season, startDkk: entry.startDkk, endDkk: equityDkk, roiPct: (equityDkk / entry.startDkk - 1) * 100,
    trades: account.trades.length, wins, closedAt: Date.now(),
  }]);
}
