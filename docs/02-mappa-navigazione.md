# Mappa di navigazione

Questa mappa è ricavata **dal codice** (link `routerLink`/`router.navigate` di ogni pagina e dei componenti che usa,
più le guardie e i redirect di `core/auth`), non dai mockup. Mostra come l'utente può davvero muoversi oggi e dove
mancano punti di ingresso.

## Guardie e redirect

Ogni route generata da `SCREENS` riceve una guardia in `app.routes.ts` (dettaglio in
[01-architettura-frontend.md](01-architettura-frontend.md#guardie)):

| Gruppo | Schermate | Comportamento |
|---|---|---|
| Solo ospiti (`guestGuard`) | 1.1 `/welcome`, 1.4 `/login` | Con una sessione attiva → `/home` |
| Aperte | 1.4a `/register`, 1.4b `/forgot-password`, 1.4c `/reset-password`, 1.4d `/verify-email`, 1.5 `/login/2fa` (e il path `invitations/:token`, senza schermata) | Sempre raggiungibili: servono a metà login o arrivano da link nelle email |
| Con sessione (`authGuard`) | tutte le altre, incluse 1.2 e 1.3 dell'onboarding | Senza sessione → `/login?returnUrl=…`; dopo il login si torna a `returnUrl` |

Redirect globali, oltre alle guardie:

- `''` → `/home`; qualunque path sconosciuto (`**`) → `/home` (e quindi al login se non c'è sessione).
- **Blocco PIN**: con un PIN impostato sul dispositivo, alla riapertura o al rientro dal background ogni navigazione
  porta a `/unlock?returnUrl=…`, tranne verso `/unlock`, `/profiles`, `/login`, `/register`, `/forgot-password`,
  `/reset-password`, `/verify-email`.
- **Sessione scaduta**: se il refresh del token fallisce, `/login?returnUrl=<pagina corrente>`.
- **Aggiornamento PWA**: quando una nuova versione è pronta, la navigazione successiva diventa un caricamento completo
  della stessa URL (nessun cambio di destinazione).
- Le scorciatoie del manifest PWA aprono direttamente `/plans/monthly`, `/budget` e `/agent`.

## Barra di navigazione

Cinque tab sempre visibili sulle schermate "di primo livello" (`nav: true` in `core/navigation/screens.ts`):

| Tab | Route | Schermate che la mostrano attiva |
|---|---|---|
| Home | `/home` | 2.1–2.4, 5.1, 5.2, 5.4, 5.5, 5.7, 8.2, 8.6 |
| Posizioni | `/positions` | 3.3 |
| Piani | `/plans` | 4.1, 4.4 |
| Obiettivi | `/goals` | 6.1 |
| Agente | `/agent` | 7.1, 7.3, 7.7, 7.9 |

**Mercati (2.5, 2.6) è stato rimosso** su richiesta dell'utente: niente più schermate, route, voce in `/screens` né link
(scorciatoia di Home sostituita da "Spese", chip asset di 7.9 verso la posizione). Una URL `/markets…` finisce su `/home`.

Le altre schermate (dettagli, form, wizard, accesso) nascondono la barra e hanno una freccia indietro o una X.

Da 840px di larghezza la barra diventa una **navigation rail** a sinistra, visibile su tutte le schermate dell'app
(anche dettagli e form; non su accesso e onboarding). Sulle schermate senza tab la voce attiva si ricava dalla sezione
dell'URL (`/positions`, `/connections` → Posizioni, `/plans` → Piani, `/goals` → Obiettivi, `/agent` → Agente, il resto
→ Home).

## Indietro e cronologia

`NavigationHistory` (`core/navigation/navigation-history.ts`) annota in `history.state.muDepth` quante voci dell'app
stanno sotto quella corrente (0 = prima schermata della visita: link diretto o nuova scheda). Un push aggiunge uno, un
replace lo mantiene, indietro/avanti e ricarica rileggono il valore salvato. Regole:

- **Freccia / X** (`mu-top-app-bar`): se sotto c'è una voce dell'app → `history.back()`; altrimenti va al `backLink`
  (o `/home`) **sostituendo** la voce corrente. Non aggiunge mai una voce, quindi freccia e indietro del browser /
  Android non possono rimbalzare tra figlio e genitore. `backLink` è solo il ripiego.
- **Fine di un form o di un flusso** (salvataggio, creazione, eliminazione, firma): `NavigationHistory.finish(url)` torna
  a `url` se è più sotto nella cronologia (togliendo il form e i passi intermedi, come il "pop up to" di Android),
  altrimenti lo apre sostituendo la voce corrente. Il form non resta mai nella cronologia. Accesso, 2FA, registrazione,
  logout, scelta del profilo, creazione di un conto e accettazione di un invito sostituiscono la voce corrente.
- **Tab** (barra in basso e rail): comportamento Android. Da Home una tab si apre con un push (indietro torna a Home);
  da qualunque altra schermata con la barra la tab sostituisce la voce corrente, quindi le tab non si accumulano; la
  tab Home torna alla voce Home sottostante se c'è. Indietro da una radice di tab porta a Home, indietro da Home esce.
- I bottom sheet aggiungono una voce con la stessa URL (`SheetHistory`) che eredita `muDepth`: indietro chiude il foglio.

## Grafo per area

```mermaid
flowchart TB
  subgraph S1["1 · Accesso"]
    W["1.1 Benvenuto"] -->|Inizia| RG["1.4a Crea account"] --> PS["1.2 Il tuo piano"] --> CO["1.3 Collega"]
    W -->|Accedi| LG["1.4 Accedi"]
    RG --> LG
    LG --> RG
    LG --> FP["1.4b Password dimenticata"]
    RP["1.4c Nuova password<br/>(link email)"] --> LG
    VE["1.4d Conferma email<br/>(link email)"]
    LG -->|2FA attiva| TF["1.5 2FA"]
    PR["1.6 Profili"] --> PIN["1.7 PIN"]
    PIN --> PR
  end
  LG --> HOME
  TF --> HOME
  PS -->|Salta| HOME
  CO --> HOME
  VE --> HOME
  PIN -->|returnUrl| HOME
  subgraph SET["1 · Impostazioni (nessun ingresso)"]
    SEC["1.8 Sicurezza"] --> DEV["1.9 Dispositivo"]
    SEC --> AIP["1.10 AI e privacy"]
  end
  AIP --> AC
  subgraph S2["2 · Home e analisi"]
    HOME["2.1 Home"] --> AL["2.2 Allocazione"]
    HOME --> ST["2.3 Statistiche"]
    HOME --> RI["2.4 Rischio"] --> AL
  end
  HOME --> TX["5.4 Tasse"]
  HOME --> MP["4.4 Piano mensile"]
  HOME --> TG["4.5 Target"]
  HOME --> NP["3.6 Nuova posizione"]
  HOME --> MR["7.5 Report mattino"]
  HOME --> AC["7.3 Attività"]
  HOME --> SW["8.1 Cambia conto"]
  HOME --> FA["8.2 Famiglia"]
  HOME -.->|Applica proposta| PL
  AL --> RB["4.6 Ribilancia"]
  AL --> TG
  AL --> POS["3.3 Posizioni"]
  subgraph S3["3 · Posizioni"]
    POS --> PD["3.4 Dettaglio"] --> NP
    POS --> SE["3.5 Cerca"] --> NP
    POS --> NP
    NP --> PD
    CN["3.1 Collegamenti"] --> PP["3.2 Scegli piattaforma"] --> NP
    CN --> AI["3.7 Importa con AI"] --> POS
  end
  subgraph S4["4 · Piani"]
    PL["4.1 I miei piani"] --> PB["4.2 Bozza"] --> PA["4.3 Approva"]
    PL --> MP
    PL --> TG
    PL --> RB
    TG --> PA
    MP --> RB
  end
  subgraph S5["5 · Budget (ingressi limitati)"]
    BU["5.1 Budget"]
    RC["5.2 Costi ricorrenti"] --> LO["5.3 Prestito"]
    IC["5.5 Costi investimenti"] --> SIM["5.6 Simulatore"]
  end
  SIM --> MP
  TX --> CH
  subgraph S6["6 · Obiettivi"]
    GO["6.1 Obiettivi"] --> GN["6.2 Nuovo"]
    GO --> GD["6.3 Dettaglio"] --> GN
  end
  subgraph S7["7 · Agente"]
    AG["7.1 Agente"] --> CH["7.2 Chat"]
    AG --> AC
    AG --> RN["7.4 Esecuzione"]
    AG --> MR
    AG --> WR["7.6 Report settimanale"]
    AG --> AR["7.7 Archivio"] --> BR["7.8 Briefing"]
    AG --> BR
    AG --> AL2["7.10 Sveglie"]
    AG --> AU["7.11 Automazione"] --> RN
    AG --> ME["7.12 Memoria"]
    MR --> NE["7.9 Notizie"]
    RN --> NE
    WR --> WI["7.13 Widget"] --> CH
    CH --> ME
  end
  CH --> RB
  NE --> AL
  NE --> PD
  MR --> CN
  AG -.->|Applica proposta| CN
  subgraph S8["8 · Famiglia"]
    SW --> FA
    FA --> NA["8.3 Nuovo conto"] --> IN["8.5 Invita"] --> MB["8.4 Membri"]
    NA --> CHI
    FA --> CHI["8.6 Conto figlio"]
    FA --> MB
    MB --> IN
    CHI --> MB
  end
  FA --> GD
  CHI --> GD
  PR --> IN
```

Le frecce tratteggiate sono le destinazioni scelte dal server: "Applica" su una proposta dell'agente (2.1, 7.1, 7.4)
apre il `nextStep.link` restituito da `POST /agent/suggestions/{id}/apply`, cioè 4.1, 4.5, 4.6 o 3.1 a seconda del tipo
di proposta. Anche i report 7.5 e 7.6 contengono link scritti dal server (es. 3.1, 7.13).

## Schermate senza punto di ingresso

Raggiungibili solo digitando l'URL (o da `/screens`, dalle scorciatoie del manifest o da un redirect). È ancora la
lacuna di navigazione più importante.

| Schermata | Problema | Proposta |
|---|---|---|
| **1.8 Sicurezza e privacy** | Nessun link. Manca una schermata "Profilo / Impostazioni". | Aggiungere un hub impostazioni (avatar in Home o voce in un menu) che porti a 1.8, 1.9, 1.10, 8.x |
| 1.9 Protezione dispositivo, 1.10 AI e privacy | Solo da 1.8 | Come sopra; 1.10 anche da 7.1 (icona impostazioni dell'agente) |
| 1.6 Profili, 1.7 PIN | Solo dal blocco PIN (redirect a `/unlock`) e tra loro | Accettabile: sono schermate di sblocco. Manca un'azione "Blocca ora" |
| **5.1 Budget mensile** | Nessun link in app; solo la scorciatoia "Budget" del manifest PWA | Card "Budget" in Home, oppure da 4.4 (sezione Budget del piano mensile) |
| **5.2 Costi ricorrenti** ↔ 5.3 Prestito | Si linkano solo tra loro | Da 5.1 e da 5.4 |
| **5.5 Costi degli investimenti** ↔ 5.6 Simulatore | Si linkano solo tra loro | Da 5.4 (sezione costi) e da 2.3 ("Dal lordo al netto") |
| 3.1 Collegamenti ↔ 3.2 | Solo dai link nei report 7.5/7.6 e da "Applica" su una proposta di tipo collegamento | Icona in 3.3 Posizioni ("Gestisci collegamenti") |
| 4.1 I miei piani | Da 4.4 (menu), 4.2, 4.3, 4.5 e da "Applica" su una proposta; nessun link da Home o da 6.1 | Vedi "Tab Obiettivi che contiene i piani" |
| 1.4c, 1.4d | Arrivano dai link nelle email (`?token=…`), per costruzione | — |
| Accettare un invito (`/invitations/:token`) | Il link creato in 8.5 punta a una route senza schermata: finisce su `/home` (o sul login) | Aggiungere la schermata di anteprima e accettazione |

Rispetto alla prima versione: 7.8 Briefing ora è raggiungibile anche da 7.1 ("Tutte" sotto "Da approvare"), e 4.3 non
porta più a 1.7 (la firma usa la strong auth).

## Vicoli ciechi

Schermate da cui si esce solo con "indietro" (nessun link in avanti). Accettabile per dettagli e analisi, ma da valutare:

- 2.3 Statistiche: "Chi ha fatto il rendimento" e "Dal lordo al netto" potrebbero portare a 2.2 e 5.5.
- 5.1 Budget: le categorie non hanno dettaglio; si modificano solo con i bottom sheet della pagina.
- 7.3 Attività, 7.8 Briefing, 7.12 Memoria: nessun collegamento in avanti (es. dalle previsioni della memoria ai report).

## Tab "Obiettivi" che contiene i piani

4.1 "I miei piani" attiva la tab Obiettivi, ma nessun elemento della tab Obiettivi (6.1) porta a 4.1, e 4.4 "Piano mensile"
attiva invece la tab Home. Piani e obiettivi sono concetti diversi (anche se ora gli obiettivi si finanziano da voci
del piano, D6): va deciso se i piani sono una sezione della Home (come suggerisce 2.1 con "Apri il piano") o una quinta
tab. Vedi [05-revisione-coerenza.md](05-revisione-coerenza.md).

## Elenco completo dei link uscenti

"returnUrl" indica il ritorno alla pagina di partenza dopo un login o uno sblocco (in mancanza, 2.1). I link condizionati
dai permessi sono indicati tra parentesi.

| Da | Verso |
|---|---|
| 1.1 | 1.4a, 1.4 |
| 1.4a | 1.1, 1.4, 1.2 (dopo la registrazione) |
| 1.2 | 1.3, 2.1 (Salta) |
| 1.3 | 1.2, 2.1 |
| 1.4 | 1.1, 1.4a, 1.4b, 1.5 (2FA attiva), returnUrl |
| 1.4b | 1.4 |
| 1.4c | 1.4 (anche `?reset=done` dopo il salvataggio), 1.4b |
| 1.4d | 2.1, 1.4 |
| 1.5 | 1.4, returnUrl |
| 1.6 | 1.7 o 2.1 (persona corrente), 1.4 (altra persona, dopo il logout), 8.5 (`members.manage`) |
| 1.7 | returnUrl, 1.6, 1.4 ("Hai dimenticato il PIN?") |
| 1.8 | 1.9, 1.10, 1.4 (Esci) |
| 1.9 | 1.4 ("Telefono rubato? Disconnetti tutto") |
| 1.10 | 7.3 |
| 2.1 | 2.2, 2.3, 2.4, 5.1, 5.2, 5.7, 3.6 (`portfolio.write`), 4.4, 4.5, 5.4, 7.3, 7.5, 8.1, 8.2, 8.6; "Applica" → 4.1, 4.5 o 4.6 |
| 2.2 | 2.2 (altre categorie), 3.3, 4.5, 4.6 |
| 2.3 | — |
| 2.4 | 2.2 |
| 3.1 | 3.2, 3.7 |
| 3.2 | 3.1, 3.6 |
| 3.3 | 3.4, 3.5, 3.6 |
| 3.4 | 3.3, 3.6 |
| 3.5 | 3.6 |
| 3.6 | 3.3, 3.4 |
| 3.7 | 3.3 |
| 4.1 | 4.2, 4.3, 4.4, 4.5, 4.6 |
| 4.2 | 3.5, 4.1, 4.3 |
| 4.3 | 4.1, 4.2 |
| 4.4 | 4.1, 4.5, 4.6 |
| 4.5 | 4.1, 4.3, 7.2 |
| 4.6 | 4.4 |
| 5.1 | — |
| 5.2 | 5.3 |
| 5.3 | 5.2 |
| 5.4 | 7.2 |
| 5.5 | 5.6 |
| 5.6 | 4.4 |
| 6.1 | 6.2 (`goals.edit`), 6.3 |
| 6.2 | 6.1 (6.3 in modifica) |
| 6.3 | 6.1, 6.2 (modifica, `goals.edit`) |
| 7.1 | 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.10, 7.11, 7.12; "Applica" → 4.1, 4.5, 4.6 o 3.1 |
| 7.2 | 4.6, 7.3, 7.12 |
| 7.3 | — |
| 7.4 | 7.1, 7.9; "Applica" → 4.1, 4.5, 4.6 o 3.1 |
| 7.5 | 7.2, 7.9, link nel corpo del report (es. 3.1) |
| 7.6 | link nel corpo del report (es. 7.13), 7.1 |
| 7.7 | 7.5, 7.6, 7.8, 7.12 |
| 7.8 | — |
| 7.9 | 3.4 (strumento posseduto), 2.2, 3.3, articolo esterno |
| 7.10 | 7.3 |
| 7.11 | 7.1, 7.4 |
| 7.12 | — |
| 7.13 | 7.2 |
| 8.1 | 2.1, 8.2 |
| 8.2 | 2.1, 6.3, 8.1, 8.3, 8.4, 8.6 |
| 8.3 | 8.2; dopo la creazione 2.1 (personale/prova), 8.5 (cointestato o sola lettura), 8.6 (figlio) |
| 8.4 | 8.2, 8.5 |
| 8.5 | 8.4 |
| 8.6 | 8.2, 8.4, 6.3 |
