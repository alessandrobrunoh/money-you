# Obiettivi (6.1–6.3)

## Scopo

Gli **obiettivi** danno un *perché* ai soldi messi da parte: un viaggio, un computer, il fondo di emergenza, l'indipendenza
finanziaria. Ogni obiettivo ha un importo, una scadenza, un accantonamento mensile e una o più **fonti di finanziamento**
(voci del piano attivo del conto). L'app proietta quando ci si arriva, avvisa se si è in ritardo e adatta il consiglio
all'orizzonte: breve (sotto i 2 anni) → liquidità o conto deposito; lungo (oltre 10 anni) → azionario globale con riduzione
del rischio negli ultimi 5 anni.

È la quarta tab della barra di navigazione ("Obiettivi", `/goals`), con sottotitolo "Famiglia · N conti". Gli obiettivi dei conti
condivisi compaiono anche in 8.2 Patrimonio famiglia.

**Dati reali dall'API.** Un obiettivo appartiene a un conto (`/accounts/{a}/goals/…`); la lista 6.1 legge gli obiettivi di tutti i
conti visibili della famiglia (`GET /goals`). Il server calcola proiezione, stato e la **coerenza con il piano** (D6: gli
accantonamenti sono una quota "etichettata" delle voci del piano, non soldi in più). Il frontend deriva da questi dati colori, testi,
consigli e gli scenari "e se…".

Fonti:

- store: `src/app/features/goals/data/goals-store.ts` (`GoalsStore`, `root`: lista e comandi);
- tipi API: `data/goals.dto.ts`; view model: `data/goal.model.ts`, `data/goal-view.ts` (`toGoal`, scenari, consigli);
- calcoli locali: `data/goal-plan.ts` (`planGoal`, `parseAmount`, mesi), `data/goal-format.ts` (percentuale e colore della card);
- pagine e componenti: `pages/goals-page`, `pages/new-goal-page`, `pages/goal-detail-page`, `components/goal-card/goal-card.ts`.

## Schermate

### 6.1 Obiettivi — `/goals`

Sorgenti: `src/app/features/goals/pages/goals-page/*`, `components/goal-card/goal-card.ts`, `data/goals-store.ts`,
`data/goal-format.ts`, `data/goal-view.ts`.

- **A cosa serve**: panoramica di tutti gli obiettivi della famiglia con stato e avanzamento.
- **Dati e API**: `GET /goals` → `{ accounts: [{ accountId, accountName, goals, coherence }], summary }`.
- **Cosa mostra**
  - Tre tile calcolate dal server: Accantonati (`summary.totalSaved`), Al mese (`summary.totalMonthly`), In linea
    "N su M" (`summary.onTrack` su numero di obiettivi).
  - Una card per obiettivo (colore per stato: raggiunto verde, in linea primario, in ritardo o senza fondi arancio, lungo periodo
    neutro) con icona su forma, nome, descrizione ("<conto> · entro <mese anno>"), %, barra ondulata, "€ salvati di € target", badge
    stato ("Raggiunto", "In linea · ago 2027", "In ritardo di N mesi", "Lungo periodo · 2051"…), riga "Finanziato da <voci> · X €/mese".
    Con una sola fonte che prende parte di una voce, la riga dice la quota: "Finanziato da FTSE All-World · 100 € di 440 €/mese"
    (`funding[].itemAmount`), così una voce che finanzia più obiettivi si legge divisa, non contata due volte.
  - Avviso "Accantonato oltre il patrimonio" quando gli obiettivi di un conto hanno messo da parte più di quanto vale il conto
    (`saved_exceeds_wealth`).
  - "Patrimonio assegnato · Ogni euro ha un solo obiettivo": una riga per conto con obiettivi, "X € accantonati su Y €" e "Z € liberi"
    (`coherence.earmarked`, `wealth`, `freeWealth`; senza `balance.view` solo l'accantonato).
  - Stato vuoto ("Nessun obiettivo") o di errore (`errorMessage`).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `sort` | menu: "Ordine predefinito", "Più vicini al traguardo" (per % decrescente), "Meno soldi mancanti" (per `target − saved` crescente); non persistito |
| Card | `/goals/{id}` (6.3, `id` = UUID dell'obiettivo) |
| FAB "Nuovo obiettivo" | `/goals/new` (6.2); visibile solo con `goals.edit` sul conto attivo |

- **Logica e regole**: `goalProgress = min(100, saved / target × 100)`; percentuale con un decimale solo sotto l'1%
  (`formatGoalPct`). Stato e tono vengono da `projection.status` del server (`reached`, `on_track`, `late`, `long_term`,
  `no_deadline`, `unfunded`); "In linea" = raggiunti + in linea.

### 6.2 Nuovo obiettivo — `/goals/new` (modifica: `/goals/new?edit=<id>`)

Sorgenti: `pages/new-goal-page/*`, `data/goal-plan.ts`, `data/goals-store.ts` (`create`, `update`, `putFunding`).

- **A cosa serve**: creare un obiettivo (o modificarne uno) e vedere subito se l'accantonamento scelto basta per la scadenza.
- **Dati e API**: conto = quello attivo (o quello dell'obiettivo in modifica); coerenza del conto dalla lista `GET /goals`; voci del
  piano attivo da `GET /accounts/{a}/plans/{planId}` (solo voci diverse da `spending`).
- **Cosa mostra**
  - Selettore icona: Viaggio, Casa, Auto, Studio, Tecnologia, Regalo (ognuna con una forma).
  - Nome (vuoto; in modifica quello dell'obiettivo), Importo (default "3.000 €", errore "Inserisci un importo valido"), Entro (menu
    scadenze, default a +18 mesi da oggi).
  - "Da dove arrivano i soldi": chip multi-selezione con le **voci del piano attivo** del conto (preselezionata la prima voce di
    risparmio). Senza piano attivo i chip non ci sono e l'accantonamento diventa una fonte "Accantonamento mensile" senza voce.
  - "Accantonamento mensile": slider 0–500 € (di più se l'obiettivo in modifica ha già un importo maggiore), passo 10, default 180 €.
  - Card riepilogo (verde se in tempo e le fonti bastano, arancio altrimenti): "Ci arrivi a <mese anno>", "Un mese prima della
    scadenza. Ti servono almeno N €/mese; il resto dei versamenti al piano scende da X a Y €", barra tempo-per-arrivarci /
    tempo-a-scadenza. Se le fonti non bastano: "Le fonti non bastano · Le voci scelte valgono X €/mese…".
  - Avviso "Serve la firma degli altri titolari…" se il server risponde 202 (vedi lacune).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `close` | `/goals` (o `/goals/{id}` in modifica) senza salvare |
| Chip fonti, slider, campi | ricalcolo live del riepilogo |
| "Crea obiettivo" / "Salva modifiche" | abilitato con nome non vuoto, importo > 0, fonti sufficienti e `goals.edit` sul conto. Creazione: `POST /accounts/{a}/goals` poi `PUT /accounts/{a}/goals/{id}/funding`, e torna a `/goals`. Modifica: `PATCH /accounts/{a}/goals/{id}` (nome, importo, scadenza, icona) e `PUT …/funding` solo se le fonti cambiano, poi `/goals/{id}` |

- **Logica e regole**
  - Scadenze offerte: +18 mesi, ogni 3 mesi da +4 a +40 mesi rispetto a oggi, più la scadenza dell'obiettivo in modifica; ordinate e
    deduplicate.
  - `parseAmount`: rimuove `€`, spazi e punti delle migliaia, virgola → punto; rifiuta negativi.
  - **Fonti (D6)**: l'accantonamento si distribuisce sulle voci scelte nell'ordine del piano, ognuna fino al proprio importo mensile
    (`resolvedAmount`). Se l'accantonamento supera la somma delle voci scelte il salvataggio è bloccato.
  - `holdingPolicy` scelta dall'orizzonte: < 24 mesi `liquid`, > 120 mesi `growth`, altrimenti `balanced`. Rendimento atteso e
    saldo iniziale non vengono inviati (default 0).
  - `planGoal(mancante, mensile, scadenza, pianoLibero)` (**calcolo locale**, lineare, senza rendimento):
    - `monthsToDeadline = max(0,5, (fine mese scadenza − oggi) / 30,4375 giorni)`; `minMonthly = round(mancante / monthsToDeadline)`;
    - se `mensile ≤ 0`: "Scegli quanto accantonare" e richiesta del minimo;
    - `monthsNeeded = mancante / mensile` → mese di arrivo; `monthsEarly = scadenza − arrivo`; `onTime = monthsEarly ≥ 0`;
    - "il resto dei versamenti al piano scende da X a Y": X = `coherence.unearmarked` (quota del piano non ancora prenotata da altri
      obiettivi, più la quota attuale dell'obiettivo in modifica), Y = `max(0, X − mensile)`. Senza piano attivo la frase non compare.
  - Se la creazione riesce ma il salvataggio delle fonti fallisce, un nuovo tentativo salva solo le fonti (non duplica l'obiettivo).
  - L'importo mensile **non modifica il piano**: lo prenota (earmark). Il piano cambia solo con una nuova versione approvata (4.3).

### 6.3 Dettaglio obiettivo — `/goals/:id`

Sorgenti: `pages/goal-detail-page/*`, `data/goal-view.ts`, `data/goals-store.ts` (`addMoney`, `archive`).

- **A cosa serve**: stato di un singolo obiettivo, proiezione con scenari, consiglio, storico dei versamenti, versamento una tantum.
- **Dati e API**: la route porta solo l'UUID; il conto si ricava dalla lista `GET /goals`, poi `GET /accounts/{a}/goals/{id}`
  (obiettivo + coerenza) e `GET /accounts/{a}/goals/{id}/contributions`.
- **Cosa mostra**
  - Hero con anello e icona, "X% raggiunto", chip del conto.
  - Tile: Accantonato, Mancano (`projection.missing`), Scadenza con nota ("8 mesi").
  - "Proiezione · X €/mese · obiettivo Y €": grafico con la linea dell'obiettivo e gli scenari:
    - **Base**: "conto deposito X%" (liquido con rendimento), "rendimento X% annuo", oppure "X €/mese da <voce>"; mese di arrivo da
      `projection.monthsToTarget`;
    - secondo scenario, a seconda dello stato: "Se passi a N €/mese" (in ritardo o senza fondi, con N = `requiredMonthly` arrotondato
      a 10), "Rendimento (r − 2)% annuo" (lungo periodo), altrimenti "Se salti 3 versamenti";
    - obiettivo raggiunto: una sola linea "Storico · versamenti reali" dai contributi.
  - Callout di consiglio: avviso di coerenza con il piano se c'è (nessun piano attivo, obiettivi oltre il piano, fonte oltre la voce,
    fonte fuori dal piano), altrimenti per stato: raggiunto (per il fondo emergenza "tienilo su liquidità…"), senza accantonamento, in
    ritardo con l'importo necessario, orizzonte lungo, senza scadenza, orizzonte breve ("con un calo del 30% su un ETF azionario
    perderesti N mesi di risparmio", N = `0,3 × saved / mensile`), in linea.
  - "Versamenti": numero, data dell'ultimo, ultimi 5 (nota, data, importo con segno).
  - Se l'id non è nella lista: callout "Obiettivo non trovato" con link a `/goals`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Back | `/goals` |
| `edit` (top bar) e "Modifica" (in basso) | `/goals/new?edit={id}` (solo con `goals.edit` sul conto dell'obiettivo) |
| `more_vert` → "Archivia obiettivo" | foglio di conferma, poi `POST /accounts/{a}/goals/{id}/archive` e ritorno a `/goals` (l'obiettivo resta sul server, esce dalla lista) |
| "Aggiungi soldi" | bottom sheet con chip 50 / 100 / 180 / 500 €; "Aggiungi X €" → `POST /accounts/{a}/goals/{id}/contributions { amount }`, ricarica dettaglio, contributi e lista |
| "Annulla" nei fogli | chiude |

- **Logica e regole**: proiezione, stato, mesi di ritardo e importo necessario vengono dal server
  (`backend/crates/api/src/domain/projection.rs`: capitalizzazione mensile, versamento a inizio mese). Gli scenari alternativi sono
  **ricalcolati nel client** con la stessa formula (`valueAt`, `monthsToTarget` in `goal-view.ts`), perché l'API restituisce solo la
  proiezione base. Asse Y fino a `target × 1,035`.

## Flusso dell'area

```mermaid
flowchart TD
  Nav["Tab Obiettivi"] --> L["6.1 Obiettivi"]
  Fam["8.2 Patrimonio famiglia"] -->|"obiettivo condiviso"| D
  L -->|"card"| D["6.3 Dettaglio obiettivo"]
  L -->|"FAB (goals.edit)"| N["6.2 Nuovo obiettivo"]
  N -->|"Crea obiettivo"| L
  N -->|"Chiudi"| L
  D -->|"Modifica (?edit=id)"| E["6.2 Modifica obiettivo"]
  E -->|"Salva / Chiudi"| D
  D -->|"Aggiungi soldi"| S["Sheet: versamento una tantum"]
  S --> D
  D -->|"Archivia (con conferma)"| L
  M["4.4 Piano mensile: voce spuntata"] -. "accredito automatico (backend)" .-> D
  D -. "nessun link" .-> Chat["7.2 Chat agente"]
```

## Collegamento con piano e budget

```mermaid
flowchart LR
  Plan["Piano attivo del conto"] --> RR["Voce di risparmio, es. 180 €"]
  Plan --> FT["Voce d'investimento, es. 440 €"]
  RR -->|"prenota 180 €/mese"| G1["Obiettivo A"]
  FT -->|"prenota 300 €/mese"| G3["Obiettivo B"]
  Run["Mese (monthly run): voce fatta"] -->|"accredita la quota"| G1
  Run --> G3
```

Il modello adottato è l'**etichettatura (earmark)** proposta nella versione precedente di questa scheda (D6):

- ogni fonte (`goal_funding_sources`) punta a una voce del piano (`planItemId`) con un importo mensile, oppure è un importo etichettato
  senza voce ("Accantonamento mensile" quando il conto non ha un piano attivo);
- le fonti **non cambiano il piano**: il server controlla la coerenza e restituisce avvisi (`coherence.warnings`):
  `no_active_plan`, `funding_exceeds_plan` (gli obiettivi prenotano più del piano), `funding_exceeds_item` (più della voce),
  `source_not_in_active_plan` (la voce non è più nel piano in vigore). Il frontend li mostra come consiglio in 6.3 e blocca in 6.2
  le fonti che superano le voci scelte;
- `coherence.unearmarked` è la parte del piano non prenotata da nessun obiettivo (usata nel testo di 6.2);
- **accredito automatico**: quando in 4.4 si spunta una voce del mese, il server crea il `GoalContribution` di ogni obiettivo
  finanziato dalla voce del piano corrispondente (la quota prenotata, in proporzione se le fonti superano la voce; una volta per voce);
  togliendo la spunta lo storna (`backend/crates/api/src/routes/goals/credits.rs`).

### Regola: ogni euro ha un solo obiettivo (G6)

Un euro non può essere contato per due obiettivi, né nei flussi né nello stock:

- **Ogni mese**: la somma delle fonti che prendono da una voce del piano non supera l'importo della voce. Il server rifiuta il
  salvataggio delle fonti oltre la voce (422 `exceeds_item`, già in vigore) e segnala `funding_exceeds_item` se la voce cambia dopo.
  Ogni fonte riporta l'importo della voce (`funding[].itemAmount`), così la card dice "100 € di 440 €/mese".
- **Messo da parte**: la somma di `savedAmount` degli obiettivi attivi di un conto non supera il **patrimonio del conto** (valore
  delle posizioni aperte, lo stesso totale di Home). Il server lo controlla quando si crea un obiettivo con `savedAmount` e su ogni
  "Aggiungi soldi" positivo: oltre il patrimonio libero risponde 422 `exceeds_wealth` (su `savedAmount` o `amount`) con il massimo
  possibile, se l'utente ha `balance.view`. Prelevare da un obiettivo libera i soldi per un altro.
- **Eccezioni dichiarate**: gli accrediti automatici dal piano del mese non sono bloccati (l'acquisto aggiunge al conto gli stessi
  soldi che accredita); se il mercato scende, gli obiettivi possono superare il patrimonio senza nessuna scrittura: la coerenza lo
  segnala con `saved_exceeds_wealth` (`excess` = quanto si è oltre) e 6.1/6.3 mostrano l'avviso.
- **Conti diversi**: voci con lo stesso nome su conti diversi (FTSE All-World su Personale, Conto Ethan, Conto Carol) sono soldi
  diversi; la card mostra il conto nella descrizione.
- Dati demo: ogni conto ha gli obiettivi entro il 97% del patrimonio (Ethan 3.050 € su 3.150 €, Carol 1.200 € su 1.240 €), così le
  normali oscillazioni dei prezzi demo non generano avvisi.

### Fondo emergenza: una sola definizione (H4)

Il traguardo dell'obiettivo `emergency_fund` non si scrive a mano: è `mesi della regola di Rischio × spese mensili medie` (costi
fissi ricorrenti in media mensile + budget variabile del mese), la stessa cifra che controlla 2.4 Rischio
(`targetSource = emergency_rule`, `targetMonths`). Cambiare il traguardo dall'obiettivo risponde 422 `follows_risk_rule`; si cambiano
i mesi in Rischio.

## Modello dati

Come lo restituisce l'API (`data/goals.dto.ts`):

```ts
interface GoalDto {
  id: Uuid; accountId: Uuid;
  name: string; icon: string; color: string;
  kind: 'standard' | 'emergency_fund' | 'retirement';
  targetAmount: number;
  deadline: string | null;                 // "YYYY-MM-01"
  holdingPolicy: 'liquid' | 'balanced' | 'growth';
  expectedReturnPct: number;
  savedAmount: number;                     // quota etichettata di posizioni reali, mossa dai contributi
  achievedAt: string | null; archivedAt: string | null;
  createdBy: Uuid | null; createdAt: string;
  targetSource: 'manual' | 'emergency_rule'; targetMonths: number | null;  // fondo emergenza: dalla regola di Rischio
  funding: { id; planItemId: Uuid | null; label: string; monthlyAmount: number; itemAmount: number | null }[];
  projection: ProjectionDto;               // calcolata dal server
}

interface ProjectionDto {
  monthlyFunding: number; expectedReturnPct: number; progressPct: number; missing: number;
  monthsToTarget: number | null;           // null = mai (entro 100 anni)
  projectedCompletion: string | null; monthsToDeadline: number | null;
  onTrack: boolean | null; monthsLate: number | null; requiredMonthly: number | null;
  shortHorizon: boolean;                   // < 24 mesi
  status: 'reached' | 'on_track' | 'late' | 'long_term' | 'no_deadline' | 'unfunded';
}

interface CoherenceDto {
  planId: Uuid | null; planMonthlyAmount: number | null; fundingTotal: number;
  unearmarked: number | null;              // null senza piano attivo
  earmarked: number;                       // Σ saved degli obiettivi attivi del conto
  wealth: number | null;                   // patrimonio del conto (null senza balance.view)
  freeWealth: number | null;               // max(0, wealth − earmarked)
  warnings: { code; message; planItemId; goalIds; excess }[];  // + saved_exceeds_wealth
}

interface ContributionDto { id; day; amount; note; createdBy; createdAt }   // amount negativo = prelievo
```

Relazioni: `Account 1—N Goal 1—N GoalFundingSource N—0..1 PlanItem`; `Goal 1—N GoalContribution N—0..1 MonthlyRunItem`.

Valori derivati:

| Valore | Dove | Formula |
|---|---|---|
| Avanzamento, mancano | server | `min(100, saved / target × 100)`, `max(0, target − saved)` |
| Valore futuro dopo n mesi | server (e client per gli scenari) | capitalizzazione mensile `r = rendimento annuo / 12`, versamento a inizio mese |
| Mese di arrivo | server | minimo `n` con valore ≥ target (`null` oltre 100 anni) |
| Minimo mensile | server | `requiredMonthly` per arrivare alla scadenza |
| Stato | server | `reached` / `on_track` / `late` (con `monthsLate`) / `long_term` (oltre 120 mesi) / `no_deadline` / `unfunded` |
| "In linea N su M" | server | `summary.onTrack` |
| Scenari "e se…" | client | stessa formula con importo, rendimento o 3 versamenti saltati diversi |
| Riepilogo di 6.2 | client | `planGoal`, lineare e senza rendimento |
| Colore, testi di stato, consigli | client | da `projection` e `coherence` (`goal-view.ts`) |
| Capitale per rendita | — | `incomeTarget × 12 / tasso di prelievo`: non modellato (vedi lacune) |

## API usate dal frontend

| Metodo e path | Request → Response | Usato da | Permesso |
|---|---|---|---|
| `GET /goals` | → obiettivi per conto visibile, coerenza per conto, `summary` | 6.1, 6.2, 6.3, 8.2 | `account.view` per conto |
| `GET /accounts/{a}/goals/{id}` | → `GoalDetailDto` (obiettivo + coerenza) | 6.3 | `account.view` |
| `GET /accounts/{a}/goals/{id}/contributions` | → `ContributionDto[]` | 6.3 | `account.view` |
| `POST /accounts/{a}/goals` | `{ name, icon, color, targetAmount, deadline, holdingPolicy }` → `GoalDetailDto` | 6.2 | `goals.edit` |
| `PATCH /accounts/{a}/goals/{id}` | campi modificabili → `GoalDetailDto` | 6.2 (modifica) | `goals.edit` |
| `PUT /accounts/{a}/goals/{id}/funding` | `{ sources: [{ planItemId \| label, monthlyAmount }] }` → `GoalDetailDto` | 6.2 | `goals.edit` |
| `POST /accounts/{a}/goals/{id}/contributions` | `{ amount, note? }` → `{ contribution, goal }` | 6.3 | `goals.edit` |
| `POST /accounts/{a}/goals/{id}/archive` | → `GoalDetailDto` | 6.3 | `goals.edit` |
| `GET /accounts/{a}/plans/{planId}` | → voci del piano attivo (chip delle fonti) | 6.2 | `account.view` |
| `GET /accounts/{a}/goals` | → obiettivi del conto | 2.4 (nota sugli obiettivi in liquidità) | `account.view` |

`GoalsStore` gestisce anche una risposta **202** con una richiesta di approvazione (`{ action, minApprovals, approvals, status }`):
la UI mostra "Serve la firma degli altri titolari del conto…" invece di confermare. Oggi però il backend non trasforma in approvazione
nessuna scrittura sugli obiettivi (vedi lacune).

Ancora **mancanti**:

- prelievo esplicito dall'obiettivo (l'API accetta importi negativi, la UI offre solo versamenti positivi);
- eliminazione definitiva / ripristino di un obiettivo archiviato (l'API supporta `?archived` in lettura, la UI no);
- proiezioni per scenario lato server (`?scenario=…`): oggi il client le ricalcola;
- notifiche "sei rimasto indietro" / "obiettivo raggiunto" e il glide path per gli obiettivi lunghi promessi dai consigli.

## Incoerenze, lacune e domande aperte

**Risolte dal backend**

- **Tre "oggi" diversi**: proiezioni e scadenze usano la data reale (server e `new Date()` nel client); il menu scadenze parte da oggi.
- **Stato statico**: stato, ritardo e consiglio sono ricalcolati a ogni lettura dalla proiezione del server.
- **Giappone/MacBook/Indipendenza con numeri sbagliati**: proiezioni, importo necessario e scenari derivano da una sola formula a partire
  dal saldo attuale (non più da 0), con capitalizzazione quando c'è un rendimento.
- **Fonti come stringhe** e **MacBook che prende 40 € da una voce da 20 €**: le fonti sono voci del piano con un importo; il server segnala
  `funding_exceeds_item` e 6.2 impedisce di superare le voci scelte.
- **Fonti vuote → "Risparmio Revolut" in silenzio**: non succede più; senza piano attivo la fonte è "Accantonamento mensile" ed è
  dichiarata.
- **"Modifica" apre la creazione**: ora `/goals/new?edit=<id>` modifica davvero l'obiettivo.
- **Eliminazione senza conferma**: ora è un'archiviazione con foglio di conferma.
- **Conto sempre "Personale"**: l'obiettivo nasce sul conto attivo (e la lista mostra tutti i conti visibili).
- **6.1 contro 8.2**: entrambe leggono `GET /goals`; gli obiettivi condivisi di 8.2 sono cliccabili e aprono 6.3.
- **Nessun legame reale con il piano**: le fonti prenotano voci del piano (senza modificarlo) e spuntare una voce del mese accredita gli
  obiettivi collegati.

- **Doppio conteggio (G6)**: "ogni euro ha un solo obiettivo" (vedi la regola sopra): `Σ saved ≤ patrimonio del conto` su creazione e
  versamenti, fonti entro la voce, quota della voce sulla card e avviso in 6.1 quando un conto è oltre.
- **Fondo emergenza diverso tra Rischio e Obiettivi (H4)**: una sola definizione, il traguardo segue la regola di Rischio.

**Ancora aperte**

- **Saldi degli obiettivi contro saldi reali**: il limite è il patrimonio dell'intero conto, non le posizioni di una categoria (un
  fondo emergenza "liquid" può etichettare anche ETF). "Aggiungi soldi" non dice da dove arrivano i soldi e non crea movimenti: il
  saldo resta un'etichetta dichiarata dall'utente.
- **Riepilogo di 6.2 lineare** (senza rendimento né capitalizzazione), mentre 6.3 usa la proiezione del server con rendimento: per lo
  stesso obiettivo il mese di arrivo può differire tra creazione e dettaglio.
- **Rendimento atteso** non impostabile dalla UI (default 0): lo scenario "conto deposito X%" compare solo per obiettivi creati con un
  rendimento (es. i dati demo).
- **Approvazione sui conti condivisi**: il frontend gestisce il 202, ma il backend applica subito le scritture sugli obiettivi anche sui
  conti cointestati. Va deciso se un obiettivo su un conto condiviso richiede la firma del co-titolare come il piano.
- **Accantonamento 0 €** permette comunque di creare l'obiettivo (stato `unfunded`, consiglio "Collega una voce del piano").
- **Prelievi** (necessari per il fondo emergenza: "se lo usi…"): supportati dall'API con importi negativi, non dalla UI.
- **Il consiglio promette azioni dell'agente** ("l'agente ti propone un piano per ricostituirlo", "riduce il rischio gradualmente negli
  ultimi 5 anni") che non hanno controparte in 7.x.
- **4.4 non mostra a quale obiettivo contribuisce ogni voce**, anche se il server accredita gli obiettivi quando la voce è fatta.
- **Nessun accesso all'agente da 6.3**, pur essendo i consigli presentati come dell'agente.
- **Indipendenza / obiettivi di rendita**: il target non considera l'inflazione e il "capitale per rendita" (`incomeTarget`) non è
  modellato; il tipo `retirement` esiste ma non ha campi propri.

**Concetti da decidere**

- **Obiettivo virtuale o salvadanaio reale?** Oggi è un'etichetta (D6). In alternativa, un sotto-conto dedicato collegato a una
  posizione, con `saved` = saldo sincronizzato.
- **Rendimento**: l'accantonato include i rendimenti della fonte? Le plusvalenze realizzate per pagare il viaggio generano imposte
  (area 5)?
- **Priorità tra obiettivi** quando le fonti non bastano (fondo emergenza prima del MacBook?): oggi una voce che finanzia più obiettivi
  oltre il suo importo li accredita in proporzione.
- **Rischio regolamentare**: consigli d'investimento per orizzonte ("puoi restare su ETF azionari globali") sono raccomandazioni
  personalizzate; serve lo stesso inquadramento MiFID e i disclaimer dei piani.
