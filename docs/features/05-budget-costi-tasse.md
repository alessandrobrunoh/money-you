# Budget, costi e tasse (5.1–5.6)

## Scopo

Quest'area risponde a tre domande che precedono e condizionano il piano di investimento (area 4):

1. **Quanto posso mettere da parte questo mese?** Entrate previste − costi fissi − budget variabile = disponibile per il
   piano (5.1, decisione D5), con i costi fissi spiegati in dettaglio (5.2) e i prestiti con il loro piano di
   ammortamento (5.3).
2. **Quanto mi costano gli investimenti?** TER dei fondi, commissioni, abbonamenti a strumenti/servizi, imposta di bollo,
   accantonamento per le plusvalenze (5.5), proiettati a 20 anni nel simulatore (5.6).
3. **Quante tasse pagherei e cosa devo dichiarare?** Imposte stimate "se vendessi tutto oggi", costi annui, quadri RW/RT,
   report per il commercialista (5.4), sulle regole fiscali italiane 2026.

Utenti: chi gestisce le finanze di casa (titolare, co-titolare). L'agente AI interviene con suggerimenti (ridurre tetti,
ETF più economico, disdire abbonamenti poco usati).

Tutte le schermate lavorano sul **conto attivo** (`SessionService.activeAccountId`): cambiando conto in 8.1 si ricaricano
budget, costi, prestiti e tasse di quel conto. Le letture richiedono `account.view` + `balance.view`; le modifiche
`budget.edit` (lato client `BudgetApi.canEdit = session.can('budget.edit')`: senza permesso matita, "Modifica",
"Riduci tetti", FAB e sheet di modifica non compaiono).

Accesso: 5.4 si apre dalla scorciatoia "Tasse" della Home; 5.1 solo dalla scorciatoia "Budget" della PWA installata
(`public/manifest.webmanifest`); 5.3 da 5.2; 5.6 da 5.5. 5.2 e 5.5 restano **senza link in ingresso** (solo dall'indice
delle schermate di sviluppo `/screens`).

## Dati: `BudgetApi`

Sorgenti: `src/app/features/budget/data/budget-api.ts`, `budget.dto.ts`, `budget-format.ts`, `loans.ts`,
`cost-simulator.ts`.

`BudgetApi` (root) espone quattro letture `httpResource` legate al conto attivo e condivise da tutte le schermate
dell'area. Ogni risorsa parte solo quando una schermata la chiede con `use('budget' | 'recurring' | 'loans' | 'taxes')`
nel costruttore; se è già caricata viene ricaricata, così tornando su una schermata i dati sono freschi.

| Lettura | Endpoint | Usata da |
|---|---|---|
| `budget` | `GET /accounts/{id}/budget/{YYYY-MM}` (mese corrente) | 5.1, 5.5, 5.6 |
| `recurring` | `GET /accounts/{id}/recurring-costs` | 5.2, 5.5, 5.6 |
| `loans` | `GET /accounts/{id}/loans` | 5.2, 5.3 |
| `taxes` | `GET /accounts/{id}/taxes?year={anno corrente}` | 5.4, 5.5, 5.6 |

Il dettaglio di un prestito usa `loanResources()` (stesso file): `GET /accounts/{id}/loans/{loanId}` e, solo quando si apre
"Tutte", `GET /accounts/{id}/loans/{loanId}/schedule`.

Le scritture passano da `ApiClient` e ricaricano ciò che toccano: `saveMonth()` (`PUT /budget/{mese}`), `saveCaps()`
(`PATCH /budget/categories/{id}` per ogni tetto cambiato), `createRecurring` / `updateRecurring` / `deleteRecurring`
(`POST` / `PATCH` / `DELETE /recurring-costs[/{id}]`, che ricaricano anche il mese perché i ricorrenti alimentano i costi
fissi). Gli errori si mostrano con `errorMessage()` in un callout o sotto il form.

Restano calcolati **nel client**, perché il backend non ha un endpoint (ogni punto è commentato nel codice):

- il taglio dei tetti di "Riduci tetti" (5.1) e la soglia "costi fissi ≤ 42% delle entrate" (`FIXED_COSTS_TARGET_PCT`);
- il prossimo costo grosso e l'accantonamento mensile per gli annuali (5.2, `nextDueDate()`);
- la stima di un'estinzione anticipata del prestito (5.3, `data/loans.ts`);
- il suggerimento "ETF più costoso" e l'export per il commercialista, che è ancora finto (5.4);
- la proiezione "tagliando gli abbonamenti" (5.5) e l'intero simulatore (5.6, `data/cost-simulator.ts`).

## Schermate

### 5.1 Budget mensile (Budget di dicembre) — `/budget`

Sorgenti: `src/app/features/budget/pages/budget-page/*`; dati `budget` (`BudgetSummaryDto`).

- **A cosa serve**: controllare la spesa variabile del mese rispetto ai tetti per categoria e vedere quanto resterà per il piano.
- **Cosa mostra** (tutti i numeri arrivano dal server)
  - Hero "Restano da spendere" `remainingBudget` "su `variableBudget` di budget variabile", anello con i giorni passati
    (`daysPassed`) e riempimento pari a `spentPct`, barra ondulata, "Speso `totalSpent` · N giorni passati su `daysInMonth`".
  - "Il mese in breve": Entrate previste (`expectedIncome`, con nota "Come a novembre" se ereditate da un mese precedente,
    "Non ancora impostate" se di default), Costi fissi (`fixedCostsTotal`, con le parole dei gruppi presenti: "Affitto,
    bollette, rate, tasse"), Budget variabile, "Risparmio previsto → investimenti" = `availableForPlan` (D5).
  - Callout di errore quando una categoria sfora: "Svago ha già superato il tetto di € 70. Se continui così, a fine mese
    non resta nulla da investire." con azione "Riduci tetti".
  - "Categorie · tetto in €": categorie del conto con speso/tetto e barra colorata per `status` (`ok` / `warning` / `over`).
  - Callout "Costi fissi al X% delle entrate. Obiettivo: non oltre il 42% delle entrate." (`fixedCostsPctOfIncome` dal
    server, soglia locale; il callout diventa warning sopra soglia).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `edit` "Modifica budget" (top bar, con `budget.edit`) | sheet con Entrate previste e Budget variabile → `PUT /accounts/{id}/budget/{mese}`; i mesi successivi senza valori propri li ereditano |
| "Riduci tetti" (con `budget.edit`) | calcola il taglio nel client, salva i nuovi tetti (`PATCH .../budget/categories/{id}`) e il budget variabile ridotto (`PUT .../budget/{mese}`); il callout diventa verde con "Annulla" |
| "Annulla" | rimette tetti e budget di prima con le stesse chiamate (solo finché si resta sulla pagina) |
| "Modifica" nell'intestazione Categorie (con `budget.edit`) | sheet con un campo per tetto; salva solo i tetti cambiati |
| Righe categoria | non cliccabili (nessun elenco movimenti) |

- **Logica e regole** (`budget-page.ts`)
  - Speso, rimanente, % e stato categoria sono calcolati dal server (`usedPct`, soglia warning 75%).
  - `availableForPlan = expectedIncome − fixedCostsTotal − variableBudget` (D5), calcolato sul **tetto**, non sulla spesa
    reale. Il server restituisce anche `planMonthlyAmount`, `planGap` e `planExceedsAvailable` (il piano attivo supera il
    disponibile), che la pagina oggi **non mostra**.
  - `reduceCaps()`: per ogni categoria con `spent < cap`, `delta = floor((cap − spent) × 0,5 / 10) × 10`
    (`CAP_REDUCTION_SHARE = 0.5`); il budget variabile scende della somma dei `delta`. Le categorie già sforate non vengono
    toccate. È una regola del client: le scritture sono una `PATCH` per categoria più una `PUT` del mese, non atomiche.
  - Parsing degli importi con `parseItNumber()` (formato italiano); importi negativi rifiutati.
  - Le categorie non si possono creare né eliminare da qui, anche se il backend ha `POST/DELETE /budget/categories`.

### 5.2 Costi ricorrenti — `/budget/recurring`

Sorgenti: `pages/recurring-costs-page/recurring-costs-page.*`, `recurring-cost-sheet.*`; dati `recurring` + `loans`.

- **A cosa serve**: elenco dei costi previsti ("Previsti, non da ricordare"), mensili e annuali, raggruppati per tipo, con il
  prossimo costo grosso da accantonare.
- **Cosa mostra**
  - Filtro "Mensili / Annuali / Tutti" (default Tutti).
  - Card "Al mese" e "All'anno".
  - "Dove vanno": barra impilata e legenda per gruppo.
  - Gruppi in ordine mockup: **Casa** (gruppi API `home`, `utilities`, `insurance`), **Prestiti**, **Tasse**,
    **Abbonamenti**, poi **Investimenti** e **Altro**. Badge `€/mese`, oppure `€/anno` se il gruppo ha solo costi annuali.
  - Dettaglio riga: "Ogni 1 del mese", "Annuale · marzo", "Giugno e novembre", "· stima", "· in pausa"; per le rate di un
    prestito "38 rate restanti su 60 · fino a gen 2030" (dal prestito collegato).
  - Callout: "Prossimo grosso costo: TARI 205 € il 16 dicembre. Accantonati 140 €/mese per gli annuali."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Filtro periodicità | filtra le voci e ricalcola totali, badge e barra |
| Riga di una rata (`loanId`) | `/budget/loans/{loanId}` (5.3) |
| Altre righe (con `budget.edit`) | sheet di modifica: `PATCH /accounts/{id}/recurring-costs/{costId}`; "Elimina" con conferma → `DELETE` |
| FAB "Nuovo costo" (con `budget.edit`) | stesso sheet vuoto → `POST /accounts/{id}/recurring-costs` |

- **Logica e regole** (`recurring-costs-page.ts`, `recurring-cost-sheet.ts`)
  - Il server calcola per ogni voce `monthlyEquivalent` e `yearlyTotal`; i costi `active: false` sono elencati ma non contati.
  - Vista **Tutti**: `monthly = Σ monthlyEquivalent`, `yearly = Σ yearlyTotal`. Vista **Mensili**: somma delle voci mensili,
    `yearly = monthly × 12`. Vista **Annuali**: somma dei totali annui delle voci non mensili, `monthly = round(yearly / 12)`.
  - Lo sheet gestisce gruppo, importo, periodicità (`monthly`, `bimonthly`, `quarterly`, `semiannual`, `annual`), mesi di
    scadenza (il numero richiesto per periodicità è `DUE_MONTH_COUNT`, come nel backend), giorno, stima, "legato agli
    investimenti" (compare in 5.5), attivo.
  - Prossimo costo grosso e accantonamento: calcolati **nel client** dalla lista (`nextDueDate()` sulle voci non mensili;
    accantonamento = `Σ yearlyTotal non mensili / 12`). L'endpoint `GET /recurring-costs/calendar` esiste ma non è usato.

### 5.3 Dettaglio prestito — `/budget/loans/:id`

Sorgenti: `pages/loan-detail-page/*`, `data/loans.ts`; dati `loanResources()` + `loans`.

- **A cosa serve**: stato di un finanziamento: debito residuo, rate pagate, interessi, prossime rate con quota
  capitale/interessi, simulazione di un'estinzione parziale anticipata.
- **Cosa mostra** (dal server, `LoanDetailDto`)
  - Hero "Debito residuo" `residual` "di `principal`", anello `paidPct`, 30 pillole, "N rate pagate su M · ultima il …".
  - KPI: Rata, TAN, TAEG.
  - Callout warning se il server segnala che la rata salvata non corrisponde a quella calcolata da capitale, TAN e durata
    (`warning`).
  - "Interessi totali che pagherai": donut con già pagati / ancora da pagare.
  - Callout agente "Anticipando 2.000 € ora risparmi … di interessi e finisci N mesi prima." con "Simula".
  - "Prossime rate" (`nextInstalments`) con split capitale/interessi; "Tutte" carica il piano completo (`/schedule`) e
    mostra tutte le rate rimanenti.
  - Nota "incluso nei costi fissi del budget" quando il prestito ha una voce ricorrente collegata (`recurringCostId`).
  - Bottom sheet "Simula un anticipo": slider 0 → debito residuo (passo 250 €), interessi risparmiati, mesi in meno.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Back | `/budget/recurring` |
| `more_vert` | **no-op** |
| "Simula" | apre il bottom sheet |
| Slider anticipo | ricalcola risparmio e mesi |
| "Tutte" / "Solo le prossime" | carica / nasconde il piano completo |
| "Fatto" | chiude il sheet (nessuna richiesta di estinzione, nessun salvataggio) |

- **Logica e regole**
  - Residuo, rate pagate, interessi e piano di ammortamento alla francese sono **calcolati dal server** da capitale, TAN,
    numero di rate e data della prima rata (D4: niente valori salvati a mano).
  - Se `:id` non è un UUID (es. l'esempio dell'indice `budget/loans/auto`), la pagina usa il primo prestito del conto.
  - Anticipo: **calcolato nel client** (`data/loans.ts`), con lo stesso ammortamento alla francese e la rata invariata:
    `monthsToRepay(R, A, TAN) = −ln(1 − r·R / A) / ln(1 + r)`, `interessi = mesi × rata − residuo`, risparmio = differenza,
    mesi guadagnati = `floor(prima − dopo)`. Il suggerimento è `min(2.000, residuo arrotondato a 250)`. La vecchia
    ricalibrazione sul numero del mockup non c'è più.

### 5.4 Tasse e costi — `/taxes`

Sorgenti: `pages/taxes-page/*`; dati `taxes` (`TaxReportDto`, `backend/crates/api/src/routes/portfolio/taxes.rs`).

- **A cosa serve**: stimare l'imposta sulle plusvalenze latenti, mostrare i costi annui ricorrenti del portafoglio, preparare la
  dichiarazione dei redditi.
- **Cosa mostra**
  - Hero "Se vendessi tutto oggi ≈ X € di imposte stimate" (`unrealized.totalTax`) con barra per regime.
  - Una riga per regime fiscale delle plusvalenze latenti (`standard` 26%, `government_bond` 12,5%, `crypto` 33% "senza
    franchigia"), con "guadagno / minusvalenza · aliquota"; più "Minusvalenze da compensare" (`lossesCarriedForward` se il
    server lo manda, altrimenti le perdite nette realizzate nell'anno).
  - "Costi annui" con `totals.annualCostsPct` del patrimonio: Costi ETF (TER, `fundCosts.amount`), Bollo / IVAFE 0,2%
    (`stampDuty.securities`), Bollo crypto (IC-CRIPTO, `stampDuty.crypto`), Bollo conti correnti (34,20 € pro rata, solo
    se presente).
  - Callout agente sul fondo con il TER più alto, se ≥ 0,5% (calcolato nel client dalle righe `fundCosts.lines`).
  - "Dichiarazione dei redditi": Quadro RW, Quadro RT ("Guadagni realizzati nel 2026: …" dalla somma di `realized.lines`),
    "Report per il commercialista".
  - Disclaimer: le `notes` del server, con un testo di riserva.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `download` in top bar / "Esporta" | **finta esportazione** (fallback locale): `idle → busy (900 ms) → done`; nessun file, non esiste un endpoint di export |
| "Più tardi" | nasconde il suggerimento (non persistito) |
| "Confronta" | `/agent/chat` (senza contesto) |
| Quadro RW, Quadro RT (con chevron) | **no-op** |

- **Logica e regole**: tutto è calcolato dal server a ogni lettura, mai salvato (regole 2026 in
  `backend/crates/api/src/domain/tax.rs`): bollo 0,20% pro rata sui giorni di detenzione, IC-CRIPTO 0,20%, bollo fisso di
  34,20 € sui conti con giacenza media sopra 5.000 €, plusvalenze realizzate ricostruite a costo medio con distinzione tra
  redditi di capitale (ETF/fondi) e redditi diversi, minusvalenze riportabili per 4 anni, TER come `valore × TER` (già nel
  NAV). Il DTO del client è tollerante ai campi nuovi (`carriedLossesUsed`, `bankAccounts`, `lossesCarriedForward` opzionali).

### 5.5 Costi degli investimenti (Costi mensili) — `/costs`

Sorgenti: `pages/investment-costs-page/*`; dati `recurring` + `taxes` + `budget`.

- **A cosa serve**: rendere visibili, in euro al mese, tutti i costi che erodono il rendimento, inclusi gli abbonamenti.
- **Cosa mostra**
  - Top bar "Costi mensili" con il nome del conto attivo come sottotitolo.
  - Hero "Totale al mese · dicembre", "≈ X € / anno", "Y% di quanto versi ogni mese · Z% del patrimonio l'anno", barra per tipo.
  - Quattro tile: Abbonamenti, Tasse accantonate, Costi dei fondi, Broker e cambio.
  - Sezioni costruite dai dati:
    - **Abbonamenti**: voci ricorrenti `investmentRelated` del gruppo `subscriptions`, al loro `monthlyEquivalent`.
    - **Costi di investimento**: "TER degli ETF" (`fundCosts.amount / 12`, "X% medio pesato", maturato) più le altre voci
      ricorrenti legate agli investimenti (commissioni, ecc.).
    - **Tasse**: "Imposta di bollo" (`stampDuty.amount / 12`), "Accantonamento plusvalenze" (`realized.totalTax / 12`, imposte
      sui guadagni realizzati dell'anno), più le voci ricorrenti `investmentRelated` del gruppo `taxes`.
  - Callout "Gli abbonamenti costano X € al mese. Tagliandoli, in 20 anni avresti circa Y € in più."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| "Apri nel simulatore" | `/costs/simulator` (nessun parametro passato: il simulatore rilegge gli stessi dati) |
| Righe | non cliccabili (non si può disdire, modificare o segnare un abbonamento da qui; si fa in 5.2) |

- **Logica e regole** (`investment-costs-page.ts`): `total = Σ voci`; `yearly = total × 12`;
  `contributionPct = total / planMonthlyAmount × 100` (assente se non c'è un piano attivo); `% del patrimonio` =
  `taxes.totals.annualCostsPct`; tile = somma per bucket. Il guadagno "tagliando gli abbonamenti" è **calcolato nel client**
  con `futureValueOfMonthly(abbonamenti, 6%, 240 mesi)` arrotondato a 100 €.

### 5.6 Simulatore costi — `/costs/simulator`

Sorgenti: `pages/cost-simulator-page/*`, `data/cost-simulator.ts`; dati `recurring` + `taxes` + `budget` + `PortfolioStore`.

- **A cosa serve**: mostrare quanto costi e tasse erodono il capitale su un orizzonte lungo (default 20 anni) e quanto valgono
  alcune scelte (ETF più economico, disdire abbonamenti, broker senza commissioni, conto deposito).
- **Cosa mostra**
  - Hero "Tra 20 anni": Senza costi, Netto reale, grafico lordo vs netto, asse "oggi · 5 a · 10 a · 15 a · 20 a".
  - Card errore "Costi e tasse ti costano −X € · di cui Y € solo abbonamenti".
  - Campi: Capitale di partenza (valore del portafoglio del conto attivo), Versamento mensile (importo mensile del piano
    attivo, oppure `availableForPlan` se non c'è un piano), Rendimento lordo 6% / anno, Orizzonte 20 anni.
  - "Costi inclusi" (checkbox), solo quelli che si applicano al conto: TER (quota del patrimonio da `fundCosts`),
    Commissioni broker e Abbonamenti (voci ricorrenti legate agli investimenti), Bollo, Tasse sul guadagno 26% al riscatto,
    Inflazione 2% · valori reali.
  - "Se cambi qualcosa" (switch), generati dai dati: passa il fondo più caro a un ETF con TER 0,20%, disdici gli abbonamenti,
    broker PAC a zero commissioni, conto deposito al 2,5% sulla liquidità dei conti correnti.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `restart_alt` | ripristina input, costi e scenari |
| Campi | parsing numeri italiani (`parseItNumber`), limiti (capitale 0–10 M, versamento 0–100k, rendimento −10…20%, anni 1–50), riformattazione al blur |
| Checkbox costo / switch scenario | ricalcolo live |
| "Applica scenari al piano mensile" | `/plans/monthly` (solo navigazione: **nessuno scenario viene applicato**) |

- **Logica e regole** (`cost-simulator.ts`, **tutto nel client**: il backend non ha un endpoint di simulazione costi;
  `domain/projection.rs` serve solo gli obiettivi)
  - Capitalizzazione mensile con versamento a inizio mese, `v = (v + versamento) × (1 + r/12)`.
  - I costi percentuali (TER, bollo) abbassano il rendimento: `r = rendimento lordo − (TER + bollo)`; i costi fissi mensili
    (commissioni, abbonamenti) si sottraggono dal versamento; la tassa del 26% si applica al guadagno al riscatto; l'inflazione
    deflaziona il risultato `/(1,02)^anni`.
  - Ogni scenario vale la differenza di netto rispetto ai soli costi inclusi (0 se il costo che riduce è escluso); risultati
    arrotondati a 100 €, scenari a 50 €.
  - Non c'è più la calibrazione sui numeri del mockup: i valori derivano dai costi reali del conto.

## Flusso dell'area

```mermaid
flowchart TD
  Home["2.1 Home"] -->|"scorciatoia Tasse"| TX["5.4 Tasse e costi"]
  PWA["Scorciatoia PWA 'Budget'"] --> B["5.1 Budget mensile"]
  Idx["Indice schermate (dev)"] --> RC["5.2 Costi ricorrenti"]
  Idx --> IC["5.5 Costi degli investimenti"]
  RC -->|"riga rata"| L["5.3 Dettaglio prestito"]
  RC -->|"FAB / riga"| RS["Sheet: costo ricorrente"]
  L -->|"back"| RC
  L -->|"Simula"| LS["Sheet: simula anticipo"]
  TX -->|"Confronta"| Chat["7.2 Chat agente"]
  IC -->|"Apri nel simulatore"| SIM["5.6 Simulatore costi"]
  SIM -->|"Applica scenari"| M["4.4 Piano mensile"]
  B -. "nessun link" .-> RC
```

Mancano collegamenti naturali: 5.1 → 5.2 (i costi fissi sono la somma dei ricorrenti), 5.1 → movimenti di una categoria,
5.4 ↔ 5.5 (stessi costi visti in modo diverso), un ingresso a 5.1 dalla Home o da 4.4.

## Modello dati

I tipi del client sono in `src/app/features/budget/data/budget.dto.ts` e rispecchiano il JSON camelCase di
`backend/crates/api/src/routes/budget/**` e `routes/portfolio/taxes.rs`. Lo schema fisico è in `backend/crates/migration`
(vedi [06-architettura-backend.md](../06-architettura-backend.md)).

```ts
// GET /accounts/{id}/budget/{YYYY-MM} (5.1, D5)
interface BudgetSummaryDto {
  month: string;                              // "2026-12"
  settingsSource: 'month' | 'inherited' | 'default'; settingsFrom: string | null;
  expectedIncome: number; variableBudget: number;
  fixedCostsTotal: number; fixedCosts: FixedCostItemDto[]; fixedCostsPctOfIncome: number;
  categories: CategoryUsageDto[];             // id, label, icon, cap, spent, remaining, usedPct, status
  categoriesCapTotal: number; unallocatedBudget: number; uncategorizedSpent: number;
  totalSpent: number; remainingBudget: number; spentPct: number; overBudget: boolean;
  availableForPlan: number;                   // reddito − fissi − budget variabile
  activePlan: { id; number; name; monthlyAmount } | null;
  planMonthlyAmount: number; planGap: number; planExceedsAvailable: boolean;
  daysInMonth: number; daysPassed: number;
}

type CostGroup = 'home' | 'utilities' | 'subscriptions' | 'insurance' | 'loans' | 'taxes' | 'investing' | 'other';
type CostFrequencyDto = 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'annual';
interface RecurringCostDto {                  // GET /accounts/{id}/recurring-costs
  id; costGroup: CostGroup; label; amount; frequency: CostFrequencyDto;
  dueMonths: number[]; dueDay: number | null; isEstimate: boolean;
  loanId: string | null; investmentRelated: boolean; active: boolean;
  monthlyEquivalent: number; yearlyTotal: number;   // calcolati dal server
}

interface LoanDto {                           // GET /accounts/{id}/loans[/{id}]
  id; title; lender; principal; tanPct; taegPct; instalments; instalmentAmount; computedInstalment;
  firstDueDate; paidInstalments; remainingInstalments; residual; paidPct;
  interestTotal; interestPaid; interestRemaining; lastDueDate; warning: string | null; recurringCostId;
}
interface LoanDetailDto extends LoanDto { nextInstalments: InstalmentDto[] }
interface LoanScheduleDto { loanId; computedInstalment; storedInstalment; warning; totalInterest; totalPaid; instalments: InstalmentDto[] }

interface TaxReportDto {                      // GET /accounts/{id}/taxes?year= (5.4)
  year: number;
  stampDuty: { ratePct; securitiesBase; securities; cryptoBase; crypto; amount; bankAccounts? };
  fundCosts: { amount; weightedTerPct; lines: { holdingId; name; value; terPct; amount }[] };
  realized: GainSectionDto; realizedSells: RealizedSell[];
  unrealized: GainSectionDto;                 // "Se vendessi tutto oggi"
  totals: { portfolioValue; annualCosts; annualCostsPct; realizedTax; unrealizedTax };
  notes: string[]; lossesCarriedForward?: number;
}
interface GainSectionDto { lines: { regime: 'standard' | 'government_bond' | 'crypto'; label; ratePct; gains; losses; net; tax; carriedLossesUsed? }[]; totalTax: number }
```

Entità persistenti lato server (vedi [04-modello-dominio.md](../04-modello-dominio.md)): `BudgetMonth` (entrate e budget
variabile per mese, ereditati dai mesi successivi), `BudgetCategory` (tetto mensile), `Expense` (spese, con CRUD
`/accounts/{id}/expenses` non ancora usato dal frontend), `RecurringCost`, `Loan`. Tasse e costi non sono salvati.

Valori derivati e dove si calcolano:

| Valore | Formula | Dove |
|---|---|---|
| Speso categoria, rimanente, stato | `Σ spese del mese`; `over` se `speso/tetto > 1`, `warning` se `≥ 0,75` | server |
| Disponibile per il piano | `entrate − costi fissi − variableBudget` (D5) | server |
| Costi fissi del mese | ricorrenti attivi in scadenza nel mese (`fixedCosts`) | server |
| Equivalente mensile / totale annuo di un ricorrente | da importo, periodicità e mesi di scadenza | server |
| Rata, residuo, interessi, piano | ammortamento alla francese `A = P·r / (1 − (1 + r)^−n)`, `r = TAN/12` | server |
| Plusvalenze, bollo, IC-CRIPTO, bollo conti, TER in € | regole 2026 di `domain/tax.rs` | server |
| Taglio tetti "Riduci tetti" | `floor((tetto − speso) × 0,5 / 10) × 10` per categoria sotto tetto | client |
| Prossimo costo grosso, accantonamento annuali | `nextDueDate()`; `Σ annui / 12` | client |
| Effetto di un anticipo sul prestito | `monthsToRepay`, `prepaymentEffect` | client |
| Proiezione costi a N anni, scenari | `simulate()` | client |

## API backend usate

Tutte sotto `/api/v1`, autenticate. Letture: `account.view` + `balance.view`; scritture: `budget.edit`.

| Metodo e path | Request → Response | Schermata |
|---|---|---|
| `GET /accounts/{id}/budget/{YYYY-MM}` | → `BudgetSummaryDto` | 5.1, 5.5, 5.6 |
| `PUT /accounts/{id}/budget/{YYYY-MM}` | `{ expectedIncome, variableBudget }` → `BudgetSummaryDto` | 5.1 |
| `PATCH /accounts/{id}/budget/categories/{id}` | `{ monthlyCap }` → `BudgetCategoryDto` | 5.1 |
| `GET /accounts/{id}/recurring-costs` | → `RecurringCostDto[]` | 5.2, 5.5, 5.6 |
| `POST /accounts/{id}/recurring-costs` · `PATCH` / `DELETE .../{id}` | `RecurringCostInput` | 5.2 |
| `GET /accounts/{id}/loans` | → `LoanDto[]` | 5.2, 5.3 |
| `GET /accounts/{id}/loans/{id}` | → `LoanDetailDto` | 5.3 |
| `GET /accounts/{id}/loans/{id}/schedule` | → `LoanScheduleDto` | 5.3 ("Tutte") |
| `GET /accounts/{id}/taxes?year=` | → `TaxReportDto` | 5.4, 5.5, 5.6 |

Esistono nel backend ma il frontend non li usa ancora: `GET/POST /accounts/{id}/budget/categories`, `DELETE
.../budget/categories/{id}` (creare ed eliminare categorie), `GET /accounts/{id}/budget/{mese}/days` (spesa giorno per
giorno), `GET/POST/PATCH/DELETE /accounts/{id}/expenses` (spese), `GET /accounts/{id}/recurring-costs/calendar`,
`POST/PATCH/DELETE /accounts/{id}/loans` (gestione prestiti).

Mancano ancora (oggi coperti da fallback nel client o assenti):

| Endpoint proposto | Per cosa |
|---|---|
| `GET /accounts/{id}/budget/{mese}/categories/{id}/transactions` | movimenti di una categoria (righe di 5.1) |
| `POST /accounts/{id}/loans/{id}/prepayment-simulations` | anticipo con penale e scelta "riduci durata / riduci rata" (oggi `data/loans.ts`) |
| `POST /accounts/{id}/tax-reports` → `202 { jobId }` · `GET /jobs/{jobId}` | report per il commercialista (oggi export finto) |
| `GET /accounts/{id}/tax-documents/{anno}` | quadri RW/RT/RM pre-compilati |
| `POST /simulations/costs` | simulatore lato server (oggi `data/cost-simulator.ts`) |
| `POST /plans/{id}/apply-scenarios` | "Applica scenari al piano mensile" come nuova bozza di piano |
| impostazione per conto della soglia costi fissi / entrate | oggi costante 42% nel client |

Job asincroni ancora da fare: categorizzazione delle spese dopo un sync bancario, rilevamento ricorrenze, avvisi budget
(75% / 100% di una categoria, costo grosso in arrivo), consolidamento di fine anno fiscale e generazione del report.

## Incoerenze, lacune e domande aperte

Budget (5.1)

- **Risolto (D5)**: il disponibile per il piano è calcolato dal server come `entrate − fissi − budget variabile` e il
  server confronta il piano attivo (`planGap`, `planExceedsAvailable`). **Aperto**: la pagina non mostra ancora questo
  confronto, quindi un piano che supera il disponibile non viene segnalato in 5.1.
- **Risolto**: budget variabile e tetti non devono più coincidere a mano; il server restituisce `categoriesCapTotal` e
  `unallocatedBudget`. **Aperto**: la pagina non mostra la quota senza categoria né `uncategorizedSpent`.
- **Risolto**: "Modifica budget" e "Modifica" categorie salvano davvero; i giorni passati arrivano dal server.
- **Aperto**: lo sforamento di una categoria non riduce il risparmio previsto (calcolato sui tetti). "Riduci tetti" non chiede
  conferma, è una regola del client e non è atomico (una `PATCH` per categoria + una `PUT`); l'"Annulla" vale solo finché
  si resta sulla pagina.
- **Aperto**: non si possono creare/eliminare categorie né vedere i movimenti; le spese (`/expenses`) non hanno ancora una
  schermata, quindi senza sync bancario lo speso resta quello dei dati seed.
- **Aperto**: la soglia "costi fissi ≤ 42%" è una costante del client.

Costi ricorrenti (5.2)

- **Risolto**: totali e badge derivano dalle voci (`monthlyEquivalent`, `yearlyTotal` del server), niente più totali fissi;
  periodicità strutturata con mesi e giorno di scadenza; FAB e modifica funzionano.
- **Aperto**: prossimo costo grosso e accantonamento sono calcolati nel client; il calendario del server non è usato.
- **Aperto**: imposta di bollo e plusvalenze possono comparire sia come voci ricorrenti manuali sia come valori calcolati in
  5.4/5.5: vanno tenute in un solo posto (proposta: solo calcolate, mai voci manuali).

Prestito (5.3)

- **Risolto**: residuo, interessi e piano sono calcolati dal server da capitale, TAN, durata e data di inizio; se la rata
  salvata non torna, il server lo segnala (`warning`) e la pagina lo mostra. La ricalibrazione arbitraria dell'anticipo è
  stata tolta.
- **Aperto**: la stima dell'anticipo è nel client e non modella la penale di estinzione né la scelta "riduci durata" vs
  "riduci rata"; `more_vert` è no-op; "Fatto" non salva né avvia una richiesta. I prestiti non si creano né modificano
  dall'app (gli endpoint esistono).

Tasse (5.4)

- **Risolto in parte (backend)**: bollo pro rata, IC-CRIPTO, bollo fisso sui conti, distinzione redditi di capitale /
  diversi e registro delle minusvalenze per 4 anni sono nel motore fiscale; i numeri derivano dalle posizioni e dalle
  transazioni, quindi le tre versioni dello stesso bollo e del TER tra 5.2/5.4/5.5 non esistono più per costruzione.
- **Aperto**: manca il quadro RM e l'IVAFE come voce separata; il regime amministrato vs dichiarativo non è modellato (tutto
  è stimato come se fosse dichiarativo).
- **Aperto**: la riga "Minusvalenze da compensare" accanto agli ETF può indurre in errore (le plusvalenze da ETF sono redditi
  di capitale e non si compensano con minusvalenze pregresse).
- **Aperto**: quadri RW/RT no-op ed export finto. Il report "con tutti i movimenti" contiene dati sensibili: generazione lato
  server, link firmato e scadenza, audit.

Costi degli investimenti (5.5)

- **Risolto**: TER medio pesato, bollo e % del patrimonio arrivano dal motore fiscale; la % "di quanto versi" usa l'importo
  del piano attivo; il sottotitolo è il conto attivo (non più "Famiglia · 4 conti").
- **Aperto**: abbonamenti e accantonamento tasse sono ancora sommati ai costi di investimento (spese di consumo e riserve
  insieme ai costi veri). L'accantonamento usa le imposte già realizzate dell'anno, non una stima prospettica.
- **Aperto**: le commissioni broker sono voci ricorrenti manuali, non un `PlatformFeeSchedule`; il dato "usato N volte"
  dei mockup non esiste più (non ricavabile); righe non azionabili.

Simulatore (5.6)

- **Risolto**: non è più un'interpolazione calibrata sul mockup ma un modello mensile esplicito (rendimento netto di TER e
  bollo, costi fissi dal versamento, tassa al riscatto, deflazione), alimentato dai costi reali del conto.
- **Aperto**: è tutto nel client; l'aliquota 26% è applicata a tutto il guadagno (niente 12,5% titoli di Stato né 33% crypto);
  rendimento e inflazione sono costanti.
- **Aperto**: "Applica scenari al piano mensile" non applica nulla; dovrebbe creare una bozza di piano che passa per
  l'approvazione (4.3). Cambiare ETF implica vendere: plusvalenza e imposta non sono considerate.

Domande trasversali

- **Ambito**: deciso **per conto** (tutte le rotte sono `/accounts/{id}/…`). Resta da decidere se serve una vista
  aggregata di famiglia per budget e costi (oggi no) e come attribuire a un conto le spese di casa condivise.
- **Fonte delle entrate e delle spese**: servono connessioni bancarie (PSD2/open banking) e categorizzazione; vanno definiti
  consenso, rinnovo e cosa succede senza connessione (inserimento manuale via `/expenses`, oggi senza UI).
- **Rischio regolamentare e di responsabilità**: stime fiscali e suggerimenti ("ETF più economico", "anticipa 2.000 €")
  devono restare indicativi, tracciati e non presentati come consulenza fiscale o finanziaria.
