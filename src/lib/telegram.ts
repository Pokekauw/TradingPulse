export const TELEGRAM_BOT_URL = 'https://t.me/dkwiew_bot';

const CLIENT_ID_KEY = 'tradepulse-telegram-client-v1';
const CLIENT_ID_PATTERN = /^[a-f0-9]{64}$/i;

export interface TelegramStatus {
  configured: boolean;
  connected: boolean;
  botUsername: string;
}

export interface TelegramConnectLink {
  url: string;
  expiresAt: number;
}

export interface TelegramAlertMessage {
  symbol: string;
  quote?: string;
  marketType: 'futures' | 'spot' | 'stock' | 'fx';
  condition: 'above' | 'below';
  price: number;
  currentPrice: number;
}

function browserClientId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(CLIENT_ID_KEY);
    if (saved && CLIENT_ID_PATTERN.test(saved)) return saved;
  } catch {
    return null;
  }

  if (!globalThis.crypto?.getRandomValues) return null;
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    window.localStorage.setItem(CLIENT_ID_KEY, id);
  } catch {
    return null;
  }
  return id;
}

async function post<T>(path: string, data: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : `Telegram-tjenesten svarede ${response.status}`;
    throw new Error(message);
  }
  return body as T;
}

function withClientId() {
  const clientId = browserClientId();
  if (!clientId) throw new Error('Browseren kan ikke gemme en sikker Telegram-forbindelse. Tillad lokal lagring, og prøv igen.');
  return clientId;
}

export function getTelegramStatus(): Promise<TelegramStatus> {
  return post<TelegramStatus>('/api/telegram/status', { clientId: withClientId() });
}

export function createTelegramConnectLink(): Promise<TelegramConnectLink> {
  return post<TelegramConnectLink>('/api/telegram/connect', { clientId: withClientId() });
}

export function disconnectTelegram(): Promise<{ disconnected: boolean }> {
  return post<{ disconnected: boolean }>('/api/telegram/disconnect', { clientId: withClientId() });
}

export async function sendTelegramAlert(alert: TelegramAlertMessage): Promise<{ sent: boolean; reason?: string }> {
  let clientId: string;
  try {
    clientId = withClientId();
  } catch {
    return { sent: false, reason: 'client-id-unavailable' };
  }

  try {
    return await post<{ sent: boolean }>('/api/telegram/notify', { clientId, alert });
  } catch (error) {
    if (error instanceof Error && error.message === 'not_connected') return { sent: false, reason: 'not-connected' };
    if (error instanceof Error && (error.message === 'not_configured' || error.message.includes('404'))) {
      return { sent: false, reason: 'not-configured' };
    }
    throw error;
  }
}
