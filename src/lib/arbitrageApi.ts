// ─── Offentlige DEX-data til Funding Rate Arbitrage ──────────────────────────
// Trækker UDELUKKENDE fra Aster, Lighter og Hyperliquid.
// Forsøger direkte HTTPS-kald først (fungerer i standalone singlefile-build),
// og falder kun tilbage til den lokale/same-origin /api/dex-proxy ved netværks-/CORS-fejl.
import {
  aggregateOrderbookLevels,
  nextHourBoundaryOf,
  normalizeContractSymbol,
  type ArbDex,
  type DexListing,
  type DexStatus,
  type OrderbookSnapshot,
} from './arbitrage';

const ASTER_BASE = 'https://fapi.asterdex.com/fapi/v1';
const HYPERLIQUID_INFO = 'https://api.hyperliquid.xyz/info';
const LIGHTER_BASE = 'https://mainnet.zklighter.elliot.ai/api/v1';

const TIMEOUT_MS = 12_000;
const NEXT_HOUR_TOLERANCE_MS = 120_000;

async function fetchJsonStrict(url: string, init: RequestInit | undefined, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get('content-type') ?? '';
  if (ct && !ct.includes('json') && !ct.includes('text/plain')) {
    throw new Error('Uventet svartype');
  }
  return await res.json();
}

async function fetchWithProxyFallback(
  directUrl: string,
  proxyUrl: string,
  init: RequestInit | undefined,
  signal?: AbortSignal,
): Promise<{ data: unknown; viaProxy: boolean }> {
  try {
    return { data: await fetchJsonStrict(directUrl, init, signal), viaProxy: false };
  } catch (directErr) {
    if (signal?.aborted) throw directErr;
    const isHttp = directErr instanceof Error && /^HTTP \d+/.test(directErr.message);
    if (isHttp) throw directErr;
    // Kun netværks-/CORS-fejl forsøges via /api/dex-proxyen (hvis den er tilgængelig).
    if (typeof window === 'undefined' || window.location.protocol === 'file:') throw directErr;
    try {
      return { data: await fetchJsonStrict(proxyUrl, init, signal), viaProxy: true };
    } catch {
      throw directErr;
    }
  }
}

function errorLabel(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return 'Timeout (ingen svar)';
    if (/^HTTP \d+/.test(err.message)) return err.message;
    if (/fetch|network|cors/i.test(err.message)) return 'Netværks-/CORS-fejl';
    return err.message.slice(0, 60);
  }
  return 'Kunne ikke hente data';
}

export async function fetchAsterListings(signal?: AbortSignal): Promise<{ listings: DexListing[]; status: DexStatus }> {
  const started = performance.now();
  const now = Date.now();
  const nextHour = nextHourBoundaryOf(now);
  try {
    const [prem, infoRes, tickerRes, bookRes] = await Promise.all([
      fetchWithProxyFallback(`${ASTER_BASE}/premiumIndex`, '/api/dex/aster/premiumIndex', undefined, signal),
      fetchWithProxyFallback(`${ASTER_BASE}/fundingInfo`, '/api/dex/aster/fundingInfo', undefined, signal).catch(() => ({ data: [], viaProxy: false })),
      fetchWithProxyFallback(`${ASTER_BASE}/ticker/24hr`, '/api/dex/aster/ticker24hr', undefined, signal).catch(() => ({ data: [], viaProxy: false })),
      fetchWithProxyFallback(`${ASTER_BASE}/ticker/bookTicker`, '/api/dex/aster/bookTicker', undefined, signal).catch(() => ({ data: [], viaProxy: false })),
    ]);

    const intervals = new Map<string, number>();
    if (Array.isArray(infoRes.data)) {
      for (const row of infoRes.data as Array<{ symbol?: string; fundingIntervalHours?: number }>) {
        if (row.symbol && typeof row.fundingIntervalHours === 'number' && row.fundingIntervalHours > 0) {
          intervals.set(row.symbol, row.fundingIntervalHours);
        }
      }
    }
    const volumes = new Map<string, number>();
    if (Array.isArray(tickerRes.data)) {
      for (const row of tickerRes.data as Array<{ symbol?: string; quoteVolume?: string }>) {
        if (row.symbol) volumes.set(row.symbol, parseFloat(row.quoteVolume ?? '0') || 0);
      }
    }
    const tops = new Map<string, { bid: number; ask: number }>();
    if (Array.isArray(bookRes.data)) {
      for (const row of bookRes.data as Array<{ symbol?: string; bidPrice?: string; askPrice?: string }>) {
        const bid = parseFloat(row.bidPrice ?? '0');
        const ask = parseFloat(row.askPrice ?? '0');
        if (row.symbol && bid > 0 && ask >= bid) tops.set(row.symbol, { bid, ask });
      }
    }

    const listings: DexListing[] = [];
    if (Array.isArray(prem.data)) {
      for (const row of prem.data as Array<Record<string, string | number>>) {
        const rawSymbol = String(row.symbol ?? '');
        const norm = normalizeContractSymbol('aster', rawSymbol);
        if (!norm) continue;
        const markPrice = parseFloat(String(row.markPrice ?? '0'));
        const settlementRate = parseFloat(String(row.lastFundingRate ?? ''));
        const nextFundingTime = Number(row.nextFundingTime ?? 0);
        if (!(markPrice > 0) || !Number.isFinite(settlementRate)) continue;
        const intervalHours = intervals.get(rawSymbol) ?? 8;
        const top = tops.get(rawSymbol);
        const topSpread = top ? (top.ask - top.bid) / ((top.ask + top.bid) / 2) : null;
        listings.push({
          dex: 'aster',
          rawSymbol,
          base: norm.base,
          multiplier: norm.multiplier,
          asterMarketId: `futures:${rawSymbol}`,
          markPrice,
          unitMarkPrice: markPrice / norm.multiplier,
          settlementRate,
          hourlyRate: settlementRate / intervalHours,
          intervalHours,
          nextFundingTime,
          paysAtNextHour: nextFundingTime > now - 10_000 && nextFundingTime <= nextHour + NEXT_HOUR_TOLERANCE_MS,
          volume24hUsd: volumes.get(rawSymbol) ?? 0,
          openInterestUsd: null,
          topSpread,
          topBid: top?.bid ?? null,
          topAsk: top?.ask ?? null,
        });
      }
    }

    return {
      listings,
      status: {
        dex: 'aster',
        state: 'ok',
        count: listings.length,
        latencyMs: Math.round(performance.now() - started),
        updatedAt: Date.now(),
        error: null,
        viaProxy: prem.viaProxy,
      },
    };
  } catch (err) {
    return {
      listings: [],
      status: { dex: 'aster', state: 'error', count: 0, latencyMs: null, updatedAt: Date.now(), error: errorLabel(err) },
    };
  }
}

export async function fetchHyperliquidListings(signal?: AbortSignal): Promise<{ listings: DexListing[]; status: DexStatus }> {
  const started = performance.now();
  const now = Date.now();
  const nextHour = nextHourBoundaryOf(now);
  try {
    const res = await fetchWithProxyFallback(
      HYPERLIQUID_INFO,
      '/api/dex/hyperliquid/info',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
      },
      signal,
    );
    const payload = res.data as [
      { universe?: Array<{ name?: string; isDelisted?: boolean }> },
      Array<{
        funding?: string;
        openInterest?: string;
        dayNtlVlm?: string;
        markPx?: string;
        oraclePx?: string;
        impactPxs?: [string, string] | null;
      }>,
    ];
    const universe = Array.isArray(payload) ? payload[0]?.universe ?? [] : [];
    const ctxs = Array.isArray(payload) && Array.isArray(payload[1]) ? payload[1] : [];

    const listings: DexListing[] = [];
    for (let i = 0; i < Math.min(universe.length, ctxs.length); i++) {
      const meta = universe[i];
      const ctx = ctxs[i];
      if (!meta?.name || meta.isDelisted) continue;
      const norm = normalizeContractSymbol('hyperliquid', meta.name);
      if (!norm) continue;
      const markPrice = parseFloat(ctx.markPx ?? ctx.oraclePx ?? '0');
      const hourlyRate = parseFloat(ctx.funding ?? '');
      if (!(markPrice > 0) || !Number.isFinite(hourlyRate)) continue;
      const oiCoins = parseFloat(ctx.openInterest ?? '0');
      const vol = parseFloat(ctx.dayNtlVlm ?? '0');
      let topSpread: number | null = null;
      let topBid: number | null = null;
      let topAsk: number | null = null;
      if (Array.isArray(ctx.impactPxs) && ctx.impactPxs.length >= 2) {
        const sellPx = parseFloat(ctx.impactPxs[0]);
        const buyPx = parseFloat(ctx.impactPxs[1]);
        if (sellPx > 0 && buyPx >= sellPx) {
          topBid = sellPx;
          topAsk = buyPx;
          topSpread = (buyPx - sellPx) / ((buyPx + sellPx) / 2);
        }
      }
      listings.push({
        dex: 'hyperliquid',
        rawSymbol: meta.name,
        base: norm.base,
        multiplier: norm.multiplier,
        markPrice,
        unitMarkPrice: markPrice / norm.multiplier,
        settlementRate: hourlyRate, // Hyperliquid afregner hver time
        hourlyRate,
        intervalHours: 1,
        nextFundingTime: nextHour,
        paysAtNextHour: true,
        volume24hUsd: Number.isFinite(vol) ? vol : 0,
        // Hyperliquid openInterest tæller begge sider i coins -> halvér for én side.
        openInterestUsd: Number.isFinite(oiCoins) && oiCoins > 0 ? (oiCoins / 2) * markPrice : null,
        topSpread,
        topBid,
        topAsk,
      });
    }

    return {
      listings,
      status: {
        dex: 'hyperliquid',
        state: 'ok',
        count: listings.length,
        latencyMs: Math.round(performance.now() - started),
        updatedAt: Date.now(),
        error: null,
        viaProxy: res.viaProxy,
      },
    };
  } catch (err) {
    return {
      listings: [],
      status: { dex: 'hyperliquid', state: 'error', count: 0, latencyMs: null, updatedAt: Date.now(), error: errorLabel(err) },
    };
  }
}

export async function fetchLighterListings(signal?: AbortSignal): Promise<{ listings: DexListing[]; status: DexStatus }> {
  const started = performance.now();
  const now = Date.now();
  const nextHour = nextHourBoundaryOf(now);
  try {
    const [ratesRes, detailsRes] = await Promise.all([
      fetchWithProxyFallback(`${LIGHTER_BASE}/funding-rates`, '/api/dex/lighter/funding-rates', undefined, signal),
      fetchWithProxyFallback(`${LIGHTER_BASE}/orderBookDetails?filter=perp`, '/api/dex/lighter/orderBookDetails', undefined, signal),
    ]);

    const rateRows = (ratesRes.data as { funding_rates?: Array<{ market_id?: number; exchange?: string; symbol?: string; rate?: number | string }> })?.funding_rates ?? [];
    // Lighter /funding-rates returnerer også andre børser — filtrér STRENGT til exchange === 'lighter'.
    // Værdien er en decimal pr. 8 timer, mens Lighter afregner hver time -> dividér med 8.
    const hourlyBySymbol = new Map<string, number>();
    const hourlyById = new Map<number, number>();
    for (const r of rateRows) {
      if (String(r.exchange ?? '').toLowerCase() !== 'lighter') continue;
      const rate8h = typeof r.rate === 'number' ? r.rate : parseFloat(String(r.rate ?? ''));
      if (!Number.isFinite(rate8h)) continue;
      const hourly = rate8h / 8;
      if (r.symbol) hourlyBySymbol.set(r.symbol, hourly);
      if (typeof r.market_id === 'number') hourlyById.set(r.market_id, hourly);
    }

    const detailRows = (detailsRes.data as {
      order_book_details?: Array<{
        market_id?: number;
        symbol?: string;
        status?: string;
        market_type?: string;
        mark_price?: string | number;
        last_trade_price?: string | number;
        open_interest?: string | number;
        daily_quote_token_volume?: string | number;
      }>;
    })?.order_book_details ?? [];

    const listings: DexListing[] = [];
    for (const d of detailRows) {
      if (!d.symbol || d.status !== 'active') continue;
      if (d.market_type && d.market_type !== 'perp') continue;
      const marketId = typeof d.market_id === 'number' ? d.market_id : undefined;
      const hourlyRate = (marketId !== undefined ? hourlyById.get(marketId) : undefined) ?? hourlyBySymbol.get(d.symbol);
      if (hourlyRate === undefined || !Number.isFinite(hourlyRate)) continue;
      const norm = normalizeContractSymbol('lighter', d.symbol);
      if (!norm) continue;
      const markPrice = parseFloat(String(d.mark_price ?? d.last_trade_price ?? '0'));
      if (!(markPrice > 0)) continue;
      const oiCoins = parseFloat(String(d.open_interest ?? '0'));
      const vol = parseFloat(String(d.daily_quote_token_volume ?? '0'));
      listings.push({
        dex: 'lighter',
        rawSymbol: d.symbol,
        base: norm.base,
        multiplier: norm.multiplier,
        marketId,
        markPrice,
        unitMarkPrice: markPrice / norm.multiplier,
        settlementRate: hourlyRate, // Lighter afregner hver time
        hourlyRate,
        intervalHours: 1,
        nextFundingTime: nextHour,
        paysAtNextHour: true,
        volume24hUsd: Number.isFinite(vol) ? vol : 0,
        openInterestUsd: Number.isFinite(oiCoins) && oiCoins > 0 ? oiCoins * markPrice : null,
        topSpread: null,
        topBid: null,
        topAsk: null,
      });
    }

    return {
      listings,
      status: {
        dex: 'lighter',
        state: 'ok',
        count: listings.length,
        latencyMs: Math.round(performance.now() - started),
        updatedAt: Date.now(),
        error: null,
        viaProxy: ratesRes.viaProxy || detailsRes.viaProxy,
      },
    };
  } catch (err) {
    return {
      listings: [],
      status: { dex: 'lighter', state: 'error', count: 0, latencyMs: null, updatedAt: Date.now(), error: errorLabel(err) },
    };
  }
}

export async function fetchAllDexListings(signal?: AbortSignal): Promise<{ listings: DexListing[]; statuses: Record<ArbDex, DexStatus> }> {
  const [aster, lighter, hyperliquid] = await Promise.all([
    fetchAsterListings(signal),
    fetchLighterListings(signal),
    fetchHyperliquidListings(signal),
  ]);
  return {
    listings: [...aster.listings, ...lighter.listings, ...hyperliquid.listings],
    statuses: { aster: aster.status, lighter: lighter.status, hyperliquid: hyperliquid.status },
  };
}

export async function fetchDexOrderbook(
  target: { dex: ArbDex; rawSymbol: string; marketId?: number },
  signal?: AbortSignal,
): Promise<OrderbookSnapshot> {
  if (target.dex === 'aster') {
    const sym = encodeURIComponent(target.rawSymbol);
    const { data } = await fetchWithProxyFallback(
      `${ASTER_BASE}/depth?symbol=${sym}&limit=50`,
      `/api/dex/aster/depth?symbol=${sym}&limit=50`,
      undefined,
      signal,
    );
    const payload = data as { bids?: [string, string][]; asks?: [string, string][] };
    return {
      dex: 'aster',
      rawSymbol: target.rawSymbol,
      bids: aggregateOrderbookLevels((payload.bids ?? []).map(([p, q]) => ({ price: parseFloat(p), qty: parseFloat(q) })), 'bids'),
      asks: aggregateOrderbookLevels((payload.asks ?? []).map(([p, q]) => ({ price: parseFloat(p), qty: parseFloat(q) })), 'asks'),
      fetchedAt: Date.now(),
    };
  }

  if (target.dex === 'hyperliquid') {
    const { data } = await fetchWithProxyFallback(
      HYPERLIQUID_INFO,
      '/api/dex/hyperliquid/info',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'l2Book', coin: target.rawSymbol }),
      },
      signal,
    );
    const payload = data as { levels?: [Array<{ px: string; sz: string }>, Array<{ px: string; sz: string }>] };
    const rawBids = payload.levels?.[0] ?? [];
    const rawAsks = payload.levels?.[1] ?? [];
    return {
      dex: 'hyperliquid',
      rawSymbol: target.rawSymbol,
      bids: aggregateOrderbookLevels(rawBids.map(l => ({ price: parseFloat(l.px), qty: parseFloat(l.sz) })), 'bids'),
      asks: aggregateOrderbookLevels(rawAsks.map(l => ({ price: parseFloat(l.px), qty: parseFloat(l.sz) })), 'asks'),
      fetchedAt: Date.now(),
    };
  }

  // Lighter
  if (target.marketId === undefined) throw new Error('Mangler Lighter market_id');
  const id = Math.trunc(target.marketId);
  const { data } = await fetchWithProxyFallback(
    `${LIGHTER_BASE}/orderBookOrders?market_id=${id}&limit=50`,
    `/api/dex/lighter/orderBookOrders?market_id=${id}&limit=50`,
    undefined,
    signal,
  );
  const payload = data as {
    bids?: Array<{ price?: string; remaining_base_amount?: string }>;
    asks?: Array<{ price?: string; remaining_base_amount?: string }>;
  };
  return {
    dex: 'lighter',
    rawSymbol: target.rawSymbol,
    bids: aggregateOrderbookLevels((payload.bids ?? []).map(o => ({ price: parseFloat(o.price ?? '0'), qty: parseFloat(o.remaining_base_amount ?? '0') })), 'bids'),
    asks: aggregateOrderbookLevels((payload.asks ?? []).map(o => ({ price: parseFloat(o.price ?? '0'), qty: parseFloat(o.remaining_base_amount ?? '0') })), 'asks'),
    fetchedAt: Date.now(),
  };
}
