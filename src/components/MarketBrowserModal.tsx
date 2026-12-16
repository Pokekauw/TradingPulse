import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import { marketTypeLabel, type MarketCategory, type MarketInfo, type PremiumIndex, type Ticker24h } from '../lib/aster';
import { formatChange, formatCompact, formatFunding, formatPrice } from '../lib/format';
import snapshot from '../data/snapshot.json';
import Token from './Token';
import { cn } from '../utils/cn';

const assetNames = new Map(snapshot.ranking.map(c => [c.symbol, c.name]));
type Tab = 'all' | 'futures' | 'spot' | 'stock' | 'fx' | 'fav';

interface Props {
  open: boolean;
  markets: MarketInfo[];
  primaries: Set<string>;
  tickers: Record<string, Ticker24h>;
  funding: Record<string, PremiumIndex>;
  selectedId: string;
  favorites: Set<string>;
  onSelect: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onClose: () => void;
}

const TABS: { id: Tab; label: string; short: string }[] = [
  { id: 'all', label: 'Alle markeder', short: 'Alle' },
  { id: 'futures', label: 'Futures (Perps)', short: 'Perps' },
  { id: 'spot', label: 'Spot', short: 'Spot' },
  { id: 'stock', label: 'Aktier', short: 'Aktier' },
  { id: 'fx', label: 'Valuta', short: 'Valuta' },
  { id: 'fav', label: 'Favoritter', short: 'Favoritter' },
];

const CATS: { id: 'all' | MarketCategory; label: string }[] = [
  { id: 'all', label: 'Alle' }, { id: 'crypto', label: 'Krypto' }, { id: 'stock', label: 'Aktier' }, { id: 'fx', label: 'Valuta' },
  { id: 'top', label: 'Top' }, { id: 'commodity', label: 'Råvarer' }, { id: 'etf', label: 'ETF' }, { id: 'ai', label: 'AI' },
  { id: 'meme', label: 'Meme' }, { id: 'rwa', label: 'RWA' }, { id: 'prelaunch', label: 'Pre-launch' },
];

export default function MarketBrowserModal({ open, markets, primaries, tickers, funding, selectedId, favorites, onSelect, onToggleFavorite, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [cat, setCat] = useState<'all' | MarketCategory>('all');
  const [sort, setSort] = useState<'volume' | 'change' | 'name'>('volume');
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(80);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setShowAll(false);
    setLimit(80);
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open]);

  const duplicateCount = markets.length - primaries.size;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace('/', '');
    const list = markets.filter(m => {
      if (!showAll && !primaries.has(m.id)) return false;
      if (tab === 'futures' && m.marketType !== 'futures') return false;
      if (tab === 'spot' && m.marketType !== 'spot') return false;
      if (tab === 'stock' && m.marketType !== 'stock') return false;
      if (tab === 'fx' && m.marketType !== 'fx') return false;
      if (tab === 'fav' && !favorites.has(m.id)) return false;
      if (cat !== 'all' && !m.categories.includes(cat)) return false;
      if (q) {
        const hay = `${m.base} ${m.symbol} ${m.quote} ${m.name} ${assetNames.get(m.base) ?? ''} ${m.tvSymbol ?? ''} ${m.subTypes.join(' ')} ${marketTypeLabel(m.marketType)} ${m.region ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      if (q) {
        const ae = a.symbol.toLowerCase() === q ? 0 : a.symbol.toLowerCase().startsWith(q) ? 1 : 2;
        const be = b.symbol.toLowerCase() === q ? 0 : b.symbol.toLowerCase().startsWith(q) ? 1 : 2;
        if (ae !== be) return ae - be;
      }
      if (sort === 'name') return a.symbol.localeCompare(b.symbol);
      const ta = tickers[a.id];
      const tb = tickers[b.id];
      if (sort === 'change') return (tb?.priceChangePercent ?? -999) - (ta?.priceChangePercent ?? -999);
      return (tb?.quoteVolume ?? 0) - (ta?.quoteVolume ?? 0);
    });
    return list;
  }, [markets, primaries, tickers, query, tab, cat, sort, favorites, showAll]);

  if (!open) return null;

  // Dubletter vises kun, når brugeren beder om det. Primær rækkefølge er efter likviditet.
  const tabsWithCounts = TABS.map(t => ({ ...t, count: markets.filter(m => (showAll || primaries.has(m.id)) && (t.id === 'all' || t.id === 'fav' || m.marketType === t.id)).length }));

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[6vh] backdrop-blur-sm">
      <div onClick={e => e.stopPropagation()} role="dialog" aria-label="Markedsmenu" aria-modal="true"
        className="market-dialog flex max-h-[82dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#2a3346] bg-[#10141d] shadow-2xl">
        <div className="flex shrink-0 items-center gap-3 border-b border-[#1e2533] px-4 py-3">
          <Search className="h-4.5 w-4.5 shrink-0 text-accent" />
          <input ref={inputRef} type="text" value={query} onChange={e => { setQuery(e.target.value); setLimit(80); }}
            onKeyDown={e => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && filtered.length > 0) { onSelect(filtered[0].id); onClose(); } }}
            placeholder="Søg markeder (BTC, AAPL, NOVO-B, EUR/USD …)" aria-label="Søg blandt alle markeder"
            className="min-w-0 flex-1 bg-transparent text-sm text-[#e8eaf0] placeholder-[#8994a7] outline-none" />
          <kbd className="hidden rounded border border-[#232a38] bg-[#0b0e14] px-1.5 py-0.5 font-mono text-[10px] text-[#6f7a90] sm:inline">ESC</kbd>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-md text-[#8a93a6] hover:bg-[#1a2130] hover:text-white" aria-label="Luk markedsmenu"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1e2533] px-4 py-2">
          <div className="market-tabs flex items-center gap-1 overflow-x-auto no-scrollbar" role="group" aria-label="Markedstype">
            {tabsWithCounts.map(t => (
              <button key={t.id} onClick={() => { setTab(t.id); setLimit(80); }} aria-pressed={tab === t.id}
                className={cn('shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition',
                  tab === t.id ? 'bg-accent text-black' : 'text-[#8a93a6] hover:bg-[#1a2130] hover:text-white')}>
                <span className="hidden sm:inline">{t.label}</span><span className="sm:hidden">{t.short}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 text-[11px] text-[#6f7a90]">
            <span>Sortér:</span>
            {([{ id: 'volume', label: 'Volumen' }, { id: 'change', label: '24t %' }, { id: 'name', label: 'Navn' }] as const).map(s => (
              <button key={s.id} onClick={() => setSort(s.id)} className={cn('rounded px-2 py-0.5 transition', sort === s.id ? 'bg-[#232a38] text-[#e8eaf0]' : 'hover:text-white')}>{s.label}</button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[#1e2533] px-4 py-2">
          {CATS.map(c => (
            <button key={c.id} onClick={() => { setCat(c.id); setLimit(80); }}
              className={cn('shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                cat === c.id ? 'border-[#f0b90b]/50 bg-[#f0b90b]/12 text-[#f0b90b]' : 'border-[#232a38] text-[#8a93a6] hover:border-[#2c3547] hover:text-white')}>{c.label}</button>
          ))}
          {duplicateCount > 0 && (
            <label className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-[#8a93a6]" title="Samme aktiv kan være noteret flere steder. Som standard vises kun den mest likvide notering.">
              <input type="checkbox" checked={showAll} onChange={e => { setShowAll(e.target.checked); setLimit(80); }} className="accent-[#ffc536]" />
              Vis alle {markets.length} noteringer
            </label>
          )}
        </div>

        <div key={`${tab}-${cat}-${query}-${sort}-${showAll}`} className="market-table min-h-0 flex-1 overflow-y-auto"
          onScroll={e => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && limit < filtered.length) setLimit(l => l + 80); }}>
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-[#1e2533] bg-[#10141d] text-[10px] uppercase tracking-wider text-[#6f7a90]">
              <tr>
                <th className="py-2 pl-4 pr-2 font-semibold">Marked</th>
                <th className="hidden px-2 py-2 font-semibold sm:table-cell">Type</th>
                <th className="px-2 py-2 text-right font-semibold">Pris</th>
                <th className="px-2 py-2 text-right font-semibold">24t %</th>
                <th className="hidden px-2 py-2 text-right font-semibold md:table-cell">Likviditet</th>
                <th className="hidden py-2 pl-2 pr-4 text-right font-semibold md:table-cell">Funding</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, limit).map(m => {
                const t = tickers[m.id];
                const f = m.marketType === 'futures' ? funding[m.symbol] : undefined;
                const pct = t?.priceChangePercent ?? 0;
                const up = pct >= 0;
                const isFav = favorites.has(m.id);
                const primary = primaries.has(m.id);
                return (
                  <tr key={m.id} onClick={() => { onSelect(m.id); onClose(); }}
                    className={cn('cursor-pointer border-b border-[#171d29] transition-colors', m.id === selectedId ? 'bg-[#ffc53612]' : 'hover:bg-[#151b28]')}>
                    <td className="py-2 pl-4 pr-2">
                      <div className="flex items-center gap-2.5">
                        <button onClick={e => { e.stopPropagation(); onToggleFavorite(m.id); }} aria-label={`Favorit: ${m.base}/${m.quote}`}
                          className={cn('text-[#3a4356] transition hover:text-[#f0b90b]', isFav && 'text-[#f0b90b]')}>
                          <Star className="h-3.5 w-3.5" fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                        <Token symbol={m.base} size={25} />
                        <div className="min-w-0">
                          <div className="truncate">
                            <span className="font-semibold text-[#e8eaf0]">{m.base}</span><span className="text-[#6f7a90]">/{m.quote}</span>
                            {!primary && <span className="ml-1.5 rounded bg-[#232a38] px-1 py-0.5 text-[9px] text-muted" title="Dublet af et aktiv, der allerede er vist med en mere likvid notering">dublet</span>}
                          </div>
                          <span className="block truncate text-[10px] text-muted">
                            {assetNames.get(m.base) ?? m.name}
                            {m.region ? ` · ${m.region}` : ''}{m.tier ? ` · ${m.tier === 'large' ? 'stor' : m.tier === 'mid' ? 'mellem' : 'lille'}` : ''}
                            <span className="sm:hidden"> · {marketTypeLabel(m.marketType)}</span>
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-2 py-2 sm:table-cell">
                      <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-semibold',
                        m.marketType === 'futures' ? 'bg-[#f0b90b]/15 text-[#f0b90b]' : m.marketType === 'spot' ? 'bg-[#38bdf8]/15 text-[#38bdf8]' : m.marketType === 'fx' ? 'bg-[#b180f5]/15 text-[#c4b5fd]' : 'bg-[#23cfa1]/15 text-[#7fe6c6]')}>
                        {marketTypeLabel(m.marketType)}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold text-[#e8eaf0]">{t ? formatPrice(t.close, m.decimals) : '-'}</td>
                    <td className={cn('px-2 py-2 text-right font-mono font-semibold', !t ? 'text-[#5f6b80]' : up ? 'text-positive' : 'text-negative')}>{t ? formatChange(pct) : '-'}</td>
                    <td className="hidden px-2 py-2 text-right font-mono text-[#8a93a6] md:table-cell">{t && t.quoteVolume > 0 ? formatCompact(t.quoteVolume) : '-'}</td>
                    <td className={cn('hidden py-2 pl-2 pr-4 text-right font-mono md:table-cell', !f ? 'text-muted' : f.lastFundingRate >= 0 ? 'text-positive' : 'text-negative')}>{f ? formatFunding(f.lastFundingRate) : '-'}</td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="py-12 text-center text-xs text-[#6f7a90]">
                  Ingen markeder fundet{query ? ` for "${query}"` : ''}.{!showAll && duplicateCount > 0 ? ' Prøv at vise alle noteringer.' : ''}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#1e2533] bg-[#0d1119] px-4 py-2 text-[10.5px] text-[#8a93a6]">
          <span>Viser {Math.min(filtered.length, limit)} af {filtered.length} · {showAll ? `${markets.length} noteringer` : `${primaries.size} primære markeder`}</span>
          <span className="hidden sm:inline">Dubletter skjules som standard; den mest likvide notering vises.</span>
        </div>
      </div>
    </div>
  );
}
