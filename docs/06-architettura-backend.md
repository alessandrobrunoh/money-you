# Architettura del backend

Backend v1 di Money You: API REST in Rust che implementa il modello di [04-modello-dominio.md](04-modello-dominio.md)
e le decisioni D1–D10. Avvio e comandi: [`backend/README.md`](../backend/README.md).

## Stack

- **Rust** (edition 2024), **Axum 0.8**, **Tokio**, **tower-http** (CORS, trace, request id, timeout).
- **SeaORM 2** su **PostgreSQL 17**; entità generate dallo schema con `sea-orm-cli` (formato dense).
- Auth: **Argon2id** per le password, **JWT HS256** per gli access token, refresh token opachi (SHA-256 in DB).
- `rust_decimal` per gli importi, `validator` per gli input, `thiserror`/`anyhow` per gli errori.

## Struttura

```
backend/crates/
├── migration/   sql/NNN_contesto.{up,down}.sql  → schema in SQL puro, una migrazione per contesto
├── entity/      60 entità SeaORM generate (non si modificano a mano)
└── api/
    ├── auth/        password, token, estrattore AuthUser
    ├── authz.rs     ruoli, permessi, AccountCtx / HouseholdCtx
    ├── audit.rs     registro delle modifiche (audit_events)
    ├── domain/      regole pure condivise: valuation, position, tax, rebalance, projection, loan, month, setup
    ├── routes/      un modulo per contesto (vedi sotto)
    └── seed/        catalogo e famiglia demo
```

Ogni modulo di `routes/` dichiara i propri path completi e ne è l'unico proprietario (tabella in
`routes/mod.rs`), così i router si uniscono senza sovrapposizioni.

## Schema

Otto migrazioni, una per contesto: `001_identity`, `002_household`, `003_catalog`, `004_portfolio`, `005_plans`,
`006_budget`, `007_goals`, `008_agent`. Convenzioni:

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
| Access token | JWT di 15 minuti con `sub` (utente) e `sid` (sessione) |
| Sessione | Una per dispositivo ("Dispositivi connessi"); ogni richiesta rilegge la sessione, quindi la revoca è immediata |
| Refresh token | 32 byte casuali, salvati solo come SHA-256, **ruotati a ogni uso** |
| Strong auth | `POST /auth/strong-auth` con la password: vale 5 minuti ed è richiesta per approvazioni, chiusure, quote. Anche il login la imposta |
| PIN | Resta sul dispositivo e non arriva mai al server (D8) |

Eventi di sicurezza (registrazione, login, tentativi falliti, revoche, cambio password) vanno in `security_events`.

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
- **Decisioni a più firme**: chiusura di un cointestato, modifica quote e restrizione di un cotitolare creano una
  `approval_request` che si applica quando tutti i titolari approvano; i piani hanno il loro flusso con
  `plan_approvals`. Chi propone firma automaticamente.

## Convenzioni dell'API

- Tutto sotto `/api/v1`. JSON in camelCase. Importi come numeri JSON (esatti in DB e nei calcoli).
- Errori: `{ "error": { "code", "message", "details?" } }` con 400 `bad_request`, 401 `unauthorized`,
  403 `forbidden` (il messaggio è la chiave del permesso mancante, es. `plan.approve`, oppure
  `strong_auth_required`), 404 `not_found`, 409 `conflict` (stato non valido), 422 `validation_failed`.
- Una scrittura applicata subito risponde 200/201; se servono altre firme risponde **202** con la richiesta di approvazione.
- Ogni modifica rilevante per la famiglia scrive un evento in `audit_events` (persona, agente o sistema).

## Regole di dominio calcolate (D4)

Nulla di derivato viene salvato a mano:

- **Valutazione** (`domain/valuation.rs`): valore posizione, totale, peso per categoria, scostamento dal target,
  fuori tolleranza, `aderenza = clamp(100 − Σ|scostamento|)`.
- **Posizioni** (`domain/position.rs`): quantità, prezzo medio, saldo e valore manuale si ricalcolano dall'intero
  registro delle transazioni (append-only, con storni), quindi date retroattive e storni restano esatti.
- **Tasse** (`domain/tax.rs`): bollo 0,20%, plusvalenze realizzate 26% / 12,5% titoli di Stato / 33% crypto dal 2026,
  costi TER; stimate a richiesta, mai salvate.
- **Ribilanciamento** (`domain/rebalance.rs`): "solo versamenti" (riempie prima le categorie più sottopesate, non
  vende mai) o "completo" (arriva esattamente ai target); gli arrotondamenti preservano la somma.
- **Obiettivi** (`domain/projection.rs`): mesi al traguardo con rendimento atteso, puntualità rispetto alla scadenza,
  rata necessaria; avvisi di coerenza se i finanziamenti superano il piano (D6).
- **Budget** (D5): `reddito − costi fissi del mese − budget variabile = disponibile per il piano`, confrontato con
  l'importo mensile del piano attivo.
- **Prestiti** (`domain/loan.rs`): ammortamento alla francese.

## Endpoint

Tutti i path sono relativi a `/api/v1`; `{a}` è `{account_id}`.

### Auth
`POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `GET /auth/me` ·
`GET /auth/sessions` · `DELETE /auth/sessions/{id}` · `POST /auth/sessions/revoke-others` ·
`POST /auth/strong-auth` · `POST /auth/password` · `GET /health`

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
| `/approvals`, `/approvals/{id}`, `/approvals/{id}/decide` | GET, GET, POST |
| `/accounts/{a}/audit` | GET |
| `/me/preferences` | GET PATCH |
| `/notifications`, `/notifications/{id}/read`, `/notifications/read-all` | GET, POST, POST |

### Catalogo
`GET /platforms` · `GET /instruments?q=&kind=` · `GET /instruments/{id}` · `GET /instruments/{id}/prices?from=&to=`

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
| `imports`, `imports/{id}`, `imports/{id}/confirm`, `imports/{id}/reject` | GET POST, GET, POST, POST |
| `taxes?year=` | GET |

### Piani e ribilanciamento (`/accounts/{a}/…`)
| Path | Metodi |
|---|---|
| `plans`, `plans/{id}` | GET POST, GET PATCH DELETE |
| `plans/{id}/targets`, `plans/{id}/items` | PUT, PUT |
| `plans/{id}/submit`, `approve`, `reject`, `withdraw` | POST |
| `plans/{id}/diff?against=` | GET |
| `monthly-runs`, `monthly-runs/current`, `monthly-runs/{YYYY-MM o id}` | GET, GET, GET |
| `monthly-runs/{run}/items`, `monthly-runs/{run}/items/{id}`, `monthly-runs/{run}/close` | POST, PATCH, POST |
| `rebalance/preview`, `rebalance/apply` | POST, POST |

### Obiettivi
`GET /goals` (tutta la famiglia) · `/accounts/{a}/goals` GET POST · `/accounts/{a}/goals/{id}` GET PATCH ·
`.../archive` POST · `.../funding` PUT · `.../contributions` GET POST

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
| `automations`, `automations/{id}`, `automations/{id}/toggle`, `automations/{id}/run` | GET POST, GET PATCH DELETE, POST, POST |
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
suggerimento registra la decisione e dice cosa fare, non esegue nulla. In v1 il ragionamento è un `MockEngine`
deterministico (risposte in italiano costruite dai dati reali) dietro il trait `AgentEngine`, sostituibile con un
modello vero senza toccare gli handler.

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

`seed_catalog` riscrive le quotazioni a ogni avvio con `SEED_DEMO=true`: è un catalogo dimostrativo, non un feed di prezzi.

## Test

`cargo test -p api` esegue 84 test unitari (regole di dominio, permessi, token) e 61 test di integrazione che
chiamano il router vero su PostgreSQL. Ogni test registra utenti nuovi, cioè una famiglia nuova, quindi i test non
si disturbano e il database non va azzerato. Ogni modulo ha almeno un test di accesso negato (estraneo → 404,
viewer → 403).

## Limiti noti e prossimi passi

| Area | Cosa manca |
|---|---|
| Job in background | Nessuno scheduler: le sveglie dell'agente non partono da sole, i piani `scheduled` si attivano solo quando qualcuno apre piani/mese/ribilanciamento, gli snapshot vanno chiamati (`POST portfolio/snapshots`) |
| Integrazioni | Nessun collegamento reale a banche/broker (PSD2, API key), nessun parsing di CSV o screenshot, nessun feed di prezzi |
| AI | Motore mock; manca un provider vero e la modalità anonimizzata |
| Auth | TOTP e codici di recupero (tabelle pronte, endpoint assenti), verifica email, rilevamento del riuso dei refresh token, rate limiting |
| Schema | `agent_runs.account_id` (condividere le esecuzioni con chi vede il conto), `memory_entries.created_by`, fuso orario della famiglia per ore di silenzio e limiti giornalieri, `plan_versions.submitted_by`, `suggestions.ignored_until` |
| Collegamenti tra moduli | Segnare "fatto" una voce del mese non crea la transazione né il versamento sull'obiettivo; le politiche del conto figlio non richiedono l'approvazione degli altri tutori |
| Frontend | L'app Angular usa ancora i mock: il prossimo passo è un client HTTP che sostituisca gli store |
| Altro | Bollo senza pro rata e senza imposta fissa sui conti; minusvalenze pregresse non gestite; nessuna OpenAPI generata |
