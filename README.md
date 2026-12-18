# TradePulse

Personlig markedsterminal. Aster DEX er primærkilde for krypto og tokeniserede aktiver og for al handel i papir. Aktier og valuta kommer fra TradingView Scanner. Appen sender aldrig rigtige ordrer.

## Kør lokalt

```sh
npm install
npm run dev
```

Udviklingskommandoen starter Vite og det lokale Telegram-API på port 8787. Telegram vises som ikke konfigureret, indtil servermiljøet er sat op; almindelig chart- og paper-funktionalitet virker stadig. `npm run dev:web` starter kun frontend. `npx tsc --noEmit` tjekker typerne. `npx tsx --test tests/*.test.ts` kører beregnings- og integrationstests, og `npm run build` genererer `dist/index.html`.

Datagrundlaget ligger i `src/data/`:

- `npx tsx scripts/snapshot.ts` opdaterer Aster-kurser, funding, Fear & Greed, CoinGecko-ranglisten og ETF-rapporterne.
- `node scripts/make-markets.mjs` opdaterer kataloget med aktier og valuta samt dagskurser fra TradingView Scanner og Yahoo Finance.

Appen henter selv aktuelle data ved åbning. Hvis en kilde er utilgængelig, er gemte data kun til visning, aldrig grundlag for nye signaler eller handler.

## Markeder uden dubletter

Aster bidrager med perpetuals og spot (krypto og tokeniserede aktier). Hertil kommer eksterne aktier fra USA, Tyskland, Frankrig, Holland, Sverige, Danmark, Norge og Finland samt valutapar mod USD. Valutakurser og aktier i fremmed valuta omregnes til USD; USD/DKK hentes fra ECB via Frankfurter.

Hvert aktiv har en fælles nøgle (f.eks. `stock:NOVO-B` eller `crypto:BTC`). Watchlist og markedsmenuen viser som standard kun den notering af aktivet, der har størst 24-timers omsætning. Under markedsmenuen kan alle noteringer vises, tydeligt markeret som dubletter. Når man søger efter et aktiv, finder søgningen også dubletter, så den mest likvide altid kan vælges.

Aktier og valuta har dagskurser i det medfølgende datasæt (kun 1d og 1w i grafen); seneste kurs opdateres live fra TradingView Scanner cirka hvert ottende sekund og kan være forsinket. Der er ingen historisk intradagdata for disse markeder, og heatmap (likvidationer) og funding er kun tilgængelige for Aster-futures.

## Watchlist: favoritter og grupper

Favoritter følger nu din egen rækkefølge: under **Favoritter** med sorteringen **Senest opdateret** kan rækker trækkes op og ned med håndtaget til venstre. Stjernen føjer stadig til favoritter, men rykker ikke på rækkefølgen.

I filter-popoveren kan du oprette egne **grupper** med navn og farve og tildele markeder til dem via prikken i hver række. En valgt gruppe filtrerer listen, og gruppens farve vises som kant på rækken. Grupperne gemmes lokalt i browseren sammen med tildelingerne.

## Paper trading

Knappen **Paper trading** åbner et panel til højre. Øvekontoen har sin egen startkapital og sine egne gebyrer. For krypto og tokeniserede aktiver fyldes markedsordrer mod Asters ordrebog niveau for niveau med slippage. For eksterne aktier og valuta bruges den aktuelle bid/ask med et lille spreadtillæg, da der ikke findes en Aster-ordrebog.

Limitordrer reserverer margin og fyldes, når kursen passerer prisen. Stop-loss, take-profit og likvidering følger bid/ask og markpris, og funding betales på afregningstidspunkterne. Gearing kan vælges op til 100x for Aster-futures. Likvideringsprisen beregnes isoleret ud fra markedets vedligeholdelsesmargin. Den maksimale gearing pr. marked kan ikke læses offentligt, så en ordre, der ville blive likvideret ved åbning, afvises.

Gebyrer, funding og simulerede fyldninger er en tilnærmelse og ikke en garanti for faktiske resultater.

## Telegram-notifikationer

Under **Alarmer** kan man oprette et personligt forbindelseslink til [Dkview_bot](https://t.me/dkwiew_bot). Åbn linket, tryk **Start** i Telegram, og vend tilbage til TradePulse; forbindelsesstatus opdateres automatisk. Når en prisalarm udløses, sender TradePulse en Telegram-besked til den tilknyttede private chat. Forbindelsen kan afbrydes fra Alarmer eller med `/stop` i botten.

Telegram-botten kræver et server-API. Bot-token må kun ligge som servermiljøvariabel — aldrig i `VITE_*`, browserkode, HTML eller Git. Konfigurér den Node-proces, der kører `server/telegram.mjs`, med:

- `TELEGRAM_BOT_TOKEN` — bot-token som serverhemmelighed.
- `TELEGRAM_BOT_USERNAME=dkwiew_bot`.
- `TELEGRAM_WEBHOOK_URL=https://<dit-domæne>/api/telegram/webhook` — offentlig HTTPS-adresse, der routes til API-serveren.
- `TELEGRAM_WEBHOOK_SECRET` — en separat tilfældig webhook-hemmelighed på 16–256 tegn (`A-Z`, `a-z`, `0-9`, `_` eller `-`), som Telegram bruger til at godkende webhook-kald.
- Valgfrit: `TELEGRAM_API_HOST` (standard `127.0.0.1`), `TELEGRAM_API_PORT` (standard `8787`) og `TELEGRAM_STORE_PATH` (standard `.data/telegram-links.json`). Sørg for vedvarende lagring af `.data/` i produktion, hvis Telegram-forbindelser skal overleve genstart.

Serveren sætter webhook op ved opstart. I produktion skal webhosten route `/api/telegram/*` til Node-serveren; `vite.config.ts` indeholder kun udviklingsproxyen. Forbindelseskoder udløber efter 10 minutter og bruges én gang. `/api/telegram/notify` tager kun client-ID og alarmdata og slår den tilknyttede chat op på serveren; chat-ID og bot-token sendes aldrig til browseren.

Prisalarmer overvåges af den åbne TradePulse-session mod de live-kurser, browseren modtager. Hvis siden er lukket, overvåges priserne ikke på serveren, så der udløses ingen nye Telegram-alarmer. Webappen udsender ikke iPhone-push-notifikationer; når en alarm udløses i en aktiv session, kan Telegram levere beskeden som telefonnotifikation.

Hvis et bot-token nogensinde er blevet delt offentligt eller i en samtale, så tilbagekald det via BotFather og konfigurér et nyt token udelukkende i serverens hemmelighedslager.

## Konto og månedsliga

Under **Log ind** oprettes en lokal profil med brugernavn og kode. Koden hashes med SHA-256 og en tilfældig salt, men alt ligger i browserens lager. Det er ikke servergodkendelse, og koden bør ikke være et kodeord, man bruger andre steder.

En ny sæson starter den 1. i hver måned efter dansk tid. Hver sæson har 100.000 kr. i papirpenge, som omregnes til USD med USD/DKK-kursen. Under Paper trading vælges Liga-kontoen; øvekontoen er adskilt. Ved månedsskiftet arkiveres den realiserede saldo under Historik, og en ny ligakonto oprettes automatisk.

Når du er logget ind, publiceres dit liga-kort automatisk til Firebase (se nedenfor), så de andre deltagere ser din formue, dine åbne positioner og dine handler live — og omvendt. Kortet kan stadig eksporteres som JSON og importeres manuelt, hvis man ikke vil eller kan bruge Firebase. Importerede og delte tal er selvrapporterede og kan ikke kontrolleres af browseren. Åbne positioner indgår ikke i den arkiverede slutformue ved månedsskiftet.

## Handler på grafen

Dine egne handler vises som pile på grafen for det marked, du ser:

- **Long-indgang**: grøn pil **under** indgangsprisen.
- **Short-indgang**: rød pil **over** indgangsprisen.
- **Lukning**: en mindre hul pil på den modsatte side, grøn ved gevinst og rød ved tab.

Pilene gælder både åbne positioner og afsluttede handler i den aktive konto (Liga-kontoen, når du handler i ligaen). Knapen **Handler** i chartværktøjsbjælken skruer visningen til og fra, og indstillingen huskes.

## Firebase-deling af liga-trades

`src/lib/firebase.ts` indeholder web-konfigurationen for projektet `tradingpulse-ffdf3`, og `src/lib/cloud.ts` læser og skriver liga-kort i **Cloud Firestore**:

- Dit kort skrives til dokumentet `leagueCards/{sæson}:{bruger-id}` med `season`, `username`, formue, åbne positioner og de seneste 200 handler. Det publiceres ca. 1,2 s efter en ny handel/lukning og ellers hvert minut (formue).
- Alle abonnerer med en forespørgsel på `season`, så stilling og handelsliste i **Konto & Liga** opdateres live. Feltet `updatedAt` bruges ikke til forespørgslen, så der kræves ingen sammensat index.
- Kort valideres med `sanitizeCard` før visning; ukendte og ugyldige felter kasseres.
- Chatten bruger kollektionen `chatMessages` (se **Fælles chat** nedenfor); hvert dokument valideres med `sanitizeMessage` før visning — tekst, vedhæftet tekstfil og PnL-kort renses, og tomme beskeder kasseres.

Firestore skal tillade læsning og skrivning af `leagueCards`. Medlemmernes egne dokumenter skrives uden login, så reglerne skal være åbne for denne samling, f.eks.:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /leagueCards/{doc} {
      allow read, write: if true;
    }
    match /chatMessages/{doc} {
      allow read, write: if true;
    }
  }
}
```

Dataene er selvrapporterede papirhandler — åbne regler er acceptable her, men de må ikke udvides til andre samlinger. Chatten styres af en lokal profil i appen (der er ikke nogen Firebase Auth-session), så `chatMessages` tillægges samme åbne regler; beskederne er selvrapporterede og renses med `sanitizeMessage` før visning. Kommer Firebase Auth på, kan reglen strammes til `allow read, write: if request.auth != null;`. Fejler reglerne eller netværket, vises en fejlbesked i Liga-fanen, og appen fortsætter med lokal lagring og manuel kortudveksling.

## Indikatorer og Pine Script

Under **Indikatorer** vælges Bollinger Bands, VWAP, Supertrend og Volumenprofil på hovedgrafen samt RSI, MACD, Stokastisk, Market Cipher B og Taker-volumen i egne paner. Market Cipher B er en tilnærmelse med WaveTrend og MFI, fordi den originale formel er proprietær.

Pine Script-fanen accepterer en delmængde af Pine v5:

- Understøttet: globale linjer med `=`, `:=` og `var`, ternær `?:`, historik `[n]`, `ta.sma/ema/wma/rsi/stdev/atr/highest/lowest/change/crossover/crossunder`, `math.*`, `nz`, `na`, `plot`, `hline`, `input.*` og `color.*`, samt `strategy.entry/close/exit` med `when`, `stop` og `limit`.
- Ikke understøttet: `if`, `for`, `while`, egne funktioner, arrays, matrices, objekter, tuples, `request.security` og avancerede `ta.*`-funktioner. Fejl vises med linjenummer.

Indikatorer tegnes på grafen. Strategier backtestes på de viste candles med én position ad gangen, indgange ved næste bars åbning og stop/limit på barrens high/low. Resultatet er uden gebyrer, funding og slippage. Egne scripts gemmes i browseren.

## Heatmap og højrekliksmenu

**Heatmap** på futures viser udelukkende estimerede likvidationszoner (ingen ordrebog), kalibreret mod live Open Interest. Aktive zoner tegnes i cyan/grøn/gul, mens zoner som prisen allerede har ramt til venstre på grafen tegnes i rød, så tabte positioner er lette at skelne.

**Højreklik på grafen** åbner en genvejsmenu i TradingView-stil med hurtig paper-handel (limit ved klikket pris eller marked), SL/TP for åben position, prisalarm, vandret linje, kopiér pris, håndtering/rydning af tegninger, nulstilling af grafvisning, start af Replay fra det klikkede sted samt skift af volumen, heatmap, indikatorer og fokusvisning.

## Replay

Knappen **Replay** i værktøjslinjen under grafen sætter grafen i historisk afspilningstilstand. Replay henter først op til 12.000 barer af den valgte timeframe fra Aster og viser hele den hentede historik. I vælgetilstanden kan du trykke **Hent ældre historik** for at hente endnu ældre barer bagud i tid, så dybden ikke er begrænset til de første 12.000. Knappen bliver ved med at hente, indtil Aster ikke har mere historik for markedet. Herefter vælger du startpunkt ved at **klikke på en lysestage i grafen**: alt til højre for den skjules, og afspilningen står klar ved det valgte punkt. Du kan rulle og zoome i historikken, før du klikker. Med skyderen kan du spole frem og tilbage, og du kan vælge hastighederne 0,5x, 1x, 2x, 5x, 10x, 25x og 50x. Der er også knapper til at gå én bar frem eller tilbage, til ældste/nyeste bar, til at skifte startpunkt og til at afslutte replay. Tastatur: mellemrum afspiller/pauser, piletaster går én bar, og Esc afslutter replay (eller annullerer vælgetilstanden). Du kan også trykke **Skift start** for at vælge et nyt startpunkt på grafen.

I replay vises kun de barer, der er afspillet indtil nu. Indikatorer, tegninger, Pine-indikatorer og Pine-strategier regnes på det afspillede udsnit. Når du kører en strategi i Pine-fanen under replay, er resultatet derfor kun baseret på historikken indtil den aktuelle replay-position. Replay bruger ikke de almindelige live-opdateringer eller heatmap; afslut replay for at vende tilbage til live-kurser.

Aktier og valuta bruger det medfølgende datasæt med dagskurser og kan derfor kun afspilles tilbage til det tidspunkt, datasættet dækker (knap et halvt år).

## Pine-bot på paper-kontoen

Kør en strategi i Pine-fanen og tryk **Start Pine-bot**. Vælg margin, gearing (for futures) og **konto** i boksen "Konto": når du er logget ind, kan du vælge mellem **Øvekontoen** og **Liga-kontoen**; ellers tilbydes øvekontoen. Kontovalget er uafhængigt af, hvilken konto journalen viser, og botten bliver på den valgte konto, også hvis du skifter visning i Paper trading. Fra det øjeblik, botten startes, handler den på den valgte konto ud fra strategiens signaler på lukkede barer.

- Botten starter fra nu: en historisk position i strategien åbnes til den aktuelle markedskurs, og historiske handler bruges kun til at kende strategiens tilstand.
- Når strategien vender eller lukker, lukker botten sin position og åbner eventuelt en ny i den anden retning. Stop og limit fra `strategy.exit` lægges på positionen og håndteres af paper-motoren.
- Botten handler kun, mens appen er åben, og kun når grafen viser det marked og den timeframe, den blev startet på. Under replay eller når du kigger på et andet marked, sættes den på pause. Den fortsætter automatisk, når du er tilbage.
- Kun én Pine-bot kan køre ad gangen. Den ligger i browserens lager, så den og dens åbne positioner overlever en genindlæsning. **Stop bot og luk position** lukker botten og dens positioner til markedskurs og beholder dem som afsluttede handler.
- Bot-positioner er markeret med et bot-navn i journalen og på PnL-kortene.

Botten er beregnet til paper-handel. Der sendes aldrig ordrer til en rigtig børs.

## PnL-kort

Knappen **PnL-kort** i journalen åbner en oversigt med et kort for hver åben position og hver afsluttet handel. Kortene har en illustration (tyr for longs, bjørn for shorts) og viser afkast på margin, PnL i USD, ind- og udgangskurs, gebyrer, funding, varighed og for åbne positioner også likvideringsafstand. Farverne på kortrammen følger long/short og gevinst/tab. Illustrationerne er dekorative og genereret til formålet.

## Fælles chat

Knappen **Chat** i topbaren åbner den fælles chat for logget-ind brugere; uden profil vises en log-ind-knap. I chatten kan man:

- skrive beskeder (Enter sender, Shift+Enter giver nyt linje),
- vedhæfte et **PnL-kort** fra øve- eller ligakontoen (åbne positioner og seneste lukkede handler) med side, gearing, indgang, PnL og afkast,
- vedhæfte en **tekstfil** (`.pine`, `.txt`, `.md`, maks 200 KB) eller trykke **Mit script** for at vedhæfte det Pine-script, der er gemt i browseren.

Chatten abonnerer live på de seneste 100 beskeder i Firestore-samlingen `chatMessages` og viser beskederne ældst øverst. Filer kan læses i chatten og hentes lokalt. Se reglerne under **Firebase-deling af liga-trades**.

## Bundpanelet

Under grafen er der seks faner: **Handel & historik** (standard), **Marked**, **Pine Script**, **Funding rates**, **FR Arbitrage** og **Arb-bot**. Fanen huskes i browseren.

**Marked** skifter mellem **Krypto** og **Aktier**. Krypto viser Fear & Greed (Alternative.me), Bitcoin ETF-flow og funding-sammenligning. Aktier viser CNN Fear & Greed-indeks med historik og forrige 1 dage/7 dage/1 måned/1 år, samt et levende gældsur med samme tal som usdebtclock.org: total gæld, pr. borger, pr. skatteyder, befolkning, stigning pr. dag og pr. sekund. Gældsuret bygges på US Treasuries officielle "Debt to the Penny"-serie (den samme kilde, som usdebtclock.org spejler) og tæller videre mellem de daglige opdateringer ud fra seneste kendte døgnstigning. CNN hentes fra graphdata-feedet med 15 min. cache og fallback til et dagligt snapshot.

I **Funding rates**-oversigten viser hver rate ved hover, hvem der betaler hvem (f.eks. "lang betaler kort"), og hvad den akkumulerede bliver over næste afregning, 1 dag, 1 uge, 1 måned og 1 år ved nuværende APR. Det samme gælder funding-raten i topbjælken.

## Kilder

- [Aster DEX](https://www.asterdex.com/) for kurser, ordrebog, funding og åbne positioner.
- [TradingView Scanner](https://www.tradingview.com/) for aktie- og valutakurser. Dagskurser er indsamlet via Yahoo Finance og TradingView.
- [Alternative.me](https://alternative.me/crypto/fear-and-greed-index/) for Fear & Greed.
- [The Commoner Bitcoin ETF Tracker by TFTC](https://www.tftc.io/bitcoin-etf-flows) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Data provided by SoSoValue. ETF-tal rapporteres pr. amerikansk handelsdag; ind- og udstrømning summerer positive og negative dagsflow pr. fond. Manglende tal vises som streg.
- [CoinGecko](https://www.coingecko.com/) for markedsværdirangering og tokenbilleder.
- [Frankfurter](https://frankfurter.dev/) (ECB) for USD/DKK.
- [CNN Fear & Greed](https://www.cnn.com/markets/fear-and-greed) for aktie-indekset, hentet fra CNNs graphdata-feed (15 min. cache; fallback er et dagligt snapshot fra GitHub).
- [US Treasury Fiscal Data — Debt to the Penny](https://fiscaldata.treasury.gov/datasets/debt-to-the-penny/) for gældsuret. [usdebtclock.org](https://usdebtclock.org/) er spejlkilde for ankre (befolkning og skatteydere) og metode, men hentes ikke af appen.
- Tokenikoner fra Cryptocurrency Icons (CC0).

TradingView Lightweight Charts™. Copyright (c) 2025 [TradingView, Inc.](https://www.tradingview.com/).
