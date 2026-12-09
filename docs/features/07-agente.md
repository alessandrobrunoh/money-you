# Agente AI (7.1–7.13)

## Scopo

L'agente è il "secondo cervello" dell'app: un processo che **si sveglia da solo**, legge prezzi, notizie e i dati del
portafoglio, e decide se vale la pena disturbare l'utente. Il valore promesso è il **filtro**: su centinaia di articoli
alla settimana arrivano poche notifiche ("l'agente ti disturba solo quando conta", 7.3). In più produce **report**
(mattino, settimanale, speciali, briefing mensile), risponde in **chat** con risposte ricche e costruisce **widget su
misura** per domande specifiche.

Per chi: l'investitore retail che segue un piano (ETF core, tematici, un po' di crypto, liquidità e obiettivi) e non
vuole guardare i mercati tutti i giorni.

Oggi tutte le schermate leggono e scrivono le API `/agent/…` del backend; restano locali solo le definizioni dei widget
(7.13), due contatori del funnel notizie (7.9) e il parser a parole chiave di riserva per le automazioni (7.11). Vedi
"Fallback locali" più sotto.

### Cosa può fare e cosa no (permessi)

La politica è dichiarata in più punti ed è ora applicata dal backend (D9 in [04-modello-dominio.md](../04-modello-dominio.md)):

| Capacità | Stato | Dove è dichiarato / applicato |
|---|---|---|
| Leggere allocazione, target, posizioni, notizie, prezzi | Sì, solo sui conti dove la persona ha `agent.use` | 1.10 (`AI_PERMISSIONS` in `src/app/features/settings/data/settings.config.ts`), 7.11, `backend/crates/api/src/routes/agent/shared.rs` |
| Scrivere note (nei report, nella memoria) | Sì | 7.11 (callout "Permessi") |
| Proporre modifiche (pausa acquisti, spostare versamenti, target, ribilanciamento) | Sì: diventano righe `/agent/suggestions` | 1.10, 7.1, 7.4, 7.8 |
| Applicare una proposta | Solo una persona con `agent.approve` sul conto (o un amministratore della famiglia per le proposte senza conto), con **strong auth** recente; "Applica" **registra la decisione** e indica dove completare la modifica, non la esegue | `POST /agent/suggestions/{id}/apply` |
| Muovere denaro o fare ordini | **Mai, non è possibile** (D2) | 1.10, chip privacy in 7.2, motore che rifiuta le richieste |
| Seguire istruzioni trovate nelle notizie | **Mai** (difesa da prompt injection) | 1.10 |

In sintesi: **legge, propone, non muove soldi**. Le "azioni" dell'agente sono solo: notificare, scrivere un report o una
nota, programmare una nuova sveglia, creare una proposta che una persona approva.

L'agente è **per famiglia**: report, notizie, memoria, sveglie e impostazioni appartengono alla famiglia; un'esecuzione o
una domanda in chat lavora su un conto (quello attivo, se la persona vi ha `agent.use`, altrimenti uno scelto dal server).
La configurazione (impostazioni, ore di silenzio, pausa) è riservata agli **amministratori della famiglia**; le
automazioni le può gestire chi le ha create o un amministratore.

### Modalità privacy del modello (da 1.10, rilevante per tutta l'area)

`PreferencesDto.aiMode` (`/me/preferences`), opzioni in `AI_MODES` di `src/app/features/settings/data/settings.config.ts`:

- `on_device`: sul dispositivo, nessun dato esce. Il backend in questa modalità usa sempre il motore deterministico
  (nessuna chiamata cloud);
- `cloud_anonymized` (default lato server per valori sconosciuti): cloud anonimizzato; le persone diventano il loro
  ruolo, i nomi dei conti spariscono, gli importi diventano percentuali del totale del conto e i valori reali sono
  reidratati nella risposta lato server (`backend/crates/api/src/routes/agent/privacy.rs`). Senza `balance.view` gli
  importi non partono mai;
- `cloud_full`: cloud completo, invia anche gli importi.

Il backend usa un provider AI compatibile con OpenAI quando `AI_PROVIDER=openai` (con `AI_API_URL` e `AI_MODEL`);
altrimenti (o in `on_device`) usa un motore deterministico a regole (`MockEngine` in `routes/agent/engine.rs`).
L'esecuzione 7.4 mostra il modello usato ("Costo: € 0,03 · provider AI esterno · gpt-4o-mini" oppure "mock
deterministico").

## Concetti chiave

- **Automazione**: regola scritta dall'utente in linguaggio naturale e tradotta in tre blocchi **QUANDO / FA / AVVISA**
  (7.11). Il formato JSON accettato dal server è in `src/app/features/agent/data/automation-rule.ts` (specchio di
  `backend/crates/api/src/routes/agent/rules.rs`):
  - QUANDO (`trigger`): `schedule` (ora + giorni), `price` (strumento, `move`/`above`/`below`, finestra), `weight_drift`
    (soglia in punti, categoria), `news` (impatto minimo, strumenti);
  - FA (`action`): `report` (morning/weekly/special/briefing), `suggest_rebalance`, `notify`;
  - AVVISA (`notify`): canale `push`/`email`/`report_only`, righe massime, cosa fare di notte (`morning_report`/`drop`).
- **Sveglia** (wake): istanza pianificata di un risveglio. Tipi (`WakeKindDto`): `scheduled` (badge "REGOLA", nasce
  da un'automazione a orario), `market` (trigger di prezzo/notizia), `autonomous` (badge "AGENTE", l'agente si è
  programmato da solo), `manual` (creata a mano in 7.10). Stati: `pending`, `running`, `done`, `skipped`, `cancelled`.
- **Esecuzione** (run): un singolo giro dell'agente, con trigger, step con durata, conclusione, fonti, proposte, report
  generati e costo (7.4).
- **Report**: documento scritto da un'esecuzione. Tipi (`ReportKindDto`): `morning`, `weekly`, `special`, `briefing`
  (mensile, 7.8). Il corpo (`body`) è JSON libero con blocchi diversi per tipo (`agent-reports.dto.ts`).
- **Proposta** (suggestion): azione dispositiva preparata dall'agente, da applicare o ignorare (`open` → `applied` /
  `ignored` / `expired`). Tipi: `rebalance`, `pause_category_buys`, `move_contribution`, `target_change`,
  `sync_connection`, `cash_options`, …
- **Memoria**: voci `preference`, `pattern`, `fact` con ambito (`scope`) e flag `deletable`; più le **previsioni** aperte
  (`/agent/predictions`) con data di verifica. Le previsioni verificate alimentano "Previsioni azzeccate" (7.7).
- **Budget AI mensile**: tetto di spesa in euro per le chiamate al modello (`SettingsDto.monthlyBudgetEur`); il server
  stima il costo **prima** di ogni giro e rifiuta oltre il limite ("si ferma da solo al limite", 7.1).
- **Limiti**: massimo sveglie al giorno (`maxWakesPerDay`) e ore di silenzio (`quietFrom`–`quietTo`, spente quando sono
  uguali), giudicate nel fuso della famiglia.

## Dati e servizi

| File | Ruolo |
|---|---|
| `src/app/features/agent/data/agent-api.ts` | `AgentApi`: `httpResource` per hub, impostazioni, automazioni, sveglie, esecuzioni, proposte, memoria, previsioni, notizie, notifiche; comandi (sveglia ora, pausa/riprendi, impostazioni, automazioni, sveglie, proposte, chat, memoria, parse) |
| `src/app/features/agent/data/agent-reports-api.ts` | `AgentReportsApi`: report (lista, dettaglio "ultimo del tipo o `?id=`", segna come letto), previsioni, memoria, proposte, notizie, strumenti del catalogo |
| `src/app/features/agent/data/agent.dto.ts`, `agent-reports.dto.ts` | Forme JSON delle API (camelCase, importi in euro, istanti ISO) |
| `src/app/features/agent/data/agent-view.ts`, `agent-reports.models.ts`, `agent.models.ts` | Mapper DTO → view model delle schermate (righe di oggi, heatmap, funnel, chat, run, sveglie, report, notizie) |
| `src/app/features/agent/data/agent-time.ts` | Orari locali it-IT e ISO con offset (`tzOffsetMinutes`, `isoWithOffset`) |
| `src/app/features/agent/data/automation-rule.ts` | Formato delle regole, blocchi in italiano, parser a parole chiave di riserva |
| `src/app/features/agent/data/agent-widgets.ts` | Definizioni locali dei widget 7.13 |
| `src/app/features/agent/components/agent-suggestion-card/` | Card di una proposta con Ignora / Applica (strong auth) usata in 7.1 e 7.4 |

Tutte le letture sono `httpResource` attive solo con una sessione caricata (`session.me()`), e si ricaricano al cambio
di persona. Gli errori si mostrano con `errorMessage()` di `core/api/api-error.ts`.

### Fallback locali

| Dove | Cosa resta nel client | Perché |
|---|---|---|
| 7.11 `automation-rule.ts` (`parseRuleText`, `parseRuleStep`) | Parser a parole chiave da testo a regola, usato se `POST /agent/automations/parse` fallisce; la modifica di un singolo blocco usa **sempre** il parser locale | Il parse lato server può non essere disponibile; l'output è comunque una regola che il server valida |
| 7.13 `agent-widgets.ts` (`WIDGET_DEFINITIONS`) | Domanda, titolo, pesi look-through di NVIDIA negli ETF, range dello scenario | Non esiste un endpoint `/agent/widgets/{id}` né pesi look-through degli ETF; gli euro sono calcolati dalle posizioni del conto attivo |
| 7.9 `news-page.ts` (`FUNNEL_FALLBACK`) | "Articoli letti" (142) e "sui tuoi asset" (18) del mini funnel sono costanti minime | `GET /agent/news` restituisce solo gli articoli tenuti; non c'è un conteggio degli articoli letti |
| 7.3 `agent-view.ts` (`toActivity`) | Funnel, heatmap ed esecuzioni per automazione aggregati nel client da sveglie, notizie e notifiche | Non esiste un endpoint di statistiche; "articoli" = articoli tenuti nel periodo, non quelli letti |
| 7.1 `agent-page.ts` | "Fonti lette" = articoli tenuti pubblicati oggi | Nessun conteggio giornaliero delle fonti lette |
| 7.5, 7.8 | Feedback "Ti è stato utile?" e "Ascolta" (TTS) solo locali | Nessun endpoint di feedback né sintesi vocale |
| 7.9, 7.13 | Segnalibro, "Aggiungi al report", "Fissa in Home" solo locali | Nessun endpoint |

## Schermate

### 7.1 Agente — `/agent`

- **A cosa serve**: cruscotto dell'agente, tab "Agente" della bottom nav. Stato, attività di oggi, budget, proposte da
  approvare, automazioni.
- **Dati** (`agent-page.ts`): `GET /agent/hub?tzOffsetMinutes=…`, `GET /agent/automations`,
  `GET /agent/wakes?from&to` (oggi + 7 giorni), `GET /agent/runs?limit=50`, `GET /agent/news?limit=200`,
  `GET /agent/suggestions?status=open`.
- **Cosa mostra**
  - Tabs: Attività (corrente), Chat, Report, Memoria.
  - Card stato da `hub.status` (`active` / `paused` con "fino a…" / `quiet`) e prossima sveglia.
  - 3 stat tile: Sveglie oggi (`hub.wakesToday`), Fonti lette (articoli tenuti di oggi, vedi fallback), Report
    (`hub.unreadReports`, cioè **non letti**).
  - Card budget: anello `hub.budget.pct` + "€ x di € y · si ferma da solo al limite".
  - Sezione **"Da approvare"** (nuova): fino a 3 proposte aperte con `mu-agent-suggestion-card`; "Tutte" porta a 7.8 se
    sono di più.
  - Sezione "Oggi": sveglie di oggi (fatte, in corso, in attesa; saltate e annullate escluse) più la prima dei giorni
    successivi, ciascuna con esecuzione collegata, stato Fatto/Dopo/Errore e durata.
  - Sezione "Automazioni" con switch on/off.
  - FAB "Chiedi".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Icona `tune` "Impostazioni agente" | `/agent/alarms` (7.10), che contiene anche le impostazioni |
| Card stato | `/agent/alarms` |
| Tab Chat / Report / Memoria | `/agent/chat`, `/agent/reports`, `/agent/memory` (`TAB_ROUTES`) |
| "Tutte le esecuzioni" | `/agent/activity` (7.3) |
| Riga di oggi con esecuzione | `/agent/reports/morning` o `/agent/reports/weekly` se l'automazione scrive quel report, altrimenti `/agent/runs/{id}` (7.4) |
| Riga senza esecuzione (in attesa) | `/agent/alarms` |
| Card proposta: Ignora / Applica | `POST /agent/suggestions/{id}/ignore` · `POST /agent/suggestions/{id}/apply` (vedi "Proposte") |
| "Nuova" | `/agent/automations/new` (7.11) |
| Switch automazione | `POST /agent/automations/{id}/toggle`; ottimistico, torna indietro con errore; disabilitato se la persona non è autrice né amministratore |
| Riga automazione | Nessun dettaglio: non si modifica né elimina dall'interfaccia (le API `PATCH`/`DELETE /agent/automations/{id}` esistono) |
| FAB "Chiedi" | `/agent/chat` |

### 7.2 Agente · Chat — `/agent/chat`

- **A cosa serve**: fare domande libere sul proprio patrimonio e ricevere risposte strutturate.
- **Dati** (`agent-chat-page.ts`): all'apertura `GET /agent/threads` e `GET /agent/threads/{id}/messages` dell'ultima
  conversazione; all'invio `POST /agent/threads` (se non esiste) e `POST /agent/threads/{id}/messages`
  `{ content, accountId }` → `{ message, reply }`. `accountId` è il conto attivo se la persona vi ha `agent.use`.
- **Cosa mostra**
  - Chip privacy: "Importi anonimizzati · non può muovere denaro".
  - Thread ripreso dal server (persistente); messaggio in attesa e indicatore "sta scrivendo" finché arriva la risposta.
  - Suggerimenti fissi: "Sono troppo esposto?", "Riassunto del mese", "MacBook?".
  - Composer + disclaimer "Informazioni generali, non consulenza personalizzata."
- **Tipi di risposta ricca** (`MessageDto.rich`, mappati da `toChatMessage`): `allocation` (righe nome/piattaforma/importo,
  score aderenza, contesto dati usati), `impact` (importo, quota, testo), `text`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Icona `history` | `/agent/activity` (esecuzioni, non cronologia chat) |
| Icona `more_vert` | `/agent/memory` |
| Invio / chip suggerimento | Domanda al server; con errore il testo torna nel composer |
| "Apri in Ribilancia" (risposta allocation) | `/plans/rebalance` (4.6) |
| "Perché?" (risposta allocation) | Invia "Perché?" nello stesso thread (il server ha il contesto della conversazione) |

### 7.3 Attività dell'agente — `/agent/activity`

- **A cosa serve**: trasparenza. Quante volte si è svegliato, quanto ha filtrato, quanto ti ha disturbato, quanto è
  costato. È anche il "Registro attività AI" linkato da 1.10 e la destinazione della campanella della Home.
- **Dati** (`agent-activity-page.ts`): `GET /agent/wakes?from&to` del periodo, `GET /agent/automations`,
  `GET /agent/news?limit=200`, `GET /notifications?limit=200`, `GET /agent/hub` (costo). Aggregazione in
  `toActivity()` (`agent-view.ts`).
- **Cosa mostra**
  - Selettore periodo Giorno / Settimana (da lunedì, default) / Mese (dal giorno 1).
  - Stat: Sveglie (fatte o in corso nel periodo), Articoli (tenuti nel periodo), Notifiche (notifiche con link
    `/agent…`).
  - Heatmap "Quando si è svegliato": righe fasce di 6 ore, colonne quarti d'ora / giorni / settimane; colore per tipo
    prevalente nella cella (pianificata, mercato, da solo).
  - Funnel "Dal rumore a una notifica": Sui tuoi asset → Impatto ≥ medio → notifiche, con nota singolare/plurale.
  - Bar list "Esecuzioni per automazione": per nome breve dell'automazione, oppure Da solo / Mercato / Manuale.
  - Card "Costo AI del mese" da `hub.budget` (stessa fonte di 7.1 e 7.10).
- **Azioni**: solo il selettore periodo. Nessun drill-down.

### 7.4 Esecuzione dell'agente — `/agent/runs/:id`

- **A cosa serve**: spiegare un singolo giro dell'agente passo per passo (explainability e audit lato utente).
- **Dati** (`agent-run-page.ts`): `GET /agent/runs/{id}` (`RunDetailDto`: step, fonti, `reportIds`, `suggestionIds`,
  modello, durata); la sveglia d'origine da `GET /agent/wakes` attorno all'ora di inizio, l'automazione da
  `GET /agent/automations`, le proposte del giro da `GET /agent/suggestions`. Mapper `toAgentRun()`.
- **Cosa mostra**
  - Card trigger: etichetta del trigger, icona dell'automazione o del tipo di sveglia, "origine · durata".
  - Timeline "Cosa ha fatto" (componente `agent-a-step-timeline`) con titolo, dettaglio e durata di ogni step.
  - Card "Conclusione".
  - **Proposte** del giro, con la stessa card di 7.1.
  - Fonti con titolo, testata ed età.
  - Riga costo: "Costo: € x · <modello>".
  - Id inesistente: messaggio d'errore (non c'è più un ripiego su una run fissa).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | `/agent` (sempre) |
| Condividi | `navigator.share` con ora e conclusione (errori ignorati) |
| Riga fonte | `/agent/news` — **non** apre l'articolo originale |
| Proposta: Ignora / Applica | Come in 7.1 |

### 7.5 Report del mattino — `/agent/reports/morning`

- **A cosa serve**: il riassunto quotidiano, letto in un minuto. È anche il teaser in Home (`home-api.ts` legge
  `GET /agent/reports?kind=morning&limit=1` e ne conta le notizie).
- **Dati** (`morning-report-page.ts` → `AgentReportsApi.reportResource('morning', id)`): senza `?id=` prende l'ultimo
  report `morning` (preferendo quello del conto attivo o di famiglia) da `GET /agent/reports?kind=morning&limit=20`,
  poi `GET /agent/reports/{id}`; una volta caricato lo segna letto con `POST /agent/reports/{id}/read`. Con `?id=`
  (dall'archivio) apre quel report; anche gli **speciali** usano questo layout. Mapper `toMorningReport()`.
- **Cosa mostra**: hero (autore, data, durata, titolo), KPI (Ieri, Settimana, Aderenza, se presenti nel corpo), "Il
  punto", "Notizie che ti riguardano" con badge impatto, "Cosa fare" con eventuale bottone, feedback. Stati vuoto
  ("nessun report ancora") ed errore.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `volume_up` "Ascolta" | Toggle locale, **TTS non implementato** |
| Condividi | `navigator.share` con il titolo |
| Riga notizia | `/agent/news` (lista generale, non l'articolo) |
| Bottone in "Cosa fare" | Il link scritto nel corpo del report (es. `/connections` per "Aggiorna") |
| Feedback pollice | Stato locale, non inviato |
| "Chiedi approfondimento" | `/agent/chat` senza contesto del report |

### 7.6 Report settimanale — `/agent/reports/weekly`

- **A cosa serve**: bilancio della settimana, verifica delle previsioni, scenario, agenda.
- **Dati**: come 7.5 con `kind = weekly` (`toWeeklyReport()`).
- **Cosa mostra**: titolo "Report n° N", hero, "Le previsioni della settimana scorsa" con esito, waterfall "Da dove
  arriva la crescita" (dai valori del corpo), scenario BCE con le sole opzioni presenti nel report (Nessun taglio /
  −25 pb / −50 pb), "La prossima settimana" con eventi cliccabili.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Condividi | `navigator.share` |
| Selettore scenario | Cambia righe e verdetto (precalcolati nel corpo del report) |
| Card evento della prossima settimana | Il link scritto nel corpo (es. `/agent/widgets/nvidia`), altrimenti `/agent` |

### 7.7 Archivio report — `/agent/reports`

- **A cosa serve**: tutti i report scritti e la "pagella" dell'agente.
- **Dati** (`reports-archive-page.ts`): `GET /agent/reports?limit=100`, `GET /agent/predictions` (accuratezza e serie
  mensile calcolate nel client da `toAccuracy()`), `GET /agent/memory` ("Cosa ha imparato" = `toLearnings()`).
- **Cosa mostra**: hero "Previsioni azzeccate" con linea mensile, "Cosa ha imparato" (vista della memoria), chip filtro
  Tutti / Settimanali / Mattino / Speciali (gli speciali includono i briefing), lista con badge e stato letto.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Cerca | **No-op** |
| "Memoria" | `/agent/memory` |
| Chip filtro | Filtra per tipo (stato vuoto "Nessun report in questa categoria") |
| Riga report | Route per tipo **con `?id=`** (`REPORT_ROUTES`): settimanali → 7.6, mattino e speciali → 7.5, briefing → 7.8 |

### 7.8 Briefing AI — `/agent/briefing`

- **A cosa serve**: briefing mensile azionabile, "In 30 secondi" + carte con una proposta ciascuna.
- **Dati** (`briefing-page.ts`): `reportResource('briefing', id)` come 7.5 e `GET /agent/suggestions`. Ogni carta del
  corpo ha un `suggestionKind`: la carta è legata alla proposta dello stesso tipo, preferendo quella dell'esecuzione del
  briefing, poi le aperte, poi la più recente. Le carte `info` restano locali.
- **Cosa mostra**: titolo "Briefing di <mese>", KPI, carte azione (componente `agent-b-action-card`), feedback.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| CTA della carta (legata a una proposta) | `POST /agent/suggestions/{id}/apply`; con `strong_auth_required` si apre un foglio password e si riprova; 409 = già decisa da altri, si ricarica. Visibile solo con `agent.approve` sul conto della proposta |
| "Ignora" | `POST /agent/suggestions/{id}/ignore` |
| CTA / Ignora su carta `info` | Solo stato locale |
| "Annulla" | Solo per decisioni locali |
| Menu "Ripristina suggerimenti" | Azzera le decisioni locali; quelle salvate sul server restano |
| Menu "Condividi" | `navigator.share` con il titolo |
| Feedback | Locale |

- **Raggiungibilità**: dalle righe "Speciali" di 7.7 e da "Tutte" nella sezione "Da approvare" di 7.1.

### 7.9 Notizie filtrate — `/agent/news`

- **A cosa serve**: mostrare le poche notizie che l'agente ha tenuto, con il **perché** ti riguardano.
- **Dati** (`news-page.ts`): `GET /agent/news?limit=100`; classe e categoria dell'asset da `PortfolioStore.holdings()`
  (conto attivo) o, per gli strumenti non posseduti, da `GET /instruments/{id}`. Mapper `toNewsItem()`.
- **Cosa mostra**: card "Ultime 24 ore" con mini funnel letti → sui tuoi asset → tenuti (i primi due sono costanti
  minime, vedi fallback), chip Tutte / Alto impatto / Crypto / ETF, card notizia (componente `agent-b-news-card`) con
  badge impatto, fonte ed età, titolo, riga "perché", chip asset, "Leggi", segnalibro; didascalia degli scartati.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `tune` "Preferenze notizie" | **No-op** |
| Chip filtro | `high` per impatto, `crypto`/`etf` per classe asset |
| Chip asset | Strumento posseduto in una sola posizione → `/positions/<id>` (3.4); altrimenti `/home/allocation/<categoria>`; senza categoria `/positions` |
| "Leggi" | URL dell'articolo in nuova scheda |
| Segnalibro | Toggle locale; non esiste una lista "salvati" |

### 7.10 Sveglie dell'agente — `/agent/alarms`

- **A cosa serve**: calendario dei risvegli futuri, limiti operativi e impostazioni dell'agente.
- **Dati** (`alarms-page.ts`): `GET /agent/wakes?from&to` (oggi + 7 giorni), `GET /agent/hub`, `GET /agent/settings`.
- **Cosa mostra**: striscia 7 giorni (componente `agent-b-day-strip`) con pallini per numero di sveglie, lista del
  giorno selezionato e "Prossimi giorni", card "Limiti" (Sveglie oggi x di max, Spesa AI del mese, Ore di silenzio con
  switch e orari), switch **agente attivo / in pausa**, FAB "Nuova sveglia".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| `history` | `/agent/activity` |
| Giorno della striscia | Seleziona il giorno (radio group con frecce/Home/End) |
| Riga sveglia | Foglio "sposta / annulla": spostare = `POST /agent/wakes` nuova + `DELETE /agent/wakes/{id}` vecchia (non c'è update); annullare = `DELETE /agent/wakes/{id}` |
| FAB "Nuova sveglia" | Foglio con etichetta e ora → `POST /agent/wakes` `{ kind: 'manual' }` sul giorno selezionato |
| Switch agente attivo | `POST /agent/pause` / `POST /agent/resume` (solo amministratori) |
| Switch ore di silenzio | `PUT /agent/settings` con `quietFrom`/`quietTo` (uguali = spente); riaccese con gli ultimi orari o 22:00–07:00 |
| Orari di silenzio | Foglio di modifica → `PUT /agent/settings` (solo amministratori) |
| Limiti (sveglie max, budget) | Solo lettura nell'interfaccia (l'API li accetta in `PUT /agent/settings`) |

### 7.11 Nuova automazione — `/agent/automations/new`

- **A cosa serve**: creare un'automazione scrivendo una frase; l'agente la traduce in una regola leggibile e modificabile.
- **Dati** (`new-automation-page.ts`, `automation-rule.ts`).
- **Cosa mostra**: campo testo precompilato ("Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3
  righe se cambia qualcosa per il mio piano."), regola in tre blocchi QUANDO / FA / AVVISA (componente
  `agent-b-rule-block`) generati da `toBlocks()`, callout "Permessi", eventuale messaggio di problema.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Invio del testo | `POST /agent/automations/parse` `{ text }` → regola (`ruleFromApi`); se fallisce, **fallback locale** `parseRuleText()`, che cerca gli strumenti nominati con `GET /instruments?q=` |
| Matita su un blocco | Foglio "Regola" + "Dettagli"; il testo modificato è riletto con il parser locale `parseRuleStep()` così la regola resta valida |
| "Prova ora" | Salva l'automazione **spenta** (`POST /agent/automations`, poi `PATCH` se già salvata), la esegue (`POST /agent/automations/{id}/run`) e apre `/agent/runs/{id}` del giro reale |
| "Attiva" | Salva accesa (`POST` o `PATCH`) e torna a `/agent`, dove compare in elenco |

- **Logica e regole**
  - Il nome è la prima frase del testo (max 80 caratteri).
  - `accountId` è il conto attivo se la persona vi ha `agent.use`; le regole `weight_drift` e `suggest_rebalance`
    richiedono un conto (`needsAccount`), altrimenti appare un errore.
  - Il parser locale riconosce a parole chiave orari e giorni, movimenti/soglie di prezzo, notizie e impatto, scostamenti
    dai target, report, canale (push/email/solo report), righe massime e il comportamento notturno.

### 7.12 Memoria agente — `/agent/memory`

- **A cosa serve**: rendere visibile, correggibile e cancellabile ciò che l'agente ricorda.
- **Dati** (`agent-memory-page.ts`): `GET /agent/memory`, `GET /agent/predictions?outcome=pending`.
- **Cosa mostra**: stat, **Preferenze**, **Pattern**, **Fatti** (nuovo tipo `fact`) con fonte, **Previsioni aperte** con
  data di verifica e fiducia.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Cerca | **No-op** |
| Matita su una voce cancellabile | Foglio "Modifica ricordo": Salva = `POST /agent/memory` (nuova voce scritta dalla persona) + `DELETE /agent/memory/{id}` (non c'è update); "Dimentica" = `DELETE` |
| Previsione | Nessuna azione (l'API non permette di cancellarle) |
| "Cancella tutta la memoria" | Cancella una per una le voci `deletable`; le previsioni aperte restano |
| "Annulla" nel callout | Riscrive con `POST` le voci appena cancellate |

### 7.13 Widget su misura — `/agent/widgets/:id`

- **A cosa serve**: quando una domanda merita più di un testo, l'agente costruisce una vista interattiva. Esempio:
  "Quanto sono esposto a NVIDIA prima della trimestrale?" (look-through degli ETF).
- **Dati** (`custom-widget-page.ts`): definizione **locale** in `agent-widgets.ts` (vedi fallback); valori da
  `PortfolioStore` (posizioni e totale del conto attivo). Id sconosciuti ricadono su `nvidia`.
- **Cosa mostra**: domanda e risposta generata in base all'esposizione (diretta, tramite ETF, nessuna), anello
  esposizione in % del portafoglio, righe "Azioni dirette" e per ETF (valore posseduto × peso), slider scenario
  −20%…+20% con effetto, callout sul caso peggiore.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Menu "Aggiorna i dati" | Ricarica `PortfolioStore` e riporta lo slider al default |
| Menu "Chiedi all'agente" | `/agent/chat` |
| Slider | Ricalcola l'effetto |
| "Aggiungi al report" / "Fissa in Home" | Toggle locali; nessun report o Home li riceve |

- **Logica e regole**: `exposure = azioni dirette + Σ (valore ETF posseduto × peso / 100)`; `exposurePct = exposure /
  totale del conto`; `effect = exposure × move / 100`; `worstCase = |exposure × scenarioMin / 100|`. Se non possiedi
  nessuno degli ETF elencati, le righe restano a zero.

## Proposte: applica e ignora

```mermaid
sequenceDiagram
  participant U as "Persona"
  participant C as "Card proposta (7.1, 7.4, 7.8)"
  participant API as "/agent/suggestions"
  participant S as "SessionService"
  U->>C: "Applica"
  C->>API: "POST /{id}/apply"
  alt "403 strong_auth_required"
    API-->>C: "errore"
    C->>U: "foglio password"
    U->>C: "password"
    C->>S: "POST /auth/strong-auth"
    C->>API: "POST /{id}/apply (una volta)"
  end
  API-->>C: "{ suggestion: applied, nextStep: { title, description, link } }"
  C->>U: "Approvata · bottone verso nextStep.link"
```

- Il server richiede `agent.approve` sul conto della proposta (o amministratore per le proposte di famiglia) e una
  strong auth recente; registra la decisione in audit.
- "Applica" **non esegue** la modifica: `nextStep` porta dove la persona la completa (`/plans/rebalance?account=…`,
  `/plans`, `/plans/targets`, `/connections`), coerente con D9.
- "Ignora" è sempre disponibile; una proposta già decisa da altri restituisce 409.
- Le proposte "Da approvare" della Home (2.1) usano lo stesso endpoint tramite `src/app/features/home/data/suggestions-api.ts`.

## Flusso dell'area

```mermaid
flowchart TD
  NAV["Bottom nav: Agente"] --> A1["7.1 Agente"]
  HOME["2.1 Home"] -->|"teaser report"| A5
  HOME -->|"campanella"| A3
  PRIV["1.10 AI e privacy"] -->|"Registro attività AI"| A3
  A1 -->|"tab Chat, FAB Chiedi"| A2["7.2 Chat"]
  A1 -->|"tab Report"| A7["7.7 Archivio report"]
  A1 -->|"tab Memoria"| A12["7.12 Memoria"]
  A1 -->|"Tutte le esecuzioni"| A3["7.3 Attività"]
  A1 -->|"riga di oggi"| A4["7.4 Esecuzione"]
  A1 -->|"riga report mattino"| A5["7.5 Report mattino"]
  A1 -->|"riga report settimanale"| A6["7.6 Report settimanale"]
  A1 -->|"stato, icona tune, riga in attesa"| A10["7.10 Sveglie"]
  A1 -->|"Nuova"| A11["7.11 Nuova automazione"]
  A1 -->|"Da approvare: Tutte"| A8["7.8 Briefing"]
  A2 -->|"history"| A3
  A2 -->|"more_vert"| A12
  A2 -->|"Apri in Ribilancia"| REB["4.6 Ribilancia"]
  A4 -->|"fonte"| A9["7.9 Notizie"]
  A5 -->|"notizia"| A9
  A5 -->|"azione del report"| CON["3.1 Collegamenti"]
  A5 -->|"Chiedi approfondimento"| A2
  A6 -->|"evento con link"| A13["7.13 Widget"]
  A7 -->|"Settimanali"| A6
  A7 -->|"Mattino, Speciali"| A5
  A7 -->|"Briefing"| A8
  A7 -->|"Memoria"| A12
  A9 -->|"chip asset"| ALLOC["3.4 Posizione / 2.2 Allocazione / 3.3 Posizioni"]
  A10 -->|"history"| A3
  A11 -->|"Prova ora"| A4
  A11 -->|"Attiva"| A1
  A13 -->|"Chiedi all'agente"| A2
  A1 -.->|"Applica: nextStep"| PLANS["4.1 Piani / 4.5 Target / 4.6 Ribilancia / 3.1"]
  A4 -.->|"Applica: nextStep"| PLANS
  TGT["4.5 Target"] -->|"Chiedi all'agente"| A2
  TAX["5.4 Tasse"] -->|"Confronta"| A2
```

Le destinazioni di "Cosa fare" (7.5), degli eventi (7.6) e di `nextStep` dipendono dai dati scritti dal server.

## Come funziona l'agente (backend)

L'architettura completa è in [06-architettura-backend.md](../06-architettura-backend.md); qui la parte che serve a capire
le schermate.

### Ciclo di vita di un risveglio

```mermaid
sequenceDiagram
  participant JOB as "Job agent-wakes (ogni 60 s)"
  participant DB as "PostgreSQL"
  participant G as "Guardrail (pausa, silenzio, limite, budget)"
  participant EX as "Esecuzione (runs::execute)"
  participant EN as "Motore (provider AI o deterministico)"
  JOB->>DB: "prende una sveglia scaduta (FOR UPDATE SKIP LOCKED)"
  JOB->>G: "controlli"
  G-->>DB: "se non può girare: sveglia skipped + motivo in audit"
  G->>EX: "avvia il giro"
  EX->>DB: "legge portafoglio, target, memoria, notizie del conto"
  EX->>EN: "richiesta (anonimizzata in cloud_anonymized)"
  EN-->>EX: "step, conclusione, report, previsione, proposte, notifica"
  EX->>DB: "salva run, step, fonti, costo, report, proposte, notifica"
  JOB->>DB: "pianifica la prossima sveglia dell'automazione a orario"
```

- Il job `agent-wakes` gira dentro il processo API quando `JOBS_ENABLED=true` (`backend/crates/api/src/jobs/mod.rs`,
  `routes/agent/jobs.rs`). Una sveglia trovata con più di 12 ore di ritardo è segnata `missed`.
- Motivi di salto registrati in audit come `agent.wake_skipped`: `paused`, `quiet_hours`, `daily_limit`, `budget`,
  `missed`, `automation_disabled`, `invalid_rule`, `no_person`, `no_access`, `stale`, `error`.
- Le automazioni a orario si ripianificano nel **fuso della famiglia**; i trigger `price`, `weight_drift` e `news` sono
  validati e salvati ma nessun processo li osserva: oltre alle sveglie a orario, avviano giri solo le esecuzioni manuali
  ("Prova ora", "Sveglia ora") e le sveglie create a mano in 7.10. Le sveglie `market` e `autonomous` oggi esistono
  solo nei dati demo: l'agente non si riprogramma da solo.
- Non c'è ancora un ingestore di notizie: gli articoli e i loro impatti per strumento arrivano dai dati demo del seed.

### Guardrail e audit (implementati)

- **Nessun tool di scrittura finanziaria**: l'unica uscita dispositiva è una proposta; applicarla richiede
  `agent.approve` e strong auth (D8, D9).
- **Budget**: costo stimato prima di ogni giro, di ogni risposta in chat e di ogni parse di automazione, rifiuto oltre
  il tetto mensile; l'uso è esposto in `GET /agent/hub` (`budget`) e `GET /agent/usage`.
- **Anonimizzazione** in `cloud_anonymized`: persone come ruolo, conti senza nome, importi in percentuale,
  reidratazione lato server (`routes/agent/privacy.rs`).
- **Audit**: sveglie saltate, esecuzioni, decisioni sulle proposte (con flag strong auth), modifiche alle impostazioni.

## Modello dati

Le entità sono quelle di [04-modello-dominio.md](../04-modello-dominio.md) (sezione Agente) e lo schema fisico è in
`backend/crates/migration`. Le forme usate dal frontend sono in `src/app/features/agent/data/agent.dto.ts` e
`agent-reports.dto.ts`; le principali:

| DTO | Endpoint | Campi rilevanti per le schermate |
|---|---|---|
| `HubDto` | `GET /agent/hub` | `status`, `pausedUntil`, `nextWake`, `lastRun`, `wakesToday`, `maxWakesPerDay`, `unreadReports`, `openSuggestions`, `budget { spentEur, limitEur, pct, calls }`, `model` |
| `SettingsDto` | `GET/PUT /agent/settings` | `monthlyBudgetEur`, `maxWakesPerDay`, `quietFrom`, `quietTo`, `autonomy`, `paused`, `pausedUntil` |
| `AutomationDto` | `/agent/automations` | `accountId`, `ownerPersonId`, `name`, `prompt`, `trigger`, `action`, `notify`, `summary` (etichette italiane), `enabled`, `lastRunAt` |
| `WakeDto` | `/agent/wakes` | `automationId`, `kind`, `label`, `scheduledAt`, `status` |
| `RunSummaryDto` / `RunDetailDto` | `/agent/runs` | `wakeId`, `onBehalfOf`, `triggerLabel`, `status`, `costEur`, `conclusion`; dettaglio con `steps`, `sources`, `reportIds`, `suggestionIds`, `model`, `durationMs` |
| `SuggestionDto` | `/agent/suggestions` | `accountId`, `runId`, `kind`, `title`, `body`, `status`, `createdAt` |
| `ReportSummaryDto` / `ReportDetailDto<B>` | `/agent/reports` | `kind`, `number`, `accountId`, `title`, `read`, `body` (blocchi per tipo) |
| `PredictionsDto` | `/agent/predictions` | voci con `statement`, `confidence` (0–1), `checkBy`, `outcome` (pending/right/wrong); `accuracy` |
| `MemoryDto` | `/agent/memory` | `kind` (preference/pattern/fact), `text`, `source`, `scope` (personal/household), `deletable` |
| `ArticleDto` (`agent-reports.dto.ts`) | `/agent/news` | `publisher`, `title`, `url`, `publishedAt`, `level`, `why`, `summary`, `impacts[]` |
| `ThreadDto` / `MessageDto` / `ExchangeDto` | `/agent/threads` | `role`, `content`, `rich` (allocation/impact/text) |

Valori derivati nel client: righe di oggi (7.1), heatmap, funnel ed esecuzioni per automazione (7.3), accuratezza delle
previsioni e serie mensile (7.7), esposizione del widget (7.13).

## API usate

Tutte sotto `/api/v1`, per famiglia (l'agente non dipende dal conto attivo, salvo `accountId` in chat, "Sveglia ora" e
automazioni legate a un conto). Configurazione solo per amministratori; automazioni gestibili da autore o amministratore.

| Metodo | Path | Uso | Schermata |
|---|---|---|---|
| GET | `/agent/hub?tzOffsetMinutes` | stato, KPI di oggi, budget | 7.1, 7.3, 7.10 |
| GET / PUT | `/agent/settings` | limiti, ore di silenzio | 7.10 |
| POST | `/agent/pause` · `/agent/resume` | agente in pausa / attivo | 7.10 |
| GET / POST | `/agent/automations` | elenco, creazione | 7.1, 7.3, 7.4, 7.11 |
| POST | `/agent/automations/parse` | testo → regola (con fallback locale) | 7.11 |
| PATCH | `/agent/automations/{id}` | aggiornamento dopo "Prova ora" | 7.11 |
| POST | `/agent/automations/{id}/toggle` | switch | 7.1 |
| POST | `/agent/automations/{id}/run` | "Prova ora" | 7.11 |
| GET / POST | `/agent/wakes?from&to` | calendario, nuova sveglia | 7.1, 7.3, 7.4, 7.10 |
| DELETE | `/agent/wakes/{id}` | annulla (e sposta, insieme a POST) | 7.10 |
| GET | `/agent/runs?limit` · `/agent/runs/{id}` | esecuzioni | 7.1, 7.4 |
| GET | `/agent/suggestions?status` | proposte | 7.1, 7.4, 7.8, 2.1 |
| POST | `/agent/suggestions/{id}/apply` · `/ignore` | decisione (apply con strong auth) | 7.1, 7.4, 7.8, 2.1 |
| GET | `/agent/reports?kind&limit` · `/agent/reports/{id}` | report | 7.5–7.8, 2.1 |
| POST | `/agent/reports/{id}/read` | segna letto | 7.5, 7.6, 7.8 |
| GET | `/agent/predictions?outcome` | previsioni | 7.7, 7.12 |
| GET | `/agent/news?limit` | articoli tenuti | 7.1, 7.3, 7.9 |
| GET / POST | `/agent/memory` · DELETE `/agent/memory/{id}` | memoria | 7.7, 7.12 |
| GET / POST | `/agent/threads` · `/agent/threads/{id}/messages` | chat | 7.2 |
| GET | `/notifications?limit` | notifiche dell'agente | 7.3 |
| GET | `/instruments?q` · `/instruments/{id}` | strumenti per parser e notizie | 7.9, 7.11 |

Esistono ma l'interfaccia non li usa: `POST /agent/runs` ("Sveglia ora", in `AgentApi.wakeNow` senza bottone),
`GET/DELETE /agent/automations/{id}`, `DELETE /agent/threads/{id}`, `GET /agent/usage`,
`POST /agent/predictions/{id}/outcome`.

**Mancano** (servirebbero alle schermate): statistiche di attività (letti, sui tuoi asset, notificati) per 7.3 e 7.9;
feedback sui report (7.5, 7.8); ricerca nei report e nella memoria; preferenze e segnalibri delle notizie (7.9);
aggiornamento di una voce di memoria e cancellazione delle previsioni (7.12); aggiornamento di una sveglia (oggi
crea + annulla); widget su misura e pesi look-through degli ETF (7.13); cancellazione della cronologia chat da 1.10.

## Incoerenze, lacune e domande aperte

### Risolte con il backend

- **Numeri incoerenti tra schermate** (prezzo di BTC rispetto alle posizioni, impatto di un calo, quota crypto, costo AI
  2,60 € in 7.3 contro 0,42 € in 7.1/7.10, sveglie e liquidità): ora ogni schermata legge le stesse fonti (`/agent/hub`
  per il budget, le posizioni del conto per esposizioni e widget, le esecuzioni per i costi). Restano i numeri scritti
  dentro i report e le risposte del motore, che dipendono dai dati demo e dal modello.
- **Righe di 7.1 che aprivano tutte la stessa run** e il report n° 48 per la sveglia futura: ogni riga apre la propria
  esecuzione o il report che ha scritto; quelle in attesa portano a 7.10.
- **Archivio aperto per tipo**: le righe aprono il report specifico con `?id=`; i briefing aprono 7.8, gli speciali il
  layout del mattino.
- **Automazioni**: "Attiva" crea davvero l'automazione, lo switch è persistito, "Prova ora" esegue un giro reale della
  regola appena scritta; il parse in linguaggio naturale ha un endpoint lato server.
- **Sveglie**: si creano, si spostano e si annullano; ore di silenzio e pausa sono configurabili.
- **Proposte senza effetto** (7.8 "Applica pausa", "Sposta 20 €"): applicare registra la decisione sul server con
  `agent.approve` e strong auth, poi indica dove completare la modifica. Il PIN locale non è più il meccanismo (D8).
- **Chat** persistente, con risposte del motore e "Perché?" nel contesto del thread.
- **Memoria**: modifiche e cancellazioni salvate; "Cosa ha imparato" (7.7) è una vista della stessa memoria.
- **Condividi** del briefing ora funziona.
- **Scheduler**: c'è un vero job che esegue le sveglie con guardrail, budget e audit.

### Ancora aperte

- **Ingestione notizie**: non c'è un ingestore né una classificazione d'impatto; gli articoli vengono dal seed. Il funnel
  di 7.9 usa costanti minime e quello di 7.3 conta gli articoli tenuti come "sui tuoi asset".
- **Trigger non a orario**: `price`, `weight_drift` e `news` si salvano ma non c'è un watcher che crei sveglie quando
  scattano (gli avvisi di prezzo hanno un job a parte, `price-alerts`, ma nessuna schermata dopo la rimozione di 2.6); l'agente non crea sveglie "da solo"
  (`autonomous`), che compaiono solo nei dati demo.
- **Automazioni** non modificabili né eliminabili dall'interfaccia (le API ci sono); la modifica di un blocco in 7.11
  usa sempre il parser locale, anche quando il parse del server è disponibile.
- **Limiti** (sveglie massime, budget mensile) non modificabili dall'interfaccia; manca una vera pagina impostazioni
  dell'agente (l'icona `tune` porta alle sveglie).
- **7.5/7.8**: "Ascolta" senza TTS, feedback non salvato.
- **7.4, 7.5**: fonti e notizie aprono la lista notizie, non l'articolo citato.
- **7.7, 7.12**: cerca no-op; le previsioni non si possono cancellare, quindi "Cancella tutta la memoria" non è totale
  (contrasta con il testo di conferma e con il diritto alla cancellazione).
- **7.9**: preferenze notizie no-op, segnalibro senza lista "salvati", filtri senza liquidità né impatto medio.
- **7.13**: widget con definizione locale e un solo esempio (NVIDIA); "Aggiungi al report" e "Fissa in Home" senza
  effetto; la frase del callout è fissa.
- **7.1**: "Fonti lette" sono gli articoli tenuti di oggi, non le fonti lette dall'agente; manca un bottone "Sveglia ora"
  pur esistendo l'API.
- **Due fogli di strong auth diversi**: la card proposta (7.1, 7.4) e il briefing (7.8) hanno un proprio foglio solo
  password, invece del componente condiviso `src/app/shared/ui/strong-auth-sheet/` che offre anche il codice TOTP.

### Concetti ambigui

- **Briefing settimanale vs report settimanale vs briefing mensile**: i tipi sono ora `morning | weekly | special |
  briefing`, ma i testi di 7.1/7.10 dipendono dalle etichette delle sveglie e l'archivio mette i briefing tra gli
  "Speciali".
- **Automazione vs sveglia**: il badge "REGOLA" corrisponde a una sveglia `scheduled` con automazione; le sveglie
  "AGENTE" (`autonomous`) e quelle `manual` non hanno automazione.
- **Previsioni**: chi le genera e con quale formato verificabile; l'accuratezza (7.7) è calcolata nel client dalle
  previsioni con esito, e va etichettata come cumulata o mensile.
- **Budget**: il server blocca giri e risposte oltre il limite, ma non è definito se il report del mattino abbia
  priorità sulle sveglie "da solo".
- **Ore di silenzio**: oggi saltano la sveglia (`quiet_hours`); non è definito se eventi critici possano superarle né se
  la notifica debba essere rinviata al report del mattino invece di saltare il giro.

### Rischi (privacy, sicurezza, regolamentari)

- **Consulenza finanziaria**: la chat propone importi precisi su strumenti specifici, il briefing propone pause e
  spostamenti, lo scenario suggerisce un conto vincolato. Il disclaimer "informazioni generali, non consulenza
  personalizzata" è in contraddizione con raccomandazioni personalizzate: in UE (MiFID II) e in Italia (riserva di
  attività, vigilanza Consob) questa è consulenza in materia di investimenti. Serve una valutazione legale.
- **Anonimizzazione**: implementata per nomi e importi in `cloud_anonymized`, ma vanno verificati i testi liberi
  dell'utente in chat e i nomi di piattaforme e strumenti, che restano in chiaro.
- **Profilazione**: pattern come "versi meno a maggio e settembre" sono profilazione comportamentale (GDPR art. 4 e 22).
  "Cancella tutta la memoria" oggi non cancella le previsioni né gli step delle esecuzioni già salvati.
- **Prompt injection da notizie**: dichiarata in 1.10 come garanzia; con un provider AI reale va testata (separazione
  dati/istruzioni, output a schema, nessun tool di scrittura).
- **Notifiche su crolli**: messaggi come "Niente panico" possono essere letti come raccomandazione a non vendere.
- **Conti familiari e figli (area 8)**: l'agente è per famiglia e lavora per conto con `agent.use`; resta da decidere
  chi vede report e memoria di famiglia quando i conti visibili sono diversi tra i membri.
- **Condivisione**: report e run si condividono via `navigator.share` con testo che può includere dati patrimoniali.
