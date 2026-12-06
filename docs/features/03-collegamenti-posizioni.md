# Collegamenti e posizioni (3.1–3.7)

## Scopo

Questa area alimenta tutta l'app. Patrimonio, allocazione, statistiche, rischio e suggerimenti dell'agente dipendono da **quali posizioni
possiede l'utente, dove, in che quantità e a che prezzo le ha comprate**. Le posizioni arrivano da quattro canali:

1. **Collegamento automatico**: chiave API in sola lettura (exchange crypto, Interactive Brokers con Flex Query), open banking PSD2
   (banche), indirizzo pubblico (cold wallet).
2. **Import di file**: CSV dei broker (Trade Republic, Scalable, Directa, DEGIRO).
3. **Import da screenshot letto dall'AI**, con revisione riga per riga e livello di confidenza.
4. **Inserimento manuale**: nuova operazione (acquisto, vendita, PAC, regalo) oppure aggiornamento del valore.

Per chi: chi ha soldi sparsi su più piattaforme (broker, exchange, banche) e vuole una vista unica senza dare all'app il potere di
muovere denaro. Il messaggio di fiducia ricorre in tutta l'area: "la chiave non può muovere soldi", "indirizzo pubblico, niente
chiavi", "elaborato sul dispositivo, poi eliminato".

Fonti: `src/app/features/positions/**` (pagine, `data/*.mock.ts`, `components/`). La 3.6 e la 3.5 sono raggiungibili anche da Home
(2.1), da Mercati (2.5/2.6) e dal costruttore del piano (4.2).

## Schermate

### 3.1 Collegamenti — `/connections`

- **A cosa serve**: mostra lo stato di salute di ogni fonte dati: cosa può fare la chiave, quando scade il consenso, quanto sono vecchi
  i dati.
- **Cosa mostra** (`pages/connections-page/*`, dati in `data/connections.mock.ts`), titolo "Collegamenti · 3 piattaforme collegate":
  - **Kraken** "Chiave API · sola lettura", badge "4 min fa" (ultima sincronizzazione). Permessi: Vedere saldi e storico (sì), Fare
    ordini (no), Prelevare fondi (no). Riquadro "Verificato: la chiave non può muovere soldi".
  - **Revolut** "Open banking · PSD2": "Consenso scade tra 23 giorni", contatore 157/180 giorni e barra ondulata (arancione se mancano
    30 giorni o meno). Pulsante "Rinnova", che dopo il rinnovo diventa il badge "Rinnovato".
  - **Trade Republic** "Import manuale" (card arancione): "Ultimo import 34 giorni fa · dati non aggiornati", pulsante "Importa".
  - Riga "Altre piattaforme · Inserimento manuale o screenshot letto dall'agente" e pulsante flottante "Collega".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Rinnova (Revolut) | `consentElapsed = 0` in locale. **Nessun flusso PSD2 reale** (redirect alla banca, autenticazione forte) |
| Importa (Trade Republic) | `/positions/import` (3.7). Ma la 3.7 mostra uno **screenshot di Kraken**, non un CSV di Trade Republic |
| Altre piattaforme / FAB Collega | `/connections/new` (3.2) |
| Card Kraken | nessuna azione: non si può revocare, ruotare la chiave o forzare la sincronizzazione |

- **Logica e regole** (`connections-page.ts`)
  - `consentLeft = consentDays (180) − consentElapsed (157) = 23`. Soglia di avviso a 30 giorni.
  - Sottotitolo "3 piattaforme collegate" fisso. Le tre card sono scritte una per una, non generate da una lista.
  - Ingressi alla schermata: 3.2 (righe "Collegati" e tutte le altre), report dell'agente 7.5 ("Aggiorna Trade Republic: dati fermi da
    34 giorni" → `/connections`). **Dalla 3.3 Posizioni non c'è un collegamento** alla 3.1.

### 3.2 Scegli piattaforma — `/connections/new`

- **A cosa serve**: catalogo degli istituti da cui importare. Titolo "Da dove arrivano? · Oltre 400 istituti integrati".
- **Cosa mostra** (`pages/platform-picker-page/*`, dati in `data/platforms.mock.ts`):
  - barra di ricerca (cerca su nome e dettaglio) e chip Tutti / Broker / Banche / Exchange / Wallet;
  - "Collegati (3)": Kraken (Exchange · API sola lettura), Revolut (Banca · PSD2), Trade Republic (Broker · import CSV), badge "Attivo";
  - sezioni Broker (Scalable "Import automatico · CSV", Directa "Import CSV", Fineco "Open banking + titoli", Interactive Brokers
    "Flex Query API", DEGIRO "Import CSV"), Exchange e wallet (Binance e Coinbase "API sola lettura", Ledger "Indirizzo pubblico,
    niente chiavi"), Banche e previdenza (Intesa "Conto, carte · PSD2", N26 "PSD2", Fondo pensione "Inserimento periodico");
  - stato vuoto "Nessun istituto trovato per …";
  - card "Non trovi la tua? Aggiungila a mano: nome, tipo, valuta".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Ricerca / chip | filtrano (`kinds` del filtro + testo su `name + detail`) |
| Riga "Collegati" | `/connections` |
| Qualsiasi istituto non collegato | `/connections` (3.1). **Manca la procedura di collegamento**: inserimento della chiave API, redirect PSD2, caricamento CSV, inserimento dell'indirizzo |
| "Non trovi la tua?" | `/positions/new` (3.6): un modulo di **posizione**, non di piattaforma (nome, tipo, valuta non ci sono) |

- **Logica e regole**: il filtro "Banche" include anche `pension`; "Exchange" e "Wallet" sono separati nei chip ma uniti nella sezione
  "Exchange e wallet". I collegati vengono tolti dalle sezioni.

### 3.3 Posizioni — `/positions`

- **A cosa serve**: elenco di tutte le posizioni del conto, raggruppate per piattaforma. È la scheda "Posizioni" della barra in basso.
- **Cosa mostra** (`pages/positions-page/*`, dati in `data/positions.mock.ts`):
  - barra: "Posizioni · Aggiornato 2 giorni fa", lente, pulsante di sincronizzazione;
  - hero "Totale su 3 piattaforme € 12.522,70" con una barra impilata per piattaforma (ordinata per valore) e la legenda;
  - chip Tutte / Kraken / Trade Republic / Revolut;
  - gruppi con avatar, nome e totale della piattaforma (`PLATFORM_TOTALS`); righe con il glifo, il nome, il supporto ("0,0495 BTC ·
    Wallet Layer 1") e il valore;
  - FAB "Aggiungi".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Lente | `/positions/search` (3.5) |
| Sincronizza | finto: "Aggiornamento in corso…" e, dopo 900 ms, "Aggiornato ora" (nessun dato cambia) |
| Chip piattaforma | filtra i gruppi |
| Riga | `/positions/:id` (3.4) |
| FAB Aggiungi | `/positions/new` (3.6, senza strumento) |

- **Logica e regole**: il totale e i totali per piattaforma sono **costanti**, non somme. Kraken torna (537,08 + 149,80 + 62,10 + 37,42 =
  786,40); Trade Republic no (le righe fanno 5.978,20, l'intestazione 7.116,20); Revolut nemmeno (righe 4.680, intestazione 4.620,10).
  Il totale generale è la somma delle intestazioni. Non c'è raggruppamento per categoria né un collegamento a 3.1.

### 3.4 Dettaglio posizione — `/positions/:id` (esempio `/positions/btc-kraken`)

- **A cosa serve**: mostra come va una singola posizione, quanto pesa rispetto al suo target, e lo storico delle operazioni. Permette di
  aggiornare a mano il valore e di aggiungere un acquisto.
- **Cosa mostra** (`pages/position-detail-page/*`):
  - hero: riga descrittiva ("0,0495 BTC · Wallet Layer 1 · Kraken"), valore, badge del guadagno "± € X · ± Y%" e periodo ("dal primo
    acquisto", "nell'ultimo anno", "negli ultimi 3 mesi"), grafico Valore contro Versato (per i conti solo "Saldo"), intervalli 3M / 1A /
    Tutto (predefinito);
  - due metriche: per i titoli "Prezzo medio" e "Prezzo attuale"; per i conti "Entrate e uscite del mese" oppure "Tasso lordo e
    interessi maturati";
  - card del peso: anello con il peso sul portafoglio, "Peso attuale sopra / sotto / in linea con il target", "Target X% · aggiornato
    2 giorni fa";
  - "Storico inserimenti": eventi con icona, titolo, dettaglio e importo ("—" se senza importo);
  - azioni in basso "Aggiorna valore" e "Nuovo acquisto" (per i conti "Nuovo movimento");
  - foglio "Aggiorna valore": "Inserisci il valore che vedi oggi su <piattaforma>: lo storico terrà traccia della modifica";
  - id sconosciuto: "Posizione non trovata · Potrebbe essere stata eliminata o spostata".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Matita / "Aggiorna valore" | apre il foglio precompilato con il valore attuale |
| Salva (foglio) | `value = v`; aggiunge in testa l'evento `{ kind: 'update', title: 'Valore aggiornato', detail: 'oggi · manuale', amount: v }`; l'ultimo punto del grafico segue il nuovo valore. Solo in locale |
| Intervallo | cambia la serie e il calcolo del guadagno |
| Menu → Sposta su un altro conto / Esporta storico / Elimina posizione | **no-op**: il menu non ha un gestore `itemSelect` |
| "Nuovo acquisto" / "Nuovo movimento" | `/positions/new?instrument=<instrumentId>`. Per LINK, ISPY, GRID e i conti Revolut `instrumentId` manca: si apre su SWDA. "Nuovo movimento" su un conto corrente apre comunque un modulo titoli |

- **Logica e regole** (`position-detail-page.ts`)
  - **Guadagno**:
    - conto liquidità: `V_fine − V_inizio` della serie, in percentuale su `V_inizio`. Nota: include versamenti e spese, quindi non è un
      guadagno. Il commento del modello dice "no gain chip" per i conti, ma il badge viene mostrato comunque;
    - titolo, intervallo "Tutto": `value − invested`, in percentuale su `invested`;
    - titolo, 3M/1A: `(V_fine − Versato_fine) − (V_inizio − Versato_inizio)`, in percentuale su `V_inizio`.
  - **Peso contro target**: `pct = value / PORTFOLIO_TOTAL (12.522,70) × 100`; `tolleranza = max(target × 0,15, 0,2)` punti; stato
    `above` se `pct > target + tolleranza`, `below` se `pct < target − tolleranza`, altrimenti `ok`. Scala dell'anello:
    `max(target × 3, pct)`. Esempio BTC: 537,08 / 12.522,70 = 4,3% contro un target del 2%: "sopra il target".
  - **Validazione del valore**: `parseItNumber` (`data/parse-number.ts`) accetta "1.308,74", "12,5" e "12.5"; il valore deve essere un
    numero ≥ 0.
  - **Tipi di evento** (`PositionEventKind`): `buy`, `sell`, `update`, `move`, `interest`, `deposit`, `withdraw`.

### 3.5 Cerca strumento — `/positions/search`

- **A cosa serve**: è il passo "Cosa hai comprato?". Cerca uno strumento nel catalogo per ISIN, ticker o nome, con filtri per tipo e
  per caratteristiche degli ETF.
- **Cosa mostra** (`pages/instrument-search-page/*`, dati in `data/instruments.mock.ts`):
  - campo di ricerca con il fuoco automatico, precompilato con "msci world";
  - chip del tipo (Tutti, ETF selezionato, ETC/ETP, Azioni, Crypto, Obbligazioni, Altro);
  - chip multipli delle caratteristiche ETF (Accumulo, UCITS e "TER < 0,25%" selezionati; Distribuzione);
  - risultati per sezione, con il conteggio sulla prima: nome, "ISIN · ticker · Acc/Dist" (oppure la valuta), prezzo, TER (verde se
    ≤ 0,25% con il filtro attivo, arancione altrimenti);
  - stato vuoto con il link "aggiungilo a mano" verso `/positions/new`;
  - "Sapevi che esistono anche": riquadri Crypto, Obbligazioni, ETP, Altro.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Risultato | `/positions/new?instrument=<id>` |
| Riquadro categoria | imposta il tipo e svuota la ricerca |
| "aggiungilo a mano" | `/positions/new` (si apre su SWDA, non su un modulo libero) |

- **Logica e regole**: tutte le parole della ricerca devono comparire in `name + isin + ticker + keywords`. I filtri di politica
  (acc/dist, in OR tra loro) e UCITS si applicano **solo agli ETF**. **Il chip "TER < 0,25%" non filtra**: colora solo il TER. Con i
  filtri predefiniti compare quindi anche Amundi CW8 (TER 0,38%). "Altro" non ha strumenti e porta sempre a "Nessun risultato".
- Ingressi: 2.5 (lente), 3.3 (lente), 4.2 costruttore del piano ("Aggiungi ETF, indice…"). Da quest'ultimo, scegliere un risultato
  porta a **registrare un acquisto** invece di aggiungere lo strumento al piano.

### 3.6 Nuova posizione — `/positions/new?instrument=<id>`

- **A cosa serve**: registrare un'operazione su uno strumento, con una stima dei costi e delle tasse. L'intestazione dice "Passo 3 di 3".
- **Cosa mostra** (`pages/new-position-page/*`):
  - card dello strumento: nome, "Tipo · ISIN (o ticker) · Acc/Dist · valuta", nota dell'AI ("Riconosciuto automaticamente: …");
  - "Comprato su": venue scelta da un menu di 4 voci fisse (Scalable Capital, Trade Republic, Kraken, Revolut); predefinita Kraken per le
    crypto, Scalable per il resto;
  - tipo di operazione: Acquisto / Vendita / PAC / Regalo;
  - campi Quantità (predefinita "12,5"), Prezzo (prezzo di catalogo), Data (predefinita "03/12/26"), Commissioni ("0,99");
  - "Tasse e costi dell'operazione": imposta di bollo "0,20% annuo · stimata", tassazione delle plusvalenze (aliquota e "dal broker" o
    "in dichiarazione"), Tobin tax;
  - totale con etichetta variabile; pulsante "Salva posizione".
- **Azioni**

| Elemento | Effetto |
|---|---|
| X / indietro | `/positions` |
| "Comprato su" | menu delle venue |
| Salva posizione | se il modulo è valido, `router.navigate(['/positions'])`. **Non salva nulla** |

- **Logica e regole** (`new-position-page.ts`)
  - Validazione: quantità > 0, prezzo > 0, commissioni numeriche (anche **negative**: non c'è un controllo ≥ 0), data con la regex
    `gg/mm/aa(aa)` (non controlla che la data esista né che non sia futura).
  - `lordo = quantità × prezzo`.
  - `bollo = lordo × 0,002`: mostrato come stima annua, **non entra nel totale**.
  - Plusvalenze: obbligazioni "12,5% · titoli di Stato · dal broker"; crypto "33% · regime dichiarativo · in dichiarazione"; altrimenti
    "26% · regime amministrato · dal broker". Applicate a tutti senza distinzione: anche un broker estero (Trade Republic, Scalable,
    DEGIRO) può non essere sostituto d'imposta, e allora il regime è dichiarativo.
  - Tobin: solo azioni con ISIN che inizia per "IT": `lordo × 0,001`, zero per i regali; testo "Non applicata agli ETF" per gli ETF.
  - Totale: acquisto e PAC → `lordo + commissioni + Tobin` ("Totale investito"); vendita → `lordo − commissioni − Tobin` ("Totale
    incassato"); regalo → `lordo` ("Valore ricevuto", commissioni ignorate).
  - Il prezzo è mostrato con il suffisso "€" anche per gli strumenti in USD (NVDA, AAPL): manca la conversione di valuta.

### 3.7 Importa con AI — `/positions/import`

- **A cosa serve**: aggiornare le posizioni di una piattaforma leggendo uno screenshot dell'app del broker o dell'exchange. L'utente
  controlla le righe prima di salvare.
- **Cosa mostra** (`pages/ai-import-page/*`, dati in `data/ai-import.mock.ts`):
  - anteprima del file `kraken_portfolio.png`, badge "Kraken · 4 asset", "Elaborato sul dispositivo, poi eliminato";
  - "Controlla prima di salvare": per ogni riga un anello di confidenza (0–100), il nome, la quantità con la differenza rispetto a oggi
    ("0,0505 BTC · +0,0010 BTC", "· invariato"), il valore e una casella di inclusione. Sotto la soglia del 90% la riga è arancione
    ("2,8 LINK? · poco leggibile"), esclusa, e mostra la matita al posto della casella;
  - avviso "Chainlink non è chiaro nello screenshot: tocca la riga per correggere la quantità";
  - "Cosa cambia": totale della piattaforma "€ 786,40 → € X" con la differenza, "Data aggiornamento 1 nov → oggi";
  - azioni "Salva N posizioni" e "Importa un altro screenshot";
  - foglio "Correggi <asset>": quantità con il valore stimato.
- **Azioni**

| Elemento | Effetto |
|---|---|
| Casella | include o esclude la riga |
| Riga poco leggibile / matita | apre il foglio di correzione |
| Conferma (foglio) | `quantità = q`, `valore = (valore letto / quantità letta) × q`, `corrected = true`, `included = true` |
| Salva N posizioni | se almeno una riga è inclusa, vai a `/positions`. **Non salva nulla** |
| Importa un altro screenshot | apre il selettore di file `image/*`; scelto un file, **ripristina le stesse righe mock** |
| X | `/positions` |

- **Logica e regole** (`ai-import-page.ts`)
  - `CONFIDENCE_THRESHOLD = 90`: le righe sotto soglia partono escluse e non si possono includere senza correzione.
  - `nuovoTotale = totalePrecedente + Σ_righe incluse (valore − valorePrecedente)`. Con BTC incluso: 786,40 + 10,85 = 797,25.
  - Didascalia: differenza `quantità − quantitàPrecedente` con i decimali "come stampati" (`decimals`).
  - La correzione ricava il prezzo implicito dalla riga letta (valore / quantità), non dal prezzo di mercato.

## Flusso dell'area

```mermaid
flowchart TD
  home["2.1 Home"] -->|"FAB +"| newpos["3.6 Nuova posizione"]
  nav["Barra in basso: Posizioni"] --> positions["3.3 Posizioni"]
  positions -->|"riga"| detail["3.4 Dettaglio posizione"]
  positions -->|"lente"| search["3.5 Cerca strumento"]
  positions -->|"FAB Aggiungi"| newpos
  detail -->|"Nuovo acquisto ?instrument"| newpos
  detail -->|"Aggiorna valore (foglio)"| detail
  search -->|"risultato ?instrument"| newpos
  search -->|"aggiungilo a mano"| newpos
  newpos -->|"Salva posizione"| positions
  markets["2.5 Mercati"] -->|"lente"| search
  marketDetail["2.6 Mercato asset"] -->|"Nuovo acquisto"| newpos
  planBuilder["4.2 Nuovo piano"] -->|"Aggiungi ETF..."| search
  report["7.5 Report del mattino"] -->|"Aggiorna Trade Republic"| connections["3.1 Collegamenti"]
  connections -->|"Importa (TR)"| aiImport["3.7 Importa con AI"]
  connections -->|"Altre piattaforme / Collega"| picker["3.2 Scegli piattaforma"]
  picker -->|"qualsiasi istituto"| connections
  picker -->|"Non trovi la tua?"| newpos
  aiImport -->|"Salva N posizioni"| positions
```

Mancano: dalla 3.3 verso la 3.1 e la 3.7; un flusso di collegamento per ogni metodo (chiave API, PSD2, CSV, indirizzo pubblico); i passi
1 e 2 della 3.6 ("Passo 3 di 3").

## Modello dati

Proposta normalizzata, ricavata dai mock (`platforms.mock.ts`, `connections.mock.ts`, `positions.mock.ts`, `instruments.mock.ts`,
`ai-import.mock.ts`, `markets.mock.ts`).

```ts
// ───── Catalogo (configurazione di sistema) ─────
type PlatformKind = 'broker' | 'bank' | 'exchange' | 'wallet' | 'pension';
type IntegrationMethod = 'api_key' | 'psd2' | 'flex_query' | 'csv' | 'screenshot_ai' | 'public_address' | 'manual';
interface Platform {
  id: string; name: string; kind: PlatformKind;
  methods: IntegrationMethod[];         // es. Kraken ['api_key','screenshot_ai','manual'], Revolut ['psd2']
  logo: { initials: string; shape: string; tone: string };
  aggregatorRef?: string;               // id presso l'aggregatore PSD2, se usato
  csvParser?: string;                   // id del parser CSV (formato di Trade Republic, DEGIRO…)
}

type InstrumentType = 'etf' | 'etp' | 'stock' | 'crypto' | 'bond' | 'other' | 'cash';
interface Instrument {
  id: string; name: string; isin?: string; ticker: string; type: InstrumentType;
  policy?: 'acc' | 'dist'; ucits?: boolean; ter?: number;   // TER in %
  currency: string; domicile?: string; exchange?: string;
  keywords: string; defaultCategoryId?: CategoryId;         // mappatura verso la categoria del piano
  taxRegime?: 'standard_26' | 'govt_12_5' | 'crypto' | 'other';
  tobinApplicable?: boolean;
}

// ───── Dati di mercato (persistente, scritti da un job) ─────
interface Quote { instrumentId: string; ts: string; price: number; currency: string; source: string; delayMin: number; }
interface PriceBar { instrumentId: string; interval: '1m' | '1h' | '1d'; ts: string; open: number; high: number; low: number; close: number; }
interface FxRate { base: string; quote: string; ts: string; rate: number; }

// ───── Collegamenti (persistente, per conto) ─────
interface Connection {
  id: string; accountId: string; platformId: string; method: IntegrationMethod;
  status: 'active' | 'expiring' | 'expired' | 'stale' | 'error' | 'revoked';
  displayName: string;                  // "Chiave API · sola lettura"
  lastSyncAt?: string;                  // "4 min fa"
  lastImportAt?: string;                // Trade Republic: 34 giorni fa
  staleAfterDays: number;               // soglia "dati non aggiornati"
  // API
  credentialRef?: string;               // riferimento al segreto cifrato nel vault, mai la chiave in chiaro
  verifiedScopes?: { read: boolean; trade: boolean; withdraw: boolean; verifiedAt: string };
  // PSD2
  consentId?: string; consentGrantedAt?: string; consentExpiresAt?: string;  // 180 giorni
  // wallet
  publicAddresses?: string[];
  createdBy: string; createdAt: string;
}

// ───── Posizioni (persistente, per conto) ─────
interface Holding {
  id: string;                           // es. 'btc-kraken'
  accountId: string; connectionId?: string; platformId: string;
  instrumentId?: string;                // assente per conti e asset manuali
  name: string;                         // "Bitcoin", "Spese mensili"
  location?: string;                    // sotto-conto: "Wallet Layer 1", "Spot", "Staking", "Deposito", "PAC", "Salvadanaio"
  kind: 'security' | 'cash_account' | 'deposit_account' | 'manual_asset';
  categoryId: CategoryId;               // OBBLIGATORIO per l'allocazione (oggi manca)
  quantity?: number;                    // titoli e crypto
  valuationMode: 'market' | 'balance' | 'manual';
  manualValue?: number; manualValueAt?: string;
  balance?: number;                     // conti
  interestRate?: number;                // conti deposito (2,25%)
  targetPct?: number;                   // target della posizione sul portafoglio (vedi lacune)
  status: 'open' | 'closed';
}

// Calcolato per Holding
//   currentValue = valuationMode === 'market' ? quantity × lastPrice × fx
//                : valuationMode === 'balance' ? balance : manualValue
//   invested (versato) = Σ costo degli acquisti (prezzo × quantità + commissioni) − costo medio delle quote vendute
//   avgPrice = invested / quantity           (costo medio ponderato, regola italiana del regime amministrato)
//   unrealizedPl = currentValue − invested;  unrealizedPlPct = unrealizedPl / invested
//   weightPct = currentValue / Σ currentValue del conto × 100

// ───── Transazioni (persistente, append-only) ─────
type TxKind =
  | 'buy' | 'sell' | 'pac_buy' | 'gift_in' | 'gift_out'
  | 'transfer_internal'                 // "Spostato · Spot → Wallet L1" (move)
  | 'transfer_in' | 'transfer_out'      // tra piattaforme ("Sposta su un altro conto")
  | 'interest' | 'staking_reward' | 'dividend'
  | 'deposit' | 'withdraw'              // conti: stipendio, trasferimenti
  | 'fee' | 'tax'
  | 'valuation_update'                  // "Valore aggiornato · manuale"
  | 'balance_sync'                      // "Saldo aggiornato · PSD2"
  | 'reconciliation';                   // differenza di quantità emersa da un import
interface Transaction {
  id: string; holdingId: string; kind: TxKind;
  tradeDate: string; settledAt?: string;
  quantity?: number;                    // positiva o negativa secondo il tipo
  unitPrice?: number; currency: string; fxRate?: number;
  grossAmount?: number; fees?: number; taxes?: { tobin?: number; withholding?: number };
  amount: number | null;                // importo in euro mostrato nello storico; null per i movimenti senza denaro
  venuePlatformId?: string;
  recurringPlanId?: string;             // PAC
  source: 'manual' | 'api' | 'psd2' | 'csv' | 'ai_import' | 'system';
  importBatchId?: string; externalId?: string;   // deduplica sulle sincronizzazioni
  note?: string; createdBy: string; createdAt: string;
  supersedes?: string;                  // correzioni senza cancellare lo storico
}

// ───── PAC (persistente) ─────
interface RecurringInvestment {
  id: string; accountId: string; instrumentId: string; platformId: string;
  amount: number; frequency: 'monthly' | 'biweekly' | 'weekly'; dayOfMonth?: number;
  startDate: string; endDate?: string; active: boolean;
}

// ───── Import (persistente, con scadenza) ─────
interface ImportBatch {
  id: string; accountId: string; connectionId?: string; platformId: string;
  source: 'screenshot_ai' | 'csv';
  fileName: string; fileSha256: string; fileStoredUntil?: string;   // idealmente il file non si conserva
  status: 'uploaded' | 'parsed' | 'reviewing' | 'applied' | 'discarded' | 'failed';
  model?: string; processedOn: 'device' | 'server';
  previousTotal: number; createdBy: string; createdAt: string; appliedAt?: string;
}
interface ImportRow {
  id: string; batchId: string;
  rawName: string; unit: string; matchedInstrumentId?: string; matchedHoldingId?: string;
  quantity: number; value?: number; printedDecimals: number;
  previousQuantity?: number; previousValue?: number;
  confidence: number;                   // 0–100; sotto 90 la revisione è obbligatoria
  included: boolean; corrected: boolean; correctedQuantity?: number;
}
```

### Regole di dominio da rispettare

- **Il totale è sempre una somma**: totale della piattaforma = `Σ currentValue` delle sue posizioni; totale del conto = `Σ` delle
  piattaforme. Mai costanti separate (oggi tre totali diversi).
- **Ogni posizione ha una categoria** (`categoryId`), presa dallo strumento (`defaultCategoryId`) e sovrascrivibile dall'utente.
  Esempio: un conto corrente → `liquidita`; VWCE → `etf-core`; ISPY → `tematici`.
- **Lo storico è immutabile**: "Aggiorna valore" crea una transazione `valuation_update`, una correzione crea un nuovo record con
  `supersedes`. "Elimina posizione" chiude la posizione (`status = 'closed'`) e conserva le transazioni, utili per le tasse.
- **Effetto delle operazioni della 3.6**:

| Operazione | Quantità | Versato (costo) | Tasse e costi |
|---|---|---|---|
| Acquisto | `+q` | `+ (q × P + commissioni + Tobin)` | Tobin solo su azioni italiane, a carico dell'acquirente |
| PAC | `+q` | come l'acquisto, collegato a `RecurringInvestment` | commissioni del piano (spesso 0) |
| Vendita | `−q` (non oltre la quantità posseduta) | `− q × prezzoMedio`; plusvalenza realizzata = `q × (P − prezzoMedio) − commissioni` | 26% (12,5% sui titoli di Stato), da regime amministrato o dichiarativo. **La Tobin non si applica alla vendita** |
| Regalo ricevuto | `+q` | costo fiscale da definire (in Italia, per le donazioni, di norma si eredita il costo del donante): chiederlo all'utente | nessuna commissione |
| Aggiornamento manuale | invariata | invariato | nessuna. Cambia solo `manualValue` e, per le posizioni quotate, va chiarito se sospende la valutazione di mercato |

- **Valore manuale contro valore di mercato**: la 2.5 dice "Calcolato sulle quantità inserite, non sui valori manuali", ma la 3.4
  permette di aggiornare a mano il valore di una posizione quotata e sincronizzata via API (BTC su Kraken). Proposta: per le posizioni
  `market` l'aggiornamento manuale non è ammesso (si corregge la quantità); è ammesso per `manual_asset` e, in mancanza di
  sincronizzazione, per i conti.
- **Collegamenti**:
  - *API in sola lettura*: la chiave si salva cifrata (KMS o vault, cifratura per tenant) e non torna mai al client. Alla creazione
    il backend deve **verificare** che la chiave non abbia permessi di trading o prelievo, prima di mostrare "Verificato: la chiave non
    può muovere soldi". Se l'exchange non permette di leggere i permessi, la verifica va fatta in modo sicuro (per esempio con una
    chiamata di prova che deve fallire per mancanza di permessi, mai con un ordine reale). Se la verifica non è possibile, la scritta va
    cambiata. Va rifiutata una chiave con permessi in eccesso.
  - *PSD2 (open banking)*: il consenso per l'accesso ai conti dura **180 giorni**, poi va rinnovato con l'autenticazione forte del
    cliente presso la banca o l'aggregatore. Stati: `active` → `expiring` (≤ 30 giorni) → `expired`. Il rinnovo è un redirect, non
    un azzeramento del contatore.
  - *CSV*: parser per formato del broker, deduplica con `externalId` o hash della riga, anteprima prima dell'applicazione (stessa
    revisione della 3.7).
  - *Screenshot AI*: estrae righe `{nome, quantità, valore, confidenza}`, le abbina alle posizioni esistenti, genera differenze, le fa
    rivedere all'utente. All'applicazione, una differenza di quantità diventa una transazione `reconciliation` (prezzo ignoto, costo
    da chiedere) oppure un `buy` se l'utente conferma che si tratta di un acquisto.
  - *Indirizzo pubblico*: lettura dei saldi on-chain, senza chiavi private.
- **Dati non aggiornati**: `stale` quando `now − (lastSyncAt ?? lastImportAt) > staleAfterDays`. L'agente lo segnala (7.5).

## API backend necessarie

Autenticazione obbligatoria. Lettura per tutti i membri del conto; scrittura (operazioni, collegamenti, import) solo per proprietario,
co-titolare e tutore (area 8). Le credenziali API non vengono mai restituite.

| Metodo e path | Scopo | Request / response sintetici |
|---|---|---|
| `GET /platforms?query=&kind=` | catalogo 3.2 | `Platform[]` con `connected` calcolato per il conto attivo |
| `GET /accounts/:accountId/connections` | 3.1 | `Connection[]` con `status`, `lastSyncAt`, `consentExpiresAt`, `verifiedScopes` |
| `POST /accounts/:accountId/connections` | crea un collegamento | body `{ platformId, method, apiKey?, apiSecret?, publicAddress? }` → `Connection` (dopo la verifica dei permessi) |
| `POST /accounts/:accountId/connections/psd2/start` | avvia il consenso PSD2 | `{ platformId }` → `{ redirectUrl, state }` |
| `GET /psd2/callback?code&state` | ritorno dalla banca o dall'aggregatore | crea o aggiorna la `Connection` con `consentExpiresAt = +180 giorni` |
| `POST /connections/:id/renew` | rinnovo PSD2 | → `{ redirectUrl }` |
| `POST /connections/:id/sync` | sincronizzazione su richiesta (pulsante della 3.3) | → `202 { jobId }` |
| `DELETE /connections/:id` | revoca (cancella il segreto, revoca il consenso) | `204` |
| `GET /accounts/:accountId/holdings?platformId=` | 3.3 | `{ total, updatedAt, platforms: [{ platformId, total, holdings: HoldingView[] }] }` (tutti i totali calcolati) |
| `GET /holdings/:id` | 3.4 | `HoldingView & { metrics, weight: { pct, targetPct, state }, avgPrice, lastPrice }` |
| `GET /holdings/:id/history?range=3m\|1y\|all` | grafico | `{ value: [{ date, v }], invested: [{ date, v }] }` |
| `GET /holdings/:id/transactions?cursor=` | storico | `Transaction[]` paginato |
| `POST /holdings/:id/valuations` | "Aggiorna valore" | `{ value, date? }` → `Transaction(valuation_update)`. Rifiutato per le posizioni `market` se si adotta la regola sopra |
| `POST /accounts/:accountId/transactions` | 3.6 Salva | `{ instrumentId \| holdingId, platformId, kind: buy\|sell\|pac_buy\|gift_in, quantity, unitPrice, currency, tradeDate, fees, recurring?: {...}, giftCostBasis? }` → `{ transaction, holding }` (crea la posizione se non esiste). Validazioni: q > 0, P > 0, commissioni ≥ 0, data non futura, vendita ≤ quantità posseduta |
| `POST /accounts/:accountId/transactions/preview` | costi e tasse prima del salvataggio | stesso body → `{ gross, stampDutyYearly, tobin, capitalGains: { regime, rate, estimate? }, total }` (la logica fiscale resta sul server) |
| `POST /holdings/:id/move` | "Sposta su un altro conto" | `{ toAccountId \| toPlatformId, quantity }` → coppia `transfer_out` / `transfer_in` |
| `GET /holdings/:id/export?format=csv` | "Esporta storico" | file |
| `DELETE /holdings/:id` | "Elimina posizione" | chiude la posizione (soft delete) e conserva le transazioni |
| `GET /instruments/search?q=&type=&policy=&ucits=&maxTer=` | 3.5 | `Instrument[]` con l'ultimo prezzo; `maxTer` filtra davvero |
| `GET /instruments/:id` | card della 3.6 | `Instrument & { lastPrice, aiNote }` |
| `POST /accounts/:accountId/imports` | upload di screenshot o CSV | multipart `{ platformId, file }` → `202 { batchId }` |
| `GET /imports/:batchId` | revisione 3.7 | `ImportBatch & { rows: ImportRow[], preview: { previousTotal, newTotal } }` |
| `PATCH /imports/:batchId/rows/:rowId` | includi o correggi | `{ included?, correctedQuantity? }` |
| `POST /imports/:batchId/apply` | "Salva N posizioni" | crea le transazioni `reconciliation`/`buy`, aggiorna `lastImportAt` → `{ applied: n }` |
| `DELETE /imports/:batchId` | scarta l'import | `204` |

Job ed eventi:

- `connection.sync` (per le API: ogni 15–60 minuti; per PSD2: entro i limiti di accessi giornalieri consentiti senza la presenza del
  cliente). Scarica saldi e movimenti, deduplica, scrive le transazioni, emette `holdings.changed`.
- `connection.consent_expiring` (giornaliero): notifica a 30, 7 e 1 giorno dalla scadenza; stato `expired` alla scadenza.
- `connection.stale_check` (giornaliero): segna `stale`, alimenta il report dell'agente.
- `import.parse` (asincrono): OCR, estrazione con il modello AI, abbinamento a strumenti e posizioni, calcolo della confidenza. Poi
  cancella il file.
- `holdings.changed` → ricalcolo di valori, allocazione e snapshot (documento 02), valutazione degli avvisi sul peso, suggerimenti
  dell'agente.
- `recurring.execute` (PAC): non esegue ordini; alla data prevista crea una transazione "attesa" da confermare (o la riconcilia con
  quella arrivata dalla sincronizzazione).

## Incoerenze, lacune e domande aperte

**Dati incoerenti**

- **Tre totali diversi**: 12.522,70 € (3.3, somma delle intestazioni delle piattaforme), 12.480,35 € (Home e 2.6), 12.231 € (somma delle
  categorie in 2.1). Trade Republic in intestazione vale 7.116,20 €, ma le sue posizioni sommano 5.978,20 € (1.138 € non attribuiti:
  liquidità non investita?). Revolut vale 4.620,10 € in intestazione contro 4.680 € di righe.
- **Le posizioni della 3.3 non coincidono con quelle delle altre schermate**: 2.2 (Illimity, Fineco, XEON, CSPX, SMH, INRG, RBOT,
  Binance, USDC, azioni su Revolut) e 2.5 (SMH e UFO posseduti, quantità diverse). Il conto Personale dice "Fineco · Binance · Illimity".
  Vedi il documento 02: serve un'unica fonte.
- **Prezzi**: VWCE costa 84,84 €/quota nella 3.4 e 131,08 € nel catalogo della 3.5. Registrando un acquisto di VWCE da 3.4 → 3.6, il
  prezzo predefinito è quello del catalogo (131,08 €), non quello della posizione. BTC a 10.850 € è irrealistico e in contrasto con la 2.2.
- **SOL**: quantità 0,45, ma gli eventi sommano 0,15 + 0,30 + 0,002 (staking) = 0,452.
- **Target per posizione** (`targetPct`): la somma fa 91,3%. Le crypto (2 + 1,5 + 0,5 + 0,3 = 4,3%) non corrispondono al target della
  categoria crypto (3,6%). VWCE ha target 43,6%, cioè l'intero target ETF core, che però in 2.2 comprende anche CSPX. Il conto corrente
  "Spese mensili" ha un target del 20%. Va deciso se il target vive sulla categoria (piano 4.x) o sulla posizione, e come si
  riconciliano.
- **Due tolleranze**: ±2 pt per categoria (2.1/2.2) e `max(15% del target, 0,2 pt)` per posizione (3.4).

**Flussi mancanti o rotti**

- **Non esiste una procedura di collegamento**: in 3.2 ogni istituto porta alla 3.1. Mancano l'inserimento della chiave API con la
  verifica dei permessi, il redirect PSD2, il caricamento CSV, l'indirizzo del wallet e l'inserimento periodico per il fondo pensione.
  "Oltre 400 istituti integrati", ma il catalogo ne ha 14.
- **Importa di Trade Republic apre l'import di uno screenshot di Kraken**. Trade Republic è descritto come "import CSV" (3.2) e come
  "Import manuale" (3.1): sono due metodi diversi. Non c'è nessuna schermata di import CSV.
- **Perché importare uno screenshot di Kraken**, che è già collegato via API e sincronizzato 4 minuti fa? E perché il BTC su Kraken ha
  un "Valore aggiornato · manuale" il 1° novembre? La convivenza di sincronizzazione automatica, aggiornamento manuale e import da
  screenshot sulla stessa posizione richiede una regola di precedenza (proposta: la sincronizzazione API prevale; manuale e screenshot
  sono ammessi solo per le piattaforme senza API).
- **3.6 "Passo 3 di 3" senza i passi 1 e 2**: dal FAB di Home o della 3.3 si arriva direttamente al passo 3 con SWDA preselezionato.
  "Aggiungila a mano: nome, tipo, valuta" (3.2) e "aggiungilo a mano" (3.5) aprono lo stesso modulo legato a uno strumento di catalogo:
  **non si può inserire un asset fuori catalogo** (immobile, polizza, fondo pensione, certificato), anche se il riquadro "Altro" li
  promette.
- **"Comprato su"** offre Scalable Capital (non collegato) come predefinito per tutti i titoli, e non offre le piattaforme realmente
  collegate in modo dinamico.
- **PAC** è solo un'etichetta: mancano importo, frequenza, giorno e durata. Il PAC delle posizioni (TR, "PAC mensile 100 €") e il piano
  mensile (4.4) non sono collegati.
- **Vendita** senza controllo della quantità posseduta e senza stima della plusvalenza, anche se il prezzo medio è noto.
- **Regalo**: nessun campo per il costo fiscale (importante per le plusvalenze future) né per il donante (rilevante per i conti dei
  figli, 8.6).
- **"Nuovo movimento"** su un conto corrente apre un modulo titoli (quantità, prezzo, Tobin) invece di entrata o uscita.
- **Menu della 3.4** (Sposta, Esporta, Elimina): nessuna azione.
- **3.3**: nessun collegamento alla 3.1 né alla 3.7; la sincronizzazione è finta; "Aggiornato 2 giorni fa" contraddice "Kraken 4 min fa".
- **3.5 dal costruttore del piano (4.2)**: scegliere uno strumento porta a registrare un acquisto, non ad aggiungerlo al piano.
- **Filtro "TER < 0,25%"** non filtra; "Altro" è sempre vuoto; i filtri delle caratteristiche valgono solo per gli ETF, senza dirlo.
- **Valute**: NVDA e AAPL in USD mostrati con "€"; nessun tasso di cambio né conversione nel totale.
- **Validazioni deboli**: commissioni negative accettate; data senza controllo di esistenza né di futuro; la data predefinita
  "03/12/26" è scritta nel codice.
- **Import AI**: "Importa un altro screenshot" ripristina sempre le stesse righe; la correzione usa il prezzo implicito dello screenshot;
  non è definito cosa succede agli asset presenti nello screenshot ma non in archivio (nuova posizione?) né a quelli in archivio ma
  assenti dallo screenshot (venduti?).

**Rischi (sicurezza, privacy, regolamentari)**

- **Chiavi API**: vanno salvate cifrate (vault o KMS), con accesso solo del worker di sincronizzazione, rotazione, revoca e audit. La
  promessa "Verificato: la chiave non può muovere soldi" va mantenuta con un controllo reale. Se l'app accettasse per errore una chiave
  con permesso di prelievo e venisse compromessa, il danno sarebbe diretto.
- **PSD2**: l'accesso alle informazioni dei conti è un servizio regolamentato. Serve una licenza AISP propria o un fornitore autorizzato
  (aggregatore) che agisca come tale. Il consenso di 180 giorni e il rinnovo con autenticazione forte non si possono simulare lato app.
- **"Elaborato sul dispositivo, poi eliminato"** (3.7): se l'estrazione avviene su un modello AI in cloud, la frase è falsa. Gli
  screenshot di un'app finanziaria contengono dati personali (saldi, a volte nome, IBAN, indirizzi dei wallet). Servono una base
  giuridica GDPR, l'informativa, la cancellazione verificabile, nessun uso per l'addestramento, e la coerenza con le impostazioni di
  "Privacy AI" (1.10).
- **Fiscalità**: la stima delle tasse è semplificata e può trarre in inganno. La Tobin viene sottratta anche nella vendita (in Italia è
  a carico dell'acquirente); il regime amministrato al 26% viene dato per scontato anche per i broker esteri, che spesso non sono
  sostituti d'imposta (regime dichiarativo, quadro RW e IVAFE); il bollo è mostrato tra "i costi dell'operazione" ma è annuale. Serve
  un'avvertenza ("stima, non consulenza fiscale") e la logica fiscale va centralizzata sul server.
- **Conti condivisi**: chi ha accesso "sola lettura" (per esempio il conto di Mamma) non deve poter creare transazioni, collegamenti o
  import. I conti dei figli (8.6) richiedono che le operazioni le faccia solo il tutore.
- **Integrità dello storico**: le transazioni servono anche per la dichiarazione dei redditi. Cancellazioni e modifiche vanno tracciate
  (record append-only con `supersedes`), mai sovrascritte.
