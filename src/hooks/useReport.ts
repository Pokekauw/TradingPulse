import { useEffect, useState } from 'react';
import snapshot from '../data/snapshot.json';
import { readSaved, save } from '../lib/storage';

/**
 * Henter en rapport ved åbning og genopfrisker hver 15. minut. Fejler kaldet,
 * gemmes den seneste kendte værdi vist som "Gemt" — cache er aldrig grundlag
 * for nye signaler, kun til visning.
 */
export function useReport<T>(
  name: string,
  load: () => Promise<T>,
  initial: T,
  valid?: (data: T) => boolean,
) {
  const isValid = valid ?? ((data: T) => Array.isArray(data) && (data as unknown[]).length > 0);
  const key = `tradepulse-insight-${name}`;
  const [report, setReport] = useState(() => {
    const fallback = { data: initial, at: snapshot.asOf };
    const local = readSaved(key, fallback);
    return local.at > fallback.at && isValid(local.data) ? local : fallback;
  });
  const [cached, setCached] = useState(true);
  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const result = { at: Date.now(), data: await load() };
        if (disposed) return;
        setReport(result);
        setCached(false);
        save(key, result);
      } catch {
        if (!disposed) setCached(true);
      }
    };
    const start = window.setTimeout(refresh, 10);
    const timer = window.setInterval(refresh, 900_000);
    return () => {
      disposed = true;
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [key, load]);
  return { ...report, cached };
}
