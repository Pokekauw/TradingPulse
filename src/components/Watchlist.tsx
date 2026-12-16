import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Search, SlidersHorizontal, Star, X } from 'lucide-react';
import Token from './Token';
import Sparkline from './Sparkline';
import snapshot from '../data/snapshot.json';
import { marketTypeLabel, type MarketCategory, type MarketInfo, type Ticker24h } from '../lib/aster';
import { formatChange, formatCompact, formatPrice } from '../lib/format';

type ScopeTab = 'all' | 'futures' | 'spot' | 'fav';
type SortKey = 'featured' | 'volume' | 'change' | 'price' | 'name';

interface WatchlistProps {
  markets: MarketInfo[];
  tickers: Record<string, Ticker24h>;
  selectedId: string;
  onSelect: (marketId: string) => void;
  favorites: Set<string>;
  onToggleFavorite: (marketId: string) => void;
  open: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const CATEGORIES: Array<{ id: 'all' | MarketCategory; label: string }> = [
  { id: 'all', label: 'Alle' },
  { id: 'top', label: 'Top' },
  { id: 'crypto', label: 'Krypto' },
  { id: 'stock', label: 'Aktier' },
  { id: 'commodity', label: 'Råvarer' },
  { id: 'etf', label: 'ETF' },
  { id: 'ai', label: 'AI' },
  { id: 'meme', label: 'Meme' },
  { id: 'rwa', label: 'RWA' },
  { id: 'prelaunch', label: 'Pre-launch' },
];

const ROW_HEIGHT = 54;
const OVERSCAN = 3;
const featured = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'AAPL', 'MSFT', 'NVDA', 'SAP', 'NOVO-B', 'EURUSD', 'TSLA', 'META', 'AMZN', 'GOOGL', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'ASTER', 'HYPE', 'SUI', 'NEAR', 'ZEC', 'XMR', 'GBPUSD', 'JPYUSD', 'SIE', 'OR', 'MC', 'DSV', 'DANSKE', 'MAERSK-A', 'VOLV-A', 'INVE-B', 'EQNR', 'DNB', 'NOKIA', 'NDA-FI', 'PUM', 'VNA', 'BEI', 'UBI', 'PNDORA', 'CARL-B', 'TEL2-B', 'CAST', 'NOKUSD', 'SEKUSD', 'DKKUSD', 'CHFUSD', 'CADUSD', 'PLNUSD'];
const names = new Map(snapshot.ranking.map(r => [r.symbol, r.name]));
function featuredKey(m: MarketInfo) { return m.marketType === 'fx' ? m.symbol : m.base; }
function priority(m: MarketInfo) {
  const rank = featured.indexOf(featuredKey(m));
  if (rank >= 0) return rank * 4 + (m.marketType === 'futures' ? 0 : m.marketType === 'spot' ? 1 : m.marketType === 'stock' ? 2 : 3);
  return 1000 + (m.marketType === 'futures' ? 0 : m.marketType === 'spot' ? 1 : m.marketType === 'stock' ? 2 : 3);
}

export default function Watchlist({
  markets,
  tickers,
  selectedId,
  onSelect,
  favorites,
  onToggleFavorite,
  open,
  mobileOpen,
  onCloseMobile,
}: WatchlistProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<ScopeTab>('all');
  const [category, setCategory] = useState<'all' | MarketCategory>('all');
  const [quote, setQuote] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('featured');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const filterRef = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hasFilter = category !== 'all' || quote !== 'ALL' || sortKey !== 'featured';
  useEffect(() => {
    if (!filtersOpen) return;
    const close = (e: PointerEvent) => { if (!filterRef.current?.contains(e.target as Node)) setFiltersOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setFiltersOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [filtersOpen]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportH(el.clientHeight || 600);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, mobileOpen]);

  // Nulstil scroll ved filterændring
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [query, scope, category, quote, sortKey, sortDir, open]);

  const quotes = useMemo(() => {
    const set = new Set<string>();
    for (const m of markets) set.add(m.quote);
    const order = ['USDT', 'USD1', 'USDC', 'U', 'FORM'];
    return ['ALL', ...Array.from(set).sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    })];
  }, [markets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = markets.filter((m) => {
      if (scope === 'futures' && m.marketType !== 'futures') return false;
      if (scope === 'spot' && m.marketType !== 'spot') return false;
      if (scope === 'fav' && !favorites.has(m.id)) return false;
      if (category !== 'all' && !m.categories.includes(category)) return false;
      if (quote !== 'ALL' && m.quote !== quote) return false;
      if (q) {
        const hay = `${m.base} ${m.symbol} ${m.quote} ${m.name} ${names.get(m.base) ?? ''} ${m.subTypes.join(' ')}`.toLowerCase();
        if (!hay.includes(q.replace('/', ''))) return false;
      }
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      // Ved søgning: eksakt base-match først
      if (q) {
        const aExact = a.base.toLowerCase() === q ? 0 : a.base.toLowerCase().startsWith(q) ? 1 : 2;
        const bExact = b.base.toLowerCase() === q ? 0 : b.base.toLowerCase().startsWith(q) ? 1 : 2;
        if (aExact !== bExact) return aExact - bExact;
      }
      if (sortKey === 'featured' && priority(a) !== priority(b)) return priority(a) - priority(b);
      if (sortKey === 'name') return a.base.localeCompare(b.base) * dir;
      const ta = tickers[a.id];
      const tb = tickers[b.id];
      if (sortKey === 'price') return ((ta?.close ?? 0) - (tb?.close ?? 0)) * dir;
      if (sortKey === 'change') return ((ta?.priceChangePercent ?? -999) - (tb?.priceChangePercent ?? -999)) * dir;
      return ((ta?.quoteVolume ?? 0) - (tb?.quoteVolume ?? 0)) * dir;
    });
    return list;
  }, [markets, tickers, query, scope, category, quote, sortKey, sortDir, favorites]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  // Virtualisering
  const totalHeight = filtered.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(filtered.length, Math.ceil((scrollTop + viewportH) / ROW_HEIGHT) + OVERSCAN);
  const visibleRows = filtered.slice(startIdx, endIdx);

  const pick = (m: MarketInfo) => {
    onSelect(m.id);
    onCloseMobile();
  };
  const reset = () => {
    setQuery(''); setScope('all'); setCategory('all'); setQuote('ALL'); setSortKey('featured'); setSortDir('desc');
    setFiltersOpen(false);
  };
  const sorter = (key: SortKey, label: string) => (
    <button className={sortKey === key ? 'text-accent' : ''} onClick={() => toggleSort(key)}>
      {label}{sortKey === key ? (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ArrowUpDown size={10} />}
    </button>
  );

  if (!open) return null;
  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/60" onClick={onCloseMobile} />}
      <aside aria-label="Watchlist" className={`watchlist ${mobileOpen ? 'drawer' : ''}`}>
        <div className="watch-heading">
          <h2>Watchlist</h2>
          <div ref={filterRef} className="relative ml-auto">
            <button className="icon-button" aria-expanded={filtersOpen} data-filter={hasFilter} onClick={() => setFiltersOpen(v => !v)}
              title="Filtrér og sortér" aria-label="Filtrér og sortér"><SlidersHorizontal size={17} /></button>
            {filtersOpen && <div className="watch-filters pop-menu">
              <label>Kategori<select className="small-select" value={category} onChange={e => setCategory(e.target.value as MarketCategory | 'all')}>
                {CATEGORIES.map(cat => <option key={cat.id} value={cat.id}>{cat.label}</option>)}
              </select></label>
              <label>Valuta<select className="small-select" value={quote} onChange={e => setQuote(e.target.value)}>
                {quotes.map(q => <option key={q} value={q}>{q === 'ALL' ? 'Alle' : q}</option>)}
              </select></label>
              <label>Sortering<select className="small-select" value={sortKey} onChange={e => toggleSort(e.target.value as SortKey)}>
                <option value="featured">Populære</option><option value="volume">Volumen (24t)</option>
                <option value="name">Navn</option><option value="price">Pris</option><option value="change">Ændring (24t)</option>
              </select></label>
              <div className="flex items-center justify-between pt-1"><button className="text-muted hover:text-white" onClick={reset}>Nulstil</button>
                <button className="gold-action" onClick={() => setFiltersOpen(false)}>Vis {filtered.length} markeder</button>
              </div>
            </div>}
          </div>
          {mobileOpen && <button onClick={onCloseMobile} className="icon-button" aria-label="Luk watchlist"><X size={18}/></button>}
        </div>
        <div className="watch-search">
          <Search size={16} />
          <input type="text" placeholder="Søg token..." aria-label="Søg token i watchlist" autoComplete="off" value={query}
            onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && filtered[0]) pick(filtered[0]); }} />
          {query && <button onClick={() => setQuery('')} aria-label="Ryd søgning"><X size={15} /></button>}
        </div>
        <div className="watch-tabs" role="group" aria-label="Markedstype">
          {(['all','futures','spot','fav'] as const).map(key => (
            <button key={key} aria-pressed={key === scope} onClick={() => setScope(key)}>
              {key === 'fav' && <Star size={14} fill={scope === 'fav' ? 'currentColor' : 'none'} />}
              {{ all: 'Alle', futures: 'Futures', spot: 'Spot', fav: 'Favoritter' }[key]}
            </button>
          ))}
        </div>
        <div className="watch-columns">
          {sorter('name', 'Marked')}{sorter('price', 'Pris')}{sorter('change', '24t %')}
        </div>
        <div ref={scrollRef} className="watch-scroll" onScroll={e => setScrollTop(e.currentTarget.scrollTop)}>
          {!filtered.length && <div className="py-10 text-center text-sm text-muted">
            {scope === 'fav' && !favorites.size ? 'Markér et marked med stjernen.' : 'Ingen matchende markeder.'}
            <button className="mx-auto mt-2 block text-accent" onClick={reset}>Vis alle markeder</button>
          </div>}
          <div style={{ height: totalHeight, position: 'relative' }}>
            {visibleRows.map((m, i) => {
              const t = tickers[m.id];
              const star = favorites.has(m.id);
              const name = `${m.base}/${m.quote} ${marketTypeLabel(m.marketType)}`;
              const up = (t?.priceChangePercent ?? 0) >= 0;
              const px = t ? formatPrice(t.close, m.decimals) : '-';
              return (
                <div className={`watch-row ${selectedId === m.id ? 'selected' : ''}`} key={m.id}
                  style={{ top: (i + startIdx) * ROW_HEIGHT, height: ROW_HEIGHT }}>
                  <button className="favorite" onClick={() => onToggleFavorite(m.id)} aria-pressed={star}
                    title={star ? 'Fjern fra favoritter' : 'Føj til favoritter'} aria-label={`Favorit: ${name}`}>
                    <Star size={15} fill={star ? 'currentColor' : 'none'} />
                  </button>
                  <button className="watch-pick" aria-label={name} aria-current={selectedId === m.id ? 'true' : undefined}
                    onClick={() => pick(m)} title={`${name}${t ? ` · Volumen (24t): ${formatCompact(t.quoteVolume)} ${m.quote}` : ''}`}>
                    <Token symbol={m.base} size={27} />
                    <span className="watch-name">
                      <strong>{m.base}</strong><small>{m.quote} · {marketTypeLabel(m.marketType)}</small>
                    </span>
                    <Sparkline market={m} live={t?.close} up={up} />
                    <span className={`watch-price ${px.length > 10 ? 'long-price' : ''}`}>{px}</span>
                    <span className={`watch-change ${!t?.priceChangePercent ? 'text-muted' : up ? 'text-positive' : 'text-negative'}`}>{t ? formatChange(t.priceChangePercent) : '-'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </>
  );
}
