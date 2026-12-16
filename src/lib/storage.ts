import { useEffect, useState } from 'react';

export function readSaved<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return JSON.parse(raw) ?? fallback;
  } catch { /* Storage can be unavailable in a private window. */ }
  return fallback;
}

export function save<T>(key: string, value: T) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep the in-memory value. */ }
}

export function usePreference<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => readSaved(key, initial));
  useEffect(() => save(key, value), [key, value]);
  return [value, setValue] as const;
}