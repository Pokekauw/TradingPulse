import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, BellRing, CheckCircle2, ExternalLink, Link2, Plus, Search, Smartphone, Trash2, Unlink, X } from 'lucide-react';
import { marketTypeLabel, parseMarketId, type MarketInfo, type Ticker24h } from '../lib/aster';
import { formatPrice, formatPriceSmart } from '../lib/format';
import { createTelegramConnectLink, disconnectTelegram, getTelegramStatus, TELEGRAM_BOT_URL, type TelegramConnectLink, type TelegramStatus } from '../lib/telegram';
import { cn } from '../utils/cn';
import Token from './Token';

export interface PriceAlert {
  id: string;
  marketId: string; // `${marketType}:${symbol}`
  price: number;
  condition: 'above' | 'below';
  triggered: boolean;
  createdAt: number;
}

function telegramErrorText(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : '';
  if (message === 'not_configured') return 'Telegram-notifikationer er ikke konfigureret på serveren endnu.';
  if (message === 'too_many_requests') return 'Der er oprettet for mange forbindelseslinks. Vent lidt, og prøv igen.';
  if (message.toLowerCase().includes('fetch')) return 'Telegram-tjenesten er ikke tilgængelig lige nu.';
  return message || fallback;
}

interface AlertsPanelProps {
  open: boolean;
  alerts: PriceAlert[];
  markets: MarketInfo[];
  marketMap: Map<string, MarketInfo>;
  tickers: Record<string, Ticker24h>;
  defaultMarketId: string;
  onClose: () => void;
  onAdd: (alert: Omit<PriceAlert, 'id' | 'triggered' | 'createdAt'>) => void;
  onDelete: (id: string) => void;
  onClearTriggered: () => void;
}

export default function AlertsPanel({
  open,
  alerts,
  markets,
  marketMap,
  tickers,
  defaultMarketId,
  onClose,
  onAdd,
  onDelete,
  onClearTriggered,
}: AlertsPanelProps) {
  const [selectedId, setSelectedId] = useState(defaultMarketId);
  const [search, setSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [price, setPrice] = useState('');
  const [condition, setCondition] = useState<'above' | 'below'>('above');
  const [telegram, setTelegram] = useState<TelegramStatus & { loading: boolean; error: string | null }>({
    configured: false, connected: false, botUsername: 'dkwiew_bot', loading: true, error: null,
  });
  const [telegramLink, setTelegramLink] = useState<TelegramConnectLink | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramActionError, setTelegramActionError] = useState<string | null>(null);

  const refreshTelegram = useCallback(async () => {
    try {
      const status = await getTelegramStatus();
      setTelegram({ ...status, loading: false, error: null });
      if (status.connected) {
        setTelegramLink(null);
        setTelegramActionError(null);
      }
    } catch (error) {
      setTelegram(prev => ({
        ...prev,
        loading: false,
        error: telegramErrorText(error, 'Telegram-status kunne ikke hentes.'),
      }));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshTelegram();
    const timer = window.setInterval(() => void refreshTelegram(), 4000);
    return () => window.clearInterval(timer);
  }, [open, refreshTelegram]);

  const connectTelegram = async () => {
    setTelegramBusy(true);
    setTelegramActionError(null);
    try {
      setTelegramLink(await createTelegramConnectLink());
    } catch (error) {
      setTelegramActionError(telegramErrorText(error, 'Forbindelseslinket kunne ikke oprettes.'));
    } finally {
      setTelegramBusy(false);
    }
  };

  const unlinkTelegram = async () => {
    setTelegramBusy(true);
    setTelegramActionError(null);
    try {
      await disconnectTelegram();
      setTelegramLink(null);
      await refreshTelegram();
      setTelegramActionError('Telegram-forbindelsen er afbrudt.');
    } catch (error) {
      setTelegramActionError(telegramErrorText(error, 'Telegram-forbindelsen kunne ikke afbrydes.'));
    } finally {
      setTelegramBusy(false);
    }
  };

  useEffect(() => {
    if (open) {
      setSelectedId(defaultMarketId);
      setPickerOpen(false);
      setSearch('');
    }
  }, [open, defaultMarketId]);

  const market = marketMap.get(selectedId);
  const currentPrice = tickers[selectedId]?.close;
  const decimals = market?.decimals ?? 2;

  const pickerResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? markets.filter((m) => `${m.base} ${m.symbol} ${m.quote}`.toLowerCase().includes(q))
      : [...markets].sort((a, b) => (tickers[b.id]?.quoteVolume ?? 0) - (tickers[a.id]?.quoteVolume ?? 0));
    return list.slice(0, 30);
  }, [markets, tickers, search]);

  const applyQuickPct = (pct: number) => {
    if (!currentPrice) return;
    const target = currentPrice * (1 + pct / 100);
    setCondition(pct >= 0 ? 'above' : 'below');
    setPrice(target.toFixed(decimals));
  };

  const submit = () => {
    const value = parseFloat(price.replace(',', '.'));
    if (!isFinite(value) || value <= 0) return;
    onAdd({ marketId: selectedId, price: value, condition });
    setPrice('');
  };

  const active = alerts.filter((a) => !a.triggered);
  const triggered = alerts.filter((a) => a.triggered);

  return (
    <>
      <div
        onClick={onClose}
        className={cn(
          'fixed inset-0 z-40 bg-black/60 transition-opacity duration-200',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      />
      <aside role="dialog" aria-label="Prisalarmer" aria-modal="true"
        className={cn(
          'fixed right-0 top-0 z-50 flex h-full w-full max-w-sm flex-col border-l border-[#232a38] bg-[#10141d] shadow-2xl transition-transform duration-200',
          open ? 'translate-x-0' : 'translate-x-full',
        )}
      >
        <div className="flex items-center justify-between border-b border-[#1e2533] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#f0b90b]" />
            <h2 className="text-sm font-semibold text-[#e8eaf0]">Prisalarmer</h2>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8a93a6] transition hover:bg-[#1a2130] hover:text-white"
            aria-label="Luk"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="rounded-xl border border-[#232a38] bg-[#151b28] p-3.5">
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8a93a6]">Ny alarm</p>

            {/* Søgbar markedsvælger */}
            <label className="mb-1 block text-[11px] text-[#8a93a6]">Marked</label>
            <div className="relative mb-3">
              <button
                type="button"
                onClick={() => setPickerOpen((v) => !v)}
                className="flex w-full items-center justify-between rounded-md border border-[#232a38] bg-[#0b0e14] px-3 py-2 text-xs font-semibold text-[#e8eaf0] hover:border-[#2c3547]"
              >
                <span className="flex items-center gap-2">
                  {market && <Token symbol={market.base} size={20} />}
                  <span>
                    {market ? `${market.base}/${market.quote}` : parseMarketId(selectedId).symbol}
                  </span>
                  <span className="rounded bg-[#1a2130] px-1 py-0.5 text-[9.5px] uppercase text-[#8a93a6]">
                    {marketTypeLabel(market?.marketType ?? parseMarketId(selectedId).marketType)}
                  </span>
                </span>
                <span className="text-[10px] text-[#6f7a90]">Skift</span>
              </button>

              {pickerOpen && (
                <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[#2a3346] bg-[#10141d] shadow-xl">
                  <div className="flex items-center gap-2 border-b border-[#1e2533] px-2.5 py-2">
                    <Search className="h-3.5 w-3.5 text-[#5f6b80]" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Søg marked…"
                      autoFocus
                      className="w-full bg-transparent text-xs text-[#e8eaf0] outline-none"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto">
                    {pickerResults.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(m.id);
                          setPickerOpen(false);
                          setSearch('');
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#1a2130]"
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="font-semibold text-[#e8eaf0]">{m.base}</span>
                          <span className="text-[#6f7a90]">/{m.quote}</span>
                          <span className="text-[9.5px] uppercase text-[#5f6b80]">
                            {marketTypeLabel(m.marketType)}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-[#8a93a6]">
                          {tickers[m.id] ? formatPrice(tickers[m.id].close, m.decimals) : '-'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <label className="mb-1 block text-[11px] text-[#8a93a6]">
              Betingelse
              {currentPrice !== undefined && (
                <span className="ml-2 font-mono text-[#d1d4dc]">Nu: {formatPrice(currentPrice, decimals)}</span>
              )}
            </label>
            <div className="mb-3 grid grid-cols-2 gap-1.5">
              <button
                onClick={() => setCondition('above')}
                className={cn(
                  'rounded-md border px-2 py-2 text-xs font-semibold transition',
                  condition === 'above'
                    ? 'border-[#16c784] bg-[#16c784]/10 text-[#16c784]'
                    : 'border-[#232a38] text-[#8a93a6] hover:text-white',
                )}
              >
                Stiger over
              </button>
              <button
                onClick={() => setCondition('below')}
                className={cn(
                  'rounded-md border px-2 py-2 text-xs font-semibold transition',
                  condition === 'below'
                    ? 'border-[#f6465d] bg-[#f6465d]/10 text-[#f6465d]'
                    : 'border-[#232a38] text-[#8a93a6] hover:text-white',
                )}
              >
                Falder under
              </button>
            </div>

            <label className="mb-1 block text-[11px] text-[#8a93a6]">Pris ({market?.quote ?? 'USDT'})</label>
            <input
              type="number"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={currentPrice ? formatPrice(currentPrice, decimals) : 'Indtast målpris'}
              className="mb-2.5 w-full rounded-md border border-[#232a38] bg-[#0b0e14] px-3 py-2 font-mono text-sm text-[#e8eaf0] outline-none transition focus:border-[#f0b90b]"
            />

            <div className="mb-3.5 flex flex-wrap gap-1.5">
              {[-10, -5, -2, 2, 5, 10].map((p) => (
                <button
                  key={p}
                  onClick={() => applyQuickPct(p)}
                  className="rounded-md border border-[#232a38] px-2 py-1 font-mono text-[11px] text-[#8a93a6] transition hover:border-[#2c3547] hover:text-white"
                >
                  {p > 0 ? '+' : ''}
                  {p}%
                </button>
              ))}
            </div>

            <button
              onClick={submit}
              disabled={!price || parseFloat(price.replace(',', '.')) <= 0}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-[#f0b90b] px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-[#ffc61a] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="h-4 w-4" /> Opret alarm
            </button>
          </div>

          <section className="mt-3 rounded-xl border border-[#2a3346] bg-[#151b28] p-3.5" aria-label="Telegram-notifikationer">
            <div className="mb-2 flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#2aabee]" />
              <strong className="text-xs font-semibold text-[#e8eaf0]">Notifikationer på telefonen</strong>
              {telegram.connected && <span className="ml-auto rounded-full bg-[#16c784]/10 px-2 py-0.5 text-[10px] font-medium text-[#16c784]">Forbundet</span>}
            </div>
            <p className="text-[11px] leading-relaxed text-[#9aa5b8]">
              TradePulse er en webapp og sender ikke iPhone-push. Til telefonen kan du knytte Telegram til og få en besked, når en alarm udløses. Alarmovervågningen kræver, at TradePulse er åben og modtager live-kurser.
            </p>

            {telegram.loading ? (
              <p className="mt-2 text-[11px] text-[#6f7a90]">Tjekker Telegram-forbindelse…</p>
            ) : telegram.error ? (
              <div className="mt-2 grid gap-2">
                <p className="text-[11px] text-[#f0b90b]">{telegram.error}. Prøv igen, eller åbn botten direkte.</p>
                <a href={TELEGRAM_BOT_URL} target="_blank" rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 text-[11px] text-[#8fd5ff] hover:underline">
                  <ExternalLink className="h-3 w-3" /> Åbn Dkview_bot
                </a>
              </div>
            ) : telegram.connected ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[#a8b3c5]">Tilknyttet @{telegram.botUsername}</span>
                <button type="button" disabled={telegramBusy} onClick={() => void unlinkTelegram()}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[#394354] px-2.5 py-1.5 text-[11px] text-[#c8d1df] hover:bg-[#202735] disabled:opacity-50">
                  <Unlink className="h-3 w-3" /> Afbryd
                </button>
              </div>
            ) : (
              <div className="mt-3 grid gap-2">
                {telegram.configured ? (
                  <>
                    <button type="button" disabled={telegramBusy} onClick={() => void connectTelegram()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#2aabee] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#229bd8] disabled:cursor-wait disabled:opacity-60">
                      <Link2 className="h-3.5 w-3.5" />
                      {telegramBusy ? 'Opretter link…' : telegramLink ? 'Opret nyt forbindelseslink' : 'Tilknyt Telegram'}
                    </button>
                    {telegramLink && (
                      <a href={telegramLink.url} target="_blank" rel="noreferrer"
                        className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2aabee]/40 bg-[#2aabee]/10 px-3 py-2 text-xs font-semibold text-[#8fd5ff] hover:bg-[#2aabee]/20">
                        <ExternalLink className="h-3.5 w-3.5" /> Åbn Telegram og tryk Start
                      </a>
                    )}
                    {telegramLink && <p className="text-[10.5px] leading-relaxed text-[#6f7a90]">Linket er personligt og udløber efter 10 minutter. Status opdateres automatisk, når botten er startet.</p>}
                  </>
                ) : (
                  <p className="rounded-md border border-[#f0b90b]/20 bg-[#f0b90b]/5 px-2.5 py-2 text-[10.5px] leading-relaxed text-[#d4bf83]">
                    Telegram-forbindelse er ikke sat op på serveren endnu. Bot-token skal kun ligge som serverside-hemmelighed — aldrig i browseren.
                  </p>
                )}
                <a href={TELEGRAM_BOT_URL} target="_blank" rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 text-[11px] text-[#8fd5ff] hover:underline">
                  <ExternalLink className="h-3 w-3" /> Åbn Dkview_bot (@{telegram.botUsername || 'dkwiew_bot'})
                </a>
              </div>
            )}
            {telegramActionError && <p className="mt-2 text-[10.5px] text-[#ff7c8b]">{telegramActionError}</p>}
          </section>

          <p className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8a93a6]">
            Aktive ({active.length})
          </p>
          {active.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-[#232a38] py-8 text-center">
              <BellRing className="h-6 w-6 text-[#5f6b80]" />
              <p className="px-6 text-xs text-[#5f6b80]">Ingen aktive alarmer. Opret din første alarm ovenfor.</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {active.map((a) => {
                const m = marketMap.get(a.marketId);
                const parsed = parseMarketId(a.marketId);
                const live = tickers[a.marketId]?.close;
                const distance = live ? ((a.price - live) / live) * 100 : null;
                return (
                  <li key={a.id} className="flex items-center gap-3 rounded-xl border border-[#232a38] bg-[#151b28] px-3 py-2.5">
                    <Token symbol={m?.base ?? parsed.symbol} size={26} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#e8eaf0]">
                        {m ? `${m.base}/${m.quote}` : parsed.symbol}{' '}
                        <span className="text-[9.5px] uppercase text-[#6f7a90]">
                          {marketTypeLabel(parsed.marketType)}
                        </span>{' '}
                        {a.condition === 'above' ? 'over' : 'under'}{' '}
                        <span className="font-mono">{formatPriceSmart(a.price, m?.decimals)}</span>
                      </p>
                      <p className="font-mono text-[11px] text-[#8a93a6]">
                        {live ? `Nu ${formatPriceSmart(live, m?.decimals)}` : '-'}
                        {distance !== null && (
                          <span className={cn('ml-1.5', distance > 0 ? 'text-[#16c784]' : 'text-[#f6465d]')}>
                            ({distance > 0 ? '+' : '−'}
                            {Math.abs(distance).toFixed(1)}%)
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      onClick={() => onDelete(a.id)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#5f6b80] transition hover:bg-[#f6465d]/10 hover:text-[#f6465d]"
                      aria-label="Slet alarm"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {triggered.length > 0 && (
            <>
              <div className="mb-2 mt-5 flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8a93a6]">
                  Udløste ({triggered.length})
                </p>
                <button onClick={onClearTriggered} className="text-[11px] text-[#5f6b80] transition hover:text-white">
                  Ryd alle
                </button>
              </div>
              <ul className="space-y-2">
                {triggered.map((a) => {
                  const m = marketMap.get(a.marketId);
                  const parsed = parseMarketId(a.marketId);
                  return (
                    <li
                      key={a.id}
                      className="flex items-center gap-3 rounded-xl border border-[#16c784]/20 bg-[#16c784]/5 px-3 py-2.5"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16c784]" />
                      <p className="flex-1 text-xs text-[#d1d4dc]">
                        {m ? `${m.base}/${m.quote}` : parsed.symbol} {a.condition === 'above' ? 'over' : 'under'}{' '}
                        <span className="font-mono font-semibold">{formatPriceSmart(a.price, m?.decimals)}</span>
                      </p>
                      <button
                        onClick={() => onDelete(a.id)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#5f6b80] transition hover:bg-[#f6465d]/10 hover:text-[#f6465d]"
                        aria-label="Slet alarm"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        <p className="border-t border-[#1e2533] px-4 py-3 text-[11px] leading-relaxed text-[#5f6b80]">
          Prisalarmer evalueres i den åbne TradePulse-session mod live-kurser. Telegram leverer telefonbeskeden, når alarmen udløses; webappen kan ikke sende iPhone-push selv.
        </p>
      </aside>
    </>
  );
}
