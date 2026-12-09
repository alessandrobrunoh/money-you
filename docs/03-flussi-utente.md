# Flussi utente end-to-end

I percorsi principali che attraversano più aree, come funzionano oggi con l'API. Per il dettaglio di ogni schermata
(endpoint, permessi, fallback) vedi le schede in [features/](features/). Dove un passaggio è ancora simulato o calcolato
solo nel frontend, è indicato.

## J1 · Primo avvio (registrazione)

```mermaid
flowchart LR
  A["1.1 Benvenuto"] -->|Inizia| R["1.4a Crea account"]
  R -->|POST /auth/register| B["1.2 Il tuo piano<br/>incolla la lista"]
  B -->|Continua: salva budget e bozza| C["1.3 Collega<br/>piattaforme"]
  B -->|Salta| H["2.1 Home"]
  C -->|Continua / Salta| H
  A -->|Accedi| L["1.4 Accedi"]
  R -.->|email| V["1.4d Conferma email"]
```

1. **Crea account (1.4a).** Nome, email e password (il server chiede almeno 10 caratteri; la forza è stimata nel
   browser). `POST /auth/register` crea utente, persona, famiglia e conto personale, manda un link di verifica via email
   e restituisce subito i token: l'utente è già dentro. La verifica dell'email (1.4d, link valido 48 ore, nuovo invio al
   massimo uno al minuto) non blocca l'uso dell'app.
2. **Il tuo piano (1.2).** L'utente incolla la propria lista in testo libero ("FTSE All-World 440 € 44%…"); un parser
   locale (`features/onboarding/data/onboarding-plan.ts`) la trasforma in voci e categorie. "Continua" salva solo se la
   lista ha almeno un importo in euro:
   - con `budget.edit`: il mese di budget (`PUT /accounts/{id}/budget/{YYYY-MM}`, reddito = totale mensile, budget
     variabile = voci di spesa);
   - con `plan.edit`: una bozza "Il mio piano" (`POST`/`PATCH /accounts/{id}/plans`) con le sue voci (`PUT …/items`).
     La bozza va poi inviata e firmata come ogni piano (J5).
3. **Collega (1.3).** Sceglie da quali piattaforme arrivano i dati (`POST`/`DELETE /accounts/{id}/connections`, serve
   `portfolio.write`). Il collegamento è solo registrato: nessuna credenziale, nessun dato scaricato (vedi J6).
4. **Home.** Entrambi i passi hanno "Salta".

Risolto rispetto ai mockup: l'account ora viene creato **prima** del piano e dei collegamenti (1.2 e 1.3 richiedono una
sessione), quindi non c'è più il problema di dove salvarli. Il PIN del dispositivo non fa parte del primo avvio: si
imposta, se si vuole, in 1.9.

## J2 · Accesso e apertura quotidiana

```mermaid
flowchart LR
  L["1.4 Accedi"] -->|POST /auth/login| T{"2FA attiva?"}
  T -->|no| H["returnUrl o 2.1"]
  T -->|sì: mfaToken| F["1.5 Codice TOTP<br/>o codice di recupero"] -->|POST /auth/login/mfa| H
  O["Riapertura con sessione salvata"] --> P{"PIN sul dispositivo?"}
  P -->|no| H
  P -->|sì| U["1.7 PIN"] --> H
  U -->|Cambia profilo| PR["1.6 Profili"]
  L --> FP["1.4b Password dimenticata"] -.->|email| RP["1.4c Nuova password"] --> L
```

- **Login.** `POST /auth/login` restituisce i token, oppure `{ mfaRequired, mfaToken }` se la 2FA è attiva; in quel
  caso 1.5 manda `POST /auth/login/mfa` con un codice TOTP o un codice di recupero. La 2FA si chiede a ogni login con
  password (non c'è "ricorda questo dispositivo").
- **Difese.** 5 errori bloccano l'account per 15 minuti (poi il blocco raddoppia fino a 24 ore), 20 tentativi per IP
  ogni 5 minuti, 10 codici errati ogni 5 minuti; un 429 porta `retryAfter`.
- **Riapertura.** All'avvio `SessionService.restore()` ricarica `/auth/me` dai token salvati (con refresh se serve).
  Se su questo dispositivo c'è un PIN, l'app resta bloccata su 1.7 finché non viene inserito; si riblocca anche dopo il
  tempo scelto in background. Il PIN sblocca solo l'interfaccia: il backend non lo vede mai (D8).
- **PIN sbagliato.** Dal 3° errore l'attesa cresce (5 s, raddoppiando fino a 5 minuti); al 10° il PIN viene
  dimenticato e la persona esce. Entrambe le difese si possono spegnere in 1.9. Contatore e PIN sono in `localStorage`.
- **Cambio profilo (1.6).** Una sola sessione alla volta: scegliere un'altra persona fa il logout e apre il login con
  la sua email.
- **Password dimenticata.** 1.4b `POST /auth/password/forgot` risponde sempre 202 (non rivela se l'email esiste); il link
  vale un'ora. 1.4c `POST /auth/password/reset` imposta la nuova password e **disconnette tutti i dispositivi**.
- **Sessione scaduta.** Su un 401 l'app rinnova i token una volta (single-flight); se il refresh token non è più
  valido torna al login con `returnUrl`.

## J3 · Controllo del mattino (il cuore del prodotto)

```mermaid
sequenceDiagram
  participant J as Job agent-wakes (ogni 60 s)
  participant A as Agente (provider AI o motore deterministico)
  participant U as Utente
  J->>J: sveglia dovuta? pausa, ore di silenzio, limite giornaliero, budget AI
  J->>A: esegue la sveglia pianificata 07:00
  A->>A: legge portafoglio e notizie, filtra per impatto
  A-->>U: report del mattino + proposte + notifica
  U->>U: 2.1 Home, card report (GET /agent/reports?kind=morning&limit=1)
  U->>U: 7.5 Report del mattino
  alt serve un'azione
    U->>U: "Cosa fare" (es. aggiorna Trade Republic) → 3.1
  else proposta dell'agente
    U->>U: Applica (strong auth) → nextStep (4.1 / 4.5 / 4.6 / 3.1)
  else vuole capire
    U->>U: "Chiedi approfondimento" → 7.2 Chat
  end
```

- Lo scheduler esiste: il job `agent-wakes` del backend (attivo con `JOBS_ENABLED=true`) gira ogni minuto, prende le
  sveglie dovute e controlla pausa, ore di silenzio, limite di sveglie al giorno e budget AI (una sveglia saltata
  registra il motivo nell'audit). Un'esecuzione può scrivere un report, una previsione, proposte e una notifica; le
  automazioni pianificate si riprogrammano nel fuso orario della famiglia.
- Il motore è il provider AI configurato quando `AI_PROVIDER=openai` (con `AI_API_URL` e `AI_MODEL`); altrimenti, e
  sempre in modalità AI "sul
  dispositivo", un motore deterministico sul server. In modalità "cloud anonimizzato" nomi e importi vengono tolti
  (gli importi diventano percentuali).
- Home mostra la card del report solo se l'agente ne ha scritto uno; la campanella porta a 7.3 e il pallino conta le
  notifiche non lette (`GET /notifications?unread=true`). Non c'è ancora un centro notifiche.
- **Applica / Ignora** su una proposta registrano la decisione sul server (`agent.approve` + strong auth) e restituiscono
  il passo successivo: l'app apre la schermata dove l'utente fa la modifica (D9: l'agente non cambia il piano da solo).
- **Mancano ancora**: l'ingestione delle notizie (gli articoli arrivano dai dati demo) e i trigger non pianificati
  (prezzo, notizia, scostamento); il feedback pollice su/giù sui report resta solo locale.

## J4 · Ciclo del mese

```mermaid
flowchart TB
  H["2.1 Home<br/>card Piano del mese"] -->|Apri il piano| M["4.4 Piano mensile<br/>GET monthly-runs/current"]
  M -->|spunta voci: PATCH …/items/{id}| M
  M --> R["4.6 Ribilancia<br/>calcolato dal server"]
  R -->|POST rebalance/apply| M
  H --> AL["2.2 Allocazione<br/>categoria fuori target"]
  AL -->|Aggiungi al piano| M
  AG["Agente: crypto sopra target"] -->|Applica → nextStep| M
```

1. Alla prima apertura del mese il server crea il **piano del mese** dal piano attivo e congela gli importi delle voci
   (budget, risparmio, investimenti). Senza un piano attivo risponde 409.
2. L'utente fa i bonifici/acquisti sulle sue piattaforme (fuori dall'app) e spunta le voci (`PATCH …/items/{id}`, serve
   `plan.edit`); progresso e timeline dei 12 mesi vengono dal server. Spuntare una voce **accredita gli obiettivi**
   finanziati da quella voce (D6); togliere la spunta lo annulla. Il server registrerebbe anche una transazione su una
   posizione se ricevesse un `holdingId`, ma il frontend non lo manda: l'acquisto non viene registrato.
3. Se una categoria è fuori tolleranza, 4.6 calcola il ribilanciamento ("solo acquisti" o anche vendite) e
   `POST rebalance/apply` aggiunge le voci `rebalance` al mese, saltando le voci standard ancora da fare.
   "Aggiungi al piano" da 2.2 (o da una proposta) aggiunge una voce al mese.
4. Non c'è ancora un job che chiude il mese: aderenza e timeline si aggiornano dai dati, il mese successivo si apre alla
   prima lettura.

## J5 · Cambiare strategia

```mermaid
sequenceDiagram
  participant P as Papà
  participant App
  participant S as Server
  participant M as Mamma
  P->>App: 4.1 Duplica come bozza / Nuovo piano
  P->>App: 4.2 Bozza v4: allocazione e importi
  P->>S: 4.3 Invia (plan.edit) → 403 strong_auth_required
  App->>P: StrongAuthSheet: password o codice TOTP
  P->>S: POST /auth/strong-auth, poi di nuovo Invia
  S->>S: una firma per titolare; Papà firma subito se ha plan.approve
  S-->>App: 200 · pending_approval
  M->>S: 4.3 Firma (plan.approve + strong auth)
  S->>S: ultima firma → v4 attivo (o programmato dal mese indicato), v3 archiviato
```

- **Invia** richiede `plan.edit` e strong auth. Il server crea una richiesta di firma per ogni titolare (proprietario,
  co-titolare, tutore); chi invia firma subito se ha `plan.approve`. Se non resta nessuno da far firmare il piano entra
  in vigore (`active`, oppure `scheduled` se parte da un mese futuro), altrimenti diventa `pending_approval`.
- **Firma o rifiuta** richiede `plan.approve` e strong auth. L'ultima firma mette in vigore il piano e archivia il
  precedente; un solo rifiuto lo rende `rejected`. **Ritira** è riservato a chi ha inviato e non chiede strong auth.
- Il job `plan-promotion` (ogni giorno alle 00:05) attiva i piani programmati quando arriva il loro mese.
- Tutte le risposte di questo flusso sono 200 con il dettaglio aggiornato del piano: il **202** con richiesta di
  approvazione riguarda invece quote, permessi e chiusura dei conti (J9).
- **4.5 Target crea sempre una nuova versione**: salvare crea una bozza dal piano attivo con i nuovi target e la nuova
  tolleranza e la invia con strong auth. In un conto con un solo titolare entra in vigore subito; altrimenti l'utente
  arriva su 4.3 per le firme. La domanda aperta della prima versione è quindi chiusa.

## J6 · Portare dentro gli investimenti

| Via | Percorso | Cosa succede oggi |
|---|---|---|
| API sola lettura | 3.1 → 3.2 → collega | Il collegamento viene **registrato** (`POST /accounts/{id}/connections`) senza credenziali; "Sync" aggiorna solo la data di ultimo sync, nessun dato scaricato |
| Open banking PSD2 | 3.1 → 3.2 → consenso banca | Registrato con scadenza del consenso a 180 giorni; "Rinnova" sposta la scadenza dal browser; nessun consenso reale |
| Import screenshot con AI | 3.1 → 3.7 | La lettura è simulata (righe da un esempio fisso in `ai-import.fallback.ts`); revisione e salvataggio sono reali (`/imports`, `/imports/{id}/confirm`) e creano le posizioni |
| Import CSV | — | Il backend sa leggere un CSV (`POST /accounts/{id}/imports/csv`) ma il frontend non lo chiama ancora |
| Manuale | 3.3 / 2.1 "+" / 2.6 → 3.5 cerca strumento → 3.6 | Acquisto/vendita/PAC/regalo, liquidità, depositi e altri beni salvati sul server (`portfolio.write`); anteprima di tasse e commissioni calcolata nel browser |

## J7 · Un obiettivo

`6.1 → 6.2 Nuovo obiettivo` (icona, nome, importo, data, fonti, accantonamento mensile → riepilogo con una proiezione
lineare locale) `→ 6.1 → 6.3 Dettaglio` (proiezione del server, scenari, "Aggiungi soldi").

- Gli obiettivi si creano sul conto attivo (`goals.edit`); 6.1 elenca quelli di tutti i conti visibili (`GET /goals`).
  Gli obiettivi condivisi compaiono in 8.2 Famiglia e nel conto figlio 8.6.
- **Ora sono collegati al piano (D6)**: le fonti di finanziamento puntano a voci del piano attivo
  (`PUT /accounts/{a}/goals/{id}/funding`), il piano non viene modificato e il server segnala le incoerenze
  (`no_active_plan`, `funding_exceeds_plan`, `funding_exceeds_item`, `source_not_in_active_plan`). Spuntare la voce in 4.4
  accredita l'obiettivo (J4). 4.4 però non mostra quale obiettivo finanzia ogni voce.
- "Aggiungi soldi" registra un contributo sull'obiettivo, non una transazione su una posizione.

## J8 · Insegnare qualcosa all'agente

`7.1 → 7.11 Nuova automazione`: l'utente scrive "Se esce una notizia importante su un ETF che ho…";
`POST /agent/automations/parse` la traduce in QUANDO / FA / AVVISA (se la chiamata fallisce, un parser locale in
`features/agent/data/automation-rule.ts` fa una traduzione a parole chiave). "Prova ora" salva l'automazione spenta, la
esegue (`POST /agent/automations/{id}/run`) e apre l'esecuzione reale in 7.4; "Attiva" la crea o la aggiorna.

- Le automazioni attive compaiono in 7.1, dove l'interruttore le accende e spegne (`/toggle`); le sveglie risultanti
  sono in 7.10, dove ora si possono creare, spostare e annullare.
- Modificare o eliminare un'automazione esistente **non è ancora possibile dall'interfaccia**, anche se l'API ha
  `PATCH` e `DELETE /agent/automations/{id}`.
- Le preferenze apprese finiscono in 7.12 Memoria, dove modifiche ed eliminazioni sono salvate sul server (le previsioni
  però non si possono cancellare).

## J9 · Aprire un conto cointestato

`8.2 Famiglia → 8.3 Nuovo conto (Cointestato) → 8.5 Invita (email, ruolo, scadenza) → 8.4 Membri e permessi`.

1. 8.3 crea il conto (`POST /accounts`, strong auth), passa al nuovo conto e apre 8.5.
2. 8.5 crea l'invito (`POST /accounts/{id}/invitations`, `members.manage` + strong auth) e mostra un link monouso
   `/invitations/{token}` da copiare.
3. **Accettare l'invito dal frontend non funziona ancora**: il backend ha l'anteprima pubblica
   (`GET /invitations/{token}`) e `POST …/accept` / `…/decline` (con sessione, stessa email), ma in `SCREENS` non c'è la
   schermata, quindi il link finisce sulla Home o sul login.
4. In 8.4 le modifiche a quote di proprietà e permessi chiedono strong auth e, se un altro titolare deve firmare,
   tornano come **202** con una richiesta di approvazione: la pagina le mostra "in attesa" e l'altro titolare firma
   in 8.4 (`/approvals/{id}/decide`). Lo stesso vale per la chiusura del conto (`account.manage`).

## J10 · Conto di un figlio

`8.2 → 8.3 (Conto figlio) → 8.6 Conto Ethan`: 8.3 può prima aggiungere il minore alla famiglia
(`POST /household/persons`), poi crea il conto `child` con il beneficiario e apre 8.6.

8.6 legge regole dei tutori, obiettivo, storico, portafoglio e transazioni dell'anno dall'API; proiezione a 18 anni e
percorso di rischio sono calcolati nel browser (rendimento 5% e discesa lineare al 30% azionario, ipotesi non mostrate).
Le regole dei tutori (due firme per i prelievi, il figlio vede il conto da 14 anni, passaggio a 18) sono in sola
lettura: l'endpoint per modificarle esiste ma non è usato. I contributi dei parenti via link regalo restano fuori dalla
v1 (D2): "Condividi" non fa nulla.

## J11 · Telefono rubato

`1.8 → 1.9 → "Telefono rubato? Disconnetti tutto"`: revoca tutte le sessioni tranne quella corrente
(`POST /auth/sessions/revoke-others`), con un foglio di conferma. 1.9 elenca anche i dispositivi connessi e permette di
revocarne uno (`DELETE /auth/sessions/{id}`).

Il caso inverso è risolto: dato che sessioni e dispositivi stanno sul server, si può fare da **qualunque dispositivo
con una sessione attiva** (un altro telefono, il browser). Anche cambiare o reimpostare la password disconnette gli
altri dispositivi. Non esiste invece una cancellazione remota dei dati locali del telefono rubato (PIN, profili, cache
offline): la cache cifrata delle risposte viene cancellata alla prima apertura online, quando il refresh viene
rifiutato; finché il telefono resta offline chi lo sblocca può consultarla (vedi
[Uso offline](01-architettura-frontend.md#uso-offline)).

## J12 · Cambiare conto attivo

`2.1 chip del conto → 8.1 bottom sheet → scelta conto → 2.1` con i dati del conto scelto. "Vista famiglia" porta a 8.2.

Ora funziona davvero: `SessionService.switchAccount()` cambia subito il conto in locale e lo salva in
`PATCH /me/preferences` (gli altri dispositivi si aprono sullo stesso conto). `PortfolioStore` e tutte le risorse che
dipendono dal conto (Home, statistiche, rischio, mercati, piani, budget) si ricaricano, quindi **tutto è
scoped al conto attivo**. Le azioni disponibili cambiano con i permessi del conto (`session.can`): per esempio in un
conto in sola lettura spariscono il "+" delle posizioni e i comandi di modifica. In 8.1 la scelta avviene al tocco,
senza conferma.
