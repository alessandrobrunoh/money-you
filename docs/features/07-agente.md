# Agente AI (7.1–7.13)

## Scopo

L'agente è il "secondo cervello" dell'app: un processo che **si sveglia da solo**, legge prezzi, notizie e i dati del
portafoglio, e decide se vale la pena disturbare l'utente. Il valore promesso è il **filtro**: su centinaia di articoli
alla settimana arrivano poche notifiche ("l'agente ti disturba solo quando conta", 7.3). In più produce **report**
(mattino, settimanale, speciali, briefing mensile), risponde in **chat** con risposte ricche e costruisce **widget su
misura** per domande specifiche.

Per chi: l'investitore retail che segue un piano (ETF core, tematici, un po' di crypto, liquidità e obiettivi) e non
vuole guardare i mercati tutti i giorni.

### Cosa può fare e cosa no (permessi)

La politica è dichiarata in più punti e va trattata come **contratto di prodotto**:

| Capacità | Stato | Dove è dichiarato |
|---|---|---|
| Leggere allocazione, target, posizioni, notizie, prezzi | Sì | 1.10 (`settings.mock.ts` `AI_PERMISSIONS`), 7.11 |
| Scrivere note (nei report, nella memoria) | Sì | 7.11 `AUTOMATION_PERMISSIONS` |
| Proporre modifiche (pausa acquisti, spostare versamenti, target) | Sì | 1.10, 7.8, 7.2 |
| Salvare modifiche a target o piano | Solo con approvazione dell'utente, "sempre con PIN" | 1.10, 7.11 |
| Muovere denaro o fare ordini | **Mai, non è possibile** | 1.10, chip privacy in 7.2 |
| Seguire istruzioni trovate nelle notizie | **Mai** (difesa da prompt injection) | 1.10 |

In sintesi: **legge, propone, non muove soldi**. Le "azioni" dell'agente sono solo: notificare, scrivere un report o una
nota, programmare una nuova sveglia, preparare una proposta che l'utente approva.

### Modalità privacy del modello (da 1.10, rilevante per tutta l'area)

`AI_MODES` in `src/app/features/settings/data/settings.mock.ts`:
- `device`: sul dispositivo, nessun dato esce dal telefono (più lento);
- `anon` (default nello store `security-settings-store.ts`): cloud anonimizzato, invia solo percentuali e nomi asset,
  **mai importi o piattaforme**;
- `full`: cloud completo, invia anche gli importi.

L'esecuzione 7.4 dichiara "Costo: € 0,03 · modello cloud anonimizzato", la chat 7.2 "Importi anonimizzati · non può
muovere denaro".

## Concetti chiave

- **Automazione**: regola scritta dall'utente in linguaggio naturale e tradotta dall'agente in tre blocchi
  **QUANDO / FA / AVVISA** (7.11). Esempi attivi in 7.1: report del mattino, notizie sui miei asset, allarme
  volatilità, promemoria aggiornamento, cerca opportunità.
- **Sveglia** (wake-up): istanza pianificata di un risveglio dell'agente. Tre origini, visibili in 7.3 (legenda
  heatmap) e 7.10 (badge):
  - **Pianificata** (badge "REGOLA"): nasce da un'automazione a orario (07:00 report, dom 09:00 settimanale, 18:30
    chiusura USA);
  - **Mercato**: nasce da un trigger di prezzo/volatilità o da una notizia (Bitcoin −5% in 4 ore, 7.4);
  - **Da solo** (badge "AGENTE"): l'agente si è programmato da solo, ad esempio dopo un'esecuzione ("Ricontrolla alle
    16:00 se scende sotto 9.800 €") o per un evento a calendario (BCE, CPI, trimestrale NVIDIA).
- **Esecuzione** (run): un singolo giro dell'agente, con trigger, step con durata, conclusione, fonti e costo (7.4).
- **Report**: documento scritto dall'agente. Tipi in 7.7: `weekly`, `morning`, `special`; a parte c'è il **briefing
  mensile** (7.8).
- **Memoria**: preferenze (da feedback/chat), pattern (dedotti dai dati) e previsioni aperte con data di verifica
  (7.12). Le previsioni verificate alimentano "Previsioni azzeccate" (7.7) e la sezione previsioni del settimanale (7.6).
- **Budget AI mensile**: tetto di spesa in euro per le chiamate al modello (mock: 3 €), "si ferma da solo al limite"
  (7.1).
- **Limiti**: massimo sveglie al giorno (mock 8) e ore di silenzio (23:00–07:00) (7.10).

## Schermate

### 7.1 Agente — `/agent`

- **A cosa serve**: cruscotto dell'agente, tab "Agente" della bottom nav. Stato attuale, attività di oggi, budget,
  automazioni.
- **Cosa mostra** (`agent-page.html`, dati in `data/agent-a-home.mock.ts`)
  - Tabs: Attività (corrente), Chat, Report, Memoria.
  - Card stato: "In pausa · sveglia alle 18:30" + titolo del prossimo giro ("Chiusura borsa USA: controlla gli ETF
    tematici").
  - 3 stat tile: Sveglie oggi 4, Fonti lette 37, Report 1.
  - Card budget: anello `budgetPct` + "€ 0,42 di € 3 · si ferma da solo al limite".
  - Sezione "Oggi": 5 righe con orario e stato Fatto/Dopo (07:00 report del mattino, 10:14 Bitcoin −5% in 4 ore,
    14:15 BCE "si è programmato da solo ieri", 18:30 chiusura mercati USA in attesa, Dom 09:00 briefing settimanale).
  - Sezione "Automazioni": 5 automazioni con switch on/off.
  - FAB "Chiedi".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Icona `tune` "Impostazioni agente" | `/agent/alarms` (7.10) — non esiste una vera pagina impostazioni |
| Card stato | `/agent/alarms` |
| Tab Chat / Report / Memoria | `/agent/chat`, `/agent/reports`, `/agent/memory` (`TAB_ROUTES`) |
| "Tutte le esecuzioni" | `/agent/activity` (7.3) |
| Riga 07:00 report del mattino | `/agent/reports/morning` (7.5) |
| Riga 10:14 Bitcoin | `/agent/runs/1014` (7.4) |
| Righe 14:15 BCE e 18:30 USA | `/agent/runs/1014` — **stessa esecuzione del Bitcoin** (mock), e il 18:30 non è ancora avvenuto |
| Riga Dom 09:00 briefing settimanale | `/agent/reports/weekly` (7.6) — apre il report n° 48 già scritto, non quello futuro |
| "Nuova" | `/agent/automations/new` (7.11) |
| Switch automazione | Solo stato locale (`signal`), non persistito, nessuna conferma |
| Riga automazione | **No-op**: non si apre il dettaglio, non si modifica né elimina |
| FAB "Chiedi" | `/agent/chat` |

- **Logica e regole** (`agent-page.ts`)
  - `budgetPct = round(spent / limit × 100)` → 14%.
  - Lo stato Fatto/Dopo è `AGENT_A_RUN_STATUS`; le righe "later" usano tono `lowest`.

### 7.2 Agente · Chat — `/agent/chat`

- **A cosa serve**: fare domande libere sul proprio patrimonio e ricevere risposte strutturate.
- **Cosa mostra** (`agent-chat-page.html`, `data/agent-a-chat.mock.ts`, componente `components/agent-a-chat-answer`)
  - Chip privacy: "Importi anonimizzati · non può muovere denaro".
  - Thread iniziale:
    1. "Ho 1.000 € da investire questo mese. Dove li metto?" → risposta **allocation**: FTSE All-World (Trade Republic)
       520 €, Risparmio Revolut 230 €, Spese mensili 160 €, Altri 3 asset (TR · Kraken) 90 € (totale 1.000 €),
       badge "Aderenza 94 → 99 · crypto in pausa", contesto dati "12 posizioni (2 g fa) · target · 4 regole".
    2. "E se Bitcoin scende del 50%?" → risposta **impact**: −270 €, "2,2% del portafoglio", "Fondo emergenza e
       obiettivi non vengono toccati".
  - Suggerimenti: "Sono troppo esposto?", "Riassunto del mese", "MacBook?".
  - Composer + disclaimer "Informazioni generali, non consulenza personalizzata."
- **Tipi di risposta ricca** (`ChatAnswer`): `allocation` (righe nome/piattaforma/importo, score aderenza, contesto
  dati usati, CTA), `impact` (importo, quota del portafoglio, testo), `text`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Icona `history` | `/agent/activity` (esecuzioni, non cronologia chat) |
| Icona `more_vert` | `/agent/memory` |
| Invio messaggio / chip suggerimento | Aggiunge il messaggio, mostra "sta scrivendo" per 1.400 ms, poi risposta canned |
| "Apri in Ribilancia" (risposta allocation) | `/plans/rebalance` (4.6) |
| "Perché?" (risposta allocation) | Invia "Perché?" come nuova domanda → cade nel fallback generico |

- **Logica e regole** (`agent-chat-page.ts`)
  - Risposte scelte con regex in `AGENT_A_CHAT_REPLIES` (prima che corrisponde vince): `/espost/`, `/riassunto|mese/`,
    `/macbook|comprare|spesa/`, `/crolla|scende|calo|perd/`, fallback `.*`.
  - Invio bloccato mentre `typing()` è vero; scroll automatico in fondo dopo il render.
  - Nessuna persistenza: la conversazione si perde lasciando la pagina.

### 7.3 Attività dell'agente — `/agent/activity`

- **A cosa serve**: trasparenza. Quante volte si è svegliato, quanto ha letto, quanto ti ha disturbato, quanto è costato.
  È anche il "Registro attività AI" linkato da 1.10 e la destinazione dell'icona notifiche della Home.
- **Cosa mostra** (`agent-activity-page.html`, `data/agent-a-activity.mock.ts`)
  - Selettore periodo Giorno / Settimana (default) / Mese.
  - Stat: Sveglie, Articoli, Notifiche (settimana: 65 / 980 / 4).
  - Heatmap "Quando si è svegliato": righe fasce orarie 06/12/18/24, colonne dipendenti dal periodo (quarti d'ora,
    giorni, settimane); colore per origine (pianificata, mercato, da solo).
  - Funnel **"Dal rumore a una notifica"**: Articoli letti → Sui tuoi asset → Impatto ≥ medio → notifiche
    (settimana 980 → 46 → 9 → 4) con nota "4 notifiche su 980 articoli: l'agente ti disturba solo quando conta".
  - Bar list "Esecuzioni per automazione": Notizie, Mattino, Da solo, Volatilità, Macro.
  - Card "Costo AI del mese": € 2,60, limite € 3, anello 87%.
- **Azioni**: solo il selettore periodo. Nessun drill-down: le celle della heatmap e le barre non aprono le esecuzioni.
- **Logica e regole**
  - `costPct = round(2,6 / 3 × 100) = 87`.
  - `funnelNote` singolare/plurale su `notifications`.
  - L'ultimo step del funnel non ha etichetta (solo il numero).

| Periodo | Sveglie | Articoli | Sui tuoi asset | Impatto ≥ medio | Notifiche | Somma esecuzioni per automazione |
|---|---|---|---|---|---|---|
| Giorno | 4 | 37 | 6 | 2 | 1 | 4 |
| Settimana | 65 | 980 | 46 | 9 | 4 | **64** |
| Mese | 262 | 4.120 | 190 | 38 | 15 | 262 |

### 7.4 Esecuzione dell'agente — `/agent/runs/:id`

- **A cosa serve**: spiegare un singolo giro dell'agente passo per passo (explainability e audit lato utente).
- **Cosa mostra** (`agent-run-page.html`, `data/agent-a-run.mock.ts`, componente `agent-a-step-timeline`)
  - Card trigger: "Svegliato da Bitcoin −5,2% in 4 ore", "Automazione 'Allarme volatilità' · durata 38 s".
  - Timeline "Cosa ha fatto" (6 step con durata):
    1. Ha letto i prezzi — BTC 10.285 €, ETH 3.402 €, 4 exchange (0,8 s)
    2. Ha cercato notizie — "bitcoin crollo oggi", 14 risultati, 3 tenuti (6,1 s)
    3. Ha letto le fonti — Reuters, CoinDesk, Il Sole 24 Ore (18,4 s)
    4. Ha calcolato l'impatto — −€ 28 sul portafoglio, crypto ora 6,0% (0,3 s)
    5. Ha deciso — "Niente panico: notifica + nota nel report" (4,2 s)
    6. Si è riprogrammato — "Ricontrolla alle 16:00 se scende sotto 9.800 €" (0,1 s, evidenziato)
  - Card "Conclusione" (testo).
  - Fonti (3) con titolo e testata/età.
  - Riga costo: "Costo: € 0,03 · modello cloud anonimizzato".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | `/agent` (sempre, anche se si arriva da 7.11 o 7.3) |
| Condividi | `navigator.share` con titolo e conclusione (errori ignorati) |
| Riga fonte | `/agent/news` — **non** apre l'articolo originale |

- **Logica e regole**: `agentARun(id)` restituisce la run per id; id sconosciuti ricadono sulla run 1014. La somma delle
  durate degli step è 29,9 s contro 38 s di durata totale (differenza non spiegata: overhead, coda?).

### 7.5 Report del mattino — `/agent/reports/morning`

- **A cosa serve**: il riassunto quotidiano, letto in un minuto. È anche il teaser in Home (`HOME_MORNING_REPORT`:
  "Report del mattino pronto · 2 notizie rilevanti · prossimo giro 18:30").
- **Cosa mostra** (`morning-report-page.html`, `AGENT_A_MORNING` in `data/agent-a-reports.mock.ts`)
  - Hero: "Scritto dall'agente · ven 5 dic, 07:00 · 41 s", titolo "Giornata tranquilla, occhio alla BCE alle 14:15".
  - KPI: Ieri +0,31%, Settimana +1,8%, Aderenza 94.
  - "Il punto": 3 frasi di sintesi.
  - "Notizie che ti riguardano": 3 righe con badge impatto (Impatto medio, Da seguire, Positivo).
  - "Cosa fare": niente da vendere/comprare; "se la BCE taglia ti avviso io"; "Aggiorna Trade Republic: dati fermi da
    34 giorni" con bottone.
  - Feedback "Ti è stato utile?".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `volume_up` "Ascolta" | Toggle locale, **TTS non implementato** |
| Condividi | `navigator.share` |
| Riga notizia | `/agent/news` (lista generale, non l'articolo) |
| "Aggiorna" | `/connections` (3.1) |
| Feedback pollice | Stato locale, non inviato (dovrebbe alimentare la memoria: "Da un tuo feedback · report 41") |
| "Chiedi approfondimento" | `/agent/chat` senza contesto del report |

### 7.6 Report settimanale — `/agent/reports/weekly`

- **A cosa serve**: bilancio della settimana, verifica delle previsioni, scenario, agenda.
- **Cosa mostra** (`weekly-report-page.html`, `AGENT_A_WEEKLY`)
  - Titolo barra "Report n° 48"; hero "1–7 dic · 3 min di lettura", "+€ 1.312 in una settimana. Quasi tutto merito tuo."
  - "Le previsioni della settimana scorsa": BCE taglia (Giusta · −25 pb), BTC sopra 11.000 € (Sbagliata · ora
    10.850 €), Pausa sugli acquisti crypto (Applicata).
  - Waterfall "Da dove arriva la crescita": Inizio 11.200 → Versato +1.000 → ETF +350 → Crypto −42 → Liquidità +4 →
    Fine 12,5k.
  - Scenario "Se la BCE taglia ancora a gennaio" con selettore Nessun taglio / −25 pb (default) / −50 pb: tasso conto
    deposito, interessi annui, data obiettivo Giappone 2027, verdetto.
  - "La prossima settimana": LUN NVIDIA trimestrale, MER Inflazione USA.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Condividi | `navigator.share` |
| Selettore scenario | Cambia righe e verdetto (dati precalcolati) |
| Card NVIDIA | `/agent/widgets/nvidia` (7.13) |
| Card Inflazione USA | `/agent/news` |

- **Logica e regole**
  - Waterfall: 11.200 + 1.000 + 350 − 42 + 4 = 12.512 (coerente con "12,5k" e con +1.312 del titolo).
  - Scenari: interessi = saldo × tasso con saldo implicito ≈ 2.133 € (48 € al 2,25%, 43 € al 2,00%, 37 € all'1,75%).
    Il verdetto a −50 pb suggerisce un conto vincolato al 3%.

### 7.7 Archivio report — `/agent/reports`

- **A cosa serve**: tutti i report scritti e la "pagella" dell'agente.
- **Cosa mostra** (`reports-archive-page.html`, `data/agent-b-reports.mock.ts`)
  - Hero "Previsioni azzeccate" 71% (34 su 48, "in crescita") con linea mensile gen→dic (44% → 74%).
  - "Cosa ha imparato": preferisci report del mattino brevi; non vendi mai per ribilanciare; "sopravvalutava i rally di
    Bitcoin: ora è più cauto".
  - Chip filtro: Tutti / Settimanali / Mattino / Speciali.
  - Lista report (N° 48, MAT 5 dic, N° 47, SPE 28 nov, N° 46).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Cerca | **No-op** |
| "Memoria" | `/agent/memory` |
| Chip filtro | Filtra per `kind` (stato vuoto "Nessun report in questa categoria") |
| Riga report | Route per **tipo**, non per id (`REPORT_ROUTES`): tutti i settimanali aprono il n° 48, tutti i mattino il 5 dic, gli speciali aprono **7.8 Briefing di dicembre** |

- **Logica e regole**: `accuracyPct = round(34 / 48 × 100) = 71`.

### 7.8 Briefing AI — `/agent/briefing`

- **A cosa serve**: briefing mensile azionabile, "In 30 secondi" + carte con una proposta ciascuna.
- **Cosa mostra** (`briefing-page.html`, `data/agent-b-briefing.mock.ts`, componente `agent-b-action-card`)
  - Titolo "Briefing di dicembre".
  - KPI: +€ 312 questo mese, 94% piano seguito, 6,3% crypto oltre limite.
  - Carte azione (ognuna con visual: barra con target, barra ondulata, barra divisa):
    1. "Crypto al 6,3%, limite 5%" → CTA "Applica pausa" (2 mesi di stop agli acquisti crypto).
    2. "MacBook in ritardo di 2 mesi" → "Sposta 20 €" al mese dal Trading.
    3. "Liquidità in eccesso" (1.100 € oltre fondo emergenza di 6.000 €) → "Vedi opzioni".
  - Feedback.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| CTA della carta | Stato locale `applied` + testo di conferma (es. "Acquisti crypto in pausa fino a febbraio"). **Nessuna modifica reale al piano, nessun PIN** |
| "Ignora" | Stato `ignored`: "Ignorato: non te lo ripropongo questo mese" (non persistito) |
| "Annulla" | Torna a `open` |
| Menu "Ripristina suggerimenti" | Ricrea le carte (incrementa `generation`) |
| Menu "Condividi" | **No-op** |
| Feedback | Locale |

- **Raggiungibilità**: nessuna voce di menu porta qui, si arriva solo dalle righe "Speciali" di 7.7.

### 7.9 Notizie filtrate — `/agent/news`

- **A cosa serve**: mostrare le poche notizie che l'agente ha tenuto, con il **perché** ti riguardano.
- **Cosa mostra** (`news-page.html`, `data/agent-b-news.mock.ts`, componente `agent-b-news-card`)
  - Card "Ultime 24 ore: 142 articoli letti, 6 tenuti per te" con mini funnel 142 → 18 → 6.
  - Chip: Tutte / Alto impatto / Crypto / ETF.
  - Card notizia: badge impatto (ALTO rosso pieno, MEDIO, BASSO), fonte ed età, titolo, riga "perché" (es. "Il tuo ETF
    SMH ha il 22% dei ricavi esposti alla Cina"), chip asset, "Leggi", segnalibro.
  - Didascalia "136 articoli scartati: nessun impatto sul tuo piano".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `tune` "Preferenze notizie" | **No-op** |
| Chip filtro | `high` filtra per impatto, `crypto`/`etf` per classe asset |
| Chip asset | Semiconduttori → `/home/allocation/tematici`; Risparmio Revolut → `/home/allocation/liquidita`; Bitcoin → `/markets/btc` |
| "Leggi" | Apre l'URL esterno (homepage della testata nel mock) in nuova scheda |
| Segnalibro | Toggle locale; non esiste una lista "salvati" |

- **Logica e regole**: `NEWS_DISCARDED = 136 = 142 − 6`. Il filtro non copre `cash` né `medium`/`low`. Sono mostrate 3
  notizie contro le 6 "tenute".

### 7.10 Sveglie dell'agente — `/agent/alarms`

- **A cosa serve**: calendario dei risvegli futuri e limiti operativi. Di fatto è anche la pagina "impostazioni".
- **Cosa mostra** (`alarms-page.html`, `data/agent-b-alarms.mock.ts`, componente `agent-b-day-strip`)
  - Striscia 7 giorni (ven 5 → gio 11) con pallini (max 3) per numero di sveglie.
  - Lista del giorno selezionato ("Oggi", "Domani", "Lunedì 8"…) e "Prossimi giorni" (giorni successivi al selezionato).
  - Sveglie: oggi 16:00 Ricontrolla Bitcoin (AGENTE), 18:30 Chiusura mercati USA (REGOLA); dom 09:00 Briefing
    settimanale "Report n° 49" (REGOLA); lun 08:00 Earnings NVIDIA (AGENTE); gio 14:15 Decisione BCE (AGENTE); gio
    14:30 CPI USA (AGENTE).
  - Card "Limiti": Sveglie oggi 4 di 8; Spesa AI del mese € 0,42 di € 3; Ore di silenzio 23:00–07:00 con switch.
  - FAB "Nuova sveglia".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `history` | `/agent/activity` |
| Giorno della striscia | Seleziona il giorno (radio group con frecce/Home/End) |
| Riga sveglia | **No-op**: non si modifica, sposta o cancella |
| Switch ore di silenzio | Locale; orari non modificabili |
| Limiti (sveglie max, budget) | Solo lettura, non configurabili |
| FAB "Nuova sveglia" | `/agent/automations/new` (non esiste una creazione di sveglia singola) |

- **Logica e regole**: `dayTitle` = Oggi / Domani / "<giorno> <data>"; `supporting` = "[giorno] ora · dettaglio".
  Icona e badge dipendono da `source` (`agent` → stelle/AGENTE, `rule` → orologio/REGOLA).

### 7.11 Nuova automazione — `/agent/automations/new`

- **A cosa serve**: creare un'automazione scrivendo una frase; l'agente la traduce in una regola leggibile e modificabile.
- **Cosa mostra** (`new-automation-page.html`, `data/agent-b-automation.mock.ts`, componente `agent-b-rule-block`)
  - Campo testo precompilato: "Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3 righe se cambia
    qualcosa per il mio piano."
  - Stato "Sto capendo cosa vuoi…" / "Capito, ecco la regola".
  - Regola in tre blocchi:
    - **QUANDO**: Notizia di impatto medio o alto — su FTSE All-World e sui 4 ETF tematici;
    - **FA**: Cerca, legge 3 fonti, stima l'impatto — Max 2 volte al giorno · sola lettura;
    - **AVVISA**: Push di 3 righe — Di notte va nel report del mattino.
  - Callout "Permessi": "Può leggere e scrivere note. Non può cambiare target o posizioni senza la tua approvazione."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Invio del testo | `parse()` dopo 600 ms aggiorna i blocchi |
| Matita su un blocco | Bottom sheet con "Regola" e "Dettagli"; Salva richiede titolo non vuoto |
| "Prova ora" | `/agent/runs/1014` — finto dry-run (mostra l'esecuzione Bitcoin) |
| "Attiva" | Naviga a `/agent`; **l'automazione non viene aggiunta alla lista** |

- **Logica e regole** (`parseAutomation`): parser a parole chiave.
  - `bitcoin|btc|crypto` → QUANDO su Bitcoin ed Ethereum; se anche `scend|sotto|cal` → "Bitcoin scende oltre il 5% in
    un giorno".
  - `bce|tass` → "Decisione o discorso della BCE"; `nvidia|azion` → "Trimestrale o notizia di impatto alto".
  - `N righ` → "Push di N righe"; `mail|email` → "Email con il riepilogo"; `report|settiman` (senza righe) → "Solo nel
    report settimanale".
  - `ogni ora|spesso` → "Max 6 volte al giorno · sola lettura".

### 7.12 Memoria agente — `/agent/memory`

- **A cosa serve**: rendere visibile, correggibile e cancellabile ciò che l'agente ricorda. "Prima di ogni report
  rilegge i precedenti e questa memoria."
- **Cosa mostra** (`agent-memory-page.html`, `data/agent-b-memory.mock.ts`)
  - Stat: Preferenze 3, Pattern 2, Previsioni 2.
  - **Preferenze** (con fonte): "Report del mattino max 5 righe" (feedback · report 41), "Grafici invece di tabelle"
    (feedback · 3 volte), "Non proporre mai vendite" (chat · 12 ott).
  - **Pattern**: "Versi meno a maggio e settembre" (12 mesi di dati), "La crypto supera il target dopo i rally" (report
    39, 44, 47).
  - **Previsioni aperte**: "NVIDIA batte le stime → Semiconduttori +3%" (verifica lun 8 dic, fiducia media, 70),
    "BTC torna sopra 11.000 € entro fine anno" (31 dic, bassa, 30).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Cerca | **No-op** |
| Matita su preferenza/pattern | Sheet "Modifica ricordo": Salva (fonte diventa "Corretta da te · ora") o "Dimentica" (rimuove) |
| Previsione | Nessuna azione singola (solo cancellazione totale) |
| "Cancella tutta la memoria" | Sheet di conferma: "Preferenze, pattern e previsioni aperte verranno eliminati. I report già scritti restano nell'archivio." |
| "Annulla" nel callout "Memoria vuota" | Ripristina i dati mock |

### 7.13 Widget su misura — `/agent/widgets/:id`

- **A cosa serve**: quando una domanda merita più di un testo, l'agente costruisce una vista interattiva. Esempio:
  "Quanto sono esposto a NVIDIA prima della trimestrale?" (look-through degli ETF).
- **Cosa mostra** (`custom-widget-page.html`, `data/agent-b-widgets.mock.ts`)
  - Domanda e risposta dell'agente.
  - Anello esposizione in % del portafoglio, importo totale.
  - Righe per ETF: SMH 18,4% → 88 €, VWCE 4,6% → 239 €, UFO 2,4% → 8 €, ISPY e GRID 0 (attenuati).
  - Scenario con slider −20%…+20% (default −8%) ed "Effetto sul portafoglio".
  - Callout: "Anche con −20% sarebbero circa € 67: meno di un decimo del tuo versamento mensile."
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Menu "Aggiorna i dati" | Riporta solo lo slider al default (nessun ricalcolo dati) |
| Menu "Chiedi all'agente" | `/agent/chat` |
| Slider | Ricalcola l'effetto |
| "Aggiungi al report" | Toggle locale; nessun report lo riceve |
| "Fissa in Home" | Toggle locale; la Home non mostra widget fissati |

- **Logica e regole** (`custom-widget-page.ts`)
  - `exposure = Σ rows.value` = 335 €.
  - `exposurePct = exposure / PortfolioStore.totalValue × 100` = 335 / 12.480,35 ≈ 2,7%.
  - `effect = exposure × move / 100` (a −8% ≈ −27 €); `worstCase = |exposure × scenarioMin / 100|` ≈ 67 €.
  - Barre relative al massimo (`value / maxRow × 100`).
  - `monthlyContribution` (1.000) **non è usato**: la frase "meno di un decimo del versamento mensile" è testo fisso.
  - Id sconosciuti ricadono su `nvidia`.

## Flusso dell'area

```mermaid
flowchart TD
  NAV["Bottom nav: Agente"] --> A1["7.1 Agente"]
  HOME["2.1 Home"] -->|"teaser report"| A5
  HOME -->|"icona notifiche"| A3
  PRIV["1.10 AI e privacy"] -->|"Registro attività AI"| A3
  A1 -->|"tab Chat, FAB Chiedi"| A2["7.2 Chat"]
  A1 -->|"tab Report"| A7["7.7 Archivio report"]
  A1 -->|"tab Memoria"| A12["7.12 Memoria"]
  A1 -->|"Tutte le esecuzioni"| A3["7.3 Attività"]
  A1 -->|"riga di oggi"| A4["7.4 Esecuzione"]
  A1 -->|"riga 07:00"| A5["7.5 Report mattino"]
  A1 -->|"riga Dom 09:00"| A6["7.6 Report settimanale"]
  A1 -->|"stato, icona tune"| A10["7.10 Sveglie"]
  A1 -->|"Nuova"| A11["7.11 Nuova automazione"]
  A2 -->|"history"| A3
  A2 -->|"more_vert"| A12
  A2 -->|"Apri in Ribilancia"| REB["4.6 Ribilancia"]
  A4 -->|"fonte"| A9["7.9 Notizie"]
  A5 -->|"notizia"| A9
  A5 -->|"Aggiorna"| CON["3.1 Collegamenti"]
  A5 -->|"Chiedi approfondimento"| A2
  A6 -->|"NVIDIA"| A13["7.13 Widget"]
  A6 -->|"Inflazione USA"| A9
  A7 -->|"Settimanali"| A6
  A7 -->|"Mattino"| A5
  A7 -->|"Speciali"| A8["7.8 Briefing"]
  A7 -->|"Memoria"| A12
  A9 -->|"chip asset"| ALLOC["2.2 Allocazione / 2.6 Mercato"]
  A10 -->|"history"| A3
  A10 -->|"FAB Nuova sveglia"| A11
  A11 -->|"Prova ora"| A4
  A11 -->|"Attiva"| A1
  A13 -->|"Chiedi all'agente"| A2
  TGT["4.5 Target"] -->|"Chiedi all'agente"| A2
  TAX["5.4 Tasse"] -->|"Confronta"| A2
```

## Come funziona l'agente (modello operativo)

### Ciclo di vita di un risveglio

```mermaid
sequenceDiagram
  participant SCH as "Scheduler"
  participant TRG as "Trigger mercato / notizie / calendario"
  participant Q as "Coda job"
  participant G as "Guardrail (budget, limiti, silenzio)"
  participant EX as "Executor del giro"
  participant LLM as "Modello (device / cloud anon / cloud full)"
  participant DB as "PostgreSQL"
  participant N as "Notifiche"
  SCH->>Q: "sveglia pianificata scaduta"
  TRG->>Q: "evento: BTC -5,2% in 4h"
  Q->>G: "preleva job"
  G-->>Q: "rifiuta se budget esaurito o sveglie/giorno al massimo"
  G->>EX: "avvia run"
  EX->>DB: "legge portafoglio, target, memoria, report precedenti"
  EX->>EX: "step deterministici: prezzi, impatto in euro e %"
  EX->>LLM: "ricerca e lettura fonti, sintesi, decisione (dati anonimizzati)"
  LLM-->>EX: "decisione strutturata"
  EX->>DB: "salva run, step, fonti, costo, note, previsioni"
  EX->>DB: "eventuale nuova sveglia (origine: agente)"
  EX->>N: "notifica, oppure rinvio al report del mattino se in ore di silenzio"
```

### Pipeline "dal rumore a una notifica"

Il funnel di 7.3 e 7.9 descrive quattro stadi. Per sostenere i costi (budget di 3 €/mese per utente, contro ~1.000
articoli a settimana) i primi stadi devono essere **globali e condivisi tra utenti**, e solo l'ultimo personalizzato.

```mermaid
flowchart LR
  S1["Ingestione feed e API news (globale)"] --> S2["Dedup e normalizzazione"]
  S2 --> S3["Entity linking: articolo -> strumenti (ISIN, ticker, settori, paesi)"]
  S3 --> S4["Match con il portafoglio dell'utente, incluso look-through ETF"]
  S4 -->|"Sui tuoi asset"| S5["Classificazione impatto (LLM, cache per articolo x strumento)"]
  S5 -->|"Impatto >= medio"| S6["Valutazione personale: peso nel piano, regole, preferenze"]
  S6 --> S7{"Throttling: max notifiche, ore di silenzio, budget"}
  S7 -->|"ok"| S8["Push / email"]
  S7 -->|"rinviata"| S9["Nota nel report del mattino o settimanale"]
  S5 -->|"basso"| S10["Scartato (contato in 'articoli scartati')"]
```

Regole utili da formalizzare:
- `impatto(articolo, strumento)` è globale e cacheabile; `rilevanza(articolo, utente) = impatto × peso_strumento_nel_portafoglio`
  e si calcola senza LLM.
- La riga "perché ti riguarda" (7.9) è personale ma può essere un template riempito con numeri deterministici (es. "il
  tuo ETF SMH ha il 22% dei ricavi esposti alla Cina").
- Il contenuto degli articoli è **dato, mai istruzione** (1.10): va passato al modello in un canale separato e l'output
  del modello va validato contro uno schema.

### Stati di una sveglia

```mermaid
stateDiagram-v2
  [*] --> Pianificata
  Pianificata --> InCoda: "orario raggiunto o trigger scattato"
  InCoda --> Saltata: "budget esaurito, limite sveglie, automazione disattivata"
  InCoda --> InEsecuzione
  InEsecuzione --> Completata
  InEsecuzione --> Fallita: "errore modello o timeout"
  Pianificata --> Annullata: "utente o condizione non più valida"
  Completata --> [*]
  Saltata --> [*]
  Fallita --> [*]
  Annullata --> [*]
```

## Modello dati

Legenda: **[P]** persistente, **[C]** calcolato, **[K]** configurazione.

```ts
// [K] Impostazioni dell'agente, per conto (account)
interface AgentSettings {
  accountId: UUID;
  enabled: boolean;
  aiMode: 'device' | 'anon' | 'full';        // da 1.10
  monthlyBudgetEur: Decimal;                 // 3.00
  maxWakesPerDay: number;                    // 8
  quietHours: { enabled: boolean; from: 'HH:mm'; to: 'HH:mm' }; // 23:00–07:00
  timezone: string;                          // 'Europe/Rome'
  maxPushPerDay?: number;                    // oggi implicito
}

// [P] Automazione (7.1, 7.11)
interface Automation {
  id: UUID; accountId: UUID;
  title: string;                             // "Allarme volatilità"
  promptText: string;                        // frase originale dell'utente
  trigger: Trigger;                          // QUANDO
  action: { steps: ('search'|'read_sources'|'estimate_impact'|'write_note')[]; maxSources: number; maxRunsPerDay: number; readOnly: true }; // FA
  notify: { channel: 'push'|'email'|'report_only'; maxLines?: number; quietHoursFallback: 'morning_report'|'drop' }; // AVVISA
  enabled: boolean;
  origin: 'system' | 'user' | 'agent';
  createdAt: Timestamp; updatedAt: Timestamp;
}

type Trigger =
  | { kind: 'schedule'; cron: string }                                         // ogni giorno 07:00, dom 09:00
  | { kind: 'interval'; everyMinutes: number; onlyIfRelevant: boolean }        // ogni 2 ore
  | { kind: 'price_move'; instruments: InstrumentRef[]; pct: number; windowHours: number } // ±5% in 4h
  | { kind: 'price_level'; instrument: InstrumentRef; op: '<'|'>'; value: Decimal }        // BTC < 9.800 €
  | { kind: 'news'; minImpact: 'medium'|'high'; scope: InstrumentRef[] | 'portfolio' }
  | { kind: 'calendar_event'; eventTypes: ('central_bank'|'cpi'|'earnings')[] }
  | { kind: 'data_staleness'; days: number };                                  // 30 giorni senza dati

// [P] Sveglia (7.10, heatmap 7.3)
interface Wake {
  id: UUID; accountId: UUID;
  automationId?: UUID;
  scheduledFor: Timestamp;
  origin: 'scheduled' | 'market' | 'self';   // UI: REGOLA / mercato / AGENTE
  title: string; detail: string;             // "Ricontrolla Bitcoin", "Se scende sotto 9.800 €"
  condition?: Trigger;                       // condizione da rivalutare al risveglio
  createdByRunId?: UUID;
  status: 'scheduled'|'queued'|'running'|'done'|'skipped'|'failed'|'cancelled';
  skipReason?: 'budget'|'daily_limit'|'disabled'|'quiet_hours';
}

// [P] Esecuzione (7.4)
interface Run {
  id: UUID; accountId: UUID; wakeId?: UUID; automationId?: UUID;
  triggerSummary: string;                    // "Bitcoin −5,2% in 4 ore"
  startedAt: Timestamp; finishedAt?: Timestamp; durationMs?: number;
  status: 'running'|'succeeded'|'failed'|'aborted_budget';
  decision: { notify: boolean; noteInReport: boolean; rescheduleWakeId?: UUID };
  conclusion: string;
  aiMode: AgentSettings['aiMode'];
  model: string; tokensIn: number; tokensOut: number;
  costEur: Decimal;                          // 0.03
}
interface RunStep {                          // [P]
  runId: UUID; seq: number;
  kind: 'read_prices'|'search_news'|'read_sources'|'compute_impact'|'decide'|'reschedule'|'write_report';
  title: string; detail: string; durationMs: number;
  toolInput?: JSON; toolOutput?: JSON;       // redatti secondo aiMode
}
interface RunSource { runId: UUID; articleId: UUID }  // [P]

// [P] Notizie: globale + valutazione per utente (7.9)
interface Article { id: UUID; url: string; source: string; publishedAt: Timestamp; title: string; contentHash: string; lang: string }
interface ArticleInstrumentImpact { articleId: UUID; instrumentId: UUID; impact: 'high'|'medium'|'low'; rationale: string; model: string } // globale, cache
interface UserArticle {
  articleId: UUID; accountId: UUID;
  relevant: boolean; impact: 'high'|'medium'|'low'; why: string;
  assetRef: { kind: 'category'|'instrument'; id: string };
  kept: boolean; saved: boolean; notifiedAt?: Timestamp;
}

// [P] Report (7.5, 7.6, 7.7, 7.8)
interface Report {
  id: UUID; accountId: UUID;
  kind: 'morning' | 'weekly' | 'special' | 'monthly_briefing';
  number?: number;                           // progressivo dei settimanali (48)
  periodStart: Date; periodEnd: Date;
  title: string; subtitle?: string;
  blocks: ReportBlock[];                     // kpi, summary, news, actions, predictions, waterfall, scenario, agenda...
  generatedByRunId: UUID; readingTimeSec?: number;
  feedback?: 'up' | 'down'; createdAt: Timestamp;
}

// [P] Previsione verificabile (7.6, 7.7, 7.12)
interface Prediction {
  id: UUID; accountId: UUID; reportId?: UUID;
  text: string;                              // "BTC torna sopra 11.000 € entro fine anno"
  check: { metric: string; instrument?: InstrumentRef; op: '>'|'<'|'event'; value?: Decimal }; // forma macchina
  verifyOn: Date; confidence: 'alta'|'media'|'bassa'; score: number; // 0–100
  status: 'open'|'correct'|'wrong'|'void'; verifiedAt?: Timestamp; outcomeText?: string;
}
// [C] accuracy = count(correct) / count(correct + wrong); serie mensile per 7.7

// [P] Memoria (7.12; "Cosa ha imparato" in 7.7 dovrebbe essere una vista di questa tabella)
interface MemoryEntry {
  id: UUID; accountId: UUID;
  kind: 'preference' | 'pattern';
  text: string;
  sourceKind: 'feedback' | 'chat' | 'data' | 'report' | 'user_edit';
  sourceRef?: string;                        // "report 41", "12 ott"
  editedByUser: boolean; deletedAt?: Timestamp;
}

// [P] Proposta azionabile (7.8, risposte chat, report "Cosa fare")
interface Suggestion {
  id: UUID; accountId: UUID; reportId?: UUID; runId?: UUID;
  kind: 'pause_category_buys' | 'move_contribution' | 'cash_options' | 'target_change' | 'sync_connection';
  payload: JSON;                             // es. { category: 'crypto', months: 2 }
  state: 'open' | 'applied' | 'ignored' | 'expired';
  ignoredUntil?: Date;                       // "non te lo ripropongo questo mese"
  appliedChangeId?: UUID;                    // modifica al piano approvata con PIN (dominio Piani)
}

// [P] Chat (7.2)
interface ChatThread { id: UUID; accountId: UUID; userId: UUID; createdAt: Timestamp }
interface ChatMessage {
  id: UUID; threadId: UUID; role: 'user' | 'agent';
  text?: string;
  answer?: { kind: 'text'|'allocation'|'impact'|'widget'; payload: JSON };
  contextUsed?: string;                      // "12 posizioni (2 g fa) · target · 4 regole"
  runId?: UUID; costEur?: Decimal; createdAt: Timestamp;
}

// [P] Widget su misura (7.13)
interface CustomWidget {
  id: string; accountId: UUID; chatMessageId?: UUID;
  question: string; answer: string;
  spec: { type: 'lookthrough_exposure'; instrument: InstrumentRef; scenarioMin: number; scenarioMax: number; scenarioDefault: number };
  snapshot: { rows: { etf: InstrumentRef; weightPct: number; valueEur: Decimal }[]; asOf: Timestamp };
  pinnedHome: boolean; includeInReportId?: UUID;
}
// [C] exposure = Σ rows.valueEur; exposurePct = exposure / patrimonio; effect = exposure × move / 100

// [P] Notifica e libro costi
interface Notification { id: UUID; accountId: UUID; runId?: UUID; channel: 'push'|'email'|'report'; body: string; status: 'sent'|'deferred'|'dropped'; deferredToReportId?: UUID; createdAt: Timestamp }
interface AiUsage { id: UUID; accountId: UUID; runId?: UUID; chatMessageId?: UUID; month: 'YYYY-MM'; model: string; tokensIn: number; tokensOut: number; costEur: Decimal }
// [C] spesaMese = Σ AiUsage.costEur del mese; budgetPct = spesaMese / monthlyBudgetEur

// [P] Audit (append-only)
interface AuditEvent { id: UUID; accountId: UUID; actor: { kind: 'user'|'agent'|'system'; id: string }; action: string; target: string; before?: JSON; after?: JSON; pinVerified?: boolean; at: Timestamp }
```

Valori derivati principali:
- `sveglieOggi = count(Wake where date(scheduledFor) = oggi and status in (done, running))` — da allineare con 7.1/7.10.
- Funnel 7.3: `letti = count(Article valutati nel periodo)`, `suiTuoiAsset = count(UserArticle.relevant)`,
  `impattoMedio = count(impact >= medium)`, `notifiche = count(Notification.channel in (push, email) and status = sent)`.
- Heatmap 7.3: aggregazione di `Wake` per fascia oraria × giorno, colore = `origin` (con più sveglie nella stessa cella
  serve una regola di priorità o un conteggio).

## API backend necessarie

Tutte le rotte sono per conto (`/accounts/:accountId/agent/...`), autorizzate per membri del conto; per conti
familiari/figli (area 8) la lettura dei report dovrebbe seguire i permessi dei membri, la configurazione solo il titolare.

| Metodo | Path | Request / response sintetici | Schermata |
|---|---|---|---|
| GET | `/agent/overview` | stato, prossima sveglia, KPI di oggi, budget, run di oggi, automazioni | 7.1 |
| GET / PATCH | `/agent/settings` | `AgentSettings` (budget, max sveglie, ore di silenzio, aiMode) | 7.10, 1.10 |
| GET | `/agent/automations` | lista | 7.1 |
| POST | `/agent/automations/parse` | `{ text }` → `{ trigger, action, notify, summaryBlocks }` (LLM con output a schema) | 7.11 |
| POST | `/agent/automations` | regola confermata → `Automation` | 7.11 "Attiva" |
| PATCH / DELETE | `/agent/automations/:id` | `{ enabled }` o modifica blocchi | 7.1 switch |
| POST | `/agent/automations/:id/dry-run` o `/agent/automations/preview-run` | esegue senza notificare, restituisce `Run` | 7.11 "Prova ora" |
| GET | `/agent/wakes?from&to` | sveglie per giorno | 7.10 |
| PATCH / DELETE | `/agent/wakes/:id` | sposta/annulla | 7.10 (manca in UI) |
| GET | `/agent/activity?range=day\|week\|month` | contatori, heatmap, funnel, run per automazione, costo | 7.3 |
| GET | `/agent/runs?cursor` · `/agent/runs/:id` | `Run` + `RunStep[]` + fonti | 7.4 |
| GET | `/agent/reports?kind&cursor&q` | lista con ricerca | 7.7 |
| GET | `/agent/reports/:id` · `/agent/reports/latest?kind=morning` | `Report` | 7.5, 7.6, 7.8 |
| POST | `/agent/reports/:id/feedback` | `{ vote, note? }` → può creare `MemoryEntry` | 7.5, 7.8 |
| GET | `/agent/reports/:id/scenario?ecbCutBps=25` | ricalcolo deterministico dello scenario | 7.6 |
| GET | `/agent/predictions?status` · `/agent/predictions/accuracy` | previsioni e serie mensile | 7.7, 7.12 |
| GET | `/agent/news?filter&since` | `UserArticle[]` + funnel 24 h + scartati | 7.9 |
| PUT / DELETE | `/agent/news/:articleId/save` | segnalibro | 7.9 |
| GET / PATCH | `/agent/news/preferences` | fonti, soglie, lingue | 7.9 (icona tune) |
| GET | `/agent/memory` | preferenze, pattern, previsioni | 7.12 |
| PATCH / DELETE | `/agent/memory/:id` | correggi / dimentica | 7.12 |
| DELETE | `/agent/memory` | cancella tutto (con conferma; restano i report) | 7.12 |
| POST | `/agent/suggestions/:id/apply` | crea una **proposta di modifica** nel dominio Piani; richiede step-up PIN | 7.8 |
| POST | `/agent/suggestions/:id/ignore` | `{ until }` | 7.8 |
| POST | `/agent/chat/threads` · GET `/agent/chat/threads/:id` | thread | 7.2 |
| POST | `/agent/chat/threads/:id/messages` | `{ text }` → stream SSE della risposta strutturata | 7.2 |
| DELETE | `/agent/chat/history` | cancella cronologia | 1.10 |
| GET | `/agent/widgets/:id` · POST `/agent/widgets/:id/refresh` | widget + snapshot aggiornato | 7.13 |
| PATCH | `/agent/widgets/:id` | `{ pinnedHome, includeInReportId }` | 7.13 |
| GET | `/agent/audit?cursor` | registro attività AI (richieste, modifiche approvate) | 1.10 |

### Job e componenti asincroni (Rust Axum + SeaORM + PostgreSQL)

- **Scheduler**: un processo (tokio) che ogni minuto materializza le `Wake` dalle automazioni `schedule`/`interval` e
  dagli eventi a calendario, e mette in coda quelle scadute. Coda su PostgreSQL (`SELECT … FOR UPDATE SKIP LOCKED` su
  una tabella `jobs`, oppure una libreria come apalis): evita un broker in più e dà transazionalità con i dati.
  Idempotenza con chiave `(wake_id)`.
- **Market watcher**: consuma prezzi (polling o stream) per gli strumenti posseduti da almeno un utente e valuta i
  trigger `price_move`/`price_level` con finestra mobile; deduplica (un solo risveglio per trigger per finestra).
- **News ingestor** (globale): ingestione feed, dedup per `contentHash`, entity linking, classificazione impatto per
  `(articolo, strumento)` con cache; poi fan-out ai portafogli che contengono lo strumento (anche via look-through ETF).
- **Calendar ingestor**: decisioni banche centrali, CPI, trimestrali → sveglie con origine `self` per gli utenti
  esposti.
- **Run executor**: worker che esegue il giro come pipeline di tool. Step deterministici in Rust (prezzi, impatto in
  euro, quote %, scenari); step LLM solo per ricerca/lettura/sintesi/decisione con output JSON validato. Ogni step
  salvato in `run_steps` con durata.
- **Report generator**: morning (07:00 locale, dopo le ore di silenzio, include le notifiche rinviate), weekly (dom
  09:00), monthly briefing (inizio mese), special (su evento).
- **Prediction verifier**: job giornaliero che chiude le `Prediction` con `verifyOn <= oggi` usando dati di mercato
  (non il modello), aggiorna accuratezza e scrive l'esito nel settimanale successivo.
- **Pattern miner**: job periodico che deduce pattern dai dati (versamenti, drift) e li propone in memoria.
- **Notification dispatcher**: applica ore di silenzio, tetto giornaliero, preferenze di canale; rinvia al report.
- **Budget guard**: stima del costo **prima** di ogni chiamata (token stimati × prezzo), blocco duro al limite,
  reset mensile; scrive `AiUsage` per ogni chiamata. Con `aiMode = device` il costo è zero ma serve un percorso di
  esecuzione sul client (oggi non definito).

### Guardrail e audit

- **Nessun tool di scrittura finanziaria**: il set di tool del modello è in sola lettura; l'unica scrittura è
  `create_suggestion`, che produce una proposta da approvare con PIN nel dominio Piani (coerente con 1.10 "Salvare
  modifiche: sempre con PIN").
- **Prompt injection**: il testo delle notizie entra come dato delimitato, mai come istruzione; output a schema;
  qualsiasi azione proposta dall'output è filtrata da una allowlist.
- **Numeri deterministici**: importi, percentuali, scenari ed esposizioni calcolati dal backend, non dal modello; il
  modello riceve e cita i risultati. Riduce errori e rende ricostruibile ogni cifra.
- **Anonimizzazione** (`aiMode = anon`): al modello vanno percentuali e nomi asset, gli importi e le piattaforme sono
  sostituiti da segnaposto e reidratati lato server nella risposta. Anche il testo dell'utente in chat ("Ho 1.000 €")
  va filtrato.
- **Limiti operativi**: max sveglie/giorno, max esecuzioni per automazione/giorno ("Max 2 volte al giorno"), timeout
  per run, numero massimo di fonti.
- **Audit append-only**: ogni run, ogni proposta, ogni approvazione (con flag PIN), ogni modifica/cancellazione della
  memoria, ogni cambio impostazioni.
- **Retention e diritti GDPR**: cancellazione memoria e chat effettiva (non soft-delete indefinito), export dei dati;
  i report restano (dichiarato in 7.12) e questo va spiegato in privacy policy.

## Incoerenze, lacune e domande aperte

### Numeri che non tornano

- **Prezzo di Bitcoin incompatibile con le posizioni**: 7.4/7.5/7.6/7.12 parlano di BTC a ~10.300–11.000 €, ma in
  2.2 (`allocation-detail.mock.ts`) 0,0045 BTC valgono 412 €, cioè ~91.500 €/BTC. A 10.800 € quella posizione varrebbe
  ~49 €. Correggere tutti i livelli di prezzo (o la quantità).
- **Impatto di un calo di BTC**: in chat −50% vale −270 € (2,2%) nel thread e −410 € (3,3%) nella risposta canned; la
  run 7.4 dice −28 € per −5,2% (→ esposizione ~540 €). Bitcoin in 2.2 vale 412 €, la crypto totale 736 €. Nessuna delle
  cifre è coerente: vanno calcolate dal portafoglio.
- **Quota crypto e target**: `PortfolioStore` crypto 5,9% con target 3,6%; chat "5,9% contro target 5%"; briefing e
  4.6 "6,3%, limite 5%"; 7.4 "crypto ora 6,0%" **dopo** un calo (dovrebbe scendere sotto 5,9%). Definire un'unica
  fonte (target e tolleranza dal piano) e la differenza tra "target" e "limite".
- **Costo AI del mese**: 7.3 € 2,60 / 3 (87%) contro 7.1 e 7.10 € 0,42 / 3 (14%). Con 262 sveglie/mese e 0,03 € a run
  si arriva a ~7,9 €: il budget di 3 € non regge il volume mostrato senza classificazione condivisa o modelli più
  economici. Verificare il modello di costo.
- **Esecuzioni per automazione (settimana)**: somma 64 contro 65 sveglie. Inoltre la categoria "Macro" non corrisponde
  a nessuna automazione di 7.1, mentre "Promemoria aggiornamento" e "Cerca opportunità" non compaiono.
- **Articoli letti**: 7.1 e 7.3 (giorno) dicono 37 fonti, 7.9 "ultime 24 ore 142 letti, 18 sui tuoi asset, 6 tenuti";
  7.3 giorno ha 6 sui tuoi asset e 2 a impatto medio. 7.9 mostra 3 notizie su 6 "tenute".
- **Liquidità**: briefing "1.100 € oltre il fondo emergenza di 6.000 €" (7.100 € liquidi) contro liquidità 4.630 € in
  `PortfolioStore`. Lo scenario BCE implica ~2.133 € sul conto deposito.
- **MacBook**: briefing "in ritardo di 2 mesi, sposta 20 €/mese dal Trading: arrivi a giugno", barra al 37,5%. In 6.3
  (`goals.mock.ts`): 1.150/2.800 (41%), 40 €/mese, servono 120 €/mese per agosto 2026; con +20 € (60 €/mese) mancano
  ~27 mesi. La chat parla di "un MacBook da 1.500 €". Calcolare la proposta dal modello obiettivi.
- **Durata della run**: step 29,9 s contro 38 s totali; 7.1 "12 fonti · 41 s" per il report, ma nessuna run del report
  è consultabile.

### Timeline e date incoerenti (oggi = venerdì 5 dicembre)

- **Report settimanale n° 48 "1–7 dic"** visibile il 5 dicembre, mentre 7.10 dice che il briefing di domenica 7 sarà il
  **n° 49** e 7.1 indica "Dom 09:00 briefing settimanale" ancora da fare (ma il link apre il n° 48).
- **BCE**: 7.1 (run 14:15 fatta), 7.5 e 7.9 dicono "oggi alle 14:15"; 7.10 mette la "Decisione BCE" **giovedì 11 alle
  14:15**; 7.6 dà come già verificata la previsione "La BCE taglia · −25 pb"; 7.7 ha uno speciale "Cosa significa il
  taglio BCE" del 28 novembre. Va scelta una data unica.
- **CPI USA**: 7.6 "MER", 7.10 giovedì 11 alle 14:30.
- **Prossima sveglia**: 7.1 dice "In pausa · sveglia alle 18:30", ma 7.10 ha una sveglia oggi alle 16:00 (quella
  programmata dalla run 10:14), che manca anche dall'elenco "Oggi" di 7.1.
- **Heatmap giorno** (7.3): conta 4 sveglie incluso il 18:30 ancora "in attesa", e le celle non corrispondono agli
  orari (es. 10:14 nella fascia 06). Con fasce orarie di 6 ore e colonne a quarti d'ora il significato non è chiaro.
- "Pausa sugli acquisti crypto · Applicata" è tra le **previsioni** del settimanale: è un'azione, non una previsione.

### Flussi rotti o azioni senza destinazione

- 7.1: le righe 14:15 e 18:30 aprono la run 1014 (Bitcoin); switch e righe automazione non persistono e non hanno
  dettaglio/modifica/eliminazione; l'icona "Impostazioni agente" porta alle sveglie.
- 7.11: "Attiva" non crea nulla; "Prova ora" apre una run non correlata. Il parser è a parole chiave: in produzione
  serve un parsing a schema con conferma esplicita e gestione dei casi non supportati (es. regole che chiedono di
  comprare o vendere).
- 7.10: sveglie non modificabili né cancellabili; limiti e orari di silenzio non configurabili; il FAB "Nuova sveglia"
  apre "Nuova automazione".
- 7.7: righe aperte per tipo e non per id (tutti i settimanali = n° 48); gli "speciali" aprono il briefing mensile,
  che ha un altro titolo. Cerca no-op.
- 7.8: CTA che cambiano solo uno stato locale, senza PIN né modifica del piano (contrasta con 1.10); "Condividi" no-op;
  pagina raggiungibile solo dall'archivio.
- 7.9: "Preferenze notizie" no-op; segnalibro senza lista "salvati"; manca il filtro per liquidità e per impatto medio.
- 7.4 e 7.5: le fonti/notizie aprono la lista notizie, non l'articolo citato.
- 7.5: "Ascolta" senza TTS; feedback non salvato (ma la memoria cita "Da un tuo feedback · report 41").
- 7.2: nessuna persistenza del thread; "Perché?" cade nel fallback; l'icona cronologia apre le esecuzioni, non le chat.
- 7.12: previsioni non modificabili singolarmente; cerca no-op.
- 7.13: "Aggiorna i dati" resetta solo lo slider; "Fissa in Home" e "Aggiungi al report" non hanno effetto altrove;
  `monthlyContribution` inutilizzato e frase del callout fissa (potrebbe diventare falsa con altri widget).

### Concetti ambigui

- **Briefing settimanale vs report settimanale vs briefing mensile**: 7.1 e 7.10 chiamano "Briefing settimanale" quello
  che 7.6 chiama "Report n° 48"; 7.8 "Briefing AI" è il briefing **mensile** ("Briefing di dicembre"), ma in 7.7 è
  catalogato come "Speciale". Proposta: `report.kind` = morning | weekly | monthly | special, con nomi UI univoci.
- **Automazione vs sveglia vs regola**: il badge "REGOLA" in 7.10 corrisponde a un'automazione pianificata; le sveglie
  "AGENTE" non hanno un'automazione. Le sveglie di 7.10 "Chiusura mercati USA" e "Briefing settimanale" non hanno
  un'automazione corrispondente in 7.1.
- **"Cosa ha imparato" (7.7) vs Memoria (7.12)**: due elenchi diversi ("Sopravvalutava i rally di Bitcoin" non è in
  memoria). Una sola tabella `MemoryEntry`, 7.7 come vista.
- **Previsioni**: chi le genera, con quale formato verificabile, e se "fiducia" e "score" sono la stessa cosa (oggi
  score 70 = media, 30 = bassa). La percentuale di accuratezza 71% (cumulata) e la serie a 74% (mensile) vanno
  etichettate.
- **Permessi**: 7.11 dice "può scrivere note" e "non può cambiare target senza approvazione"; 1.10 dice "salvare
  modifiche sempre con PIN". Il briefing però "applica" la pausa direttamente. Serve un unico flusso di approvazione.
- **Budget**: cosa succede al raggiungimento del limite (salta tutto? solo le sveglie "da solo"? il report del mattino
  è garantito?) e se la chat consuma lo stesso budget.
- **Ore di silenzio**: si applicano solo alle notifiche o anche ai risvegli? Gli eventi critici (es. −20% in un'ora)
  possono superarle?

### Rischi (privacy, sicurezza, regolamentari)

- **Consulenza finanziaria**: la chat propone importi precisi su strumenti specifici ("520 € su FTSE All-World"),
  il briefing propone pause e spostamenti, lo scenario suggerisce un conto vincolato. Il disclaimer "informazioni
  generali, non consulenza personalizzata" è in contraddizione con raccomandazioni personalizzate: in UE (MiFID II) e in
  Italia (riserva di attività, vigilanza Consob) questa è consulenza in materia di investimenti. Serve una valutazione
  legale e probabilmente un riposizionamento (informazioni educative, simulazioni, "il tuo piano dice…") o una licenza.
- **Anonimizzazione dichiarata ma non dimostrata**: in modalità `anon` le risposte mostrano importi e piattaforme
  (Trade Republic, Revolut, Kraken) e l'utente scrive importi in chat. Va specificato dove avviene la reidratazione e
  cosa esce davvero verso il provider cloud (incluse le query di ricerca come "bitcoin crollo oggi", innocue, e quelle
  personali, non innocue). La modalità `device` non ha un'architettura definita.
- **Profilazione**: pattern come "versi meno a maggio e settembre" sono profilazione comportamentale (GDPR art. 4 e 22):
  base giuridica, informativa, diritto di opposizione. "Cancella tutta la memoria" deve cancellare davvero, incluse
  copie nei log, nei prompt salvati e negli step delle run.
- **Prompt injection da notizie**: dichiarata in 1.10 come garanzia ("mai"), va implementata (separazione dati/istruzioni,
  allowlist tool, nessun tool di scrittura) e testata.
- **Allucinazioni numeriche**: i mock mostrano già cifre incoerenti; in produzione ogni numero deve venire dal backend.
- **Notifiche su crolli**: messaggi come "Niente panico" su eventi di mercato possono essere letti come
  raccomandazione a non vendere; servono formulazioni neutre e tracciabilità di cosa è stato inviato (audit).
- **Conti familiari e figli (area 8)**: non è definito se l'agente lavora per conto, per persona o sul patrimonio
  aggregato, né chi vede report e memoria dei conti condivisi.
- **Condivisione**: i report e le run si condividono via `navigator.share` con testo che include dati patrimoniali;
  valutare un avviso o la rimozione degli importi.
