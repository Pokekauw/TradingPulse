import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock3, Signal } from 'lucide-react';
import Header from './components/Header';
import MarketBar from './components/MarketBar';
import Watchlist from './components/Watchlist';
import ChartToolbar from './components/ChartToolbar';
import ChartPanel, { type ChartCommands, type ChartType, type ReplayPublic } from './components/ChartPanel';
import DrawingToolbar from './components/DrawingToolbar';
import MarketInsights from './components/MarketInsights';
import MarketBrowserModal from './components/MarketBrowserModal';
import AlertsPanel, { type PriceAlert } from './components/AlertsPanel';
import PaperDock, { type PaperOrderDraft, type PaperTab } from './components/PaperDock';
import BottomPanel, { type BottomTab } from './components/BottomPanel';
import FundingOverview from './components/FundingOverview';
import ArbitrageScanner from './components/ArbitrageScanner';
import ArbitrageBotPanel from './components/ArbitrageBotPanel';
import AccountHub from './components/AccountHub';
import PnlCards, { type PnlCardFocus } from './components/PnlCards';
import ChatPanel from './components/ChatPanel';
import Toasts, { type Toast } from './components/Toasts';
import { DEFAULT_MARKET, parseMarketId, type Kline, type Ticker24h } from './lib/aster';
import type { DrawingTool } from './lib/drawings';
import { DEFAULT_HEATMAP_SETTINGS } from './lib/heatmap';
import { formatPrice, formatPriceSmart } from './lib/format';
import { DEFAULT_CANDLE_COLORS, normalizeCandleColors, type CandleColors } from './lib/chartSettings';
import { usePreference } from './lib/storage';
import { asOf, dateTime } from './lib/cache';
import { sendTelegramAlert } from './lib/telegram';
import { INDICATOR_DEFAULTS, type IndicatorKey, type IndicatorSettings } from './lib/technicals';
import type { PineChart } from './lib/pine';
import { currentUserId, endSession, listUsers, type User } from './lib/auth';
import * as league from './lib/league';
import * as paper from './lib/paper';
import * as cloud from './lib/cloud';
import { markersFor } from './lib/tradeMarkers';
import { useUniverse } from './hooks/useUniverse';
import { usePaper } from './hooks/usePaper';
import { usePineBot, type BotAccountApi } from './hooks/usePineBot';
import { useArbitrageBot } from './hooks/useArbitrageBot';

const defaultFavorites = ['BTC', 'ETH', 'SOL', 'ASTER', 'XRP', 'BNB'].map(s => `futures:${s}USDT`).concat('spot:ASTERUSDT');
const ALL_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
const EXTERNAL_INTERVALS = ['1d', '1w'];
const shortcuts: Record<string, DrawingTool> = {
  v: 'select', t: 'trendline', h: 'hline', r: 'rect', f: 'fib', l: 'long', s: 'short', x: 'text', b: 'brush', m: 'measure',
};
const BOTTOM_TABS: BottomTab[] = ['handel', 'marked', 'pine', 'funding', 'arbitrage', 'arbbot', 'vip'];

export default function App() {
  const [selectedId, setSelectedId] = usePreference('tradepulse-selected-v1', DEFAULT_MARKET.id);
  const [interval, changeInterval] = usePreference('tradepulse-interval', '5m');
  const [chartType, setChartType] = useState<ChartType>('candles');
  const [savedCandleColors, setCandleColors] = usePreference<CandleColors>('tradepulse-candle-colors-v1', DEFAULT_CANDLE_COLORS);
  const candleColors = useMemo(() => normalizeCandleColors(savedCandleColors), [savedCandleColors]);
  const [volume, setVolume] = usePreference('tradepulse-volume', true);
  const [heatmap, setHeatmap] = usePreference('tradepulse-heatmap-v1', DEFAULT_HEATMAP_SETTINGS);
  const [indicators, setIndicators] = usePreference<IndicatorSettings>('tradepulse-indicators-v1', INDICATOR_DEFAULTS);
  const [favoriteIds, setFavoriteIds] = usePreference<string[]>('tradepulse-favs-v1', defaultFavorites);
  const favorites = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const [focus, setFocus] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [replayInfo, setReplayInfo] = useState<ReplayPublic | null>(null);
  const replayActive = replayInfo !== null;
  const [watchlistOpen, setWatchlistOpen] = useState(true);
  const [mobile, setMobile] = useState(() => window.innerWidth < 1024);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  const [paperDraft, setPaperDraft] = useState<PaperOrderDraft | null>(null);
  const [paperTabReq, setPaperTabReq] = useState<{ tab: PaperTab; seq: number } | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);
  const [cardFocus, setCardFocus] = useState<PnlCardFocus | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [hub, setHub] = useState<'konto' | 'liga' | null>(null);
  const [badgeTab, setBottomTab] = usePreference<BottomTab>('tradepulse-bottom-tab-v1', 'handel');
  const bottomTab: BottomTab = BOTTOM_TABS.includes(badgeTab) ? badgeTab : 'handel';
  const [alerts, setAlerts] = usePreference<PriceAlert[]>('tradepulse-alerts-v2', []);
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  const [toasts, setToasts] = useState<Toast[]>([]);

  const [user, setUser] = useState<User | null>(() => {
    const id = currentUserId();
    return id ? listUsers().find(u => u.id === id) ?? null : null;
  });
  const [scope, setScope] = useState<'practice' | 'league'>(user ? 'league' : 'practice');
  const [season, setSeason] = useState(() => league.seasonOf());
  const [showTradeMarkers, setShowTradeMarkers] = usePreference('tradepulse-trade-markers-v1', true);

  // Firebase: andres liga-kort (live) og status for din egen deling.
  const [cloudCards, setCloudCards] = useState<league.LeagueCard[]>([]);
  const [cloudState, setCloudState] = useState<cloud.CloudState>(cloud.IDLE_CLOUD);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [tool, selectTool] = useState<DrawingTool>('select');
  const [drawColor, setDrawColor] = useState('#ffbe29');
  const [magnet, setMagnet] = useState(false);
  const [stayInMode, setStayInMode] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [locked, setLocked] = useState(false);
  const [meta, setMeta] = useState({ count: 0, hasSelection: false, canUndo: false });
  const chart = useRef<ChartCommands | null>(null);

  const candlesRef = useRef<Kline[]>([]);
  const [barRev, setBarRev] = useState(0);
  const [pineChart, setPineChart] = useState<{ chart: PineChart; key: string } | null>(null);
  const marketMapRef = useRef(new Map<string, import('./lib/aster').MarketInfo>());
  const dismissToast = useCallback((id: string) => setToasts(prev => prev.filter(t => t.id !== id)), []);
  const notify = useCallback((title: string, message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev.slice(-2), { id, title, message }]);
    window.setTimeout(() => dismissToast(id), 8000);
  }, [dismissToast]);

  function checkAlerts(updates: Ticker24h[]) {
    const triggered = alertsRef.current.filter(a => {
      if (a.triggered) return false;
      const live = updates.find(t => t.id === a.marketId);
      return !!live && live.close > 0 && (a.condition === 'above' ? live.close >= a.price : live.close <= a.price);
    });
    if (!triggered.length) return;
    const ids = new Set(triggered.map(a => a.id));
    alertsRef.current = alertsRef.current.map(a => (ids.has(a.id) ? { ...a, triggered: true } : a));
    setAlerts(alertsRef.current);
    for (const a of triggered) {
      const m = marketMapRef.current.get(a.marketId);
      const live = updates.find(t => t.id === a.marketId);
      const label = m ? `${m.base}/${m.quote} ${m.marketType === 'futures' ? 'Perp' : m.marketType === 'spot' ? 'Spot' : m.marketType === 'fx' ? 'Valuta' : 'Aktie'}` : parseMarketId(a.marketId).symbol;
      const toast: Toast = {
        id: a.id,
        title: `Prisalarm udløst: ${label}`,
        message: `Nu ${formatPriceSmart(live?.close ?? a.price, m?.decimals)} (${a.condition === 'above' ? 'over' : 'under'} ${formatPriceSmart(a.price, m?.decimals)})`,
      };
      setToasts(prev => [...prev.slice(-2), toast]);
      window.setTimeout(() => dismissToast(a.id), 8000);
      try {
        if ('Notification' in window && Notification.permission === 'granted') new Notification(toast.title, { body: toast.message });
      } catch {
        /* In-app-notifikationer virker uden systemtilladelse. */
      }
      const parsed = parseMarketId(a.marketId);
      void sendTelegramAlert({
        symbol: m?.base ?? parsed.symbol,
        quote: m?.quote,
        marketType: m?.marketType ?? parsed.marketType,
        condition: a.condition,
        price: a.price,
        currentPrice: live?.close ?? a.price,
      }).catch(() => {
        notify('Telegram-besked kunne ikke sendes', 'Alarmen er registreret i TradePulse. Kontrollér Telegram-forbindelsen under Alarmer.');
      });
    }
  }

  const universe = useUniverse(selectedId, checkAlerts);
  const { markets, primaries, market, ticker, tickers, premium, funding, fundingAt, openInterestUsd, marketMap, stream, quotesAt, dkk, extAt, extError, externalMeta } = universe;
  marketMapRef.current = marketMap;

  const markPrice = market.marketType === 'futures' ? (premium?.markPrice ?? ticker?.close) : ticker?.close;
  const practice = usePaper(market, markPrice, funding, paperOpen, { storageKey: 'tradepulse-paper-v2', startCapital: 10000 });
  const leaguePaper = usePaper(market, markPrice, funding, paperOpen, {
    storageKey: user ? league.leagueKey(user.id, season) : 'tradepulse-league-v1:gæst',
    startCapital: () => league.LEAGUE_START_DKK / dkk.rate,
  });
  const usingLeague = scope === 'league' && !!user;
  const activePaper = usingLeague ? leaguePaper : practice;
  const activeScope = usingLeague ? 'league' : 'practice';

  // Separat FundingRate Arbitrage-scanner (kun Aster, Lighter, Hyperliquid) & Liga-finansieret Arbitrage-bot.
  const scannerActive = bottomTab === 'funding' || bottomTab === 'arbitrage' || bottomTab === 'arbbot';
  const arbBot = useArbitrageBot({
    userId: user?.id ?? null,
    season,
    scannerActive,
    leagueTransfer: leaguePaper.transfer,
    notify,
  });
  const totalLeagueEquityUsd = leaguePaper.equity + arbBot.equityUsd;

  // Grønne/røde pile for egne handler på det viste marked.
  const tradeMarkers = useMemo(
    () => (showTradeMarkers ? markersFor(activePaper.account, market.id) : []),
    [showTradeMarkers, activePaper.account, market.id],
  );

  const toggleIndicator = useCallback((key: IndicatorKey) => {
    setIndicators(prev => ({ ...prev, [key]: !prev[key] }));
  }, [setIndicators]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const resize = () => {
      setMobile(window.innerWidth < 1024);
      if (window.innerWidth >= 1024) setMobileOpen(false);
    };
    const seasonTimer = window.setInterval(() => {
      const next = league.seasonOf();
      setSeason(prev => (prev === next ? prev : next));
    }, 20_000);
    window.addEventListener('resize', resize);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(seasonTimer);
      window.removeEventListener('resize', resize);
    };
  }, []);

  useEffect(() => {
    setScope(user ? 'league' : 'practice');
  }, [user?.id]);

  // Gem ligakontoen med månedens startkurs, og arkivér afsluttede sæsoner.
  useEffect(() => {
    if (!user) return;
    const existing = league.loadLeagueAccount(user.id, season);
    league.saveLeagueAccount({
      userId: user.id, season, account: leaguePaper.account,
      startRate: existing?.startRate ?? dkk.rate, startDkk: existing?.startDkk ?? league.LEAGUE_START_DKK,
    });
  }, [user, season, leaguePaper.account, dkk.rate]);

  useEffect(() => {
    if (!user) return;
    for (let k = 1; k <= 6; k++) league.archiveSeason(user.id, league.shiftSeason(season, -k));
  }, [user, season]);

  // ── Firebase-deling af liga-trades ────────────────────────────────────────
  const leagueSnapRef = useRef({ user, season, account: leaguePaper.account, equity: totalLeagueEquityUsd, rate: dkk.rate });
  leagueSnapRef.current = { user, season, account: leaguePaper.account, equity: totalLeagueEquityUsd, rate: dkk.rate };
  const lastCardKeyRef = useRef('');

  const publishLeagueCard = useCallback(async () => {
    const snap = leagueSnapRef.current;
    if (!snap.user) return;
    const card = league.buildOwnCard(snap.user, snap.season, snap.account, snap.equity, snap.rate);
    const key = `${card.season}|${card.tradeCount}|${card.openPositions.length}|${card.trades[0]?.closedAt ?? 0}|${Math.round(card.equityDkk)}`;
    if (key === lastCardKeyRef.current) return;
    lastCardKeyRef.current = key;
    const error = await cloud.publishCard(card, snap.user.id);
    setPublishError(error);
  }, []);

  // Nulstil nøglen ved skift af bruger, så den nye profil altid publiceres.
  useEffect(() => {
    lastCardKeyRef.current = '';
    setPublishError(null);
  }, [user?.id]);

  // Abonnér på liga-kort fra de andre deltagere, så deres handler vises live.
  useEffect(() => {
    if (!user) {
      setCloudCards([]);
      setCloudState(cloud.IDLE_CLOUD);
      return;
    }
    setCloudState({ status: 'syncing', message: '' });
    const unsubscribe = cloud.subscribeCards(season, (cards, error) => {
      setCloudCards(cards);
      setCloudState(error ? { status: 'error', message: error } : { status: 'ok', message: '' });
    });
    return () => unsubscribe?.();
  }, [user, season]);

  // Publicér dit kort, når kontoen eller arbitrage-botten ændrer sig.
  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => { void publishLeagueCard(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [user, season, leaguePaper.account, arbBot.state.balanceUsd, arbBot.state.trades.length, publishLeagueCard]);

  // Hjerteslag: hold formuen opdateret hos de andre, også uden nye handler.
  useEffect(() => {
    if (!user) return;
    void publishLeagueCard();
    const timer = window.setInterval(() => { void publishLeagueCard(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [user, season, publishLeagueCard]);

  const allowedIntervals = useMemo(
    () => (market.provider === 'tv' ? EXTERNAL_INTERVALS : ALL_INTERVALS),
    [market.provider],
  );
  // Brug altid et gyldigt interval med det samme (undgår dobbelt load og gammelt range ved skift krypto <-> aktie).
  const effectiveInterval = allowedIntervals.includes(interval) ? interval : allowedIntervals[0];
  useEffect(() => {
    if (!allowedIntervals.includes(interval)) changeInterval(allowedIntervals[0]);
  }, [allowedIntervals, interval, changeInterval]);

  const handleCandles = useCallback((candles: Kline[], _event?: 'load' | 'bar' | 'replay') => {
    candlesRef.current = candles;
    setBarRev(v => v + 1);
  }, []);
  const getCandles = useCallback(() => candlesRef.current, []);
  const marketKey = `${market.id}|${effectiveInterval}`;
  const onPine = useCallback((result: PineChart | null, key: string) => {
    setPineChart(result ? { chart: result, key } : null);
  }, []);
  const pineProp = pineChart && pineChart.key === marketKey ? pineChart.chart : null;
  const leagueAccountKey = user ? `league:${user.id}:${season}` : null;
  const activeAccountKey = usingLeague && leagueAccountKey ? leagueAccountKey : 'practice';
  const activeAccountLabel = usingLeague && user ? `Liga · ${user.username}` : 'Øvekonto';
  const accounts = useMemo(() => {
    const map: Record<string, BotAccountApi | undefined> = { practice };
    if (leagueAccountKey) map[leagueAccountKey] = leaguePaper;
    return map;
  }, [leagueAccountKey, practice, leaguePaper]);
  const accountOptions = useMemo(() => {
    const list = [{ key: 'practice', label: 'Øvekonto', free: practice.free }];
    if (user && leagueAccountKey) list.push({ key: leagueAccountKey, label: `Liga · ${user.username}`, free: leaguePaper.free });
    return list;
  }, [practice.free, leaguePaper.free, user, leagueAccountKey]);
  const pineBot = usePineBot({
    accounts, accountOptions,
    chartMarketKey: marketKey, chartMarketLabel: `${market.base}/${market.quote} · ${effectiveInterval}`,
    market, interval: effectiveInterval, getCandles, barRev, replayActive, notify,
  });

  const openPaperOn = useCallback((tab?: PaperTab) => {
    if (tab) setPaperTabReq({ tab, seq: Date.now() + Math.random() });
    setPaperOpen(true);
  }, []);

  const openCards = useCallback((target?: PnlCardFocus | null) => {
    setCardFocus(target ?? null);
    setCardsOpen(true);
  }, []);

  const focusTradeOnChart = useCallback((id: string, timeSec?: number) => {
    setSelectedId(id);
    if (timeSec !== undefined && Number.isFinite(timeSec)) {
      chart.current?.focusTime(id, timeSec);
    }
    const stage = document.querySelector('.chart-stage');
    if (stage instanceof HTMLElement) {
      stage.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [setSelectedId]);

  const updateStopsChecked = useCallback((positionId: string, sl: number | null, tp: number | null) => {
    const pos = activePaper.account.positions.find(p => p.id === positionId);
    if (!pos || pos.closing) {
      notify('Position ikke længere åben', 'Kun positioner, der ikke er ved at lukke, kan få ændret SL/TP.');
      return;
    }
    const error = paper.validateStops(pos, sl, tp);
    if (error) {
      notify('Ugyldige SL/TP-niveauer', error);
      return;
    }
    activePaper.updateStops(positionId, sl, tp);
    notify('Position opdateret', `SL/TP opdateret på ${pos.base}/${pos.quote}.`);
  }, [activePaper, notify]);

  const heatmapSupported = market.marketType === 'futures';
  const activePositionForMarket = useMemo(
    () => activePaper.account.positions.find(p => p.marketId === market.id) ?? null,
    [activePaper.account.positions, market.id],
  );

  const primaryIds = useMemo(() => new Set(primaries.map(m => m.id)), [primaries]);

  function addAlert(input: Omit<PriceAlert, 'id' | 'triggered' | 'createdAt'>) {
    setAlerts(prev => [{ ...input, id: `${Date.now()}-${Math.random()}`, triggered: false, createdAt: Date.now() }, ...prev]);
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
  }

  function toggleFavorite(id: string) {
    setFavoriteIds(prev => (prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]));
  }

  function onAuth(next: User) {
    setUser(next);
    setHub(null);
  }
  function onLogout() {
    endSession();
    setUser(null);
    setScope('practice');
    setHub(null);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 'k') {
        e.preventDefault();
        setAlertsOpen(false);
        setMobileOpen(false);
        setBrowserOpen(v => !v);
        return;
      }
      if (browserOpen || alertsOpen || mobileOpen) {
        if (key === 'escape') {
          setBrowserOpen(false);
          setAlertsOpen(false);
          setMobileOpen(false);
        }
        return;
      }
      if ((e.target as HTMLElement)?.closest('input, textarea, select, [contenteditable]')) return;
      if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault();
        chart.current?.undo();
      } else if (key === 'escape') {
        if (tool === 'select' && !meta.hasSelection) setFocus(false);
        selectTool('select');
        chart.current?.deselect();
      } else if (key === 'backspace' || key === 'delete') {
        chart.current?.deleteSelected();
      } else if (!e.altKey && !e.metaKey && !e.ctrlKey && shortcuts[key]) {
        selectTool(shortcuts[key]);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [browserOpen, mobileOpen, alertsOpen, tool, meta.hasSelection]);

  const listVisible = mobile ? mobileOpen : watchlistOpen;
  const missingPrices = (['futures', 'spot'] as const).filter(type => !stream[type] && now - quotesAt[type] > 60_000);
  const snapshotTime = Math.min(...(missingPrices.length ? missingPrices.map(type => quotesAt[type] || asOf) : [asOf]));
  const openPaperItems = activePaper.account.positions.length + activePaper.account.orders.length;
  const counts = useMemo(() => {
    const out = { futures: 0, spot: 0, stock: 0, fx: 0 };
    for (const m of primaries) out[m.marketType === 'futures' || m.marketType === 'spot' ? m.marketType : m.marketType === 'fx' ? 'fx' : 'stock'] += 1;
    return out;
  }, [primaries]);

  return (
    <div className={`terminal ${focus ? 'focus-mode' : ''}`}>
      {!focus && (
        <Header
          alertCount={alerts.filter(a => !a.triggered).length}
          paperCount={openPaperItems}
          paperOpen={paperOpen}
          watchlistOpen={listVisible}
          accountName={user?.username ?? null}
          accountColor={user?.color ?? '#ffc536'}
          onToggleWatchlist={() => (mobile ? setMobileOpen(v => !v) : setWatchlistOpen(v => !v))}
          onOpenPaper={() => setPaperOpen(v => !v)}
          onOpenAlerts={() => setAlertsOpen(true)}
          onOpenMarketBrowser={() => setBrowserOpen(true)}
          onOpenAccount={() => setHub('konto')}
          onOpenLeague={() => setHub(user ? 'liga' : 'konto')}
          onOpenChat={() => setChatOpen(true)}
        />
      )}
      <div className="workspace">
        <main className="workbench">
          <DrawingToolbar
            activeTool={tool}
            onSelectTool={selectTool}
            color={drawColor}
            onChangeColor={color => { setDrawColor(color); chart.current?.applyColor(color); }}
            magnet={magnet}
            onToggleMagnet={() => setMagnet(v => !v)}
            stayInMode={stayInMode}
            onToggleStayInMode={() => setStayInMode(v => !v)}
            hidden={hidden}
            onToggleHidden={() => setHidden(v => !v)}
            locked={locked}
            onToggleLocked={() => setLocked(v => !v)}
            canUndo={meta.canUndo}
            onUndo={() => chart.current?.undo()}
            drawingCount={meta.count}
            hasSelection={meta.hasSelection}
            onDeleteSelected={() => chart.current?.deleteSelected()}
            onClearAll={() => chart.current?.clearAll()}
          />
          <MarketBar market={market} ticker={ticker} premium={premium} openInterestUsd={openInterestUsd} onOpen={() => setBrowserOpen(true)} now={now} />
          <ChartToolbar
            intervals={allowedIntervals}
            interval={effectiveInterval}
            setInterval={changeInterval}
            type={chartType}
            changeType={setChartType}
            candleColors={candleColors}
            onChangeCandleColors={colors => setCandleColors(normalizeCandleColors(colors))}
            volume={volume}
            toggleVolume={() => setVolume(v => !v)}
            showTradeMarkers={showTradeMarkers}
            toggleTradeMarkers={() => setShowTradeMarkers(v => !v)}
            heatmap={heatmap}
            changeHeatmap={setHeatmap}
            marketType={market.marketType}
            heatmapSupported={heatmapSupported}
            reset={() => chart.current?.resetView()}
            focus={focus}
            toggleFocus={() => setFocus(v => !v)}
            indicators={indicators}
            onToggleIndicator={toggleIndicator}
            onClearIndicators={() => setIndicators(INDICATOR_DEFAULTS)}
            replayActive={!!replayInfo && !replayInfo.exiting}
            onToggleReplay={() => chart.current?.toggleReplay()}
          />
          <ChartPanel
            market={market}
            interval={effectiveInterval}
            chartType={chartType}
            candleColors={candleColors}
            showVolume={volume}
            heatmap={heatmap}
            openInterestUsd={openInterestUsd}
            fundingRate={premium?.lastFundingRate ?? 0}
            overlays={activePaper.overlays}
            tradeMarkers={tradeMarkers}
            indicators={indicators}
            onToggleIndicator={toggleIndicator}
            pine={pineProp}
            onCandles={handleCandles}
            onReplayState={setReplayInfo}
            openPosition={activePositionForMarket}
            currentPrice={ticker?.close ?? premium?.markPrice ?? null}
            heatmapSupported={heatmapSupported}
            focus={focus}
            onQuickTrade={(draft) => {
              setPaperDraft({ id: Date.now() + Math.random(), ...draft });
              setPaperOpen(true);
            }}
            onUpdatePositionStops={updateStopsChecked}
            onQuickAlert={(price) => {
              const ref = ticker?.close ?? premium?.markPrice ?? price;
              const condition = price >= ref ? 'above' : 'below';
              addAlert({ marketId: market.id, price, condition });
              notify(
                'Prisalarm oprettet',
                `${market.base}/${market.quote} ${condition === 'above' ? 'over' : 'under'} ${formatPrice(price, market.decimals)}`,
              );
            }}
            onToggleDrawingsHidden={() => setHidden(v => !v)}
            onToggleDrawingsLocked={() => setLocked(v => !v)}
            onToggleVolume={() => setVolume(v => !v)}
            onToggleHeatmap={() => setHeatmap(h => ({ ...h, enabled: !h.enabled }))}
            onClearIndicators={() => setIndicators(INDICATOR_DEFAULTS)}
            onToggleFocus={() => setFocus(v => !v)}
            onNotify={notify}
            activeTool={tool}
            onChangeTool={selectTool}
            drawColor={drawColor}
            onChangeDrawColor={setDrawColor}
            magnet={magnet}
            stayInMode={stayInMode}
            drawingsHidden={hidden}
            drawingsLocked={locked}
            onDrawingMetaChange={setMeta}
            commandRef={chart}
          />
          <BottomPanel
            tab={bottomTab}
            onTab={setBottomTab}
            arbRunning={arbBot.state.enabled}
            arbOpenCount={arbBot.state.positions.length}
            arbReadyCount={arbBot.summary.opportunities.filter(o => o.qualifies).length}
            account={activePaper.account}
            marks={activePaper.marks}
            scope={activeScope}
            canSwitchScope={!!user}
            onScope={setScope}
            season={usingLeague ? league.seasonLabel(season) : undefined}
            onOpenPaper={openPaperOn}
            onOpenCards={openCards}
            onSelectMarket={focusTradeOnChart}
            onUpdateStops={updateStopsChecked}
            onClosePosition={activePaper.closeManual}
            marketKey={marketKey}
            getCandles={getCandles}
            barRev={barRev}
            onPine={onPine}
            pine={{
              bot: pineBot.view, isReplay: replayActive, accountOptions, defaultAccountKey: activeAccountKey,
              leverageAllowed: market.marketType === 'futures',
              onStartBot: pineBot.startBot, onStopBot: pineBot.stopBot,
            }}
            fundingView={(
              <FundingOverview
                markets={markets}
                tickers={tickers}
                funding={funding}
                fundingAt={fundingAt}
                dexListings={arbBot.listings}
                scanning={arbBot.scanning}
                now={now}
                onRefresh={() => void arbBot.runScan({ forceBooks: false, allowTrade: arbBot.state.enabled })}
                onSelectMarket={(id) => focusTradeOnChart(id)}
              />
            )}
            arbitrageView={(
              <ArbitrageScanner
                arb={arbBot}
                now={now}
                onSelectMarket={(id) => focusTradeOnChart(id)}
                onOpenBot={() => setBottomTab('arbbot')}
              />
            )}
            arbBotView={(
              <ArbitrageBotPanel
                arb={arbBot}
                leagueFreeUsd={leaguePaper.free}
                dkkRate={dkk.rate}
                seasonLabel={league.seasonLabel(season)}
                username={user?.username ?? null}
                now={now}
                onOpenAuth={() => setHub('konto')}
                onOpenScanner={() => setBottomTab('arbitrage')}
              />
            )}
          >
            <MarketInsights markets={markets} funding={funding} fundingAt={fundingAt} />
          </BottomPanel>
        </main>
        <Watchlist
          markets={primaries}
          tickers={tickers}
          selectedId={market.id}
          onSelect={setSelectedId}
          favorites={favorites}
          favoriteOrder={favoriteIds}
          onToggleFavorite={toggleFavorite}
          onReorderFavorites={setFavoriteIds}
          open={listVisible && !focus}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />
      </div>
      {!focus && (
        <footer className="statusbar">
          <div className="flex items-center gap-2">
            <Signal size={15} strokeWidth={2.75} className={missingPrices.length ? 'text-accent' : 'text-positive'} />
            {missingPrices.length
              ? <span className="text-accent">{missingPrices.join(' / ')}: gemt {dateTime(snapshotTime)}</span>
              : <><span>{counts.futures} perps</span><span className="dot" /><span>{counts.spot} spot</span><span className="dot" /><span>{counts.stock} aktier</span><span className="dot" /><span>{counts.fx} valuta</span></>}
            {extError && <span className="text-accent" title="TradingView Scanner svarede ikke ved seneste forsøg. Seneste kendte kurser vises."> · aktier/valuta afventer</span>}
          </div>
          <div className="credits">
            <a href="https://alternative.me/crypto/fear-and-greed-index/" target="_blank" rel="noreferrer">Alternative.me</a><span className="dot" />
            <a href="https://www.coingecko.com/" target="_blank" rel="noreferrer">CoinGecko</a><span className="dot" />
            <a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noreferrer">TFTC</a> · Data provided by SoSoValue<span className="dot" />
            <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" title={`Aktier og valuta fra TradingView Scanner${extAt ? `, senest modtaget ${new Date(extAt).toISOString().slice(11, 16)} UTC` : ''}. Kan være forsinket. Dagskurser til og med ${new Date(externalMeta.barsThrough * 1000).toISOString().slice(0, 10)}.`}>TradingView (aktier &amp; valuta)</a>
          </div>
          <div className="utc"><Clock3 size={13} />{new Date(now).toISOString().slice(11, 19)} UTC</div>
        </footer>
      )}
      {browserOpen && (
        <MarketBrowserModal
          open
          markets={markets}
          primaries={primaryIds}
          tickers={tickers}
          funding={funding}
          favorites={favorites}
          selectedId={market.id}
          onSelect={setSelectedId}
          onToggleFavorite={toggleFavorite}
          onClose={() => setBrowserOpen(false)}
        />
      )}
      {alertsOpen && (
        <AlertsPanel
          open
          alerts={alerts}
          markets={primaries}
          marketMap={marketMap}
          tickers={tickers}
          defaultMarketId={market.id}
          onClose={() => setAlertsOpen(false)}
          onAdd={addAlert}
          onDelete={id => setAlerts(prev => prev.filter(a => a.id !== id))}
          onClearTriggered={() => setAlerts(prev => prev.filter(a => !a.triggered))}
        />
      )}
      <PaperDock
        open={paperOpen}
        onDismiss={() => setPaperOpen(false)}
        market={market}
        account={activePaper.account}
        marks={activePaper.marks}
        quote={activePaper.quote}
        book={activePaper.book}
        scope={activeScope}
        scopeAvailable={!!user}
        onScope={setScope}
        league={usingLeague ? { season: league.seasonLabel(season), resetLabel: league.resetLabel(season), startDkk: league.LEAGUE_START_DKK, rate: dkk.rate } : null}
        draft={paperDraft}
        requestedTab={paperTabReq}
        onMarket={activePaper.placeMarket}
        onLimit={activePaper.placeLimit}
        onClosePosition={activePaper.closeManual}
        onUpdateStops={activePaper.updateStops}
        onCancelOrder={activePaper.cancelOrder}
        onReset={practice.resetAccount}
        onFees={activePaper.setFees}
      />
      {hub && (
        <AccountHub
          initialTab={hub === 'liga' ? 'liga' : 'konto'}
          user={user}
          season={season}
          rate={dkk.rate}
          rateDate={dkk.date}
          account={leaguePaper.account}
          equityUsd={totalLeagueEquityUsd}
          arbEquityUsd={arbBot.equityUsd}
          cloudCards={cloudCards}
          cloudState={cloudState}
          publishError={publishError}
          onAuth={onAuth}
          onLogout={onLogout}
          onClose={() => setHub(null)}
        />
      )}
      {cardsOpen && (
        <PnlCards
          account={activePaper.account}
          marks={activePaper.marks}
          accountLabel={activeAccountLabel}
          focus={cardFocus}
          onUpdateStops={updateStopsChecked}
          onSelectMarket={focusTradeOnChart}
          onClose={() => { setCardsOpen(false); setCardFocus(null); }}
        />
      )}
      {chatOpen && (
        <ChatPanel
          user={user}
          account={activePaper.account}
          marks={activePaper.marks}
          accountLabel={activeAccountLabel}
          onOpenAuth={() => { setChatOpen(false); setHub('konto'); }}
          onClose={() => setChatOpen(false)}
        />
      )}
      <Toasts toasts={toasts} onDismiss={dismissToast} />
      <span className="sr-only" aria-live="polite">Aktivt marked {market.base}/{market.quote}. {dkk.rate ? `USD/DKK ${formatPrice(dkk.rate, 4)}` : ''}</span>
    </div>
  );
}
