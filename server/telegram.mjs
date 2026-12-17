import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const PORT = Number.parseInt(process.env.TELEGRAM_API_PORT ?? '8787', 10);
const HOST = process.env.TELEGRAM_API_HOST ?? '127.0.0.1';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
const BOT_USERNAME = (process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '') || 'dkwiew_bot');
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? '';
const WEBHOOK_URL = process.env.TELEGRAM_WEBHOOK_URL?.trim() ?? '';
const STORE_PATH = resolve(process.env.TELEGRAM_STORE_PATH ?? '.data/telegram-links.json');
const LINK_TTL_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;
const CLIENT_ID_RE = /^[a-f0-9]{64}$/i;
const validUsername = /^[A-Za-z0-9_]{5,32}$/.test(BOT_USERNAME);
const validWebhookSecret = /^[A-Za-z0-9_-]{16,256}$/.test(WEBHOOK_SECRET);
const validWebhookUrl = (() => {
  try {
    const parsed = new URL(WEBHOOK_URL);
    return parsed.protocol === 'https:' && parsed.pathname === '/api/telegram/webhook' && !parsed.search && !parsed.hash;
  } catch { return false; }
})();
const configComplete = Boolean(BOT_TOKEN && validWebhookSecret && validUsername && validWebhookUrl);

const connections = new Map();
const pendingLinks = new Map();
const rateLimits = new Map();
let webhookReady = false;

function loadConnections() {
  if (!existsSync(STORE_PATH)) return;
  try {
    const raw = JSON.parse(readFileSync(STORE_PATH, 'utf8'));
    if (Array.isArray(raw)) {
      for (const row of raw) {
        if (row && typeof row.clientId === 'string' && CLIENT_ID_RE.test(row.clientId) && /^\d{1,24}$/.test(String(row.chatId))) {
          connections.set(row.clientId, String(row.chatId));
        }
      }
    }
  } catch {
    console.error('Telegram link store could not be read; no connections were restored.');
  }
}

function persistConnections() {
  try {
    mkdirSync(dirname(STORE_PATH), { recursive: true });
    const temporary = `${STORE_PATH}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(Array.from(connections, ([clientId, chatId]) => ({ clientId, chatId }))), { mode: 0o600 });
    renameSync(temporary, STORE_PATH);
  } catch {
    console.error('Telegram link store could not be saved.');
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('body_too_large'), { statusCode: 413 });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('invalid_json'), { statusCode: 400 });
  }
}

function clientIdFrom(body) {
  const clientId = body?.clientId;
  return typeof clientId === 'string' && CLIENT_ID_RE.test(clientId) ? clientId : null;
}

function allowRate(key, maximum, windowMs) {
  const now = Date.now();
  const entry = rateLimits.get(key);
  if (!entry || now - entry.startedAt >= windowMs) {
    rateLimits.set(key, { startedAt: now, count: 1 });
    return true;
  }
  if (entry.count >= maximum) return false;
  entry.count += 1;
  return true;
}

async function telegramApi(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true) throw new Error('telegram_api_error');
  return payload.result;
}

async function sendMessage(chatId, text) {
  return telegramApi('sendMessage', { chat_id: chatId, text });
}

async function sendWebhookSetup() {
  if (!configComplete) return;
  try {
    await telegramApi('setWebhook', {
      url: WEBHOOK_URL,
      secret_token: WEBHOOK_SECRET,
      allowed_updates: ['message'],
    });
    webhookReady = true;
    console.info('Telegram webhook is ready.');
  } catch {
    webhookReady = false;
    console.error('Telegram webhook setup failed; check the server configuration and public webhook URL.');
  }
}

function priceText(value) {
  return new Intl.NumberFormat('da-DK', { maximumSignificantDigits: 8 }).format(value);
}

function safeText(value, pattern, maxLength) {
  return typeof value === 'string' && value.length <= maxLength && pattern.test(value) ? value : null;
}

function validAlert(alert) {
  if (!alert || typeof alert !== 'object') return null;
  const symbol = safeText(alert.symbol, /^[A-Za-z0-9._/-]+$/, 48);
  const quote = alert.quote === undefined ? '' : safeText(alert.quote, /^[A-Za-z0-9._-]*$/, 12);
  const marketTypes = new Set(['futures', 'spot', 'stock', 'fx']);
  const conditions = new Set(['above', 'below']);
  const price = alert.price;
  const currentPrice = alert.currentPrice;
  if (!symbol || quote === null || !marketTypes.has(alert.marketType) || !conditions.has(alert.condition)) return null;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > 1e16) return null;
  if (typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || currentPrice <= 0 || currentPrice > 1e16) return null;
  return { symbol, quote, marketType: alert.marketType, condition: alert.condition, price, currentPrice };
}

function webhookSecretMatches(value) {
  if (typeof value !== 'string' || !WEBHOOK_SECRET) return false;
  const given = Buffer.from(value);
  const expected = Buffer.from(WEBHOOK_SECRET);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function handleTelegramUpdate(update) {
  const message = update?.message;
  const chat = message?.chat;
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  if (!chat || chat.type !== 'private' || !/^\d{1,24}$/.test(String(chat.id))) return;

  const start = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?$/.exec(text);
  if (start) {
    const code = start[1];
    if (!code) {
      await sendMessage(chat.id, 'Åbn Alarmer i TradePulse, opret et forbindelseslink, og tryk derefter Start her for at tilknytte Telegram.');
      return;
    }
    const pending = pendingLinks.get(code);
    pendingLinks.delete(code);
    if (!pending || pending.expiresAt < Date.now()) {
      await sendMessage(chat.id, 'Forbindelseslinket er udløbet eller allerede brugt. Opret et nyt link under Alarmer i TradePulse.');
      return;
    }

    for (const [existingClientId, existingChatId] of connections) {
      if (existingChatId === String(chat.id)) connections.delete(existingClientId);
    }
    connections.set(pending.clientId, String(chat.id));
    persistConnections();
    await sendMessage(chat.id, 'TradePulse er tilknyttet. Du får nu Telegram-beskeder, når dine alarmer udløses, mens TradePulse overvåger markederne. Skriv /stop for at afbryde.');
    return;
  }

  if (/^\/(?:stop|unlink|disconnect)(?:@[A-Za-z0-9_]+)?$/.test(text)) {
    let removed = false;
    for (const [clientId, chatId] of connections) {
      if (chatId === String(chat.id)) {
        connections.delete(clientId);
        removed = true;
      }
    }
    if (removed) persistConnections();
    await sendMessage(chat.id, removed ? 'TradePulse-forbindelsen er afbrudt.' : 'Der var ingen aktiv TradePulse-forbindelse.');
    return;
  }

  if (text.startsWith('/')) {
    await sendMessage(chat.id, 'Brug /start-linket fra Alarmer i TradePulse for at tilknytte denne chat.');
  }
}

async function handleDexProxy(req, res, url) {
  if (!allowRate('dex-proxy', 120, 60_000)) {
    sendJson(res, 429, { error: 'too_many_requests' });
    return;
  }
  let targetUrl = null;
  let init = { method: 'GET', signal: AbortSignal.timeout(12_000) };

  if (req.method === 'GET' && url.pathname === '/api/dex/lighter/funding-rates') {
    targetUrl = 'https://mainnet.zklighter.elliot.ai/api/v1/funding-rates';
  } else if (req.method === 'GET' && url.pathname === '/api/dex/lighter/orderBookDetails') {
    targetUrl = 'https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails?filter=perp';
  } else if (req.method === 'GET' && url.pathname === '/api/dex/lighter/orderBookOrders') {
    const id = url.searchParams.get('market_id') ?? '';
    const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
    if (!/^\d{1,5}$/.test(id) || !Number.isFinite(limit) || limit < 1 || limit > 100) {
      sendJson(res, 400, { error: 'invalid_params' });
      return;
    }
    targetUrl = `https://mainnet.zklighter.elliot.ai/api/v1/orderBookOrders?market_id=${id}&limit=${limit}`;
  } else if (req.method === 'POST' && url.pathname === '/api/dex/hyperliquid/info') {
    const body = await readJson(req);
    let forward = null;
    if (body?.type === 'metaAndAssetCtxs') {
      forward = { type: 'metaAndAssetCtxs' };
    } else if (body?.type === 'l2Book' && typeof body.coin === 'string' && /^[A-Za-z0-9]{1,20}$/.test(body.coin)) {
      forward = { type: 'l2Book', coin: body.coin };
    }
    if (!forward) {
      sendJson(res, 400, { error: 'invalid_request' });
      return;
    }
    targetUrl = 'https://api.hyperliquid.xyz/info';
    init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(forward),
      signal: AbortSignal.timeout(12_000),
    };
  } else if (req.method === 'GET' && url.pathname === '/api/dex/aster/premiumIndex') {
    targetUrl = 'https://fapi.asterdex.com/fapi/v1/premiumIndex';
  } else if (req.method === 'GET' && url.pathname === '/api/dex/aster/fundingInfo') {
    targetUrl = 'https://fapi.asterdex.com/fapi/v1/fundingInfo';
  } else if (req.method === 'GET' && url.pathname === '/api/dex/aster/bookTicker') {
    targetUrl = 'https://fapi.asterdex.com/fapi/v1/ticker/bookTicker';
  } else if (req.method === 'GET' && url.pathname === '/api/dex/aster/ticker24hr') {
    targetUrl = 'https://fapi.asterdex.com/fapi/v1/ticker/24hr';
  } else if (req.method === 'GET' && url.pathname === '/api/dex/aster/depth') {
    const sym = url.searchParams.get('symbol') ?? '';
    const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
    if (!/^[A-Z0-9]{2,24}$/.test(sym) || ![5, 10, 20, 50, 100].includes(limit)) {
      sendJson(res, 400, { error: 'invalid_params' });
      return;
    }
    targetUrl = `https://fapi.asterdex.com/fapi/v1/depth?symbol=${sym}&limit=${limit}`;
  }

  if (!targetUrl) {
    sendJson(res, 404, { error: 'not_found' });
    return;
  }
  try {
    const upstream = await fetch(targetUrl, init);
    const text = await upstream.text();
    res.writeHead(upstream.ok ? 200 : upstream.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(text);
  } catch {
    sendJson(res, 502, { error: 'upstream_unavailable' });
  }
}

async function handleRequest(req, res) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname.startsWith('/api/dex/')) {
    try {
      await handleDexProxy(req, res, url);
    } catch (error) {
      sendJson(res, error?.statusCode ?? 400, { error: 'invalid_request' });
    }
    return;
  }
  if (req.method !== 'POST' || !url.pathname.startsWith('/api/telegram/')) {
    sendJson(res, 404, { error: 'not_found' });
    return;
  }

  if (url.pathname === '/api/telegram/webhook') {
    if (!webhookReady || !webhookSecretMatches(req.headers['x-telegram-bot-api-secret-token'])) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    try {
      const update = await readJson(req);
      try { await handleTelegramUpdate(update); } catch { console.error('Telegram bot update could not be handled.'); }
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, error?.statusCode ?? 400, { error: 'invalid_request' });
    }
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    sendJson(res, error?.statusCode ?? 400, { error: 'invalid_request' });
    return;
  }
  const clientId = clientIdFrom(body);
  if (!clientId) {
    sendJson(res, 400, { error: 'invalid_client_id' });
    return;
  }

  if (url.pathname === '/api/telegram/status') {
    sendJson(res, 200, { configured: webhookReady, connected: webhookReady && connections.has(clientId), botUsername: BOT_USERNAME });
    return;
  }

  if (!webhookReady) {
    sendJson(res, 503, { error: 'not_configured' });
    return;
  }

  if (url.pathname === '/api/telegram/connect') {
    if (!allowRate(`connect:${clientId}`, 4, 10 * 60 * 1000)) {
      sendJson(res, 429, { error: 'too_many_requests' });
      return;
    }
    const now = Date.now();
    for (const [code, pending] of pendingLinks) if (pending.expiresAt < now) pendingLinks.delete(code);
    const code = randomBytes(18).toString('base64url');
    const expiresAt = now + LINK_TTL_MS;
    pendingLinks.set(code, { clientId, expiresAt });
    sendJson(res, 200, { url: `https://t.me/${BOT_USERNAME}?start=${code}`, expiresAt });
    return;
  }

  if (url.pathname === '/api/telegram/disconnect') {
    const chatId = connections.get(clientId);
    connections.delete(clientId);
    persistConnections();
    if (chatId) {
      try { await sendMessage(chatId, 'TradePulse-forbindelsen er afbrudt fra appen.'); } catch { /* forbindelsen er allerede fjernet lokalt */ }
    }
    sendJson(res, 200, { disconnected: Boolean(chatId) });
    return;
  }

  if (url.pathname === '/api/telegram/notify') {
    if (!allowRate(`notify:${clientId}`, 50, 60_000)) {
      sendJson(res, 429, { error: 'too_many_requests' });
      return;
    }
    const chatId = connections.get(clientId);
    if (!chatId) {
      sendJson(res, 409, { error: 'not_connected' });
      return;
    }
    const alert = validAlert(body.alert);
    if (!alert) {
      sendJson(res, 400, { error: 'invalid_alert' });
      return;
    }
    const direction = alert.condition === 'above' ? 'over' : 'under';
    const type = { futures: 'Perpetual', spot: 'Spot', stock: 'Aktie', fx: 'Valutapar' }[alert.marketType];
    const marketName = `${alert.symbol}${alert.quote ? `/${alert.quote}` : ''} · ${type}`;
    const text = `TradePulse-prisalarm\n${marketName}\nNu: ${priceText(alert.currentPrice)}\nAlarm: ${direction} ${priceText(alert.price)}`;
    try {
      await sendMessage(chatId, text);
      sendJson(res, 200, { sent: true });
    } catch {
      console.error('Telegram alert could not be delivered.');
      sendJson(res, 502, { error: 'telegram_send_failed' });
    }
    return;
  }

  sendJson(res, 404, { error: 'not_found' });
}

loadConnections();
const server = createServer((req, res) => {
  void handleRequest(req, res).catch(() => {
    if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
    else res.destroy();
  });
});

server.listen(PORT, HOST, () => {
  console.info(`TradePulse Telegram API listening on ${HOST}:${PORT}.`);
  if (!configComplete) console.info('Telegram delivery is disabled until the server environment is configured.');
  void sendWebhookSetup();
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
