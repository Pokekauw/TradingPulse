// Lokal login-profil. Brugerne gemmes i browserens lager; koden hashes med SHA-256
// og en tilfældig salt. Det er ikke servergodkendelse, så brug ikke et rigtigt kodeord.
export interface User {
  id: string;
  username: string;
  salt: string;
  hash: string;
  createdAt: number;
  color: string;
}

const USERS_KEY = 'tradepulse-users-v1';
const SESSION_KEY = 'tradepulse-session-v1';
const COLORS = ['#ffc536', '#38d4f0', '#b180f5', '#37d6a4', '#ff8b66', '#f17bbb', '#7ea6ff'];

function readUsers(): User[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(USERS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(u => u && typeof u.id === 'string' && typeof u.username === 'string') : [];
  } catch {
    return [];
  }
}
function writeUsers(users: User[]) {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

async function digest(text: string): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(text);
    const out = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(out), b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback til ikke-sikre oprindelser. Fortsat kun en lokal profil.
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16)}`;
}

const hashPassword = (password: string, salt: string) => digest(`${salt}:${password}`);

export function listUsers(): User[] {
  return readUsers();
}
export function currentUserId(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}
export function setSession(id: string | null) {
  try {
    if (id) localStorage.setItem(SESSION_KEY, id);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignorér */
  }
}

function cleanName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export async function registerUser(rawName: string, password: string): Promise<{ user?: User; error?: string }> {
  const username = cleanName(rawName);
  if (!/^[\p{L}\p{N}_-]{3,18}$/u.test(username)) return { error: 'Brugernavn skal være 3–18 tegn (bogstaver, tal, _ eller -).' };
  if (password.length < 4 || password.length > 72) return { error: 'Koden skal være 4–72 tegn.' };
  const users = readUsers();
  if (users.some(u => u.username.toLocaleLowerCase('da') === username.toLocaleLowerCase('da'))) {
    return { error: 'Brugernavnet er allerede taget på denne enhed.' };
  }
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
  const user: User = {
    id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    username, salt, hash: await hashPassword(password, salt), createdAt: Date.now(),
    color: COLORS[users.length % COLORS.length],
  };
  writeUsers([...users, user]);
  setSession(user.id);
  return { user };
}

export async function authenticate(rawName: string, password: string): Promise<{ user?: User; error?: string }> {
  const username = cleanName(rawName);
  const user = readUsers().find(u => u.username.toLocaleLowerCase('da') === username.toLocaleLowerCase('da'));
  if (!user) return { error: 'Forkert brugernavn eller kode.' };
  const hash = await hashPassword(password, user.salt);
  if (hash !== user.hash) return { error: 'Forkert brugernavn eller kode.' };
  setSession(user.id);
  return { user };
}

export function endSession() {
  setSession(null);
}
