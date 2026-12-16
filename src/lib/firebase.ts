// Firebase-init for TradePulse. Bruges til at dele liga-trades mellem deltagere
// via Cloud Firestore, så handlerne huskes på tværs af enheder og browsere.
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getFirestore, type Firestore } from 'firebase/firestore';

// Web-appens Firebase-konfiguration (project: tradingpulse-ffdf3).
const firebaseConfig = {
  apiKey: 'AIzaSyC3hm1WZRzMUxtY2VVw24NKjFRWoM1zcfw',
  authDomain: 'tradingpulse-ffdf3.firebaseapp.com',
  projectId: 'tradingpulse-ffdf3',
  storageBucket: 'tradingpulse-ffdf3.firebasestorage.app',
  messagingSenderId: '1880385107',
  appId: '1:1880385107:web:bc06f6a7bf08bed05e48a6',
  measurementId: 'G-2N8WVPGG7W',
};

let cachedApp: FirebaseApp | null = null;
let cachedDb: Firestore | null = null;
let initFailed = false;

/** Returnerer Firebase-appen, eller null hvis initialiseringen fejler. */
export function firebaseApp(): FirebaseApp | null {
  if (cachedApp) return cachedApp;
  if (initFailed) return null;
  try {
    cachedApp = initializeApp(firebaseConfig);
    return cachedApp;
  } catch {
    initFailed = true;
    return null;
  }
}

/** Returnerer Firestore-instansen, eller null hvis den ikke kan oprettes. */
export function firestore(): Firestore | null {
  if (cachedDb) return cachedDb;
  const app = firebaseApp();
  if (!app) return null;
  try {
    cachedDb = getFirestore(app);
    return cachedDb;
  } catch {
    initFailed = true;
    return null;
  }
}
