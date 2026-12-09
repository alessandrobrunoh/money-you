# Piani (4.1–4.6)

## Scopo

Il **piano** è il cuore della piattaforma: descrive *dove vanno ogni mese i soldi liberi* del conto (spese variabili,
risparmio, investimenti, trading) e *quale composizione del patrimonio* si vuole mantenere (target per categoria). Le due
cose sono separate (D3): le **voci** sono i flussi mensili, i **target** sono lo stock. Tutto il resto ruota intorno al piano:

- la Home mostra l'**aderenza al piano** (punteggio 0–100, calcolato dal server) e le categorie fuori target;
- il **piano del mese** è la checklist operativa che l'utente spunta;
- i **target** e la **tolleranza** dicono quando il portafoglio "deriva";
- il **ribilanciamento** usa il versamento del mese per riportare il portafoglio verso i target;
- gli **obiettivi** (area 6) e il **budget** (area 5) sono fonti e vincoli del piano.

Un solo piano è attivo per conto ("Uno attivo alla volta"). Ogni modifica produce una **nuova versione** (v1, v2, v3…) che
nasce come bozza e va inviata; serve la **firma di tutti i titolari** del conto (proprietario, co-titolari, tutori), ciascuna
confermata con una **strong auth** (password o codice TOTP, D8). Con un solo titolare l'invio vale già come firma e la versione
entra subito in vigore. Le versioni superate finiscono nello **storico**.

Utenti: il titolare che costruisce il piano; i co-titolari che lo approvano; l'agente AI che suggerisce target, pause e
ribilanciamenti.

Fonti comuni:

- `src/app/features/plans/data/plans-api.ts`: letture reattive (`plansResource`, `planDetailResource`, `planDiffResource`,
  `currentRunResource`, `runHistoryResource`, `rebalancePreviewResource`, `budgetMonthResource`, `platformsResource`,
  `instrumentsResource`), tutte legate al conto attivo, e i comandi di `PlansApi`;
- `data/plans.dto.ts` (forme dell'API), `data/plan-view.ts` (etichette, date, colori, dettaglio voce), `data/plan-templates.ts`
  (modelli locali "60/40" e "Tutto mondo");
- `src/app/core/data/portfolio-store.ts` per allocazione, aderenza, piano attivo e tolleranza;
- `src/app/shared/ui/strong-auth-sheet/strong-auth-sheet.ts` per la conferma di identità prima delle firme.

Permessi: le scritture (bozze, voci, target, invio, ritiro, spunta del mese, ribilanciamento) richiedono `plan.edit`; le firme e il
rifiuto richiedono `plan.approve` (`session.can(...)`). Senza permesso le azioni sono nascoste o disabilitate; il server applica gli
stessi controlli e rifiuta anche le scritture su un conto non attivo.

## Schermate

### 4.1 I miei piani — `/plans`

Sorgenti: `pages/plans-page/*`, componente `components/plan-legend/plan-legend.ts`.

- **A cosa serve**: vista d'insieme del ciclo di vita dei piani: quello attivo, la versione in attesa di firme (o l'ultima bozza),
  le altre bozze, le versioni programmate, lo storico.
- **Dati**: `GET /accounts/{id}/plans` (tutte le versioni, più recenti prima), `GET /accounts/{id}/plans/{pid}` per la versione attiva
  e per quella in attesa, `GET /accounts/{id}/plans/{pid}/diff` per i badge delle differenze.
- **Cosa mostra**
  - Card "ATTIVO": nome, `vN · in vigore dal …`, importo mensile, donut con "N voci" e legenda calcolata dalle voci: investimenti
    raggruppati per categoria, risparmio insieme, "Spese e trading" nel donut ma nascosta dalla legenda (`hideInLegend`).
  - Sezione "In attesa di approvazione" (o "Bozza"): nome, `vN · bozza di <autore> · partirebbe il …`, badge differenze
    (`+ voce` per le aggiunte, `− voce` o `− N voci` per le rimozioni) e testo sulle firme: "Serve la tua firma e quella di …",
    "Conto cointestato: serve anche l'ok di …", "Firme N di M", oppure "Non ancora inviata" per una bozza.
  - "Bozze" (le altre), "Programmato" (versioni approvate che partono in un mese futuro), "Storico" (versioni archiviate con periodo e
    importo mensile; il rendimento annualizzato non ha ancora un endpoint) con il link "Tutte le versioni" (4.7); senza versioni
    archiviate una nota spiega che finiranno lì.
  - Senza piani: "Nessun piano attivo. Crea il primo con «Nuovo piano»".
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| Menu `more_vert` della card attiva | "Piano di <mese>" → `/plans/monthly`; "Modifica target" → `/plans/targets`; "Ribilancia" → `/plans/rebalance` (le ultime due solo con `plan.edit`) | — |
| "Vedi tutto" | `/plans/targets` (porta ai target, non al dettaglio delle voci del piano) | — |
| "Duplica come bozza" | `POST /accounts/{id}/plans` `{ basedOnId: <attivo> }` (copia target e voci), poi `/plans/new?id=<bozza>` | `plan.edit` |
| "Rivedi e approva" | `/plans/approve?id=<versione>` | — |
| "Continua la bozza" / riga di una bozza | `/plans/new?id=<bozza>` | `plan.edit` |
| Voci di programmato e storico | `/plans/versions/<id>` (4.8, sola lettura) | — |
| "Tutte le versioni" / menu "Versioni del piano" | `/plans/versions` (4.7) | — |
| FAB "Nuovo piano" | `/plans/new` (riapre l'ultima bozza se c'è, altrimenti ne crea una al "Continua") | `plan.edit` |

### 4.2 Nuovo piano · Allocazione — `/plans/new?id=<bozza>`

Sorgenti: `pages/plan-builder-page/*`, `data/plan-templates.ts`.

- **A cosa serve**: passo 2 di 3 della creazione di una nuova versione: decidere *cosa compri ogni mese* e in che percentuale.
- **Dati**: elenco dei piani; dettaglio della bozza (`?id`, altrimenti l'ultima bozza) e della versione attiva;
  `GET /accounts/{id}/budget/{YYYY-MM}` per i soldi liberi (`availableForPlan`, D5); `GET /platforms` e `GET /instruments?limit=100`
  per il dettaglio delle voci.
- **Cosa mostra**
  - Titolo "Bozza vN", stepper "Passo 2 di 3 · cosa compri ogni mese" (il passo 1 non esiste in nessuna schermata).
  - Card importo: "Ogni mese dividi € X di € Y liberi dal budget" (Y = entrate − costi fissi − budget variabile del mese), anello
    "% allocato" (verde a 100%, arancio altrimenti), barra impilata con le voci. L'importo è quello della bozza, altrimenti quello del
    piano attivo, altrimenti i soldi liberi del budget.
  - Elenco delle voci (della bozza, del piano attivo se non c'è bozza, o del modello scelto) con % e importo mensile; dettaglio con
    strumento, piattaforma e giorno del PAC.
  - Chip "Parti da un modello": "Copia piano attivo" (dal server), "60/40" e "Tutto mondo" (righe locali di `plan-templates.ts`,
    risolte sulle categorie del conto, senza strumento).
  - Se la versione non è più una bozza: "La versione vN non è più una bozza e non si può modificare" con il link al confronto.
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| `close` in alto | `/plans` | — |
| `more_vert` → "Elimina bozza" | `DELETE /accounts/{id}/plans/{pid}` (solo bozze), poi `/plans` | `plan.edit` |
| "Aggiungi ETF, indice, azione, crypto, bond…" | `/positions/search` (3.5, pensata per aggiungere *posizioni*, non voci di piano; nessun ritorno al builder) | — |
| Chip modello | sostituisce in blocco le righe; deselezionando si torna alla bozza | — |
| "Continua · confronta con l'attuale" | crea la bozza se manca (`POST …/plans` con `basedOnId` del piano attivo, o con `monthlyAmount` per un primo piano); salva le righe con `PUT …/plans/{pid}/items` se è stato scelto un modello; se la bozza non ha target li ricava dalle voci per categoria (`PUT …/plans/{pid}/targets`, somma 100); poi `/plans/approve?id=<bozza>` | `plan.edit` |

- **Logica e regole** (`plan-builder-page.ts`)
  - `allocated = Σ pct_voce` (le voci in importo fisso sono convertite su `monthlyAmount`); "Continua" è attivo solo con almeno una
    riga e `allocated ≤ 100`.
  - Importo per riga: `monthly × pct / 100`.
  - Le percentuali **non sono modificabili** voce per voce: non ci sono slider o input; si può solo scegliere un modello.
  - Il dettaglio delle voci usa al massimo i primi 100 strumenti del catalogo (limite del server): oltre, il ticker può mancare.

### 4.3 Approva piano — `/plans/approve?id=<versione>`

Sorgenti: `pages/plan-approval-page/*`.

- **A cosa serve**: passo 3 di 3. Confronto con la versione attiva, regole di entrata in vigore, raccolta delle firme.
- **Dati**: elenco dei piani, `GET …/plans/{pid}` (target, voci, approvazioni) e `GET …/plans/{pid}/diff` (contro la versione attiva).
  Senza `?id` mostra la prima versione in attesa di firme, altrimenti l'ultima bozza.
- **Cosa mostra**
  - Testata "VN ATTIVO <nome> → VN BOZZA/NUOVO <nome>".
  - "Cosa cambia": per voce la nuova % e il delta in punti (aggiunte, modifiche con "era <vecchio nome>", rimozioni a 0%).
  - Target di patrimonio per categoria con il delta (D3, separati dalle voci).
  - "Effetti": "Ogni mese € X (era € Y)" e "Voci N (era M)". Costo annuo e rischio dei mockup non sono calcolati.
  - Note: "Parte il 1 <mese>. <Mese corrente> resta con vN." (o "Entra in vigore appena arrivano tutte le firme"), "vN va nello
    storico, puoi sempre consultarla", "Le posizioni attuali non vengono vendute: cambia solo dove vanno i nuovi soldi".
  - "Approvazioni N di M": ogni titolare con "Approvato il …", "Rifiutato · commento" o "In attesa · notificata".
  - Dopo una firma che aspetta altri: "Firma registrata. In attesa di approvazione da …"; per le versioni chiuse una nota di stato
    (in vigore, programmata, nello storico, rifiutata, ritirata).
- **Azioni** (dipendono dallo stato della versione e dalla persona)

| Stato / caso | Azioni | Chiamata |
|---|---|---|
| Bozza, con `plan.edit` | "Firma e invia" (se si ha anche `plan.approve`) o "Invia per approvazione"; "Torna alla bozza" → `/plans/new?id=` | `POST …/plans/{pid}/submit` con strong auth |
| In attesa, la mia firma manca, con `plan.approve` | "Approva e firma", "Rifiuta" | `POST …/approve` / `POST …/reject` con strong auth |
| In attesa, firma data o non richiesta | pulsante disabilitato "In attesa di …"; "Ritira la proposta" per chi l'ha creata (con `plan.edit`), altrimenti "Torna ai piani" | `POST …/withdraw` (senza strong auth) |
| Altri stati | "Torna ai piani" | — |

- **Firma con strong auth**: ogni chiamata passa da `withStrongAuth(sheet, …)`. Se il server risponde `403 strong_auth_required`, il
  foglio `mu-strong-auth-sheet` chiede la password (o il codice dell'app authenticator se la 2FA è attiva), chiama
  `POST /auth/strong-auth` e ripete la chiamata una volta. Annullando il foglio non succede nulla. Il PIN del dispositivo non entra
  nel flusso (D8): l'icona del pulsante resta `pin` ma la conferma è password o TOTP.
- **Esiti** (il server risponde sempre `200` con il dettaglio aggiornato; i piani non usano le richieste di approvazione con `202`
  dell'area 8):
  - `submit`: crea una riga di approvazione per ogni titolare; chi invia firma subito se ha `plan.approve`. Se non resta nessuno, la
    versione entra in vigore; altrimenti diventa `pending_approval`.
  - `approve`: registra la firma (metodo e data); con l'ultima firma la versione diventa `active` (la precedente va in `archived`) o
    `scheduled` se parte in un mese futuro. `reject`: la versione diventa `rejected`.
  - Con `pending_approval` la pagina resta aperta e mostra chi manca; con `active` ricarica il portafoglio e torna a `/plans`.

### 4.4 Piano del mese — `/plans/monthly`

Sorgenti: `pages/monthly-plan-page/*`.

- **A cosa serve**: esecuzione del piano attivo nel mese corrente, voce per voce, con lo storico degli ultimi 12 mesi.
- **Dati**: `GET /accounts/{id}/monthly-runs/current` (il server apre il mese al primo accesso, congelando gli importi del piano
  attivo; `409 no active plan` senza piano), `GET /accounts/{id}/monthly-runs` (ultimi 12), il dettaglio del piano per % e PAC delle
  voci, `GET /platforms` per i nomi.
- **Cosa mostra**
  - Titolo "Piano di <mese>", sottotitolo "<famiglia> · <conto attivo>".
  - Hero dai totali del server: anello "% fatto", "Messi da parte X / Y €", "Voci fatte N su M", "Mancano N giorni".
  - Callout: "Esegui il piano attivo «<nome>» · vN. Per cambiarlo crea una nuova versione da I miei piani."
  - Sezioni Budget (voci `spending`, "tetto da Budget mensile"), Risparmio, Investimenti (anche `trading`) e Ribilanciamento (voci
    aggiunte da 4.6), ciascuna con il totale delle sue voci non saltate. Ogni voce: %, piattaforma, "PAC <giorno> <mese>", "in pausa",
    "saltata", "solo questo mese" o "ribilanciamento".
  - Card "Ultimi 12 mesi": timeline a punti con i mesi completi, mancati, il mese corrente con il suo progresso e i mesi senza piano
    vuoti; "N su 12 completi" contati sulla timeline.
  - Senza piano attivo: "Nessun piano attivo: creane uno da I miei piani".
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| Tap su una voce | alterna fatto / stato iniziale (`todo` o `paused`) con aggiornamento ottimistico → `PATCH /accounts/{id}/monthly-runs/{run}/items/{item}` `{ state }`; il server restituisce il mese con i totali ricalcolati | `plan.edit` |
| Menu `more_vert` | "I miei piani" → `/plans`; "Target" → `/plans/targets`; "Ribilancia" → `/plans/rebalance` | — |

- **Logica e regole**
  - Importi, totali, percentuale e giorni mancanti sono calcolati dal server; il frontend tiene solo lo stato iniziale delle voci per
    sapere a cosa tornare togliendo la spunta.
  - Quando una voce diventa fatta, il server **accredita gli obiettivi** finanziati da quella voce del piano (D6) e, se riceve un
    `holdingId`, registra anche la transazione sulla posizione (acquisto o PAC alla quotazione del giorno, versamento sui conti).
    Togliendo la spunta annulla entrambe. Il frontend oggi invia solo `{ state }`: gli obiettivi vengono accreditati, la posizione no.

### 4.5 Target — `/plans/targets`

Sorgenti: `pages/targets-page/*`.

- **A cosa serve**: impostare la composizione desiderata del **patrimonio** (non dei flussi) per categoria e la soglia di
  tolleranza oltre la quale l'app avvisa.
- **Dati**: `PortfolioStore.summary()`: categorie con peso attuale e target, piano attivo e tolleranza.
- **Cosa mostra**
  - Donut con il totale (evidenziato se ≠ 100%) e legenda per categoria.
  - Pulsante "Chiedi all'agente di rivedere i target".
  - Una card per categoria con uno slider del target e "Oggi X% del patrimonio".
  - "Soglia di tolleranza · Avvisami oltre questa deviazione": ± N pt (0–5, passo 0,5; il server accetta fino a 20).
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| `restart_alt` | ripristina i target e la tolleranza del piano attivo | — |
| "Chiedi all'agente…" | `/agent/chat` (nessun contesto passato) | — |
| Slider | aggiorna live donut, legenda, totale | `plan.edit` |
| "Salva target" | attivo solo se il totale è 100%: crea una bozza dal piano attivo con la nuova tolleranza (`POST …/plans` `{ basedOnId, tolerancePts }`), salva i target (`PUT …/plans/{pid}/targets`) e la invia (`POST …/submit` con strong auth). Con un solo titolare la versione entra subito in vigore e si torna a `/plans`; se servono altre firme, o se il foglio della password viene annullato, si continua su `/plans/approve?id=<bozza>` | `plan.edit` |

- **Logica e regole** (`targets-page.ts`)
  - I target vivono sulle versioni del piano e solo le bozze si modificano: **salvare i target crea sempre una nuova versione**, con
    la stessa multi-firma della 4.3.
  - `total = round1(Σ target)`, `balanced = |total − 100| < 0,05`; i valori vengono arrotondati in modo da sommare esattamente 100
    (`targetsSumming100`).
  - Se il salvataggio si interrompe dopo aver creato la bozza, un nuovo tentativo riusa la stessa bozza.
  - Senza piano attivo: "Serve un piano attivo: creane uno da I miei piani".

### 4.6 Ribilancia — `/plans/rebalance`

Sorgenti: `pages/rebalance-page/*`.

- **A cosa serve**: usare il versamento del mese "invece del piano standard" per riportare il portafoglio verso i target,
  categoria per categoria, scegliendo tra **solo acquisti** (niente tasse) e **anche vendite** (subito a target ma con imposte).
- **Dati**: `POST /accounts/{id}/rebalance/preview` `{ amount, mode: contributions | full }` (lettura, ricalcolata a ogni cambio di
  modalità), il mese corrente (`monthly-runs/current`) e l'importo mensile del piano attivo.
- **Cosa mostra**
  - Hero: importo (l'importo mensile del piano attivo), toggle "Solo acquisti / Anche vendite", aderenza "Ora X → Dopo Y" dal server.
  - Callout: con solo acquisti "<categoria> resta al X% finché i nuovi versamenti non la diluiscono: niente vendite, niente tasse"
    (la categoria più sopra target) o "torni al target"; con vendite "Vendendo € X di … torni subito al target, ma sulle plusvalenze
    paghi le tasse" (senza importo delle tasse).
  - Una card per **categoria** (non più per piattaforma) con il movimento "Compra …" o "Vendi …" e la casella "eseguito".
  - Senza piano attivo: "Nessun piano attivo: i target da raggiungere vengono dal piano".
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| Toggle modalità | nuova anteprima | — |
| Casella di un movimento | la prima volta registra i movimenti nel mese: `POST …/rebalance/apply` `{ amount, mode, replacePlanItems: true }` (aggiunge voci `rebalance` al mese e salta le voci del piano ancora da fare); poi `PATCH …/monthly-runs/{run}/items/{item}` `{ state: done \| todo }` | `plan.edit` |
| "Segna tutto come eseguito" | come sopra per tutti i movimenti; poi il pulsante diventa "Fatto · torna al piano del mese" → `/plans/monthly` | `plan.edit` |

- **Logica e regole**: la ripartizione, l'aderenza prima e dopo, gli acquisti e le vendite sono calcolati dal server dai target del
  piano attivo e dai valori attuali. Lo stato "eseguito" di un movimento è quello della voce `rebalance` corrispondente nel mese (stessa
  categoria, stesso verso, stesso importo). L'app **non esegue ordini** (D2).

### 4.7 Versioni del piano — `/plans/versions`

Sorgenti: `pages/plan-versions-page/plan-versions-page.ts`.

- **A cosa serve**: lo storico completo del piano del conto, per sapere chi ha proposto cosa e quando è entrato in vigore.
- **Dati**: `GET /accounts/{id}/plans` (con `creator`, `submitter`, `approvedAt`, `rejectedAt` e il riepilogo delle firme).
- **Cosa mostra**: una riga per versione, la più recente in alto: `vN · nome`, "Proposta da <persona> il <data> · approvata il
  <data>" (o "rifiutata il …", "N di M firme" per quelle in attesa, "Bozza di …"), il periodo di validità, l'importo mensile e lo
  stato (Bozza, Da approvare, Programmato, Attivo, Archiviato, Rifiutato, Ritirato). Ogni riga apre 4.8.

### 4.8 Versione del piano — `/plans/versions/:id`

Sorgenti: `pages/plan-version-page/*`.

- **A cosa serve**: rileggere una versione così com'era, senza poterla modificare, e confrontarla con quella precedente.
- **Dati**: `GET /accounts/{id}/plans/{pid}`, `GET /accounts/{id}/plans` (per la versione precedente per numero), `GET
  /accounts/{id}/plans/{pid}/diff?against=<precedente>`.
- **Cosa mostra**: stato, "Sola lettura", nome e nota; chi l'ha proposta, creata, inviata, approvata o rifiutata e quando; periodo,
  importo mensile e tolleranza; le voci (importo e quota), i target del patrimonio; "Rispetto a vN-1" con la variazione dell'importo
  mensile, delle quote delle voci e dei target (in punti, toni neutri) e un link alla versione precedente; le firme.
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| "Ripristina come bozza" (archiviata, rifiutata, ritirata, programmata) / "Duplica come bozza" (attiva) | `POST /accounts/{id}/plans` `{ basedOnId }`, poi `/plans/new?id=<bozza>`; la nuova bozza passa dall'approvazione come le altre | `plan.edit` |
| "Continua la bozza" (bozza) | `/plans/new?id=<bozza>` | `plan.edit` |
| "Rivedi e approva" (in attesa) | `/plans/approve?id=<versione>` | — |
| "Apri vN-1" | la versione precedente | — |

## Ciclo di vita del piano

```mermaid
stateDiagram-v2
  [*] --> Bozza: "Nuovo piano / Duplica come bozza / Salva target"
  Bozza --> Bozza: "voci, target, modello"
  Bozza --> [*]: "Elimina bozza"
  Bozza --> InApprovazione: "Invia (strong auth), mancano firme"
  Bozza --> Attiva: "Invia, unico titolare"
  Bozza --> Programmata: "Invia, unico titolare, parte in un mese futuro"
  InApprovazione --> Attiva: "ultima firma (strong auth)"
  InApprovazione --> Programmata: "ultima firma, parte in un mese futuro"
  InApprovazione --> Rifiutata: "un titolare rifiuta"
  InApprovazione --> Ritirata: "chi l'ha inviata la ritira"
  Programmata --> Attiva: "job plan-promotion (00:05) al 1 del mese"
  Programmata --> Storico: "superata da una versione più recente"
  Attiva --> Storico: "entra in vigore la versione successiva"
  Rifiutata --> [*]
  Ritirata --> [*]
  Storico --> [*]
```

Regole applicate dal server (`backend/crates/api/src/routes/plans/`):

- una sola versione **attiva** per conto; il numero di versione è progressivo;
- per inviare servono un target per ogni categoria con somma 100 e almeno una voce, con totale delle voci ≤ importo mensile;
- servono le firme di **tutti** i titolari (proprietario, co-titolari, tutori); chi invia firma subito se ha `plan.approve`; ogni
  firma, rifiuto e invio richiede una strong auth recente ed è registrato nell'audit;
- una versione rifiutata o ritirata non si reinvia: si duplica come nuova bozza;
- una versione approvata parte dal 1° del mese di `effectiveFrom` (o subito); il mese in corso, se la decorrenza è futura, resta con la
  versione precedente; l'ultima decisione vince sulle altre programmate;
- l'attivazione **non vende** le posizioni: cambia solo l'allocazione dei nuovi versamenti (eventuale riallineamento via 4.6).

## Flusso dell'area

```mermaid
flowchart TD
  Home["2.1 Home"] -->|"menu del piano: Modifica il piano"| T["4.5 Target"]
  Home -->|"card del piano: altre azioni"| M["4.4 Piano del mese"]
  Alloc["2.2 Dettaglio allocazione"] --> T
  Alloc --> R["4.6 Ribilancia"]
  Chat["7.2 Chat agente"] -->|"Apri in Ribilancia"| R
  Sim["5.6 Simulatore"] -->|"Applica scenari"| M
  M -->|"menu"| P["4.1 I miei piani"]
  M -->|"menu"| T
  M -->|"menu"| R
  P -->|"menu / Vedi tutto"| T
  P -->|"menu"| R
  P -->|"Duplica / Continua la bozza / FAB"| B["4.2 Nuovo piano"]
  P -->|"Rivedi e approva"| A["4.3 Approva"]
  B -->|"Aggiungi strumento"| S["3.5 Cerca strumento"]
  B -->|"Continua"| A
  B -->|"Elimina bozza"| P
  A -->|"Torna alla bozza"| B
  A -->|"Firma con strong auth, in vigore"| P
  A -->|"Torna ai piani"| P
  T -->|"Salva, unico titolare"| P
  T -->|"Salva, servono firme"| A
  T -->|"Chiedi all'agente"| Chat
  R -->|"Fatto"| M
```

Nota: 4.1 è raggiungibile solo dal menu di 4.4 e dalle schermate 4.x (la tab "Obiettivi" porta a 6.1 e 6.1 non linka 4.1).

## Come si collegano piano, target, obiettivi e budget

```mermaid
flowchart LR
  Inc["Entrate previste (5.1)"] --> Free["Liberi per il piano = entrate − fissi − budget variabile"]
  Fix["Costi ricorrenti e rate (5.2, 5.3)"] --> Free
  Var["Budget variabile (5.1)"] --> Free
  Free --> PM["Importo mensile del piano (4.2)"]
  PM --> Items["Voci del piano: spese, risparmio, investimenti, trading"]
  Items --> Run["Piano del mese (4.4)"]
  Tgt["Target di patrimonio per categoria (4.5)"] --> Drift["Deriva, aderenza, fuori target (2.1, 2.2)"]
  Drift --> Reb["Ribilanciamento del versamento (4.6)"]
  Reb -. "voci rebalance, salta le voci standard" .-> Run
  Items --> GoalSrc["Fonti degli obiettivi (6.2)"]
  Run -. "voce fatta = accredito" .-> Goals["Obiettivi (6.x)"]
  GoalSrc --> Goals
```

Come funziona oggi:

1. **Budget → piano** (D5, risolto). Il builder mostra `availableForPlan = entrate − costi fissi − budget variabile` del mese
   (`GET /accounts/{id}/budget/{YYYY-MM}`): il piano sta fuori dal budget da spendere. Resta la voce `spending` del piano ("Spese
   variabili · tetto da Budget mensile"), che duplica il budget variabile: va tolta o legata a quel valore.
2. **Piano → target** (D3, risolto). Voci e target sono insiemi distinti sulla stessa versione. Una bozza senza target li ricava dalle
   voci (somma per categoria) come valore iniziale; poi si cambiano in 4.5.
3. **Target → aderenza → ribilancia** (risolto). Aderenza (`adherencePct`), fuori target (`offTarget`) e ribilanciamento li calcola il
   server dai target del piano attivo e dalla sua tolleranza.
4. **Piano → obiettivi** (D6, risolto in parte). Le fonti di un obiettivo sono voci del piano; spuntando la voce nel piano del mese il
   server accredita l'obiettivo. Resta da decidere come 6.2 presenta l'accantonamento (etichetta una quota della voce, non la sottrae
   dal piano; vedi `06-obiettivi.md`).
5. **Costi → piano** (aperto). "Costo annuo" e "Rischio" dei mockup non sono calcolati: la 4.3 mostra solo importo mensile e numero di
   voci.

## Modello dati

Le forme reali sono in `data/plans.dto.ts` e nello schema del backend (`backend/crates/migration`, vedi
[06-architettura-backend.md](../06-architettura-backend.md)). In sintesi:

```ts
type PlanStatus = 'draft' | 'pending_approval' | 'scheduled' | 'active' | 'archived' | 'rejected' | 'withdrawn';

interface PlanVersion {            // GET /accounts/{a}/plans/{id}
  id; number; name; note; status: PlanStatus;
  monthlyAmount: number; tolerancePts: number;      // la tolleranza è della versione
  effectiveFrom: string | null; effectiveTo: string | null;   // sempre il giorno 1
  basedOnId: string | null; createdBy: string | null; createdAt;
  targets: { categoryId; key; label; color; targetPct: number | null }[];   // stock (D3)
  items: PlanItem[];                                                         // flussi (D3)
  approvals: { personId; displayName; decision: 'pending' | 'approved' | 'rejected'; method; comment; decidedAt }[];
  approvedCount; targetsTotal; itemsTotal; unallocated;
  adherence: { total; tolerancePts; adherencePct } | null;
}

interface PlanItem {
  id; kind: 'spending' | 'savings' | 'investment' | 'trading'; label;
  categoryId; instrumentId; platformId;
  pct: number | null; amount: number | null;   // esattamente uno dei due
  resolvedAmount: number;                      // amount, o monthlyAmount × pct / 100
  pacDay: number | null; sort;
}

interface PlanDiff {               // GET …/plans/{id}/diff (contro la versione attiva)
  against: PlanSummary | null; monthlyAmountBefore; monthlyAmountAfter;
  targets: { categoryId; label; before; after; deltaPts }[];
  added: PlanItem[]; removed: PlanItem[]; changed: { before; after; fields; amountDelta }[];
}

interface MonthlyRun {             // GET …/monthly-runs/current
  id; month; status: 'open' | 'closed'; planVersionId; planName; planNumber;
  items: { id; planItemId; kind: PlanItem['kind'] | 'rebalance'; label; categoryId;
           amount;                               // congelato; le vendite del ribilanciamento sono negative
           dueDay; state: 'todo' | 'done' | 'paused' | 'skipped'; source: 'plan' | 'manual' | 'rebalance';
           transactionId; doneAt }[];            // il server espone anche holdingId e goalId
  progress: { planned; done; remaining; pct; itemsDone; itemsTotal; daysLeft; completed };
}

interface RebalancePreview {       // POST …/rebalance/preview
  mode: 'contributions' | 'full'; amount; adherenceBefore; adherenceAfter; bought; sold;
  categories: { categoryId; label; current; currentPct; targetPct; buy; sell; after; afterPct }[];
  moves: { categoryId; label; side: 'buy' | 'sell'; amount }[];
}
```

Relazioni: `Account 1—N PlanVersion 1—N PlanItem`, `PlanVersion 1—N AllocationTarget` (uno per categoria),
`PlanVersion 1—N PlanApproval` (uno per titolare), `PlanVersion 1—N MonthlyRun 1—N MonthlyRunItem`. Il ribilanciamento non si salva:
`apply` lo trasforma in voci `rebalance` del mese.

Valori derivati (calcolati dal server salvo dove indicato):

| Valore | Formula |
|---|---|
| Importo voce del mese | `monthlyAmount × pct / 100`, congelato all'apertura del mese |
| % fatto del mese | `round(Σ amount[done] / Σ amount × 100)` |
| Allocato (4.2, client) | `Σ pct_voce`; per inviare il totale delle voci deve essere ≤ importo mensile |
| Delta 4.3 (client, dal diff) | `pct_nuova − pct_attiva` per voce, con abbinamento delle voci rinominate |
| Aderenza | dal riepilogo del portafoglio (`adherencePct`) |
| Fuori target | `|attuale% − target%| ≥ tolerancePts` |
| Target della posizione (3.4, client) | vedi scheda 03 |
| Rendimento annualizzato in storico | **non calcolato** |

Configurazione locale: modelli di piano "60/40" e "Tutto mondo" (`data/plan-templates.ts`), passo e massimo dello slider della
tolleranza.

## API backend usate

Endpoint in `backend/crates/api/src/routes/plans/` (più budget e catalogo).

| Metodo e path | Usato da | Permesso / note |
|---|---|---|
| `GET /accounts/{id}/plans` | 4.1, 4.2, 4.3, 4.6, 4.7, 4.8 | membri del conto; con `creator`, `approvedAt`, `rejectedAt` |
| `GET /accounts/{id}/plans/{pid}` | 4.1, 4.2, 4.3, 4.4, 4.8, 3.4, 6.2 | membri |
| `GET /accounts/{id}/plans/{pid}/diff[?against=<pid>]` | 4.1, 4.3, 4.8 (contro la versione precedente) | membri |
| `POST /accounts/{id}/plans` | 4.1 (Duplica), 4.2, 4.5, 4.8 (Ripristina) | `plan.edit`; `{ basedOnId?, name?, monthlyAmount?, tolerancePts?, effectiveFrom? }` |
| `PUT /accounts/{id}/plans/{pid}/items` | 4.2 | `plan.edit`, solo bozze |
| `PUT /accounts/{id}/plans/{pid}/targets` | 4.2, 4.5 | `plan.edit`, solo bozze |
| `DELETE /accounts/{id}/plans/{pid}` | 4.2 | `plan.edit`, solo bozze |
| `POST /accounts/{id}/plans/{pid}/submit` | 4.3, 4.5 | `plan.edit` + strong auth |
| `POST /accounts/{id}/plans/{pid}/approve` | 4.3 | `plan.approve` + strong auth; `{ comment? }` |
| `POST /accounts/{id}/plans/{pid}/reject` | 4.3 | `plan.approve` + strong auth; `{ comment? }` |
| `POST /accounts/{id}/plans/{pid}/withdraw` | 4.3 | `plan.edit`, solo chi ha inviato |
| `POST /auth/strong-auth` | foglio strong auth | `{ password }` o `{ code }` |
| `GET /accounts/{id}/monthly-runs/current` | 4.4, 4.6 | apre il mese; `409` senza piano attivo |
| `GET /accounts/{id}/monthly-runs` | 4.4 | ultimi 12 mesi |
| `PATCH /accounts/{id}/monthly-runs/{run}/items/{item}` | 4.4, 4.6 | `plan.edit`; `{ state, holdingId?, recordTransaction? }` |
| `POST /accounts/{id}/rebalance/preview` | 4.6 | lettura |
| `POST /accounts/{id}/rebalance/apply` | 4.6 | `plan.edit`; `{ amount, mode, replacePlanItems }` |
| `GET /accounts/{id}/budget/{YYYY-MM}` | 4.2 | `availableForPlan` (D5) |
| `GET /accounts/{id}/portfolio` | 4.5, 4.6 (via `PortfolioStore`) | target, aderenza, tolleranza, piano attivo |
| `GET /platforms`, `GET /instruments?limit=100` | 4.2, 4.4 | nomi e ticker nel dettaglio delle voci |

Disponibili ma non usati: `PATCH /accounts/{id}/plans/{pid}` (nome, importo, decorrenza della bozza), `GET …/monthly-runs/{run}`,
`POST …/monthly-runs/{run}/items` (voce "solo questo mese"), `POST …/monthly-runs/{run}/close`.

Mancano: modelli di piano dal server, costo annuo e rischio stimati di una versione, rendimento annualizzato delle versioni in storico,
riconciliazione automatica delle voci con le transazioni sincronizzate.

Job: `plan-promotion` (ogni giorno alle 00:05) attiva le versioni programmate il cui mese è arrivato. Il mese si apre al primo accesso;
non c'è ancora un job di chiusura del mese né promemoria per le firme in attesa.

## Incoerenze, lacune e domande aperte

**Risolte dal backend**

- ~~4.3 "Approva con PIN" porta a 1.7 e non registra nulla~~: invio, firma, rifiuto e ritiro sono endpoint reali con strong auth
  (password o TOTP) e audit; la pagina resta su 4.3 e mostra le firme mancanti.
- ~~Mancano rifiuto, commento, ritiro~~: ci sono "Rifiuta" e "Ritira la proposta" (il commento è accettato dall'API ma la UI non lo
  chiede).
- ~~Papà "Approvato ora" prima del PIN~~: chi invia firma con la stessa strong auth dell'invio; le firme si azzerano a ogni invio e una
  versione in attesa non si modifica.
- ~~"Continua" attivo con allocato ≠ 100%~~: disattivo oltre il 100%, e il server rifiuta l'invio senza target a 100 o con voci oltre
  l'importo mensile.
- ~~"Duplica come bozza" e FAB mostrano la bozza v4 esistente~~: "Duplica" crea una copia del piano attivo; il FAB riapre l'ultima bozza
  o ne crea una.
- ~~4.5 aggira la multi-firma~~: salvare i target crea una nuova versione e la invia, con le stesse firme della 4.3.
- ~~Target per strumento e tolleranza non salvati~~: i target sono per categoria e la tolleranza è salvata sulla versione. Il
  "cuscinetto in mesi di spese" e gli slider per strumento dei mockup sono stati tolti.
- ~~4.6 senza effetti~~: i movimenti diventano voci `rebalance` del piano del mese, le voci standard ancora da fare vengono saltate e la
  spunta è salvata.
- ~~Flussi vs stock~~ (D3): voci e target separati. Resta da decidere se all'attivazione di una versione che azzera una categoria i
  target cambiano subito (aderenza che crolla) o convergono.
- ~~Numeri di 4.4 (badge 600 € contro voci 620 €, 890 contro 900 €, "9 su 12", giorni mancanti)~~: totali, completi e giorni vengono
  dal server; i badge di sezione sono la somma delle voci.
- ~~Delta di 4.3 che sommano +2~~, ~~target dello store diversi da quelli di 4.5~~, ~~categorie che sommano 98%~~, ~~"Crypto resta al
  6,3%"~~, ~~tasse "circa € 38"~~: tutto è calcolato dalle stesse posizioni e dagli stessi target.
- ~~Budget vs piano (1.450 € liberi = budget variabile)~~: il builder usa `availableForPlan` (D5).
- ~~Piano di conto o di famiglia?~~: il piano è **per conto** e segue il conto attivo.
- ~~"Spese" comprate nel ribilanciamento~~: il ribilanciamento lavora per categoria sui target, non sulle voci.

**Ancora aperte**

- **Il passo 1 di 3 non esiste**: nome, importo mensile e data di partenza non si chiedono mai (`PATCH …/plans/{pid}` esiste ma non è
  usato); la decorrenza è quella copiata dal piano di partenza o nessuna (in vigore subito).
- **4.2 non permette di modificare le percentuali** né di togliere o aggiungere righe; "Aggiungi ETF…" porta a 3.5 (aggiunta
  posizioni) senza ritorno.
- **"Vedi tutto" in 4.1 porta ai target**, non al dettaglio delle voci del piano attivo (che non ha una schermata propria).
- **Storico non cliccabile** e senza rendimento: non si può consultare una versione passata nonostante 4.3 prometta "puoi sempre
  consultarla" (si può solo aprendo `/plans/approve?id=…` a mano).
- **Scadenza delle bozze in attesa**: cosa succede se l'ultima firma arriva dopo la decorrenza? Oggi la versione entra in vigore subito;
  non ci sono promemoria per chi deve firmare.
- **Ritiro**: la UI lo offre a chi ha *creato* la versione, il server a chi l'ha *inviata* (o in mancanza a chi l'ha creata). Se la
  bozza di uno la invia un altro, il pulsante può comparire a chi non può usarlo.
- **4.1 è quasi orfana**: si raggiunge solo dal menu di 4.4 e dalle schermate del piano; la tab "Obiettivi" porta a 6.1.
- **Chi spunta le voci?** Sempre a mano: i PAC automatici dovrebbero risultare fatti dalla sincronizzazione, che non esiste ancora. Il
  frontend non passa `holdingId`, quindi spuntare una voce non registra l'acquisto sulla posizione (gli obiettivi invece sì).
- **Pausa decisa dall'agente**: una voce può essere `paused`, ma va deciso se l'agente può mettere in pausa una voce di un piano
  approvato senza firma (oggi le pause arrivano come suggerimenti da approvare, area 7).
- **Voce `spending` del piano** che duplica il budget variabile (vedi sopra).
- **Costo annuo e rischio** della 4.3 non sono calcolati; **rendimento "all'anno" dello storico**: metrica da scegliere (TWR o MWR) e
  poco significativa su 12–14 mesi.
- **Tolleranza della posizione** in 3.4 (`max(15% del target, 0,2 pt)`) diversa da quella del piano (±2 pt).

**Rischi**

- **Regolamentare**: suggerimenti su strumenti specifici, ribilanciamenti con vendite e "Chiedi all'agente di rivedere i target"
  configurano potenzialmente **consulenza in materia di investimenti** (MiFID II): serve inquadramento legale, profilazione di
  adeguatezza, disclaimer e log delle raccomandazioni.
- **Sicurezza**: la firma è uno step-up lato server (strong auth recente sulla sessione, metodo e data registrati, audit di invio, firme,
  rifiuti e attivazione). Non è legata all'hash dei contenuti firmati: oggi basta che la versione non cambi dopo l'invio (solo le bozze
  si modificano).
- **Privacy famiglia**: chi vede le bozze e i piani di quale conto è regolato dai grant del conto (area 8); un `viewer` legge i piani ma
  non vede le azioni.
