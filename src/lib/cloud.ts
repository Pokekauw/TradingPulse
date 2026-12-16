// Deling af liga-kort (trades + åbne positioner + formue) via Cloud Firestore.
// Hvert medlem publicerer sit eget kort under dokumentet "<sæson>:<bruger-id>",
// og alle abonnerer på sæsonens kort, så hinandens handler vises live.
import {
  collection, doc, onSnapshot, query, setDoc, where, type Unsubscribe,
} from 'firebase/firestore';
import { firestore } from './firebase';
import * as league from './league';

const COLLECTION = 'leagueCards';

export type CloudStatus = 'idle' | 'syncing' | 'ok' | 'error';

export interface CloudState {
  status: CloudStatus;
  message: string;
}

export const IDLE_CLOUD: CloudState = { status: 'idle', message: '' };

/** Oversætter Firebase-fejl til kort, brugbare danske beskeder. */
function errorText(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: string }).code) : '';
  if (code === 'permission-denied') {
    return 'Firestore afviste adgangen. Åbn sikkerhedsreglerne for projektet, så liga-kort kan læses og skrives.';
  }
  if (code === 'unavailable' || code === 'failed-precondition') {
    return 'Firestore er ikke tilgængelig lige nu. Prøv igen om et øjeblik.';
  }
  if (code === 'invalid-argument' || code === 'unsupported-data-type') {
    return 'Firestore afviste dataformatet i liga-kortet.';
  }
  const message = error instanceof Error ? error.message : String(error ?? 'ukendt fejl');
  return `Kunne ikke tale med Firebase: ${message}`;
}

/** Publicerer dit eget liga-kort. Returnerer null ved succes, ellers en fejlbesked. */
export async function publishCard(card: league.LeagueCard, userId: string): Promise<string | null> {
  const db = firestore();
  if (!db) return 'Firebase kunne ikke startes i denne browser.';
  try {
    // Fjern undefined-felter, som Firestore afviser.
    const payload = JSON.parse(JSON.stringify(card)) as league.LeagueCard;
    await setDoc(doc(db, COLLECTION, `${card.season}:${userId}`), {
      ...payload,
      userId,
      updatedAt: Date.now(),
    });
    return null;
  } catch (error) {
    return errorText(error);
  }
}

/**
 * Abonnerer på alle liga-kort for den angivne sæson.
 * Callbacken får en ren liste af validere kort plus en evt. fejlbesked (null ved ok).
 * Returnerer en unsubscribe-funktion, eller null hvis Firebase ikke kan startes.
 */
export function subscribeCards(
  season: league.Season,
  onChange: (cards: league.LeagueCard[], error: string | null) => void,
): Unsubscribe | null {
  const db = firestore();
  if (!db) {
    onChange([], 'Firebase kunne ikke startes i denne browser.');
    return null;
  }
  try {
    return onSnapshot(
      query(collection(db, COLLECTION), where('season', '==', season)),
      snapshot => {
        const cards = snapshot.docs.flatMap(entry => {
          const card = league.sanitizeCard(entry.data());
          return card ? [card] : [];
        });
        onChange(cards, null);
      },
      error => onChange([], errorText(error)),
    );
  } catch (error) {
    onChange([], errorText(error));
    return null;
  }
}
