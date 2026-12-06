# Home, analisi e mercati (2.1–2.6)

## Scopo

È la "plancia" del conto attivo. Risponde a quattro domande, in ordine di profondità:

1. **Quanto ho e come sto andando?** (2.1 Home: patrimonio, variazione del mese, aderenza al piano, piano del mese).
2. **Il portafoglio è distribuito come volevo?** (2.1 card Allocazione e 2.2 Dettaglio allocazione: peso attuale contro target per
   categoria, scostamento in punti, costi e rendimento netto della categoria).
3. **Quanto rende e quanto rischio?** (2.3 Statistiche: rendimento, TWR, volatilità, drawdown, costi; 2.4 Rischio: punteggio,
   regole personali, esposizioni, stress test).
4. **Cosa fanno i mercati e cosa significa per me?** (2.5 Mercati, 2.6 Mercato di un asset: prezzi, effetto sul portafoglio,
   posizione, avvisi di prezzo).

Utente tipo: privato o famiglia italiana con un patrimonio piccolo o medio (circa 12.500 euro nel conto "Personale"), che investe con
un piano mensile (PAC) su ETF, un po' di crypto e liquidità. L'app non esegue ordini: osserva, calcola e suggerisce (tramite
l'agente). Tutte le schermate leggono dati mock, e quasi tutte le azioni cambiano solo lo stato locale.

Fonti principali:

- store condivisi: `src/app/core/data/portfolio-store.ts`, `src/app/core/data/household-store.ts`, modelli in `src/app/core/models/finance.ts`;
- feature: `src/app/features/home/**`, `src/app/features/insights/**`, `src/app/features/markets/**`.

## Schermate

### 2.1 Home — `/home`

- **A cosa serve**: è la schermata d'ingresso dopo lo sblocco (PIN, 1.7) e la scheda "Home" della barra in basso. Mostra la sintesi del
  conto attivo e le scorciatoie verso tutte le aree.
- **Cosa mostra** (`features/home/pages/home-page/home-page.html`):
  - barra superiore: chip del conto attivo (avatar e nome, da `HouseholdStore.activeAccount`), occhio "nascondi importi", campanella;
  - saluto calcolato sull'ora del dispositivo: "Buongiorno" (5–12), "Buon pomeriggio" (13–17), "Buonasera" (altrimenti), seguito da
    `me().name` ("Papà");
  - **Wealth Hero** (`components/wealth-hero`): patrimonio `PortfolioStore.totalValue` (12.480,35 €) con i centesimi separati, chip della
    variazione del mese (`monthDelta` = +312 €), "biscotto" dell'aderenza (`adherence` = 94/100), linea dei 12 mesi (`history`);
  - **Plan Card** (`components/plan-card`): "Piano di dicembre · 6 di 12 voci", "Mancano 110 €", percentuale `round(paid/amount·100)` = 89%,
    barra ondulata, "890 di 1.000 € · scade il 31", split button "Apri il piano" (dati in `data/home.mock.ts` → `HOME_PLAN`);
  - card "Report del mattino pronto · 2 notizie rilevanti · prossimo giro 18:30";
  - **Allocazione** (`components/allocation-card`): ciambella con le 5 categorie (peso `actualPct`), legenda con le categorie fuori target
    in rosso, righe "X sopra/sotto il target" con lo scostamento in punti, banner dell'agente "Crypto sopra il target: l'agente propone una
    pausa sugli acquisti" con i pulsanti Ignora e Applica pausa;
  - **I tuoi conti** (`components/account-cards`): tre schede (Personale, Cointestato, Conto Ethan) con valore e didascalia; quella del
    conto attivo è evidenziata. L'azione dell'intestazione è "Famiglia € 29.840" (`HouseholdStore.familyTotal`);
  - **Quick links**: Statistiche, Rischio, Mercati, Tasse;
  - pulsante flottante "+" (Nuova posizione).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Chip del conto | `/accounts/switch` (8.1) |
| Occhio | `HouseholdStore.toggleHideAmounts()`: maschera gli importi con "••••" (solo su Home e Famiglia, vedi lacune) |
| Campanella | `/agent/activity` (7.3, attività dell'agente: non è un centro notifiche) |
| Plan Card → "Apri il piano" | `/plans/monthly` (4.4) |
| Plan Card → menu "Segna voci come fatte" | `/plans/monthly`: **non segna nulla**, apre solo il piano |
| Plan Card → menu "Modifica il piano" | `/plans/targets` (4.5) |
| Plan Card → menu "Salta questo mese" | `/plans/monthly`: **non salta nulla** |
| Card Report del mattino | `/agent/reports/morning` (7.5) |
| "Dettaglio" (Allocazione) | `/home/allocation/liquidita`: categoria **fissa**, non quella fuori target |
| Riga "X sopra/sotto il target" | `/home/allocation/:id` della categoria |
| Banner → Ignora | nasconde il banner (stato locale, torna al ricaricamento) |
| Banner → Applica pausa | **nasconde soltanto il banner**: nessuna pausa viene registrata (no-op) |
| "Famiglia € 29.840" | `/family` (8.2) |
| Scheda Personale / Cointestato | `/accounts/switch` (non cambia conto direttamente) |
| Scheda Conto Ethan | `/accounts/child/ethan` (8.6) |
| Quick links | `/stats`, `/risk`, `/markets`, `/taxes` (5.4) |
| FAB "+" | `/positions/new` senza `?instrument`: la 3.6 si apre su SWDA, il primo strumento del catalogo |

- **Logica e regole**
  - **Patrimonio**: valore fisso nello store. Nel backend deve essere la somma dei valori correnti delle posizioni del conto attivo
    (vedi "Modello dati").
  - **Variazione del mese**: `monthDelta` fisso (+312 €). Non si sa se includa i versamenti (vedi incoerenze).
  - **Fuori target** (`PortfolioStore.outOfTarget`): `|actualPct − targetPct| ≥ 2` punti. Con i dati mock risultano fuori target ETF core
    (41,2 contro 43,6: −2,4 pt, arancione perché sotto) e Crypto (5,9 contro 3,6: +2,3 pt, rosso perché sopra).
  - **Scostamento** mostrato come `actualPct − targetPct` con una decimale e segno ("punti", non percentuale relativa).
  - **Aderenza**: valore fisso 94, senza formula nel codice. Proposta nella sezione "Modello dati".
  - **Mascheramento**: `maskAmount()` (`components/mask.ts`) sostituisce ogni numero già formattato con "••••".

### 2.2 Dettaglio allocazione — `/home/allocation/:category`

- **A cosa serve**: approfondisce una categoria: quanto pesa rispetto al target, quanto manca o avanza in euro, da quali posizioni è
  composta, quanto costa tenerla e quanto rende al netto.
- **Cosa mostra** (`features/home/pages/allocation-detail-page/*`, dati in `data/allocation-detail.mock.ts`):
  - chip delle 5 categorie (cambiano la categoria con `replaceUrl`);
  - hero: nome, peso attuale (37,1%), valore e numero di posizioni, ciambella della composizione interna, barra "Attuale vs target" con
    l'indicatore del target e l'etichetta "mancano € X" / "in eccesso € X" / "in target";
  - 4 riquadri: Valore, Target (percentuale ed euro), Scostamento (punti ed euro), Rendimento lordo annuo;
  - banner dell'agente con un'azione facoltativa ("Aggiungi al piano", "Applica pausa");
  - "Posizioni in <categoria>": nome, dettaglio, valore, peso nella categoria e mini barra;
  - "Costi e tasse della categoria · all'anno": voci (bollo, ritenuta, TER, commissioni, spread) con importo e impatto percentuale, più
    la riga "Rendimento netto · dopo costi e tasse";
  - "Altre categorie": peso, valore e badge dello scostamento (rosso se fuori tolleranza).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Chip categoria / riga "Altre categorie" | `/home/allocation/:id` (sostituisce la voce nella cronologia) |
| Menu → Modifica target | `/plans/targets` (4.5) |
| Menu → Ribilancia | `/plans/rebalance` (4.6) |
| Menu → Tutte le posizioni | `/positions` (3.3) |
| Banner → "Aggiungi al piano" / "Applica pausa" | il pulsante diventa "Aggiunto al piano" / "Pausa attiva" (stato locale per categoria; **non cambia il piano** né lo store) |
| Righe delle posizioni | nessuna navigazione (non portano a 3.4) |

- **Logica e regole** (`allocation-detail-page.ts`)
  - `targetValue = floor(totalValue × targetPct / 100)` (arrotondato per difetto, come nel mockup: 37,6% di 12.480,35 = 4.692 €).
  - `gap = value − targetValue`; etichetta "mancano" se negativo, "in eccesso" se positivo.
  - `driftPts = round1(actualPct − targetPct)`; tolleranza `TOLERANCE = 2` punti, duplicata rispetto a quella dello store.
  - Scala della barra: `max(1, round(max(actual, target) × 1,2))`.
  - `costsTotal = Σ costs.amount`; `net = round2(grossIncome − costsTotal)`; `netPct = net / value × 100`.
  - Le proposte dell'agente sono testi fissi, ma i numeri tornano: "Versa 62 €" = 4.692,5 − 4.630; "299 € in VWCE" = 43,6% di
    12.480 − 5.142.
  - Costi mock coerenti con le regole italiane: bollo 0,20% sul conto deposito e sui prodotti finanziari, ritenuta del 26% sugli
    interessi, TER medio ponderato, commissioni per ordine.

### 2.3 Statistiche — `/stats`

- **A cosa serve**: dice quanto ha reso il portafoglio, con che rischio, quanto costa, se l'utente rispetta il piano di versamenti e da
  dove viene il guadagno.
- **Cosa mostra** (`features/insights/pages/stats-page/*`, dati in `data/stats.mock.ts`):
  - selettore del periodo 1M / 6M / 1A (predefinito) / Tutto;
  - **Return Hero** (`components/stats-return-hero`): guadagno in euro, percentuale, "su € X versati", grafico Valore contro Versato
    (tratteggiato);
  - 4 KPI del periodo: rendimento (TWR o CAGR), volatilità annualizzata, max drawdown con data, tasso di risparmio;
  - "Versamenti mensili": barre dei 12 mesi contro il piano di 1.000 € (i mesi sotto il piano in terziario), "media € 933";
  - "Aderenza al piano" (anello con `PortfolioStore.adherence`) e un testo fisso;
  - "Rischio e rendimento" (sempre sull'intera storia): Sharpe 0,71, max drawdown −11,2% (recuperato in 94 giorni), CAGR +7,4%, mesi
    positivi 68% (23 su 34), mese migliore e mese peggiore;
  - "Rendimenti mensili": mappa di calore per anno (2023–2026, predefinito 2025);
  - "Dal lordo al netto" (12 mesi): lordo 1.280 − TER 31 − commissioni 24 − bollo e Tobin 33 − tasse realizzate 118 = netto 1.074, con
    l'avviso "Costi e tasse si mangiano il 16% del guadagno: 1,7 punti di rendimento all'anno";
  - riquadri "Dividendi e cedole € 214" e "Interessi liquidità € 97 lordi · 3,1% medio";
  - "Chi ha fatto il rendimento": contributo in euro per categoria.
- **Azioni**

| Elemento | Effetto |
|---|---|
| Periodo | cambia hero e KPI (`STATS_PERIODS[period]`) |
| Anno | cambia la mappa di calore |
| Condividi | `navigator.share` oppure copia negli appunti: "<titolo>: <KPI 1> <valore>, volatilità <valore>" |

  Nessun elemento porta ad altre schermate (per esempio "Aderenza" non apre 4.4 e "Dal lordo al netto" non apre 5.5).
- **Logica e regole**: tutti i numeri sono fissi. Il codice non calcola nulla, se non la formattazione e la scelta del periodo.
  Le definizioni da implementare sono nella sezione "Modello dati → Metriche di rendimento".

### 2.4 Rischio — `/risk`

- **A cosa serve**: dice se il rischio del portafoglio è in linea con il profilo scelto, se le regole personali sono rispettate e quanto si
  perderebbe in alcuni scenari estremi.
- **Cosa mostra** (`features/insights/pages/risk-page/*`, dati in `data/risk-page.mock.ts`):
  - icona "info": mostra o nasconde "Come si calcola": *"Il punteggio va da 0 (tutto in liquidità) a 10 (tutto in asset molto volatili).
    Tiene conto di pesi, volatilità storica e concentrazione."*;
  - indicatore 5,2/10 "Moderato" con la banda del profilo scelto (4–6) e un testo di sintesi;
  - "Le tue regole · 3 di 4 ok": fondo emergenza ≥ 6 mesi (6,2), crypto ≤ 5% (6,3%, violata, porta a `/home/allocation/crypto`), singolo
    asset ≤ 50% (FTSE All-World 41,6%), tematici ≤ 15% (12,8%);
  - "Esposizione": Azioni 60,4%, Liquidità 37,5%, Crypto 6,3%, Dollaro USA 38% (barre su scala 100);
  - "Stress test": Azioni −30% (−1.508 €), Crypto −60% (−472 €), Crisi 2008 simulata (−3.145 €), Perdi il lavoro (6,2 mesi);
  - nota "Gli obiettivi Giappone 2027 e MacBook Pro non sono toccati dagli scenari: sono finanziati da liquidità".
- **Azioni**

| Elemento | Effetto |
|---|---|
| Info | mostra o nasconde la spiegazione |
| Regola "Crypto ≤ 5%" | `/home/allocation/crypto` |
| Altre regole, esposizioni, scenari | nessuna azione. **Non si possono creare o modificare regole**, né cambiare il profilo |

- **Logica e regole** (`risk-page.ts`)
  - Regola rispettata: `kind = 'min'` → `current ≥ limit`; `kind = 'max'` → `current ≤ limit`.
  - Barra della regola: `min(100, current / limit × 100)`.
  - Barra dello scenario: `loss / perdita peggiore × 100`. Gli scenari senza perdita (lavoro) mostrano un esito testuale in verde.
  - Punteggio, esposizioni e perdite sono valori fissi. Formula proposta in "Modello dati → Rischio".

### 2.5 Mercati — `/markets`

- **A cosa serve**: offre una vista rapida sui mercati collegata al portafoglio: quanto ha fatto guadagnare o perdere il mercato oggi, in
  settimana, nel mese o nell'anno, e come vanno gli asset posseduti.
- **Cosa mostra** (`features/markets/pages/markets-page/*`, dati in `data/markets.mock.ts`):
  - "Effetto sul tuo portafoglio <periodo>": euro e percentuale (`PORTFOLIO_EFFECT`: oggi +28,40 € / +0,23%, mese +312 € / +2,56%,
    anno +1.280 € / +11,4%), con la nota "Calcolato sulle quantità inserite, non sui valori manuali";
  - stato del mercato, fisso: "Borse aperte · prezzi ritardati 15 min";
  - 3 riquadri degli indici (FTSE All-World, S&P 500, Bitcoin) con la variazione del giorno e una sparkline;
  - "I tuoi asset" con il selettore Oggi / Settimana / Mese / Anno: nome, ticker, prezzo e variazione del periodo (9 asset: VWCE, ISPY,
    GRID, SMH, UFO, BTC, ETH, SOL, LINK).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Lente | `/positions/search` (3.5): però è il flusso "registra un acquisto", non una ricerca di mercato |
| Riquadro indice | `/markets/:symbol` (vwce, spx, btc) |
| Riga asset | `/markets/:symbol` |
| Selettore periodo | cambia l'effetto sul portafoglio e le variazioni delle righe |

- **Logica e regole**: variazione per periodo letta da `asset.change[period]`; colore rosso se negativa. L'effetto sul portafoglio è
  fisso. Nel backend la definizione deve essere `Σ quantità_i × (P_i,ora − P_i,inizio periodo)`, solo per le posizioni con quantità e
  prezzo di mercato.

### 2.6 Mercato <asset> — `/markets/:symbol` (esempio `/markets/btc`)

- **A cosa serve**: mostra il dettaglio di prezzo di uno strumento, la posizione dell'utente su quello strumento e gli avvisi di prezzo.
- **Cosa mostra** (`features/markets/pages/market-detail-page/*`):
  - barra: "Bitcoin · BTC", stella (preferito), campanella (nuovo avviso);
  - prezzo (10.850 €), badge della variazione giornaliera (euro e percentuale), "medio 9.120" se la posizione esiste;
  - grafico dei prezzi con gli intervalli 1G / 1S / 1M (predefinito) / 3M / 1A / 5A, più una linea di riferimento sul prezzo medio di
    carico;
  - "La tua posizione": peso sul portafoglio, quantità, valore, P/L percentuale;
  - "Avvisi di prezzo": elenco con interruttore (Sotto X €, Sopra X €, Peso oltre X%), pulsante "Nuovo";
  - azioni in basso: "Aggiorna" (finto aggiornamento di 900 ms) e "Nuovo acquisto";
  - foglio "Nuovo avviso": condizione Sotto/Sopra, prezzo suggerito, validazione.
  - Se il simbolo non esiste: "Strumento non trovato" e un pulsante per tornare.
- **Azioni**

| Elemento | Effetto |
|---|---|
| Stella | alterna `favorite` (stato locale, **nessuna lista dei preferiti** altrove) |
| Campanella / "Nuovo" | apre il foglio, condizione "Sotto" e prezzo = `niceRound(prezzo × 0,9)` |
| Sotto / Sopra nel foglio | reimposta il prezzo suggerito a ×0,9 o ×1,15 |
| Crea avviso | aggiunge l'avviso attivo all'elenco locale, annuncia "Avviso creato" |
| Interruttore dell'avviso | attiva o disattiva (locale) |
| Intervallo del grafico | ricalcola la serie |
| Aggiorna | finto: dopo 900 ms annuncia "Prezzi aggiornati" senza cambiare alcun dato |
| Nuovo acquisto | `/positions/new` **senza** `?instrument=btc`: si apre su SWDA (lo fa invece la 3.4) |

- **Logica e regole** (`market-detail-page.ts`, `markets.mock.ts`)
  - Variazione giornaliera in euro: `dayDelta` se presente, altrimenti `prezzo − prezzo / (1 + pct/100)`.
  - Serie di prezzo: per BTC/1M è disegnata a mano (`monthSeries`). Altrimenti è un cammino pseudo-casuale deterministico da
    `prezzo / (1 + change/100)` al prezzo attuale (`priceSeries`), con volatilità 9% per le crypto e 3,5% per gli altri strumenti.
    **È finta**: il backend deve fornire serie storiche vere.
  - Posizione: `valore = quantità × prezzo`; `P/L % = (prezzo / prezzoMedio − 1) × 100` (lordo, senza commissioni);
    `peso = valore / PortfolioStore.totalValue × 100`.
  - Validazione del prezzo dell'avviso: si tolgono i punti, la virgola diventa punto, serve un numero finito > 0.
  - `niceRound`: arrotonda a 2 cifre significative (9.765 → 9.800; 76,3 → 76).
  - Gli avvisi vivono in un `linkedSignal`: si azzerano cambiando simbolo e non sono persistiti. Dal foglio si creano solo avvisi
    "below" o "above", mai "weight".

## Flusso dell'area

```mermaid
flowchart TD
  unlock["1.7 Sblocco PIN"] --> home["2.1 Home"]
  home -->|"chip conto"| switch["8.1 Cambia conto"]
  home -->|"campanella"| activity["7.3 Attività agente"]
  home -->|"Apri il piano / Segna / Salta"| monthly["4.4 Piano mensile"]
  home -->|"Modifica il piano"| targets["4.5 Target"]
  home -->|"Report del mattino"| morning["7.5 Report del mattino"]
  home -->|"Dettaglio / riga fuori target"| alloc["2.2 Dettaglio allocazione"]
  home -->|"Famiglia"| family["8.2 Patrimonio famiglia"]
  home -->|"Conto Ethan"| child["8.6 Conto figlio"]
  home -->|"Statistiche"| stats["2.3 Statistiche"]
  home -->|"Rischio"| risk["2.4 Rischio"]
  home -->|"Mercati"| markets["2.5 Mercati"]
  home -->|"Tasse"| taxes["5.4 Tasse e costi"]
  home -->|"FAB +"| newpos["3.6 Nuova posizione"]
  alloc -->|"altra categoria"| alloc
  alloc -->|"Modifica target"| targets
  alloc -->|"Ribilancia"| rebalance["4.6 Ribilancia"]
  alloc -->|"Tutte le posizioni"| positions["3.3 Posizioni"]
  risk -->|"regola crypto"| alloc
  markets -->|"lente"| search["3.5 Cerca strumento"]
  markets -->|"indice / asset"| detail["2.6 Mercato asset"]
  detail -->|"Nuovo acquisto"| newpos
  news["7.9 Notizie filtrate"] -->|"asset"| alloc
  news -->|"Bitcoin"| detail
```

## Modello dati

### Entità e valori usati dall'area

```ts
// Persistente (configurazione di sistema, modificabile solo dall'admin)
type CategoryId = 'liquidita' | 'etf-core' | 'tematici' | 'crypto' | 'trading';
interface AssetCategory { id: CategoryId; label: string; color: string; sortOrder: number; }

// Persistente (per conto): target del piano attivo, vedi area Piani (4.x)
interface PlanTarget { planId: string; categoryId: CategoryId; targetPct: number; } // la somma deve fare 100
interface PlanSettings { planId: string; driftTolerancePts: number; /* oggi 2, fisso nel codice */ }

// Calcolato (vista restituita da GET /accounts/:id/allocation)
interface CategoryAllocation {
  categoryId: CategoryId;
  value: number;            // Σ valore corrente delle posizioni della categoria
  actualPct: number;        // value / totalValue × 100
  targetPct: number;        // dal piano attivo
  driftPts: number;         // actualPct − targetPct
  targetValue: number;      // totalValue × targetPct / 100
  gapEur: number;           // value − targetValue
  outOfTarget: boolean;     // |driftPts| ≥ driftTolerancePts
  positions: number;        // numero di posizioni nella categoria
}

// Calcolato (vista di 2.2)
interface CategoryDetail {
  categoryId: CategoryId;
  positions: { holdingId: string; name: string; detail: string; value: number; weightPct: number }[]; // weight = value / categoria.value
  costs: { kind: 'stamp_duty' | 'withholding' | 'ter' | 'fees' | 'spread'; label: string; amount: number; impactPct: number }[];
  grossIncome12m: number;   // interessi, dividendi, plus/minus degli ultimi 12 mesi
  grossReturnPct: number;   // vedi incoerenze: deve essere coerente con grossIncome12m / valore medio
  net12m: number;           // grossIncome12m − Σ costs.amount
  netPct: number;           // net12m / value × 100
  suggestion?: AgentSuggestion; // generata dall'agente (area 7)
}

// Persistente (serie storica): snapshot giornaliero del conto, base di grafici e metriche
interface PortfolioSnapshot {
  accountId: string; date: string;           // una riga al giorno
  totalValue: number;                        // valore di chiusura
  netFlow: number;                           // versamenti − prelievi del giorno (flussi esterni)
  byCategory: Record<CategoryId, number>;
  twrIndex: number;                          // indice cumulato (base 100 al primo giorno)
}

// Persistente (per conto): profilo e regole di rischio
interface RiskProfile { accountId: string; from: number; to: number; label: string; } // es. 4–6 "Moderato"
interface RiskRule {
  id: string; accountId: string; title: string;
  metric: 'emergency_months' | 'category_pct' | 'single_asset_pct' | 'currency_pct';
  scope?: string;            // es. categoryId 'crypto'
  kind: 'min' | 'max'; limit: number; enabled: boolean;
}
interface StressScenario {    // configurazione di sistema, eventualmente personalizzabile
  id: string; title: string; detail: string;
  shocks: Partial<Record<'equity' | 'crypto' | 'bond' | 'cash' | 'usd', number>>; // es. { equity: -0.5, crypto: -0.8 }
  kind: 'loss' | 'runway';
}

// Persistente: dati di mercato (vedi anche documento 03)
interface Quote { instrumentId: string; ts: string; price: number; currency: string; source: string; delayMin: number; }
interface PriceAlert {
  id: string; userId: string; accountId: string; instrumentId: string;
  kind: 'below' | 'above' | 'weight'; threshold: number; note: string; enabled: boolean;
  createdAt: string; lastTriggeredAt?: string; rearmPolicy: 'once' | 'cross_back';
}
interface Favorite { userId: string; instrumentId: string; createdAt: string; }
```

### Formule

**Patrimonio e allocazione**

- `totalValue = Σ holding.currentValue` delle posizioni del conto. `currentValue` = `quantità × prezzo × cambio` per le posizioni
  quotate, il saldo per i conti, l'ultimo valore manuale per gli asset inseriti a mano.
- `actualPct_c = value_c / totalValue × 100`, con `value_c = Σ currentValue` delle posizioni della categoria `c`.
  **Ogni posizione deve avere una categoria**: oggi nessuna entità la porta (vedi lacune).
- `driftPts_c = actualPct_c − targetPct_c` (punti assoluti, non percentuale relativa).
- `outOfTarget_c = |driftPts_c| ≥ tolleranza` (oggi 2 punti, fissa in due file diversi).
- `targetValue_c = totalValue × targetPct_c / 100`; `gap_c = value_c − targetValue_c`. Il front-end arrotonda `targetValue` per difetto:
  il backend deve restituire importi esatti e lasciare l'arrotondamento alla UI.

**Aderenza al piano (0–100)**: nel codice è un numero fisso (94). Formula proposta, che riproduce il valore mock:
`aderenza = clamp(0, 100, round(100 − Σ_c |driftPts_c|))`. Con i dati attuali Σ|drift| = 0,5 + 2,4 + 0,8 + 2,3 + 0,2 = 6,2, quindi
aderenza 94. Il testo di 2.3 ("il punteggio scende quando la crypto sale") è compatibile. Variante da decidere: una media pesata tra
aderenza dell'allocazione e rispetto dei versamenti (per esempio 70% allocazione e 30% `versato_mese / piano_mese`), perché il nome
"aderenza al piano" suggerisce anche la disciplina dei versamenti.

**Metriche di rendimento (2.3)**: vanno calcolate sugli snapshot giornalieri, separando i flussi esterni (versamenti e prelievi) dal
rendimento.

- Rendimento di un sotto-periodo tra due flussi: `r_i = (V_fine − V_inizio − F) / (V_inizio + F)`, con il flusso `F` considerato a inizio
  giornata.
- **TWR** del periodo: `TWR = Π (1 + r_i) − 1`. Annualizzato (per periodi > 1 anno): `(1 + TWR)^(365/giorni) − 1`. Il mockup usa
  "Rendimento annuo · TWR" anche sul periodo 6M: va chiarito se si annualizza un periodo inferiore all'anno (sconsigliato).
- **CAGR dall'inizio**: `(twrIndex_fine / twrIndex_inizio)^(1/anni) − 1`.
- **Guadagno in euro** del periodo: `V_fine − V_inizio − Σ flussi netti del periodo`.
- **Percentuale nell'hero**: oggi è ambigua (vedi incoerenze). Proposta: mostrare il TWR del periodo, oppure il rendimento "money
  weighted" (`guadagno / capitale medio investito`), dichiarando quale dei due.
- **Volatilità annualizzata**: deviazione standard dei rendimenti giornalieri `r_d` (dall'indice TWR) × √252. Con rendimenti mensili,
  × √12.
- **Max drawdown**: `min_t (twrIndex_t / max_{s≤t} twrIndex_s − 1)`, calcolato sull'indice TWR, non sul valore grezzo, altrimenti i
  versamenti mascherano le perdite. La data è quella del minimo. "Recuperato in N giorni" conta i giorni dal minimo al ritorno sul
  massimo precedente.
- **Sharpe**: `(rendimento annuo − tasso privo di rischio) / volatilità annua`. Il tasso privo di rischio va configurato (per esempio
  €STR medio del periodo).
- **Mesi positivi**: mesi con `r_mese > 0` / mesi totali; mese migliore e peggiore = massimo e minimo di `r_mese`.
- **Rendimenti mensili** (mappa di calore): `r_mese` dall'indice TWR.
- **Versamenti mensili**: `Σ flussi esterni positivi` del mese verso il conto, contro l'importo del piano. "Media" = media dei 12 mesi.
- **Tasso di risparmio**: `versamenti / reddito netto` del periodo. Richiede il reddito (area Budget 5.1): da collegare.
- **Dal lordo al netto**: `guadagno lordo − TER pro rata − commissioni − bollo e Tobin − imposte realizzate = guadagno netto`.
  "Quota mangiata" = `costi / lordo`; "punti all'anno" = `costi / valore medio`.
- **Contributo per categoria**: `Σ` del guadagno in euro (al netto dei flussi) delle posizioni della categoria. La somma deve fare il
  guadagno totale del periodo.

**Rischio (2.4)**

- **Punteggio 0–10**: la spiegazione dice "pesi, volatilità storica, concentrazione". Proposta riproducibile:
  `score = min(10, 10 × σ_portafoglio / σ_rif + penalità_concentrazione)`, con `σ_rif` = 25% annuo e
  `penalità = max(0, HHI − 0,25) × 4`, dove HHI è la somma dei quadrati dei pesi per strumento. Con σ = 12,4% si ottiene circa 5. La
  formula va validata, documentata all'utente e congelata, perché un punteggio di rischio mostrato a un risparmiatore va spiegato.
- **Regole**: `current` si ricava da metriche calcolate. `emergency_months = liquidità disponibile / spese mensili medie` (le spese
  vengono dal Budget, 5.1); `category_pct = actualPct_c`; `single_asset_pct = max_i peso dello strumento i`;
  `currency_pct` = esposizione valutaria con scomposizione degli ETF (look-through).
- **Esposizioni**: per asset class (azioni, obbligazioni, liquidità, crypto) e per valuta. "Dollaro USA 38%" richiede la composizione
  per valuta dei sottostanti degli ETF (dati del fornitore), non solo la valuta di quotazione.
- **Stress test**: `perdita = Σ_classe shock_classe × esposizione_classe_in_euro`. "Perdi il lavoro" restituisce i mesi di copertura
  (`emergency_months`). La nota sugli obiettivi richiede di sapere quali posizioni finanziano quali obiettivi (area 6).

**Mercati (2.5–2.6)**

- Variazione del periodo: `(P_ora / P_inizio periodo − 1) × 100`.
- Effetto sul portafoglio: `Σ q_i × (P_i,ora − P_i,inizio) × cambio`; la percentuale è sul valore di inizio periodo delle stesse
  posizioni. Escluse le posizioni a valore manuale (come dice la nota della schermata).
- P/L della posizione: `(P / prezzoMedio − 1) × 100`. Meglio esporre anche il P/L in euro e la versione al netto delle commissioni.
- Peso: `valore posizione / totalValue × 100`.
- Avviso: scatta quando `kind = 'below'` e `P ≤ soglia`, quando `kind = 'above'` e `P ≥ soglia`, quando `kind = 'weight'` e
  `peso ≥ soglia`. Va definita la politica di riarmo (una volta sola, oppure si riattiva dopo che il prezzo è tornato oltre la soglia).

### Persistente, calcolato, configurazione

| Dato | Natura |
|---|---|
| Categorie, colori, scenari di stress | configurazione |
| Target per categoria, tolleranza | persistente (piano, area 4) |
| Profilo di rischio, regole | persistente (per conto) |
| Posizioni, transazioni, quotazioni, avvisi, preferiti | persistente |
| Snapshot giornalieri | persistente (prodotti da un job) |
| Allocazione, scostamento, aderenza, TWR, volatilità, drawdown, punteggio di rischio, esposizioni, stress test, effetto sul portafoglio | calcolato (eventualmente in cache sullo snapshot) |
| "Nascondi importi" | preferenza utente o dispositivo (oggi in `HouseholdStore`) |

## API backend necessarie

Tutte le rotte sono sotto autenticazione. `:accountId` deve appartenere al nucleo dell'utente, con permesso almeno di lettura
(proprietario, co-titolare, tutore, sola lettura: vedi area 8). Gli importi sono decimali in euro. Le date sono in ISO 8601.

| Metodo e path | Scopo | Risposta sintetica |
|---|---|---|
| `GET /accounts/:accountId/summary` | Hero di Home | `{ totalValue, monthDelta: { amount, pct, includesFlows: false }, adherence, history: [{ date, value }] (12 mesi), updatedAt }` |
| `GET /accounts/:accountId/allocation` | Ciambella, righe fuori target, chip | `{ totalValue, tolerancePts, categories: CategoryAllocation[] }` |
| `GET /accounts/:accountId/allocation/:categoryId` | 2.2 | `CategoryDetail` |
| `GET /accounts/:accountId/home` | facoltativo, aggregato per ridurre le chiamate | `{ summary, allocation, planSummary, morningReport, accounts, suggestions }` |
| `GET /accounts/:accountId/stats?period=1m\|6m\|1y\|all` | Hero e KPI di 2.3 | `{ gain, returnPct, returnMethod: 'twr'\|'mwr', paidIn, series: { date, value, paid }[], twr, twrAnnualized?, volatility, maxDrawdown: { pct, date, recoveredDays? }, savingsRate? }` |
| `GET /accounts/:accountId/stats/overview` | sezioni fisse di 2.3 | `{ sharpe, maxDrawdown, cagr, positiveMonths: { count, total }, bestMonth, worstMonth, deposits12m: [{ month, amount, planned }], grossToNet: {...}, income: { dividends, interest }, contributions: [{ categoryId, amount }] }` |
| `GET /accounts/:accountId/stats/monthly-returns?year=2025` | mappa di calore | `[{ month, returnPct }]` |
| `GET /accounts/:accountId/risk` | 2.4 | `{ score, max: 10, level, profile, summary, rules: [{ ...RiskRule, current, ok }], exposure: [{ key, label, pct }], scenarios: [{ id, title, detail, loss?, outcome? }] }` |
| `PUT /accounts/:accountId/risk/profile` | cambiare il profilo (manca nella UI) | `RiskProfile` |
| `POST/PATCH/DELETE /accounts/:accountId/risk/rules[/:id]` | gestione delle regole (manca nella UI) | `RiskRule` |
| `GET /markets/overview?period=today\|week\|month\|year&accountId=` | 2.5 | `{ portfolioEffect: { amount, pct }, marketStatus: { open, delayMin }, indices: [{ symbol, label, changePct, spark[] }], assets: [{ instrumentId, symbol, name, ticker, price, currency, changePct }] }` |
| `GET /instruments/:symbol/quote` | prezzo e variazione del giorno | `Quote & { dayChange, dayChangePct }` |
| `GET /instruments/:symbol/history?range=1d\|1w\|1m\|3m\|1y\|5y` | grafico | `[{ ts, price }]` |
| `GET /accounts/:accountId/instruments/:symbol/position` | card "La tua posizione" | `{ quantity, avgPrice, value, plPct, plEur, weightPct }` (aggregata su tutte le piattaforme) |
| `GET /instruments/:symbol/alerts` | avvisi dell'utente sullo strumento | `PriceAlert[]` |
| `POST /instruments/:symbol/alerts` | crea | body `{ accountId, kind, threshold, note? }` |
| `PATCH /alerts/:id` / `DELETE /alerts/:id` | attiva, disattiva, modifica, elimina (oggi manca l'eliminazione) | `PriceAlert` |
| `PUT /me/favorites/:instrumentId` / `DELETE ...` / `GET /me/favorites` | stella e lista dei preferiti | `Favorite[]` |
| `POST /suggestions/:id/apply` / `POST /suggestions/:id/dismiss` | banner dell'agente (Applica pausa, Aggiungi al piano, Ignora) | `{ status, effect }`: deve creare una modifica tracciata del piano (area 4/7) |
| `PATCH /me/preferences` | `hideAmounts` | `{ hideAmounts: boolean }` |

Job ed eventi asincroni:

- **Ingestione dei prezzi**: job periodico, per esempio ogni 1–5 minuti in orario di borsa e continuo per le crypto, da un fornitore di
  dati con licenza. Salva le `Quote` e le barre storiche, e produce l'evento `quote.updated`.
- **Valutazione degli avvisi**: consumatore di `quote.updated` (e di `portfolio.revalued` per gli avvisi sul peso). Scrive
  `lastTriggeredAt` e invia la notifica push o in-app. Va integrato con le "sveglie" dell'agente (7.10) per non avere due motori di
  notifica.
- **Snapshot giornaliero** (dopo la chiusura dei mercati europei e alle 00:00 UTC per le crypto): rivaluta tutte le posizioni, registra
  `PortfolioSnapshot` e aggiorna l'indice TWR. Da qui derivano storico, statistiche e rischio. Le metriche pesanti (volatilità, Sharpe,
  drawdown) si possono precalcolare in questo job.
- **Ricalcolo dell'allocazione e dei suggerimenti**: dopo ogni sincronizzazione o import (documento 03), produce l'evento
  `allocation.changed`, che l'agente usa per generare i banner.

## Incoerenze, lacune e domande aperte

**Numeri che non tornano**

- **Due "universi" di portafoglio.** La 2.1 e la 2.2 (`PortfolioStore`, `CATEGORY_DETAILS`) descrivono posizioni su Illimity, Fineco,
  Binance e Revolut (azioni), con VWCE a 4.280 €, crypto a 736 € e liquidità a 4.630 €. La 3.3/3.4 (`positions.mock.ts`) descrive Kraken,
  Trade Republic e Revolut, con VWCE a 5.192 €, crypto a 786,40 € e liquidità a 4.680 €. Anche la 2.5/2.6 (`markets.mock.ts`) ha
  quantità proprie: VWCE 30 quote contro 61,2; SOL 0,35 contro 0,45; LINK 3,2 contro 2,8; ETH con prezzo medio 2.980 contro 3.057.
  Infine il Rischio (2.4) usa per lo più i numeri della 3.3 (crypto 786,4 / 12.480 = 6,3%, liquidità 37,5%, FTSE All-World
  5.192 / 12.480 = 41,6%). Proposta: un solo modello di posizioni da cui derivano tutte le viste. È il requisito numero uno del backend.
- **Totale del patrimonio**: 12.480,35 € (Home, 2.6) contro 12.522,70 € (3.3, 3.4). Inoltre la somma delle categorie della 2.1 fa
  12.231 €, cioè 249 € in meno del totale, e sia i pesi sia i target sommano al **98%**, non al 100%. I target di un piano devono
  sommare a 100 (validazione lato server).
- **Variazione del mese**: Home mostra +312 €, ma lo storico dei 12 mesi va da 11.980 a 12.480 (+500 €). In 2.3/1M il guadagno di 312 €
  convive con 1.000 € versati e un valore salito di 312 € in tutto, quindi il guadagno vero sarebbe negativo (circa −688 €). Va
  stabilito se la variazione del mese include i versamenti (proposta: due numeri distinti, "variazione" e "di cui rendimento").
- **Percentuale dell'hero di 2.3 calcolata in due modi**: 1M (2,6%) e 6M (6,3%) sembrano `guadagno / valore iniziale`; 1A (11,4% =
  1.280 / 11.200) e Tutto (20,7% = 2.140 / 10.340) sono `guadagno / versato`. Accanto c'è un TWR diverso (+9,8% a 1A). Due rendimenti
  diversi sulla stessa schermata, senza etichetta, confondono l'utente.
- **Versato impossibile**: in 1A risultano versati 11.200 € in 12 mesi, ma il valore passa solo da 10.130 a 12.480. Nel periodo
  "Tutto" il versato totale è 10.340 €, cioè **meno** di quanto versato nel solo ultimo anno. Anche il 6M (5.600 € versati, valore
  +890 €) non torna.
- **Versamenti**: le barre sommano 11.100 € (media 925 €), ma il testo dice "media € 933" e l'hero 11.200 €. Dicembre risulta a
  1.000 €, mentre la Plan Card di Home dice 890 € su 1.000.
- **Drawdown**: la serie 1A contiene un calo da 11.400 a 9.941 (−12,8%), più ampio sia del drawdown dichiarato a 1A (−8,1%) sia di
  quello "di sempre" (−11,2%) e del "mese peggiore" (−5,1%). "Mesi positivi 23 su 34", ma da marzo 2022 a dicembre 2026 i mesi sono
  circa 57.
- **Contributi e rendimenti per categoria**: in 2.3 la crypto contribuisce +210 € e il trading −37 €; in 2.2 la crypto ha reddito lordo
  −39,74 € (−5,4%) e il trading −21 €. L'ETF core vale +820 € contro +416,5 €.
- **Rendimento della liquidità**: 2.2 dice "lordo 2,9%/anno", ma `grossIncome / valore` = 97 / 4.630 = 2,1%; la 2.3 dice "3,1% medio";
  i conti sono al 3,25% (Illimity) e al 2,25% (Revolut).
- **"Dividendi e cedole € 214"**: gli ETF posseduti sono tutti ad accumulazione (VWCE, CSPX, SWDA…) e non ci sono obbligazioni. Da dove
  vengono i dividendi?
- **Rischio contro allocazione**: crypto 6,3% e tematici 12,8% nel Rischio, contro 5,9% e 12,4% in Home. Azioni 60,4%, ma ETF core,
  tematici e trading in Home sommano al 55%. Le perdite degli stress test implicano una base azionaria di circa 5.030 € (1.508 / 0,3),
  incompatibile con il 60,4% di 12.480 (circa 7.540 €, perdita del 30% circa 2.260 €).
- **Fondo emergenza 6,2 mesi**: con 4.680 € di liquidità implica spese di circa 755 €/mese, mentre il conto Revolut (3.4) indica uscite
  del mese per 1.412 €, cioè circa 3,3 mesi di copertura. La regola risulterebbe violata.
- **Prezzi di mercato irrealistici e incoerenti**: BTC a 10.850 € (2.5, 3.4), ma in 2.2 "0,0045 BTC" vale 412 €, cioè circa 91.500 €/BTC.
  VWCE vale 84,82 € (2.5), 84,84 € (3.4) e 131,08 € (catalogo 3.5). Il riquadro "FTSE All-World" porta a VWCE ma mostra +0,42%, mentre
  la riga di VWCE mostra +0,58%. L'S&P 500 è un indice in punti, ma è mostrato con "€".
- **"Effetto sul tuo portafoglio" anno** = 1.280 € / 11,4%: sono gli stessi numeri dell'hero di 2.3 (guadagno su versato), non l'effetto
  dei prezzi sulle quantità.

**Flussi rotti o azioni senza effetto**

- "Applica pausa" in Home e "Applica pausa" / "Aggiungi al piano" in 2.2 cambiano solo l'aspetto del pulsante: non c'è un'entità
  "pausa" né una modifica del piano. Serve un'API dei suggerimenti con effetto tracciato e reversibile.
- Plan Card: "Segna voci come fatte" e "Salta questo mese" aprono solo 4.4.
- "Dettaglio" dell'allocazione apre sempre la Liquidità, anche quando le categorie fuori target sono ETF core e Crypto.
- La campanella apre l'attività dell'agente: manca un centro notifiche (dove arrivano gli avvisi di prezzo?).
- FAB di Home e "Nuovo acquisto" in 2.6 aprono la 3.6 senza strumento (si apre su SWDA). Da 2.6 bisognerebbe passare
  `?instrument=btc`.
- La lente di 2.5 apre il flusso "Cosa hai comprato?" (registrazione di un acquisto), non una ricerca di mercato.
- In 2.2 le posizioni non aprono la 3.4, e le statistiche non portano a 5.5 (costi) né a 4.4 (aderenza).
- Rischio: non si possono modificare regole, profilo o scenari. Il profilo "4–6" non viene scelto in nessuna schermata della mia area
  (forse in 1.2 o 4.x: da verificare).
- Avvisi: non si possono eliminare né modificare, e non si possono creare avvisi sul peso. Non sono persistiti e si azzerano cambiando
  simbolo.
- La stella dei preferiti non ha una lista in nessuna schermata.
- "Aggiorna" in 2.6 e la scritta "Borse aperte" sono simulati. Un indicatore "aperto" fisso è fuorviante nel weekend e per le crypto
  (mercato sempre aperto).

**Concetti ambigui**

- Tre nozioni diverse di "fuori target": ±2 punti per categoria (2.1/2.2), `max(15% del target, 0,2 pt)` per posizione (3.4), regole di
  rischio con limiti propri (crypto ≤ 5% contro target crypto 3,6%). Va deciso quale guida l'agente e l'aderenza.
- "Aderenza" e "punteggio di rischio" non hanno formula. Proposte sopra: vanno decise e mostrate all'utente con la spiegazione.
- Il patrimonio è "per conto" (Personale), ma la scheda "Famiglia € 29.840" è la somma di Personale, Cointestato, Ethan e Mamma ed
  **esclude Carol** (1.240 €), senza spiegazione. Il dettaglio del conto Personale ("Fineco · Binance · Illimity") contraddice le
  piattaforme della 3.3.
- Il "Tasso di risparmio" richiede il reddito: non è chiaro da dove arrivi (Budget 5.1 o PSD2).

**Rischi (privacy, sicurezza, regolamentari)**

- "Nascondi importi" vale solo per Home e Famiglia: 2.2, 2.3, 2.5, 2.6 e 3.x mostrano gli importi in chiaro. Deve essere una preferenza
  globale applicata ovunque (ed eventualmente anche agli screenshot dell'app nel selettore delle app recenti).
- Suggerimenti come "Versa 299 € in VWCE" o "pausa sugli acquisti di crypto", e regole come "Valuta presa di profitto" sugli avvisi,
  sono raccomandazioni personalizzate su strumenti finanziari. In UE ricadono potenzialmente nella **consulenza in materia di
  investimenti (MiFID II)**, che richiede autorizzazione, profilazione di adeguatezza e conservazione delle evidenze. Serve una scelta
  di prodotto: limitarsi all'esecuzione meccanica di regole decise dall'utente (ribilanciamento verso target scelti da lui), oppure
  operare tramite un soggetto autorizzato. In ogni caso servono avvertenze chiare e un registro di ogni suggerimento mostrato e
  applicato.
- I dati di mercato (indici, ETF, prezzi ritardati di 15 minuti) richiedono licenze di ridistribuzione. La dicitura del ritardo deve
  corrispondere a quella reale per ogni borsa.
- Metriche come rendimento e Sharpe mostrate a un risparmiatore devono essere calcolate in modo dichiarato (TWR o MWR, lordo o netto) per
  non risultare fuorvianti.
