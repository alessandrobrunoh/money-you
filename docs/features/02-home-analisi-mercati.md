# Home, analisi e mercati (2.1–2.6)

## Scopo

È la "plancia" del conto attivo. Risponde a quattro domande, in ordine di profondità:

1. **Quanto ho e come sto andando?** (2.1 Home: patrimonio, variazione del mese, aderenza al piano, piano del mese).
2. **Il portafoglio è distribuito come volevo?** (2.1 card Allocazione e 2.2 Dettaglio allocazione: peso attuale contro target per
   categoria, scostamento in punti, costi e rendimento della categoria).
3. **Quanto rende e quanto rischio?** (2.3 Statistiche: rendimento, TWR, volatilità, drawdown, costi; 2.4 Rischio: punteggio,
   regole personali, esposizioni, stress test).
4. **Cosa fanno i mercati e cosa significa per me?** (2.5 Mercati, 2.6 Mercato di uno strumento: prezzi, effetto sul portafoglio,
   posizione, avvisi di prezzo).

Utente tipo: privato o famiglia italiana con un patrimonio piccolo o medio, che investe con un piano mensile (PAC) su ETF, un po' di
crypto e liquidità. L'app non esegue ordini: osserva, calcola e suggerisce (tramite l'agente).

**Tutte le schermate leggono dati reali dall'API** e sono *scoped al conto attivo* (`SessionService.activeAccountId`): cambiando
conto in 8.1 si ricaricano patrimonio, allocazione, piano del mese, statistiche, rischio e mercati. Il server calcola valori,
allocazione, scostamenti e aderenza dalle posizioni (D4); il frontend calcola in locale solo ciò per cui non c'è ancora un endpoint
(statistiche di rendimento, rischio, variazioni di periodo nei mercati: vedi "Fallback locali" in fondo a ogni schermata).

Fonti principali:

- store condivisi: `src/app/core/data/portfolio-store.ts` (portafoglio del conto attivo), `src/app/core/data/household-store.ts`
  (persone, conti, "nascondi importi"), tipi in `src/app/core/data/portfolio.models.ts` e `src/app/core/models/finance.ts`;
- servizi dati delle feature: `src/app/features/home/data/` (`home-api.ts`, `suggestions-api.ts`, `allocation-detail.ts`),
  `src/app/features/insights/data/` (`stats-api.ts`, `risk-api.ts`, `performance.ts`),
  `src/app/features/markets/data/` (`markets-api.ts`, `market-detail-api.ts`, `markets.models.ts`).

I servizi di pagina (`HomeApi`, `SuggestionsApi`, `AllocationDetailApi`, `StatsApi`, `RiskApi`, `MarketsApi`, `MarketDetailApi`)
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
  - **Quick links**: Statistiche, Rischio, Mercati, Tasse;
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
| Quick links | `/stats`, `/risk`, `/markets`, `/taxes` (5.4) |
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
- **Cosa mostra** (`features/insights/pages/risk-page/*`, dati in `data/risk-api.ts`):
  - icona "info": mostra o nasconde "Come si calcola": *"Il punteggio va da 0 (tutto in liquidità) a 10 (tutto in asset molto volatili).
    È la media, pesata sul valore, della volatilità tipica di ogni posizione: liquidità 0, obbligazioni 3, ETF 6, azioni 8, crypto 10."*;
  - indicatore X/10 con il livello (Molto basso … Molto alto), la banda del profilo (4–6) e una sintesi ("In linea con il profilo…
    <categoria> pesa di più sul punteggio");
  - "Le tue regole · N di M ok": fondo emergenza ≥ 6 mesi (solo se il budget del mese ha spese), crypto ≤ 5% del totale, singolo asset
    ≤ 50%, tematici ≤ 15% (se la categoria esiste); crypto e tematici portano a `/home/allocation/<chiave>`;
  - "Esposizione": Azioni, Obbligazioni, Materie prime, Liquidità, Crypto, Altro (solo le voci > 0);
  - "Stress test": Azioni −30%, Crypto −60%, Crisi 2008 simulata (azioni −50%, crypto −80%), Perdi il lavoro (mesi coperti);
  - nota sugli obiettivi tenuti in liquidità ("non sono toccati dagli scenari").
- **Dati e API**: posizioni da `PortfolioStore`, spese del mese da `GET /accounts/{a}/budget/{YYYY-MM}` (`fixedCostsTotal +
  variableBudget`), obiettivi da `GET /accounts/{a}/goals` (quelli con `holdingPolicy = liquid`, non raggiunti né archiviati).
  **Non esiste un endpoint `/risk`**.
- **Azioni**

| Elemento | Effetto |
|---|---|
| Info | mostra o nasconde la spiegazione |
| Regola crypto / tematici | `/home/allocation/:key` |
| Altre regole, esposizioni, scenari | nessuna azione. **Non si possono creare o modificare regole**, né cambiare il profilo |

- **Logica e regole** (`risk-api.ts`, `risk-page.ts`)
  - Punteggio: `Σ valore_i × classe_i / totale`, con classe 0 liquidità/depositi, 2 manuali, 3 obbligazioni, 5 fondi, 6 ETF/ETC,
    8 azioni, 10 crypto. Livello: < 2 molto basso, < 4 basso, < 6 moderato, < 8 alto, altrimenti molto alto.
  - Esposizione per tipo di strumento della posizione (ETF, azioni e fondi = "Azioni"; ETC = "Materie prime"; conti e depositi =
    "Liquidità").
  - Mesi di emergenza = liquidità / spese mensili del budget.
  - Regola rispettata: `min` → `current ≥ limit`; `max` → `current ≤ limit`. Barra: `min(100, current / limit × 100)`.
  - Scenari: `perdita = Σ shock × esposizione in euro`; barra relativa alla perdita peggiore.
- **Fallback locali**: tutto il rischio è calcolato nel client. **Profilo (4–6) e limiti delle regole (6 mesi, 5%, 50%, 15%) sono
  costanti** in `risk-api.ts` (`RISK_PROFILE`, `RULE_LIMITS`): l'API non ha ancora profilo né regole di rischio.

### 2.5 Mercati — `/markets`

- **A cosa serve**: offre una vista rapida sui mercati collegata al portafoglio: quanto ha fatto guadagnare o perdere il mercato oggi, in
  settimana, nel mese o nell'anno, e come vanno gli strumenti posseduti.
- **Cosa mostra** (`features/markets/pages/markets-page/*`, dati in `data/markets-api.ts`):
  - "Effetto sul tuo portafoglio <periodo>": euro e percentuale, con la nota "Calcolato sulle quantità inserite, non sui valori manuali";
  - freschezza dei prezzi: "Prezzi aggiornati al <data e ora>" (`summary.pricesAsOf`, la quotazione più vecchia usata nella
    valutazione) o "Prezzi non disponibili";
  - 3 riquadri degli indici (FTSE All-World, S&P 500, Bitcoin) con la variazione del giorno e la sparkline degli ultimi giorni;
  - "I tuoi asset" con il selettore Oggi / Settimana / Mese / Anno: gli strumenti posseduti nel conto (quantità sommate tra
    piattaforme, dal più grande), con nome, ticker, prezzo e variazione del periodo.
- **Dati e API**: strumenti posseduti da `PortfolioStore.holdings`; un anno di chiusure giornaliere per ognuno con
  `GET /instruments/{id}/prices?from=…`; indici con `GET /instruments?q=<ticker>&limit=10` e
  `GET /instruments/{id}/prices?from=<10 giorni fa>`; variazione di oggi da `summary.dayChange` / `dayChangePct`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Lente | `/positions/search` (3.5): però è il flusso "registra un acquisto", non una ricerca di mercato |
| Riquadro indice | `/markets/:ticker` dello strumento che lo rappresenta (`vwce`, `sxr8`, `btc`) |
| Riga asset | `/markets/:ticker` (ticker minuscolo) |
| Selettore periodo | cambia l'effetto sul portafoglio e le variazioni delle righe |

- **Logica e regole**
  - Variazione "oggi" = `quote.changePctDay` della posizione; settimana / mese / anno = `prezzo / chiusura di 7, 30, 365 giorni fa − 1`
    (`closeAt` prende l'ultima chiusura disponibile entro quella data).
  - Effetto sul portafoglio: oggi = `dayChange` del server; altri periodi = `Σ quantità × (prezzo − chiusura di inizio periodo)`, in
    percentuale su `totale − effetto`. Le posizioni senza quantità o prezzo (manuali, conti) sono escluse.
- **Fallback locali**: il catalogo non ha indici di mercato, quindi i riquadri mostrano **strumenti che li replicano**
  (`INDEX_PROXIES` in `markets.models.ts`: VWCE per il FTSE All-World, SXR8 per l'S&P 500, BTC). Le variazioni di periodo e l'effetto
  sul portafoglio (tranne oggi) sono calcolati nel client dalle chiusure.

### 2.6 Mercato <strumento> — `/markets/:symbol` (esempio `/markets/btc`)

- **A cosa serve**: mostra il dettaglio di prezzo di uno strumento, la posizione dell'utente su quello strumento e gli avvisi di prezzo.
- **Cosa mostra** (`features/markets/pages/market-detail-page/*`, dati in `data/market-detail-api.ts`):
  - barra: "<nome> · <ticker>", stella (preferito), campanella (nuovo avviso, solo con `portfolio.write`);
  - prezzo, badge della variazione giornaliera (euro e percentuale), "medio X" se la posizione ha un costo di carico;
  - grafico dei prezzi con gli intervalli 1G / 1S / 1M (predefinito) / 3M / 1A / 5A, più una linea di riferimento sul prezzo medio di
    carico;
  - "La tua posizione" (somma delle posizioni sullo strumento nel conto): peso sul portafoglio, quantità, valore, P/L percentuale;
  - "Avvisi di prezzo" del conto su quello strumento: Sotto X €, Sopra X €, Peso oltre X%, con interruttore; pulsante "Nuovo";
  - azioni in basso: "Aggiorna" e "Nuovo acquisto" (solo con `portfolio.write`);
  - foglio "Nuovo avviso": condizione Sotto/Sopra, prezzo suggerito, validazione, errore del server.
  - Se nessuno strumento ha quel ticker: "Strumento non trovato" e "Torna ai mercati".
- **Dati e API**: `:symbol` è il **ticker in minuscolo**; lo strumento si risolve con `GET /instruments?q=<symbol>&limit=25` (match
  esatto sul ticker), le chiusure con `GET /instruments/{id}/prices?from=<5 anni fa>`, la posizione da `PortfolioStore.holdings`, gli
  avvisi con `GET /accounts/{a}/alerts` (filtrati sullo strumento).
- **Azioni**

| Elemento | Effetto |
|---|---|
| Stella | alterna `favorite` in locale: **non viene salvata** (l'API non ha una watchlist) |
| Campanella / "Nuovo" | apre il foglio, condizione "Sotto" e prezzo = `niceRound(prezzo × 0,9)` |
| Sotto / Sopra nel foglio | reimposta il prezzo suggerito a ×0,9 o ×1,15 |
| Crea avviso | `POST /accounts/{a}/alerts { instrumentId, kind, threshold }`, ricarica l'elenco, annuncia "Avviso creato" |
| Interruttore dell'avviso | `PATCH /accounts/{a}/alerts/{id} { active }`; in errore mostra il messaggio e ripristina lo stato salvato. Disabilitato senza `portfolio.write` |
| Intervallo del grafico | ricalcola la serie dalle chiusure |
| Aggiorna | ricarica strumento, prezzi, avvisi e portafoglio, poi annuncia "Prezzi aggiornati" |
| Nuovo acquisto | `/positions/new` **senza** `?instrument=<uuid>`: la 3.6 si apre in modalità manuale (la 3.4 invece passa lo strumento) |

- **Logica e regole** (`market-detail-page.ts`, `market-detail-api.ts`)
  - Variazione giornaliera in euro: `prezzo − prezzo / (1 + pct/100)`.
  - Serie: chiusure giornaliere dell'intervallo (per 1G le ultime due), con in coda la quotazione corrente se diversa.
  - Posizione: `quantità = Σ quantità`, `valore = Σ valore`, `prezzo medio = Σ costo / quantità`; `P/L % = (prezzo / medio − 1) × 100`
    (lordo); `peso = valore / PortfolioStore.totalValue × 100`.
  - Validazione del prezzo dell'avviso: si tolgono i punti, la virgola diventa punto, serve un numero finito > 0.
  - `niceRound`: arrotonda a 2 cifre significative (9.765 → 9.800; 76,3 → 76).
  - Dal foglio si creano solo avvisi "below" o "above"; gli avvisi "weight" esistenti vengono mostrati. Gli avvisi sono valutati dal
    job `check_alerts` del backend.
- **Fallback locali**: preferiti solo in memoria.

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
  home -->|"Mercati"| markets["2.5 Mercati"]
  home -->|"Tasse"| taxes["5.4 Tasse e costi"]
  home -->|"FAB +"| newpos["3.6 Nuova posizione"]
  alloc -->|"altra categoria"| alloc
  alloc -->|"Modifica target"| targets
  alloc -->|"Ribilancia"| rebalance["4.6 Ribilancia"]
  alloc -->|"Tutte le posizioni"| positions["3.3 Posizioni"]
  risk -->|"regola crypto / tematici"| alloc
  markets -->|"lente"| search["3.5 Cerca strumento"]
  markets -->|"indice / asset"| detail["2.6 Mercato strumento"]
  detail -->|"Nuovo acquisto"| newpos
  detail -->|"non trovato"| markets
  news["7.9 Notizie filtrate"] -->|"asset"| alloc
  news -->|"strumento"| detail
```

## Modello dati

### Cosa restituisce l'API (usato dall'area)

I tipi sono in `src/app/core/data/portfolio.models.ts`, `features/home/data/home.dto.ts`, `features/insights/data/insights.dto.ts`
e `features/markets/data/markets.models.ts`. Importi in euro (numeri), date ISO.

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
mensili (`features/insights/data/performance.ts`), punteggio di rischio, esposizioni, regole e stress test
(`features/insights/data/risk-api.ts`), variazioni di periodo ed effetto sul portafoglio in 2.5, bollo per categoria in 2.2.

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
| TWR, volatilità, drawdown, punteggio di rischio, esposizioni, stress test, effetto di periodo | calcolato nel client (manca l'endpoint) |
| Profilo e limiti delle regole di rischio | costanti nel client (manca il modello) |
| Preferiti | non persistiti (manca il modello) |
| "Nascondi importi" | preferenza utente persistita (`PATCH /me/preferences`) |

## API usate dal frontend

Tutte le rotte sono sotto `/api/v1`, autenticate con il bearer token (`authInterceptor`). `{a}` è il conto attivo; il server controlla
i permessi del chiamante su quel conto (lettura per le GET, `portfolio.write` per gli avvisi, `agent.approve` + strong auth per
applicare un suggerimento).

| Metodo e path | Usato da | Note |
|---|---|---|
| `GET /accounts/{a}/portfolio` | 2.1, 2.2, 2.3, 2.5, 2.6 (`PortfolioStore`) | riepilogo, allocazione, aderenza, `pricesAsOf` |
| `GET /accounts/{a}/holdings` | 2.1, 2.2, 2.3, 2.4, 2.5, 2.6 (`PortfolioStore`) | posizioni con categoria, prezzo, costo |
| `GET /accounts/{a}/portfolio/history?range=1y` | 2.1 (`PortfolioStore`), 2.3 | anche `range=1m` e `range=all` in 2.3 |
| `GET /accounts/{a}/monthly-runs/current` | 2.1 Plan Card | 404 senza piano attivo |
| `POST /accounts/{a}/monthly-runs/current/items` | 2.1, 2.2 | dopo "Aggiungi al piano" (`add_to_monthly_run`), con `plan.edit` |
| `GET /accounts/{a}/monthly-runs` | 2.3 versamenti | ultimi 12 mesi |
| `GET /accounts/{a}/budget/{YYYY-MM}` | 2.3 tasso di risparmio, 2.4 mesi di emergenza | |
| `GET /accounts/{a}/taxes` | 2.2 costi, 2.3 lordo/netto | |
| `GET /accounts/{a}/transactions?from&limit&before` | 2.3 | paginato a cursore |
| `GET /accounts/{a}/goals` | 2.4 nota sugli obiettivi | |
| `GET /agent/reports?kind=morning&limit=1`, `GET /agent/reports/{id}` | 2.1 | |
| `GET /agent/wakes` | 2.1 "prossimo giro" | |
| `GET /notifications?unread=true&limit=50` | 2.1 pallino | |
| `GET /agent/suggestions?status=open` | 2.1, 2.2 | solo con `agent.use` |
| `POST /agent/suggestions/{id}/ignore` · `POST /agent/suggestions/{id}/apply` | 2.1, 2.2 | apply: `agent.approve` + strong auth, risponde `nextStep` |
| `GET /instruments?q=&limit=` | 2.5 indici, 2.6 | risoluzione del ticker |
| `GET /instruments/{id}/prices?from=` | 2.5, 2.6 | chiusure giornaliere |
| `GET /accounts/{a}/alerts` · `POST /accounts/{a}/alerts` · `PATCH /accounts/{a}/alerts/{id}` | 2.6 | |
| `GET /auth/me`, `GET /household`, `GET /accounts`, `GET|PATCH /me/preferences` | 2.1 (`HouseholdStore`, `SessionService`) | conti, totale famiglia, `hideAmounts` |

Ancora **mancanti** nel backend (il frontend usa un fallback locale o non offre la funzione):

| Endpoint | Per cosa |
|---|---|
| `GET /accounts/{a}/stats?period=…` (o metriche nello snapshot) | TWR, volatilità, drawdown, Sharpe, rendimenti mensili calcolati lato server |
| `GET /accounts/{a}/risk`, `PUT …/risk/profile`, `POST/PATCH/DELETE …/risk/rules[/:id]` | punteggio, esposizioni, scenari, profilo e regole personalizzabili |
| Indici di mercato nel catalogo (o `GET /markets/overview`) | riquadri FTSE All-World / S&P 500 senza strumenti proxy |
| `GET/PUT/DELETE /me/favorites[/:instrumentId]` | stella dei preferiti e relativa lista |
| `DELETE /accounts/{a}/alerts/{id}` | **esiste** nel backend ma la UI non offre l'eliminazione né la modifica della soglia |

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
- **Rischio contro allocazione** e **fondo emergenza 6,2 mesi**: rischio ed esposizioni sono calcolati dalle stesse posizioni di Home; i
  mesi di emergenza usano le spese del budget del mese.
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
- **Rischio**: punteggio a classi fisse (non è volatilità storica), nessuna esposizione valutaria, profilo e limiti delle regole costanti
  nel codice; non si possono modificare regole, profilo o scenari.
- **2.2**: il bollo per categoria è stimato nel client; ritenute, commissioni e spread non sono più mostrati; il rendimento lordo mescola
  plusvalenze "dall'acquisto" e interessi annui.
- **Applica in 2.2 non porta a `nextStep`** come fa la Home: dopo "Applica pausa" in 2.2 l'utente vede "Pausa attiva" ma il piano non
  cambia finché non lo modifica in 4.x.
- Plan Card: "Segna voci come fatte" e "Salta questo mese" aprono solo 4.4.
- La campanella apre l'attività dell'agente: manca un centro notifiche, anche se il pallino conta le notifiche non lette (dove si
  leggono gli avvisi di prezzo scattati?).
- FAB di Home e "Nuovo acquisto" in 2.6 aprono la 3.6 senza strumento; da 2.6 andrebbe passato `?instrument=<uuid>`.
- La lente di 2.5 apre il flusso "Cosa hai comprato?" (registrazione di un acquisto), non una ricerca di mercato.
- In 2.2 le posizioni non aprono la 3.4; le statistiche non portano a 5.5 (costi) né a 4.4 (aderenza).
- Avvisi: non si possono eliminare (l'endpoint esiste) né modificare; dal foglio non si creano avvisi sul peso.
- Preferiti: la stella non viene salvata e non c'è una lista.
- Riquadri indice: mostrano ETF/asset che replicano l'indice (VWCE, SXR8), non l'indice; l'etichetta "S&P 500" su un ETF in euro può
  confondere.

**Concetti ambigui**

- Tre nozioni diverse di "fuori target": ±tolleranza per categoria (2.1/2.2, server), soglia per posizione (3.4), regole di rischio con
  limiti propri (crypto ≤ 5% contro il target crypto del piano). Va deciso quale guida l'agente e l'aderenza.
- "Aderenza" misura solo l'allocazione: non tiene conto della disciplina dei versamenti (variante proposta: media pesata con
  `versato_mese / piano_mese`).
- Il "Tasso di risparmio" è `versamento del piano / reddito previsto` del budget, non quanto è stato davvero versato.

**Rischi (privacy, sicurezza, regolamentari)**

- "Nascondi importi" è ora salvato sul server, ma vale ancora solo per Home e Famiglia: 2.2, 2.3, 2.4, 2.5, 2.6 e 3.x mostrano gli
  importi in chiaro. Deve essere applicato ovunque (ed eventualmente agli screenshot nel selettore delle app recenti).
- Suggerimenti come "Versa 299 € in VWCE" o "pausa sugli acquisti di crypto" sono raccomandazioni personalizzate su strumenti
  finanziari: potenzialmente **consulenza in materia di investimenti (MiFID II)**. L'impostazione attuale (proposte basate sul piano
  dell'utente, nessuna esecuzione, decisione registrata con strong auth) va confermata con un parere legale e con avvertenze chiare.
- I dati di mercato (prezzi da CoinGecko/Yahoo) richiedono licenze di ridistribuzione per un uso in produzione.
- Rendimento, volatilità e Sharpe calcolati nel client vanno dichiarati (TWR, lordo) per non risultare fuorvianti.
