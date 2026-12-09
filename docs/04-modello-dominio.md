# Modello di dominio

Sintesi delle entità emerse dalle schede di area ([features/](features/)), unificate e già decise per il backend v1.
Lo schema fisico (tabelle e colonne) è in `backend/crates/migration` e nel documento [06-architettura-backend.md](06-architettura-backend.md).

## Decisioni che cambiano il modello rispetto ai mockup

Le schede hanno trovato contraddizioni che non si possono lasciare aperte nel backend. Per la v1 si adotta:

| # | Decisione | Perché |
|---|---|---|
| D1 | **I dati vivono sul server** (PostgreSQL, cifratura a riposo e in transito). Lo "zero-knowledge" dei mockup non è v1. | Agente notturno, report, notizie per asset, sync API/PSD2 e AI in cloud richiedono che il server legga i dati (scheda 01). |
| D2 | **L'app non muove denaro.** Niente esecuzione di ordini, prelievi o pagamenti; "versare" significa *registrare*. Link regalo e ruolo "può versare" restano fuori dalla v1. | Muovere denaro implica licenze PSD2/AML (scheda 08). |
| D3 | **Il piano separa stock e flussi**: `allocation_targets` (patrimonio desiderato per categoria) e `plan_items` (dove vanno i versamenti mensili). | I mockup trattano le due cose come una (scheda 04). |
| D4 | **Una sola verità per il portafoglio**: le posizioni (`holdings`) appartengono a un conto, hanno sempre una categoria, e totali/allocazione/aderenza sono **calcolati**, mai salvati a mano. | Quattro serie di dati diverse nei mockup (scheda 02/03). |
| D5 | **Il budget è "spese"; i versamenti del piano sono "risparmio"**: `reddito − costi fissi − budget variabile = disponibile per il piano`. | 4.2 e 5.1 usano gli stessi 1.450 € per due cose (scheda 05). |
| D6 | **Gli obiettivi si finanziano da voci del piano** (`goal_funding_sources → plan_items`) e il saldo dell'obiettivo è una quota "etichettata" di posizioni reali, non soldi aggiuntivi. | La somma degli obiettivi supera la liquidità reale (scheda 06). |
| D7 | **Accesso per conto con grant** (RBAC + condizioni), tenant = famiglia. Proprietà (quote) separata dall'accesso. | Scheda 08. |
| D8 | **Due livelli separati**: il server chiede una *strong auth* recente (password o codice TOTP, valida 5 minuti sulla sessione) per le azioni sensibili e registra le approvazioni; il **PIN è solo locale** e sblocca l'app su quel dispositivo, senza mai arrivare al server. | Il PIN a 6 cifre lato server sarebbe attaccabile (scheda 01). |
| D9 | **L'agente agisce con i permessi della persona per cui lavora** e ogni sua azione dispositiva diventa una *proposta* da approvare. | Principio "propone, non esegue". |
| D10 | Importi `NUMERIC(18,4)` in euro (`rust_decimal`), percentuali `NUMERIC(7,4)` in punti percentuali, date di competenza mensile come `DATE` al giorno 1. | Evita errori di arrotondamento. |

### Come sono state applicate

Backend e frontend ora implementano queste decisioni. Dove la pratica ha precisato o cambiato la decisione:

| # | In pratica |
|---|---|
| D1 | I testi "zero-knowledge" e "dati cifrati sul telefono" sono stati tolti dall'app. Il service worker non mette mai in cache le risposte dell'API; per l'uso offline in sola lettura l'app ne tiene una copia cifrata in IndexedDB, cancellata all'uscita ([Uso offline](01-architettura-frontend.md#uso-offline)). La **modalità AI** (`UserPreferences.ai_mode`) decide cosa vede il modello: `on_device` non chiama mai un modello cloud e usa il motore deterministico **del server** (non gira sul telefono, nonostante il nome), `cloud_anonymized` toglie nomi e trasforma gli importi in percentuali, `cloud_full` manda i dati completi. |
| D2 | Il ruolo "Può versare" è un `viewer` con l'override `portfolio.write`: può *registrare* versamenti e acquisti, non muovere soldi. Il link regalo del conto figlio non ha endpoint ("Condividi" non fa nulla). Il permesso "Vendere e prelevare" dei mockup non esiste. |
| D4 | Totali, allocazione, scostamenti e aderenza arrivano dal server (`/accounts/{a}/portfolio`); alcune metriche derivate (statistiche, rischio) sono ancora calcolate nel frontend dallo storico ([01](01-architettura-frontend.md#limiti-noti-del-frontend)). |
| D5 | Il server calcola `availableForPlan`, `planGap` e `planExceedsAvailable`; il costruttore del piano (4.2) usa `availableForPlan`, il budget (5.1) non mostra ancora lo scarto. |
| D6 | Le fonti di finanziamento puntano a voci del piano attivo e il server segnala le incoerenze; **spuntare una voce del piano del mese accredita gli obiettivi** che finanzia (e toglierla lo annulla). Non c'è ancora il controllo che la somma dei saldi degli obiettivi non superi le posizioni reali. |
| D7 | I permessi atomici sono 12: `account.view`, `balance.view`, `reports.view`, `portfolio.write`, `plan.edit`, `plan.approve`, `budget.edit`, `goals.edit`, `agent.use`, `agent.approve`, `members.manage`, `account.manage`. Arrivano al frontend in `/auth/me` per ogni conto e le schermate li usano con `session.can()` per mostrare o nascondere le azioni. Le quote di proprietà richiedono `account.manage` (non esiste un permesso `shares.edit`). Nei conti condivisi quote, permessi e chiusura tornano **202** con una `ApprovalRequest` da firmare. |
| D8 | **Strong auth**: il server risponde `403 strong_auth_required`; il componente condiviso `StrongAuthSheet` chiede password o codice TOTP, chiama `POST /auth/strong-auth` e riprova l'azione una volta. Serve per inviare/firmare piani, salvare target, applicare proposte, creare conti, invitare, cambiare quote e permessi, chiudere conti, gestire la 2FA. **PIN del dispositivo**: facoltativo, impostato in 1.9; in `localStorage` c'è solo un hash PBKDF2-SHA256 con sale per utente; blocca l'app alla riapertura e dopo un tempo in background; dopo 3 errori l'attesa cresce, al 10° il PIN viene dimenticato e la persona esce. L'approvazione dei piani **non** passa più dal PIN (4.3 non porta più a 1.7). |
| D9 | Le proposte dell'agente (`Suggestion`) si applicano o ignorano con `agent.approve` + strong auth; il server registra la decisione e restituisce un `nextStep` (la schermata dove l'utente fa la modifica). Solo "Aggiungi al piano" scrive davvero una voce nel piano del mese; le pause non modificano il piano da sole. |

## Contesti

```mermaid
flowchart LR
  ID["Identità<br/>utenti, sessioni, 2FA"] --> HH["Famiglia<br/>persone, conti, grant"]
  HH --> PF["Portafoglio<br/>collegamenti, posizioni, transazioni"]
  CAT["Catalogo<br/>piattaforme, strumenti, prezzi"] --> PF
  PF --> PL["Piani<br/>versioni, target, voci, mese"]
  HH --> BU["Budget<br/>mesi, categorie, costi, prestiti"]
  PL --> GO["Obiettivi"]
  PF --> AG["Agente<br/>automazioni, esecuzioni, report, memoria"]
  PL --> AG
  CAT --> AG
```

## Identità

| Entità | Campi principali | Note |
|---|---|---|
| `User` | email, password_hash (Argon2id), email_verified_at, totp_enabled | Una per adulto con login |
| `Session` | user_id, device_name, platform, refresh_token_hash, last_seen_at, expires_at, revoked_at | Un dispositivo = una sessione; "Dispositivi connessi" (1.9). Il refresh token ruota a ogni uso; il riuso di uno vecchio revoca la sessione |
| `TotpFactor` | user_id, secret (cifrato), confirmed_at | 2FA (1.5) |
| `RecoveryCode` | user_id, code_hash, used_at | 10 codici monouso |
| `UserPreferences` | active_account_id, hide_amounts, ai_mode | 1.8, 1.10, 2.1 |
| `SecurityEvent` | user_id, kind, ip, user_agent, at | Audit di sicurezza |

## Famiglia e accessi

| Entità | Campi principali | Note |
|---|---|---|
| `Household` | name, created_by | Tenant |
| `Person` | household_id, user_id?, display_name, initials, color, birth_date?, kind (adult/minor) | Anche senza login (figli) |
| `Account` | household_id, name, kind (personal/joint/child/sandbox), status, is_simulated, beneficiary_person_id? | `sandbox` escluso dai totali |
| `AccountGrant` | account_id, person_id, role, permission_overrides (jsonb), approval_threshold?, expires_at?, status | Default deny |
| `OwnershipShare` | account_id, person_id, share_bp (somma 10000), valid_from/to | Fisco, "Di chi è" |
| `Guardianship` | account_id, guardian_person_id | Conti figli |
| `ChildAccountPolicy` | withdraw_approvals, beneficiary_view_age, transfer_age, target_amount, monthly_contribution | 8.6 |
| `Invitation` | account_id, email, role, overrides, access_expires_at, invite_expires_at, token_hash, status | 8.5 |
| `ApprovalRequest` / `ApprovalDecision` | action, payload, required approvers, min approvals, status | Doppia firma su quote, permessi e chiusura dei conti condivisi (risposta 202); i piani usano `PlanApproval` |
| `AuditEvent` | household_id, account_id?, actor_kind (person/agent/system), action, before/after | Tutto ciò che cambia stato |

Ruoli: `owner`, `co_owner`, `viewer`, `guardian`, `beneficiary`. Permessi atomici e tabella ruoli → permessi nella scheda 08.

## Catalogo e mercati

| Entità | Campi principali |
|---|---|
| `Platform` | name, kind (bank/broker/exchange/wallet/pension), integration_methods[], initials, color |
| `Instrument` | name, isin?, ticker, type (etf/etc/stock/crypto/bond/fund/cash), currency, ter?, distribution (acc/dist), default_category, tax_regime |
| `PriceBar` | instrument_id, day, close (EUR) | Serie storica giornaliera |
| `Quote` | instrument_id, price, change_pct_day, as_of | Ultimo prezzo |

## Portafoglio

| Entità | Campi principali | Note |
|---|---|---|
| `AssetCategory` | account_id, key (liquidita, etf-core, …), label, color, sort | Personalizzabile per conto |
| `Connection` | account_id, platform_id, method (api_key/psd2/csv/screenshot_ai/manual/wallet), status, last_sync_at, consent_expires_at?, verified_read_only | Credenziali mai in chiaro |
| `Holding` | account_id, platform_id, connection_id?, instrument_id?, category_id, name, location, kind (security/cash/deposit/manual), quantity?, avg_price?, balance?, manual_value?, interest_rate? | Posizione |
| `Transaction` | holding_id, kind (buy/sell/pac/gift/deposit/withdrawal/interest/fee/value_update/…), trade_date, quantity?, unit_price?, amount, fees, taxes, source, external_id? | Append-only |
| `RecurringInvestment` | account_id, instrument_id, platform_id, amount, day_of_month, active | PAC |
| `PortfolioSnapshot` | account_id, day, total_value, net_contributions, by_category (jsonb) | Base di statistiche, TWR, drawdown |
| `PriceAlert` | account_id, instrument_id, kind (below/above/weight), threshold, active, last_triggered_at | 2.6 |
| `ImportBatch` / `ImportRow` | source file, rows con confidenza, stato (pending/confirmed/rejected) | 3.7 |

Valori derivati principali:

- `valore_holding = quantity × prezzo` (security) · `balance` (cash/deposit) · `manual_value` (manual)
- `totale_conto = Σ valore_holding`; `peso_categoria = Σ valore categoria / totale × 100`
- `scostamento = peso − target` (punti); fuori target se `|scostamento| ≥ tolleranza`
- `aderenza = clamp(100 − Σ|scostamento|, 0, 100)` (dà 94 con i dati dei mockup)
- rendimenti: TWR su `PortfolioSnapshot` (formule nella scheda 02)

## Piani

| Entità | Campi principali | Note |
|---|---|---|
| `PlanVersion` | account_id, number, name, status (draft/pending_approval/scheduled/active/archived/rejected/withdrawn), monthly_amount, effective_from/to, based_on_id | v1, v2… |
| `AllocationTarget` | plan_version_id, category_id, target_pct | Stock (D3) |
| `PlanSettings` | tolerance_pts per versione | ±2 pt |
| `PlanItem` | plan_version_id, kind (spending/savings/investment/trading), label, category_id, instrument_id?, platform_id?, pct o amount, pac_day? | Flussi (D3) |
| `PlanApproval` | plan_version_id, person_id, decision, decided_at, method | Multi-firma |
| `MonthlyRun` / `MonthlyRunItem` | month, status; item: amount congelato, state (todo/done/paused/skipped), source | Piano del mese (4.4) |

Ribilanciamento (4.6): **calcolato** a richiesta da target, valori attuali e importo disponibile; non si salva finché
l'utente non lo trasforma in voci del mese.

## Budget, costi e tasse

| Entità | Campi principali |
|---|---|
| `BudgetMonth` | account_id, month, expected_income, variable_budget |
| `BudgetCategory` | account_id, label, icon, monthly_cap |
| `Expense` | account_id, budget_category_id?, day, amount, description, source | Spese (manuali o da sync) |
| `RecurringCost` | account_id, group, label, amount, frequency, due_months[], due_day, is_estimate, loan_id?, investment_related |
| `Loan` | account_id, title, lender, principal, tan, taeg, instalments, instalment_amount, first_due_date |
| Tasse e costi | **calcolati** da posizioni, transazioni e regole fiscali (bollo 0,20%, capital gain 26% / 12,5% / 33% crypto 2026) |

## Obiettivi

| Entità | Campi principali |
|---|---|
| `Goal` | account_id, name, icon, target_amount, deadline (mese), kind (standard/emergency_fund/retirement), holding_policy, expected_return_pct, saved_amount, achieved_at, archived_at |
| `GoalFundingSource` | goal_id, plan_item_id?, label, monthly_amount |
| `GoalContribution` | goal_id, day, amount, note |

## Agente

| Entità | Campi principali | Note |
|---|---|---|
| `AgentSettings` | household/account, monthly_budget_eur, max_wakes_per_day, quiet_hours, paused_until | 7.1, 7.10 |
| `Automation` | name, prompt, trigger (jsonb QUANDO), action (jsonb FA), notify (jsonb AVVISA), enabled | 7.11 |
| `Wake` | automation_id?, kind (scheduled/market/autonomous), scheduled_at, status | Sveglie (7.10) |
| `AgentRun` | wake_id?, trigger_label, status, started_at, finished_at, cost_eur, conclusion | Esecuzioni (7.4) |
| `AgentRunStep` / `AgentRunSource` | run_id, title, detail, duration; fonti con url, publisher | |
| `Article` / `ArticleImpact` | articoli globali; impatto per strumento e livello (alto/medio/basso) | Notizie (7.9) |
| `Report` | kind (morning/weekly/special/briefing), number, period, title, body (jsonb), created_at | 7.5–7.8 |
| `Prediction` | report_id?, statement, confidence, check_by, outcome (pending/right/wrong) | Previsioni verificate |
| `MemoryEntry` | kind (preference/pattern), text, source, confidence | 7.12 |
| `Suggestion` | kind, payload, status (open/ignored/applied), resolved_by | Briefing, callout Home |
| `ChatThread` / `ChatMessage` | role (user/agent), content, rich payload (jsonb) | 7.2 |
| `Notification` | person_id, title, body, link, read_at | |
| `AiUsage` | account/household, month, cost_eur, calls | Budget AI |
