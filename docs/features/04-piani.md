# Piani (4.1–4.6)

## Scopo

Il **piano** è il cuore della piattaforma: descrive *dove vanno ogni mese i soldi liberi* della famiglia (spese variabili,
risparmio, investimenti, trading) e, di riflesso, *quale composizione del patrimonio* si vuole mantenere (target per
categoria). Tutto il resto ruota intorno a lui:

- la Home mostra l'**aderenza al piano** (punteggio 0–100) e le categorie fuori target;
- il **piano del mese** è la checklist operativa che l'utente spunta (o che dovrebbe spuntarsi da sola con i dati dei broker);
- i **target** e la **tolleranza** dicono quando il portafoglio "deriva";
- il **ribilanciamento** usa il versamento del mese per riportare il portafoglio verso i target;
- gli **obiettivi** (area 6) e il **budget** (area 5) sono fonti e vincoli del piano.

Un solo piano è attivo per volta ("Uno attivo alla volta"). Ogni modifica sostanziale produce una **nuova versione**
(v1, v2, v3, v4…) che passa da bozza ad approvazione; sui conti cointestati serve la **firma di tutti i co-titolari con PIN**.
Le versioni superate finiscono nello **storico** con il loro rendimento annualizzato.

Utenti: il titolare (Papà nei mock) che costruisce il piano; i co-titolari (Mamma) che lo approvano; l'agente AI che
suggerisce target, pause e ribilanciamenti.

## Schermate

### 4.1 I miei piani — `/plans`

Sorgenti: `src/app/features/plans/pages/plans-page/*`, `src/app/features/plans/data/plans.mock.ts` (`ACTIVE_PLAN`,
`DRAFT_PLAN`, `PLAN_HISTORY`), componente `components/plan-legend/plan-legend.ts`.

- **A cosa serve**: vista d'insieme del ciclo di vita dei piani: quello attivo, le bozze in attesa di approvazione, lo storico.
- **Cosa mostra**
  - Card "ATTIVO": nome `Crescita 2026`, meta `v3 · in vigore dal 1 mar 2026 · € 1.000/mese`, donut con "12 voci" e
    legenda (FTSE All-World 44%, Temi 12%, Crypto L1 4%, Risparmio 18%; la fetta "Spese e trading 22%" è nel donut ma
    nascosta dalla legenda con `hideInLegend`).
  - Sezione "In attesa di approvazione": bozza `Globale + Nasdaq 2027`, `v4 · bozza di Papà · partirebbe il 1 gen 2027`,
    badge differenze (`+ Nasdaq 100`, `+ Emergenti`, `+ BTP, Oro`, `− temi`) e avviso co-firma
    "Conto cointestato: serve anche l'ok di Mamma".
  - "Storico": `v2 · Base + temi` (mar 2025 – feb 2026, +8,4% all'anno), `v1 · Primo PAC` (gen 2024 – feb 2025, +11,2% all'anno).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Menu `more_vert` della card attiva | Voci: "Piano di dicembre" → `/plans/monthly`; "Modifica target" → `/plans/targets`; "Ribilancia" → `/plans/rebalance` |
| "Vedi tutto" | `/plans/targets` (porta ai target, non al dettaglio delle 12 voci del piano) |
| "Duplica come bozza" | `/plans/new` (mostra la bozza v4 già esistente, non una copia del piano attivo) |
| "Rivedi e approva" | `/plans/approve` |
| Voci dello storico | nessuna azione (non cliccabili) |
| FAB "Nuovo piano" | `/plans/new` (stessa schermata di "Duplica come bozza") |

- **Logica e regole**: nessun calcolo, solo mapping delle fette in segmenti del donut e legenda. Tutti i testi sono
  stringhe preformattate nel mock (`meta`, `cosign`, `period`).

### 4.2 Nuovo piano · Allocazione — `/plans/new`

Sorgenti: `pages/plan-builder-page/*`, `plans.mock.ts` (`DRAFT_ROWS`, `PLAN_TEMPLATES`, `BUILDER_MONTHLY`, `BUILDER_FREE_BUDGET`).

- **A cosa serve**: passo 2 di 3 della creazione di una nuova versione: decidere *cosa compri ogni mese* e in che percentuale.
- **Cosa mostra**
  - Stepper "Passo 2 di 3 · cosa compri ogni mese" (il passo 1 non esiste in nessuna schermata).
  - Card importo: "Ogni mese dividi € 1.000 di € 1.450 liberi dal budget", anello "% allocato" (verde a 100%, arancio altrimenti),
    barra impilata con le voci.
  - Elenco voci della bozza v4: MSCI World 35% (SWDA · Scalable · PAC 2), Nasdaq 100 15% (CNDX), Mercati emergenti 8% (EIMI),
    BTP Valore 2030 7% (Fineco), Bitcoin + Ethereum 5% (Kraken · 70/30), Oro fisico 3% (SGLD · Trade Republic),
    Liquidità e spese 27% (Revolut). Ogni riga mostra % e importo mensile.
  - Chip "Parti da un modello": "Copia piano attivo", "60/40", "Tutto mondo".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `close` in alto | `/plans` (la bozza non viene salvata: non esiste stato persistente) |
| `more_vert` "Altre opzioni" | **no-op** |
| "Aggiungi ETF, indice, azione, crypto, bond…" | `/positions/search` (3.5 Cerca strumento, pensata per aggiungere *posizioni*, non voci di piano; nessun ritorno al builder) |
| Chip modello | sostituisce in blocco le righe con quelle del modello; deselezionando si torna alla bozza v4 |
| "Continua · confronta con l'attuale" | `/plans/approve`, **sempre abilitato** anche se l'allocato non è 100% |

- **Logica e regole** (`plan-builder-page.ts`)
  - `allocated = Σ row.pct`; anello verde solo se `allocated === 100`.
  - Importo per riga: `monthly × pct / 100` (es. 35% di 1.000 = 350 €).
  - Le percentuali **non sono modificabili**: non ci sono slider o input; si può solo scegliere un modello.
  - La barra di ogni riga è scalata su `barMax = 40` (cosmetico).

### 4.3 Approva piano — `/plans/approve`

Sorgenti: `pages/plan-approval-page/*`, `plans.mock.ts` (`PLAN_CHANGES`, `PLAN_EFFECTS`, `PLAN_NOTES`, `PLAN_APPROVERS`).

- **A cosa serve**: passo 3 di 3. Confronto v3 → v4, effetti stimati, regole di entrata in vigore, raccolta delle firme.
- **Cosa mostra**
  - Testata "V3 ATTIVO Crescita 2026 → V4 NUOVO Globale + Nasdaq".
  - "Cosa cambia": nuova % e delta in punti rispetto a v3 (MSCI World 35 / −9 "era FTSE All-World", Nasdaq 100 15 / +15,
    Emergenti 8 / +8, BTP Valore 7 / +7, Crypto L1 5 / +1, Oro 3 / +3, ETF tematici 0 / −12, Liquidità e spese 27 / −11).
  - "Effetti stimati": Costo annuo 0,21% (era 0,34%), Rischio 6/10 (era 7/10).
  - Note: "Parte il 1 gennaio 2027. Dicembre resta con v3."; "v3 va nello storico"; "Le posizioni attuali non vengono
    vendute: cambia solo dove vanno i nuovi soldi."
  - "Approvazioni 1 di 2": Papà "Approvato ora", Mamma "In attesa · notificata".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| "Approva con PIN" | `/unlock` (1.7 Sblocco PIN), che dopo il PIN porta sempre a `/home`: l'approvazione **non viene registrata** e il contesto si perde |
| "Torna alla bozza" | `/plans/new` (riparte dalla bozza v4 mock, eventuale modello scelto perso) |
| Rifiuta / commenta / ritira la bozza | **assenti** |

- **Logica e regole**: solo `approvedCount = "<approvati> di <totale>"`. Il colore del delta è verde se `> 0`, rosso altrimenti
  (quindi anche un delta 0 sarebbe rosso).

### 4.4 Piano mensile (Piano di dicembre) — `/plans/monthly`

Sorgenti: `pages/monthly-plan-page/*`, `data/monthly-plan.mock.ts`.

- **A cosa serve**: esecuzione del piano attivo nel mese corrente, voce per voce, con lo storico degli ultimi 12 mesi.
- **Cosa mostra**
  - Hero: anello "% fatto" (90% all'apertura), "Messi da parte 900 / 1.000 €", "Voci fatte 6 su 12", "Mancano 24 giorni".
  - Callout: "Esegui il piano attivo «Crescita 2026» · v3. Per cambiarlo crea una nuova versione da I miei piani."
  - Tre sezioni con badge del budget di sezione:
    - **Budget** (200 €): "Spese variabili · tetto da Budget mensile · Revolut · conto" 200 € (fatto).
    - **Risparmio** (180 €): "Risparmio Revolut · 18% · salvadanaio" 180 € (fatto).
    - **Investimenti** (badge 600 €): FTSE All-World 440 (44%, PAC 2 dic, fatto), Cybersecurity 30, Smart Grid 30 (fatti),
      Semiconduttori 30, Space Economy 30 (da fare), Bitcoin 20 (**in pausa**, "in pausa? vedi agente"),
      Ethereum 10, Solana 6, Chainlink 4 (da fare), Trading 20 (fatto).
  - Card "Ultimi 12 mesi": timeline a punti gen–dic (maggio, settembre, novembre "missed"), "N su 12 completi".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Tap su una voce (ruolo checkbox) | alterna fatto / stato originale (`todo` o `paused`); aggiorna totali, anello e timeline |
| Menu `more_vert` | "I miei piani" → `/plans`; "Target" → `/plans/targets`; "Ribilancia" → `/plans/rebalance` |

- **Logica e regole** (`monthly-plan-page.ts`)
  - `planned = Σ item.amount` (= 1.000 €), `doneAmount = Σ amount delle voci "done"`, `progress = round(doneAmount / planned × 100)`.
  - `toggle`: se la voce è `done` torna allo stato iniziale (se era già `done` all'inizio diventa `todo`); altrimenti diventa `done`.
    Una voce in pausa spuntata diventa fatta e, rispuntata, torna in pausa.
  - Timeline: gen–nov da mock; dicembre `done` se `progress ≥ 100`, altrimenti `current` con il progresso.
  - `completedMonths = COMPLETED_MONTHS_BEFORE (9) + (dicembre completo ? 1 : 0)`.
  - Gli importi derivano (implicitamente, nel mock) da `% voce × 1.000 €` del piano v3; il badge di sezione è invece un valore a sé (`section.budget`).

### 4.5 Target — `/plans/targets`

Sorgenti: `pages/targets-page/*`, `data/targets.mock.ts`, `src/app/core/data/portfolio-store.ts`.

- **A cosa serve**: impostare la composizione desiderata del **patrimonio** (non dei flussi) per strumento, raggruppata per
  categoria, e la soglia di tolleranza oltre la quale l'app avvisa.
- **Cosa mostra**
  - Donut con il totale (evidenziato se ≠ 100%) e legenda per categoria: Liquidità 38%, ETF core 44%, ETF tematici 12%, Crypto 4%, Trading 2%.
  - Pulsante "Chiedi all'agente di rivedere i target".
  - Una card per categoria con slider per strumento:
    - Liquidità: "Cuscinetto (mesi di spese)" 6 m (0–12), "Risparmio Revolut" 18% (0–50).
    - ETF core: FTSE All-World 44% (0–50).
    - ETF tematici: Cybersecurity, Smart Grid, Semiconduttori, Space Economy 3% ciascuno (0–10, passo 0,5).
    - Crypto: Bitcoin 2, Ethereum 1, Solana 0,6, Chainlink 0,4 (0–5, passo 0,1).
    - Trading: 2% (0–10).
  - "Soglia di tolleranza · Avvisami oltre questa deviazione": ± 2 pt (0–5, passo 0,5).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `restart_alt` | ripristina valori iniziali e tolleranza |
| "Chiedi all'agente…" | `/agent/chat` (nessun contesto passato) |
| Slider | aggiorna live donut, legenda, totale di gruppo |
| "Salva target" | attivo solo se totale = 100% (altrimenti testo "Totale X% · porta a 100%"); scrive i `targetPct` per categoria nel `PortfolioStore` e naviga a `/plans` |

- **Logica e regole** (`targets-page.ts`)
  - `itemPct = value` per le voci in %, `value × pctPerUnit` per il cuscinetto: `pctPerUnit = 20 / 6`, cioè **6 mesi di
    spese = 20% del portafoglio, costante cablata** (non dipende da spese reali né dal valore del portafoglio).
  - `groupPct[categoria] = Σ itemPct`; `total = round1(Σ groupPct)`; `balanced = |total − 100| < 0,05`.
  - Salvataggio: `targetPct` di categoria = `round1(groupPct)`. **I target per strumento e la tolleranza non vengono salvati**
    (la tolleranza resta a 2 nel calcolo `outOfTarget` dello store) e alla riapertura la pagina riparte dai valori mock.
  - Con i valori iniziali la somma è 20 + 18 + 44 + 12 + 4 + 2 = 100.

### 4.6 Ribilancia — `/plans/rebalance`

Sorgenti: `pages/rebalance-page/*`, `data/rebalance.mock.ts`.

- **A cosa serve**: usare il versamento del mese (1.000 €) "invece del piano standard" per riportare il portafoglio verso
  i target, piattaforma per piattaforma, scegliendo tra **solo acquisti** (niente tasse) e **anche vendite** (subito a
  target ma con imposte).
- **Cosa mostra**
  - Hero: importo 1.000 €, toggle "Solo acquisti / Anche vendite", aderenza "Ora 94 → Dopo 99" (solo acquisti) o "→ 100" (anche vendite).
  - Callout dell'agente: buy-only "Crypto resta al 6,3% finché i nuovi versamenti non la diluiscono: niente vendite, niente
    tasse."; sell "Vendendo € 290 di crypto torni subito al target, ma paghi circa € 38 di tasse sulle plusvalenze."
  - Card per piattaforma con ordini e checkbox "eseguito":
    - Solo acquisti: Trade Republic 590 (FTSE 520, Space 40, Grid 30), Revolut 390 (Risparmio 230, "Spese mensili" 160), Kraken 20 (Trading).
    - Anche vendite: Trade Republic 800 (700/60/40), Revolut 430 (270/160), Kraken −230 (vendi BTC 210, vendi ETH 80, compra Trading 60).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Toggle modalità | cambia scenario (ordini, aderenza dopo, nota) |
| Checkbox ordine | segna/smarca l'ordine come eseguito (stato condiviso tra scenari per id: `tr-ftse` resta spuntato anche se l'importo passa da 520 a 700) |
| "Segna tutto come eseguito" | spunta tutti gli ordini dello scenario; poi il pulsante diventa "Fatto · torna al piano del mese" → `/plans/monthly` |

- **Logica e regole** (`rebalance-page.ts`): `platform.total = Σ action.amount` (vendite negative). Entrambi gli scenari
  sommano a 1.000 € (sell: 1.290 acquisti − 290 vendite). L'aderenza "dopo", la nota e le tasse sono costanti mock; l'app
  **non esegue ordini** e non aggiorna né piano del mese né portafoglio. All'avvio `tr-ftse` è già spuntato.

## Ciclo di vita del piano

```mermaid
stateDiagram-v2
  [*] --> Bozza: "Nuovo piano / Duplica come bozza"
  Bozza --> Bozza: "modifica voci, modello"
  Bozza --> InApprovazione: "Continua, confronta (passo 3)"
  InApprovazione --> Bozza: "Torna alla bozza (firme da invalidare)"
  InApprovazione --> Programmata: "tutte le firme con PIN"
  InApprovazione --> Rifiutata: "un co-titolare rifiuta (manca in UI)"
  Programmata --> Attiva: "data di decorrenza (1 del mese)"
  Attiva --> Storico: "entra in vigore la versione successiva"
  Rifiutata --> [*]
  Storico --> [*]
```

Regole già espresse dalla UI (4.1, 4.3, 4.4):

- una sola versione **attiva** per conto; il numero di versione è progressivo (v1 → v4) e cambia anche il nome;
- la nuova versione parte il **1° del mese** successivo all'approvazione; il mese in corso resta con la versione precedente;
- l'attivazione **non vende** le posizioni: cambia solo l'allocazione dei nuovi versamenti (eventuale riallineamento via 4.6);
- sui conti cointestati servono **tutte** le approvazioni dei co-titolari, ciascuna confermata con PIN;
- lo storico conserva ogni versione con periodo di validità e rendimento annualizzato.

## Flusso dell'area

```mermaid
flowchart TD
  Home["2.1 Home"] -->|"Modifica il piano"| T["4.5 Target"]
  Home -->|"Segna voci come fatte, Salta questo mese"| M["4.4 Piano mensile"]
  Alloc["2.2 Dettaglio allocazione"] --> T
  Alloc --> R["4.6 Ribilancia"]
  Chat["7.2 Chat agente"] -->|"Apri in Ribilancia"| R
  M -->|"menu"| P["4.1 I miei piani"]
  M -->|"menu"| T
  M -->|"menu"| R
  P -->|"menu / Vedi tutto"| T
  P -->|"menu"| R
  P -->|"Duplica / FAB"| B["4.2 Nuovo piano"]
  P -->|"Rivedi e approva"| A["4.3 Approva"]
  B -->|"Aggiungi strumento"| S["3.5 Cerca strumento"]
  B -->|"Continua"| A
  A -->|"Torna alla bozza"| B
  A -->|"Approva con PIN"| U["1.7 Sblocco PIN"]
  U -->|"sempre"| Home
  T -->|"Salva"| P
  T -->|"Chiedi all'agente"| Chat
  R -->|"Fatto"| M
```

Nota: 4.1 è raggiungibile solo dal menu di 4.4 (la tab "Obiettivi" porta a 6.1 e 6.1 non linka 4.1).

## Come si collegano piano, target, obiettivi e budget

```mermaid
flowchart LR
  Inc["Entrate previste (5.1)"] --> Free["Liberi = entrate − costi fissi"]
  Fix["Costi ricorrenti e rate (5.2, 5.3)"] --> Free
  Free --> Var["Budget variabile, tetti per categoria (5.1)"]
  Free --> PM["Importo mensile del piano (4.2)"]
  PM --> Items["Voci del piano: spese, risparmio, investimenti, trading"]
  Items --> Run["Piano del mese (4.4)"]
  Items -. "stessa % usata come" .-> Tgt["Target di patrimonio per categoria (4.5)"]
  Tgt --> Drift["Deriva, aderenza, fuori target (2.1, 2.2)"]
  Drift --> Reb["Ribilanciamento del versamento (4.6)"]
  Reb -. "sostituisce" .-> Run
  Items --> GoalSrc["Fonti degli obiettivi (6.2)"]
  GoalSrc --> Goals["Obiettivi (6.x)"]
  Costs["TER, bollo, commissioni (5.4, 5.5)"] --> Eff["Effetti stimati: costo annuo, rischio (4.3)"]
  Sim["Simulatore (5.6)"] -. "Applica scenari (solo navigazione)" .-> Run
```

Come lo implementa oggi il frontend, e cosa va deciso per il backend:

1. **Budget → piano**. 4.2 dice "€ 1.000 di € 1.450 liberi dal budget". 1.450 è `entrate 2.480 − costi fissi 1.030`, ma in
   5.1 lo stesso 1.450 è il **budget variabile da spendere**, e il "risparmio previsto → investimenti" risulta 0 €. Le due
   letture si escludono: o il piano (1.000 €) sta *dentro* i 1.450 (e allora il budget variabile reale è 450 €, più i 200 €
   "Spese variabili" del piano), o sta *fuori* (e allora il piano non è finanziabile). Proposta: `liberi = entrate − fissi`;
   `piano.importo_mensile ≤ liberi − budget_variabile`; la voce "Spese" del piano non dovrebbe esistere (la spesa è budget,
   non allocazione) oppure deve coincidere con il budget variabile.
2. **Piano → target**. Le percentuali del piano sono quote del **flusso mensile**; i target sono quote dello **stock**
   (patrimonio). Nel mock coincidono per costruzione (FTSE 44% del versamento = 44% del patrimonio), tranne la liquidità
   dove "Spese variabili 20%" del piano diventa "Cuscinetto 6 mesi = 20%" nei target. Il backend deve tenerli come due
   insiemi distinti (allocazione dei versamenti vs target di patrimonio), eventualmente con un default "target = allocazione".
3. **Target → aderenza → ribilancia**. L'aderenza 94 della Home è coerente con `100 − Σ |attuale − target|` sui dati dello
   store (0,5 + 2,4 + 0,8 + 2,3 + 0,2 = 6,2 → 93,8 ≈ 94): conviene adottare questa formula. "Fuori target" =
   `|attuale − target| ≥ tolleranza`.
4. **Piano → obiettivi**. Le fonti di un obiettivo sono voci del piano (`Risparmio Revolut`, `FTSE All-World`, `Trading`) o
   il budget (`Spese mensili`). 6.2 sottrae l'accantonamento dall'importo del piano ("scende da 1.000 a 820 €"), ma se la
   fonte è già una voce del piano (Risparmio Revolut = 180 €) si tratta di *etichettare* una quota esistente, non di
   toglierla. Vedi `06-obiettivi.md`.
5. **Costi → piano**. "Costo annuo 0,34% → 0,21%" in 4.3 dovrebbe essere `Σ peso_voce × TER_strumento` (più bollo, se
   incluso) calcolato dal catalogo strumenti dell'area 5; oggi è un numero libero e non coincide con 5.4/5.5 (vedi incoerenze).

## Modello dati

Persistente salvo dove indicato. Importi in `Decimal` (centesimi), percentuali in `Decimal(5,2)`.

```ts
// Una riga per versione: "Crescita 2026" v3, "Globale + Nasdaq 2027" v4 …
interface PlanVersion {
  id: Uuid;
  accountId: Uuid;                 // conto a cui si applica (personale, cointestato, figlio)
  number: number;                  // 1, 2, 3 … progressivo per conto
  name: string;
  status: 'draft' | 'pending_approval' | 'scheduled' | 'active' | 'archived' | 'rejected' | 'withdrawn';
  monthlyAmount: Money;            // 1.000 €
  effectiveFrom: Date | null;      // sempre il 1° di un mese
  effectiveTo: Date | null;        // valorizzato quando va in storico
  basedOnVersionId: Uuid | null;   // "Duplica come bozza"
  templateId: string | null;       // 'active' | '60-40' | 'world'
  createdBy: PersonId;
  createdAt: DateTime;
  submittedAt: DateTime | null;
  // snapshot calcolati all'invio, mostrati in 4.3 e nello storico
  estAnnualCostPct: Decimal | null; // 0,21
  riskScore: number | null;         // 1–10
}

interface PlanItem {
  id: Uuid;
  planVersionId: Uuid;
  kind: 'spending' | 'savings' | 'investment' | 'trading';
  label: string;                   // "FTSE All-World"
  categoryId: CategoryId;          // liquidita | etf-core | tematici | crypto | trading
  instrumentId: Uuid | null;       // VWCE, SWDA, BTC … (catalogo strumenti, area 3)
  platformConnectionId: Uuid | null; // Trade Republic, Kraken, Revolut …
  pct: Decimal;                    // quota del monthlyAmount
  pacDay: number | null;           // "PAC 2" = giorno 2
  isAutomatic: boolean;            // PAC del broker vs ordine manuale
  splits: { instrumentId: Uuid; pct: Decimal }[] | null; // "Bitcoin + Ethereum 70/30"
  sortOrder: number;
}

interface PlanApproval {
  planVersionId: Uuid;
  personId: PersonId;
  decision: 'pending' | 'approved' | 'rejected';
  decidedAt: DateTime | null;
  method: 'pin' | 'biometric' | null; // step-up
  notifiedAt: DateTime | null;
  comment: string | null;
}

// Target di patrimonio: separati dall'allocazione dei versamenti
interface AllocationTarget {
  id: Uuid;
  accountId: Uuid;
  planVersionId: Uuid | null;      // null = target correnti
  categoryId: CategoryId;
  instrumentId: Uuid | null;       // null = target dell'intera categoria
  label: string;                   // "Cuscinetto (mesi di spese)"
  unit: 'pct' | 'months_of_expenses';
  value: Decimal;
}
interface TargetSettings { accountId: Uuid; tolerancePts: Decimal /* 2,0 */ }

// Esecuzione mensile
interface MonthlyRun {
  id: Uuid;
  accountId: Uuid;
  planVersionId: Uuid;
  month: string;                   // "2026-12"
  mode: 'standard' | 'rebalance';
  status: 'open' | 'completed' | 'missed';
  closedAt: DateTime | null;
}
interface MonthlyRunItem {
  runId: Uuid;
  planItemId: Uuid;
  amount: Money;                   // monthlyAmount × pct / 100, congelato all'apertura del mese
  state: 'todo' | 'done' | 'paused' | 'skipped';
  source: 'manual' | 'broker_sync' | 'agent';
  matchedTransactionId: Uuid | null;
  pausedBy: 'user' | 'agent' | null;
  pauseReason: string | null;      // "in pausa? vedi agente"
  updatedAt: DateTime;
}

interface RebalanceProposal {
  id: Uuid;
  accountId: Uuid;
  month: string;
  amount: Money;                   // versamento del mese
  mode: 'buy_only' | 'buy_and_sell';
  adherenceBefore: number;         // 94
  adherenceAfter: number;          // 99 / 100
  estimatedTax: Money;             // 38 € nello scenario vendite
  note: string;                    // testo dell'agente
  createdBy: 'agent' | 'user';
  status: 'proposed' | 'accepted' | 'executed' | 'discarded';
}
interface RebalanceOrder {
  proposalId: Uuid;
  platformConnectionId: Uuid;
  instrumentId: Uuid | null;
  planItemId: Uuid | null;
  side: 'buy' | 'sell';
  amount: Money;
  executedAt: DateTime | null;     // spuntato dall'utente o riconciliato dal sync
}
```

Relazioni: `Account 1—N PlanVersion 1—N PlanItem`; `PlanVersion 1—N PlanApproval` (una per co-titolare richiesto);
`Account 1—N AllocationTarget`; `PlanVersion 1—N MonthlyRun 1—N MonthlyRunItem`; `MonthlyRun 0..1—1 RebalanceProposal 1—N RebalanceOrder`.

Valori derivati (calcolati, non salvati):

| Valore | Formula |
|---|---|
| Importo voce del mese | `monthlyAmount × pct / 100` |
| % fatto del mese | `round(Σ amount[done] / Σ amount × 100)` |
| Mese completo / mancato | completo se 100% a fine mese, altrimenti `missed` alla chiusura |
| "N su 12 completi" | conteggio `MonthlyRun.status = completed` negli ultimi 12 mesi |
| Allocato (4.2) | `Σ PlanItem.pct`, deve essere 100 per inviare |
| Delta 4.3 | `pct_nuova − pct_attiva` per voce/strumento, con abbinamento delle voci rinominate (MSCI "era FTSE") |
| % target cuscinetto | `mesi × spese_mensili / valore_portafoglio × 100` (oggi costante `20/6`) |
| Target di categoria | `Σ AllocationTarget.value` convertiti in % |
| Aderenza | `max(0, 100 − Σ_categorie |attuale% − target%|)` (proposta, coerente con 94) |
| Fuori target | `|attuale% − target%| ≥ tolerancePts` |
| Costo annuo stimato | `Σ pct_voce_investita × TER_strumento` (normalizzato sulla parte investita) |
| Rendimento annualizzato in storico | TWR del conto nel periodo `[effectiveFrom, effectiveTo]`, annualizzato |

Configurazione: modelli di piano (`PLAN_TEMPLATES`), soglie di default (tolleranza 2 pt, max 5), passi e massimi degli slider.

## API backend necessarie

Ruoli: **owner/co-titolare** può scrivere; **sola lettura** (es. conto di Mamma visto da Papà) può leggere; **tutore** opera
sui conti figlio; l'**agente** usa un token di servizio con permessi limitati (proporre, non approvare).

| Metodo e path | Request → Response | Chi |
|---|---|---|
| `GET /accounts/{accountId}/plans` | → `{ active, pending[], scheduled, history[] }` con riepilogo (fette per categoria, n. voci, rendimento storico) | membri del conto |
| `GET /plans/{planId}` | → versione con voci e approvazioni | membri |
| `POST /accounts/{accountId}/plans` | `{ basedOnVersionId? , templateId?, name, monthlyAmount, effectiveFrom }` → bozza | owner/co-titolare |
| `PATCH /plans/{planId}` | `{ name?, monthlyAmount?, effectiveFrom? }` (solo `draft`) | autore, co-titolari |
| `PUT /plans/{planId}/items` | `PlanItem[]` → 200 / 422 se `Σ pct ≠ 100` all'invio | autore, co-titolari |
| `GET /plan-templates` | → modelli | tutti |
| `GET /plans/{planId}/comparison?against=active` | → `{ changes[], effects: { annualCostPct, riskScore, was… }, notes[] }` | membri |
| `POST /plans/{planId}/submit` | → `pending_approval`; crea `PlanApproval` per ogni co-titolare; notifica | autore |
| `POST /plans/{planId}/approvals` | `{ decision: 'approved' \| 'rejected', comment?, stepUpToken }` → stato firme | co-titolari richiesti |
| `POST /plans/{planId}/withdraw` | → `withdrawn` | autore |
| `POST /auth/step-up` | `{ pin }` → token breve con scope `plan.approve:{planId}` | utente autenticato |
| `GET /accounts/{accountId}/monthly-runs/{yyyy-mm}` | → mese con voci, totali, giorni mancanti | membri |
| `GET /accounts/{accountId}/monthly-runs?last=12` | → timeline 12 mesi | membri |
| `PATCH /monthly-runs/{runId}/items/{planItemId}` | `{ state }` (spunta manuale, pausa) | owner/co-titolare |
| `GET /accounts/{accountId}/targets` | → target per strumento e categoria, tolleranza | membri |
| `PUT /accounts/{accountId}/targets` | `{ items[], tolerancePts }` → 422 se ≠ 100% | owner/co-titolare (vedi domanda su firme) |
| `GET /accounts/{accountId}/allocation` | → per categoria `{ value, actualPct, targetPct, drift }`, `adherence`, `outOfTarget[]` | membri |
| `POST /accounts/{accountId}/rebalance-proposals` | `{ month, amount, mode }` → ordini per piattaforma, aderenza prima/dopo, tasse stimate | owner, agente (solo proposta) |
| `PATCH /rebalance-proposals/{id}/orders/{orderId}` | `{ executed: bool }` | owner/co-titolare |
| `POST /rebalance-proposals/{id}/complete` | → il `MonthlyRun` del mese passa a `mode = rebalance` | owner/co-titolare |

Job asincroni:

- **Attivazione piani** (giornaliero, 00:05 Europe/Rome): `scheduled` con `effectiveFrom = oggi` → `active`; la precedente → `archived` con `effectiveTo`.
- **Apertura mese** (1° del mese): crea `MonthlyRun` e `MonthlyRunItem` dal piano attivo (importi congelati).
- **Riconciliazione** (dopo ogni sync broker/banca): abbina transazioni a voci (strumento + piattaforma + mese + importo con
  tolleranza) e segna `done` con `source = broker_sync`.
- **Chiusura mese** (ultimo giorno, 23:59): `completed` / `missed`.
- **Monitor deriva** (dopo ogni aggiornamento prezzi): ricalcola aderenza e fuori target, genera avvisi oltre tolleranza.
- **Promemoria approvazioni**: notifica i co-titolari in attesa, scadenza della bozza se supera `effectiveFrom`.

## Incoerenze, lacune e domande aperte

Flussi rotti o mancanti

- **4.3 "Approva con PIN" porta a 1.7 che reindirizza sempre a `/home`**: nessuna firma registrata, nessun ritorno a 4.3,
  nessuno stato "approvato". Serve un flusso di step-up dedicato (PIN in bottom sheet o `/unlock?returnUrl=…&intent=approve`).
- **Mancano rifiuto, commento, ritiro della bozza, scadenza**: cosa succede se Mamma non approva, o approva dopo il 1 gennaio?
  Proposta: la bozza scade a `effectiveFrom` e va riprogrammata; il rifiuto la riporta in bozza con commento.
- **Papà risulta "Approvato ora" prima di aver inserito il PIN**; l'autore dovrebbe firmare con PIN come gli altri (o il submit
  vale come firma, ma va deciso). Se la bozza viene modificata dopo una firma, le firme vanno invalidate.
- **Il passo 1 di 3 non esiste**: nome, importo mensile, data di partenza e conto non sono mai chiesti; il builder parte da v4 già pronta.
- **4.2 non permette di modificare le percentuali** né di togliere righe; "Aggiungi ETF…" porta a 3.5 (aggiunta posizioni) senza ritorno.
  "Continua" è attivo anche con allocato ≠ 100%.
- **"Duplica come bozza" e FAB "Nuovo piano" fanno la stessa cosa** e mostrano la bozza v4 esistente, non una copia di v3 né
  un piano vuoto. Che succede se esiste già una bozza in attesa? Proposta: al massimo una bozza aperta per conto.
- **"Vedi tutto" in 4.1 porta ai target**, non al dettaglio delle 12 voci del piano attivo (che non ha una schermata propria).
- **Storico non cliccabile**: non si può consultare v1/v2 nonostante 4.3 prometta "puoi sempre consultarla".
- **4.5 "Salva target" non crea una nuova versione** né chiede firme: su un conto cointestato i target si cambiano da soli,
  aggirando la multi-firma che 4.3 impone al piano. Decidere se i target fanno parte della versione del piano.
- **Target non persistiti per strumento; tolleranza non salvata** (lo store usa sempre ±2); riaprendo 4.5 si riparte dal mock.
- **4.6 non ha effetti**: gli ordini non vengono inviati né riconciliati, il piano del mese non diventa "ribilanciato" (4.4
  continua a mostrare le voci standard), e la spunta resta condivisa tra scenari anche con importi diversi.
- **4.1 è quasi orfana**: si raggiunge solo dal menu di 4.4; la tab "Obiettivi" porta a 6.1.

Numeri che non tornano

- **Budget vs piano**: 4.2 "1.450 liberi dal budget" = budget variabile di 5.1; con piano a 1.000 € e budget variabile a 1.450 €
  il risparmio da investire di 5.1 è 0 €. Il piano mensile mostra "Spese variabili 200 € · tetto da Budget mensile" mentre il
  budget variabile è 1.450 € e i tetti per categoria sommano 1.310 €. Tre numeri per la stessa cosa.
- **4.4 badge Investimenti 600 €, ma le voci sommano 620 €** (440 + 4×30 + 20 + 10 + 6 + 4 + 20); i badge di sezione sommano 980 € contro 1.000 € pianificati.
- **Home vs 4.4**: la card "Piano di dicembre" della Home (`home.mock.ts`) dice 6 voci su 12 e 890 € pagati, 4.4 calcola
  900 € con le stesse 6 voci. Il menu della Home "Modifica il piano" porta ai target (4.5), non a una nuova versione, e
  "Salta questo mese" si limita ad aprire 4.4: il salto del mese non esiste come azione.
- **4.4 "9 su 12 completi"**: la timeline gen–nov ha 8 mesi `done` e 3 `missed`, quindi prima di dicembre i completi sono 8.
- **4.4 "Mancano 24 giorni"** (cioè 7 dicembre) mentre 5.1 dice "26 giorni passati su 31".
- **4.3 delta**: la somma dei delta è +2 invece di 0. "Liquidità e spese 27 (−11)" implica 38 in v3, ma v3 ha Risparmio 18 +
  Spese e trading 22 = 40; il Trading 2% sparisce in v4 senza una riga di delta.
- **PortfolioStore**: i valori per categoria sommano 12.231 € contro un totale di 12.480,35 € (249 € non attribuiti); sia
  `actualPct` sia `targetPct` sommano 98%, non 100%. Dopo "Salva target" i target diventano 38/44/12/4/2 (somma 100).
- **Target nello store diversi da quelli di 4.5** (37,6 / 43,6 / 11,6 / 3,6 / 1,6 contro 38 / 44 / 12 / 4 / 2).
- **4.6 "Crypto resta al 6,3%"** contro 5,9% nello store; solo la crypto è citata, ma anche ETF core (41,2 vs 43,6, deriva 2,4)
  supera la tolleranza.
- **4.6 tasse "circa € 38" vendendo 290 € di crypto**: con la plusvalenza crypto di 5.4 (180 € su 736 €) una vendita
  proporzionale realizza circa 71 € di guadagno e circa 23 € di imposta al 33%. Il metodo di calcolo del costo fiscale
  (medio ponderato, LIFO, FIFO) va definito.
- **Cuscinetto 6 mesi = 20% del portafoglio** ≈ 2.496 € → 416 €/mese di spese; il Fondo emergenza (6.x) dice 6 mesi = 7.200 €
  (1.200 €/mese) e il budget 5.1 implica 2.480 €/mese di uscite. Tre definizioni di "mese di spese".
- **"Costo annuo era 0,34%"** in 4.3, contro TER medio pesato 0,19% (5.5, 5.6), costi annui 0,26% (5.4), 0,47% (5.5).

Concetti ambigui

- **Piano di conto o di famiglia?** 4.4 e 6.1 dicono "Famiglia · 4 conti", la bozza richiede la firma di Mamma "conto
  cointestato", il portafoglio dello store è quello personale. Le piattaforme del piano (Trade Republic, Kraken, Revolut,
  Scalable) non coincidono con quelle del conto Personale in `household-store.ts` ("Fineco · Binance · Illimity").
  Proposta: piano **per conto**, vista famiglia solo aggregata.
- **"Spese" e "Risparmio" come voci di allocazione**: 4.6 propone di "Compra Spese mensili" per 160 €. Spendere non è comprare;
  la spesa è un vincolo di budget. Proposta: le voci `spending` non partecipano ai target né al ribilanciamento.
- **Flussi vs stock**: le % del piano (versamenti) e i target (patrimonio) sono trattati come la stessa cosa. Con v4 i tematici
  vanno a 0% ma "le posizioni non vengono vendute": il 12,4% di tematici esistente sarà fuori target per sempre, e l'aderenza
  crollerà dal giorno dell'attivazione. Decidere se all'attivazione i target cambiano subito o convergono gradualmente.
- **Chi spunta le voci?** Oggi a mano. I PAC automatici (FTSE "PAC 2 dic") dovrebbero risultare fatti dal sync del broker;
  la pausa di Bitcoin è "in pausa? vedi agente": l'agente può mettere in pausa una voce del piano approvato senza firma?
- **Rischio 6/10 e costo annuo**: formula non definita.
- **Rendimento "all'anno" dello storico**: quale metrica (TWR, MWR/IRR)? Su periodi di 12–14 mesi l'annualizzazione è poco significativa.

Rischi

- **Regolamentare**: suggerimenti su strumenti specifici (Nasdaq, BTP, crypto), ribilanciamenti con vendite e "Chiedi
  all'agente di rivedere i target" configurano potenzialmente **consulenza in materia di investimenti** (MiFID II): serve
  inquadramento legale, profilazione di adeguatezza, disclaimer e log delle raccomandazioni.
- **Sicurezza**: l'approvazione con PIN deve essere uno step-up lato server (token monouso legato a `planId` e alla versione
  esatta dei contenuti firmati, con hash), non un controllo client. Registrare un audit trail immutabile delle firme.
- **Privacy famiglia**: chi vede le bozze e i piani di quale conto (es. Mamma "sola lettura" sul personale di Papà).
