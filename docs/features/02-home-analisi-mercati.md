# Home e analisi (2.1–2.4, 2.7)

> **Mercati rimosso.** Le schermate 2.5 Mercati (`/markets`) e 2.6 Mercato di uno strumento (`/markets/:symbol`) sono state
> tolte dall'app su richiesta dell'utente, con la cartella `features/markets`, le route e ogni link che le apriva (la scorciatoia
> di Home ora è "Spese", il chip asset di 7.9 apre la posizione). Le URL `/markets…` finiscono su `/home` (route `**`). Gli
> endpoint del backend (prezzi, avvisi di prezzo) restano invariati.

## Scopo

È la "plancia" del conto attivo. Risponde a tre domande, in ordine di profondità:

1. **Quanto ho e come sto andando?** (2.1 Home: patrimonio, variazione del mese, aderenza al piano, piano del mese).
2. **Il portafoglio è distribuito come volevo?** (2.1 card Allocazione e 2.2 Dettaglio allocazione: peso attuale contro target per
   categoria, scostamento in punti, costi e rendimento della categoria).
3. **Quanto rende e quanto rischio?** (2.3 Statistiche: rendimento, TWR, volatilità, drawdown, costi; 2.4 Rischio: punteggio,
   regole personali, esposizioni, stress test).

Utente tipo: privato o famiglia italiana con un patrimonio piccolo o medio, che investe con un piano mensile (PAC) su ETF, un po' di
crypto e liquidità. L'app non esegue ordini: osserva, calcola e suggerisce (tramite l'agente).

**Tutte le schermate leggono dati reali dall'API** e sono *scoped al conto attivo* (`SessionService.activeAccountId`): cambiando
conto in 8.1 si ricaricano patrimonio, allocazione, piano del mese, statistiche e rischio. Il server calcola valori,
allocazione, scostamenti e aderenza dalle posizioni (D4); il frontend calcola in locale solo ciò per cui non c'è ancora un endpoint
(statistiche di rendimento, rischio: vedi "Fallback locali" in fondo a ogni schermata).

Fonti principali:

- store condivisi: `src/app/core/data/portfolio-store.ts` (portafoglio del conto attivo), `src/app/core/data/household-store.ts`
  (persone, conti, "nascondi importi"), tipi in `src/app/core/data/portfolio.models.ts` e `src/app/core/models/finance.ts`;
- servizi dati delle feature: `src/app/features/home/data/` (`home-api.ts`, `suggestions-api.ts`, `allocation-detail.ts`),
  `src/app/features/insights/data/` (`stats-api.ts`, `risk-api.ts`, `performance.ts`).

I servizi di pagina (`HomeApi`, `SuggestionsApi`, `AllocationDetailApi`, `StatsApi`, `RiskApi`)
sono forniti dal componente (`providers: [...]`), quindi i loro `httpResource` ripartono a ogni visita. `PortfolioStore` e
`HouseholdStore` sono `root` e si ricaricano quando cambia la sessione o il conto attivo.

## Schermate

### 2.1 Home — `/home`

- **A cosa serve**: è la schermata d'ingresso dopo l'accesso (o lo sblocco con il PIN del dispositivo, 1.7) e la scheda "Home" della
  barra in basso. Mostra la sintesi del conto attivo e le scorciatoie verso tutte le aree.
- **Cosa mostra** (`features/home/pages/home-page/home-page.html`):
  - barra superiore: chip del conto attivo (avatar e nome, da `HouseholdStore.activeAccount`), occhio "nascondi importi", campanella
    con un pallino se ci sono notifiche non lette;
  - saluto calcolato sull'ora del dispositivo: "Buongiorno" (5–12), "Buon pomeriggio" (13–17), "Buonasera" (altrimenti), seguito dal
    nome della persona collegata (`/auth/me`);
  - **Wealth Hero** (`components/wealth-hero`): patrimonio `PortfolioStore.totalValue` con i centesimi separati, chip della
    variazione del mese (`monthDelta`), "biscotto" dell'aderenza (`adherence`, 0 se non c'è un piano attivo), linea dei 12 mesi
    (`history`);
  - **Plan Card** (`components/plan-card`), solo se il conto ha un piano attivo: "Piano di <mese> · X di Y voci", "Mancano N €"
    (o "Piano completato"), percentuale del server, barra ondulata, "pagato di previsto · scade il <ultimo giorno>", split button
    "Apri il piano";
  - card del **report del mattino**, solo se l'agente ne ha scritto uno: "Report del mattino pronto" se è di oggi e non letto
    (altrimenti il titolo del report), con "N notizie rilevanti · prossimo giro HH:MM";
  - **Allocazione** (`components/allocation-card`): ciambella delle categorie del conto, legenda con le categorie fuori target, righe
    "X sopra/sotto il target" con lo scostamento in punti e, sotto, il **suggerimento aperto dell'agente** sull'allocazione (se c'è)
    con Ignora e Applica;
  - **I tuoi conti** (`components/account-cards`): fino a tre schede con i conti reali della famiglia (simulazioni escluse), sempre
    incluso quello attivo, che è evidenziato. L'azione dell'intestazione è "Famiglia € X" (`HouseholdStore.familyTotal`);
  - **Quick links** (due righe da tre): Budget, Spese, Costi fissi, Tasse, Statistiche, Rischio;
  - pulsante flottante "+" (Nuova posizione), solo con il permesso `portfolio.write`.
- **Dati e API**

| Blocco | Sorgente | Endpoint |
|---|---|---|
| Hero, allocazione | `PortfolioStore` | `GET /accounts/{a}/portfolio`, `GET /accounts/{a}/holdings`, `GET /accounts/{a}/portfolio/history?range=1y` |
| Chip conto, conti, totale famiglia, saluto | `HouseholdStore`, `SessionService` | `GET /auth/me`, `GET /household`, `GET /accounts`, `GET /me/preferences` |
| Plan Card | `HomeApi.plan` | `GET /accounts/{a}/monthly-runs/current` (404 senza piano attivo: la card non compare) |
| Report del mattino | `HomeApi.morningReport` | `GET /agent/reports?kind=morning&limit=1`, poi `GET /agent/reports/{id}` (conta `body.news`), `GET /agent/wakes` (prossimo giro `pending`) |
| Pallino campanella | `HomeApi.unread` | `GET /notifications?unread=true&limit=50` |
| Suggerimento sull'allocazione | `SuggestionsApi.allocation` | `GET /agent/suggestions?status=open` (solo con `agent.use`), filtrato sul conto attivo e sui tipi di allocazione (`pause_plan_items`, `pause_category_buys`, `add_to_monthly_run`, `rebalance`, `move_contribution`, `target_change`) |

- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Chip del conto | `/accounts/switch` (8.1) |
| Occhio | `HouseholdStore.toggleHideAmounts()`: maschera gli importi con "••••" e salva la scelta con `PATCH /me/preferences { hideAmounts }` (in caso di errore torna indietro). Vale solo su Home e Famiglia, vedi lacune |
| Campanella | `/agent/activity` (7.3, attività dell'agente: non è un centro notifiche, anche se il pallino conta le notifiche) |
| Plan Card → "Apri il piano" | `/plans/monthly` (4.4) |
| Plan Card → menu "Segna voci come fatte" / "Salta questo mese" | `/plans/monthly`: apre il piano, **non segna né salta nulla** da qui |
| Plan Card → menu "Modifica il piano" | `/plans/targets` (4.5) |
| Plan Card senza `plan.edit` | il menu offre solo "Vedi le voci del mese" (`/plans/monthly`) |
| Card report del mattino | `/agent/reports/morning` (7.5) |
| "Dettaglio" (Allocazione) | `/home/allocation/<prima categoria fuori target>`, o la prima categoria se nessuna è fuori target |
| Riga "X sopra/sotto il target" | `/home/allocation/:key` della categoria |
| Suggerimento → Ignora | `POST /agent/suggestions/{id}/ignore`, poi ricarica l'elenco |
| Suggerimento → Applica | visibile solo con `agent.approve` sul conto del suggerimento. `POST /agent/suggestions/{id}/apply`; se il server risponde `strong_auth_required` si apre `StrongAuthSheet` (password o codice TOTP) e la richiesta viene ripetuta una volta. Il server **registra la decisione ma non esegue nulla**: per `add_to_monthly_run` l'app aggiunge l'importo proposto al mese corrente (`POST /accounts/{a}/monthly-runs/current/items`, solo con `plan.edit`); per gli altri tipi apre `nextStep.link` (es. `/plans` per una pausa, `/plans/rebalance?account=…`, `/plans/targets`) dove l'utente completa la modifica |
| "Famiglia € X" | `/family` (8.2) |
| Scheda di un conto personale o cointestato | `/accounts/switch` (non cambia conto direttamente) |
| Scheda di un conto figlio | `/accounts/child/{accountId}` (8.6) |
| Quick links | `/budget` (5.1), `/budget/expenses` (5.7), `/budget/recurring` (5.2), `/taxes` (5.4), `/stats`, `/risk` |
| FAB "+" | `/positions/new` senza `?instrument`: la 3.6 si apre in modalità "aggiunta a mano" |

- **Logica e regole**
  - **Patrimonio**: `summary.total` del server, cioè la somma dei valori correnti delle posizioni del conto attivo (D4).
  - **Variazione del mese** (`PortfolioStore.monthDelta`): differenza tra l'ultimo punto dello storico 1A e il punto di ~30 giorni
    prima. È una variazione di **valore**: include i versamenti (vedi incoerenze).
  - **Storico 12 mesi**: ultimo valore di ogni mese dalla serie `range=1y`.
  - **Fuori target** (`PortfolioStore.outOfTarget`): categorie con `offTarget = true` nel riepilogo del server
    (`|deviationPts| ≥ tolleranza del piano`, 2 punti di default).
  - **Aderenza**: `summary.adherencePct` del server, `clamp(100 − Σ|scostamento|, 0, 100)` (`backend/crates/api/src/domain/valuation.rs`);
    `null` → 0 senza piano attivo.
  - **Totale famiglia**: somma di `totalValue` dei conti della famiglia attiva visibili all'utente, simulazioni escluse.
  - **Mascheramento**: `maskAmount()` (`components/mask.ts`) sostituisce ogni numero già formattato con "••••".

### 2.2 Dettaglio allocazione — `/home/allocation/:category`

- **A cosa serve**: approfondisce una categoria: quanto pesa rispetto al target, quanto manca o avanza in euro, da quali posizioni è
  composta, quanto costa tenerla e quanto rende.
- **Cosa mostra** (`features/home/pages/allocation-detail-page/*`, dati in `data/allocation-detail.ts`):
  - chip delle categorie del conto (cambiano la categoria con `replaceUrl`); `:category` è la chiave della categoria (`liquidita`,
    `etf-core`, …);
  - hero: nome, peso attuale, valore e numero di posizioni, ciambella della composizione interna, barra "Attuale vs target" con
    l'indicatore del target e l'etichetta "mancano € X" / "in eccesso € X" / "in target";
  - 4 riquadri: Valore, Target (percentuale ed euro), Scostamento (punti ed euro), Rendimento lordo;
  - banner: il suggerimento aperto dell'agente che nomina la categoria (`payload.category`), con "Aggiungi al piano" / "Applica
    pausa" / "Applica"; se non c'è, un testo calcolato in locale ("sopra il target: rallenta gli acquisti o apri Ribilancia",
    oppure "entro la tolleranza");
  - "Posizioni in <categoria>": nome (con ticker), piattaforma e dettaglio (tasso del deposito, quantità crypto), valore, peso nella
    categoria e mini barra;
  - "Costi e tasse della categoria · all'anno": **Costi dei fondi (TER)** medio ponderato e **Imposta di bollo**, più la riga
    "Rendimento netto · dopo costi e tasse";
  - "Altre categorie": peso, valore e badge dello scostamento (rosso se fuori tolleranza).
- **Dati e API**: posizioni da `PortfolioStore.holdings` (`GET /accounts/{a}/holdings`), TER per posizione e aliquota del bollo da
  `GET /accounts/{a}/taxes`, suggerimenti da `GET /agent/suggestions?status=open`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Chip categoria / riga "Altre categorie" | `/home/allocation/:key` (sostituisce la voce nella cronologia) |
| Menu → Modifica target | `/plans/targets` (4.5) |
| Menu → Ribilancia | `/plans/rebalance` (4.6) |
| Menu → Tutte le posizioni | `/positions` (3.3) |
| Banner → azione | solo con `agent.approve`. `POST /agent/suggestions/{id}/apply` con `StrongAuthSheet` se serve la strong auth; per `add_to_monthly_run` aggiunge anche la voce al mese corrente. Il pulsante diventa "Aggiunto al piano" / "Pausa attiva" / "Applicato". A differenza della Home **non apre** `nextStep.link` |
| Righe delle posizioni | nessuna navigazione (non portano a 3.4) |

- **Logica e regole** (`allocation-detail-page.ts`, `allocation-detail.ts`)
  - Peso, target e "fuori tolleranza" arrivano dal riepilogo del server; la tolleranza non è più duplicata nel codice.
  - `targetValue = floor(totalValue × targetPct / 100)` (arrotondato per difetto come nel mockup); `gap = value − targetValue`.
  - `driftPts = round1(actualPct − targetPct)`; scala della barra `max(1, round(max(actual, target) × 1,2))`.
  - **Rendimento lordo**: plusvalenze latenti delle posizioni con costo di carico (`holding.gain`) più gli interessi di un anno stimati
    come `valore × tasso` per conti e depositi; in percentuale sul costo dei titoli più il valore della liquidità. L'etichetta dice
    "lordo · dall'acquisto" se ci sono titoli, altrimenti "lordo / anno".
  - **TER**: somma delle righe `fundCosts.lines` del report tasse per le posizioni della categoria, con la media ponderata sul valore.
  - **Bollo**: `Σ valore dei titoli (crypto incluse) × stampDuty.ratePct / 100`, calcolato **in locale** con l'aliquota del server.
  - `net = grossIncome − Σ costi`; `netPct = net / valore × 100`.
- **Fallback locali**: bollo per categoria, rendimento lordo e testo del banner senza suggerimento sono calcolati nel client;
  ritenute, commissioni e spread non sono più mostrati (il report tasse non li divide per posizione).

### 2.3 Statistiche — `/stats`

- **A cosa serve**: dice quanto ha reso il portafoglio, con che rischio, quanto costa, se l'utente rispetta il piano di versamenti e da
  dove viene il guadagno.
- **Cosa mostra** (`features/insights/pages/stats-page/*`, dati in `data/stats-api.ts`):
  - selettore del periodo 1M / 6M / 1A (predefinito) / Tutto;
  - **Return Hero** (`components/stats-return-hero`): guadagno in euro, percentuale, "su € X versati", grafico Valore contro Versato
    (tratteggiato);
  - 4 KPI del periodo: rendimento (TWR del mese per 1M, annualizzato per gli altri, CAGR per "Tutto"), volatilità annualizzata,
    max drawdown con data, tasso di risparmio;
  - "Versamenti mensili": barre degli ultimi mesi del piano (importo fatto di ogni mese), i mesi chiusi sotto il piano in terziario,
    "media € X · piano € Y";
  - "Aderenza al piano": anello con `PortfolioStore.adherence` e un testo calcolato (nessun piano / tutto in tolleranza / categorie
    fuori target con peso e target);
  - "Rischio e rendimento" (sull'intera storia): Sharpe, max drawdown con giorni di recupero, CAGR dall'inizio, mesi positivi, mese
    migliore e peggiore;
  - "Rendimenti mensili": mappa di calore per anno (anni presenti nello storico, predefinito il più recente);
  - "Dal lordo al netto" (12 mesi): guadagno lordo − TER − commissioni − bollo − tasse realizzate = netto, con l'avviso "Costi e tasse
    si mangiano il X% del guadagno: Y punti di rendimento all'anno";
  - riquadri "Dividendi e cedole" e "Interessi liquidità" degli ultimi 12 mesi (con il tasso medio dei depositi);
  - "Chi ha fatto il rendimento": contributo in euro per categoria.
- **Dati e API**

| Blocco | Endpoint |
|---|---|
| Hero e KPI | `GET /accounts/{a}/portfolio/history?range=1m`, `?range=1y`, `?range=all` (il 6M è la coda della serie 1A) |
| Versamenti mensili | `GET /accounts/{a}/monthly-runs` (ultimi 12) |
| Tasso di risparmio | `GET /accounts/{a}/budget/{YYYY-MM}` (`planMonthlyAmount / expectedIncome`) |
| Dal lordo al netto | `GET /accounts/{a}/taxes` (TER, bollo, tasse realizzate) + commissioni delle transazioni |
| Dividendi, interessi, contributi | `GET /accounts/{a}/transactions?from=…&limit=200` (tutte le pagine degli ultimi 12 mesi, storni esclusi) + `PortfolioStore.holdings` |

- **Azioni**

| Elemento | Effetto |
|---|---|
| Periodo | cambia hero e KPI |
| Anno | cambia la mappa di calore |
| Condividi | `navigator.share` oppure copia negli appunti: "<titolo>: <KPI 1> <valore>, volatilità <valore>" |

  Nessun elemento porta ad altre schermate (per esempio "Aderenza" non apre 4.4 e "Dal lordo al netto" non apre 5.5).
- **Logica e regole** (`performance.ts`, tutto calcolato **nel client** sullo storico del server)
  - Rendimento tra due punti al netto dei versamenti: `r = (V_fine − V_inizio − ΔversatoNetto) / V_inizio`.
  - **TWR** = `Π(1 + r) − 1`; **annualizzato/CAGR** = `crescita^(365/giorni) − 1` (`null` sotto un mese di dati).
  - **Volatilità**: deviazione standard dei rendimenti tra punti, annualizzata.
  - **Max drawdown** sull'indice TWR, con data del minimo e giorni per tornare al massimo precedente.
  - **Guadagno del periodo** (`periodGain`): `V_fine − V_inizio − nuovi versamenti`; percentuale sul valore iniziale (stessa definizione
    del server per `gain`/`returnPct`).
  - **Sharpe** = `CAGR / volatilità` (tasso privo di rischio = 0).
  - **Mesi positivi, migliore, peggiore, mappa di calore**: rendimento di ogni mese di calendario dall'ultimo punto del mese precedente.
  - **Versamenti**: `progress.done` di ogni mese; un mese è "sotto il piano" se è chiuso e `done < totalAmount`.
  - **Dal lordo al netto**: `lordo = gain(1A) + TER + commissioni` (TER e commissioni sono già dentro prezzi e costo di carico, quindi
    vengono riaggiunti); `netto = lordo − TER − commissioni − bollo − tasse realizzate`; "punti all'anno" = costi / valore medio.
  - **Contributo per categoria**: plusvalenze latenti delle posizioni + dividendi e interessi degli ultimi 12 mesi.
- **Fallback locali**: non esiste un endpoint di statistiche; TWR, volatilità, drawdown, Sharpe, mappa di calore, lordo/netto e
  contributi sono calcolati nel browser.

### 2.4 Rischio — `/risk`

- **A cosa serve**: dice se il rischio del portafoglio è in linea con il profilo scelto, se le regole personali sono rispettate e quanto si
  perderebbe in alcuni scenari estremi.
- **Cosa mostra** (`features/insights/pages/risk-page/*`, dati in `data/risk-api.ts`, editor in `risk-rule-sheet.ts`):
  - icona "info": mostra o nasconde "Come si calcola" (classi per tipo di categoria, regole del conto, definizione del fondo emergenza);
  - indicatore X/10 con il livello (Molto basso … Molto alto), la banda del profilo del conto e una sintesi ("In linea con il profilo…
    <categoria> pesa di più sul punteggio");
  - "Regole consigliate" (nessuna regola salvata) o "Le tue regole" · "N di M rispettate": ogni regola con valore attuale e limite
    (fondo emergenza ≥ N mesi di spese, singola posizione ≤ X%, un limite per tipo di categoria: crypto ≤ 5%, trading ≤ 5%,
    tematici ≤ 15%, materie prime ≤ 10% di default), più la riga del profilo; chi può modificare vede la matita su ogni riga,
    "Aggiungi regola" (tipi senza limite, singola posizione) e "Ripristina predefiniti" (con conferma);
  - "Esposizione": tutti i tipi di categoria posseduti o con un limite (Liquidità, Azioni ed ETF, Obbligazioni, Tematici, Trading,
    Crypto, Materie prime, Immobili, Altro), percentuali con un decimale e "max X%" quando c'è un limite;
  - "Stress test": Azioni −30%, Crypto −60%, Crisi 2008 simulata (azioni −50%, crypto −80%), Perdi il lavoro (mesi coperti dal fondo
    emergenza o dalla liquidità, con lo stesso esito della regola);
  - nota sugli obiettivi tenuti in liquidità ("non sono toccati dagli scenari").
- **Dati e API**: `GET /accounts/{a}/risk` (regole, totale, punteggio, esposizione, fondo emergenza, controlli delle regole: tutto
  calcolato dal server, `account.view` + `balance.view`); `PUT /accounts/{a}/risk/rules` salva l'insieme completo delle regole,
  `DELETE …/risk/rules` torna ai consigli (`account.manage`, conto scrivibile, registrati nell'audit come `risk.rules_updated` /
  `risk.rules_reset`); `GET …/risk/rules` le legge con i default e chi le ha cambiate. Obiettivi da `GET /goals` per la nota.
- **Azioni**

| Elemento | Effetto |
|---|---|
| Info | mostra o nasconde la spiegazione |
| Matita su una regola | foglio con slider e campo (mesi 0–12 a passi di 0,5; percentuali 0–100), "Limite attivo", "Usa consigliato" e, per il fondo emergenza, la cifra in euro che ne risulta; Salva applica subito |
| Matita sul profilo | due slider minimo / massimo (0–10) |
| Aggiungi regola | sceglie un tipo di categoria senza limite o la singola posizione e apre lo stesso foglio |
| Ripristina predefiniti | conferma, poi `DELETE …/risk/rules` |
| Link di una regola | crypto, tematici… → `/home/allocation/:key`; fondo emergenza → obiettivo o `/budget` |

- **Logica e regole** (`backend/crates/api/src/domain/risk.rs`, `routes/risk/mod.rs`)
  - Regole **per conto** (posizioni, categorie, budget e obiettivi sono del conto; un conto figlio non eredita i limiti dei genitori).
    Nessuna riga salvata = consigli: fondo emergenza 6 mesi, singola posizione 50%, profilo 4–6, limiti per tipo come sopra.
  - Punteggio: `Σ valore_i × classe_i / totale` con classe dal tipo della categoria: liquidità 0, obbligazioni 3, immobili 4, materie
    prime e altro 5, azioni 6, tematici 7, trading 8, crypto 10. Livello: < 2 molto basso, < 4 basso, < 6 moderato, < 8 alto.
  - **Fondo emergenza (una sola definizione, H4)**: spese mensili = costi fissi ricorrenti in media mensile + budget variabile del mese;
    traguardo = mesi della regola × spese; coperto = quanto messo da parte dall'obiettivo `emergency_fund` se esiste, altrimenti la
    liquidità del conto. L'obiettivo «Fondo emergenza» ha lo stesso traguardo (`targetSource = emergency_rule`).
  - Regola rispettata: `min` → `current ≥ limit`; `max` → `current ≤ limit`, sui valori arrotondati come mostrati.
  - Scenari (client): `perdita = Σ shock × esposizione in euro`; barra relativa alla perdita peggiore.

### 2.5 Mercati e 2.6 Mercato di uno strumento — rimosse

Tolte dall'app (vedi la nota in cima). Il prezzo e il grafico di uno strumento posseduto restano nella 3.4 Dettaglio posizione.

## Flusso dell'area

```mermaid
flowchart TD
  unlock["1.7 Sblocco PIN / accesso"] --> home["2.1 Home"]
  home -->|"chip conto / schede conto"| switch["8.1 Cambia conto"]
  home -->|"campanella"| activity["7.3 Attività agente"]
  home -->|"Apri il piano / Segna / Salta"| monthly["4.4 Piano mensile"]
  home -->|"Modifica il piano"| targets["4.5 Target"]
  home -->|"Report del mattino"| morning["7.5 Report del mattino"]
  home -->|"Dettaglio / riga fuori target"| alloc["2.2 Dettaglio allocazione"]
  home -->|"Applica suggerimento (nextStep)"| plans["4.1 / 4.5 / 4.6"]
  home -->|"Famiglia"| family["8.2 Patrimonio famiglia"]
  home -->|"conto figlio"| child["8.6 Conto figlio"]
  home -->|"Statistiche"| stats["2.3 Statistiche"]
  home -->|"Rischio"| risk["2.4 Rischio"]
  home -->|"Budget / Spese / Costi fissi"| budget["5.1 / 5.7 / 5.2"]
  home -->|"Tasse"| taxes["5.4 Tasse e costi"]
  home -->|"FAB +"| newpos["3.6 Nuova posizione"]
  alloc -->|"altra categoria"| alloc
  alloc -->|"Modifica target"| targets
  alloc -->|"Ribilancia"| rebalance["4.6 Ribilancia"]
  alloc -->|"Tutte le posizioni"| positions["3.3 Posizioni"]
  risk -->|"regola crypto / tematici"| alloc
  news["7.9 Notizie filtrate"] -->|"asset senza posizione"| alloc
  news -->|"strumento posseduto"| posdetail["3.4 Dettaglio posizione"]
```

## Modello dati

### Cosa restituisce l'API (usato dall'area)

I tipi sono in `src/app/core/data/portfolio.models.ts`, `features/home/data/home.dto.ts` e
`features/insights/data/insights.dto.ts`. Importi in euro (numeri), date ISO.

```ts
// GET /accounts/{a}/portfolio — calcolato dal server dalle posizioni (D4)
interface PortfolioSummaryDto {
  total: number; costBasis: number; unrealizedGain: number; unrealizedGainPct: number;
  dayChange: number; dayChangePct: number;
  adherencePct: number | null;                 // null senza piano attivo
  activePlan: { id; number; name; tolerancePts? } | null;
  allocation: { total; tolerancePts; adherencePct; categories: CategoryAllocationDto[] };
  platforms: { platformId; name; value; weightPct; holdings }[];
  counts: { holdings; platforms; connections; categoriesOffTarget };
  pricesAsOf: string | null;                   // quotazione più vecchia usata
}
interface CategoryAllocationDto {
  categoryId: string; key: string; label: string; color: string;   // color → var(--mu-cat-<color>)
  value: number; weightPct: number; targetPct: number | null; deviationPts: number | null; offTarget: boolean;
}

// GET /accounts/{a}/holdings — ogni posizione ha sempre una categoria
interface HoldingDto {
  id; name; kind: 'security' | 'cash' | 'deposit' | 'manual'; location; categoryId; category; platform; instrument;
  quantity; avgPrice; price; changePctDay; priceAsOf; value; cost; gain; gainPct; weightPct;
  balance; manualValue; interestRate; closedAt; …
}

// GET /accounts/{a}/portfolio/history?range=1m|3m|1y|all — snapshot giornalieri + punto "live" di oggi
interface HistoryDto {
  range: string; points: { day: string; totalValue: number; netContributions: number; live: boolean }[];
  startValue; endValue; change; changePct; gain; returnPct;
}

// GET /agent/suggestions?status=open — proposte dell'agente; apply restituisce dove completare la modifica
interface SuggestionDto { id; accountId: string | null; kind; title; body; payload; status: 'open' | 'ignored' | 'applied' | 'expired'; createdAt }
interface ApplySuggestionResponse { suggestion: SuggestionDto; nextStep: { title; description; link } }

// GET /accounts/{a}/alerts
interface AlertDto { id; instrumentId; kind: 'below' | 'above' | 'weight'; threshold; active; lastTriggeredAt?; … }
```

### Formule

**Calcolate dal server** (`backend/crates/api/src/domain/valuation.rs`):

- `valore = quantità × prezzo` (security) · `saldo` (cash, deposit) · `valore manuale` (manual); `totale = Σ valore`.
- `peso_c = Σ valore della categoria / totale × 100`; `scostamento = peso − target` (punti); fuori target se `|scostamento| ≥ tolleranza`.
- `aderenza = clamp(100 − Σ|scostamento|, 0, 100)` (con i dati demo dà 94).
- Variazione del giorno, costo di carico, plusvalenze latenti, `gain` e `returnPct` del periodo (`gain = Δvalore − nuovi versamenti`,
  percentuale sul valore iniziale).

**Calcolate nel client** (vedi le singole schermate): variazione del mese in Home, TWR / volatilità / drawdown / Sharpe / rendimenti
mensili (`features/insights/data/performance.ts`), stress test (`features/insights/data/risk-api.ts`, sulle esposizioni del server),
bollo per categoria in 2.2.

Restano valide come obiettivo per un futuro endpoint di statistiche le definizioni "corrette" non ancora implementate:

- **TWR** con i flussi datati al giorno (oggi il client usa la differenza di `netContributions` tra due snapshot).
- **Sharpe** con un tasso privo di rischio configurato (per esempio €STR medio), oggi 0.
- **Rischio** con la volatilità storica reale del portafoglio e una penalità di concentrazione (HHI), invece delle classi fisse; esposizione
  valutaria con scomposizione degli ETF (look-through), che oggi manca del tutto.
- **Avvisi**: politica di riarmo (oggi il job `check_alerts` ha una protezione di 24 ore contro i doppi invii).

### Persistente, calcolato, configurazione

| Dato | Natura |
|---|---|
| Categorie, colori | persistente per conto (`asset_categories`) |
| Target per categoria, tolleranza | persistente (piano attivo, area 4) |
| Posizioni, transazioni, quotazioni, chiusure giornaliere, avvisi | persistente |
| Snapshot giornalieri | persistente (job `snapshot_all`) |
| Allocazione, scostamento, aderenza, variazione del giorno, plusvalenze | calcolato dal server |
| TWR, volatilità, drawdown, stress test, effetto di periodo | calcolato nel client (manca l'endpoint) |
| Punteggio di rischio, esposizioni, controlli delle regole, fondo emergenza | calcolato dal server (`GET /accounts/{a}/risk`) |
| Profilo e limiti delle regole di rischio | persistente per conto (`risk_settings`, `risk_role_limits`), consigli se non salvati |
| Preferiti | non persistiti (manca il modello) |
| "Nascondi importi" | preferenza utente persistita (`PATCH /me/preferences`) |

## API usate dal frontend

Tutte le rotte sono sotto `/api/v1`, autenticate con il bearer token (`authInterceptor`). `{a}` è il conto attivo; il server controlla
i permessi del chiamante su quel conto (lettura per le GET, `agent.approve` + strong auth per
applicare un suggerimento).

| Metodo e path | Usato da | Note |
|---|---|---|
| `GET /accounts/{a}/portfolio` | 2.1, 2.2, 2.3 (`PortfolioStore`) | riepilogo, allocazione, aderenza, `pricesAsOf` |
| `GET /accounts/{a}/holdings` | 2.1, 2.2, 2.3, 2.4 (`PortfolioStore`) | posizioni con categoria, prezzo, costo |
| `GET /accounts/{a}/portfolio/history?range=1y` | 2.1 (`PortfolioStore`), 2.3 | anche `range=1m` e `range=all` in 2.3 |
| `GET /accounts/{a}/monthly-runs/current` | 2.1 Plan Card | 404 senza piano attivo |
| `POST /accounts/{a}/monthly-runs/current/items` | 2.1, 2.2 | dopo "Aggiungi al piano" (`add_to_monthly_run`), con `plan.edit` |
| `GET /accounts/{a}/monthly-runs` | 2.3 versamenti | ultimi 12 mesi |
| `GET /accounts/{a}/budget/{YYYY-MM}` | 2.3 tasso di risparmio | |
| `GET /accounts/{a}/risk`, `PUT|DELETE /accounts/{a}/risk/rules` | 2.4 | rapporto e regole del conto |
| `GET /accounts/{a}/taxes` | 2.2 costi, 2.3 lordo/netto | |
| `GET /accounts/{a}/transactions?from&limit&before` | 2.3 | paginato a cursore |
| `GET /accounts/{a}/goals` | 2.4 nota sugli obiettivi | |
| `GET /agent/reports?kind=morning&limit=1`, `GET /agent/reports/{id}` | 2.1 | |
| `GET /agent/wakes` | 2.1 "prossimo giro" | |
| `GET /notifications?unread=true&limit=50` | 2.1 pallino | |
| `GET /agent/suggestions?status=open` | 2.1, 2.2 | solo con `agent.use` |
| `POST /agent/suggestions/{id}/ignore` · `POST /agent/suggestions/{id}/apply` | 2.1, 2.2 | apply: `agent.approve` + strong auth, risponde `nextStep` |
| `GET /auth/me`, `GET /household`, `GET /accounts`, `GET|PATCH /me/preferences` | 2.1 (`HouseholdStore`, `SessionService`) | conti, totale famiglia, `hideAmounts` |

Ancora **mancanti** nel backend (il frontend usa un fallback locale o non offre la funzione):

| Endpoint | Per cosa |
|---|---|
| `GET /accounts/{a}/stats?period=…` (o metriche nello snapshot) | TWR, volatilità, drawdown, Sharpe, rendimenti mensili calcolati lato server |

Job del backend che alimentano l'area: `snapshot_all` (snapshot giornalieri, base dello storico), aggiornamento dei prezzi dai feed
(demo, CoinGecko, Yahoo), `check_alerts` (valutazione degli avvisi con protezione di 24 ore), generazione dei suggerimenti da parte
dell'agente. Dettagli in [06-architettura-backend.md](../06-architettura-backend.md).

## Incoerenze, lacune e domande aperte

**Risolte dal backend**

- **Un solo portafoglio.** Home, 2.2, 2.4, 2.5/2.6 e le posizioni (3.x) leggono tutte le stesse posizioni del conto attivo; le quattro
  serie di dati diverse dei mockup (12.480 / 12.522 / 12.231 €, quantità diverse tra 2.5 e 3.3) non esistono più. Ogni posizione ha
  una categoria e i totali sono calcolati (D4).
- **Pesi e target che sommano al 98%**: pesi calcolati dal totale reale; la somma dei target è validata sul piano.
- **Aderenza senza formula**: ora è `clamp(100 − Σ|scostamento|, 0, 100)` calcolata dal server.
- **Percentuale dell'hero di 2.3 calcolata in due modi** e **versato impossibile**: hero e "versato" derivano dallo stesso storico
  (`gain / valore iniziale`, `Δ netContributions`), uguali per tutti i periodi; il KPI accanto è dichiarato "TWR, al netto dei
  versamenti".
- **Versamenti e Plan Card discordanti**: entrambi leggono i `monthly-runs` del server.
- **Drawdown, mesi positivi, mese migliore/peggiore incoerenti con la serie**: ora sono calcolati dalla serie stessa.
- **Rischio contro allocazione** e **fondo emergenza 6,2 mesi**: rischio ed esposizioni sono calcolati dal server sulle stesse posizioni
  di Home; il fondo emergenza ha una sola definizione condivisa con Obiettivi (H4, vedi 2.4).
- **"Dividendi e cedole" senza fonte**: ora è la somma delle transazioni `dividend` degli ultimi 12 mesi (0 se non ce ne sono).
- **Prezzi irrealistici**: le quotazioni arrivano dai feed di prezzo del backend; lo stesso strumento ha lo stesso prezzo ovunque.
- **"Borse aperte · ritardati 15 min" fisso** e **"Aggiorna" finto**: sostituiti da "Prezzi aggiornati al <data>" (`pricesAsOf`) e da un
  vero ricaricamento.
- **"Effetto sul portafoglio" anno = numeri dell'hero di 2.3**: ora è l'effetto dei prezzi sulle quantità.
- **"Applica pausa" / "Aggiungi al piano" senza effetto**: la decisione viene registrata (`POST /agent/suggestions/{id}/apply`, con
  `agent.approve` e strong auth, tracciata nell'audit) e "Aggiungi al piano" aggiunge davvero la voce al mese corrente. Per le pause il
  server non modifica il piano da solo: indica dove farlo (`nextStep`), coerente con "l'agente propone, l'utente decide".
- **"Dettaglio" apre sempre la Liquidità**: ora apre la prima categoria fuori target.
- **Totale famiglia che esclude un conto senza spiegazione**: è la somma dei conti reali visibili all'utente nella famiglia attiva.
- **Tre "oggi" diversi / dati fissi**: tutto usa la data reale.
- **Avvisi non persistiti**: ora si creano e si attivano/disattivano via API e scattano con il job del backend.

**Ancora aperte**

- **Variazione del mese in Home** include i versamenti (è una differenza di valore), mentre il guadagno di 2.3 li esclude: due numeri
  diversi per "il mese". Proposta: mostrare "variazione" e "di cui rendimento".
- **6M annualizzato**: il KPI "Rendimento annuo" annualizza anche periodi sotto l'anno (sconsigliato).
- **Sharpe** senza tasso privo di rischio.
- **Rischio**: punteggio a classi fisse (non è volatilità storica), nessuna esposizione valutaria; gli scenari non sono modificabili.
  Regole e profilo sono modificabili per conto (H13, H16), ma solo da chi gestisce il conto e senza approvazione dei co-titolari.
- **2.2**: il bollo per categoria è stimato nel client; ritenute, commissioni e spread non sono più mostrati; il rendimento lordo mescola
  plusvalenze "dall'acquisto" e interessi annui.
- **Applica in 2.2 non porta a `nextStep`** come fa la Home: dopo "Applica pausa" in 2.2 l'utente vede "Pausa attiva" ma il piano non
  cambia finché non lo modifica in 4.x.
- Plan Card: "Segna voci come fatte" e "Salta questo mese" aprono solo 4.4.
- La campanella apre l'attività dell'agente: manca un centro notifiche, anche se il pallino conta le notifiche non lette (dove si
  leggono gli avvisi di prezzo scattati?).
- In 2.2 le posizioni non aprono la 3.4; le statistiche non portano a 5.5 (costi) né a 4.4 (aderenza).
- Con 2.6 è sparita l'unica UI degli avvisi di prezzo: gli endpoint `…/alerts` e il job `check_alerts` restano nel backend, senza
  schermata che li crei.

**Concetti ambigui**

- Tre nozioni diverse di "fuori target": ±tolleranza per categoria (2.1/2.2, server), soglia per posizione (3.4), regole di rischio con
  limiti propri (crypto ≤ 5% contro il target crypto del piano). Va deciso quale guida l'agente e l'aderenza.
- "Aderenza" misura solo l'allocazione: non tiene conto della disciplina dei versamenti (variante proposta: media pesata con
  `versato_mese / piano_mese`).
- Il "Tasso di risparmio" è `versamento del piano / reddito previsto` del budget, non quanto è stato davvero versato.

**Rischi (privacy, sicurezza, regolamentari)**

- "Nascondi importi" è ora salvato sul server, ma vale ancora solo per Home e Famiglia: 2.2, 2.3, 2.4 e 3.x mostrano gli
  importi in chiaro. Deve essere applicato ovunque (ed eventualmente agli screenshot nel selettore delle app recenti).
- Suggerimenti come "Versa 299 € in VWCE" o "pausa sugli acquisti di crypto" sono raccomandazioni personalizzate su strumenti
  finanziari: potenzialmente **consulenza in materia di investimenti (MiFID II)**. L'impostazione attuale (proposte basate sul piano
  dell'utente, nessuna esecuzione, decisione registrata con strong auth) va confermata con un parere legale e con avvertenze chiare.
- I dati di mercato (prezzi da CoinGecko/Yahoo) richiedono licenze di ridistribuzione per un uso in produzione.
- Rendimento, volatilità e Sharpe calcolati nel client vanno dichiarati (TWR, lordo) per non risultare fuorvianti.
