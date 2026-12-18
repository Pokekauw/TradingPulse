import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, GripVertical, Palette, Plus, Search, SlidersHorizontal, Star, Trash2, X } from 'lucide-react';
import Token from './Token';
import Sparkline from './Sparkline';
import snapshot from '../data/snapshot.json';
import { marketTypeLabel, type MarketCategory, type MarketInfo, type Ticker24h } from '../lib/aster';
import { formatChange, formatCompact, formatPrice } from '../lib/format';
import { usePreference } from '../lib/storage';

type ScopeTab = 'all' | 'futures' | 'spot' | 'fav';
type SortKey = 'featured' | 'volume' | 'change' | 'price' | 'name';

/** Brugerdefineret gruppe i watchlisten (navn + farve). */
export interface WatchCategory {
  id: string;
  name: string;
  color: string;
}

interface WatchlistProps {
  markets: MarketInfo[];
  tickers: Record<string, Ticker24h>;
  selectedId: string;
  onSelect: (marketId: string) => void;
  favorites: Set<string>;
  /** Rækkefølgen på favoritter (kan omrokere med træk-and-slip). */
  favoriteOrder: string[];
  onToggleFavorite: (marketId: string) => void;
  onReorderFavorites: (orderedIds: string[]) => void;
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

const CAT_PALETTE = ['#ffc536', '#38d4f0', '#b180f5', '#37d6a4', '#ff8b66', '#f17bbb', '#7ea6ff', '#facc15', '#f472b6', '#a3e635'];
const NO_GROUP = '__none__';
const CATS_KEY = 'tradepulse-watch-cats-v1';
const ASSIGN_KEY = 'tradepulse-watch-cat-assign-v1';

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
  favoriteOrder,
  onToggleFavorite,
  onReorderFavorites,
  open,
  mobileOpen,
  onCloseMobile,
}: WatchlistProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<ScopeTab>('all');
  const [category, setCategory] = useState<'all' | MarketCategory>('all');
  const [group, setGroup] = useState<string>('all');
  const [quote, setQuote] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('featured');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [categories, setCategories] = usePreference<WatchCategory[]>(CATS_KEY, []);
  const [assignments, setAssignments] = usePreference<Record<string, string>>(ASSIGN_KEY, {});

  const filterRef = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hasFilter = category !== 'all' || quote !== 'ALL' || sortKey !== 'featured' || group !== 'all';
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
  }, [query, scope, category, group, quote, sortKey, sortDir, open]);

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
      if (group === NO_GROUP && assignments[m.id]) return false;
      if (group !== 'all' && group !== NO_GROUP && assignments[m.id] !== group) return false;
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

    // Favoritter følger den manuelle rækkefølge, når brugerens egen sortering er aktiv.
    if (scope === 'fav' && sortKey === 'featured' && favoriteOrder.length > 0) {
      const pos = new Map(favoriteOrder.map((id, i) => [id, i]));
      list.sort((a, b) => (pos.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (pos.get(b.id) ?? Number.MAX_SAFE_INTEGER));
    }
    return list;
  }, [markets, tickers, query, scope, category, group, quote, sortKey, sortDir, favorites, favoriteOrder, assignments]);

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
    setQuery(''); setScope('all'); setCategory('all'); setGroup('all'); setQuote('ALL'); setSortKey('featured'); setSortDir('desc');
    setFiltersOpen(false);
  };
  const sorter = (key: SortKey, label: string) => (
    <button className={sortKey === key ? 'text-accent' : ''} onClick={() => toggleSort(key)}>
      {label}{sortKey === key ? (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ArrowUpDown size={10} />}
    </button>
  );

  // ── Kategorier (grupper med navn + farve) ─────────────────────────────────
  const addCategory = () => {
    setCategories(prev => [...prev, {
      id: `cat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: `Gruppe ${prev.length + 1}`,
      color: CAT_PALETTE[prev.length % CAT_PALETTE.length],
    }]);
  };
  const updateCategory = (id: string, patch: Partial<WatchCategory>) =>
    setCategories(prev => prev.map(c => (c.id === id ? { ...c, ...patch } : c)));
  const removeCategory = (id: string) => {
    setCategories(prev => prev.filter(c => c.id !== id));
    setAssignments(prev => {
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(prev)) if (value !== id) next[key] = value;
      return next;
    });
    if (group === id) setGroup('all');
  };
  const assignCategory = (marketId: string, categoryId: string | null) => {
    setAssignments(prev => {
      const next = { ...prev };
      if (categoryId) next[marketId] = categoryId;
      else delete next[marketId];
      return next;
    });
  };

  const [catMenu, setCatMenu] = useState<{ marketId: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!catMenu) return;
    const close = () => setCatMenu(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setCatMenu(null); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', key);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', close, true);
    };
  }, [catMenu]);

  const openCatMenu = (e: ReactMouseEvent<HTMLButtonElement>, marketId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const width = 216;
    const height = Math.min(260, 74 + categories.length * 32);
    const x = Math.min(Math.max(8, r.left - 8), window.innerWidth - width - 8);
    const y = r.bottom + 6 + height > window.innerHeight
      ? Math.max(8, r.top - height - 6)
      : r.bottom + 6;
    setCatMenu({ marketId, x, y });
  };

  const menuMarket = catMenu ? markets.find(m => m.id === catMenu.marketId) ?? null : null;

  // ── Træk-and-slip omrokering af favoritter ────────────────────────────────
  const reorderable = scope === 'fav' && sortKey === 'featured';
  const [dragState, setDragState] = useState<{ id: string; to: number } | null>(null);
  const dragRef = useRef<{ id: string; to: number } | null>(null);
  const dragHandlersRef = useRef<{ move: (e: PointerEvent) => void; end: (e: PointerEvent) => void } | null>(null);
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;
  const favoriteOrderRef = useRef(favoriteOrder);
  favoriteOrderRef.current = favoriteOrder;

  useEffect(() => () => {
    const handlers = dragHandlersRef.current;
    if (handlers) {
      window.removeEventListener('pointermove', handlers.move);
      window.removeEventListener('pointerup', handlers.end);
    }
  }, []);

  const computeTo = (clientY: number) => {
    const el = scrollRef.current;
    const rows = filteredRef.current;
    if (!el || rows.length === 0) return 0;
    const rect = el.getBoundingClientRect();
    const y = clientY - rect.top + el.scrollTop;
    return Math.max(0, Math.min(rows.length, Math.floor(y / ROW_HEIGHT)));
  };

  const commitReorder = (id: string, to: number) => {
    const rows = filteredRef.current;
    const order = [...favoriteOrderRef.current];
    const fromIdx = order.indexOf(id);
    if (fromIdx < 0 || rows.length === 0) return;
    let insertAt: number;
    if (to >= rows.length) {
      // Slip under den sidste synlige række → indsæt efter den i den fulde liste.
      const lastIdx = order.indexOf(rows[rows.length - 1].id);
      insertAt = lastIdx >= 0 ? lastIdx + 1 : order.length;
    } else {
      const targetId = rows[to].id;
      if (targetId === id) return;
      const targetIdx = order.indexOf(targetId);
      if (targetIdx < 0) return;
      insertAt = targetIdx;
    }
    order.splice(fromIdx, 1);
    if (fromIdx < insertAt) insertAt -= 1;
    order.splice(Math.max(0, Math.min(order.length, insertAt)), 0, id);
    onReorderFavorites(order);
  };

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, m: MarketInfo) => {
    if (!reorderable) return;
    e.preventDefault();
    e.stopPropagation();
    const from = filteredRef.current.findIndex(x => x.id === m.id);
    if (from < 0) return;
    dragRef.current = { id: m.id, to: from };
    setDragState({ id: m.id, to: from });
    const move = (ev: PointerEvent) => {
      const el = scrollRef.current;
      if (el) {
        // Autoscroll når markøren er tæt på top/bund under træk.
        const rect = el.getBoundingClientRect();
        if (ev.clientY - rect.top < 46) el.scrollTop -= 12;
        else if (rect.bottom - ev.clientY < 46) el.scrollTop += 12;
      }
      const to = computeTo(ev.clientY);
      if (dragRef.current && dragRef.current.to !== to) {
        dragRef.current.to = to;
        setDragState({ id: dragRef.current.id, to });
      }
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      dragHandlersRef.current = null;
      const current = dragRef.current;
      const to = computeTo(ev.clientY);
      dragRef.current = null;
      setDragState(null);
      if (current) commitReorder(current.id, to);
    };
    dragHandlersRef.current = { move, end };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };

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
              <label>Gruppe<select className="small-select" value={group} onChange={e => setGroup(e.target.value)}>
                <option value="all">Alle</option>
                <option value={NO_GROUP}>Uden gruppe</option>
                {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
              </select></label>
              <label>Valuta<select className="small-select" value={quote} onChange={e => setQuote(e.target.value)}>
                {quotes.map(q => <option key={q} value={q}>{q === 'ALL' ? 'Alle' : q}</option>)}
              </select></label>
              <label>Sortering<select className="small-select" value={sortKey} onChange={e => toggleSort(e.target.value as SortKey)}>
                <option value="featured">Populære</option><option value="volume">Volumen (24t)</option>
                <option value="name">Navn</option><option value="price">Pris</option><option value="change">Ændring (24t)</option>
              </select></label>

              <div className="watch-cat-manage">
                <div className="watch-cat-head">
                  <span><Palette size={12} /> Mine grupper</span>
                  <button type="button" onClick={addCategory}><Plus size={12} /> Ny</button>
                </div>
                {categories.length === 0 ? (
                  <p className="watch-cat-hint">Opret en gruppe med navn og farve, og tildel markeder med prikken på rækkerne.</p>
                ) : categories.map(cat => (
                  <div className="watch-cat-row" key={cat.id}>
                    <input type="color" value={cat.color} aria-label={`Farve til ${cat.name}`}
                      onChange={e => updateCategory(cat.id, { color: e.target.value })} />
                    <input className="watch-cat-name" value={cat.name} maxLength={18} aria-label="Gruppenavn"
                      onChange={e => updateCategory(cat.id, { name: e.target.value })} />
                    <button type="button" className="watch-cat-del" aria-label={`Slet ${cat.name}`}
                      onClick={() => removeCategory(cat.id)}><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>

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
            {dragState && <div className="watch-drop" style={{ top: dragState.to * ROW_HEIGHT }} aria-hidden />}
            {visibleRows.map((m, i) => {
              const t = tickers[m.id];
              const star = favorites.has(m.id);
              const name = `${m.base}/${m.quote} ${marketTypeLabel(m.marketType)}`;
              const up = (t?.priceChangePercent ?? 0) >= 0;
              const px = t ? formatPrice(t.close, m.decimals) : '-';
              const catId = assignments[m.id];
              const cat = catId ? categories.find(c => c.id === catId) ?? null : null;
              const dragging = dragState?.id === m.id;
              return (
                <div className={`watch-row ${selectedId === m.id ? 'selected' : ''} ${dragging ? 'is-dragging' : ''}`} key={m.id}
                  style={{ top: (i + startIdx) * ROW_HEIGHT, height: ROW_HEIGHT, ...(cat && selectedId !== m.id ? { borderLeftColor: cat.color } : {}) }}>
                  {reorderable && (
                    <button className="watch-drag" aria-label={`Træk ${name} for at omrokere`}
                      title="Træk for at ændre rækkefølgen" onPointerDown={e => startDrag(e, m)}>
                      <GripVertical size={14} />
                    </button>
                  )}
                  <button className="favorite" onClick={() => onToggleFavorite(m.id)} aria-pressed={star}
                    title={star ? 'Fjern fra favoritter' : 'Føj til favoritter'} aria-label={`Favorit: ${name}`}>
                    <Star size={15} fill={star ? 'currentColor' : 'none'} />
                  </button>
                  {categories.length > 0 && (
                    <button className={`watch-cat-dot ${cat ? 'is-set' : ''}`} onPointerDown={e => e.stopPropagation()}
                      onClick={e => openCatMenu(e, m.id)}
                      style={cat ? { '--cat': cat.color } as CSSProperties : undefined}
                      title={cat ? `Gruppe: ${cat.name} — klik for at ændre` : 'Tildel gruppe'} aria-label={`Gruppe for ${name}`}>
                      {cat ? <span /> : <Palette size={12} />}
                    </button>
                  )}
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

      {catMenu && menuMarket && createPortal(
        <div className="watch-cat-menu pop-menu" style={{ left: catMenu.x, top: catMenu.y, width: 216 }}
          onPointerDown={e => e.stopPropagation()} role="menu" aria-label={`Gruppe til ${menuMarket.base}`}>
          <div className="watch-cat-menu-title">{menuMarket.base}/{menuMarket.quote}</div>
          <button type="button" role="menuitemradio" aria-checked={!assignments[menuMarket.id]}
            className={!assignments[menuMarket.id] ? 'is-active' : ''} onClick={() => { assignCategory(menuMarket.id, null); setCatMenu(null); }}>
            <i className="is-none" /> Ingen gruppe
          </button>
          {categories.map(cat => (
            <button key={cat.id} type="button" role="menuitemradio" aria-checked={assignments[menuMarket.id] === cat.id}
              className={assignments[menuMarket.id] === cat.id ? 'is-active' : ''}
              onClick={() => { assignCategory(menuMarket.id, cat.id); setCatMenu(null); }}>
              <i style={{ background: cat.color }} /> {cat.name}
            </button>
          ))}
          {categories.length === 0 && <p className="watch-cat-hint">Ingen grupper endnu.</p>}
          <button type="button" className="watch-cat-menu-manage" onClick={() => { setCatMenu(null); setFiltersOpen(true); }}>
            <Palette size={12} /> {categories.length === 0 ? 'Opret gruppe…' : 'Administrér grupper…'}
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
