# Collegamenti e posizioni (3.1–3.7)

## Scopo

Questa area alimenta tutta l'app. Patrimonio, allocazione, statistiche, rischio e suggerimenti dell'agente dipendono da **quali posizioni
possiede l'utente, dove, in che quantità e a che prezzo le ha comprate**. Nel modello le posizioni arrivano da quattro canali:

1. **Collegamento automatico**: chiave API in sola lettura (exchange crypto, Interactive Brokers con Flex Query), open banking PSD2
   (banche), indirizzo pubblico (cold wallet).
2. **Import di file**: CSV dei broker (Trade Republic, Scalable, Directa, DEGIRO).
3. **Import da screenshot letto dall'AI**, con revisione riga per riga e livello di confidenza.
4. **Inserimento manuale**: nuova operazione (acquisto, vendita, PAC, regalo), movimento su un conto, aggiornamento del valore o
   un bene fuori catalogo (conto, deposito, immobile…).

Nella v1 funzionano davvero l'inserimento manuale e la revisione degli import; il collegamento automatico è **registrato** (piattaforma,
metodo, stato, consenso PSD2) ma non scarica ancora dati dalle piattaforme. I prezzi degli strumenti arrivano invece dai feed del
backend (demo, CoinGecko, Yahoo) e valorizzano le posizioni.

Per chi: chi ha soldi sparsi su più piattaforme (broker, exchange, banche) e vuole una vista unica senza dare all'app il potere di
muovere denaro. Il messaggio di fiducia ricorre in tutta l'area: "la chiave non può muovere soldi", "indirizzo pubblico, niente
chiavi".

Fonti: `src/app/features/positions/**`. I dati passano da:

- `data/positions-api.ts` (`PositionsApi`): collegamenti e catalogo piattaforme del conto attivo come `httpResource`, più i comandi
  su collegamenti, posizioni, transazioni e import;
- `src/app/core/data/portfolio-store.ts` (`PortfolioStore`): le posizioni del conto attivo (`GET /accounts/{id}/holdings`) e il
  riepilogo (`/portfolio`), condivisi con Home, statistiche e piani;
- `data/positions.dto.ts` (forme dell'API), `data/platforms.ts`, `data/instruments.ts`, `data/holdings.ts` (mapper verso le viste),
  `data/position-history.ts` (serie del grafico 3.4), `data/dates.ts`, `data/parse-number.ts`;
- `data/ai-import.fallback.ts`: l'unico dato locale rimasto (vedi 3.7).

Tutte le chiamate seguono il conto attivo (`SessionService.activeAccountId`) e si ricaricano quando cambia. Le azioni di scrittura
(registrare, modificare, chiudere posizioni, gestire collegamenti, import) sono **nascoste senza il permesso `portfolio.write`**
(`PositionsApi.canWrite`, che usa `session.can('portfolio.write')`): proprietario, co-titolare e tutore lo hanno, sola lettura e
beneficiario no. Il server applica comunque lo stesso controllo.

La 3.6 e la 3.5 sono raggiungibili anche da Home (2.1), da Mercati (2.5/2.6) e dal costruttore del piano (4.2).

## Schermate

### 3.1 Collegamenti — `/connections`

- **A cosa serve**: mostra lo stato di salute di ogni fonte dati: cosa può fare la chiave, quando scade il consenso, quanto sono vecchi
  i dati.
- **Dati**: `GET /accounts/{id}/connections` tramite `PositionsApi.activeConnections` (esclusi i collegamenti `disconnected`).
- **Cosa mostra** (`pages/connections-page/*`), titolo "Collegamenti · N piattaforme collegate" (calcolato). Una card per collegamento,
  con tre varianti scelte dal metodo:
  - **API / wallet** (`api_key`, `wallet`): "Chiave API · sola lettura" (o "Chiave API" se non verificata, "Indirizzo pubblico"),
    badge con l'ultima sincronizzazione ("4 min fa", "mai"). Permessi: Vedere saldi e storico (sì), Fare ordini e Prelevare fondi
    (no solo se `verifiedReadOnly` o se è un indirizzo pubblico). Riquadro "Verificato: la chiave non può muovere soldi" solo in quel caso.
  - **PSD2**: "Consenso scade tra N giorni", contatore `giorni trascorsi / 180` e barra ondulata (arancione a 30 giorni o meno,
    da `consentDaysLeft` del server). Pulsante "Rinnova" quando mancano 30 giorni o meno o il consenso è scaduto.
  - **Import** (`csv`, `manual`, `screenshot_ai`): "Ultimo import N giorni fa · dati non aggiornati" (arancione oltre 30 giorni o
    se non c'è mai stato un import), pulsante "Importa".
  - card in stato di errore se `status` è `error` o `expired`;
  - stato vuoto "Nessuna piattaforma collegata";
  - riga "Altre piattaforme · Inserimento manuale o screenshot letto dall'agente" e pulsante flottante "Collega".
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| Rinnova (PSD2) | `PATCH /accounts/{id}/connections/{cid}` con `status: active` e `consentExpiresAt = oggi + 180 giorni` (calcolato dal client). **Nessun flusso PSD2 reale** (redirect alla banca, autenticazione forte) | `portfolio.write` |
| Importa | `/positions/import` (3.7) | `portfolio.write` |
| Scollega | foglio di conferma, poi `PATCH …/connections/{cid}` con `status: disconnected`; le posizioni restano con i loro dati | `portfolio.write` |
| Altre piattaforme / FAB Collega | `/connections/new` (3.2) | — |

- **Logica e regole** (`connections-page.ts`)
  - `consentLeft = clamp(consentDaysLeft, 0, 180)`, `consentElapsed = 180 − consentLeft`. Soglia di avviso a 30 giorni.
  - Import "non aggiornato" se `lastSyncAt` manca o è più vecchio di 30 giorni (`STALE_IMPORT_DAYS`).
  - Ingressi alla schermata: 3.2 (righe "Collegati" e dopo un collegamento), le azioni dei report dell'agente quando puntano a
    `/connections`. **Dalla 3.3 Posizioni non c'è ancora un collegamento** alla 3.1.

### 3.2 Scegli piattaforma — `/connections/new`

- **A cosa serve**: catalogo degli istituti da cui importare. Titolo "Da dove arrivano? · Oltre 400 istituti integrati" (sottotitolo
  fisso).
- **Dati**: `GET /platforms` (catalogo globale) incrociato con i collegamenti attivi del conto.
- **Cosa mostra** (`pages/platform-picker-page/*`, sezioni e filtri in `data/platforms.ts`):
  - barra di ricerca (cerca su nome e dettaglio) e chip Tutti / Broker / Banche / Exchange / Wallet;
  - "Collegati (N)": le piattaforme con un collegamento attivo, con tipo e metodo ("Exchange · API sola lettura") e badge "Attivo";
  - sezioni Broker, Exchange e wallet, Banche e previdenza con le altre piattaforme del catalogo; il sottotitolo elenca i primi due
    metodi di integrazione (`integrationMethods`);
  - stato vuoto "Nessun istituto trovato per …";
  - card "Non trovi la tua? Aggiungila a mano" (solo con `portfolio.write`).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Ricerca / chip | filtrano (`kinds` del filtro + testo su `name + detail`) |
| Riga "Collegati" | `/connections` |
| Istituto non collegato | `PositionsApi.connect`: `POST /accounts/{id}/connections` con `platformId` e il **primo metodo** del catalogo (con `consentExpiresAt` a 180 giorni se PSD2), oppure riattiva con `PATCH` un collegamento scollegato della stessa piattaforma; poi `/connections`. **Nessuna credenziale**: non si inserisce la chiave API, non c'è redirect PSD2, non si carica un CSV, non si inserisce l'indirizzo |
| "Non trovi la tua?" | `/positions/new` senza strumento: il modulo per un bene manuale (conto, deposito, altro bene) |

- **Logica e regole**: il filtro "Banche" include anche `pension`; "Exchange" e "Wallet" sono separati nei chip ma uniti nella sezione
  "Exchange e wallet"; la sezione "Banche e previdenza" raccoglie anche `other`. I collegati vengono tolti dalle sezioni.

### 3.3 Posizioni — `/positions`

- **A cosa serve**: elenco di tutte le posizioni del conto attivo, raggruppate per piattaforma. È la scheda "Posizioni" della barra in basso.
- **Dati**: `PortfolioStore.holdings()` (`GET /accounts/{id}/holdings`) e `PortfolioStore.summary()` per il totale; collegamenti da
  `PositionsApi` per la data di aggiornamento.
- **Cosa mostra** (`pages/positions-page/*`):
  - barra: "Posizioni · Aggiornato <tempo>" (la sincronizzazione più recente tra i collegamenti, altrimenti `pricesAsOf` dei
    prezzi), lente, pulsante di sincronizzazione (con `portfolio.write`);
  - hero "Totale su N piattaforme" con il totale del riepilogo e una barra impilata per piattaforma (ordinata per valore) con legenda;
  - chip Tutte / una per piattaforma;
  - gruppi con avatar, nome e **totale calcolato** (somma delle righe); righe con glifo, nome, supporto ("0,0495 BTC · Wallet Layer 1",
    "Conto deposito 2,25% · Salvadanaio") e valore. Le posizioni senza piattaforma finiscono nel gruppo "Altro";
  - stato vuoto "Nessuna posizione ancora: aggiungi la prima o collega una piattaforma";
  - FAB "Aggiungi" (con `portfolio.write`).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Lente | `/positions/search` (3.5) |
| Sincronizza | `POST /accounts/{id}/connections/{cid}/sync` per ogni collegamento attivo, poi ricarica collegamenti e portafoglio; in caso di errori "Aggiornamento non riuscito per N collegamenti". Il server oggi aggiorna solo `lastSyncAt` e lo stato (409 se il consenso è scaduto): non scarica saldi |
| Chip piattaforma | filtra i gruppi |
| Riga | `/positions/:id` (3.4, id = UUID della posizione) |
| FAB Aggiungi | `/positions/new` (3.6 senza strumento: bene manuale) |

- **Logica e regole**: valori, quantità e prezzi sono calcolati dal server (D4); il frontend somma solo i totali di gruppo. Non c'è
  raggruppamento per categoria né un collegamento a 3.1.

### 3.4 Dettaglio posizione — `/positions/:id`

- **A cosa serve**: mostra come va una singola posizione, quanto pesa rispetto al suo target e lo storico delle operazioni. Permette di
  modificarla, aggiornare saldo o valore, registrare un acquisto o un movimento, spostarla, esportarla e chiuderla.
- **Dati**:
  - `GET /accounts/{id}/holdings/{hid}`: la posizione con valore, prezzo medio, costo, peso, ultimo prezzo e le ultime 20 transazioni;
  - `GET /accounts/{id}/transactions?holding={hid}&limit=200` (paginato con `before`) per tutte le transazioni del grafico;
  - `GET /instruments/{iid}/prices?from=…` per le chiusure giornaliere dello strumento;
  - `GET /accounts/{id}/plans/{planId}` del piano attivo (dal riepilogo del portafoglio) per il target della posizione.
- **Cosa mostra** (`pages/position-detail-page/*`):
  - hero: riga descrittiva (`holdingHeroLine`, es. "0,0495 BTC · Kraken"), valore, badge del guadagno "± € X · ± Y%" e periodo
    ("dal primo acquisto", "nell'ultimo anno", "negli ultimi 3 mesi", "dall'apertura" per i conti), grafico Valore contro Versato
    (per i conti solo "Saldo"), intervalli 3M / 1A / Tutto (predefinito);
  - due metriche secondo il tipo: titoli "Prezzo medio" e "Prezzo attuale"; conto corrente "Entrate del mese" e "Uscite del mese";
    conto deposito "Tasso lordo" e "Interessi maturati" (netti); bene manuale "Valore iniziale" e "Ultimo aggiornamento";
  - card del peso: anello con il peso sul portafoglio (`weightPct` del server), "Peso attuale sopra / sotto / in linea con il target",
    "Target X% · aggiornato <tempo>"; senza target nel piano "Nessun target nel piano";
  - "Storico inserimenti": le ultime transazioni con icona, titolo, dettaglio (quantità, nota o fonte: manuale, sincronizzato, import,
    piano, agente; "annullato" per quelle stornate) e importo ("—" per i trasferimenti);
  - azioni in basso (con `portfolio.write`): "Modifica" (titoli) / "Aggiorna saldo" (conti) / "Aggiorna valore" (beni manuali) e
    "Nuovo acquisto" (titoli) o "Nuovo movimento" (conti e beni);
  - id sconosciuto: "Posizione non trovata · Potrebbe essere stata eliminata o spostata".
- **Azioni**

| Elemento | Effetto / destinazione | Permesso |
|---|---|---|
| Matita / "Modifica" (titolo) | foglio con nome e sotto-conto → `PATCH /accounts/{id}/holdings/{hid}` `{ name, location }`. La quantità non si modifica a mano: cambia con le operazioni | `portfolio.write` |
| "Aggiorna saldo" / "Aggiorna valore" | foglio con l'importo → `PATCH …/holdings/{hid}` `{ balance }` o `{ manualValue }`; il server registra la transazione `value_update` | `portfolio.write` |
| "Nuovo acquisto" | `/positions/new?instrument=<id>&platform=<id>` (3.6 sulla stessa piattaforma) | `portfolio.write` |
| "Nuovo movimento" | foglio Entrata / Uscita → `POST /accounts/{id}/transactions` `{ holdingId, kind: deposit\|withdrawal, amount }` | `portfolio.write` |
| Menu → Sposta su un altro conto | menu delle piattaforme del catalogo → `PATCH …/holdings/{hid}` `{ platformId }`. Nonostante l'etichetta, **sposta su un'altra piattaforma**, non su un altro conto | `portfolio.write` |
| Menu → Esporta storico | scarica un CSV (`data;tipo;quantita;prezzo;importo;commissioni;tasse;nota`) generato nel browser dalle transazioni | — |
| Menu → Elimina posizione | conferma, poi `DELETE …/holdings/{hid}`: la posizione si **chiude** (esce dal portafoglio, lo storico resta per le tasse); torna a `/positions` | `portfolio.write` |
| Intervallo | cambia la serie e il calcolo del guadagno | — |

- **Logica e regole** (`position-detail-page.ts`, `data/position-history.ts`)
  - **Grafico**: non esiste un endpoint di storico per posizione, quindi il client **ricostruisce** valore e versato rigiocando le
    transazioni (scartando le coppie stornate, come `domain/position.rs` del backend) sulle chiusure giornaliere dello strumento;
    10–12 punti per intervallo.
  - **Guadagno**: conto senza versato → `V_fine − V_inizio`; titolo "Tutto" → `valore − costo` (`cost` del server), in percentuale sul
    costo; titolo 3M/1A → `(V_fine − Versato_fine) − (V_inizio − Versato_inizio)`, in percentuale su `V_inizio`.
  - **Target della posizione**: calcolato nel client dal piano attivo. Se la posizione ha una voce di piano (stesso strumento e
    piattaforma), `target = target_categoria × pct_voce / Σ pct_voci_categoria`; altrimenti la quota del target di categoria
    proporzionale al valore: `target_categoria × valore / valore_categoria`.
  - **Stato del peso**: `tolleranza = max(target × 0,15, 0,2)` punti; `above` se `peso > target + tolleranza`, `below` se
    `peso < target − tolleranza`, altrimenti `ok`. Scala dell'anello `max(target × 3, peso)`.
  - **Validazione degli importi**: `parseItNumber` (`data/parse-number.ts`) accetta "1.308,74", "12,5" e "12.5"; saldo e valore
    devono essere ≥ 0, un movimento > 0.

### 3.5 Cerca strumento — `/positions/search`

- **A cosa serve**: è il passo "Cosa hai comprato?". Cerca uno strumento nel catalogo per ISIN, ticker o nome, con filtri per tipo e
  per caratteristiche degli ETF.
- **Dati**: `GET /instruments?q=…&kind=…&limit=100` (ricerca del server, con 250 ms di attesa dopo la digitazione; i risultati
  precedenti restano visibili mentre arriva la risposta).
- **Cosa mostra** (`pages/instrument-search-page/*`, tipi e didascalie in `data/instruments.ts`):
  - campo di ricerca con il fuoco automatico, precompilato con "msci world";
  - chip del tipo (Tutti, ETF selezionato, ETC/ETP, Azioni, Crypto, Obbligazioni, Altro);
  - chip multipli delle caratteristiche ETF (Accumulo, UCITS e "TER < 0,25%" selezionati; Distribuzione);
  - risultati per sezione, con il conteggio: nome, "ISIN · ticker · Acc/Dist" (oppure la valuta), ultimo prezzo, TER (verde se
    ≤ 0,25% con il filtro attivo, arancione altrimenti);
  - stato vuoto con il link "aggiungilo a mano" verso `/positions/new`;
  - "Sapevi che esistono anche": riquadri Crypto, Obbligazioni, ETP, Altro.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Risultato | `/positions/new?instrument=<id>` |
| Riquadro categoria | imposta il tipo e svuota la ricerca |
| "aggiungilo a mano" | `/positions/new` senza strumento (bene manuale) |

- **Logica e regole**: il tipo si traduce nel parametro `kind` del server (`etp` → `etc`); "Altro" (fondi, liquidità) filtra nel client.
  I filtri di politica (acc/dist, in OR tra loro) e UCITS si applicano **nel client e solo agli ETF**; UCITS si ricava dal nome o dal
  paese dell'ISIN, perché il catalogo non ha il campo. **Il chip "TER < 0,25%" non filtra**: colora solo il TER.
- Ingressi: 2.5 (lente), 3.3 (lente), 4.2 costruttore del piano ("Aggiungi ETF, indice…"). Da quest'ultimo, scegliere un risultato
  porta a **registrare un acquisto** invece di aggiungere lo strumento al piano.

### 3.6 Nuova posizione — `/positions/new?instrument=<id>&platform=<id>`

- **A cosa serve**: registrare un'operazione su uno strumento del catalogo, con una stima dei costi e delle tasse, oppure aggiungere a
  mano un bene fuori catalogo. L'intestazione dice "Passo 3 di 3" (strumento) o "Passo 2 di 2" (bene manuale).
- **Dati**: `GET /instruments/{id}` per la card dello strumento; piattaforme, collegamenti, posizioni e categorie da `PositionsApi` e
  `PortfolioStore`.
- **Cosa mostra** (`pages/new-position-page/*`):
  - **con strumento**: card con nome, "Tipo · ISIN (o ticker) · Acc/Dist · valuta" e nota "Riconosciuto automaticamente: …" costruita
    dai dati del catalogo (`instrumentNote`);
  - **senza strumento**: scelta Conto / Deposito / Altro bene, nome, sotto-conto, saldo o valore attuale, tasso (deposito);
  - "Comprato su": menu con **i collegamenti del conto per primi**, poi le piattaforme che hanno già posizioni, poi il resto del
    catalogo (più "Nessuna piattaforma" per i beni manuali). Predefinita: la piattaforma passata da 3.4, quella dove lo strumento è già
    posseduto, altrimenti la prima collegata del tipo giusto (exchange/wallet per le crypto, broker per i titoli, banca per i conti);
  - categoria di allocazione, solo se il catalogo non ne dà una che esiste nel conto o per i beni manuali;
  - tipo di operazione: Acquisto / Vendita / PAC / Regalo;
  - campi Quantità, Prezzo (precompilato con l'ultimo prezzo del catalogo), Data (oggi), Commissioni;
  - "Tasse e costi dell'operazione": imposta di bollo "0,20% annuo · stimata", tassazione delle plusvalenze (aliquota e "dal broker" o
    "in dichiarazione"), Tobin tax;
  - totale con etichetta variabile; pulsante "Salva posizione" (attivo solo con `portfolio.write`).
- **Azioni**

| Elemento | Effetto |
|---|---|
| X / indietro | `/positions` |
| Salva (strumento già posseduto sulla piattaforma) | `POST /accounts/{id}/transactions` `{ holdingId, kind, tradeDate, quantity, unitPrice, fees }` |
| Salva (nuova posizione, acquisto senza commissioni) | `POST /accounts/{id}/holdings` `{ kind: security, instrumentId, platformId, connectionId, quantity, avgPrice, openedOn, categoryId? }` |
| Salva (nuova posizione, altre operazioni) | crea la posizione vuota, poi registra la transazione; se la transazione fallisce la posizione appena creata viene chiusa |
| Salva (bene manuale) | `POST …/holdings` `{ kind: cash\|deposit\|manual, name, categoryId, location, balance\|manualValue, interestRate?, openedOn }` |
| Dopo il salvataggio | `/positions/:id` (3.4) della posizione |

- **Logica e regole** (`new-position-page.ts`)
  - Validazione: quantità > 0, prezzo > 0, commissioni ≥ 0, data `gg/mm/aa(aa)` esistente e **non futura**; in vendita la quantità non
    può superare quella posseduta sulla piattaforma ("Più di quanto possiedi") e senza posizione "non c'è niente da vendere".
  - `lordo = quantità × prezzo`.
  - `bollo = lordo × 0,002`: mostrato come stima annua, **non entra nel totale**.
  - Plusvalenze (dal `taxRegime` del catalogo): titoli di Stato "12,5% · dal broker"; crypto "33% · regime dichiarativo · in
    dichiarazione"; altrimenti "26% · regime amministrato · dal broker", anche per i broker esteri che possono non essere sostituti
    d'imposta.
  - Tobin: solo azioni con ISIN italiano: `lordo × 0,001`, zero per i regali.
  - Totale: acquisto e PAC → `lordo + commissioni + Tobin` ("Totale investito"); vendita → `lordo − commissioni − Tobin` ("Totale
    incassato"); regalo → `lordo` ("Valore ricevuto"); bene manuale → saldo o valore.
  - Queste stime sono **calcolate nel client** e servono solo da anteprima: il server registra quantità, prezzo e commissioni, e le
    tasse vere sono quelle di `GET /accounts/{id}/taxes` (area 5).

### 3.7 Importa con AI — `/positions/import`

- **A cosa serve**: aggiornare le posizioni di una piattaforma leggendo uno screenshot dell'app del broker o dell'exchange. L'utente
  controlla le righe prima di salvare.
- **Dati**: la lettura dello screenshot è un **fallback locale**: `data/ai-import.fallback.ts` contiene le righe che il lettore
  restituirebbe per `kraken_portfolio.png` (BTC, ETH, SOL, LINK con confidenza 99/98/97/71). Le righe vengono confrontate con le
  posizioni reali del conto sulla piattaforma Kraken del catalogo; revisione e salvataggio usano gli endpoint reali `/imports`.
- **Cosa mostra** (`pages/ai-import-page/*`):
  - anteprima del file `kraken_portfolio.png`, badge "Kraken · N asset", "Elaborato sul dispositivo, poi eliminato";
  - "Controlla prima di salvare": per ogni riga un anello di confidenza (0–100), il nome, la quantità con la differenza rispetto alla
    posizione ("+0,0010 BTC", "· invariato", "· nuova posizione", "· corretto a mano"), il valore e una casella di inclusione. Sotto
    la soglia del 90% la riga è arancione ("2,8 LINK? · poco leggibile"), esclusa, e mostra la matita;
  - avviso "Chainlink non è chiaro nello screenshot: tocca la riga per correggere la quantità";
  - "Cosa cambia": totale della piattaforma "€ prima → € dopo" con la differenza, data dell'ultimo aggiornamento del collegamento;
  - azioni "Salva N posizioni" e "Importa un altro screenshot";
  - foglio "Correggi <asset>": quantità con il valore stimato.
- **Azioni**

| Elemento | Effetto |
|---|---|
| Casella | include o esclude la riga |
| Riga poco leggibile / matita | apre il foglio di correzione |
| Conferma (foglio) | `quantità = q`, `valore = (valore letto / quantità letta) × q`, `corrected = true`, `included = true` |
| Salva N posizioni | per le righe incluse con quantità cambiata: `POST /accounts/{id}/imports` `{ fileName, source: screenshot_ai, platformId, rows }` (una riga `buy` o `sell` per la differenza, con l'abbinamento alla posizione o allo strumento cercato per ticker con `GET /instruments`), poi subito `POST /accounts/{id}/imports/{bid}/confirm` (le righe sotto soglia con la quantità corretta). Il server crea le transazioni. Poi `/positions` |
| Importa un altro screenshot | apre il selettore di file `image/*`; scelto un file, **rilegge le stesse righe di esempio** |
| X | `/positions` |

- **Logica e regole** (`ai-import-page.ts`)
  - `CONFIDENCE_THRESHOLD = 90` (il server ha la stessa soglia, `REVIEW_THRESHOLD = 0.9`, e rifiuta la conferma di una riga sotto soglia
    senza quantità corretta).
  - `nuovoTotale = totalePrecedente + Σ_righe incluse (valore − valorePrecedente)`.
  - La correzione ricava il prezzo implicito dalla riga letta (valore / quantità), non dal prezzo di mercato; il server fa lo stesso.
  - Una riga su uno strumento che non è nel catalogo blocca il salvataggio ("… non è nel catalogo strumenti").
- Il backend ha anche `POST /accounts/{id}/imports/csv`, che legge un export CSV di banca o broker e produce righe da rivedere: **il
  frontend non lo usa ancora**.

## Flusso dell'area

```mermaid
flowchart TD
  home["2.1 Home"] -->|"FAB +"| newpos["3.6 Nuova posizione"]
  nav["Barra in basso: Posizioni"] --> positions["3.3 Posizioni"]
  positions -->|"riga"| detail["3.4 Dettaglio posizione"]
  positions -->|"lente"| search["3.5 Cerca strumento"]
  positions -->|"FAB Aggiungi (bene manuale)"| newpos
  detail -->|"Nuovo acquisto ?instrument&platform"| newpos
  detail -->|"Modifica, Aggiorna, Movimento, Sposta (fogli)"| detail
  detail -->|"Elimina"| positions
  search -->|"risultato ?instrument"| newpos
  search -->|"aggiungilo a mano"| newpos
  newpos -->|"Salva posizione"| detail
  markets["2.5 Mercati"] -->|"lente"| search
  marketDetail["2.6 Mercato asset"] -->|"Nuovo acquisto"| newpos
  planBuilder["4.2 Nuovo piano"] -->|"Aggiungi ETF..."| search
  alloc["2.2 Dettaglio allocazione"] -->|"Tutte le posizioni"| positions
  report["Report dell'agente"] -.->|"azione verso /connections"| connections["3.1 Collegamenti"]
  connections -->|"Importa"| aiImport["3.7 Importa con AI"]
  connections -->|"Altre piattaforme / Collega"| picker["3.2 Scegli piattaforma"]
  picker -->|"istituto (registra il collegamento)"| connections
  picker -->|"Non trovi la tua?"| newpos
  aiImport -->|"Salva N posizioni"| positions
```

Mancano: dalla 3.3 verso la 3.1 e la 3.7; un flusso di collegamento per ogni metodo (chiave API, PSD2, CSV, indirizzo pubblico); il
passo 1 (e 2) della 3.6 ("Passo 3 di 3").

## Modello dati

Le forme reali sono in `data/positions.dto.ts` (frontend) e nello schema del backend (`backend/crates/migration`, vedi
[06-architettura-backend.md](../06-architettura-backend.md)). In sintesi:

```ts
// ───── Catalogo (globale) ─────  GET /platforms, GET /instruments
type PlatformKind = 'bank' | 'broker' | 'exchange' | 'wallet' | 'pension' | 'other';
type ConnectionMethod = 'api_key' | 'psd2' | 'csv' | 'screenshot_ai' | 'manual' | 'wallet';
interface Platform { id; slug; name; kind: PlatformKind; integrationMethods: ConnectionMethod[]; initials; color; }

type InstrumentKind = 'etf' | 'etc' | 'stock' | 'crypto' | 'bond' | 'fund' | 'cash';
interface Instrument {
  id; name; isin?; ticker; kind: InstrumentKind; currency;
  terPct: number | null; distribution: 'acc' | 'dist' | null;
  defaultCategory?: string;            // chiave della categoria (etf-core, crypto…)
  taxRegime?: string;                  // es. 'government_bond', 'crypto'
  quote?: { price; changePctDay; asOf };   // dai feed prezzi del backend
}
// GET /instruments/{id}/prices → { bars: [{ day, close }] }

// ───── Collegamenti (per conto) ─────  /accounts/{id}/connections
type ConnectionStatus = 'active' | 'syncing' | 'error' | 'expired' | 'disconnected';
interface Connection {
  id; platformId; platform?: Platform; method: ConnectionMethod; status: ConnectionStatus;
  lastSyncAt: string | null; consentExpiresAt: string | null; consentDaysLeft: number | null;
  verifiedReadOnly: boolean;           // credenziali: non ancora gestite in v1
}

// ───── Posizioni (per conto) ─────  /accounts/{id}/holdings
interface Holding {
  id; name; location; kind: 'security' | 'cash' | 'deposit' | 'manual';
  categoryId;                          // sempre presente (D4)
  platform?: Platform; instrument?: Instrument;
  quantity: number | null; avgPrice: number | null; price: number | null; cost: number | null;
  balance?; manualValue?; interestRate: number | null;
  value: number; weightPct: number;    // calcolati dal server
  priceAsOf?; updatedAt;
}
// GET …/holdings/{id} aggiunge recentTransactions (ultime 20)

// ───── Transazioni (append-only) ─────  /accounts/{id}/transactions
type TxKind = 'buy' | 'pac' | 'gift' | 'sell' | 'transfer_in' | 'transfer_out' | 'value_update'
            | 'interest' | 'dividend' | 'deposit' | 'withdrawal' | 'fee' | 'tax';
interface Transaction {
  id; holdingId; kind: TxKind; tradeDate; quantity: number | null; unitPrice: number | null;
  amount; fees; taxes; note: string | null;
  source: 'manual' | 'sync' | 'import' | 'plan' | 'agent';
  reversalOf?: string; reversedBy?: string;   // storni invece di cancellazioni
  createdAt;
}

// ───── Import ─────  /accounts/{id}/imports
interface ImportBatch {
  id; status: 'pending' | 'confirmed' | 'rejected';
  rows: { id; raw; parsed: { holdingId? | instrumentId?, kind, tradeDate, quantity, unitPrice, amount };
          confidence: number /* 0–1 */; needsReview: boolean; status }[];
}
```

### Regole di dominio

- **Il totale è sempre una somma** (D4): valore della posizione, peso e totale del conto li calcola il server; il frontend somma solo
  i totali per piattaforma della 3.3.
- **Ogni posizione ha una categoria** (`categoryId`), presa dallo strumento (`defaultCategory`) o scelta dall'utente in 3.6.
- **Lo storico è immutabile**: "Aggiorna saldo/valore" crea una transazione `value_update`, una correzione è uno storno
  (`POST …/transactions/{id}/reverse`, non usato dal frontend), "Elimina posizione" chiude la posizione e conserva le transazioni.
- **Effetto delle operazioni della 3.6** (applicato dal server):

| Operazione | Quantità | Versato (costo) | Tasse e costi |
|---|---|---|---|
| Acquisto | `+q` | `+ (q × P + commissioni)` | Tobin solo su azioni italiane, a carico dell'acquirente (stimata solo nel client) |
| PAC | `+q` | come l'acquisto | non collegato a `recurring-investments` |
| Vendita | `−q` (non oltre la quantità posseduta) | `− q × prezzoMedio` | 26% (12,5% sui titoli di Stato); la Tobin non si applica alla vendita |
| Regalo ricevuto | `+q` | costo fiscale non chiesto | nessuna commissione |
| Aggiornamento saldo/valore | invariata | invariato | solo per conti e beni manuali; per i titoli la 3.4 permette solo nome e sotto-conto |

- **Valore manuale contro valore di mercato**: risolto come proposto. Per i titoli il valore viene da quantità × prezzo del feed; il
  valore manuale si aggiorna solo su conti, depositi e beni manuali.
- **Collegamenti**: in v1 sono un **registro** (piattaforma, metodo, stato, scadenza del consenso, ultima sincronizzazione). Restano da
  costruire: il salvataggio cifrato della chiave API e la verifica dei permessi prima di mostrare "Verificato", il consenso PSD2 tramite
  un fornitore AISP (redirect e rinnovo con autenticazione forte, non un `PATCH` della scadenza), la lettura on-chain degli indirizzi
  pubblici, la sincronizzazione vera.
- **Import**: righe `{nome, quantità, valore, confidenza}` abbinate a posizioni o strumenti, revisione obbligatoria sotto il 90%,
  conferma che crea transazioni. Il CSV è letto dal server (`/imports/csv`), lo screenshot non ancora da nessuno.

## API backend usate

Autenticazione obbligatoria. Lettura per tutti i membri del conto; scrittura con `portfolio.write` (proprietario, co-titolare, tutore).
Gli endpoint sono in `backend/crates/api/src/routes/portfolio/` e `routes/catalog/`.

| Metodo e path | Usato da | Note |
|---|---|---|
| `GET /platforms` | 3.2, 3.4 (Sposta), 3.6, 3.7 | catalogo globale |
| `GET /instruments?q=&kind=&limit=` | 3.5, 3.7 (abbinamento per ticker) | ricerca del server |
| `GET /instruments/{id}` | 3.6 | card dello strumento con ultimo prezzo |
| `GET /instruments/{id}/prices?from=` | 3.4 | chiusure giornaliere per il grafico |
| `GET /accounts/{id}/connections` | 3.1, 3.2, 3.3, 3.6, 3.7 | |
| `POST /accounts/{id}/connections` | 3.2 | `{ platformId, method, consentExpiresAt? }`, senza credenziali |
| `PATCH /accounts/{id}/connections/{cid}` | 3.1, 3.2 | rinnovo PSD2 (`consentExpiresAt`), scollega (`status: disconnected`), riattiva |
| `POST /accounts/{id}/connections/{cid}/sync` | 3.3 | aggiorna solo `lastSyncAt`; 409 se scollegato o consenso scaduto |
| `GET /accounts/{id}/holdings` | 3.3 (via `PortfolioStore`) | |
| `GET /accounts/{id}/portfolio` | 3.3, 3.4, 3.6 (via `PortfolioStore`) | totale, categorie, piano attivo, `pricesAsOf` |
| `GET /accounts/{id}/holdings/{hid}` | 3.4 | con le ultime 20 transazioni |
| `POST /accounts/{id}/holdings` | 3.6 | titolo (con apertura facoltativa) o bene manuale |
| `PATCH /accounts/{id}/holdings/{hid}` | 3.4 | nome, sotto-conto, piattaforma, saldo, valore |
| `DELETE /accounts/{id}/holdings/{hid}` | 3.4 | chiude la posizione |
| `GET /accounts/{id}/transactions?holding=&limit=&before=` | 3.4 | paginato |
| `POST /accounts/{id}/transactions` | 3.4, 3.6 | operazione o movimento → `{ transaction, holding }` |
| `POST /accounts/{id}/imports` | 3.7 | righe già lette dal client |
| `POST /accounts/{id}/imports/{bid}/confirm` | 3.7 | `{ rows: [{ id, quantity? }] }` |
| `GET /accounts/{id}/plans/{planId}` | 3.4 | voci del piano attivo per il target della posizione |

Disponibili nel backend ma non ancora usati da quest'area: `DELETE …/connections/{cid}`, `POST …/imports/csv`,
`GET …/imports`, `GET …/imports/{bid}`, `POST …/imports/{bid}/reject`, `POST …/transactions/{id}/reverse`,
`/accounts/{id}/recurring-investments` (PAC), `/accounts/{id}/categories`.

Mancano ancora (nessun endpoint):

- creazione di un collegamento con credenziali e verifica dei permessi della chiave; avvio, callback e rinnovo del consenso PSD2;
- sincronizzazione vera (`connection.sync` che scarica saldi e movimenti, deduplica e scrive le transazioni);
- lettura di uno screenshot (OCR / modello AI) che restituisca le righe da rivedere;
- storico per posizione (`value` e `invested` nel tempo), oggi ricostruito nel client;
- anteprima di costi e tasse di un'operazione, oggi calcolata nel client;
- spostamento di una posizione su un **altro conto** (oggi si cambia solo la piattaforma).

Job del backend già attivi che toccano l'area (`backend/crates/api/src/jobs/mod.rs`): `quotes` (prezzi dai feed demo, CoinGecko,
Yahoo), `portfolio-snapshots` (ogni sera alle 23:30), `price-alerts` (ogni 5 minuti). Restano da fare: `connection.sync`, avvisi di scadenza del consenso
a 30/7/1 giorni, `import.parse` per gli screenshot, `recurring.execute` per i PAC.

## Incoerenze, lacune e domande aperte

**Risolte dal backend**

- ~~Tre totali diversi e totali per piattaforma costanti~~: valori, pesi e totali vengono dalle stesse posizioni (D4); in 3.3 il totale
  di ogni piattaforma è la somma delle sue righe.
- ~~Le posizioni della 3.3 non coincidono con quelle delle altre schermate~~: Home, 2.2, 3.3 e 3.4 leggono le stesse posizioni del conto
  attivo.
- ~~Prezzi diversi tra 3.4 e catalogo~~: il prezzo è quello del feed per tutte le schermate (la 3.6 si precompila con l'ultimo prezzo).
- ~~Target per posizione che sommano 91,3% e due fonti di target~~: il target vive sulla categoria (piano, 4.5); quello della posizione
  è derivato dal piano attivo.
- ~~Menu della 3.4 senza azioni~~: Sposta, Esporta ed Elimina funzionano (vedi sotto per "Sposta").
- ~~3.6 e 3.7 non salvano nulla~~: la 3.6 registra la transazione o crea la posizione; la 3.7 crea e conferma un import.
- ~~"Comprato su" con quattro venue fisse~~: menu dinamico con i collegamenti del conto per primi.
- ~~Vendita senza controllo della quantità~~, ~~commissioni negative~~, ~~data senza controllo~~, ~~data predefinita scritta nel codice~~.
- ~~Asset fuori catalogo impossibili~~: "aggiungila/aggiungilo a mano" apre il modulo per conti, depositi e altri beni.
- ~~"Nuovo movimento" apre un modulo titoli~~: sui conti apre un foglio Entrata / Uscita.
- ~~Sincronizzazione finta della 3.3~~ in parte: chiama davvero il server, che però aggiorna solo la data (vedi sotto).

**Ancora aperte**

- **Non esiste una procedura di collegamento**: in 3.2 toccare un istituto registra il collegamento con il primo metodo del catalogo,
  senza chiave, consenso o file. Il "Rinnova" PSD2 sposta solo la scadenza. "Oltre 400 istituti integrati" è un sottotitolo fisso.
- **Sincronizzazione senza dati**: `POST …/sync` segna "aggiornato ora" ma non scarica nulla; "Verificato: la chiave non può muovere
  soldi" dipende da `verifiedReadOnly`, che nessun flusso imposta.
- **3.7 legge sempre lo stesso screenshot di esempio** (`data/ai-import.fallback.ts`): nessun endpoint legge immagini; "Importa un altro
  screenshot" rilegge le stesse righe. "Importa" dalla card di un collegamento CSV apre comunque l'import da screenshot di Kraken, anche
  se il server ora legge i CSV (`/imports/csv`, non collegato in UI).
- **Precedenza tra fonti**: sincronizzazione API, aggiornamento manuale e import da screenshot sulla stessa piattaforma non hanno una
  regola (proposta: la sincronizzazione API prevale; manuale e screenshot solo per le piattaforme senza API).
- **"Sposta su un altro conto"** cambia la piattaforma della posizione, non il conto. Manca lo spostamento tra conti (coppia
  `transfer_out` / `transfer_in`).
- **3.6 "Passo 3 di 3" senza il passo 1**: si arriva al passo 3 direttamente.
- **PAC** è solo un tipo di operazione: mancano importo, frequenza e giorno; l'endpoint `recurring-investments` esiste ma non è usato, e
  il PAC delle posizioni non è collegato alle voci del piano mensile (4.4) se non quando la voce viene spuntata (vedi area 4).
- **Regalo**: nessun campo per il costo fiscale né per il donante (rilevante per i conti dei figli, 8.6).
- **3.3**: nessun collegamento alla 3.1 né alla 3.7.
- **3.5 dal costruttore del piano (4.2)**: scegliere uno strumento porta a registrare un acquisto, non ad aggiungerlo al piano.
- **Filtro "TER < 0,25%"** non filtra; i filtri delle caratteristiche valgono solo per gli ETF, senza dirlo; UCITS è dedotto dal nome o
  dall'ISIN.
- **Valute**: gli strumenti in USD mostrano il prezzo con "€"; va verificato che le quotazioni dei feed siano sempre convertite in euro.
- **Grafico e target della 3.4 calcolati nel client** (ricostruzione dalle transazioni, target derivato dalle voci del piano); la
  tolleranza per posizione (`max(15% del target, 0,2 pt)`) è diversa da quella per categoria del piano (±2 pt).
- **Stime fiscali della 3.6 nel client**, diverse dalla logica del server (`domain/tax.rs`): la Tobin viene sottratta anche nella
  vendita, il regime amministrato al 26% è dato per scontato anche per i broker esteri, il bollo è mostrato tra "i costi
  dell'operazione" ma è annuale.

**Rischi (sicurezza, privacy, regolamentari)**

- **Chiavi API**: quando arriveranno, vanno salvate cifrate (vault o KMS), con accesso solo del worker di sincronizzazione, rotazione,
  revoca e audit. La promessa "Verificato: la chiave non può muovere soldi" va mantenuta con un controllo reale; una chiave con permessi
  di trading o prelievo va rifiutata.
- **PSD2**: l'accesso alle informazioni dei conti è un servizio regolamentato. Serve una licenza AISP propria o un fornitore autorizzato.
  Il consenso di 180 giorni e il rinnovo con autenticazione forte non si possono simulare lato app, come oggi fa il "Rinnova".
- **"Elaborato sul dispositivo, poi eliminato"** (3.7): oggi non c'è nessun lettore, né sul dispositivo né in cloud. Se l'estrazione
  avverrà su un modello AI in cloud, la frase andrà cambiata; servono base giuridica GDPR, informativa, cancellazione verificabile,
  nessun uso per l'addestramento e coerenza con "Privacy AI" (1.10).
- **Fiscalità**: le stime della 3.6 vanno accompagnate da un'avvertenza ("stima, non consulenza fiscale") o spostate sul server.
- **Conti condivisi**: risolto il controllo dei permessi. Chi ha sola lettura non vede le azioni di scrittura e il server rifiuta le
  chiamate senza `portfolio.write`.
- **Integrità dello storico**: le transazioni sono append-only con storni (`reversalOf` / `reversedBy`); la 3.4 le mostra come
  "annullato".
