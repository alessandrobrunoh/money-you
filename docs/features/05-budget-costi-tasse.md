# Budget, costi e tasse (5.1–5.6)

## Scopo

Quest'area risponde a tre domande che precedono e condizionano il piano di investimento (area 4):

1. **Quanto posso mettere da parte questo mese?** Entrate previste − costi fissi − budget variabile = risparmio da investire
   (5.1), con i costi fissi spiegati in dettaglio (5.2) e i prestiti con il loro piano di ammortamento (5.3).
2. **Quanto mi costano gli investimenti?** TER dei fondi, commissioni, cambio valuta, abbonamenti a strumenti/servizi,
   imposta di bollo, accantonamento per le plusvalenze (5.5), proiettati a 20 anni nel simulatore (5.6).
3. **Quante tasse pagherei e cosa devo dichiarare?** Imposte stimate "se vendessi tutto oggi", costi annui, quadri RW/RT,
   report per il commercialista (5.4), sulle regole fiscali italiane 2026.

Utenti: chi gestisce le finanze di casa (titolare, co-titolare). L'agente AI interviene con suggerimenti (ridurre tetti,
anticipare il prestito, ETF più economico, disdire abbonamenti poco usati).

Accesso: 5.1, 5.2 e 5.5 non hanno link in ingresso da altre schermate (solo dall'indice delle schermate di sviluppo); 5.4 si
apre dalla scorciatoia "Tasse" della Home; 5.3 da 5.2; 5.6 da 5.5.

## Schermate

### 5.1 Budget mensile (Budget di dicembre) — `/budget`

Sorgenti: `src/app/features/budget/pages/budget-page/*`, `src/app/features/budget/data/budget.mock.ts`.

- **A cosa serve**: controllare la spesa variabile del mese rispetto ai tetti per categoria e vedere quanto resterà da investire.
- **Cosa mostra**
  - Hero "Restano da spendere" 612 € "su 1.450 € di budget variabile", anello con i giorni passati (26) e il riempimento
    pari alla % spesa, barra ondulata, "Speso 838 € · 26 giorni passati su 31".
  - "Il mese in breve": Entrate previste 2.480 € (stipendio + affitto box), Costi fissi −1.030 € (affitto, bollette, rate,
    tasse), Budget variabile −1.450 €, "Risparmio previsto → investimenti" 0 € ("Niente da investire se non cambi").
  - Callout di errore quando una categoria sfora: "Svago ha già superato il tetto di € 70. Se continui così, a fine mese non
    resta nulla da investire." con azione "Riduci tetti".
  - "Categorie · tetto in €": Cibo e spesa 312/400, Trasporti 148/200, Svago 210/140 (sforato), Shopping 96/250,
    Salute 42/120, Regali 30/200, con barra colorata per stato.
  - Callout "Costi fissi +4% rispetto a 6 mesi fa. Obiettivo: non oltre il 42% delle entrate."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `edit` "Modifica budget" (top bar) | **no-op** |
| "Riduci tetti" | abbassa i tetti delle categorie sotto soglia, riduce il budget variabile, aumenta il risparmio; il callout diventa verde con "Annulla" |
| "Annulla" | ripristina tetti e budget originali |
| "Modifica" nell'intestazione Categorie | **no-op** (nessun `actionLink` né handler) |
| Righe categoria | non cliccabili (nessun elenco movimenti) |

- **Logica e regole** (`budget-page.ts`)
  - `spent = Σ categoria.spent`; `remaining = max(0, variableBudget − spent)`; `spentPct = spent / variableBudget × 100`.
  - `savings = income − fixedCosts − variableBudget` (calcolato sul **tetto**, non sulla spesa reale: un mese con spesa sotto
    tetto non aumenta il risparmio previsto).
  - Stato categoria: `ratio = spent / cap`; `over` se `> 1`, `warning` se `≥ 0,75` (`WARNING_RATIO`), altrimenti `ok`.
  - `reduceCaps()`: per ogni categoria con `spent < cap`, `delta = floor((cap − spent) × 0,5 / 10) × 10`
    (`CAP_REDUCTION_SHARE = 0.5`); `capCut = Σ delta` (240 € coi dati mock: 40 + 20 + 70 + 30 + 80); il budget variabile scende
    di `capCut`, il risparmio sale di altrettanto ("restano € 240 da investire"). Le categorie già sforate non vengono toccate.
  - L'obiettivo "costi fissi ≤ 42% delle entrate" è solo testo: 1.030 / 2.480 = 41,5%, ma non è calcolato né confrontato.

### 5.2 Costi ricorrenti — `/budget/recurring`

Sorgenti: `pages/recurring-costs-page/*`, `data/recurring-costs.mock.ts`.

- **A cosa serve**: elenco dei costi previsti ("Previsti, non da ricordare"), mensili e annuali, raggruppati per tipo, con il
  prossimo costo grosso da accantonare.
- **Cosa mostra**
  - Filtro "Mensili / Annuali / Tutti" (default Tutti).
  - Card "Al mese" e "All'anno".
  - "Dove vanno": barra impilata e legenda per gruppo (Casa, Prestiti, Tasse, Abbonamenti).
  - Gruppi con badge:
    - **Casa** (820 €/mese): Affitto 650 (ogni 1 del mese), Luce e gas 95 (media 12 mesi), Internet 25, Assicurazione casa 180/a (marzo).
    - **Prestiti** (210 €/mese): Finanziamento auto 210 ("38 rate restanti su 60 · fino a gen 2030"), unica riga cliccabile.
    - **Tasse** (3.120 €/anno): IRPEF saldo + acconti 1.840/a, IMU/TARI 410/a, Bollo auto 230/a, Imposta di bollo titoli
      340/a ("0,20% annuo · stimata"), Imposta su plusvalenze 300/a ("26% su realizzi · stimata").
    - **Abbonamenti** (43 €/mese): Streaming 96/a, Palestra 420/a.
  - Callout: "Prossimo grosso costo: TARI 205 € il 16 dicembre. Accantonati 140 €/mese per gli annuali."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Filtro periodicità | filtra le voci e ricalcola totali, badge e barra |
| "Finanziamento auto" | `/budget/loans/auto` (5.3) |
| Altre voci | non cliccabili |
| FAB "Nuovo costo" | **no-op** |

- **Logica e regole** (`recurring-costs-page.ts`)
  - Vista **Tutti**: totali **fissi da mock** `RECURRING_TOTALS_ALL = { monthly: 1.030, yearly: 13.284 }` e badge di gruppo
    da `group.summary` (il commento dice che includono costi non elencati, es. spese condominiali).
  - Vista **Mensili**: `monthly = Σ voci mensili` (980 €), `yearly = monthly × 12` (11.760 €).
  - Vista **Annuali**: `yearly = Σ voci annuali` (3.816 €), `monthly = round(yearly / 12)` (318 €).
  - Barra "Dove vanno": per gruppo, equivalente mensile (`annuale / 12`).
  - Etichetta importo: `"<€>/a"` per gli annuali.

### 5.3 Dettaglio prestito — `/budget/loans/:id` (es. `/budget/loans/auto`)

Sorgenti: `pages/loan-detail-page/*`, `data/loans.mock.ts`.

- **A cosa serve**: stato di un finanziamento: debito residuo, rate pagate, interessi, prossime rate con quota capitale/interessi,
  simulazione di un'estinzione parziale anticipata.
- **Cosa mostra**
  - Hero "Debito residuo" 7.540 € "di 12.000 €", anello "% estinto" (37%), 30 pillole (11 piene), "22 rate pagate su 60 ·
    ultima il 15 gen 2030".
  - KPI: Rata 210 €/mese, TAN 4,9%, TAEG 5,6%.
  - "Interessi totali che pagherai": donut 1.206 € (già pagati 462, ancora da pagare 744).
  - Callout agente: "Anticipando 2.000 € ora risparmi 312 € di interessi e finisci 10 mesi prima." con "Simula".
  - "Prossime rate": 15 dic 2026, 15 gen 2027, 15 feb 2027 con split capitale/interessi (179/31, 180/30, 181/29).
  - "Addebito automatico su Revolut · incluso nei costi fissi del budget".
  - Bottom sheet "Simula un anticipo": slider 0 → debito residuo (passo 250 €), interessi risparmiati, mesi in meno, residuo dopo l'anticipo.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Back | `/budget/recurring` |
| `more_vert` | **no-op** |
| "Simula" | apre il bottom sheet |
| Slider anticipo | ricalcola risparmio e mesi |
| "Fatto" | chiude il sheet (nessuna richiesta di estinzione, nessun salvataggio) |

- **Logica e regole** (`loans.mock.ts`, `loan-detail-page.ts`)
  - `paidPct = (principal − residual) / principal × 100`; pillole piene `round(paid / total × 30)`.
  - **Ammortamento alla francese** (`nextInstalments`): `r = TAN / 12`; per ogni rata `interessi = round(residuo × r)`,
    `capitale = rata − interessi`, `residuo −= capitale`.
  - `monthsToRepay(R, A, TAN) = −ln(1 − r·R / A) / ln(1 + r)` (rata costante).
  - `prepaymentEffect`: mesi prima/dopo l'anticipo con la stessa rata; `interessi = mesi × rata − residuo`;
    risparmio = differenza; mesi guadagnati = `floor(prima − dopo)`.
  - Il risparmio mostrato è **ricalibrato**: `k = 312 / prepaymentEffect(2.000)`, quindi `risparmio(x) = round(raw(x) × k)`.
    Il modello puro darebbe circa 296 € e 10,9 mesi per 2.000 €; il commento attribuisce la differenza a spese bancarie.

### 5.4 Tasse e costi — `/taxes`

Sorgenti: `pages/taxes-page/*`, `data/taxes.mock.ts`.

- **A cosa serve**: stimare l'imposta sulle plusvalenze latenti, mostrare i costi annui ricorrenti del portafoglio, preparare la
  dichiarazione dei redditi.
- **Cosa mostra**
  - Hero "Se vendessi tutto oggi ≈ 324 € di imposte stimate" con barra per tipo.
  - Righe: ETF e azioni 265 € ("guadagno € 1.020 · aliquota 26%"), Crypto 59 € ("guadagno € 180 · aliquota 33%, senza
    franchigia"), Minusvalenze da compensare 0 € ("nessuna").
  - "Costi annui" 33 € ("0,26% del patrimonio"): Costi ETF (TER) 17,4 €, Bollo / IVAFE 0,2% 14,2 €, Bollo crypto 0,2% 1,6 €.
  - Callout agente: "Space Economy costa 0,75% l'anno: esiste un ETF simile allo 0,45%. Vuoi un confronto?".
  - "Dichiarazione dei redditi": Quadro RW ("Broker esteri e crypto da dichiarare"), Quadro RT ("Guadagni realizzati nel 2026: € 0"),
    "Report per il commercialista · PDF + CSV con tutti i movimenti".
  - Disclaimer: "Stime indicative sulle regole italiane 2026: crypto al 33%, stablecoin in euro conformi MiCA al 26%. Non
    sostituiscono un commercialista."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `download` in top bar / "Esporta" | finta esportazione: `idle → busy (900 ms) → done` ("Preparo…", "Pronto"); nessun file |
| "Più tardi" | nasconde il suggerimento (non persistito) |
| "Confronta" | `/agent/chat` (senza contesto) |
| Quadro RW, Quadro RT (con chevron) | **no-op** |

- **Logica e regole** (`taxes-page.ts`): `totalTax = Σ line.tax`; `annualTotal = Σ costi annui`; segmenti solo per le righe
  con `barColor`. Imposte, guadagni, aliquote e la percentuale 0,26% sono valori mock (non calcolati dalle posizioni).
  Verifiche: 1.020 × 26% = 265,2; 180 × 33% = 59,4; 33,2 / 12.480 = 0,27%.

### 5.5 Costi degli investimenti (Costi mensili) — `/costs`

Sorgenti: `pages/investment-costs-page/*`, `data/investment-costs.mock.ts`.

- **A cosa serve**: rendere visibili, in euro al mese, tutti i costi che erodono il rendimento, inclusi gli abbonamenti poco usati.
- **Cosa mostra**
  - Hero "Totale al mese · dicembre" 58,40 € "≈ 701 € / anno", "5,8% di quanto versi ogni mese · 0,47% del patrimonio l'anno",
    barra per tipo.
  - Quattro tile: Abbonamenti 24,93 €, Tasse accantonate 17,60 €, Costi dei fondi 8,20 €, Broker e cambio 7,67 €.
  - Sezioni:
    - **Abbonamenti** (24,93 €): TradingView Essential 14,95 ("usato 3 volte"), Questa app · Pro 6,99 ("ogni giorno"),
      Il Sole 24 Ore digitale 2,99 (annuale 35,88 €, "usato 1 volta").
    - **Costi di investimento** (15,87 €): TER degli ETF 8,20 ("0,19% medio pesato", maturato), Commissioni PAC 5,70
      ("6 ordini × € 0,95"), Spread e cambio valuta 1,97 (stima).
    - **Tasse** (17,60 €): Imposta di bollo 2,07 ("0,20% · addebito trimestrale", prossimo 31 dic), Accantonamento plusvalenze
      14,80 ("26% / 12,5% sui guadagni", fondo tasse), Tobin tax e IVAFE 0,73 ("su acquisti titoli esteri").
  - Callout agente: "TradingView e Il Sole costano 17,94 € al mese e li usi poco. Tagliandoli, in 20 anni avresti circa 7.400 € in più."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| "Apri nel simulatore" | `/costs/simulator` (gli scenari corrispondenti sono già attivi di default, nessun parametro passato) |
| Righe | non cliccabili (non si può disdire, modificare o segnare un abbonamento) |

- **Logica e regole** (`investment-costs-page.ts`): `total = Σ voci`; `yearly = total × 12`;
  `contributionPct = total / 1.000 × 100`; tile = somma per `bucket`; `rarelyUsedTotal = Σ voci in COSTS_CONTEXT.rarelyUsed`.
  `annualPortfolioPct` (0,47%) e `cutGain20y` (7.400 €) sono costanti. Titolo in pagina "Costi mensili", sottotitolo
  "Famiglia · 4 conti", mentre la route si chiama "Costi degli investimenti".

### 5.6 Simulatore costi — `/costs/simulator`

Sorgenti: `pages/cost-simulator-page/*`, `data/cost-simulator.ts`.

- **A cosa serve**: mostrare quanto costi e tasse erodono il capitale su un orizzonte lungo (default 20 anni) e quanto valgono
  alcune scelte (ETF più economico, disdire abbonamenti, broker senza commissioni, conto deposito).
- **Cosa mostra**
  - Hero "Tra 20 anni": Senza costi 505.900 €, Netto reale 431.200 €, grafico lordo vs netto, asse "oggi · 5 a · 10 a · 15 a · 20 a".
  - Card errore "Costi e tasse ti costano −74.700 € · di cui 21.300 € solo abbonamenti".
  - Campi: Capitale di partenza 12.480 €, Versamento mensile 1.000 €, Rendimento lordo 6% / anno, Orizzonte 20 anni.
  - "Costi inclusi" (checkbox): TER ETF 0,19%/anno, Commissioni broker 5,70 €/mese, Abbonamenti 24,93 €/mese,
    Bollo 0,20%/anno, Tasse sul guadagno 26% al riscatto, Inflazione 2,0% · valori reali.
  - "Se cambi qualcosa" (switch): Passa a VWCE → SPYI (TER 0,22% → 0,17%, +4.100 €, attivo), Disdici TradingView e Il Sole
    (−17,94 €/mese, +7.400 €, attivo), Broker PAC a zero commissioni (+2.350 €), Conto deposito al posto del CC (+2,5% su 1.200 €, +1.050 €).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `restart_alt` | ripristina input, costi e scenari |
| Campi | parsing numeri italiani (`parseItNumber`), limiti (capitale 0–10 M, versamento 0–100k, rendimento −10…20%, anni 1–50), riformattazione al blur |
| Checkbox costo / switch scenario | ricalcolo live |
| "Applica scenari al piano mensile" | `/plans/monthly` (solo navigazione: **nessuno scenario viene applicato**) |

- **Logica e regole** (`cost-simulator.ts`)
  - Lordo reale: capitalizzazione mensile con versamento a inizio mese, `v = (v + m) × (1 + r/12)` per `12 × anni` mesi.
  - Ogni costo e scenario ha un **valore fisso in € a 20 anni nel caso di default**, scalato con un fattore:
    `balance = lordo / lordo_default` (costi percentuali), `annuity = fattore_rendita / fattore_rendita_default` (costi fissi
    mensili), `gain = guadagno / guadagno_default` (tasse), `deposit = (1,025^anni − 1) / (1,025^20 − 1)`.
  - `CALIBRATION = 505.900 / lordo_modello_default` per ottenere esattamente il numero del mockup; arrotondamenti a 100 €
    (risultati) e 50 € (scenari).
  - `loss = max(0, Σ costi inclusi − Σ guadagni degli scenari attivi)`; `net = gross − loss`. Uno scenario vale 0 se il costo
    che riduce (`requires`) è escluso.
  - Curva netta: `lordo(t) − loss × progresso(t)`, dove il progresso pesa la crescita del capitale nel tempo.
  - È quindi **un modello di presentazione calibrato, non un calcolo dei costi**: cambiando gli input i numeri si muovono in
    modo plausibile, ma non derivano dai costi reali.

## Flusso dell'area

```mermaid
flowchart TD
  Home["2.1 Home"] -->|"scorciatoia Tasse"| TX["5.4 Tasse e costi"]
  Idx["Indice schermate (dev)"] --> B["5.1 Budget mensile"]
  Idx --> RC["5.2 Costi ricorrenti"]
  Idx --> IC["5.5 Costi degli investimenti"]
  RC -->|"Finanziamento auto"| L["5.3 Dettaglio prestito"]
  L -->|"back"| RC
  L -->|"Simula"| LS["Sheet: simula anticipo"]
  TX -->|"Confronta"| Chat["7.2 Chat agente"]
  IC -->|"Apri nel simulatore"| SIM["5.6 Simulatore costi"]
  SIM -->|"Applica scenari"| M["4.4 Piano mensile"]
  B -. "nessun link" .-> RC
  B -. "nessun link" .-> P["4.2 Nuovo piano (usa 1.450 liberi)"]
```

Mancano collegamenti naturali: 5.1 → 5.2 (i costi fissi sono la somma dei ricorrenti), 5.1 → movimenti di una categoria,
5.4 ↔ 5.5 (stessi costi, numeri diversi), 5.2 → 5.4 (bollo e plusvalenze compaiono in entrambe).

## Modello dati

```ts
// ---- Budget (persistente) ----
interface BudgetMonth {
  id: Uuid;
  scopeId: Uuid;                  // conto o famiglia: da decidere (vedi domande)
  month: string;                  // "2026-12"
  expectedIncome: Money;          // 2.480
  variableBudget: Money;          // 1.450 (tetto complessivo)
  fixedCostsTargetPct: Decimal;   // 42
}
interface IncomeSource { id: Uuid; scopeId: Uuid; label: string; amount: Money; frequency: Frequency; dayOfMonth?: number } // stipendio, affitto box
interface BudgetCategory { id: Uuid; scopeId: Uuid; label: string; icon: string; monthlyCap: Money; sortOrder: number }
interface BudgetCapChange { categoryId: Uuid; month: string; oldCap: Money; newCap: Money; reason: 'manual' | 'reduce_caps' | 'agent'; createdBy: PersonId }

// Spesa: dalle transazioni bancarie sincronizzate (area 3), categorizzate
interface Transaction { id: Uuid; accountConnectionId: Uuid; date: Date; amount: Money; description: string;
  budgetCategoryId: Uuid | null; categorizedBy: 'rule' | 'ml' | 'user'; recurringCostId: Uuid | null }

// ---- Costi ricorrenti (persistente) ----
type Frequency = 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly';
interface RecurringCost {
  id: Uuid; scopeId: Uuid;
  group: 'casa' | 'prestiti' | 'tasse' | 'abbonamenti' | 'altro';
  label: string; detail: string | null;
  amount: Money; frequency: Frequency;
  dueMonths: number[];            // es. [6, 12] per IMU/TARI
  dueDay: number | null;
  isEstimate: boolean;            // "stimata", "media 12 mesi"
  estimateRule: 'fixed' | 'avg_12m' | 'derived_bollo' | 'derived_capital_gain' | null;
  loanId: Uuid | null;
  paymentAccountId: Uuid | null;  // "Addebito automatico su Revolut"
  investmentRelated: boolean;     // compare anche in 5.5
  usageSignal: { uses30d: number } | null; // "usato 3 volte" (fonte da definire)
  active: boolean;
}

// ---- Prestiti (persistente + calcolato) ----
interface Loan {
  id: Uuid; scopeId: Uuid; title: string; lender: string;
  rateType: 'fixed' | 'variable';
  principal: Money; tan: Decimal; taeg: Decimal;
  totalInstalments: number; instalment: Money;
  firstInstalmentDate: Date; dayOfMonth: number;  // 15
  autopayAccountId: Uuid | null;
}
interface LoanPrepayment { loanId: Uuid; date: Date; amount: Money; mode: 'reduce_term' | 'reduce_instalment'; fee: Money }
// calcolati: schedule[], residual, paidInstalments, interestPaid, interestRemaining, lastInstalmentDate

// ---- Fiscalità (configurazione + calcolato) ----
interface TaxRule {
  id: string; country: 'IT';
  kind: 'capital_gain' | 'stamp_duty' | 'ivafe' | 'crypto_wealth' | 'ftt';
  assetClass: 'equity' | 'etf' | 'gov_bond_whitelist' | 'crypto' | 'emt_eur_mica' | 'cash_account' | 'other';
  rate: Decimal;                  // 26, 12,5, 33, 0,2 …
  fixedAmount: Money | null;      // es. imposta fissa conti correnti
  validFrom: Date; validTo: Date | null;
  notes: string;
}
interface TaxLot { positionId: Uuid; acquiredAt: Date; quantity: Decimal; unitCost: Money; fees: Money } // dalle posizioni (area 3)
interface LossCarryforward { scopeId: Uuid; taxYear: number; amount: Money; expiresYear: number; category: 'redditi_diversi' | 'crypto' }
interface TaxRegime { platformConnectionId: Uuid; regime: 'amministrato' | 'dichiarativo'; residence: 'IT' | 'foreign' }

// ---- Costi d'investimento (calcolato da catalogo + transazioni) ----
interface InstrumentCost { instrumentId: Uuid; ter: Decimal; currency: string }   // catalogo
interface PlatformFeeSchedule { platformId: string; pacOrderFee: Money; manualOrderFee: Money; fxSpreadPct: Decimal }

// ---- Simulatore (stateless) ----
interface SimInputs { initial: Money; monthly: Money; ratePct: Decimal; years: number;
  includedCosts: string[]; activeScenarios: string[] }
```

Valori derivati:

| Valore | Formula |
|---|---|
| Speso categoria | `Σ |transazioni|` del mese con quella categoria (uscite) |
| Restano da spendere | `max(0, variableBudget − Σ speso)` |
| Costi fissi del mese | `Σ RecurringCost` mensilizzati (`annuale / 12`), oppure quelli in scadenza nel mese (scegliere: vedi domande) |
| Risparmio previsto | `entrate − costi fissi − variableBudget` (oggi) — proposta: `entrate − costi fissi − max(variableBudget, speso)` |
| Stato categoria | `over` se `speso/tetto > 1`; `warning` se `≥ 0,75` |
| Accantonamento annuali | `Σ costi non mensili / 12` (oggi 140 € fisso) |
| Rata francese | `A = P·r / (1 − (1 + r)^−n)`, `r = TAN/12` |
| Quota interessi rata k | `residuo_{k−1} × r`; capitale `A − interessi` |
| Plusvalenza latente | `Σ (valore − costo fiscale)` per classe; costo fiscale da `TaxLot` con il metodo del regime |
| Imposta stimata | `max(0, plus − minus compensabili) × aliquota`, per classe (26% generale, 12,5% titoli di Stato white list, pro quota nei fondi, 33% crypto dal 2026) |
| Bollo / IVAFE | `0,20% × valore` di fine periodo, pro rata temporis (trimestrale in 5.5) |
| TER in € | `Σ valore_strumento × TER / 12` al mese (già incluso nel NAV, non addebitato) |
| Costi annui % | `Σ costi annui / valore portafoglio` |

## API backend necessarie

| Metodo e path | Request → Response | Chi |
|---|---|---|
| `GET /scopes/{scopeId}/budget/{yyyy-mm}` | → mese, entrate, costi fissi, categorie con speso/tetto/stato, risparmio previsto, alert | membri |
| `PATCH /scopes/{scopeId}/budget/{yyyy-mm}` | `{ expectedIncome?, variableBudget?, fixedCostsTargetPct? }` | owner/co-titolare |
| `POST/PATCH/DELETE /scopes/{scopeId}/budget-categories[/{id}]` | categoria, tetto | owner/co-titolare |
| `POST /scopes/{scopeId}/budget/{yyyy-mm}/reduce-caps` | `{ share: 0.5, dryRun: bool }` → nuovi tetti, `capCut`, nuovo risparmio | owner/co-titolare, agente (solo dry run) |
| `GET /scopes/{scopeId}/budget/{yyyy-mm}/categories/{id}/transactions` | → movimenti della categoria | membri |
| `PATCH /transactions/{id}` | `{ budgetCategoryId }` (ricategorizzazione) | owner/co-titolare |
| `GET /scopes/{scopeId}/recurring-costs?frequency=monthly\|yearly\|all` | → gruppi, voci, totali mese/anno, mix, prossimo costo grosso | membri |
| `POST/PATCH/DELETE /recurring-costs[/{id}]` | voce ricorrente | owner/co-titolare |
| `GET /loans/{id}` | → prestito, residuo, rate pagate, interessi pagati/residui, prossime rate | membri |
| `GET /loans/{id}/schedule` | → piano di ammortamento completo | membri |
| `POST /loans/{id}/prepayment-simulations` | `{ amount, mode }` → `{ savedInterest, monthsEarlier, newResidual, fee }` | membri |
| `GET /scopes/{scopeId}/tax-estimate?asOf=` | → righe per classe (guadagno, aliquota, imposta), minus compensabili e scadenze, costi annui | membri |
| `GET /scopes/{scopeId}/tax-documents/{year}` | → quadri RW/RT/RM pre-compilati (valori iniziali/finali, giorni di detenzione, plus/minus) | owner/co-titolare |
| `POST /scopes/{scopeId}/tax-reports` | `{ year, formats: ['pdf','csv'] }` → `202 { jobId }` | owner/co-titolare |
| `GET /jobs/{jobId}` | → stato, URL firmato a scadenza | richiedente |
| `GET /scopes/{scopeId}/investment-costs?month=` | → voci per sezione, tile per bucket, totale, % versamento, % patrimonio | membri |
| `POST /simulations/costs` | `SimInputs` → `{ gross, net, loss, subscriptionsLoss, scenarioGains, series }` | tutti (stateless) |
| `POST /plans/{planId}/apply-scenarios` | `{ scenarioIds }` → nuova bozza di piano (sostituzione ETF, rimozione abbonamenti) | owner/co-titolare |

Job asincroni:

- **Categorizzazione transazioni** dopo ogni sync bancario (regole + modello + correzioni utente); aggiorna lo speso del mese.
- **Rilevamento ricorrenze**: propone nuovi `RecurringCost` da pagamenti periodici; segna scadenze pagate.
- **Avvisi budget**: categoria a 75% e oltre 100%; costo grosso in arrivo; costi fissi sopra la soglia % delle entrate.
- **Maturazione costi**: bollo/IVAFE trimestrale, rateo TER mensile, accantonamento plusvalenze.
- **Fine anno fiscale**: consolidamento plus/minus, scadenza minusvalenze dopo 4 anni, preparazione quadri.
- **Generazione report** per il commercialista (PDF + CSV), con link firmato e scadenza.

## Incoerenze, lacune e domande aperte

Budget (5.1)

- **Il risparmio previsto è 0 €, ma il piano (4.2, 4.4) investe 1.000 €/mese** e 4.2 chiama "1.450 € liberi dal budget" lo stesso
  importo che 5.1 usa come budget variabile da spendere. Il modello finanziario della famiglia non torna: va deciso se il piano
  sta dentro o fuori dal budget variabile (proposta in `04-piani.md`).
- **Budget variabile 1.450 € ma tetti per categoria 1.310 €**: 140 € senza categoria. Il budget variabile dovrebbe essere `Σ tetti`
  o avere una categoria "Altro".
- **"26 giorni passati su 31"** contro 4.4 "mancano 24 giorni": date di riferimento diverse.
- **Lo sforamento di Svago (70 €) non riduce il risparmio previsto** (calcolato sui tetti); "Riduci tetti" libera 240 € tagliando
  le categorie sotto soglia, ma non chiede conferma né dice per quali mesi vale. Dove finiscono i 240 €? (Non vanno al piano.)
- **"Modifica budget" e "Modifica" categorie sono no-op**; non si possono creare categorie né vedere i movimenti.
- **Costi fissi in budget = 1.030 €**, cioè la vista "Tutti" di 5.2, ma includono "tasse" annuali: mensilizzate o del mese?
  A dicembre ci sono TARI (205 €) e acconti: il mese reale è diverso dalla media.

Costi ricorrenti (5.2)

- **Totali della vista "Tutti" incoerenti**: 1.030 €/mese × 12 = 12.360 €, non 13.284 € (che darebbe 1.107 €/mese); le voci
  elencate valgono 980 €/mese + 3.816 €/anno = 1.298 €/mese equivalenti. Casa 820 €/mese contro 785 € delle voci.
- **"Accantonati 140 €/mese per gli annuali"** non corrisponde a nulla (annuali 3.816 € → 318 €/mese; solo tasse 260 €/mese).
- **Imposta di bollo titoli 340 €/anno "0,20%"** implica un portafoglio di 170.000 €; con 12.480 € il bollo è circa 25 €.
  In 5.4 lo stesso costo vale 15,8 € (14,2 + 1,6), in 5.5 2,07 €/mese = 24,8 €/anno. **Tre valori per la stessa imposta.**
- **"Imposta su plusvalenze 300 €/anno · 26% su realizzi"** mentre 5.4 dice "Guadagni realizzati nel 2026: € 0" e 5.5 accantona
  14,80 €/mese (177,6 €/anno). Un accantonamento su plusvalenze non realizzate non è un costo ricorrente.
- **FAB "Nuovo costo" no-op**; voci non modificabili; manca la periodicità reale (bimestrale, trimestrale) e la data di scadenza strutturata.
- Il callout del "prossimo costo grosso" usa date stringa.

Prestito (5.3)

- **I numeri del prestito non sono coerenti tra loro**: 12.000 € a TAN 4,9% in 60 rate richiedono una rata di circa 225,91 €,
  non 210 €. Con 210 € e 7.540 € di residuo, gli interessi residui sono circa 630 € (non 744 €); interessi totali 1.206 € contro
  60 × 210 − 12.000 = 600 €. Dopo 22 rate il residuo teorico sarebbe circa 7.937 €. Il backend deve **calcolare** residuo,
  interessi e piano da principal/TAN/durata/data di inizio, non memorizzarli.
- **Ricalibrazione arbitraria** dell'anticipo (`k = 312 / 296`): proposta di modellare esplicitamente la penale di estinzione
  anticipata (per i crediti ai consumatori in Italia è limitata per legge, va verificata con il contratto) e la scelta
  "riduci durata" vs "riduci rata".
- `more_vert` no-op; "Fatto" nel simulatore non salva né avvia una richiesta.

Tasse (5.4)

- **Manca il quadro RM**: con broker esteri in regime dichiarativo, i proventi da ETF/fondi (redditi di capitale) e i dividendi
  vanno nel quadro RM, non in RT. RW e RT da soli non bastano. Serve anche il calcolo IVAFE (e l'imposta fissa sui conti esteri)
  per i conti all'estero, e l'IC-CRIPTO sulle cripto-attività detenute fuori da intermediari italiani.
- **Minusvalenze e ETF**: in Italia le plusvalenze da ETF/fondi sono redditi di capitale e non sono compensabili con minusvalenze
  pregresse (che sono redditi diversi). La riga "Minusvalenze da compensare" accanto agli ETF può indurre in errore. Le
  minusvalenze scadono dopo 4 anni: serve un registro.
- **Aliquote**: il codice assume 26% generale, 12,5% titoli di Stato (citato solo in 5.5: rilevante per i BTP della bozza v4 e
  pro quota per gli ETF obbligazionari), 33% crypto e 26% stablecoin in euro MiCA (dal disclaimer). Vanno gestite come
  `TaxRule` con validità temporale, verificate da un professionista e aggiornabili senza rilascio.
- **Regime amministrato vs dichiarativo** non è modellato: con il regime amministrato il broker trattiene le imposte e non serve
  RT/RM per quel conto. "Se vendessi tutto oggi" deve sapere quale regime ha ogni piattaforma.
- **Numeri mock non derivati** dalle posizioni; "0,26% del patrimonio" non coincide con 0,47% (5.5) né con 0,34% (4.3).
- **TER 17,4 €/anno qui, 8,20 €/mese (98,4 €/anno) in 5.5**.
- Quadri RW/RT no-op, export finto. Il report "con tutti i movimenti" contiene dati sensibili: generazione lato server,
  link firmato e scadenza, audit.

Costi degli investimenti (5.5)

- **"TER 0,19% medio pesato" impossibile**: lo strumento principale (FTSE All-World/VWCE) ha TER 0,22% secondo 5.6 e i tematici
  arrivano a 0,75% (5.4), quindi la media pesata deve essere ≥ 0,22%. Inoltre 8,20 €/mese = 98 €/anno equivale allo 0,19% di
  circa 52.000 €, mentre gli ETF valgono circa 6.700 €.
- **"Tobin tax e IVAFE su acquisti titoli esteri"** è sbagliato: la Tobin tax italiana colpisce le azioni di società italiane
  (non i titoli esteri), e l'IVAFE è un'imposta patrimoniale annua sulle attività detenute all'estero, non un costo sugli acquisti.
  Vanno separate (ed esistono FTT francese e spagnola su azioni di quei paesi).
- **"0,47% del patrimonio"** non deriva dalle voci: escludendo abbonamenti e accantonamento i costi annui sono circa 224 € (1,8% di 12.480 €).
- **Abbonamenti e accantonamento tasse sommati ai costi di investimento**: "Questa app · Pro" e il Sole 24 Ore sono spese di
  consumo; l'accantonamento è una riserva, non un costo. Mischiarli gonfia il 5,8% "di quanto versi".
- **Commissioni PAC "6 ordini × 0,95 €"**: le commissioni dipendono dal broker e dal tipo di ordine (PAC automatico o manuale);
  serve un `PlatformFeeSchedule` aggiornabile, non una costante.
- **"Usato 3 volte"**: da dove arriva il dato d'uso di un abbonamento esterno? Non è ricavabile dai movimenti bancari. Da chiarire o togliere.
- Righe non azionabili (nessun "disdici", "segna come necessario").

Simulatore (5.6)

- **Non è un simulatore dei costi reali** ma un'interpolazione calibrata sul mockup. Alcuni valori di default sono lontani dai
  calcoli: abbonamenti 24,93 €/mese reinvestiti al 6% per 20 anni valgono circa 11.600 €, non 28.700 €; tassa del 26% su un
  guadagno di circa 253.400 € vale circa 65.900 €, non 26.250 €; l'inflazione al 2% su 20 anni riduce 505.900 € a circa
  340.500 € in termini reali (perdita circa 165.000 €), non 6.000 €; "conto deposito +2,5% su 1.200 €" vale circa 770 €, non 1.050 €;
  il broker a zero commissioni dovrebbe recuperare tutti i 2.650 € della voce commissioni, non 2.350 €.
  Proposta: modello mensile esplicito con `r_netto = (1 + r)^(1/12) − 1 − (TER + bollo)/12`, costi fissi sottratti dal versamento,
  tassa sul guadagno al riscatto, deflazione `/(1 + π)^anni` per il "netto reale".
- **"Applica scenari al piano mensile" non applica nulla**: dovrebbe creare una bozza di piano (es. sostituzione VWCE → SPYI) che
  passa per l'approvazione (4.3). Cambiare ETF implica vendere: plusvalenza e imposta non sono considerate.
- **Scenario "VWCE → SPYI"** mentre la bozza v4 sostituisce FTSE All-World con MSCI World (SWDA): due proposte diverse non collegate.
- **Capitale di partenza 12.480 €** è il patrimonio del solo conto personale, mentre 5.5 parla di "Famiglia · 4 conti".

Domande trasversali

- **Ambito**: budget e costi ricorrenti sono **della famiglia** o **di un conto**? Il mock mostra un unico budget (stipendio,
  affitto) ma i costi d'investimento sono "Famiglia · 4 conti". Proposta: budget e ricorrenti per *nucleo familiare* (con
  possibile attribuzione a un conto), costi e tasse per *conto* con vista aggregata.
- **Fonte delle entrate e delle spese**: servono connessioni bancarie (PSD2/open banking) e categorizzazione; vanno definiti
  consenso, rinnovo (90/180 giorni) e cosa succede senza connessione (inserimento manuale).
- **Rischio regolamentare e di responsabilità**: stime fiscali e suggerimenti dell'agente ("ETF simile allo 0,45%",
  "anticipa 2.000 €") devono essere chiaramente indicativi, tracciati e non presentati come consulenza fiscale o finanziaria.
