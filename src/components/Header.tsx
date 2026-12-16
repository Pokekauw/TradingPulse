import { Bell, PanelRight, Search, Trophy, UserRound, Wallet } from 'lucide-react';
import { isExternalType, type MarketType } from '../lib/aster';
import { asOf, dateTime } from '../lib/cache';

interface Props {
  stream: { futures: boolean; spot: boolean };
  quotesAt: { futures: number; spot: number };
  currentType: MarketType;
  now: number;
  alertCount: number;
  paperCount: number;
  paperOpen: boolean;
  watchlistOpen: boolean;
  accountName: string | null;
  accountColor: string;
  onToggleWatchlist: () => void;
  onOpenMarketBrowser: () => void;
  onOpenPaper: () => void;
  onOpenAlerts: () => void;
  onOpenAccount: () => void;
  onOpenLeague: () => void;
}

export default function Header({
  stream, quotesAt, currentType, now, alertCount, paperCount, paperOpen, watchlistOpen, accountName, accountColor,
  onToggleWatchlist, onOpenMarketBrowser, onOpenPaper, onOpenAlerts, onOpenAccount, onOpenLeague,
}: Props) {
  const external = isExternalType(currentType);
  function stateOf(type: 'futures' | 'spot') {
    if (stream[type]) return 'Live';
    if (now - quotesAt[type] < 60_000) return 'REST';
    return 'Gemt';
  }
  const status = external ? 'Live' : stateOf(currentType === 'spot' ? 'spot' : 'futures');
  const feedTitle = external
    ? 'Aktier og valuta kommer fra TradingView Scanner og kan være forsinket'
    : `Futures: ${stateOf('futures')} · Spot: ${stateOf('spot')} · Senest hentet: ${dateTime(quotesAt[currentType === 'spot' ? 'spot' : 'futures'] || asOf)}`;
  return (
    <header className="app-header">
      <h1 className="brand" aria-label="TradePulse">
        <svg viewBox="0 0 34 34" width="33" height="33" fill="none" aria-hidden>
          <rect width="34" height="34" rx="9" fill="currentColor" />
          <path d="M4.8 18.2H10l4.1-10 5.5 17.5 3.8-11.9 2.3 4.4h3.5" stroke="#101318" strokeWidth="2.75" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <span>Trade<span className="text-accent">Pulse</span></span>
      </h1>
      <button className="global-search" onClick={onOpenMarketBrowser} title="Åbn markedsmenu" aria-label="Søg markeder">
        <Search size={17} />
        <span>Søg markeder</span>
        <kbd>{/Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl'} K</kbd>
      </button>
      <div className="header-right">
        <span className={`feed ${status === 'Live' ? 'live' : ''}`} title={feedTitle}>
          <i />
          {external ? 'TradingView' : 'Aster DEX'} <span>{status}</span>
        </span>
        <span className="nav-divider" />
        <button className={`nav-tool ${paperOpen ? 'is-open' : ''}`} onClick={onOpenPaper} title="Paper trading" aria-label="Paper trading" aria-pressed={paperOpen}>
          <Wallet size={18} />
          <span>Paper trading</span>
          {paperCount > 0 && <b>{paperCount}</b>}
        </button>
        <button className="nav-tool" onClick={onOpenLeague} title="Liga og leaderboard" aria-label="Liga og leaderboard">
          <Trophy size={17} />
          <span>Liga</span>
        </button>
        <button className="nav-tool account" onClick={onOpenAccount} title={accountName ? `Konto: ${accountName}` : 'Log ind eller opret profil'} aria-label={accountName ? `Konto: ${accountName}` : 'Log ind'}>
          {accountName ? <b className="avatar" style={{ background: accountColor }}>{accountName.slice(0, 1).toUpperCase()}</b> : <UserRound size={17} />}
          <span>{accountName ?? 'Log ind'}</span>
        </button>
        <button className="nav-tool alarms" onClick={onOpenAlerts} title="Prisalarmer" aria-label="Åbn prisalarmer">
          <Bell size={17} />
          <span>Alarmer</span>
          {alertCount > 0 && <b>{alertCount}</b>}
        </button>
        <span className="nav-divider" />
        <button className={`icon-button panel-trigger ${watchlistOpen ? 'is-open' : ''}`} onClick={onToggleWatchlist}
          title="Vis/skjul watchlist" aria-expanded={watchlistOpen} aria-label="Vis/skjul watchlist">
          <PanelRight size={19} />
        </button>
      </div>
    </header>
  );
}
