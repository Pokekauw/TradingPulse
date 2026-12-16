// Bygger src/data/markets.json: aktie- og valutakatalog med dagskurshistorik.
// Kør: node scripts/make-markets.mjs   (henter fra TradingView Scanner og Yahoo Finance)
import { writeFileSync, mkdirSync } from 'node:fs';

const TV = 'https://scanner.tradingview.com/global/scan';
const COLS = ['name','description','close','change','open','high','low','volume','market_cap_basic','currency','type','exchange','country'];
const HEAD = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' };

async function scan({ markets, filter = [], sort, range = 150 }) {
  const body = { columns: COLS, range: [0, range], filter: [{ left: 'type', operation: 'equal', right: 'stock' }, ...filter], markets, symbols: { query: { types: [] } }, sort };
  const res = await fetch(TV, { method: 'POST', headers: HEAD, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`TV ${res.status}`);
  const json = await res.json();
  return (json.data ?? []).map(r => ({ tv: r.s, ...Object.fromEntries(COLS.map((c, i) => [c, r.d[i]])) }));
}
const cap = (op, right) => ({ left: 'market_cap_basic', operation: op, right });
const byCap = { sortBy: 'market_cap_basic', sortOrder: 'desc' };
const byVol = { sortBy: 'volume', sortOrder: 'desc' };

const plans = [
  { markets: ['america'], country: 'United States', exchanges: ['NASDAQ', 'NYSE'], filter: [cap('greater', 8e10)], sort: byCap, count: 10, tier: 'large', region: 'USA' },
  { markets: ['america'], country: 'United States', exchanges: ['NASDAQ', 'NYSE', 'AMEX'], filter: [cap('in_range', [2e9, 20e9])], sort: byVol, count: 7, tier: 'mid', region: 'USA' },
  { markets: ['america'], country: 'United States', exchanges: ['NASDAQ', 'NYSE', 'AMEX'], filter: [cap('in_range', [4e8, 2e9])], sort: byVol, count: 6, tier: 'small', region: 'USA' },
  { markets: ['germany'], country: 'Germany', exchanges: ['XETR'], filter: [cap('greater', 3e10)], sort: byCap, count: 4, tier: 'large', region: 'Tyskland' },
  { markets: ['germany'], country: 'Germany', exchanges: ['XETR'], filter: [cap('in_range', [1e9, 2e10])], sort: byVol, count: 4, tier: 'mid', region: 'Tyskland' },
  { markets: ['germany'], country: 'Germany', exchanges: ['XETR'], filter: [cap('in_range', [2e8, 1e9])], sort: byVol, count: 3, tier: 'small', region: 'Tyskland' },
  { markets: ['france'], country: 'France', exchanges: ['EURONEXT'], filter: [cap('greater', 5e10)], sort: byCap, count: 4, tier: 'large', region: 'Frankrig' },
  { markets: ['france'], country: 'France', exchanges: ['EURONEXT'], filter: [cap('in_range', [2e9, 3e10])], sort: byVol, count: 2, tier: 'mid', region: 'Frankrig' },
  { markets: ['france'], country: 'France', exchanges: ['EURONEXT'], filter: [cap('in_range', [4e8, 2e9])], sort: byVol, count: 2, tier: 'small', region: 'Frankrig' },
  { markets: ['netherlands'], country: 'Netherlands', exchanges: ['EURONEXT'], filter: [cap('in_range', [1.5e9, 2e11])], sort: byCap, count: 5, tier: 'large', region: 'Holland' },
  { markets: ['sweden'], country: 'Sweden', exchanges: ['OMXSTO'], filter: [cap('greater', 2e10)], sort: byCap, count: 4, tier: 'large', region: 'Sverige' },
  { markets: ['sweden'], country: 'Sweden', exchanges: ['OMXSTO'], filter: [cap('in_range', [2e9, 2e10])], sort: byVol, count: 3, tier: 'mid', region: 'Sverige' },
  { markets: ['sweden'], country: 'Sweden', exchanges: ['OMXSTO'], filter: [cap('in_range', [2e8, 2e9])], sort: byVol, count: 2, tier: 'small', region: 'Sverige' },
  { markets: ['denmark'], country: 'Denmark', exchanges: ['OMXCOP'], filter: [cap('greater', 3e10)], sort: byCap, count: 4, tier: 'large', region: 'Danmark' },
  { markets: ['denmark'], country: 'Denmark', exchanges: ['OMXCOP'], filter: [cap('in_range', [2e9, 3e10])], sort: byVol, count: 3, tier: 'mid', region: 'Danmark' },
  { markets: ['denmark'], country: 'Denmark', exchanges: ['OMXCOP'], filter: [cap('in_range', [2e8, 2e9])], sort: byVol, count: 2, tier: 'small', region: 'Danmark' },
  { markets: ['norway'], country: 'Norway', exchanges: ['OSL'], filter: [cap('greater', 1e10)], sort: byCap, count: 3, tier: 'large', region: 'Norge' },
  { markets: ['norway'], country: 'Norway', exchanges: ['OSL'], filter: [cap('in_range', [1e9, 1e10])], sort: byVol, count: 2, tier: 'mid', region: 'Norge' },
  { markets: ['norway'], country: 'Norway', exchanges: ['OSL'], filter: [cap('in_range', [2e8, 1e9])], sort: byVol, count: 1, tier: 'small', region: 'Norge' },
  { markets: ['finland'], country: 'Finland', exchanges: ['OMXHEX'], filter: [cap('greater', 4e9)], sort: byCap, count: 3, tier: 'large', region: 'Finland' },
  { markets: ['finland'], country: 'Finland', exchanges: ['OMXHEX'], filter: [cap('in_range', [5e8, 4e9])], sort: byVol, count: 2, tier: 'mid', region: 'Finland' },
];

const picked = [];
const seenNames = new Set();
for (const plan of plans) {
  const rows = [];
  for (const ex of plan.exchanges) for (const market of plan.markets) {
    try {
      const filter = [...plan.filter, { left: 'country', operation: 'equal', right: plan.country }, { left: 'exchange', operation: 'equal', right: ex }];
      rows.push(...await scan({ markets: [market], filter, sort: plan.sort, range: plan.count + 40 }));
    } catch (e) { console.warn('screener fejl', market, ex, e.message); }
  }
  rows.sort((a, b) => plan.sort.sortBy === 'volume' ? b.volume * b.close - a.volume * a.close : b.market_cap_basic - a.market_cap_basic);
  let added = 0;
  for (const r of rows) {
    if (r.type !== 'stock' || !plan.exchanges.includes(r.exchange) || r.country !== plan.country || !(r.close > 0) || !Number.isFinite(r.market_cap_basic)) continue;
    const key = String(r.description).toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\b(class [a-c]|inc|corp|corporation|ab|asa|as|oyj|a s|plc|nv|sa|se|ag|co|company|group|holdings?|publ|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    picked.push({ ticker: r.name, name: r.description, tv: r.tv, exchange: r.exchange, country: r.country, currency: r.currency, tier: plan.tier, region: plan.region, mcap: r.market_cap_basic });
    if (++added >= plan.count) break;
  }
}
console.log('Aktiekandidater:', picked.length);

const suffix = { NASDAQ: '', NYSE: '', AMEX: '', XETR: '.DE', OMXSTO: '.ST', OMXCOP: '.CO', OSL: '.OL', OMXHEX: '.HE' };
const euronext = { France: '.PA', Netherlands: '.AS', Belgium: '.BR', Portugal: '.LS' };
function yahooCandidates(s) {
  const base = suffix[s.exchange] ?? euronext[s.country] ?? null;
  if (base === null && s.exchange !== 'EURONEXT') return [];
  const tickers = new Set([s.ticker, s.ticker.replace(/_/g, '-'), s.ticker.replace(/_/g, '-').replace(/\./g, '-')]);
  if (/[_.]/.test(s.ticker)) tickers.add(s.ticker.split(/[_.]/)[0]);
  const suffixes = s.exchange === 'EURONEXT' ? ['.PA', '.AS', '.BR', '.LS'] : [base];
  return [...tickers].flatMap(t => suffixes.map(suf => encodeURIComponent(t + suf))).filter((v, i, all) => all.indexOf(v) === i);
}
async function yahoo(path, range = '1y') {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${path}?range=${range}&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Yahoo ${res.status}`);
  const j = await res.json();
  const r = j?.chart?.result?.[0];
  if (!r?.timestamp?.length) throw new Error('ingen historik');
  const q = r.indicators?.quote?.[0] ?? {};
  const out = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    const [o, h, l, c, v] = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i], q.volume?.[i]];
    if (![o, h, l, c].every(x => Number.isFinite(x) && x > 0)) continue;
    const day = Math.floor(r.timestamp[i] / 86400) * 86400;
    const last = out[out.length - 1];
    if (last && last[0] === day) out[out.length - 1] = [day, o, h, l, c, Number.isFinite(v) ? v : 0];
    else out.push([day, o, h, l, c, Number.isFinite(v) ? v : 0]);
  }
  if (out.length < 30) throw new Error('for lidt historik');
  return { bars: out.slice(-160), meta: r.meta, currency: r.meta?.currency, exchange: r.meta?.fullExchangeName };
}

const stocks = [];
const bars = {};
for (const s of picked) {
  let done = false;
  const primary = yahooCandidates(s)[0];
  for (const path of yahooCandidates(s)) {
    try {
      const data = await yahoo(path);
      const id = `stock:${s.ticker.replace(/_/g, '-')}`;
      // Spring dubletter over, hvis samme id allerede findes (sjældent).
      if (stocks.some(x => x.id === id)) { done = true; break; }
      stocks.push({ id, ticker: s.ticker.replace(/_/g, '-'), tv: s.tv, name: s.name, exchange: s.exchange, country: s.country, region: s.region, tier: s.tier, currency: data.currency || s.currency });
      bars[id] = data.bars.map(b => [b[0], +b[1].toFixed(4), +b[2].toFixed(4), +b[3].toFixed(4), +b[4].toFixed(4), Math.round(b[5] || 0)]);
      console.log('OK', s.tv, '->', decodeURIComponent(path), bars[id].length, s.tier);
      done = true;
      break;
    } catch { /* prøv næste kandidat */ }
  }
  if (!done) console.log('-- sprunget over (ingen historik):', s.exchange, s.ticker, primary);
  await new Promise(r => setTimeout(r, 90));
}

const FX = [
  ['EURUSD', 'EUR/USD', 'EUR', 'USD', 5, ['EURUSD=X']],
  ['GBPUSD', 'GBP/USD', 'GBP', 'USD', 5, ['GBPUSD=X']],
  ['USDJPY', 'USD/JPY', 'USD', 'JPY', 3, ['JPY=X', 'USDJPY=X']],
  ['USDCHF', 'USD/CHF', 'USD', 'CHF', 5, ['CHF=X', 'USDCHF=X']],
  ['AUDUSD', 'AUD/USD', 'AUD', 'USD', 5, ['AUDUSD=X']],
  ['USDCAD', 'USD/CAD', 'USD', 'CAD', 5, ['CAD=X', 'USDCAD=X']],
  ['NZDUSD', 'NZD/USD', 'NZD', 'USD', 5, ['NZDUSD=X']],
  ['EURGBP', 'EUR/GBP', 'EUR', 'GBP', 5, ['EURGBP=X']],
  ['EURJPY', 'EUR/JPY', 'EUR', 'JPY', 3, ['EURJPY=X']],
  ['EURSEK', 'EUR/SEK', 'EUR', 'SEK', 5, ['EURSEK=X']],
  ['EURNOK', 'EUR/NOK', 'EUR', 'NOK', 5, ['EURNOK=X']],
  ['USDSEK', 'USD/SEK', 'USD', 'SEK', 5, ['SEK=X', 'USDSEK=X']],
  ['USDNOK', 'USD/NOK', 'USD', 'NOK', 5, ['NOK=X', 'USDNOK=X']],
  ['USDPLN', 'USD/PLN', 'USD', 'PLN', 5, ['PLN=X', 'USDPLN=X']],
  ['GBPJPY', 'GBP/JPY', 'GBP', 'JPY', 3, ['GBPJPY=X']],
];
let fxRows = [];
try {
  const body = { columns: ['name', 'description', 'close', 'type'], symbols: { tickers: FX.map(([p]) => 'FX:' + p), query: { types: [] } } };
  const res = await fetch(TV, { method: 'POST', headers: HEAD, body: JSON.stringify(body) });
  fxRows = (await res.json()).data ?? [];
} catch (e) { console.warn('FX validering fejlede', e.message); }
const fx = [];
for (const [pair, name, base, quote, decimals, syms] of FX) {
  if (fxRows.length && !fxRows.some(r => r.s === 'FX:' + pair)) { console.log('-- FX findes ikke på TradingView:', pair); continue; }
  let ok = false;
  for (const sym of syms) {
    try {
      const data = await yahoo(encodeURIComponent(sym), '1y');
      const id = 'fx:' + pair;
      if (bars[id]) break;
      fx.push({ id, pair, tv: 'FX:' + pair, base, quote, name, decimals });
      bars[id] = data.bars.map(b => [b[0], +b[1].toFixed(6), +b[2].toFixed(6), +b[3].toFixed(6), +b[4].toFixed(6), 0]);
      console.log('OK FX', pair, bars[id].length);
      ok = true;
      break;
    } catch { /* prøv næste */ }
  }
  if (!ok) console.log('-- FX sprunget over:', pair);
  await new Promise(r => setTimeout(r, 60));
}

let usdDkk = null, usdDkkDate = null;
try {
  const j = await (await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=DKK')).json();
  usdDkk = j.rates.DKK; usdDkkDate = j.date;
} catch { /* fallback beregnes nedenfor */ }
if (!usdDkk) {
  const eurdkk = bars['fx:EURDKK']?.at(-1)?.[4];
  const eurusd = bars['fx:EURUSD']?.at(-1)?.[4];
  if (eurdkk && eurusd) usdDkk = +(eurdkk / eurusd).toFixed(4);
}
console.log('Aktier:', stocks.length, 'FX:', fx.length, 'USD/DKK:', usdDkk, usdDkkDate);

mkdirSync('src/data', { recursive: true });
const today = Math.floor(Date.now() / 86400000) * 86400;
writeFileSync('src/data/markets.json', JSON.stringify({ asOf: Date.now(), barsThrough: today, usdDkk: usdDkk ?? 6.95, usdDkkDate, stocks, fx, bars }));
