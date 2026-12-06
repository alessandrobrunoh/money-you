# Obiettivi (6.1–6.3)

## Scopo

Gli **obiettivi** danno un *perché* ai soldi messi da parte: un viaggio, un computer, il fondo di emergenza, l'indipendenza
finanziaria. Ogni obiettivo ha un importo, una scadenza, un accantonamento mensile e una o più **fonti di finanziamento**
(voci del piano o del budget). L'app proietta quando ci si arriva, avvisa se si è in ritardo e adatta il consiglio
all'orizzonte: breve (sotto i 2 anni) → liquidità o conto deposito; lungo (25 anni) → azionario globale con riduzione del
rischio negli ultimi 5 anni.

È la quarta tab della barra di navigazione ("Obiettivi", `/goals`), con sottotitolo "Famiglia · 4 conti". Gli obiettivi
condivisi compaiono anche in 8.2 Patrimonio famiglia.

## Schermate

### 6.1 Obiettivi — `/goals`

Sorgenti: `src/app/features/goals/pages/goals-page/*`, `components/goal-card/goal-card.ts`, `data/goals-store.ts`,
`data/goals.mock.ts`, `data/goal-format.ts`.

- **A cosa serve**: panoramica di tutti gli obiettivi con stato e avanzamento.
- **Cosa mostra**
  - Tre tile: Accantonati 11.054 € (`Σ saved`), Al mese 520 € (`Σ monthly`), In linea "3 su 4" (`count(onTrack)`).
  - Una card per obiettivo (colore per stato: raggiunto verde, in linea primario, in ritardo arancio, lungo periodo neutro)
    con icona su forma, nome, descrizione, %, barra ondulata, "€ salvati di € target", badge stato, riga "Finanziato da …":
    - Fondo emergenza: 7.200 / 7.200 (100%), "Raggiunto", finanziato da Risparmio Revolut · Spese mensili.
    - Giappone 2027: 1.860 / 3.000 (62%), "In linea · ago 2027", Risparmio Revolut · 180 €/mese.
    - MacBook Pro: 1.150 / 2.800 (41%), "In ritardo di 2 mesi", Trading · 40 €/mese.
    - Indipendenza: 844 / 450.000 (0,2%), "Lungo periodo · 2051", FTSE All-World · ETF tematici.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `sort` | menu: "Ordine predefinito", "Più vicini al traguardo" (per % decrescente), "Meno soldi mancanti" (per `target − saved` crescente); non persistito |
| Card | `/goals/{id}` (6.3) |
| FAB "Nuovo obiettivo" | `/goals/new` (6.2) |

- **Logica e regole**: `goalProgress = min(100, saved / target × 100)`; percentuale con un decimale solo sotto l'1%
  (`formatGoalPct`). Colore card da `goalCardTone(tone)`. Gli stati (`tone`, `status`, `onTrack`) sono **campi salvati**, non calcolati.

### 6.2 Nuovo obiettivo — `/goals/new`

Sorgenti: `pages/new-goal-page/*`, `data/goal-plan.ts` (`planGoal`, `parseAmount`, `monthsUntil`), `data/goals-store.ts` (`add`).

- **A cosa serve**: creare un obiettivo e vedere subito se l'accantonamento scelto basta per la scadenza.
- **Cosa mostra** (valori precompilati come il mockup "Giappone 2027")
  - Selettore icona: Viaggio, Casa, Auto, Studio, Tecnologia, Regalo (ognuna con una forma).
  - Nome (default "Giappone 2027"), Importo (default "3.000 €", con errore "Inserisci un importo valido"), Entro (menu scadenze, default "ago 2027").
  - "Da dove arrivano i soldi": chip multi-selezione Risparmio Revolut (default), Spese mensili, FTSE All-World, Trading.
  - "Accantonamento mensile": slider 0–500 €, passo 10 (default 180 €).
  - Card riepilogo (verde se in tempo, arancio altrimenti): "Ci arrivi a luglio 2027", "Un mese prima della scadenza. Ti
    servono almeno 162 €/mese; il resto dei versamenti al piano scende da 1.000 a 820 €.", barra tempo-per-arrivarci / tempo-a-scadenza.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `close` | `/goals` senza salvare |
| Icona calendario nel campo "Entro" | apre il menu scadenze |
| Chip fonti, slider, campi | ricalcolo live del riepilogo |
| "Crea obiettivo" | abilitato se nome non vuoto e importo > 0; aggiunge l'obiettivo allo store e torna a `/goals` |

- **Logica e regole**
  - Scadenze offerte: ogni 3 mesi da +4 a +40 mesi rispetto a `MOCK_TODAY` (15 febbraio 2026), più "ago 2027"; ordinate e deduplicate.
  - `parseAmount`: rimuove `€`, spazi e punti delle migliaia, virgola → punto; rifiuta negativi.
  - `planGoal(amount, monthly, deadline, today = MOCK_TODAY)`:
    - `monthsToDeadline = max(0,5, (fine mese scadenza − oggi) / 30,4375 giorni)`;
    - `minMonthly = round(amount / monthsToDeadline)` (3.000 / ~18,5 = 162);
    - se `monthly ≤ 0`: "Scegli quanto accantonare" e richiesta del minimo;
    - `monthsNeeded = amount / monthly` (16,7) → `arrival = oggi + monthsNeeded` (luglio 2027);
    - `monthsEarly = mese_scadenza − mese_arrivo` (1); `onTime = monthsEarly ≥ 0`;
    - `progress = min(100, monthsNeeded / monthsToDeadline × 100)`;
    - testo "il resto dei versamenti al piano scende da `PLAN_MONTHLY` (1.000) a `max(0, 1.000 − monthly)`".
    - **Nessun rendimento** (né conto deposito né investimento) e nessun saldo iniziale.
  - `GoalsStore.add(draft)`:
    - `id` = slug del nome, reso unico (e mai `new`); fonti vuote → `['Risparmio Revolut']` in silenzio;
    - `saved = 0`, `account = 'Personale'` sempre, `tone = onTime ? 'primary' : 'warning'`,
      `status = onTime ? 'Nuovo · <scadenza>' : 'Da rivedere'`, `description = 'Entro <mese anno>'`;
    - due scenari lineari su 8 punti: "Base · X €/mese" e "Se salti 3 versamenti" (arrivo + 3 mesi, oppure "mai");
    - consiglio fisso "Obiettivo appena creato… L'agente ti avvisa se resti indietro."
    - L'importo mensile **non viene sottratto davvero** dal piano: la frase "scende a 820 €" non ha effetti su 4.x.

### 6.3 Dettaglio obiettivo — `/goals/:id` (es. `/goals/giappone-2027`)

Sorgenti: `pages/goal-detail-page/*`, `data/goal.model.ts`, `data/goals-store.ts` (`addMoney`, `remove`).

- **A cosa serve**: stato di un singolo obiettivo, proiezione con scenari, consiglio dell'agente, versamento una tantum.
- **Cosa mostra** (Giappone 2027)
  - Hero con anello e icona, "62% raggiunto", chip del conto ("Cointestato").
  - Tile: Accantonato 1.860 €, Mancano 1.140 €, Scadenza ago 2027 ("20 mesi").
  - "Proiezione · 180 €/mese · obiettivo 3.000 €": grafico con linea dell'obiettivo e scenari:
    "Base · solo conto deposito 2,25%" → lug 2027 (verde); "Se salti 3 versamenti" → ott 2027 (arancio, tratteggiato).
  - Callout: "Orizzonte breve: niente asset volatili. Mancano meno di 2 anni. Tieni questo obiettivo su liquidità o conto
    deposito: con un calo del 30% su un ETF azionario perderesti 4 mesi di risparmio."
  - Altri obiettivi: Fondo emergenza (storico versamenti reali, consiglio "tienilo su liquidità; se lo usi l'agente propone un
    piano per ricostituirlo"), MacBook Pro (base 40 €/mese → ago 2029 in rosso; "Se passi a 120 €/mese" → ago 2026;
    consiglio "Sposta 80 €/mese dalle spese mensili"), Indipendenza (6% → 2051; 4% → 2055; "l'agente riduce il rischio
    gradualmente negli ultimi 5 anni").
  - Se l'id non esiste: callout "Obiettivo non trovato · Potrebbe essere stato eliminato" con link a `/goals`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Back | `/goals` |
| `edit` (top bar) e "Modifica" (in basso) | `/goals/new`: apre il **form di creazione** con i valori di default, non la modifica dell'obiettivo |
| `more_vert` → "Elimina obiettivo" | rimuove subito l'obiettivo (nessuna conferma, nessun annulla) e torna a `/goals` |
| "Aggiungi soldi" | bottom sheet con chip 50 / 100 / 180 / 500 €; "Aggiungi X €" → `saved += X`; se `saved ≥ target` lo stato diventa "Raggiunto" |
| "Annulla" nel sheet | chiude |

- **Logica e regole**: `missing = max(0, target − saved)`; sottotitolo proiezione con "X €/mese" solo se `monthly > 0`;
  primo scenario con area e punto finale, gli altri tratteggiati; asse Y fino a `target × 1,035`. Gli scenari e i consigli
  degli obiettivi mock sono **serie e testi statici**; `addMoney` non ricalcola scenari, stato "in linea/in ritardo" né
  consigli e non registra da dove arrivano i soldi.

## Flusso dell'area

```mermaid
flowchart TD
  Nav["Tab Obiettivi"] --> L["6.1 Obiettivi"]
  Fam["8.2 Patrimonio famiglia"] -->|"obiettivo condiviso (solo Giappone)"| D
  L -->|"card"| D["6.3 Dettaglio obiettivo"]
  L -->|"FAB"| N["6.2 Nuovo obiettivo"]
  N -->|"Crea obiettivo"| L
  N -->|"Chiudi"| L
  D -->|"Modifica (apre la creazione)"| N
  D -->|"Aggiungi soldi"| S["Sheet: versamento una tantum"]
  S --> D
  D -->|"Elimina"| L
  D -. "fonti: voci del piano" .-> P["4.4 Piano mensile"]
  D -. "nessun link" .-> Chat["7.2 Chat agente"]
```

## Collegamento con piano e budget

```mermaid
flowchart LR
  Plan["Piano attivo: 1.000 €/mese"] --> RR["Voce Risparmio Revolut 18% = 180 €"]
  Plan --> FT["Voce FTSE All-World 44% = 440 €"]
  Plan --> TR["Voce Trading 2% = 20 €"]
  Bud["Budget: Spese mensili"] --> SM["Fonte Spese mensili"]
  RR -->|"180 €/mese"| G1["Giappone 2027"]
  RR --> G0["Fondo emergenza"]
  SM --> G0
  TR -->|"40 €/mese (più della voce)"| G2["MacBook Pro"]
  FT -->|"300 €/mese"| G3["Indipendenza"]
```

Il frontend tratta le fonti come **stringhe** che coincidono con i nomi delle voci del piano. Per il backend vanno scelte le
semantiche, perché oggi convivono due letture contraddittorie:

- **Etichettatura (earmark)**: l'obiettivo "prenota" una parte di una voce esistente del piano (Giappone = i 180 € di
  Risparmio Revolut). L'importo del piano non cambia; il vincolo è `Σ accantonamenti per fonte ≤ importo della voce`.
  Oggi MacBook prende 40 €/mese da Trading che nel piano vale 20 €: violerebbe il vincolo.
- **Sottrazione**: l'obiettivo toglie soldi al piano ("il resto dei versamenti al piano scende da 1.000 a 820 €"), cioè
  diventa una voce in più. Allora la fonte non dovrebbe essere una voce del piano, ma il piano stesso o il budget.

Proposta: adottare l'**etichettatura** (più coerente con fonti = voci), modellare ogni fonte con un riferimento a `PlanItem`
o `BudgetCategory` e un importo, validare il vincolo, e mostrare in 4.4 a quale obiettivo contribuisce ogni voce. Il
"saldo" dell'obiettivo deve poi essere riconciliato con il saldo reale della fonte (vedi incoerenze).

## Modello dati

```ts
interface Goal {
  id: Uuid;
  scopeId: Uuid;                   // conto (Personale, Cointestato, figlio) o famiglia
  name: string;                    // "Giappone 2027"
  description: string | null;      // "Viaggio di 3 settimane"
  icon: string;                    // 'flight'
  shape: ShapeName;
  targetAmount: Money;             // 3.000
  deadline: string;                // "2027-08" (mese); per l'indipendenza solo anno → usare dicembre
  monthlyAmount: Money;            // 180 (somma delle quote delle fonti)
  holdingPolicy: 'cash' | 'deposit' | 'invested'; // breve vs lungo orizzonte
  expectedReturnPct: Decimal | null;              // 2,25 conto deposito, 6 azionario
  kind: 'standard' | 'emergency_fund' | 'retirement_income';
  incomeTarget: Money | null;      // 1.500 €/mese per l'indipendenza
  createdBy: PersonId;
  createdAt: DateTime;
  achievedAt: DateTime | null;
  archivedAt: DateTime | null;     // al posto della cancellazione fisica
}

interface GoalFundingSource {
  goalId: Uuid;
  planItemId: Uuid | null;         // Risparmio Revolut, FTSE All-World, Trading
  budgetCategoryId: Uuid | null;   // "Spese mensili"
  monthlyAmount: Money;
}

interface GoalContribution {
  id: Uuid;
  goalId: Uuid;
  date: Date;
  amount: Money;                   // negativo per prelievi (fondo emergenza usato)
  kind: 'recurring' | 'one_off' | 'return' | 'withdrawal' | 'adjustment';
  monthlyRunItemId: Uuid | null;   // collegamento al piano del mese
  transactionId: Uuid | null;      // movimento reale, se esiste
  createdBy: PersonId | 'system';
}
```

Relazioni: `Scope 1—N Goal 1—N GoalFundingSource N—1 PlanItem | BudgetCategory`; `Goal 1—N GoalContribution`;
`GoalContribution N—0..1 MonthlyRunItem`.

Valori derivati (non salvati):

| Valore | Formula |
|---|---|
| Accantonato (`saved`) | `Σ GoalContribution.amount` (più rendimenti se `invested`/`deposit`) |
| Avanzamento | `min(100, saved / target × 100)` |
| Mancano | `max(0, target − saved)` |
| Valore futuro dopo n mesi | `FV(n) = PV·(1+r)^n + m·((1+r)^n − 1)/r·(1+r)`, `r` = rendimento mensile, `m` = accantonamento (con `r = 0`: `PV + m·n`) |
| Mese di arrivo | minimo `n` con `FV(n) ≥ target` |
| Minimo mensile | `(target − PV·(1+r)^n) · r / (((1+r)^n − 1)(1+r))` con `n` = mesi alla scadenza (con `r = 0`: `(target − PV)/n`) |
| Stato | `reached` se `saved ≥ target`; `on_track` se arrivo ≤ scadenza; `late` (con mesi di ritardo) altrimenti; `long_term` se scadenza oltre una soglia (es. 10 anni) |
| "In linea N su M" | conteggio `reached` + `on_track` |
| Scenario "salti 3 versamenti" | stessa formula con 3 contributi a zero (non semplicemente arrivo + 3 mesi, che vale solo con `r = 0`) |
| Orizzonte breve | mesi alla scadenza < 24 → consiglio liquidità |
| Capitale per rendita | `incomeTarget × 12 / tasso di prelievo` (450.000 = 1.500 × 12 / 4%), possibilmente indicizzato all'inflazione |

Il campo `status` testuale, `tone`, `funding` e `deadlineNote` del mock sono **presentazione** e vanno calcolati.

## API backend necessarie

| Metodo e path | Request → Response | Chi |
|---|---|---|
| `GET /scopes/{scopeId}/goals?sort=default\|progress\|remaining` | → elenco con avanzamento, stato, fonti; riepilogo `{ totalSaved, totalMonthly, onTrack, total }` | membri |
| `GET /households/{id}/goals` | → obiettivi di tutti i conti visibili (6.1 "Famiglia · 4 conti", 8.2) | membri della famiglia secondo permessi |
| `POST /goals/preview` | `{ target, deadline, monthly, sources[], holdingPolicy }` → `{ arrival, monthsEarly, minMonthly, progress, onTime, planImpact }` | tutti (stateless; può restare anche lato client) |
| `POST /scopes/{scopeId}/goals` | `{ name, icon, target, deadline, sources: [{ planItemId \| budgetCategoryId, monthlyAmount }], holdingPolicy }` → obiettivo; 422 se una fonte supera la sua voce | owner/co-titolare |
| `GET /goals/{id}` | → obiettivo, metriche, scenari di proiezione, consiglio | membri |
| `PATCH /goals/{id}` | campi modificabili (nome, importo, scadenza, fonti) | owner/co-titolare |
| `DELETE /goals/{id}` | archiviazione (soft delete) con conferma lato UI | owner/co-titolare |
| `POST /goals/{id}/contributions` | `{ amount, kind: 'one_off', fromAccountId?, note? }` → nuovo saldo, stato | owner/co-titolare |
| `GET /goals/{id}/contributions` | → storico versamenti (serve la serie "storico · versamenti reali") | membri |
| `GET /goals/{id}/projection?scenario=base\|skip3\|monthly:120\|return:4` | → serie e mese di arrivo | membri |

Job asincroni:

- **Accredito mensile**: quando una voce del piano collegata viene eseguita (`MonthlyRunItem` → `done`), crea il
  `GoalContribution` corrispondente secondo la quota della fonte.
- **Ricalcolo stato e consigli** (giornaliero o dopo ogni contributo): stato, ritardo, consiglio per orizzonte; notifica
  "sei rimasto indietro" (promessa in 6.2) e "obiettivo raggiunto".
- **Rendimento**: per obiettivi su conto deposito o investiti, attribuzione del rendimento della fonte.
- **Glide path** per obiettivi a lungo termine: proposta di riduzione del rischio negli ultimi 5 anni (come nuova bozza di
  piano, che passa per l'approvazione, non come modifica automatica).

## Incoerenze, lacune e domande aperte

Date di riferimento

- **Tre "oggi" diversi**: le proiezioni di 6.2 usano `MOCK_TODAY = 15 febbraio 2026`; le note delle scadenze implicano dicembre
  2025 (Giappone "20 mesi" ad agosto 2027, MacBook "6 mesi" a giugno 2026); piani, budget e prestito sono a dicembre 2026
  (la data reale di oggi è 6 dicembre 2026). Con la data reale la scadenza del MacBook (giu 2026) è già passata, e il menu
  scadenze di 6.2 propone mesi già trascorsi. Il backend deve usare l'ora del server in Europe/Rome.

Numeri che non tornano

- **Giappone 2027**: con 1.860 € già accantonati e 180 €/mese, i 1.140 € mancanti richiedono circa 6–7 mesi, non fino a luglio
  2027. Lo scenario base parte da 0 invece che da 1.860 (riproduce il calcolo di 6.2 per un obiettivo nuovo). Lo scenario dice
  "solo conto deposito 2,25%" ma la fonte è "Risparmio Revolut" e 6.2 non considera alcun rendimento. Il consiglio "un calo del
  30% … perderesti 4 mesi di risparmio": 30% di 1.860 € = 558 € ≈ 3 mesi.
- **MacBook Pro**: "In ritardo di 2 mesi" ma la proiezione arriva ad ago 2029 (oltre 3 anni dopo la scadenza). "Se passi a
  120 €/mese → ago 2026": 1.650 € mancanti / 120 € = circa 14 mesi. Il consiglio "sposta 80 €/mese dalle spese mensili per
  comprarlo entro l'estate" non basta (circa 7 mesi × 120 € = 840 € < 1.650 €). La fonte Trading versa 40 €/mese mentre la voce
  Trading del piano vale 20 €/mese.
- **Indipendenza**: 300 €/mese al 6% per 25 anni con 844 € iniziali portano a circa 212.000 €, non 450.000 €; per arrivarci
  servono circa 644 €/mese. Lo scenario al 4% è altrettanto ottimista. Il target non considera l'inflazione (1.500 € del 2051
  valgono molto meno di oggi). Fonte dichiarata `['FTSE All-World']` ma la riga "Finanziato da FTSE All-World · ETF tematici".
- **Fondo emergenza 7.200 € = "6 mesi di spese"** (1.200 €/mese), mentre 4.5 assume 6 mesi = 20% del portafoglio (≈ 2.500 €) e il
  budget 5.1 implica uscite per 2.480 €/mese. E i 7.200 € accantonati superano tutta la liquidità del conto (4.630 € nel
  `PortfolioStore`), a cui si sommerebbero anche i 1.860 € del Giappone: **i saldi degli obiettivi non sono riconciliati con i
  saldi reali**. Il backend deve impedire che `Σ saved degli obiettivi su una fonte > saldo reale della fonte`, o dichiarare che
  gli obiettivi sono virtuali.
- **6.1 contro 8.2**: Patrimonio famiglia mostra gli obiettivi condivisi "Giappone 2027", "Università Ethan" (18%) e "Anticipo
  casa" (41%); gli ultimi due non esistono nello store di 6.1 né sono cliccabili. I conti figlio (8.6) hanno un proprio obiettivo
  "A 18 anni · 25.000 €" separato. Serve un unico modello di obiettivo usato ovunque.

Flussi rotti o mancanti

- **"Modifica" apre la creazione** con i valori di default di Giappone: non esiste la modifica di un obiettivo.
- **Eliminazione senza conferma** né annullamento; nessun effetto su fonti e piano.
- **"Aggiungi soldi" non dice da dove arrivano i soldi**: nessun conto di prelievo, nessun movimento, nessuna traccia nello
  storico. Si può superare il target senza limite; non esiste "preleva" (necessario per il fondo emergenza: "se lo usi…").
- **Stato statico**: `onTrack`, `tone`, `status` sono fissati alla creazione e cambiano solo al raggiungimento del target.
- **Conto sempre "Personale"** alla creazione, nessuna scelta; ma la lista è "Famiglia · 4 conti" e Giappone è "Cointestato".
  Un obiettivo su conto cointestato richiede l'approvazione del co-titolare come il piano?
- **Fonti vuote diventano "Risparmio Revolut"** senza avvisare; "Spese mensili" come fonte di un risparmio è contraddittoria
  (la spesa variabile è consumo).
- **Accantonamento 0 €** permette comunque di creare l'obiettivo (stato "Da rivedere", arrivo "mai").
- **Nessun legame reale con il piano**: la frase "il resto dei versamenti al piano scende da 1.000 a 820 €" non modifica il
  piano, e se lo facesse servirebbe una nuova versione approvata (4.3).
- **Il consiglio promette azioni dell'agente** ("ti avvisa se resti indietro", "riduce il rischio gradualmente", "propone un piano
  per ricostituirlo") che non hanno controparte in 7.x: definire quali automazioni esistono e con quali permessi.
- **Nessun accesso all'agente da 6.3**, pur essendo i consigli generati dall'agente.

Concetti da decidere

- **Obiettivo virtuale o salvadanaio reale?** Etichetta su una voce del piano (proposta) oppure sotto-conto dedicato (es. un
  salvadanaio Revolut collegato). Nel secondo caso `saved` è il saldo sincronizzato.
- **Rendimento**: gli obiettivi brevi su conto deposito maturano interessi (2,25% nello scenario), quelli lunghi sono investiti:
  l'accantonato include i rendimenti? Le plusvalenze realizzate per pagare il viaggio generano imposte (area 5)?
- **Priorità tra obiettivi** quando le fonti non bastano (fondo emergenza prima del MacBook?).
- **Rischio regolamentare**: consigli d'investimento per orizzonte ("puoi restare su ETF azionari globali") sono
  raccomandazioni personalizzate; serve lo stesso inquadramento MiFID e i disclaimer dei piani.
