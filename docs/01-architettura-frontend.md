# Architettura del frontend

## Stack

- **Angular 22** (standalone, zoneless, signals; style guide 2025: `home-page.ts` / `HomePage`).
- **SCSS** con design token Material 3 Expressive come CSS custom properties (`src/styles.scss`).
- Nessuna libreria UI o di grafici: componenti e grafici SVG scritti a mano.
- Font: Roboto Flex; icone: Material Symbols Rounded (Google Fonts).
- Locale `it-IT`; formattazione numeri italiana custom (`€ 12.480`, `37,1%`, `−2,4 pt` con U+2212).
- **Dati dal backend**: ogni schermata legge e scrive tramite l'API REST `/api/v1` del backend Rust/Axum
  ([06-architettura-backend.md](06-architettura-backend.md)). `HttpClient` con `withFetch()` e due interceptor:
  `offlineInterceptor` (esterno) e `authInterceptor`.
- **PWA**: installabile, con service worker Angular (`@angular/service-worker`) che non mette mai in cache le API;
  offline l'app si consulta in sola lettura da una cache cifrata in IndexedDB (vedi [Uso offline](#uso-offline)).

## Avvio

```bash
npm install
npm start            # http://localhost:4200, /api inoltrato al backend su :8080 (proxy.conf.json)
npm run build        # build di produzione in dist/money-you
```

Per lo sviluppo serve il backend acceso (`cargo run -p api` in `backend/`, con PostgreSQL: vedi `backend/README.md`)
oppure lo stack Docker completo (`docker compose up --build`, vedi [07-deploy.md](07-deploy.md)). Con `SEED_DEMO=true`
il backend carica la famiglia demo dei mockup; la pagina di accesso propone le credenziali demo.

Pagine utili in sviluppo: `/screens` (indice delle schermate), `/ui` (catalogo dei componenti condivisi).
Il service worker è attivo solo nella build di produzione (`isDevMode()` lo spegne con `npm start`).

## Struttura

```
src/
├── styles.scss                     token (colori, forme, spaziature, motion) + classi tipografiche
└── app/
    ├── app.ts / app.html           shell: cornice telefono (max 430px) + barra di navigazione
    ├── app.config.ts               HttpClient + authInterceptor, restore della sessione, router, service worker
    ├── app.routes.ts               route generate da SCREENS, con authGuard / guestGuard
    ├── core/
    │   ├── api/                    ApiClient, api(), ApiError + errorMessage(), modelli condivisi (models.ts)
    │   ├── auth/                   SessionService, authInterceptor, guardie, tokenStorage
    │   ├── data/                   store condivisi sull'API: HouseholdStore, PortfolioStore (+ portfolio.models.ts)
    │   ├── pwa/app-updates.ts      aggiornamento della PWA installata
    │   ├── navigation/screens.ts   registro delle schermate (codice mockup, path, nav, tab, lazy load)
    │   ├── navigation/screen-index indice /screens
    │   └── models/finance.ts       tipi di vista condivisi (Account, Person, AssetCategory…)
    ├── shared/
    │   ├── ui/                     ~40 componenti layout e controlli (mu-card, mu-list, mu-button…) + StrongAuthSheet
    │   ├── charts/                 16 grafici/progressi SVG (mu-donut-chart, mu-line-chart…)
    │   ├── format/                 funzioni e pipe euro / pct / pts / num
    │   ├── docs/                   documentazione API dei componenti (layout, controls, charts)
    │   └── showcase/               catalogo vivo /ui
    └── features/<area>/
        ├── pages/<nome>-page/      una cartella per schermata (ts + html + scss)
        ├── components/             componenti locali dell'area
        └── data/                   servizio API dell'area (*-api.ts), DTO (*.dto.ts), mapper DTO → vista, calcoli locali
```

Aree: `onboarding`, `settings`, `home`, `insights`, `positions`, `plans`, `budget`, `goals`, `agent`, `accounts`.

## Routing e shell

- `SCREENS` (`core/navigation/screens.ts`) è la fonte unica: per ogni schermata ha codice mockup, titolo, path,
  `nav` (mostra la barra in basso), `tab` attiva, e `load()` lazy. Oltre alle 57 schermate dei mockup ci sono quattro
  schermate di accesso nuove: 1.4a Crea account (`/register`), 1.4b Password dimenticata (`/forgot-password`),
  1.4c Nuova password (`/reset-password`), 1.4d Conferma email (`/verify-email`).
- `app.routes.ts` genera una route per schermata con `data: { code, nav, tab }` e la guardia giusta
  (vedi [Guardie](#guardie)); `''` → `/home`, `**` → `/home`.
- La shell legge `data.nav/tab` della route attiva e mostra `mu-navigation-bar` (Home, Posizioni, Piani, Obiettivi,
  Agente).
- `NavigationHistory` (`core/navigation/navigation-history.ts`) registra le navigazioni dell'app: la freccia indietro
  torna nella cronologia o ripiega su `backLink` sostituendo la voce, i form finiti escono con `finish(url)`, le tab non
  si accumulano. Regole in [02-mappa-navigazione.md](02-mappa-navigazione.md#indietro-e-cronologia).
- Router con `withComponentInputBinding()` (i parametri `:id` arrivano come `input()`), view transitions,
  scroll in cima a ogni navigazione.
- Layout per classe di finestra M3 (`app.ts`, `app.scss`): sotto 600px la colonna da telefono con la barra in basso;
  600–839px una colonna singola più larga (720px) con la stessa barra; da 840px una **navigation rail** a sinistra
  (le stesse cinque destinazioni, visibile su tutte le schermate dell'app, non solo sulle radici di tab) e il contenuto
  centrato fino a 840px; da 1000px la Home va su due colonne. Accesso e onboarding restano una colonna da telefono a
  ogni larghezza. La larghezza sta in `--mu-frame-width` su `.frame`, quindi FAB, bottom sheet e snackbar (che sono
  dentro la cornice) restano allineati alla colonna; da 840px `--mu-nav-height` vale 0.

## Flusso dei dati

```mermaid
flowchart LR
  C["Pagina<br/>(signal, computed)"] --> F["Servizio dell'area<br/>features/&lt;area&gt;/data/*-api.ts"]
  C --> S["Store condivisi<br/>HouseholdStore, PortfolioStore"]
  F -->|letture reattive| R["httpResource(() => api(...))"]
  F -->|comandi| A["ApiClient<br/>get/post/put/patch/delete → Promise"]
  S --> R
  R --> I["authInterceptor<br/>Bearer + refresh su 401"]
  A --> I
  I --> B["Backend /api/v1<br/>(proxy in sviluppo, nginx in produzione)"]
```

1. **La pagina** inietta il servizio della sua area (`HomeApi`, `PlansApi`, `BudgetApi`…) e/o gli store condivisi,
   e costruisce la vista con `computed()`. Lo stato puramente locale (filtri, form, toggle) resta in `signal()` dentro
   la pagina.
2. **Il servizio dell'area** (`features/<area>/data/*-api.ts`) espone:
   - **letture reattive** con `httpResource(() => api('/accounts/' + id + '/…'))`: l'URL dipende da signal come il conto
     attivo (`session.activeAccountId()`), quindi la risorsa si ricarica da sola quando cambia conto; restituisce
     `undefined` (nessuna richiesta) finché non c'è una sessione;
   - **comandi** asincroni con `ApiClient` (Promise, errori sempre come `ApiError`), seguiti da `reload()` delle
     risorse toccate;
   - **mapper** DTO → modello di vista (i DTO in `*.dto.ts` ricalcano il JSON camelCase del backend; gli importi sono
     numeri in euro).
   La maggior parte dei servizi è `providedIn: 'root'`; alcuni (`HomeApi`, `SuggestionsApi`, `AllocationDetailApi`,
   `StatsApi`, `RiskApi`, `MarketsApi`, `MarketDetailApi`) sono forniti dalla pagina e vivono quanto lei.
3. **`ApiClient`** (`core/api/api-client.ts`) aggiunge il prefisso `API_BASE = '/api/v1'` e converte gli errori.
   La funzione `api(path)` costruisce lo stesso URL per gli `httpResource`.
4. **`authInterceptor`** (`core/auth/auth.interceptor.ts`) aggiunge `Authorization: Bearer` a tutte le chiamate API
   tranne quelle pubbliche (login, login MFA, registrazione, refresh, password dimenticata/reset, verifica email,
   `/health`, anteprima invito `GET /invitations/{token}`). Su un 401 chiede un refresh e ripete la richiesta una volta.
5. **Il backend** calcola tutto ciò che è derivato (totali, allocazione, aderenza, tasse, ribilanciamento: D4) e
   applica i permessi per conto (D7).

In sviluppo `proxy.conf.json` inoltra `/api` a `http://127.0.0.1:8080`; in produzione nginx serve l'app e inoltra
`/api/` all'API sulla stessa origine, quindi il CORS non serve ([07-deploy.md](07-deploy.md)).

## Sessione

`SessionService` (`core/auth/session.ts`) è la persona che ha fatto accesso: token, profilo `/auth/me`, conto attivo,
permessi e blocco con PIN.

```mermaid
stateDiagram-v2
  [*] --> Ospite
  Ospite --> MFA: POST /auth/login (2FA attiva)
  MFA --> Attiva: POST /auth/login/mfa
  Ospite --> Attiva: POST /auth/login · POST /auth/register
  Attiva --> Bloccata: riapertura o rientro dal background (PIN impostato)
  Bloccata --> Attiva: PIN corretto (1.7)
  Attiva --> Attiva: 401 → refresh single-flight → retry
  Attiva --> Ospite: refresh rifiutato · logout · reset password
```

- **Token.** Access token breve e refresh token salvati in `localStorage` (`mu.session`, `token-storage.ts`), così la
  sessione sopravvive al ricaricamento. Il refresh token ruota a ogni uso e il server revoca l'intera sessione se ne
  viene riusato uno vecchio. Un cookie httpOnly è indicato nel codice come irrobustimento futuro.
- **Avvio.** `provideAppInitializer(() => session.restore())` in `app.config.ts`: se ci sono token salvati ricarica
  `/auth/me` prima della prima navigazione, così le guardie trovano la sessione già pronta. Offline `/auth/me` arriva
  dalla cache cifrata e l'utente resta dentro; senza copia in cache i token restano per quando torna la rete. Ogni
  altro errore cancella la sessione.
- **Login.** `login()` riceve i token oppure `{ mfaRequired, mfaToken }`; in quel caso 1.5 chiama `loginMfa()` con un
  codice TOTP o un codice di recupero. `register()` crea utente, famiglia e conto personale e apre subito la sessione.
  Il nome del dispositivo (es. "Chrome su macOS") e la piattaforma vengono mandati al server per l'elenco dei
  dispositivi connessi (1.9).
- **Refresh single-flight.** `refresh()` usa un `HttpClient` senza interceptor (niente loop) e condivide la stessa
  Promise tra tutte le richieste che ricevono 401 insieme. Se il server è irraggiungibile la sessione resta (offline);
  qualunque altro errore la chiude e `expire()` porta a `/login?returnUrl=…`.
- **Conto attivo.** `activeAccountId` segue `/auth/me`; `switchAccount()` lo cambia subito in locale e lo salva in
  `PATCH /me/preferences`, così gli altri dispositivi si aprono sullo stesso conto. Tutte le risorse che dipendono dal
  conto si ricaricano.
- **Permessi.** `session.can(permission, accountId?)` legge i permessi del conto (attivo o indicato) da `/auth/me`
  (`account.view`, `balance.view`, `reports.view`, `portfolio.write`, `plan.edit`, `plan.approve`, `budget.edit`,
  `goals.edit`, `agent.use`, `agent.approve`, `members.manage`, `account.manage`). Le pagine lo usano per nascondere o
  disabilitare le azioni (FAB, "Modifica", "Firma"…); il server resta l'unica autorità e risponde comunque `403`.
- **PIN del dispositivo (D8).** Il PIN non lascia mai il dispositivo: in `localStorage` (`mu.device-pins`, per utente)
  c'è solo un hash PBKDF2-SHA256 con sale, scritto da `DeviceLock` (`features/onboarding/data/device-lock.ts`).
  `restore()` imposta `locked` se c'è un PIN; un listener su `visibilitychange` blocca di nuovo dopo il ritardo scelto
  in background. Mentre `locked()` è vero, ogni navigazione fuori da `/unlock`, `/profiles`, `/login`, `/register`,
  `/forgot-password`, `/reset-password`, `/verify-email` viene rediretta a `/unlock?returnUrl=…`.
- **Sicurezza dell'account.** Lo stesso servizio espone cambio password, reset, verifica email, attivazione e
  disattivazione TOTP, codici di recupero, dispositivi connessi (revoca singola o "tutti gli altri") e registro di
  sicurezza (scheda [01](features/01-onboarding-accesso-sicurezza.md)).

## Guardie

| Gruppo | Route | Guardia |
|---|---|---|
| Solo ospiti | `/welcome`, `/login` | `guestGuard`: con una sessione attiva porta a `/home` |
| Aperte | `/login/2fa`, `/register`, `/verify-email`, `/reset-password`, `/forgot-password` (e `invitations/:token`) | nessuna: servono a metà login o arrivano da link nelle email |
| Tutte le altre | ogni altra schermata di `SCREENS` (1.2, 1.3, 1.6–1.10, 2.x–8.x) | `authGuard`: senza sessione porta a `/login?returnUrl=…` |

`/screens` e `/ui` sono pagine di sviluppo senza guardia. `invitations/:token` è nell'insieme delle route aperte ma
oggi non esiste una schermata con quel path in `SCREENS` (vedi [Limiti noti](#limiti-noti-del-frontend)).
Sopra le guardie c'è il blocco PIN descritto nella sezione precedente.

## Store condivisi

| Store | Scope | Fonte | Contenuto | Usato da |
|---|---|---|---|---|
| `HouseholdStore` (`core/data/household-store.ts`) | root | `GET /household`, `GET /accounts`, `GET /me/preferences` | persone, conti visibili con valore (`null` senza `balance.view`), conto attivo, totale famiglia (simulazioni escluse), `hideAmounts` salvato in `PATCH /me/preferences` | Home, 1.6, 1.8, 8.x |
| `PortfolioStore` (`core/data/portfolio-store.ts`) | root | `GET /accounts/{id}/portfolio`, `/holdings`, `/portfolio/history?range=1y` | totale, categorie con peso/target/scostamento calcolati dal server, aderenza, categorie fuori target, storico 12 mesi, variazione ~30 giorni | Home, 2.2, 2.3, 4.x |
| `GoalsStore` (`features/goals/data/goals-store.ts`) | root | `GET /goals`, `/accounts/{id}/goals/…` | obiettivi di tutti i conti visibili, contributi, fonti di finanziamento | 6.x, 8.2, 8.6 |
| `DeviceLock` (`features/onboarding/data/device-lock.ts`) | root | `localStorage` | PIN del dispositivo, tentativi errati, rallentamento, cancellazione dopo 10, ritardo di blocco | 1.7, 1.8, 1.9 |
| `DeviceProfiles` (`features/onboarding/data/device-profiles.ts`) | root | `localStorage` | persone che hanno fatto accesso su questo dispositivo (per il cambio profilo) | 1.4–1.7 |

Entrambi gli store `core/data` si ricaricano da soli quando cambia sessione o conto attivo; dopo una scrittura che
cambia conti, persone o posizioni le pagine chiamano `reload()`. Gli altri servizi di area sono descritti nelle schede
in [features/](features/).

## Errori, 202 e strong auth

- **Errori.** Il backend risponde `{ "error": { "code", "message", "details?" } }`. `ApiError.from()` lo converte
  (stato 0 → `code: 'network'`); `fieldErrors` appiattisce gli errori di validazione `422` per campo; `errorMessage(err)`
  dà un messaggio breve in italiano (connessione assente, sessione scaduta, permessi mancanti, troppi tentativi…).
  Le pagine mostrano il messaggio in un `mu-callout`, sotto il campo o con un feedback temporaneo; nelle letture con
  `httpResource` usano `error()` / `isLoading()` per stati di errore e caricamento.
- **Strong auth (D8).** Le azioni sensibili (firmare o inviare un piano, salvare i target, applicare una proposta
  dell'agente, creare un conto, invitare, cambiare permessi o quote, chiudere un conto, attivare/disattivare la 2FA,
  rigenerare i codici di recupero) possono ricevere `403` con `message: 'strong_auth_required'`
  (`ApiError.needsStrongAuth`). Il componente condiviso **`StrongAuthSheet`**
  (`shared/ui/strong-auth-sheet/strong-auth-sheet.ts`) avvolge l'azione con `run()`: alla risposta 403 apre un bottom
  sheet che chiede la password oppure, se la 2FA è attiva, il codice a 6 cifre dell'app authenticator; chiama
  `POST /auth/strong-auth` (valida qualche minuto sulla sessione) e riprova l'azione una volta. Se l'utente annulla,
  `run()` restituisce `undefined`. È usato da Home (2.1), dettaglio allocazione (2.2), approvazione piano (4.3),
  target (4.5), sicurezza (1.8), nuovo conto (8.3), membri (8.4) e invito (8.5). La card delle proposte dell'agente e
  il briefing (7.x) hanno ancora un proprio sheet solo password.
- **202 e approvazioni multi-firma.** Nei conti condivisi alcune scritture (quote di proprietà, permessi, chiusura del
  conto) non vengono applicate subito: il server risponde `202 Accepted` con una richiesta di approvazione che gli
  altri titolari devono firmare. `ApiClient` non espone lo stato HTTP, quindi i servizi riconoscono il 202 dal corpo
  (le richieste di approvazione hanno `minApprovals` e `action`) e restituiscono un esito
  `{ applied: true, value } | { applied: false, approval }` (`features/accounts/data/accounts-api.ts`); la pagina
  mostra la modifica come "in attesa" e la firma avviene in 8.4. I piani usano invece un ciclo di vita esplicito
  (bozza → in approvazione → attivo/programmato) con risposte 200: vedi [scheda 04](features/04-piani.md).

## PWA

- **Manifest** `public/manifest.webmanifest`: nome, `display: standalone`, orientamento verticale, `start_url: /home`,
  colori del tema, scorciatoie (Piano mensile, Budget, Agente) e icone in `public/icons/` (192, 512, maskable, SVG,
  `apple-touch-icon.png`).
- **Service worker** (`ngsw-config.json`, registrato in `app.config.ts` con `registerWhenStable:30000`, solo in
  produzione): shell dell'app (`index.html`, CSS, manifest e **tutti** i `.js`, compresi i chunk lazy di ogni
  schermata: `/*.js` è nel gruppo `app` in `prefetch`) precaricata, asset e font Google in cache lazy.
  `navigationUrls` esclude `/api/**` e **nessun `dataGroups`**: il service worker non mette mai in cache le API (la
  cache dei dati è la nostra, cifrata: vedi sotto). Offline il service worker risponde 504 alle chiamate API;
  `isNetworkFailure()` (`core/api/api-error.ts`) lo tratta come uno status 0.
- **Aggiornamenti** (`core/pwa/app-updates.ts`): il service worker scarica la nuova versione in background; quando è
  pronta (`VERSION_READY`) la navigazione successiva diventa un caricamento completo di quell'URL, così il cambio avviene
  tra una schermata e l'altra senza perdere ciò che l'utente sta scrivendo. Controlla gli aggiornamenti al ritorno in
  primo piano e ogni 6 ore e ricarica se la versione in cache è rotta (`unrecoverable`).

## Uso offline

L'app si consulta offline in **sola lettura** con i dati dell'ultima volta che ogni schermata è stata aperta online
(`core/offline/`).

- **Cache di lettura** (`offlineInterceptor` + `OfflineCache`): ogni GET riuscito sotto `/api/v1/` con corpo JSON
  viene salvato in IndexedDB (database `mu-offline`), cifrato, per utente e URL completo di query. Online il
  comportamento non cambia: sempre prima la rete, la cache si legge solo dopo un errore di rete (status 0 o il 504
  del service worker) o quando il browser dice già di essere offline. La risposta dalla cache ha l'header
  `X-Mu-Offline-Cached-At` e viene segnalata a `OfflineStatus`.
- **Esclusi**: tutto `/auth/*` tranne `/auth/me` (sessioni, registro di sicurezza, 2FA, codici di recupero…),
  `/invitations/*` (contengono un token) e ogni path o query con `token`, `secret`, `password`, `recovery`, `totp`,
  `mfa`, `otp`, `credential`.
- **Cifratura**: AES-GCM 256, IV casuale di 96 bit per record, id del record (SHA-256 di utente + URL, così l'URL non
  è in chiaro) come dati autenticati. La chiave è casuale, generata una volta per utente, **non estraibile** e salvata
  in IndexedDB come `CryptoKey` (il clone strutturato la mantiene non estraibile). In chiaro restano solo id utente,
  data di salvataggio e ultimo uso.
- **Limiti**: 400 risposte e 20 MB di testo cifrato (LRU), scadenza 30 giorni.
- **Cancellazione**: dati e chiave vengono cancellati all'uscita, quando la sessione è revocata o il refresh viene
  rifiutato (401 non risolvibile, che porta anche a `expire()`), quando la sessione salvata non è più valida all'avvio e
  quando accede un altro utente (`claim()` in `SessionService.start()`). Non esiste un'eliminazione dell'utente dal
  client: se avviene altrove, il 401 successivo chiude la sessione e cancella la cache. Senza chiave il testo cifrato
  eventualmente rimasto su disco non è più leggibile.
- **Sessione offline**: un refresh fallito per rete non chiude la sessione (solo un errore del server la chiude),
  `/auth/me` arriva dalla cache e le guardie passano. Al ritorno della rete (`online`) `SessionService` ricarica
  `/auth/me`, che rinnova i token se servono.
- **Sola lettura**: con il browser offline ogni richiesta non GET fallisce subito con `network` e
  `details.offline: 'readonly'`; `errorMessage()` mostra "Sei offline: le modifiche non sono disponibili" (per
  l'accesso "Sei offline: per accedere serve la connessione"). Nessuna coda di scritture.
- **Interfaccia**: `mu-offline-banner` (in `app.html`, sopra la schermata) mostra "Offline · dati aggiornati alle
  14:32" con l'ora più vecchia tra i dati in cache della schermata corrente (`| time`, `| day` per un altro giorno), o
  "Sei offline" se la schermata non ha dati in cache; è una regione `role="status"` letta dagli screen reader. Al
  ritorno online scompare e, se sullo schermo ci sono dati della cache, uno snackbar offre "Aggiorna". Una lettura
  senza copia in cache fallisce con `details.offline: 'uncached'`: `mu-error-state` e `errorMessage()` spiegano che
  quei dati non sono ancora salvati sul dispositivo.

**Modello di minaccia.** La cifratura protegge i dati a riposo dall'ispezione occasionale del profilo del browser
(file, backup, DevTools di un'app non aperta o dopo l'uscita mostrano solo testo cifrato) e dalle altre origini, che non
possono aprire il database. **Non** protegge da chi può eseguire JavaScript in questa origine mentre l'app è aperta
(XSS, estensione malevola, chi ha in mano il telefono sbloccato con l'app aperta): la chiave è utilizzabile da ogni
script dell'origine, per scelta, così l'app decifra senza chiedere nulla. Né da un malware che legge la memoria del
browser.

**Seguito possibile: chiave legata al PIN.** Il PIN del dispositivo (1.7) blocca l'interfaccia ma non la chiave. Per
legarli servirebbe una chiave dati generata estraibile, salvata solo avvolta (`wrapKey` AES-KW) con una chiave derivata
dal PIN (PBKDF2), e svolta come non estraibile solo in memoria dopo lo sblocco; il cambio o la rimozione del PIN
dovrebbero riavvolgerla e un PIN dimenticato renderebbe la cache illeggibile (va solo cancellata). Non è stato fatto in
questo giro perché `wrapKey` richiede una chiave estraibile (in contrasto con la chiave non estraibile salvata) e perché
oggi il PIN è facoltativo e verificato in `features/onboarding`, fuori dal core.

## Libreria condivisa (sintesi)

- **Layout e superfici**: `mu-top-app-bar`, `mu-page`, `mu-bottom-actions`, `mu-section-header`, `mu-card`, `mu-media`,
  `mu-callout`, `mu-list` / `mu-list-item` / `mu-list-icon`, `mu-shape` (forme espressive M3), `mu-avatar`, `mu-badge`,
  `mu-stat-tile` / `mu-stat-grid`, `mu-amount`, `mu-key-value`, `mu-divider`, `mu-scroll-row`, `mu-tabs`, `mu-bottom-sheet`.
- **Controlli**: `mu-button`, `mu-icon-button`, `mu-split-button`, `mu-menu`, `mu-select`, `mu-fab`, `mu-chip` / `mu-chip-set`,
  `mu-button-group`, `mu-switch`, `mu-checkbox`, `mu-radio*`, `mu-text-field`, `mu-search-bar`, `mu-prompt-field`,
  `mu-slider`, `mu-code-input`, `mu-pin-pad` / `mu-pin-dots`, `mu-icon-picker`, `mu-feedback`.
- **Flussi**: `mu-strong-auth-sheet` (conferma password/TOTP per le azioni sensibili).
- **Grafici**: `mu-donut-chart`, `mu-progress-ring`, `mu-progress-bar` (anche ondulata), `mu-segmented-progress`,
  `mu-line-chart`, `mu-sparkline`, `mu-bar-chart`, `mu-waterfall-chart`, `mu-gauge`, `mu-stacked-bar`, `mu-legend`,
  `mu-bar-list`, `mu-heatmap`, `mu-heat-tiles`, `mu-dot-timeline`, `mu-funnel`.

API complete in `src/app/shared/docs/{layout,controls,charts}.md`.

## Limiti noti del frontend

### Generali

- Il refresh token è in `localStorage` (non in un cookie httpOnly).
- `invitations/:token` è tra le route aperte e l'interceptor lascia pubblica l'anteprima dell'invito, ma in `SCREENS`
  non c'è la schermata: il link generato in 8.5 finisce su `**` → `/home` → login. Accettare o rifiutare un invito
  si può fare solo via API.
- Offline l'app è in sola lettura (nessuna coda di modifiche) e una schermata mai aperta online su questo dispositivo
  non ha dati. La cache cifrata non è legata al PIN del dispositivo (vedi [Uso offline](#uso-offline)).
- "Nascondi importi" maschera solo Home e Famiglia; le altre schermate mostrano gli importi in chiaro.
- Alcune schermate non hanno un punto di ingresso nella navigazione (vedi [02-mappa-navigazione.md](02-mappa-navigazione.md)).
- La barra di stato finta del telefono (9:41) dei mockup non è riprodotta: è chrome del dispositivo.

### Calcoli e dati ancora lato client, per area

Dove l'API non ha (ancora) un endpoint, il frontend calcola o tiene dati in locale. Il dettaglio è nelle schede di area
([features/](features/)), schermata per schermata.

| Area | Fallback locale | Dove |
|---|---|---|
| Onboarding | Testi e illustrazioni del carosello di benvenuto statici (unico `*.mock.ts` rimasto) | `features/onboarding/data/onboarding-welcome.mock.ts` |
| Onboarding | Riconoscimento della lista incollata (1.2) con un parser a regex locale, non un LLM | `features/onboarding/data/onboarding-plan.ts` |
| Onboarding | Forza della password stimata nel browser (il server controlla solo la lunghezza minima) | `features/onboarding/data/onboarding-password.ts` |
| Onboarding | Card in evidenza di 1.3 (Kraken, Revolut, Trade Republic) come configurazione locale; il catalogo arriva da `GET /platforms` | `features/onboarding/data/onboarding-sources.ts` |
| Onboarding | Id della bozza di piano dell'onboarding in `sessionStorage` | `features/onboarding/data/onboarding-api.ts` |
| Sicurezza | PIN, contatore tentativi, difese e ritardo di blocco in `localStorage` (voluto, D8); profili del dispositivo solo locali; preferenze del dispositivo condivise tra gli utenti dello stesso telefono | `features/onboarding/data/device-lock.ts`, `features/onboarding/data/device-profiles.ts`, `core/auth/session.ts` |
| Sicurezza | Etichette delle modalità AI, permessi fissi dell'agente e opzioni di blocco come costanti | `features/settings/data/settings.config.ts` |
| Home | Variazione mensile = differenza di valore a 30 giorni (include i versamenti) | `core/data/portfolio-store.ts` (`monthDelta`) |
| Home | Bollo per categoria e rendimento lordo (plusvalenza + interessi stimati) in 2.2 calcolati localmente | `features/home/data/allocation-detail.ts` |
| Statistiche | Nessun endpoint statistiche: TWR, CAGR, volatilità, drawdown, Sharpe, heatmap mensile, lordo→netto e contributi per categoria calcolati nel browser dallo storico | `features/insights/data/performance.ts`, `features/insights/data/stats-api.ts` |
| Rischio | Nessun endpoint `/risk`: punteggio, esposizioni, regole e stress test calcolati lato client; profilo di rischio e limiti delle regole fissi | `features/insights/data/risk-api.ts` (`RISK_PROFILE`, `RULE_LIMITS`) |
| Posizioni | Lettura screenshot in 3.7: righe sempre da un esempio Kraken fisso (revisione e salvataggio passano invece da `/imports`); l'import CSV del backend non è usato | `features/positions/data/ai-import.fallback.ts` |
| Posizioni | Grafico valore/versato di 3.4 ricostruito da transazioni e prezzi giornalieri; target della posizione derivato dalle voci del piano; export CSV generato nel browser | `features/positions/data/position-history.ts`, `features/positions/pages/position-detail-page/` |
| Posizioni | Anteprima di bollo, Tobin tax e aliquota sul capital gain in 3.6 calcolata nel browser | `features/positions/pages/new-position-page/new-position-page.ts` |
| Posizioni | Filtri UCITS / acc-dist della ricerca applicati lato client | `features/positions/pages/instrument-search-page/` |
| Collegamenti | Collegamento registrato senza credenziali; "Rinnova" imposta la scadenza del consenso dal browser; il sync non scarica dati | `features/positions/data/positions-api.ts` |
| Piani | Modelli "60/40" e "Tutto mondo" locali; effetti di costo e rischio in 4.3 non calcolati; storico 4.1 senza rendimento | `features/plans/data/plan-templates.ts`, `features/plans/pages/plan-approval-page/` |
| Budget | "Riduci tetti" e obiettivo costi fissi 42% calcolati in locale (salvataggio non atomico) | `features/budget/pages/budget-page/budget-page.ts` |
| Budget | Prossima scadenza e accantonamento per i costi annuali calcolati nel client (il calendario dell'API non è usato) | `features/budget/data/budget-format.ts` |
| Budget | Stima dell'estinzione anticipata del prestito con ammortamento alla francese lato client | `features/budget/data/loans.ts` |
| Budget | Simulatore costi a 20 anni interamente nel client (input dall'API); proiezione "taglia gli abbonamenti" al 6%; export per il commercialista finto | `features/budget/data/cost-simulator.ts`, `features/budget/pages/investment-costs-page/`, `features/budget/pages/taxes-page/` |
| Obiettivi | Riepilogo di 6.2 con proiezione lineare senza rendimento; scenari "e se" e consigli di 6.3 ricostruiti dalla proiezione del server | `features/goals/data/goal-plan.ts`, `features/goals/data/goal-view.ts` |
| Agente | Parser locale delle automazioni usato se `POST /agent/automations/parse` fallisce (e sempre per modificare un singolo blocco) | `features/agent/data/automation-rule.ts` |
| Agente | Definizioni dei widget su misura locali (domanda, pesi look-through negli ETF, scenari); i valori in euro vengono dalle posizioni | `features/agent/data/agent-widgets.ts` |
| Agente | Imbuto delle notizie con un minimo fisso; heatmap, imbuto e conteggi di 7.3 aggregati nel client da sveglie, notizie e notifiche | `features/agent/pages/news-page/news-page.ts`, `features/agent/data/agent-view.ts` |
| Agente | Feedback sui report, "Ascolta", segnalibro delle notizie, "Fissa in Home" del widget solo locali | `features/agent/pages/` |
| Famiglia | Proiezione a 18 anni e percorso di rischio del conto figlio lato client (rendimento 5%, discesa lineare al 30% azionario); "Condividi" del link regalo solo visivo | `features/accounts/data/child-projection.ts`, `features/accounts/pages/child-account-page/` |
| Famiglia | Rendimento da inizio anno in 8.2 calcolato dallo storico | `features/accounts/data/accounts.config.ts` |

Restano poi alcuni numeri dei mockup che il server ora calcola in modo coerente ma che le schermate presentano con
ipotesi locali: l'elenco aggiornato è in [05-revisione-coerenza.md](05-revisione-coerenza.md).
