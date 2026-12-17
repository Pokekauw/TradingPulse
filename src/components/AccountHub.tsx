import { useMemo, useRef, useState } from 'react';
import { Download, LogOut, Upload } from 'lucide-react';
import { authenticate, registerUser, type User } from '../lib/auth';
import type { CloudState } from '../lib/cloud';
import {
  LEAGUE_START_DKK, buildOwnCard, loadArchive, loadImports, resetLabel, sanitizeCard, saveImports,
  seasonLabel, standings, type LeagueCard, type Standing,
} from '../lib/league';
import { formatPrice } from '../lib/format';
import type { Account } from '../lib/paper';
import Dialog from './Dialog';
import { cn } from '../utils/cn';

type Tab = 'liga' | 'historik' | 'konto';
interface Props {
  initialTab: Tab;
  user: User | null;
  season: string;
  rate: number;
  rateDate: string;
  account: Account;
  equityUsd: number;
  arbEquityUsd?: number;
  /** Andre deltageres liga-kort fra Firebase (live). */
  cloudCards: LeagueCard[];
  cloudState: CloudState;
  publishError: string | null;
  onAuth: (user: User) => void;
  onLogout: () => void;
  onClose: () => void;
}

const pct = (v: number) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), 2)}%`;
const dkk = (v: number) => `${formatPrice(v, 2)} kr.`;
const when = (ms: number) => new Date(ms).toLocaleString('da-DK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function AccountHub({ initialTab, user, season, rate, rateDate, account, equityUsd, arbEquityUsd = 0, cloudCards, cloudState, publishError, onAuth, onLogout, onClose }: Props) {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>(user ? initialTab : 'konto');
  const [imports, setImports] = useState<LeagueCard[]>(() => loadImports());
  const [cardMessage, setCardMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [selected, setSelected] = useState<Standing | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const ownCard = useMemo(
    () => (user ? buildOwnCard(user, season, account, equityUsd, rate) : null),
    [user, season, account, equityUsd, rate],
  );
  // Importerede kort og Firebase-kort smeltes sammen; skyen vinder ved dubletter,
  // så de automatisk delte kort altid er de nyeste.
  const mergedCards = useMemo(() => {
    const map = new Map<string, LeagueCard>();
    for (const card of imports) map.set(`${card.season}:${card.username.toLocaleLowerCase('da')}`, card);
    for (const card of cloudCards) map.set(`${card.season}:${card.username.toLocaleLowerCase('da')}`, card);
    return [...map.values()];
  }, [imports, cloudCards]);
  const rows = useMemo(() => standings(ownCard, mergedCards, season), [ownCard, mergedCards, season]);
  const archive = useMemo(() => (user ? loadArchive(user.id) : []), [user]);

  // Fælles feed af seneste afsluttede handler i sæsonen (dig og de andre).
  const feed = useMemo(() => {
    const items: { key: string; username: string; own: boolean; trade: LeagueCard['trades'][number] }[] = [];
    if (ownCard) {
      for (const t of ownCard.trades) items.push({ key: `me-${t.closedAt}-${t.symbol}`, username: ownCard.username, own: true, trade: t });
    }
    for (const card of mergedCards) {
      if (card.season !== season) continue;
      if (ownCard && card.username.toLocaleLowerCase('da') === ownCard.username.toLocaleLowerCase('da')) continue;
      card.trades.forEach((t, i) => items.push({ key: `${card.username}-${t.closedAt}-${t.symbol}-${i}`, username: card.username, own: false, trade: t }));
    }
    return items.sort((a, b) => b.trade.closedAt - a.trade.closedAt).slice(0, 30);
  }, [ownCard, mergedCards, season]);

  const submitAuth = async () => {
    setBusy(true);
    setAuthError('');
    const result = authMode === 'login' ? await authenticate(username, password) : await registerUser(username, password);
    setBusy(false);
    if (result.error || !result.user) {
      setAuthError(result.error ?? 'Kunne ikke logge ind.');
      return;
    }
    setPassword('');
    onAuth(result.user);
  };

  const exportCard = () => {
    if (!ownCard) return;
    const blob = new Blob([JSON.stringify(ownCard, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tradepulse-liga-${ownCard.username.replace(/[^\p{L}\p{N}_-]/gu, '_')}-${season}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setCardMessage({ text: 'Liga-kortet er hentet som JSON. Del det med de andre deltagere.', ok: true });
  };

  const importFile = async (file: File) => {
    if (file.size > 400_000) {
      setCardMessage({ text: 'Filen er for stor til at være et liga-kort.', ok: false });
      return;
    }
    try {
      const card = sanitizeCard(JSON.parse(await file.text()));
      if (!card) {
        setCardMessage({ text: 'Filen er ikke et gyldigt TradePulse-liga-kort.', ok: false });
        return;
      }
      if (user && card.username.toLocaleLowerCase('da') === user.username.toLocaleLowerCase('da')) {
        setCardMessage({ text: 'Det er dit eget kort. Eksportér og del det med de andre i stedet.', ok: false });
        return;
      }
      const next = [...imports.filter(c => !(c.username.toLocaleLowerCase('da') === card.username.toLocaleLowerCase('da') && c.season === card.season)), card];
      saveImports(next);
      setImports(next);
      setCardMessage({ text: card.season === season
        ? `${card.username} er nu med i stillingen for ${seasonLabel(season)}.`
        : `${card.username}s kort fra ${seasonLabel(card.season)} er gemt, men indgår ikke i denne måneds stilling.`, ok: true });
    } catch {
      setCardMessage({ text: 'Kunne ikke læse filen som JSON.', ok: false });
    }
  };

  if (!user) {
    return (
      <Dialog title="Konto & Liga" onClose={onClose}>
        <p className="explanation">
          Opret en lokal profil og deltag i månedens paper-konkurrence. Alle starter med {formatPrice(LEAGUE_START_DKK, 0)} kr. den 1. i hver måned.
        </p>
        <div className="seg two mb-4" role="group" aria-label="Login eller opret profil">
          <button type="button" className={cn(authMode === 'login' && 'is-active')} onClick={() => { setAuthMode('login'); setAuthError(''); }}>Log ind</button>
          <button type="button" className={cn(authMode === 'register' && 'is-active')} onClick={() => { setAuthMode('register'); setAuthError(''); }}>Opret profil</button>
        </div>
        <label className="field mb-3">
          <span className="field-label">Brugernavn</span>
          <input className="paper-input" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="F.eks. MikkelT" />
        </label>
        <label className="field mb-3">
          <span className="field-label">Kode {authMode === 'register' && <em>mindst 4 tegn</em>}</span>
          <input className="paper-input" type="password" autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} value={password}
            onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !busy) void submitAuth(); }} />
        </label>
        {authError && <p className="notice bad mb-3" role="alert">{authError}</p>}
        <button type="button" className="gold-action w-full" disabled={busy} onClick={() => void submitAuth()}>
          {busy ? 'Arbejder…' : authMode === 'login' ? 'Log ind' : 'Opret og log ind'}
        </button>
        <p className="pine-note mt-4">
          Profilen gemmes kun i denne browsers lager. Koden hashes lokalt med SHA-256 og en salt, men er ikke serverbeskyttet. Brug derfor ikke et kodeord, du bruger andre steder. Når du er logget ind, deles dine liga-trades automatisk med de andre deltagere via Firebase.
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog title="Konto & Liga" onClose={onClose} wide>
      <div className="hub-head">
        <span className="hub-avatar" style={{ background: user.color }}>{user.username.slice(0, 1).toUpperCase()}</span>
        <div>
          <strong>{user.username}</strong>
          <small>Lokal profil · oprettet {new Date(user.createdAt).toLocaleDateString('da-DK')}</small>
        </div>
        <div className="hub-tabs" role="tablist">
          {(['liga', 'historik', 'konto'] as const).map(t => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={cn(tab === t && 'is-active')}
              onClick={() => { setTab(t); setSelected(null); }}>{t === 'liga' ? 'Liga' : t === 'historik' ? 'Historik' : 'Konto'}</button>
          ))}
        </div>
        <button type="button" className="ghost-btn ml-auto" onClick={onLogout}><LogOut size={14} /> Log ud</button>
      </div>

      {tab === 'liga' && (
        <div>
          {selected ? (
            <CardDetails row={selected} onBack={() => setSelected(null)} />
          ) : (
            <>
              <div className="league-summary">
                <div>
                  <span>Sæson</span>
                  <strong>{seasonLabel(season)}</strong>
                  <small>Ny sæson og nyt udgangspunkt {resetLabel(season)} kl. 00.00 dansk tid</small>
                </div>
                <div>
                  <span>Din formue</span>
                  <strong>{ownCard ? dkk(ownCard.equityDkk) : '-'}</strong>
                  {arbEquityUsd > 0 && <small>Inkl. {dkk(arbEquityUsd * rate)} i FR Arbitrage-bot</small>}
                  <small>{ownCard ? `${pct(ownCard.roiPct)} fra ${formatPrice(LEAGUE_START_DKK, 0)} kr.` : ''}</small>
                </div>
                <div>
                  <span>Åbne positioner</span>
                  <strong>{account.positions.length}</strong>
                  <small>{account.trades.length} afsluttede handler</small>
                </div>
                <div>
                  <span>Valutakurs</span>
                  <strong>USD/DKK {formatPrice(rate, 4)}</strong>
                  <small>ECB via Frankfurter{rateDate ? `, ${rateDate}` : ''}</small>
                </div>
              </div>

              <p className="explanation league-explain">
                Alle starter med {formatPrice(LEAGUE_START_DKK, 0)} kr. i papirpenge den 1. i måneden. Formuen vises i danske kroner ved at omregne USDT-saldoen med månedens valutakurs. Kontoen nulstilles automatisk, når måneden skifter. Du handler under Paper trading: vælg Liga-kontoen. Øvekontoen med din egen startkapital er adskilt.
              </p>

              <div className={cn('cloud-bar', cloudState.status === 'error' && 'is-error', cloudState.status === 'ok' && 'is-ok')}>
                <span className="cloud-dot" aria-hidden="true" />
                <span>
                  {cloudState.status === 'ok' && 'Firebase forbundet · dine liga-trades deles automatisk og opdateres live hos de andre.'}
                  {cloudState.status === 'syncing' && 'Forbinder til Firebase …'}
                  {cloudState.status === 'error' && cloudState.message}
                  {cloudState.status === 'idle' && 'Ikke forbundet. Log ind for at dele dine liga-trades med de andre.'}
                </span>
              </div>
              {publishError && <p className="notice bad mb-3" role="alert">Dine trades kunne ikke deles: {publishError}</p>}

              <div className="flex flex-wrap items-center gap-2 py-3">
                <button type="button" className="gold-action" onClick={exportCard}><Download size={14} /> Eksportér dit liga-kort</button>
                <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}><Upload size={14} /> Importér liga-kort</button>
                <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Importér liga-kort"
                  onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
                <span className="text-[11.5px] text-muted">Kortet indeholder dine åbne positioner og handler. Del det, så andre kan se din historik.</span>
              </div>
              {cardMessage && <p className={cn('notice mb-3', cardMessage.ok ? 'ok' : 'bad')}>{cardMessage.text}</p>}

              <div className="league-table" role="table" aria-label="Stilling for denne måned">
                <div className="league-row head" role="row">
                  <span>#</span><span>Deltager</span><span>Formue</span><span>Afkast</span><span className="hidden sm:block">Handler</span><span className="hidden sm:block">Gevinst</span><span />
                </div>
                {rows.map((row, i) => (
                  <div key={`${row.username}-${row.own}`} className={cn('league-row', row.own && 'is-me')} role="row">
                    <span className="rank">{i + 1}</span>
                    <span className="name"><b>{row.username}</b>{row.own && <em>Dig</em>}</span>
                    <span>{dkk(row.equityDkk)}</span>
                    <span className={row.roiPct >= 0 ? 'text-positive' : 'text-negative'}>{pct(row.roiPct)}</span>
                    <span className="hidden sm:block">{row.tradeCount}</span>
                    <span className="hidden sm:block">{row.tradeCount ? `${row.winRate.toFixed(0)}%` : '-'}</span>
                    <span><button type="button" className="ghost-btn" onClick={() => setSelected(row)}>Se handler</button></span>
                  </div>
                ))}
              </div>
              {rows.length === 1 && (
                <p className="notice warn mt-3">Ingen andre deltagere endnu. Når de andre er logget ind, kommer deres handler og formue hertil automatisk via Firebase. Du kan stadig udveksle liga-kort manuelt som før.</p>
              )}

              <h3 className="mb-2 mt-5 text-sm font-semibold">Delte handler · seneste først</h3>
              {feed.length === 0 ? (
                <p className="journal-empty">Ingen afsluttede handler i {seasonLabel(season)} endnu. Dine egne lukkede handler lander her med det samme, og de andres følger med, når de handler.</p>
              ) : (
                <div className="detail-table card-table feed-table" role="table" aria-label="Seneste delte handler">
                  <div className="card-row head" role="row"><span>Lukket</span><span>Deltager</span><span>Marked</span><span>Retning</span><span>Indgang → ud</span><span>Resultat</span></div>
                  {feed.map(item => (
                    <div className="card-row" key={item.key} role="row">
                      <span>{when(item.trade.closedAt)}</span>
                      <span><b>{item.username}</b>{item.own && <em> Dig</em>}</span>
                      <span>{item.trade.symbol}</span>
                      <span><em className={item.trade.side === 'long' ? 'is-long' : 'is-short'}>{item.trade.side === 'long' ? 'Long' : 'Short'} {item.trade.leverage}x</em></span>
                      <span>{formatPrice(item.trade.entry, 4)} → {formatPrice(item.trade.exit, 4)}</span>
                      <span className={item.trade.netPnl >= 0 ? 'text-positive' : 'text-negative'}>{pct(item.trade.roi)}</span>
                    </div>
                  ))}
                </div>
              )}
              <p className="pine-note mt-3">
                Listen og stillingen opdateres løbende fra Firebase, så I kan se hinandens handler uden at udveksle filer. Dine egne tal kommer direkte fra ligakontoen; andres tal er stadig selvrapporterede, og din browser kan ikke kontrollere dem.
              </p>
            </>
          )}
        </div>
      )}

      {tab === 'historik' && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Dine tidligere sæsoner</h3>
          {archive.length === 0 && <p className="journal-empty">Ingen afsluttede sæsoner endnu. Når måneden skifter, gemmes din slutformue her.</p>}
          {archive.length > 0 && (
            <div className="league-table" role="table" aria-label="Tidligere sæsoner">
              <div className="league-row head" role="row"><span>Sæson</span><span>Start</span><span>Slutformue</span><span>Afkast</span><span>Handler</span><span /></div>
              {[...archive].reverse().map(a => (
                <div key={a.season} className="league-row" role="row">
                  <span><b>{seasonLabel(a.season)}</b></span>
                  <span>{dkk(a.startDkk)}</span>
                  <span>{dkk(a.endDkk)}</span>
                  <span className={a.roiPct >= 0 ? 'text-positive' : 'text-negative'}>{pct(a.roiPct)}</span>
                  <span>{a.trades}</span><span />
                </div>
              ))}
            </div>
          )}
          <p className="pine-note mt-3">Arkiverede tal er den realiserede saldo ved månedsskiftet. Positioner, der stadig var åbne, indgår ikke i den afsluttede saldo.</p>
          <h3 className="mb-2 mt-5 text-sm font-semibold">Importerede kort</h3>
          {imports.length === 0 && <p className="journal-empty">Ingen importerede kort.</p>}
          {imports.length > 0 && (
            <ul className="pine-list">
              {imports.map(c => {
                const row: Standing = { username: c.username, equityDkk: c.equityDkk, roiPct: c.roiPct, tradeCount: c.tradeCount, winRate: c.winRate, own: false, card: c };
                return (
                  <li key={`${c.username}-${c.season}`}>
                    <span><b>{c.username}</b> · {seasonLabel(c.season)} · {dkk(c.equityDkk)} · <span className={c.roiPct >= 0 ? 'text-positive' : 'text-negative'}>{pct(c.roiPct)}</span></span>
                    <button type="button" className="ghost-btn" onClick={() => setSelected(row)}>Se handler</button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {tab === 'konto' && (
        <div className="grid gap-4">
          <div className="list-card">
            <strong className="text-[13px]">Lokal profil</strong>
            <p className="explanation mb-0">
              Brugernavn: <b>{user.username}</b>. Kontoen ligger i denne browsers lager. Koden er hashet med SHA-256 og en tilfældig salt, men kan ikke beskytte mod nogen, der har adgang til din browser. Brug ikke et kodenord, du bruger andre steder. Log ud for at skifte bruger.
            </p>
            <button type="button" className="ghost-btn w-fit" onClick={onLogout}><LogOut size={14} /> Log ud</button>
          </div>
          <div className="list-card">
            <strong className="text-[13px]">Sådan fungerer ligaen</strong>
            <ul className="hub-list">
              <li>Den 1. i hver måned (dansk tid) starter en ny sæson med {formatPrice(LEAGUE_START_DKK, 0)} kr. i papirpenge.</li>
              <li>Du handler krypto, aktier og valuta under Paper trading. Vælg Liga-kontoen i panelet. Øvekontoen er din egen og røres ikke.</li>
              <li>Formuen omregnes fra USDT til DKK med USD/DKK-kursen fra ECB. Ved månedsskiftet gemmes slutformuen i Historik.</li>
              <li>Når du er logget ind, publiceres dit liga-kort til Firebase, så de andre automatisk ser din formue, dine åbne positioner og dine handler – og omvendt. Ingen filudveksling nødvendig.</li>
              <li>Vil du ikke dele, kan du stadig eksportere dit kort som JSON og importere de andres her. Tallene i både delte og importerede kort er selvrapporterede.</li>
              <li>Åbne positioner ved månedsskiftet lukkes ikke automatisk i ligasammenhæng; den arkiverede saldo er den realiserede saldo.</li>
            </ul>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function CardDetails({ row, onBack }: { row: Standing; onBack: () => void }) {
  const card = row.card;
  return (
    <div>
      <button type="button" className="ghost-btn mb-3" onClick={onBack}>← Tilbage til stillingen</button>
      <div className="league-summary">
        <div><span>Deltager</span><strong>{card.username}</strong><small>{row.own ? 'Din ligakonto' : 'Importeret kort, selvrapporteret'}</small></div>
        <div><span>Formue</span><strong>{dkk(card.equityDkk)}</strong><small>{pct(card.roiPct)} siden start</small></div>
        <div><span>Handler</span><strong>{card.tradeCount}</strong><small>{card.tradeCount ? `${card.winRate.toFixed(0)}% i gevinst` : 'Ingen endnu'}</small></div>
        <div><span>Sidst opdateret</span><strong>{new Date(card.exportedAt).toLocaleDateString('da-DK')}</strong><small>Sæson {seasonLabel(card.season)}</small></div>
      </div>
      <h3 className="mb-2 mt-4 text-sm font-semibold">Åbne positioner ({card.openPositions.length})</h3>
      {card.openPositions.length === 0 ? <p className="journal-empty">Ingen åbne positioner på kortet.</p> : (
        <div className="detail-table card-table">
          <div className="card-row head"><span>Marked</span><span>Retning</span><span>Indgang</span><span>Margin</span><span>Åbnet</span></div>
          {card.openPositions.map((p, i) => (
            <div className="card-row" key={`${p.symbol}-${i}`}>
              <span><b>{p.symbol}</b></span>
              <span><em className={p.side === 'long' ? 'is-long' : 'is-short'}>{p.side === 'long' ? 'Long' : 'Short'} {p.leverage}x</em></span>
              <span>{formatPrice(p.entry, 4)}</span><span>{formatPrice(p.margin, 2)}</span><span>{when(p.openedAt)}</span>
            </div>
          ))}
        </div>
      )}
      <h3 className="mb-2 mt-5 text-sm font-semibold">Handelshistorik ({card.trades.length})</h3>
      {card.trades.length === 0 ? <p className="journal-empty">Ingen afsluttede handler på kortet.</p> : (
        <div className="detail-table card-table">
          <div className="card-row head"><span>Lukket</span><span>Marked</span><span>Retning</span><span>Indgang → ud</span><span>Resultat</span></div>
          {[...card.trades].sort((a, b) => b.closedAt - a.closedAt).map((t, i) => (
            <div className="card-row" key={`${t.symbol}-${t.closedAt}-${i}`}>
              <span>{when(t.closedAt)}</span>
              <span><b>{t.symbol}</b></span>
              <span><em className={t.side === 'long' ? 'is-long' : 'is-short'}>{t.side === 'long' ? 'Long' : 'Short'} {t.leverage}x</em></span>
              <span>{formatPrice(t.entry, 4)} → {formatPrice(t.exit, 4)}</span>
              <span className={t.netPnl >= 0 ? 'text-positive' : 'text-negative'}>{pct(t.roi)} · {t.netPnl >= 0 ? '+' : '−'}{formatPrice(Math.abs(t.netPnl), 2)}</span>
            </div>
          ))}
        </div>
      )}
      <p className="pine-note mt-3">Værdier og resultater stammer fra den eksporterede fil. {row.own ? 'Tallene kommer fra din lokale ligakonto.' : 'TradePulse kan ikke verificere andre deltageres tal.'} Visse detaljer som exit-årsag er udeladt fra kortet.</p>
    </div>
  );
}
