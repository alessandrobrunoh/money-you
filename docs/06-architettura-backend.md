# Architettura del backend

Backend v1 di Money You: API REST in Rust che implementa il modello di [04-modello-dominio.md](04-modello-dominio.md)
e le decisioni D1–D10. Avvio e comandi: [`backend/README.md`](../backend/README.md).

## Stack

- **Rust** (edition 2024), **Axum 0.8**, **Tokio**, **tower-http** (CORS, trace, request id, timeout).
- **SeaORM 2** su **PostgreSQL 17**; entità generate dallo schema con `sea-orm-cli` (formato dense).
- Auth: **Argon2id** per le password, **JWT HS256** per gli access token, refresh token opachi (SHA-256 in DB),
  **TOTP** (RFC 6238, implementato con `hmac` + `sha1`).
- `rust_decimal` per gli importi, `validator` per gli input, `thiserror`/`anyhow` per gli errori.
- `reqwest` per le chiamate esterne (provider AI, feed dei prezzi), `lettre` per l'SMTP, `csv` per gli import.

## Struttura

```
backend/crates/
├── migration/   sql/NNN_nome.{up,down}.sql  → schema in SQL puro
├── entity/      entità SeaORM generate (non si modificano a mano)
└── api/
    ├── config.rs    configurazione dalle variabili d'ambiente
    ├── auth/        password, token (accesso, refresh, MFA), TOTP e codici di recupero, estrattore AuthUser
    ├── authz.rs     ruoli, permessi, AccountCtx / HouseholdCtx
    ├── audit.rs     registro delle modifiche (audit_events)
    ├── domain/      regole pure condivise: valuation, position, tax, rebalance, projection, loan, month, setup
    ├── jobs/        scheduler dei job in background (job_runs)
    ├── mail/        outbox delle email (outbox_emails), invio SMTP o solo log, testi in italiano
    ├── prices/      feed dei prezzi: demo, CoinGecko, Yahoo Finance
    ├── routes/      un modulo per contesto (vedi sotto)
    └── seed/        catalogo e famiglia demo
```

Ogni modulo di `routes/` dichiara i propri path completi e ne è l'unico proprietario (tabella in
`routes/mod.rs`), così i router si uniscono senza sovrapposizioni. I job in background stanno in un `jobs.rs`
accanto alle route del modulo che possiede i dati.

## Schema

Dodici migrazioni: le prime otto una per contesto (`001_identity`, `002_household`, `003_catalog`, `004_portfolio`,
`005_plans`, `006_budget`, `007_goals`, `008_agent`), le successive aggiungono tabelle e colonne trasversali. Convenzioni:

- chiavi `uuid` (generate dall'app come UUID v7), date e ore `timestamptz`;
- importi `NUMERIC(18,4)` in euro, percentuali `NUMERIC(7,4)` in punti, mesi come `DATE` al giorno 1 (D10);
- enumerazioni come `TEXT` + `CHECK`, ripetute come costanti nei moduli per rispondere 422 prima del DB;
- vincoli che contano: un solo piano `active` per conto, un solo grant attivo per persona e conto,
  transazioni con `external_id` univoco per posizione.

Per cambiare lo schema si aggiunge una migrazione SQL e si rigenerano le entità (procedura nel README).

## Autenticazione

| Elemento | Come funziona |
|---|---|
| Password | Argon2id; al login un utente inesistente viene verificato contro un hash fittizio (tempi uguali) |
| Access token | JWT di 15 minuti (`ACCESS_TOKEN_TTL_MINUTES`) con `sub` (utente) e `sid` (sessione) |
| Sessione | Una per dispositivo ("Dispositivi connessi"), dura `REFRESH_TOKEN_TTL_DAYS` (30 giorni); ogni richiesta rilegge la sessione, quindi la revoca è immediata |
| Refresh token | 32 byte casuali, salvati solo come SHA-256, **ruotati a ogni uso**. L'hash precedente resta sulla sessione: ripresentare il token vecchio entro 10 secondi dalla rotazione è una gara tra schede e viene solo rifiutato, dopo vuol dire che il token è stato copiato e **la sessione viene revocata** |
| Verifica in due passaggi | TOTP RFC 6238 (HMAC-SHA1, 6 cifre, passi di 30 s, tolleranza di un passo). `POST /auth/totp/setup` (strong auth) dà segreto e URI `otpauth://`; `POST /auth/totp/confirm` con il primo codice la attiva e restituisce 10 codici di recupero `xxxx-xxxx`, mostrati una volta e salvati come SHA-256, monouso. Un codice TOTP vale una volta sola. Disattivarla chiede strong auth più un codice o la password |
| Login con 2FA | Con il TOTP attivo la password non apre la sessione: `POST /auth/login` risponde `{ mfaRequired: true, mfaToken, expiresIn: 300, methods: ["totp", "recovery_code"] }`. Il token MFA (audience `money-you:mfa`, 5 minuti) non vale come access token; `POST /auth/login/mfa` con `code` o `recoveryCode` lo scambia con i token normali. Senza 2FA la risposta del login è quella di sempre |
| Verifica email | La registrazione mette in coda un link `{PUBLIC_APP_URL}/verify-email?token=…` valido 48 ore; `POST /auth/verify-email/resend` ne manda uno nuovo (uno al minuto, 409 se l'indirizzo è già verificato). `GET /auth/me` espone `emailVerified`; per ora un indirizzo non verificato non limita nessuna funzione |
| Reset password | `POST /auth/password/forgot` risponde sempre 202, che l'email esista o no, e manda un link `{PUBLIC_APP_URL}/reset-password?token=…` valido 1 ora e monouso (uno al minuto; i precedenti smettono di valere). `POST /auth/password/reset` imposta la password, chiude tutte le sessioni, azzera il blocco, conta come verifica dell'email e manda un avviso |
| Token via email | Verifica e reset usano token monouso salvati solo come hash in `auth_tokens` |
| Blocco e limiti | Per account (in DB): 5 errori consecutivi di password o secondo fattore bloccano 15 minuti, ogni 5 errori successivi il doppio, fino a 24 ore; un accesso completo o un reset lo azzerano. Per IP (in memoria, per processo): 20 tentativi ogni 5 minuti per gruppo (`login` per i due passaggi, `forgot-password`, `verify-resend`), con l'IP preso dall'ultimo `X-Forwarded-For` o dal peer. Per utente: 10 codici TOTP o di recupero sbagliati in 5 minuti. Risposta **429** `too_many_requests` con `details.retryAfter` e header `Retry-After` |
| Strong auth | `POST /auth/strong-auth` con `{ password }` o `{ code }` (TOTP): vale 5 minuti ed è richiesta per approvazioni (piani e richieste a più firme), chiusure, quote, restrizione di un cotitolare, applicazione di un suggerimento dell'agente, impostazione e disattivazione del TOTP, rigenerazione dei codici di recupero. Anche il login la imposta |
| PIN | Resta sul dispositivo e non arriva mai al server (D8) |

Eventi di sicurezza (registrazione, login, tentativi falliti, blocco dell'account, riuso di un refresh token, revoche,
cambio e reset password, verifica email, attivazione e disattivazione del TOTP, codici di recupero) vanno in
`security_events` e si leggono con `GET /auth/security-events`. Usare un codice di recupero e disattivare il TOTP
mandano anche un'email di avviso.

## Autorizzazione (D7)

- **Tenant = famiglia.** Un utente appartiene a una famiglia tramite una riga `persons`; può appartenere a più
  famiglie (accettando un invito) e la famiglia attiva segue il conto attivo.
- **Accesso per conto con grant**, default deny. Un conto che non si può vedere risponde **404**, non 403.
- **Ruoli e permessi predefiniti:**

  | Permesso | owner / co_owner | guardian | viewer / beneficiary |
  |---|---|---|---|
  | account.view, balance.view, reports.view | sì | sì | sì |
  | portfolio.write, plan.edit, budget.edit, goals.edit | sì | sì | no |
  | plan.approve, agent.use, agent.approve | sì | sì | no |
  | members.manage | sì | solo viewer | no |
  | account.manage | sì | sì | no |

- `permission_overrides` sul grant (`{"plan.edit": false}`) aggiunge o toglie permessi; `account.view` non si toglie.
- **Proprietà ≠ accesso**: le quote (`ownership_shares`, in basis point) servono al fisco e non danno permessi.
- **Decisioni a più firme**: chiusura di un cointestato (`account.close`), modifica quote (`shares.update`),
  restrizione di un cotitolare (`grant.restrict`) e modifica delle regole di un conto figlio con più tutori
  (`child_policy.update`) creano una `approval_request` che si applica, nella stessa transazione, quando tutti i
  titolari approvano; un rifiuto la respinge e dopo 14 giorni scade. I piani hanno il loro flusso con
  `plan_approvals`. Chi propone firma automaticamente.

## Convenzioni dell'API

- Tutto sotto `/api/v1`. JSON in camelCase. Importi come numeri JSON (esatti in DB e nei calcoli).
- Errori: `{ "error": { "code", "message", "details?" } }` con 400 `bad_request`, 401 `unauthorized`,
  403 `forbidden` (il messaggio è la chiave del permesso mancante, es. `plan.approve`, oppure
  `strong_auth_required`), 404 `not_found`, 409 `conflict` (stato non valido), 422 `validation_failed`,
  429 `too_many_requests` (solo auth, vedi sopra). Un parametro di path che non si legge (un id che non è un UUID,
  come `/agent/runs/1014`) non indica nulla che esista e risponde 404 `not_found` come un id sconosciuto
  (estrattore `crate::extract::Path`).
- Una scrittura applicata subito risponde 200/201; se servono altre firme risponde **202** con la richiesta di approvazione.
- Ogni modifica rilevante per la famiglia scrive un evento in `audit_events` (persona, agente o sistema).
- Il contratto è descritto in OpenAPI 3.1, generato dal codice con `utoipa`: `GET /api/v1/openapi.json` (documento)
  e `GET /api/v1/docs` (riferimento navigabile con Scalar), entrambi pubblici. Ogni modulo in `routes/` espone la sua
  parte con `openapi()`, unita in `openapi::spec()`; il corpo degli errori è lo schema `ErrorResponse`.

## Regole di dominio calcolate (D4)

Nulla di derivato viene salvato a mano:

- **Valutazione** (`domain/valuation.rs`): valore posizione, totale, peso per categoria, scostamento dal target,
  fuori tolleranza, `aderenza = clamp(100 − Σ|scostamento|)`.
- **Posizioni** (`domain/position.rs`): quantità, prezzo medio, saldo e valore manuale si ricalcolano dall'intero
  registro delle transazioni (append-only, con storni), quindi date retroattive e storni restano esatti.
- **Tasse** (`domain/tax.rs`, regole 2026): bollo 0,20% pro rata sui giorni di detenzione (anche crypto, come
  "IC-CRIPTO"); imposta fissa di 34,20 € sui conti bancari con giacenza media annua sopra 5.000 €, pro rata sui giorni
  di apertura; plusvalenze realizzate al costo medio con aliquota 26% / 12,5% titoli di Stato (quota imponibile
  48,08%) / 33% crypto dal 2026; i guadagni su ETF e fondi sono redditi di capitale, il resto redditi diversi, e le
  minusvalenze compensano i redditi diversi dell'anno e si riportano per quattro anni; stima "se vendessi tutto oggi";
  costi TER. Stimate a richiesta, mai salvate.
- **Ribilanciamento** (`domain/rebalance.rs`): "solo versamenti" (riempie prima le categorie più sottopesate, non
  vende mai) o "completo" (arriva esattamente ai target); gli arrotondamenti preservano la somma.
- **Obiettivi** (`domain/projection.rs`): mesi al traguardo con rendimento atteso, puntualità rispetto alla scadenza,
  rata necessaria; avvisi di coerenza se i finanziamenti superano il piano o la singola voce (D6).
- **Budget** (D5): `reddito − costi fissi del mese − budget variabile = disponibile per il piano`, confrontato con
  l'importo mensile del piano attivo.
- **Prestiti** (`domain/loan.rs`): ammortamento alla francese.

### Numeri chiave

Ogni numero che compare in più schermate ha una sola definizione nel dominio, usata da tutti gli endpoint. Dove due
numeri differiscono per scelta, hanno nomi di campo diversi. Il test `key_numbers_agree_across_endpoints`
(`tests/seed.rs`) li confronta sulla famiglia demo.

- **Variazione e guadagno** (`domain/performance.rs`): `change` = valore finale − valore iniziale, **versamenti
  inclusi**; `contributions` = versamenti netti del periodo; `gain` = `change − contributions`, **solo mercato**;
  `changePct` e `returnPct` sono in percentuale del valore iniziale. I versamenti netti sono il costo dei titoli, il
  saldo dei conti correnti, quanto è stato versato nei depositi (gli interessi sono rendimento) e il valore dei beni
  manuali. Punto live e snapshot usano la stessa regola.
  - `portfolio.month` ("questo mese") parte dallo snapshot di chiusura del mese precedente (l'ultimo entro il suo
    ultimo giorno) e arriva al valore live.
  - `portfolio/history?range=1m` è invece un mese mobile (oggi − 1 mese). Le due cifre non vanno mostrate con la
    stessa etichetta.
  - Il report del mattino (`yesterdayPct`, `weekPct`) usa `returnPct`, solo mercato: dall'ultimo snapshot entro ieri
    e dall'ultimo entro la domenica prima della settimana corrente, fino al valore live
    (`portfolio::day_and_week_returns`). Il seed calcola gli stessi numeri dai suoi ledger.
- **Aderenza e scostamento** (`domain/valuation.rs`): `deviationPts = weightPct − targetPct` sui valori mostrati (una
  decimale), quindi chi lo ricalcola ottiene lo stesso numero. `adherencePct` usa i pesi esatti, arrotondati a una
  decimale alla fine (`valuation::adherence_pct`). Riepilogo, dettaglio del piano, `rebalance.adherenceBefore`, chat
  e report dell'agente leggono questo valore e lo scrivono con una decimale quando serve (`93,5`, `94`).
- **Divisione del versamento**: la chat ("ho 1.000 € da investire"), il seed della chat e `rebalance/preview` in
  modalità `contributions` usano lo stesso calcolo (`domain/rebalance.rs`, riempimento verso i target). Le proposte
  dell'agente e il "mancano N €" del dettaglio allocazione misurano invece la distanza dal target **senza nuovi
  versamenti**: è un'altra grandezza.
- **Costi fissi**:
  - `budget.fixedCostsTotal` = costi in scadenza nel mese, quelli sottratti in D5;
  - `budget.fixedCostsMonthlyAverage` = Σ `monthlyEquivalent` dei costi attivi, il totale di "Costi ricorrenti";
  - `recurring-costs/calendar.monthlyAverage` = media dell'anno solare sulle scadenze effettive, che tiene conto
    dell'inizio e della fine dei prestiti.
- **Mesi completati** (`monthly-runs[].progress`):
  - `completed` vale solo se ogni voce del mese è `done`: una voce saltata (`skipped`) o in pausa (`paused`) basta a
    renderlo incompleto;
  - `underPlan` = mese finito (o chiuso) e non `completed`, cioè "sotto il piano";
  - `planned` = Σ delle voci né saltate né in pausa: una voce in pausa non è prevista per il mese finché non torna
    `todo`. `skipped` e `paused` sono gli importi saltati e in pausa; `itemsTotal` conta le voci previste;
  - `pct` misura il fatto rispetto a `planned`, quindi un mese può essere al 100% senza essere `completed`.

## Servizi in background

**Scheduler** (`crate::jobs`): con `JOBS_ENABLED=true` il processo API controlla ogni 15 secondi quali job sono dovuti.
Ogni job è idempotente, gira sotto un advisory lock PostgreSQL (`pg_try_advisory_lock(hashtext(nome))`, quindi una sola
istanza alla volta) e registra l'esito in `job_runs` (`last_run_at`, `last_status`, `last_error`, `last_count`). I job
giornalieri recuperano una volta dopo un'interruzione e, se falliscono, riprovano ogni 15 minuti.

| Job | Quando | Cosa fa |
|---|---|---|
| `agent-wakes` | ogni 60 s | esegue le sveglie dovute dell'agente e crea la successiva delle automazioni a orario |
| `mail-outbox` | ogni 60 s | consegna le email in coda |
| `quotes` | ogni 15 min nei giorni feriali 09:00–22:00 (Roma), ogni ora altrimenti | aggiorna `quotes` e `price_bars` dal feed configurato |
| `price-alerts` | ogni 5 min | valuta gli alert e notifica chi vede il conto |
| `expirations` | ogni ora | fa scadere richieste di approvazione, inviti e grant a tempo |
| `portfolio-snapshots` | ogni giorno alle 23:30 (Roma) | snapshot di ogni conto attivo con posizioni |
| `plan-promotion` | ogni giorno alle 00:05 (Roma) | attiva i piani `scheduled` il cui mese è arrivato |

**Email** (`crate::mail`): gli handler chiamano `mail::enqueue` dentro la propria transazione (l'email esiste solo se
la modifica è stata salvata), poi `deliver_pending` invia le righe di `outbox_emails` via SMTP (`SMTP_URL`) oppure,
senza SMTP, le scrive solo nel log e le segna `logged`. La consegna parte subito in background dopo la richiesta e
comunque dal job `mail-outbox`; le righe si prendono con `FOR UPDATE SKIP LOCKED`, gli errori temporanei si riprovano
fino a 5 volte, quelli permanenti (indirizzo non valido, SMTP 5xx) chiudono subito la riga come `failed`. I testi
sono in italiano (`mail/templates.rs` per verifica email, reset password e conferma, avvisi 2FA).

**Prezzi** (`crate::prices`, `PRICE_PROVIDER`): tutti i prezzi sono in euro.

| `PRICE_PROVIDER` | Sorgente |
|---|---|
| `none` (default) | nessun feed: le quotazioni cambiano solo con il seed |
| `demo` | passeggiata deterministica giornaliera, senza rete (crypto ogni giorno, il resto nei feriali) |
| `live` | CoinGecko per le crypto e Yahoo Finance per i titoli quotati, secondo `instruments.price_source` / `price_source_id` (`bitcoin`, `VWCE.DE`) |
| `coingecko`, `yahoo` | solo quel feed |

Yahoo converte in euro con il cambio `EUR{valuta}=X` (la variazione giornaliera include il cambio); un errore su uno
strumento viene registrato e non ferma gli altri.

### Configurazione

| Variabile | Default | Uso |
|---|---|---|
| `APP_ADDR` | `127.0.0.1:8080` | indirizzo del server |
| `DATABASE_URL`, `JWT_SECRET` | obbligatorie | connessione PostgreSQL; segreto JWT di almeno 32 byte |
| `ACCESS_TOKEN_TTL_MINUTES`, `REFRESH_TOKEN_TTL_DAYS` | 15, 30 | durata di access token e sessioni |
| `CORS_ORIGINS` | `http://localhost:4200` | origini ammesse, separate da virgola |
| `RUN_MIGRATIONS`, `SEED_DEMO` | `true`, `false` | migrazioni all'avvio; dati demo |
| `PUBLIC_APP_URL` | `http://localhost:4200` | base dei link nelle email |
| `JOBS_ENABLED` | `true` | scheduler nel processo |
| `PRICE_PROVIDER` | `none` | feed dei prezzi (tabella sopra) |
| `AI_PROVIDER`, `AI_API_URL`, `AI_API_KEY`, `AI_MODEL` | `mock`, —, —, — | motore dell'agente (`mock` o `openai`); con `openai` URL e modello sono obbligatori, altrimenti l'avvio fallisce |
| `AI_PRICE_INPUT_PER_MTOK`, `AI_PRICE_OUTPUT_PER_MTOK` | `0`, `0` | USD per milione di token; a 0 il budget AI non ferma nulla |
| `SMTP_URL`, `MAIL_FROM` | —, `Money You <no-reply@money-you.app>` | invio email; senza `SMTP_URL` solo log |

## Endpoint

Tutti i path sono relativi a `/api/v1`; `{a}` è `{account_id}`.

### Auth
| Path | Metodi |
|---|---|
| `/auth/register`, `/auth/login`, `/auth/login/mfa` | POST, POST, POST |
| `/auth/refresh`, `/auth/logout` | POST, POST |
| `/auth/me`, `/auth/security-events?limit=` | GET, GET |
| `/auth/sessions`, `/auth/sessions/{id}`, `/auth/sessions/revoke-others` | GET, DELETE, POST |
| `/auth/strong-auth`, `/auth/password` | POST, POST |
| `/auth/password/forgot`, `/auth/password/reset` | POST (pubblico), POST (pubblico) |
| `/auth/verify-email`, `/auth/verify-email/resend` | POST (pubblico), POST |
| `/auth/totp/setup`, `/auth/totp/confirm`, `/auth/totp/disable` | POST, POST, POST |
| `/auth/recovery-codes/regenerate` | POST |
| `/health` | GET |
| `/openapi.json`, `/docs` | GET (pubblico), GET (pubblico) |

`GET /auth/me` restituisce utente (`emailVerified`, `totpEnabled`, `recoveryCodesRemaining`), persona, famiglia e conti.

### Famiglia e conti
| Path | Metodi |
|---|---|
| `/household`, `/household/persons` | GET PATCH, POST |
| `/accounts`, `/accounts/{a}`, `/accounts/{a}/close` | GET POST, GET PATCH, POST |
| `/accounts/{a}/members`, `/accounts/{a}/grants/{id}` | GET, PATCH DELETE |
| `/accounts/{a}/shares` | GET PUT |
| `/accounts/{a}/invitations`, `/accounts/{a}/invitations/{id}` | GET POST, DELETE |
| `/invitations/{token}`, `.../accept`, `.../decline` | GET (pubblico), POST, POST |
| `/accounts/{a}/child-policy` | GET PUT |
| `/approvals?scope=`, `/approvals/{id}`, `/approvals/{id}/decide` | GET, GET, POST |
| `/accounts/{a}/audit` | GET |
| `/me/preferences` | GET PATCH |
| `/notifications`, `/notifications/{id}/read`, `/notifications/read-all` | GET, POST, POST |

- Creare un invito (`POST /accounts/{a}/invitations`) mette in coda un'email in italiano con il link
  `{PUBLIC_APP_URL}/invitations/{token}` e, se l'invitato ha già un account, gli manda anche una notifica in app.
- `PUT /accounts/{a}/child-policy` con un solo tutore si applica subito (200); con più tutori risponde 202 con una
  richiesta `child_policy.update` che si applica quando firmano tutti. `GET` mostra la richiesta in attesa.
- `GET /approvals?scope=mine|created|all`: `mine` (default) sono le richieste in attesa della decisione di chi chiama,
  `created` quelle aperte da lui ancora in attesa, `all` entrambe senza doppioni.

### Catalogo
`GET POST /platforms` · `PATCH DELETE /platforms/{id}` · `GET /instruments?q=&kind=` · `GET /instruments/{id}` ·
`GET /instruments/{id}/prices?from=&to=`

- Gli strumenti sono globali e in sola lettura. Le piattaforme sono quelle standard (`household_id` nullo, caricate
  dal seed) più quelle che ogni famiglia aggiunge (`custom: true`), visibili e usabili solo da quella famiglia: una
  piattaforma di un'altra famiglia risponde 404, e 422 se citata in collegamenti, posizioni, PAC, importazioni o piani.
- `GET /platforms` elenca prima le standard per nome, poi quelle della famiglia per nome.
- `POST /platforms` (`{ name, kind, color? }`): nome unico nella famiglia senza distinguere le maiuscole, anche rispetto
  alle standard (409); iniziali dal nome, `slug` unico tra le piattaforme che la famiglia vede e stabile ai rinomini.
- `PATCH`/`DELETE` solo sulle piattaforme della famiglia (le standard rispondono 409). L'eliminazione è rifiutata (409)
  finché collegamenti, posizioni (anche chiuse), PAC o piani in corso la usano; importazioni e piani conclusi perdono
  solo il riferimento.
- Minorenni ed esterni non gestiscono le piattaforme (403 `household.member`), ma le vedono.

### Portafoglio (`/accounts/{a}/…`)
| Path | Metodi |
|---|---|
| `portfolio`, `portfolio/history?range=`, `portfolio/snapshots` | GET, GET, POST |
| `categories`, `categories/{id}` | GET POST, PATCH DELETE |
| `connections`, `connections/{id}`, `connections/{id}/sync` | GET POST, PATCH DELETE, POST |
| `holdings`, `holdings/{id}` | GET POST, GET PATCH DELETE |
| `transactions`, `transactions/{id}/reverse` | GET POST, POST |
| `recurring-investments`, `recurring-investments/{id}` | GET POST, PATCH DELETE |
| `alerts`, `alerts/{id}` | GET POST, PATCH DELETE |
| `imports`, `imports/csv`, `imports/{id}`, `imports/{id}/confirm`, `imports/{id}/reject` | GET POST, POST, GET, POST, POST |
| `taxes?year=` | GET |

- **Collegamenti**: `PATCH connections/{id}` accetta `status` (`active`/`disconnected`), `consentExpiresAt` e
  `method`. Il metodo deve essere tra gli `integrationMethods` della piattaforma (422 altrimenti); cambiarlo azzera
  credenziali, verifica di sola lettura e consenso del metodo precedente. Così una piattaforma scollegata si ricollega
  con un altro metodo sullo stesso collegamento, senza crearne uno nuovo. Riattivare o cambiare metodo risponde 409
  se la piattaforma ha già un collegamento attivo con quel metodo, come il `POST`.
- **Categorie e ruoli**: le categorie sono dell'utente (chiave, nome, colore), ma ognuna ha un `role` che dice cosa
  contiene: `cash` (liquidità, conti deposito), `equity` (azionario diversificato), `bond` (obbligazioni), `thematic`
  (settori e temi), `crypto`, `trading`, `commodity` (oro, ETC), `real_estate`, `other`. Le regole che devono sapere
  cosa c'è in una categoria leggono il ruolo, mai la chiave: la categoria di default di uno strumento (per ruolo,
  preferendo la chiave indicata dal catalogo), le frasi delle automazioni ("se le crypto superano il 5%"), i default
  di un conto nuovo (`domain/category.rs`). `GET`/`POST`/`PATCH categories` espongono e accettano `role`; senza `role`
  il `POST` lo deduce da chiave e nome ("Obbligazioni" → `bond`, altrimenti `other`). La migrazione
  `012_category_roles` ha assegnato i ruoli alle categorie esistenti con la stessa regola. Il ruolo compare anche in
  `allocation.categories[]` del portafoglio e in `category` delle posizioni.
- `portfolio/history?range=` accetta `1m`, `3m`, `1y` (default), `ytd` (dal 1° gennaio dell'anno in corso,
  Europe/Rome) e `all`. Restituisce `change`, `contributions`, `gain`, `changePct` e `returnPct` del periodo.
  `portfolio` restituisce `month` (stessa forma, `PortfolioPeriod`) e `netContributions` del punto live (vedi "Numeri
  chiave").
- `POST transactions` e `POST transactions/{id}/reverse` rispondono 201 con `{ transaction, holding }`: la transazione
  e lo stato ricalcolato della posizione (quantità, prezzo medio, saldo, valore manuale).
- **Import CSV** (`POST imports/csv` con `{ fileName, platformId?, content }`, al massimo 2 MB e 500 righe): il parser
  riconosce separatore `;` o `,`, decimali con virgola o punto, date nei formati italiani e ISO, intestazioni in
  italiano e inglese (saltando le righe prima dell'intestazione) e il tipo di operazione (acquisto, vendita,
  dividendo, cedola, commissioni…; se manca vale `buy`, segnato come dedotto). Ogni riga è abbinata al catalogo per
  ISIN, ticker o nome con una confidenza che scende per abbinamenti deboli, campi dedotti e avvisi; le righe sotto 0,9
  si confermano solo con una quantità corretta. Ogni riga riceve un `external_id` stabile, quindi importare due volte
  lo stesso file non duplica le transazioni. `POST imports` resta per le righe già lette dal client (AI sul
  dispositivo); la revisione e la conferma sono le stesse.
- **Tasse** (`taxes?year=`): bollo pro rata, imposta fissa sui conti bancari, plusvalenze e minusvalenze con riporto,
  stima "se vendessi tutto oggi" e costi dei fondi, calcolati a ogni lettura (vedi `domain/tax.rs`).

### Piani e ribilanciamento (`/accounts/{a}/…`)
| Path | Metodi |
|---|---|
| `plans`, `plans/{id}` | GET POST, GET PATCH DELETE |
| `plans/{id}/targets`, `plans/{id}/items` | PUT, PUT |
| `plans/{id}/submit`, `approve`, `reject`, `withdraw` | POST |
| `plans/{id}/diff?against=` | GET |
| `monthly-runs`, `monthly-runs/current`, `monthly-runs/{YYYY-MM o id}` | GET, GET, GET |
| `monthly-runs/{run}/items`, `monthly-runs/{run}/items/{id}`, `monthly-runs/{run}/close` | POST, PATCH, POST |
| `monthly-runs/{run}/skip-remaining` | POST |
| `rebalance/preview`, `rebalance/apply` | POST, POST |

L'invio registra chi ha inviato (`submitted_by`/`submitted_at`) e solo lui può ritirare la versione. Lista e
dettaglio espongono `submittedBy` (id) e `submitter` (`{ id, displayName, initials, color }`), anche quando chi ha
inviato non è tra i firmatari. Ogni voce di `GET plans` porta anche `approvals`, il riepilogo delle firme
(`approved`, `pending`, `rejected` come persone, `total`, `awaitingMe`): `awaitingMe` vale se la versione è
`pending_approval`, la decisione di chi chiama è ancora `pending` e ha `plan.approve`, così il client non chiede il
dettaglio di ogni piano per sapere cosa deve firmare.

**Piano del mese**: `PATCH monthly-runs/{run}/items/{id}` con `{ state, holdingId?, recordTransaction? }`. Segnare una
voce `done` con una posizione registra l'operazione su quella posizione (titoli: `pac` se la voce ha un giorno PAC,
altrimenti `buy`, con quantità = importo / ultima quotazione, 409 senza quotazione; liquidità, depositi e valori
manuali: `deposit`; importi negativi: `sell` / `withdrawal`) e accredita gli obiettivi finanziati dalla voce del piano,
tutto nella stessa transazione. Se le fonti degli obiettivi superano l'importo della voce, l'accredito si divide in
proporzione. Togliere `done` storna la transazione (se nessuno l'ha già stornata a mano) e riprende gli accrediti. La
voce espone la transazione e la posizione collegate, e l'obiettivo quando ne finanzia uno solo; ogni voce accredita un
obiettivo al massimo una volta.

**Salta il resto del mese**: `POST monthly-runs/{run}/skip-remaining` porta a `skipped` tutte le voci non fatte
(`todo` e `paused`) in una sola transazione, registra l'evento di audit `monthly_run.items_skipped` (stati precedenti
compresi) e restituisce il mese. Su un mese chiuso risponde 409; se non resta nulla da saltare non cambia niente.
Non c'è un endpoint inverso: una voce saltata non ha transazioni né accrediti, quindi "Annulla" è un
`PATCH monthly-runs/{run}/items/{id}` per voce che la riporta allo stato precedente (`todo` o `paused`).

### Obiettivi
| Path | Metodi |
|---|---|
| `/goals` (tutta la famiglia) | GET |
| `/accounts/{a}/goals`, `/accounts/{a}/goals/{id}` | GET POST, GET PATCH DELETE |
| `/accounts/{a}/goals/{id}/archive`, `.../funding`, `.../contributions` | POST, PUT, GET POST |

`PUT .../funding` accetta solo voci del piano attivo o in bozza del conto e rifiuta con 422 una fonte che, sommata a
quelle degli altri obiettivi attivi, prenoterebbe più dell'importo mensile della voce ("Da «X» restano liberi N €/mese").
`POST /accounts/{a}/goals` accetta le stesse fonti nel campo opzionale `funding` (`[{ planItemId?, label?,
monthlyAmount }]`) e salva obiettivo e fonti in un'unica transazione: con una fonte non valida o già impegnata
(422 `exceeds_item` su `monthlyAmount`, con `params.free`) non viene creato nulla.
I versamenti nati dal piano del mese portano il riferimento alla voce.
`DELETE /accounts/{a}/goals/{id}` (204) elimina un obiettivo attivo o archiviato, senza archiviarlo prima: la conferma
spetta al client. Le fonti spariscono con l'obiettivo, quindi le voci del piano che impegnavano tornano libere; i
versamenti vengono cancellati (i soldi restano nelle posizioni) e le voci del piano del mese che lo avevano accreditato
restano come sono, senza collegamento. L'evento di audit `goal.deleted` conserva l'obiettivo, le fonti rilasciate
(`funding`, `releasedMonthly`) e quanti versamenti aveva.

### Budget (`/accounts/{a}/…`)
| Path | Metodi |
|---|---|
| `budget/{YYYY-MM}`, `budget/{YYYY-MM}/days` | GET PUT, GET |
| `budget/categories`, `budget/categories/{id}` | GET POST, PATCH DELETE |
| `expenses`, `expenses/{id}` | GET POST, PATCH DELETE |
| `recurring-costs`, `recurring-costs/{id}`, `recurring-costs/calendar?year=` | GET POST, PATCH DELETE, GET |
| `loans`, `loans/{id}`, `loans/{id}/schedule` | GET POST, GET PATCH DELETE, GET |

### Agente (`/agent/…`)
| Path | Metodi |
|---|---|
| `hub`, `usage`, `settings`, `pause`, `resume` | GET, GET, GET PUT, POST, POST |
| `automations`, `automations/parse` | GET POST, POST |
| `automations/{id}`, `automations/{id}/toggle`, `automations/{id}/run` | GET PATCH DELETE, POST, POST |
| `wakes`, `wakes/{id}` | GET POST, DELETE |
| `runs`, `runs/{id}` | GET POST, GET |
| `reports`, `reports/{id}`, `reports/{id}/read` | GET, GET, POST |
| `predictions`, `predictions/{id}/outcome` | GET, POST |
| `news?impact=` | GET |
| `memory`, `memory/{id}` | GET POST, DELETE |
| `suggestions`, `suggestions/{id}/ignore`, `suggestions/{id}/apply` | GET, POST, POST |
| `threads`, `threads/{id}`, `threads/{id}/messages` | GET POST, DELETE, GET POST |

**L'agente (D9)** legge solo i conti dove la persona ha `agent.use`; senza `balance.view` risponde in percentuali.
Le automazioni accettano solo forme note (trigger `schedule|price|weight_drift|news`, azioni
`report|suggest_rebalance|notify`): qualsiasi azione che muove denaro è rifiutata con 422. "Applica" su un
suggerimento registra la decisione e dice cosa fare, non esegue nulla. Ognuno vede le esecuzioni fatte per lui, quelle di
famiglia e quelle legate a un conto dove ha `agent.use`; le conversazioni restano private a chi le ha aperte.

- **Motore** (trait `AgentEngine`, scelto a ogni chiamata da `engine::select`): `MockEngine` deterministico (risposte
  in italiano costruite dai dati reali) oppure `OpenAiEngine` (`openai.rs`), che chiama
  `{AI_API_URL}/chat/completions` di qualsiasi API compatibile con OpenAI (OpenAI, OpenRouter, Groq, Mistral,
  Ollama, LM Studio) quando `AI_PROVIDER=openai`. `AI_API_KEY` va in `Authorization: Bearer`; vuota, nessun header.
  Con `ai_mode = on_device` si usa sempre il mock. Il messaggio di sistema (regole + compito) è stabile e viene
  prima, così i provider che mettono in cache i prefissi lo riusano. La risposta arriva come chiamata forzata alla
  funzione `answer` (`tools` + `tool_choice`, letta da `tool_calls`) con lo schema JSON del compito come parametri;
  un server che ignora i tools può rispondere con il JSON in `content`, e uno che li rifiuta con 400 viene
  richiamato senza, con lo schema nel prompt (allo stesso modo `max_tokens` diventa `max_completion_tokens` se il
  modello lo chiede). La risposta è validata e numeri, fonti e payload vengono sempre dal server; timeout 30 s, un
  nuovo tentativo su 429/5xx e sugli errori di connessione, e un errore diventa una risposta di cortesia o
  un'esecuzione fallita, mai un 500. Il costo è `usage.prompt_tokens`/`completion_tokens` ai prezzi configurati
  (`AI_PRICE_INPUT_PER_MTOK`, `AI_PRICE_OUTPUT_PER_MTOK`, USD per milione, convertiti in euro) e conta nel budget
  mensile (409 quando la chiamata lo supererebbe). Senza prezzi le chiamate costano 0 e il budget non le ferma: lo
  dice un avviso all'avvio. `agent_runs.model` e `RunDetail.model` contengono `mock` o il valore di `AI_MODEL`.
- **Privacy** (`privacy.rs`, preferenza `ai_mode` dell'utente, default `cloud_anonymized`): con `cloud_full` il
  contesto parte così com'è; con `cloud_anonymized` le persone diventano il loro ruolo ("titolare",
  "cointestatario"), i nomi dei conti spariscono, ogni importo assoluto diventa una percentuale del totale del conto,
  email e id vengono tolti. La mappatura per rimettere i valori reali nella risposta non lascia il server. Senza
  `balance.view` gli importi non partono mai, qualunque sia la modalità.
- **Spese in chat**: le domande su spese, uscite o budget ("Quanto ho speso questo mese?") ricevono le spese del mese
  in corso contro il budget variabile, i giorni che restano e le voci principali con il loro tetto. I numeri sono
  quelli di `GET budget/{month}` (stessa funzione), calcolati solo se la persona ha `account.view` e `balance.view`
  sul conto; altrimenti il mock dice che non vede gli importi. Lo stesso riepilogo entra nel contesto inviato al
  modello (sezione `budget`, con gli importi tolti in modalità anonima).
- **`POST automations/parse`** (`{ text, accountId? }`): trasforma una frase in italiano in una bozza validata
  (`name`, `trigger`, `action`, `notify`, riepilogo QUANDO / FA / AVVISA, costo) senza salvare nulla; la persona la
  rivede e la salva con `POST automations`. Se il modello non risponde o la sua bozza non è valida, regole a parole
  chiave riconoscono prezzi ("scende del 5%", "sotto 80 €"), pesi di categoria, orari e notizie; una frase non
  capita è un 422.
- **Esecuzioni** (`GET runs/{id}`): `durationMs` è `finishedAt − startedAt` ma mai meno della somma dei
  `durationMs` dei passi (il motore deterministico dichiara i passi senza aspettarli). Date e ore scritte nei testi
  dei passi e dei report usano il fuso della famiglia (`agent_settings.timezone`); i campi `startedAt`/`finishedAt`
  restano istanti RFC 3339 da formattare sul client.
- **Report** (`GET reports/{id}`): il `body` ha una forma comune descritta in OpenAPI (`AgentReportBody`).
  `summary` è sempre una lista di frasi brevi, una per riga, per ogni tipo di report (i report salvati con una
  stringa arrivano come lista di un elemento); le righe "Cosa fare" (`actions`) sono oggetti `{ text, icon, tone,
  action?: { label, link } }` e le notizie (`news`) hanno sempre `meta` e `impact` (`Impatto alto/medio/basso`). Il
  briefing mensile usa invece `actions` come schede con `id`, `title`, `body`, `cta`. I testi generati concordano il
  numero in italiano ("1 notizia", "2 notizie").
  Ogni report scritto da un'esecuzione ha `meta` ("Scritto dall'agente · dom 6 dic, 07:00 · 41 s": inizio nel fuso
  della famiglia e `durationMs` dell'esecuzione), aggiunto quando l'esecuzione viene registrata, per qualsiasi motore.
  Il report del mattino porta anche `yesterdayPct` e `weekPct` (vedi "Numeri chiave") quando esistono snapshot così
  vecchi. I titoli sono solo parole: gli importi stanno in campi propri (settimanale: `weekChange`,
  `weekContributions`, `marketTotal`, `weekPct`) e le etichette (`growth[].label`) sono parole intere; accorciarle
  spetta al client.
- **Sveglie**: ore di silenzio e limiti giornalieri si valutano nel fuso della famiglia (`agent_settings.timezone`,
  default Europe/Rome). Il job `agent-wakes` le esegue; una sveglia non eseguita diventa `skipped` e il motivo
  (pausa, ore di silenzio, limite, budget, …) va nel registro come `agent.wake_skipped`.

## Dati demo

Con `SEED_DEMO=true` l'avvio carica il catalogo (15 piattaforme, 32 strumenti con ISIN reali, ~400 giorni di prezzi
deterministici) e, se non esiste già, la famiglia dei mockup in un'unica transazione: Famiglia Rossi con Papà, Mamma,
Ethan, Carol e il Commercialista esterno; sei conti; posizioni, transazioni, piani v1–v4, budget, obiettivi e dati
dell'agente. Il seed verifica da solo che i totali tornino (Personale 12.480,35 €, aderenza 94).

| Utente | Password |
|---|---|
| `papa@demo.money-you.app` | `demo-password` |
| `mamma@demo.money-you.app` | `demo-password` |

Dove i mockup si contraddicono (vedi [05-revisione-coerenza.md](05-revisione-coerenza.md)) il seed segue le decisioni
D1–D10 e rende i dati coerenti. Le scelte principali:

- pesi del Personale 37,5 / 41,6 / 12,8 / 6,3 / 1,8 (mancavano 2 punti), che con i target danno esattamente 94;
- prezzi realistici (BTC ~91.500 €, VWCE 131,08 €), con soglie degli alert e testi dell'agente riscalati;
- totale famiglia calcolato 31.080,35 € (include Carol) invece di 29.840 €;
- reddito 3.800 € perché la formula del budget lasci ~1.009 € al piano;
- la doppia firma è sul piano del cointestato "Famiglia 2027"; date spostate al calendario 2026.

`seed_catalog` imposta anche `price_source` / `price_source_id` degli strumenti. A ogni avvio con `SEED_DEMO=true`
riscrive le quotazioni dimostrative solo se mancano o non sono più recenti di quelle del seed; con
`PRICE_PROVIDER=live` scrive solo quelle mancanti. Una quotazione arrivata da un feed non viene sostituita dai dati demo.

## Test

`cargo test -p api` esegue 160 test unitari (regole di dominio, permessi, token, TOTP, parser CSV, privacy, schedule)
e 108 test di integrazione che chiamano il router vero su PostgreSQL (auth e sicurezza, email, job, prezzi, agente con
un provider AI, collegamenti tra moduli). Ogni test registra utenti nuovi, cioè una famiglia nuova, quindi i test non si
disturbano e il database non va azzerato. Ogni modulo ha almeno un test di accesso negato (estraneo → 404,
viewer → 403). Le chiamate esterne non escono dalla macchina: i test dell'agente (`tests/agent_openai.rs`) puntano
`AI_API_URL` di ogni test a un percorso suo su un server finto locale, e le email restano nel log.

## Limiti noti e prossimi passi

| Area | Cosa manca |
|---|---|
| Job in background | Nessuna route di amministrazione: lo stato dei job (`jobs::job_status`) e l'esecuzione immediata (`jobs::run_job_now`) esistono solo nel codice, pronti per un futuro `GET /admin/jobs` |
| Integrazioni | Nessun collegamento reale a banche/broker (PSD2, API key): `connections/{id}/sync` segna solo il tentativo. Gli screenshot vengono letti sul dispositivo, non dal server. I feed `live` usano le API pubbliche di CoinGecko e Yahoo Finance, senza chiave né garanzie di servizio |
| AI | Con `on_device` il server usa il motore mock: il modello sul dispositivo è compito del client |
| Auth | Il segreto TOTP è in chiaro in `totp_factors.secret` e va cifrato con una chiave in KMS prima della produzione; la protezione dal riuso dei codici TOTP e i limiti per IP sono in memoria, quindi valgono per singolo processo; la verifica dell'email non limita ancora nessuna funzione |
| Altro | Bollo e imposta sui conti sono stime (valore di fine anno = quantità × quotazione di oggi, giacenza media dalle transazioni registrate, non dall'estratto conto) |
