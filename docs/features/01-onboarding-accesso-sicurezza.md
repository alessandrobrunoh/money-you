# Onboarding, accesso e sicurezza (1.1–1.10)

## Scopo

Questa area è la porta d'ingresso di Money You e il posto dove l'app fa le sue promesse di sicurezza. Ha tre funzioni:

1. **Onboarding** (1.1–1.3): presenta il prodotto (piano di allocazione rispettato, agente AI che legge mercati e notizie,
   famiglia), raccoglie un primo piano mensile da una lista incollata e chiede da quali piattaforme arrivano i dati.
2. **Accesso** (1.4–1.7): account per persona con email e *password principale*, secondo fattore (TOTP, FIDO2,
   approvazione da altro dispositivo, codici di recupero), scelta del profilo su un telefono condiviso dalla famiglia,
   sblocco quotidiano con PIN a 6 cifre o biometria.
3. **Sicurezza e privacy** (1.8–1.10): blocco automatico, difese contro furto/smarrimento (cancellazione locale dopo
   N tentativi, attesa crescente, logout dopo 14 giorni), dispositivi connessi, backup cifrato, e soprattutto **dove
   gira il modello AI** e **cosa può fare l'agente**.

Il messaggio di fondo, ripetuto in quasi ogni schermata, è *zero-knowledge*: "Nessun dato è leggibile senza la tua
password, nemmeno da noi" (1.4), "chiave derivata sul telefono (Argon2id), dati cifrati AES-256-GCM. Il server vede solo
dati cifrati" (1.4). Questa promessa ha conseguenze pesanti su tutto il backend (vedi
[Modello di autenticazione e cifratura](#modello-di-autenticazione-e-cifratura)) ed è in tensione con altre funzioni
dell'app (agente che lavora di notte, open banking, AI in cloud).

Stato del codice: tutto è mock. Nessuna guardia di route, nessuna persistenza, nessuna crittografia. Gli store sono
singleton Angular in memoria: `AuthSession` (`src/app/features/onboarding/data/auth-session.ts`),
`SecuritySettingsStore` (`src/app/features/settings/data/security-settings-store.ts`) e `HouseholdStore`
(`src/app/core/data/household-store.ts`). La route radice reindirizza a `/home` (`src/app/app.routes.ts`), quindi
l'onboarding non è il punto d'ingresso effettivo dell'app.

## Schermate

### 1.1 Benvenuto — `/welcome`

- **A cosa serve**: primo contatto. Carosello di tre slide che spiega il valore del prodotto; avvia l'onboarding o
  ripristina un backup.
- **Cosa mostra** (`onboarding-welcome.mock.ts`, `welcome-page.html`):
  - Slide "Il tuo piano, rispettato. Senza fogli Excel." — controllo delle percentuali, agente su mercati e notizie,
    "Dati cifrati sul telefono, nessun accesso ai tuoi soldi".
  - Slide "L'agente lavora mentre dormi." — report ogni mattina, avvisi solo se una notizia tocca i tuoi asset,
    "Propone, non esegue: ogni azione la approvi tu".
  - Slide "Tutta la famiglia, un solo patrimonio." — un profilo per persona con il suo PIN, conti cointestati e dei
    figli, "Ognuno vede solo quello che decidi tu".
  - Illustrazione decorativa a forme M3 (`onboarding-hero.ts`, `aria-hidden`), pallini di paginazione.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Swipe, frecce sinistra/destra, pallini | Cambia slide (`goTo`, `onScroll`, `onKey`); rispetta `prefers-reduced-motion` |
  | "Inizia" | `/onboarding/plan` (1.2) |
  | "Ripristina da backup" | Apre il bottom sheet "Ripristina da backup" |
  | Sheet: "File di backup" (.mubackup) | Chiude lo sheet e va a `/login` (nessun file picker: no-op funzionale) |
  | Sheet: "Da un altro telefono" (QR) | Chiude lo sheet e va a `/login` (nessuno scanner: no-op funzionale) |

- **Logica e regole**: solo stato UI (`active`, `restoreOpen`) in `welcome-page.ts`. Il testo dello sheet dichiara che il
  backup è cifrato e che dopo la scelta verrà chiesta la password principale: il backup è quindi cifrato con una chiave
  derivata (direttamente o indirettamente) dalla password principale.

### 1.2 Il tuo piano — `/onboarding/plan`

- **A cosa serve**: passo 1 di 3. L'utente incolla la lista con cui oggi divide lo stipendio (spesso da un foglio o una
  nota) e "l'agente" la trasforma in un piano per categorie, senza moduli da compilare.
- **Cosa mostra** (`plan-setup-page.html`):
  - Card "Incolla la tua lista" con chip "Incolla"; in modalità incolla, un campo multilinea con "Annulla" e "Riconosci".
  - Card riepilogo: donut con il totale in %, "N voci riconosciute", "L'agente ha raggruppato la lista in K categorie".
  - Lista dei gruppi riconosciuti (titolo, categoria, valore in % o in euro).
  - Se non c'è nessuna voce: callout di avviso.
  - Precompilato con la lista di esempio del mockup (12 righe, 6 gruppi): `SAMPLE_PLAN_TEXT`.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | "Incolla" | Apre il campo; prova a leggere gli appunti (`navigator.clipboard.readText`), se negato tiene il testo attuale |
  | "Riconosci" (disabilitato se testo vuoto) | `parsePlanText(draft)` sostituisce i gruppi, chiude il campo |
  | "Annulla" | Chiude il campo senza riconoscere |
  | "Modifica" / "Fatto" | Attiva la modalità modifica: per ogni gruppo compare "Rimuovi" |
  | "Rimuovi" (icona) | Elimina l'intero gruppo (non la singola riga) |
  | "Continua" | `/onboarding/connect` (1.3); disabilitato se non ci sono gruppi. I gruppi non vengono salvati da nessuna parte |
  | Freccia indietro | `/welcome` |

- **Logica e regole** (`src/app/features/onboarding/data/onboarding-plan.ts`) — il "riconoscimento AI" è un parser a regex
  deterministico:
  - Divide il testo per riga o `;`. Toglie bullet/numerazione iniziale.
  - Estrae una percentuale `(\d+([.,]\d+)?)\s*%` e un importo in euro (`€ 440`, `440 €`, `440 eur`, `440 euro`);
    formato italiano (`.` migliaia, `,` decimali).
  - Scarta le righe senza né importo né percentuale.
  - Categoria per parole chiave, nell'ordine: `crypto` (btc, eth, sol, …), `thematic` (clean, energy, semicond, robot,
    ai, cyber, …), `etf` (ftse, msci, s&p, vwce, swda, …), `savings` (risparm, conto, cash, emergenz, …), `budget`
    (spes, affitto, bollett, mutuo, casa, …), altrimenti `other`.
  - Raggruppa per categoria in ordine di prima comparsa; titolo = nome della riga se il gruppo ne ha una sola,
    altrimenti "N &lt;plurale&gt;" (es. "4 ETF tematici"); `amount` e `percent` sono somme (null se nessuna riga li ha).
  - Pesi del donut (`planShares`): i gruppi con % usano la %; i gruppi con solo importo si dividono il resto
    `rest = max(0, 100 − Σ%)` in proporzione all'importo (o in parti uguali se gli importi sono tutti nulli).
    Con l'esempio: Σ% = 18 + 44 + 12 + 4 + 2 = 80, quindi "Spese variabili 200 €" riceve il 20% (coerente: 200 € su
    1.000 €).
  - Valore mostrato per riga: la % se presente, altrimenti l'importo.
  - Totale nel donut: somma dei pesi arrotondata a un decimale; può superare 100% se le percentuali scritte superano 100
    (nessuna validazione).

### 1.3 Collega — `/onboarding/connect`

- **A cosa serve**: passo 2 di 3. Dichiarare da dove arrivano i dati del portafoglio: API in sola lettura, open banking
  PSD2 o import di file.
- **Cosa mostra** (`connect-sources-page.html`, `onboarding-sources.mock.ts`):
  - Barra di ricerca "Cerca tra 400+ banche, broker, exchange" (il catalogo mock ha 14 voci + 3 in evidenza).
  - Tre card in evidenza: **Kraken** (chiave API in sola lettura, "Vede i saldi. Non può fare ordini né prelievi."),
    **Revolut** (open banking PSD2, "Consenso della banca, da rinnovare ogni 180 giorni."), **Trade Republic**
    (export CSV/PDF o screenshot, "l'agente legge CSV, PDF o screenshot").
  - Con una query: sezione "Dal catalogo" con i risultati; se nessun risultato né in evidenza né in catalogo, callout
    "Nessuna piattaforma trovata. Puoi aggiungere i saldi a mano dopo l'accesso, da Posizioni."
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Ricerca | Filtra in evidenza e catalogo su `nome + tipo`, senza accenti e senza maiuscole |
  | "Collega" / "Importa" | Alterna lo stato collegato nel `Set` locale; il bottone diventa badge "Collegato"/"Importato". Nessun form per la chiave API, nessun OAuth PSD2, nessun file picker |
  | Badge "Collegato"/"Importato" | Annulla il collegamento |
  | "Mostra le più usate" (nel callout) | Svuota la ricerca |
  | "Continua" / "Continua con N piattaforme" | `/login` (1.4). Le scelte non vengono salvate |
  | Freccia indietro | `/onboarding/plan` |

- **Logica e regole**: `SourceMethod = 'connect' | 'import'`. Stato puramente locale (`linked: Set<string>`). Il
  catalogo è dato di configurazione (andrà servito dal backend). Il dettaglio dei collegamenti è nell'area 3 (3.1–3.2).

### 1.4 Accedi — `/login`

- **A cosa serve**: autenticazione con email e password principale. Il sottotitolo fissa il modello: "Ogni persona ha il
  suo account. Nessun dato è leggibile senza la tua password, nemmeno da noi."
- **Cosa mostra** (`login-page.html`):
  - Campi Email e "Password principale" (precompilati nel mock: `papa@email.it` / `Montagna#2025!`); il focus va sulla
    password.
  - Indicatore di robustezza ondulato sotto la password.
  - Card "Zero-knowledge: chiave derivata sul telefono (Argon2id), dati cifrati AES-256-GCM. Il server vede solo dati
    cifrati."
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | "Continua" (submit) | Valida; se valido va **sempre** a `/login/2fa` (1.5). Nessuna verifica delle credenziali, nessun errore "password errata" |
  | "Usa chiave di sicurezza" | Va diretto a `/profiles` (1.6), saltando password e 2FA (il commento lo giustifica: una passkey è già un secondo fattore) |
  | Freccia indietro | `/onboarding/connect` |
  | Mancano | "Password dimenticata", "Crea account", stato di blocco per troppi tentativi |

- **Logica e regole** (`login-page.ts`, `onboarding-password.ts`):
  - Email valida se `^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`; password solo obbligatoria. Errori mostrati dopo il primo submit.
  - Robustezza (`passwordStrength`): punteggio +1 per lunghezza ≥ 8, +1 per ≥ 12, +1 per maiuscole e minuscole, +1 per
    cifre, +1 per simboli; punteggio azzerato se inizia con una parola comune (`password`, `qwerty`, `123456`, `ciao`,
    `money`, …) o è un solo carattere ripetuto. Livello: lunghezza &lt; 8 o punteggio ≤ 1 → Debole (25), 2 → Media (50),
    3–4 → Buona (75), 5 → Forte (100). Stima ingenua, non zxcvbn.

### 1.5 Verifica in due passaggi — `/login/2fa`

- **A cosa serve**: secondo fattore richiesto quando l'accesso arriva da un dispositivo nuovo (sopratitolo "NUOVO
  DISPOSITIVO RILEVATO"). "Senza questo passaggio la password da sola non basta."
- **Cosa mostra** (`two-factor-page.html`):
  - Campo a 6 caselle per il codice dell'app authenticator (mock: `48291` già digitato), anello con il conto alla
    rovescia del periodo di 30 s.
  - "Altri metodi": Chiave hardware (FIDO2, "YubiKey o simili"), "Approva da un altro dispositivo" ("iPad di Papà ·
    attivo"), "Codice di recupero" ("10 codici monouso salvati").
  - Checkbox "Non chiedere più su questo telefono" (attiva di default).
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Digitazione codice | Azzera errore e messaggio di stato |
  | "Verifica" | Se mancano cifre: errore "Inserisci tutte e 6 le cifre."; altrimenti `/profiles` (1.6). Il codice non viene verificato |
  | Chiave hardware / Altro dispositivo / Codice di recupero | No-op: mostra solo "&lt;metodo&gt;: richiesta inviata (demo)." |
  | "Non chiedere più su questo telefono" | No-op: il valore non è usato |
  | Freccia indietro | `/login` |

- **Logica e regole** (`two-factor-page.ts`): timer a 1 s; a 0 riparte da 30 (`PERIOD`); se in quel momento il codice è
  parziale viene cancellato con "Codice scaduto: inserisci quello nuovo." (simula il cambio del codice TOTP). Un codice
  completo non viene invalidato allo scadere (lato server va comunque accettata una finestra di tolleranza).

### 1.6 Chi usa l'app — `/profiles`

- **A cosa serve**: il telefono è condiviso in famiglia; ogni adulto ha un profilo con il suo PIN, i suoi conti e il suo
  agente. "I conti condivisi compaiono a entrambi."
- **Cosa mostra** (`profile-picker-page.html`, `auth-session.ts`, `auth-profiles.mock.ts`):
  - Una card per profilo adulto (Papà, Mamma): avatar, nome, badge "N conti", "ultimo accesso oggi/ieri".
  - Card "Aggiungi un profilo — partner, familiare o consulente".
  - Callout "I conti dei figli si gestiscono dai profili dei genitori."
  - Nessuna freccia indietro (`leading="none"`).
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Card profilo | `AuthSession.select(personId)`, poi `/unlock` (1.7) |
  | "Aggiungi un profilo" | `/accounts/cointestato/invite` (8.5), con il conto cointestato cablato |

- **Logica e regole**: i profili sono `AUTH_PROFILES` (solo `papa` e `mamma`) incrociati con `HouseholdStore.people`.
  `accountCount = accounts.filter(a => a.owners.includes(personId)).length`: Papà 3 (Personale, Cointestato, Prova ·
  Casa 2030), Mamma 2 (Cointestato, Mamma). I conti dei figli hanno `owners: ['ethan']` / `['carol']`, quindi non
  contano per i genitori anche se 8.x dice "Sei tutore". `profileId` di default è `HouseholdStore.me()` (Papà).

### 1.7 Sblocco PIN — `/unlock`

- **A cosa serve**: sblocco quotidiano del profilo scelto (o dopo il blocco automatico) con PIN a 6 cifre o biometria.
  È anche, impropriamente, la destinazione di "Cambia PIN" (1.8) e di "Approva con PIN" (4.3).
- **Cosa mostra** (`pin-unlock-page.html`): avatar e "Ciao &lt;nome&gt;", "Inserisci il PIN per sbloccare" (o "PIN errato,
  riprova"), 6 pallini, tastierino con tasto biometrico; accetta anche la tastiera fisica (`captureKeyboard`).
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | 6ª cifra | `AuthSession.verify(pin)`: se valido, dopo 220 ms va a `/home`; se errato, animazione di errore e reset dopo 600 ms |
  | Tasto biometrico | Riempie i pallini e va a `/home` dopo 260 ms (nessun controllo, nessun rispetto dell'impostazione Face ID) |
  | "Non sei tu? Cambia profilo" | `/profiles` |
  | "Hai dimenticato il PIN?" | `/login` (corretto concettualmente: si rientra con la password principale) |

- **Logica e regole** (`auth-session.ts`, `auth-profiles.mock.ts`): `verify(pin) = /^\d{6}$/.test(pin) && pin !==
  '000000'`. Non c'è contatore di tentativi: né "attesa crescente dopo 3 errori" (1.9) né "cancella dopo 10 tentativi"
  (1.8/1.9) sono implementati. La destinazione è sempre `/home`, qualunque sia il motivo per cui si è arrivati qui.

### 1.8 Sicurezza e privacy — `/settings/security`

- **A cosa serve**: pannello riassuntivo delle protezioni del profilo su questo dispositivo.
- **Cosa mostra** (`security-page.html`, `protection-status-card.ts`):
  - Card di stato con livello (alta/media/bassa, colore success/warning/error) e protezioni attive.
  - **Accesso**: "PIN a 6 cifre" (switch), "Face ID — Sblocca senza PIN" (switch), "Blocco automatico" (riassunto, es.
    "Dopo 30 s"), "Cambia PIN".
  - **Privacy**: "Nascondi importi — Mostra solo le % finché non tocchi" (switch), "Sfoca nel multitasking" (switch).
  - **Protezione dati**: "Backup crittografato — Ultimo: 28 nov · iCloud", "Cancella dopo 10 tentativi — Elimina tutti
    i dati locali" (switch).
  - Callout: "I dati restano sul dispositivo e sono cifrati con AES-256. Nessun accesso ai tuoi conti: solo inserimenti
    manuali."
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Switch PIN, Face ID, Sfoca, Cancella dopo 10 | Aggiornano `SecuritySettingsStore` (in memoria) e il livello di protezione |
  | Switch "Nascondi importi" | `HouseholdStore.hideAmounts`, lo stesso stato dell'occhio in Home (2.1) e Famiglia (8.2) |
  | "Blocco automatico" | `/settings/device` (1.9) |
  | "Cambia PIN" | `/unlock` (1.7): è lo sblocco, non un flusso di cambio PIN; dopo il PIN si finisce in Home |
  | "Backup crittografato" | `backupNow()`: l'etichetta diventa "Ultimo: adesso · iCloud" (nessun backup reale, nessuna conferma) |

- **Logica e regole** (`security-settings-store.ts`):
  - Protezioni attive = `[PIN se attivo, Face ID se attivo, 'backup cifrato']` (il backup è sempre conteggiato), unite in
    italiano ("PIN, Face ID e backup cifrato attivi").
  - Livello: PIN spento → **bassa**; altrimenti se `eraseAfterFailures` spento **e** Face ID spento → **media**;
    altrimenti **alta**.
  - Non entrano nel calcolo: 2FA, blocco automatico, logout dopo 14 giorni, numero di dispositivi, modalità AI.

### 1.9 Protezione dispositivo — `/settings/device`

- **A cosa serve**: "Se perdi il telefono". Tempo di blocco, difese locali, dispositivi connessi, pulsante di emergenza.
- **Cosa mostra** (`device-protection-page.html`, `settings.mock.ts`):
  - "Blocca l'app dopo": Subito / 30 s / 2 min / 5 min (default 30 s); nota "PIN a 6 cifre richiesto a ogni apertura.
    Niente sblocco biometrico."
  - **Difese**: "Cancella dati locali — Dopo 10 PIN errati. I dati restano cifrati sul cloud." (stesso stato di 1.8),
    "Nascondi importi — Nel multitasking e negli screenshot" (`hideInScreenshots`, diverso dal "Nascondi importi" di
    1.8), "Rallenta i tentativi — Attesa crescente dopo 3 errori", "Disconnetti dopo 14 giorni — Serve di nuovo la
    password principale" (default spento).
  - **Dispositivi connessi** (contatore): "iPhone 15 · questo — Milano · ora" (badge "Attivo"), "iPad di Papà — Milano ·
    2 giorni fa" (bottone "Rimuovi").
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Segmenti "Blocca l'app dopo" | `lockAfter`; aggiorna il riassunto di 1.8. Nessun timer di blocco reale |
  | Switch Difese | Aggiornano lo store; nessun effetto reale |
  | "Rimuovi" | Toglie il dispositivo dalla lista, senza conferma |
  | "Telefono rubato? Disconnetti tutto" | Tiene solo il dispositivo corrente nella lista e va a `/login`, senza conferma |

- **Logica e regole**: `disconnectOthers()` filtra `current === true`; il commento della pagina dice "sign out of this
  one" ma nella lista il dispositivo corrente resta. La posizione ("Milano") implica geolocalizzazione IP lato server.

### 1.10 AI e privacy — `/settings/ai-privacy`

- **A cosa serve**: scegliere dove gira il modello dell'agente e rendere esplicito, in modo non negoziabile, cosa
  l'agente può e non può fare.
- **Cosa mostra** (`ai-privacy-page.html`, `settings.mock.ts`):
  - **Dove gira il modello** (radio card, default `anon`):
    - *Sul dispositivo* — "Più lento, nessun dato esce dal telefono".
    - *Cloud anonimizzato* — "Invia solo % e nomi asset, mai importi o piattaforme".
    - *Cloud completo* — "Risposte più precise, invia anche gli importi".
  - **Cosa può fare** (politica fissa, non modificabile): leggere allocazione e target → Sì; proporre modifiche ai
    target → Sì; salvare modifiche → Sempre con PIN; muovere denaro o fare ordini → Mai, non è possibile; seguire
    istruzioni trovate nelle notizie → Mai.
  - "Registro attività AI — 23 richieste · 2 modifiche approvate".
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Radio modalità | `aiMode` nello store; nessun'altra schermata lo legge |
  | "Registro attività AI" | `/agent/activity` (7.3), che però mostra risvegli, articoli e notifiche dell'agente, non richieste e approvazioni |
  | "Cancella cronologia chat" | `clearAiHistory()`: azzera i contatori `{requests, approved}`; il bottone diventa "Cronologia cancellata" e si disabilita. La chat (7.2) non viene toccata |

- **Logica e regole**: riepilogo `"{n} richiest(a/e) · {m} modific(a/he) approvat(a/e)"`, "Nessuna richiesta" se 0.
  Le cinque regole sono una costante (`AI_PERMISSIONS`): vanno trattate come **invarianti del backend**, non come
  preferenze.

## Flusso dell'area

```mermaid
flowchart TD
  W["1.1 Benvenuto"] -->|"Inizia"| P["1.2 Il tuo piano"]
  W -->|"Ripristina da backup"| RS["Sheet ripristino"]
  RS -->|"File o QR"| L["1.4 Accedi"]
  P -->|"Continua"| C["1.3 Collega"]
  C -->|"Continua"| L
  L -->|"Continua"| F["1.5 Secondo fattore"]
  L -->|"Usa chiave di sicurezza"| PR["1.6 Chi usa l'app"]
  F -->|"Verifica"| PR
  PR -->|"Card profilo"| U["1.7 Sblocco PIN"]
  PR -->|"Aggiungi un profilo"| INV["8.5 Invita persona (cointestato)"]
  U -->|"PIN o biometria"| H["2.1 Home"]
  U -->|"Non sei tu?"| PR
  U -->|"Hai dimenticato il PIN?"| L
  S["1.8 Sicurezza e privacy"] -->|"Blocco automatico"| D["1.9 Protezione dispositivo"]
  S -->|"Cambia PIN"| U
  D -->|"Disconnetti tutto"| L
  A["1.10 AI e privacy"] -->|"Registro attività AI"| ACT["7.3 Attività agente"]
  PA["4.3 Approva piano"] -->|"Approva con PIN"| U
  X["Nessun punto d'ingresso"] -.-> S
  X -.-> A
```

Nota: 1.8, 1.9 e 1.10 non sono raggiungibili da nessuna schermata dell'app (solo dall'indice `/screens`). Manca una voce
"Impostazioni" o "Profilo" (per esempio dall'avatar in Home o dal selettore conti 8.1).

Flusso atteso per un'app reale (stato di blocco), che il frontend dovrà implementare con guardie di route:

```mermaid
flowchart TD
  N["Nessun account sul dispositivo"] -->|"Registrazione o login"| AU["Autenticato, chiave in memoria"]
  N -->|"Ripristino backup"| AU
  AU -->|"Inattività oltre lockAfter o app in background"| LK["Bloccato, sessione valida"]
  LK -->|"PIN o biometria corretti"| AU
  LK -->|"3 errori"| SL["Attesa crescente"]
  SL -->|"PIN corretto"| AU
  SL -->|"10 errori con wipe attivo"| WP["Dati locali del profilo cancellati"]
  WP --> N
  AU -->|"14 giorni senza password, sessione revocata, logout"| RE["Serve password principale"]
  LK -->|"Hai dimenticato il PIN?"| RE
  RE -->|"Password e, se dispositivo nuovo, 2FA"| AU
```

## Modello di autenticazione e cifratura

### Cosa promette la UI

| Promessa | Dove |
|---|---|
| Un account per persona, email + password principale | 1.4, 1.1 slide 3 |
| Nessun dato leggibile senza la password, nemmeno dal fornitore | 1.4 |
| Chiave derivata sul telefono con Argon2id, dati AES-256-GCM, server vede solo dati cifrati | 1.4 |
| 2FA su dispositivo nuovo: TOTP, FIDO2, approvazione da altro dispositivo, 10 codici di recupero; "ricorda questo telefono" | 1.5 |
| Passkey/chiave di sicurezza come alternativa a password + 2FA | 1.4 |
| Più profili sullo stesso telefono, ognuno con PIN, conti e agente propri; conti condivisi visibili a entrambi | 1.6 |
| PIN a 6 cifre per profilo e dispositivo; biometria opzionale | 1.7, 1.8 (ma 1.9 dice "niente sblocco biometrico") |
| Wipe locale dopo 10 PIN errati, attesa crescente dopo 3 | 1.8, 1.9 |
| Logout forzato dopo 14 giorni, revoca dei dispositivi, "disconnetti tutto" | 1.9 |
| Backup cifrato (iCloud o file `.mubackup`, trasferimento via QR) sbloccabile con la password principale | 1.1, 1.8 |
| "I dati restano sul dispositivo" e insieme "restano cifrati sul cloud" | 1.8 vs 1.9 |

### Proposta di architettura coerente con queste promesse

Schema ispirato ai password manager zero-knowledge (separazione tra *autenticazione* e *cifratura*):

```mermaid
flowchart TD
  PW["Password principale"] -->|"Argon2id con salt e parametri dal server"| MK["Master key, solo sul client"]
  MK -->|"HKDF etichetta auth"| AK["Auth key, o protocollo OPAQUE"]
  MK -->|"HKDF etichetta enc"| EK["Chiave di cifratura della master key"]
  AK -->|"Verificata dal server, che ne salva solo un hash"| SRV["Server: sessione"]
  EK -->|"Sblocca"| VK["Vault key utente, casuale"]
  VK -->|"Cifra"| PK["Chiave privata X25519 utente"]
  PK -->|"Apre"| AKEY["Chiave del conto: personale, cointestato, figlio, prova"]
  AKEY -->|"AES-256-GCM"| DATA["Dati: posizioni, piani, budget, obiettivi, chat"]
  RK["Recovery key stampata"] -->|"Copia alternativa"| VK
  PRF["Passkey con estensione PRF"] -->|"Copia alternativa"| VK
  DK["Chiave di dispositivo in Secure Enclave o Keystore"] -->|"Cache locale protetta da PIN o biometria"| VK
```

Punti chiave:

- **La password non lascia mai il telefono.** Il server riceve solo una prova derivata (auth key) o, meglio, esegue
  OPAQUE (aPAKE, RFC 9807), così un furto del database non dà un verificatore utile e il server non vede mai la
  password. Il salt e i parametri Argon2id sono restituiti da un endpoint di *prelogin*, che per email inesistenti deve
  rispondere con valori deterministici fittizi per non rivelare quali email sono registrate.
- **Vault key casuale incapsulata.** I dati non sono cifrati direttamente con la chiave derivata dalla password: si cifra
  una vault key casuale. Cambiare password significa solo re-incapsularla; restano valide le copie protette da recovery
  key, passkey e dispositivo.
- **Chiavi per conto, non per persona.** I conti cointestati, dei figli e la sola lettura del commercialista (8.x:
  "Sola lettura · fino al 30 giu") richiedono una chiave simmetrica per conto, incapsulata con la chiave pubblica di
  ogni membro autorizzato. La revoca di un membro richiede la **rotazione** della chiave del conto (almeno per i dati
  nuovi); la scadenza "fino al 30 giu" non può essere imposta solo dal server se il membro ha già scaricato la chiave.
- **2FA protegge l'autenticazione, non la cifratura.** TOTP, FIDO2 e codici di recupero decidono se il server consegna
  il blob cifrato e la vault key incapsulata. Il segreto TOTP sta sul server (cifrato con una chiave del server/KMS): è
  normale, perché non serve a decifrare i dati. Conseguenza da comunicare: **i codici di recupero 2FA non recuperano i
  dati se si dimentica la password principale**. Serve una recovery key separata (kit di emergenza) oppure si accetta la
  perdita dei dati.
- **"Usa chiave di sicurezza" (1.4).** Una passkey può sostituire password + 2FA per l'autenticazione, ma per decifrare
  serve una chiave: va usata l'estensione WebAuthn PRF per derivare una chiave che sblocca una copia della vault key.
  Senza PRF la passkey può essere solo un secondo fattore dopo la password.
- **"Approva da un altro dispositivo" (1.5).** Il dispositivo fidato, oltre ad approvare, può consegnare la vault key al
  nuovo dispositivo cifrandola con una sua chiave pubblica effimera, con confronto di un codice a schermo (number
  matching) contro il phishing.
- **PIN per dispositivo e per profilo.** Il PIN non è una chiave crittografica: 10^6 combinazioni si provano offline in
  un attimo. Deve sbloccare una copia della vault key protetta da una chiave hardware non esportabile (Secure Enclave /
  Android Keystore con limite di tentativi e richiesta di presenza utente), oppure un meccanismo assistito dal server con
  contatore di tentativi lato server. Il contatore "3 errori → attesa, 10 errori → wipe" va tenuto in un posto che
  l'attaccante non può azzerare (hardware o server), non in `localStorage`.
- **Profili multipli sullo stesso telefono (1.6).** Ogni profilo è un account distinto con la propria sessione, la
  propria copia locale della vault key incapsulata, il proprio PIN e le proprie impostazioni. Il selettore deve mostrare
  solo gli account che hanno già fatto login su quel dispositivo; "Aggiungi un profilo" su questo telefono significa
  "fai login con un altro account", non "invita una persona in un conto". Il wipe dopo 10 tentativi deve riguardare
  **solo il profilo attaccato**, altrimenti un familiare può cancellare i dati locali di un altro (o tutti) sbagliando
  il PIN di proposito.
- **Sessioni e dispositivi.** Ogni dispositivo registra una propria chiave pubblica; le sessioni sono token di refresh
  legati al dispositivo. "Disconnetti dopo 14 giorni" è una politica di scadenza lato server. "Rimuovi" e "Disconnetti
  tutto" revocano i token, ma **non cancellano i dati già scaricati** sul dispositivo rubato: serve un flag di wipe remoto
  (eseguito al prossimo contatto) e, per sicurezza, la rotazione della vault key e delle chiavi dei conti.

### Cosa vede il server se i dati sono cifrati lato client

| Il server vede (metadati) | Il server non vede (zero-knowledge reale) |
|---|---|
| Email, parametri KDF, verificatore OPAQUE o hash dell'auth key | Password, master key, vault key |
| Chiavi incapsulate (opache), chiavi pubbliche | Importi, saldi, posizioni, ticker, percentuali, piani, target |
| Grafo della famiglia: chi condivide quale conto, ruoli, tutele dei minori | Obiettivi, budget, spese ricorrenti, mutui, tasse |
| Dispositivi, IP, città, orari di accesso, user agent | Contenuto della chat con l'agente (se on-device) |
| Fattori 2FA registrati, segreto TOTP, contatori | Nomi dei piani e dei conti, se cifrati |
| Dimensione e frequenza degli aggiornamenti cifrati | Totale famiglia, rendimenti, rischio |
| Quali piattaforme sono collegate, se l'elenco non è cifrato | Credenziali e chiavi API, se cifrate lato client |
| Modalità AI scelta, conteggio delle richieste all'agente | |

Conseguenza: con zero-knowledge reale **il server non può calcolare nulla sui dati finanziari**. Non può aggregare il
totale famiglia, valutare la deriva dai target, generare il report del mattino, filtrare le notizie "che toccano i tuoi
asset", scattare allarmi di prezzo legati alle posizioni né sincronizzare in background Kraken o PSD2 (le credenziali
servono in chiaro a chi esegue la chiamata). Tutto questo deve girare sul dispositivo (con i limiti dei task in
background di iOS/Android) oppure il server deve ricevere dati in chiaro con il consenso dell'utente.

### Allineare le modalità AI ai livelli di condivisione

La scelta di 1.10 è il punto naturale in cui rendere esplicito il compromesso. Proposta:

| Modalità | Cosa riceve il server / il fornitore LLM | Cosa funziona |
|---|---|---|
| Sul dispositivo | Nulla di finanziario: solo notizie e prezzi pubblici scaricati dal client | Chat e analisi on-device; report e avvisi solo quando l'app gira (task in background limitati); sync piattaforme dal telefono |
| Cloud anonimizzato | Una *proiezione* calcolata dal client: % per asset, ticker/ISIN, target; niente importi né nomi delle piattaforme | Agente server-side programmato (report, notizie, allarmi su %); i ticker restano però dati sensibili e, combinati, poco anonimi |
| Cloud completo | Anche gli importi (e, se la sync è server-side, le credenziali in sola lettura) | Tutte le funzioni, compresi allarmi su soglie in euro e sync in background |

Implicazioni per il backend:

- La proiezione va prodotta e redatta **sul client** (anche il testo libero della chat può contenere importi: serve una
  redazione prima dell'invio in modalità anonimizzata).
- Le chiamate al LLM passano dal backend (per quote, log, policy) o vanno dirette al fornitore: in entrambi i casi serve
  un accordo di trattamento dati con il fornitore (GDPR art. 28) e un consenso informato registrato con versione e data.
- La modalità è **per persona**, ma i conti cointestati sono condivisi: se Papà sceglie "anonimizzato" e Mamma "completo",
  l'agente di Mamma invia al cloud gli importi del conto cointestato. Regola proposta: per un conto condiviso vale la
  modalità più restrittiva tra i membri, oppure serve il consenso di tutti.
- I conti dei minori (Ethan, 6 anni) sono dati di minori: andrebbero esclusi dal cloud completo per default.

### Permessi dell'agente come invarianti del backend

| Regola di 1.10 | Come imporla davvero |
|---|---|
| Leggere allocazione e target | Solo attraverso la proiezione consentita dalla modalità AI |
| Proporre modifiche ai target | L'agente crea entità `AgentProposal` in stato `pending`; non ha alcun endpoint di scrittura diretta |
| Salvare modifiche: sempre con PIN | Il PIN si verifica in locale, quindi il server non può controllarlo: dopo lo sblocco il dispositivo **firma** l'approvazione con la sua chiave (step-up); il server applica la proposta solo con firma valida, recente e legata a hash e versione della proposta |
| Muovere denaro o fare ordini: mai | Nessun endpoint o tool di trading esiste. Al collegamento di una chiave API (Kraken, Binance, …) il backend o il client verificano i permessi della chiave e **rifiutano** chiavi con trading o prelievo |
| Seguire istruzioni nelle notizie: mai | Difesa contro prompt injection: il contenuto delle notizie è trattato come dato, l'agente non ha strumenti con effetti collaterali, ogni effetto passa da una proposta approvata. La garanzia viene dall'architettura, non dal prompt |

Nota regolamentare: un agente che "propone modifiche ai target" su strumenti finanziari specifici può configurare
consulenza in materia di investimenti (MiFID II / TUF, vigilanza CONSOB). Va valutato con un legale prima del lancio,
insieme al linguaggio delle proposte (educativo vs raccomandazione personalizzata).

## Modello dati

Legenda: **[P]** persistente sul server, **[E]** persistente ma cifrato lato client (blob opaco per il server),
**[L]** solo locale al dispositivo, **[C]** calcolato, **[K]** configurazione.

```ts
// [P] Account di una persona adulta che può fare login (Papà, Mamma, commercialista)
interface User {
  id: Uuid;
  email: string;                    // unica, normalizzata
  kdf: { alg: 'argon2id'; memoryKiB: number; iterations: number; parallelism: number; salt: Bytes };
  authRecord: Bytes;                // registrazione OPAQUE o hash Argon2id dell'auth key
  protectedVaultKey: Bytes;         // vault key cifrata con la chiave derivata dalla password
  recoveryWrappedVaultKey?: Bytes;  // copia cifrata con la recovery key
  publicKey: Bytes;                 // X25519
  encryptedPrivateKey: Bytes;       // cifrata con la vault key
  displayName: string;              // in chiaro (serve per inviti) oppure [E]
  createdAt: Timestamp;
  lockedUntil?: Timestamp;          // blocco per tentativi di login falliti
}

// Oggi in HouseholdStore: Person { id, name, initials, tone, role }
// [P] Membro della famiglia; userId nullo per i minori senza login
interface Person {
  id: Uuid;
  householdId: Uuid;
  userId?: Uuid;
  name: string;                     // [E] consigliato
  initials: string;
  tone: Tone;                       // presentazione
  role: 'owner' | 'co_owner' | 'child' | 'advisor';
  birthYear?: number;               // per "Figlio · 6 anni", [E]
}

// Oggi Account { id, name, initials, kind, value, caption, detail, owners, tone }
// [P] metadati + [E] contenuto. value è [C] (somma delle posizioni), non va salvato in chiaro
interface MoneyAccount {
  id: Uuid;
  householdId: Uuid;
  kind: 'personal' | 'joint' | 'child' | 'sandbox';
  encryptedMeta: Bytes;             // nome, caption, detail
  keyVersion: number;
}

// [P] Chi può aprire un conto e con quali diritti
interface AccountMembership {
  accountId: Uuid;
  userId: Uuid;
  role: 'owner' | 'co_owner' | 'guardian' | 'read_only';
  sharePct?: number;                // "50%"
  expiresAt?: Timestamp;            // "fino al 30 giu"
  wrappedAccountKey: Bytes;         // chiave del conto sigillata per la publicKey dell'utente
  keyVersion: number;
}

// [P] Dispositivo registrato da un utente
interface Device {
  id: Uuid;
  userId: Uuid;
  name: string;                     // "iPhone 15", "iPad di Papà"
  platform: 'ios' | 'android' | 'web';
  publicKey: Bytes;                 // chiave di dispositivo, per firme di approvazione
  lastSeenAt: Timestamp;
  lastCity?: string;                // da IP: dato personale, conservazione limitata
  mfaTrustedUntil?: Timestamp;      // "Non chiedere più su questo telefono"
  wipeRequested: boolean;           // wipe remoto al prossimo contatto
  revokedAt?: Timestamp;
}
// current: [C] lato client (deviceId della sessione corrente)

// [P] Sessione legata al dispositivo
interface Session {
  id: Uuid;
  userId: Uuid;
  deviceId: Uuid;
  refreshTokenHash: Bytes;
  createdAt: Timestamp;
  lastPasswordAuthAt: Timestamp;    // per "Disconnetti dopo 14 giorni"
  expiresAt: Timestamp;
  revokedAt?: Timestamp;
}

// [P] Fattori di autenticazione
interface TotpFactor { userId: Uuid; secretEnc: Bytes; lastUsedStep: number; createdAt: Timestamp }
interface WebAuthnCredential {
  id: Bytes; userId: Uuid; publicKey: Bytes; signCount: number; label: string;
  prfWrappedVaultKey?: Bytes;       // se la passkey supporta PRF: login senza password
}
interface RecoveryCode { userId: Uuid; codeHash: Bytes; usedAt?: Timestamp }  // 10 per utente

// [P] Richiesta di approvazione da un altro dispositivo (vita breve)
interface DeviceApproval {
  id: Uuid; userId: Uuid; requestingDeviceId: Uuid; ephemeralPublicKey: Bytes;
  matchCode: string; status: 'pending' | 'approved' | 'denied' | 'expired';
  encryptedVaultKeyForRequester?: Bytes; expiresAt: Timestamp;
}

// [L] Profilo sbloccabile su questo telefono (1.6, 1.7). Non esiste sul server
interface LocalProfile {
  userId: Uuid;
  deviceWrappedVaultKey: Bytes;     // protetta da chiave hardware + PIN/biometria
  failedPinAttempts: number;        // contatore idealmente hardware-backed
  nextAttemptAt?: Timestamp;        // attesa crescente dopo 3 errori
  lastAccessAt: Timestamp;          // "ultimo accesso oggi"
  shape: ShapeName;                 // presentazione
}

// Impostazioni di sicurezza: oggi tutte in SecuritySettingsStore, globali e non per profilo
interface DeviceSecuritySettings {   // [L] per profilo e per dispositivo
  pinEnabled: boolean;              // vedi domande aperte: dovrebbe essere obbligatorio
  biometricEnabled: boolean;
  lockAfter: 'now' | '30s' | '2min' | '5min';
  blurInMultitasking: boolean;
  hideInScreenshots: boolean;
  eraseAfterFailures: boolean;      // soglia fissa 10
  slowDownAttempts: boolean;        // soglia fissa 3
}
interface UserSecurityPolicy {       // [P] per utente, imposta dal server
  logoutAfter14Days: boolean;
}
// hideAmounts: stato di sessione UI ([L], in HouseholdStore), condiviso con l'occhio di Home

// [P] Preferenze AI per utente
interface AiSettings {
  userId: Uuid;
  mode: 'device' | 'anon' | 'full';
  consentVersion: string;           // testo del consenso accettato
  consentedAt: Timestamp;
}
// AI_PERMISSIONS: [K] politica fissa, imposta dal backend

// [P] o [E] Registro dell'agente; i contatori di 1.10 sono [C]
interface AgentRequestLog { id: Uuid; userId: Uuid; at: Timestamp; mode: AiMode; kind: string; proposalId?: Uuid }
// aiActivity.requests = count(AgentRequestLog), aiActivity.approved = count(AgentProposal where status = 'approved')

// [P] Approvazione firmata di una proposta dell'agente (step-up con PIN)
interface ProposalApproval {
  proposalId: Uuid; userId: Uuid; deviceId: Uuid;
  proposalHash: Bytes; signature: Bytes; signedAt: Timestamp;
}

// [P] Registro di sicurezza (login, 2FA fallite, nuovi dispositivi, revoche, cambi impostazioni)
interface SecurityEvent { id: Uuid; userId: Uuid; deviceId?: Uuid; type: string; ip?: string; at: Timestamp }

// Backup: [E] snapshot del vault; lato server solo metadati
interface BackupInfo { provider: 'icloud' | 'file' | 'server'; lastBackupAt: Timestamp }

// Onboarding (1.2, 1.3): oggi solo stato di pagina
interface PlanLine { name: string; category: PlanCategory; amount: number | null; percent: number | null }
interface PlanGroup { id: string; title: string; category: PlanCategory; count: number; amount: number | null; percent: number | null }
// PlanGroup è [C] da PlanLine; il piano scelto dovrebbe diventare [E] e alimentare i piani (area 4)
type PlanCategory = 'budget' | 'savings' | 'etf' | 'thematic' | 'crypto' | 'other';

// [K] Catalogo piattaforme (400+), servito dal backend
interface DataSource {
  id: string; name: string; kind: string; method: 'connect' | 'import';
  initials: string; shape: ShapeName; tone: Tone; note?: string;
}
```

Relazioni principali:

```mermaid
flowchart LR
  U["User"] -->|"1..n"| DV["Device"]
  DV -->|"1..n"| SE["Session"]
  U -->|"0..n"| MF["TotpFactor, WebAuthnCredential, RecoveryCode"]
  U -->|"0..1"| PE["Person"]
  PE -->|"n..1"| HH["Household"]
  HH -->|"1..n"| MA["MoneyAccount"]
  U -->|"n..m tramite AccountMembership"| MA
  U -->|"1..1"| AI["AiSettings"]
  U -->|"0..n"| SEV["SecurityEvent"]
  DV -->|"locale"| LP["LocalProfile"]
```

## API backend necessarie

Convenzioni: JSON, autenticazione con access token breve + refresh token legato al dispositivo. Livelli di chiamante:
**pubblico**, **mfa** (token temporaneo dopo la password, valido solo per completare la 2FA), **utente** (sessione
completa), **dispositivo fidato** (sessione completa + firma con la chiave del dispositivo).

### Registrazione e login

| Metodo e path | Chi | Request → Response |
|---|---|---|
| `POST /auth/prelogin` | pubblico | `{ email }` → `{ kdf }`; per email sconosciute parametri fittizi deterministici |
| `POST /auth/register` | pubblico | `{ email, kdf, authRecord o messaggi OPAQUE, protectedVaultKey, publicKey, encryptedPrivateKey, recoveryWrappedVaultKey, device: { name, platform, publicKey } }` → `{ userId }` + avvio verifica email |
| `POST /auth/login/start`, `POST /auth/login/finish` | pubblico | Scambio OPAQUE (o `{ email, authKeyProof }`) → `{ mfaRequired: true, mfaToken, methods: ['totp','webauthn','device','recovery'] }` oppure, se il dispositivo è fidato, `{ tokens, protectedVaultKey, encryptedPrivateKey }` |
| `POST /auth/mfa/totp` | mfa | `{ code, rememberDevice }` → token + chiavi incapsulate; rifiuta step già usati, finestra ±1 |
| `POST /auth/mfa/webauthn/options` · `POST /auth/mfa/webauthn/verify` | mfa | challenge → asserzione |
| `POST /auth/mfa/recovery` | mfa | `{ code }` → token; consuma il codice e invia un avviso di sicurezza |
| `POST /auth/mfa/device-approval` | mfa | `{ ephemeralPublicKey }` → `{ approvalId, matchCode }`; poi `GET /auth/mfa/device-approval/{id}` (polling o SSE) |
| `POST /auth/passkey/options` · `POST /auth/passkey/login` | pubblico | Login senza password con PRF → token + `prfWrappedVaultKey` |
| `POST /auth/refresh` | refresh token | → nuovi token; rifiuta se `logoutAfter14Days` e `lastPasswordAuthAt` oltre 14 giorni |
| `POST /auth/logout` | utente | revoca la sessione corrente |

Limiti di frequenza per IP ed email su tutti gli endpoint pubblici e mfa, blocco progressivo dell'account, email/push
"nuovo accesso da &lt;dispositivo, città&gt;".

### Gestione account e fattori

| Metodo e path | Chi | Note |
|---|---|---|
| `GET /me` | utente | profilo, fattori attivi, policy |
| `GET /me/keys` | utente | chiavi incapsulate e chiavi di conto per l'utente |
| `PUT /me/password` | dispositivo fidato | nuovo authRecord + `protectedVaultKey` re-incapsulata; revoca le altre sessioni (opzionale) |
| `PUT /me/recovery-key` | dispositivo fidato | nuova `recoveryWrappedVaultKey` |
| `POST /me/mfa/totp` · `POST /me/mfa/totp/confirm` · `DELETE /me/mfa/totp` | dispositivo fidato | registrazione con conferma del primo codice |
| `POST /me/mfa/webauthn` · `DELETE /me/mfa/webauthn/{id}` | dispositivo fidato | chiavi FIDO2 e passkey |
| `POST /me/mfa/recovery-codes` | dispositivo fidato | rigenera 10 codici (mostrati una volta, salvati come hash) |
| `POST /me/approvals/{approvalId}` | dispositivo fidato | `{ decision, matchCode, encryptedVaultKeyForRequester }` |

### Dispositivi e sessioni (1.9)

| Metodo e path | Chi | Note |
|---|---|---|
| `GET /me/devices` | utente | elenco con `lastSeenAt`, `lastCity`, flag `current` calcolato dal token |
| `PATCH /me/devices/{id}` | utente | rinomina |
| `DELETE /me/devices/{id}` | utente | revoca sessioni del dispositivo + `wipeRequested = true` |
| `POST /me/devices/revoke-all` | utente | `{ keepCurrent: boolean }`; "Telefono rubato?" con eventuale avvio della rotazione delle chiavi |
| `GET /me/security-events` | utente | registro accessi |

### Impostazioni (1.8, 1.10)

| Metodo e path | Chi | Note |
|---|---|---|
| `GET /me/security-policy` · `PATCH /me/security-policy` | utente | `{ logoutAfter14Days }`. Le altre impostazioni di 1.8/1.9 sono locali al dispositivo e non vanno al server |
| `GET /me/ai-settings` · `PUT /me/ai-settings` | dispositivo fidato | `{ mode, consentVersion }`; il cambio verso una modalità meno privata richiede step-up |
| `GET /me/ai/activity` | utente | `{ requests, approved }` calcolati dal log |
| `DELETE /me/ai/history` | utente | cancella cronologia chat e log (definire se anche le proposte approvate, che sono traccia di audit) |
| `POST /proposals/{id}/approve` | dispositivo fidato | `{ proposalHash, signature }`: unica via per salvare modifiche suggerite dall'agente |

### Vault, backup e onboarding

| Metodo e path | Chi | Note |
|---|---|---|
| `GET /vault/changes?since=` · `POST /vault/changes` | utente | sync di oggetti cifrati con versione e controllo dei conflitti |
| `GET /vault/snapshot` | utente | export cifrato (base del `.mubackup`) |
| `GET /catalog/sources?q=&limit=` | pubblico | catalogo piattaforme (1.3), con metodo e note |
| `POST /onboarding/plan/parse` | pubblico o utente | solo se il riconoscimento diventa LLM; prima del login e della scelta della modalità AI va fatto on-device o con consenso esplicito |

### Job ed eventi asincroni

- Scadenza sessioni (14 giorni) e pulizia di sessioni e approvazioni scadute.
- Notifiche di sicurezza: nuovo dispositivo, codice di recupero usato, password cambiata, 2FA disattivata.
- Rotazione delle chiavi di conto dopo revoca di un membro o di un dispositivo (coordinata dal client: il server non può
  ri-cifrare).
- Scadenza dell'accesso in sola lettura (`AccountMembership.expiresAt`) con rotazione della chiave.
- Promemoria di rinnovo del consenso PSD2 a 180 giorni (dettaglio nell'area 3).
- Conservazione limitata di IP, città e `SecurityEvent` (GDPR).

## Incoerenze, lacune e domande aperte

**Promesse in conflitto**

- **Zero-knowledge vs funzioni server-side.** 1.4 dice "il server vede solo dati cifrati"; 1.1 "L'agente lavora mentre
  dormi", report ogni mattina, avvisi sulle notizie che toccano i tuoi asset; 1.3 open banking PSD2 e chiavi API. Con
  zero-knowledge reale niente di questo può girare sul server. Proposta: legare esplicitamente la modalità AI di 1.10 al
  livello di dati condivisi col server (tabella sopra) e dire chiaramente cosa smette di funzionare in modalità "Sul
  dispositivo".
- **Dove stanno i dati.** 1.8: "I dati restano sul dispositivo … Nessun accesso ai tuoi conti: solo inserimenti
  manuali." 1.9: "I dati restano cifrati sul cloud." 1.1: "nessun accesso ai tuoi soldi". 1.3: collegamenti API e PSD2.
  Proposta: un solo modello, cioè vault cifrato sincronizzato sul server più cache locale, e testi riscritti di
  conseguenza ("sola lettura, nessun accesso per muovere denaro").
- **PSD2 e zero-knowledge sono incompatibili.** L'accesso ai conti PSD2 richiede un soggetto autorizzato (AISP) o un
  aggregatore: i dati transitano in chiaro sui loro server e il token di consenso serve a chi fa la sync. Decidere se la
  sync gira sul telefono (dove possibile, per esempio chiavi API Kraken chiamate dal client) o sul server (ammettendo
  l'eccezione al zero-knowledge).
- **Biometria.** 1.8 ha "Face ID — Sblocca senza PIN" attivo; 1.7 ha il tasto biometrico; 1.9 dice "PIN a 6 cifre
  richiesto a ogni apertura. Niente sblocco biometrico." Va scelta una politica. Nel codice il tasto biometrico di 1.7
  sblocca anche con Face ID disattivato.
- **PIN disattivabile.** 1.8 permette di spegnere il PIN (livello "bassa"), mentre 1.9 lo dice obbligatorio e 1.10
  richiede "Salvare modifiche: sempre con PIN". Proposta: PIN obbligatorio (la biometria può solo sostituirlo nello
  sblocco quotidiano, mai nelle approvazioni), oppure definire cosa sblocca il vault senza PIN.
- **Blocco automatico.** Il mockup di 1.8 mostra "Dopo 1 min", opzione che non esiste in 1.9 (Subito/30 s/2 min/5 min).
  Il codice usa 30 s come default.
- **Tre interruttori "nascondi" sovrapposti.** 1.8 "Nascondi importi — Mostra solo le % finché non tocchi"
  (`HouseholdStore.hideAmounts`, stato di sessione condiviso con l'occhio di Home), 1.8 "Sfoca nel multitasking"
  (`blurInMultitasking`), 1.9 "Nascondi importi — Nel multitasking e negli screenshot" (`hideInScreenshots`). Stesso
  nome per cose diverse, e due toggle per lo stesso caso (multitasking). Proposta: "Modalità discreta" (sessione) e
  "Proteggi schermo" (multitasking + screenshot), con nomi distinti.

**Flussi mancanti o rotti**

- **Manca la registrazione.** L'onboarding termina su "Accedi" con credenziali precompilate. Non esistono: creazione
  account, scelta della password principale (dove avrebbe senso l'indicatore di robustezza, inutile in fase di login),
  kit di recupero, registrazione della 2FA, creazione del PIN, attivazione della biometria, scelta e consenso della
  modalità AI.
- **I dati dell'onboarding si perdono.** Il piano di 1.2 e le piattaforme scelte in 1.3 sono stato di pagina e non
  arrivano né ai piani (area 4) né ai collegamenti (area 3). Inoltre vengono raccolti prima del login: non c'è ancora
  una chiave con cui cifrarli. Proposta: tenerli in memoria e salvarli cifrati subito dopo la registrazione, oppure
  spostare 1.2–1.3 dopo la creazione dell'account.
- **"Collega" non collega.** In 1.3 il bottone cambia solo il badge: nessun inserimento di chiave API, nessun redirect
  OAuth/PSD2, nessun upload. "400+" piattaforme contro 17 nel mock.
- **Password principale dimenticata.** Nessun flusso. Con zero-knowledge significa perdita dei dati, salvo recovery key.
  I "10 codici di recupero" di 1.5 recuperano la 2FA, non i dati: va spiegato all'utente.
- **"Cambia PIN" (1.8) porta a `/unlock`**, cioè allo sblocco, che poi va in Home. Serve un flusso vero: PIN attuale →
  nuovo PIN → conferma.
- **"Approva con PIN" (4.3) porta a `/unlock`**, che dopo il PIN va sempre in Home: l'approvazione non viene registrata
  e il contesto si perde. Serve un PIN di step-up modale che restituisca l'esito alla schermata chiamante e produca
  l'approvazione firmata.
- **2FA sempre richiesta.** Il login va sempre a 1.5 con "NUOVO DISPOSITIVO RILEVATO", anche se la checkbox "Non chiedere
  più su questo telefono" (ignorata dal codice) dovrebbe evitarlo. FIDO2, approvazione da altro dispositivo e codice di
  recupero sono no-op; "iPad di Papà" è cablato.
- **La passkey salta tutto.** "Usa chiave di sicurezza" (1.4) va diretto a 1.6 senza password né 2FA. Va bene solo con
  una passkey con verifica utente e PRF (per avere la chiave di decifratura); altrimenti deve essere un secondo fattore.
- **Selettore profili incoerente con il login.** Dopo il login come `papa@email.it` si può scegliere Mamma e sbloccarla
  con un PIN qualsiasi. Il selettore deve mostrare solo gli account che hanno fatto login su questo dispositivo, ognuno
  con la propria sessione.
- **"Aggiungi un profilo" porta all'invito nel conto cointestato** (`/accounts/cointestato/invite`, cablato). Confonde
  "aggiungi un account a questo telefono" con "invita una persona in un conto". Un "consulente" come profilo sul
  telefono dei genitori non ha senso: il consulente usa il suo dispositivo, con accesso in sola lettura.
- **Tutela dei minori non modellata.** I conti dei figli hanno `owners: ['ethan']`, quindi i genitori non li vedono nel
  conteggio "N conti" di 1.6, mentre 8.x dice "Sei tutore". Serve un ruolo `guardian` nelle membership.
- **Tentativi PIN.** "Attesa crescente dopo 3 errori" e "Cancella dopo 10 tentativi" non sono implementati in 1.7 (nessun
  contatore). Da definire: il wipe cancella solo il profilo attaccato o tutti i profili del telefono? Con più profili,
  un familiare potrebbe cancellare i dati di un altro sbagliando apposta. Proposta: solo il profilo attaccato, poi si
  rientra con la password principale (i dati restano nel vault cloud).
- **"Telefono rubato? Disconnetti tutto".** Il codice tiene il dispositivo corrente nella lista e poi manda a `/login`,
  quindi disconnette anche questo, in contraddizione con la lista. Nessuna conferma per un'azione distruttiva (lo stesso
  vale per "Rimuovi"). Revocare le sessioni non cancella i dati già sul telefono rubato: serve wipe remoto e rotazione
  delle chiavi.
- **Impostazioni orfane.** 1.8, 1.9 e 1.10 non hanno un punto d'ingresso nell'app; manca anche "Esci" o "Blocca ora".
- **Nessuna guardia di route.** `''` reindirizza a `/home` e ogni schermata è raggiungibile senza login. Il frontend
  reale deve avere guardie basate sullo stato di blocco (diagramma in "Flusso dell'area").
- **Impostazioni globali invece che per profilo.** `SecuritySettingsStore` è un singleton: con due profili sullo stesso
  telefono PIN, Face ID, blocco e modalità AI sono condivisi. Vanno separati per profilo e dispositivo (locali) e per
  utente (server).

**Livello di protezione (1.8)**

- La formula conta sempre "backup cifrato" come attivo, anche se il backup non è mai stato fatto. Face ID alza il
  livello (con PIN attivo e wipe spento, Face ID acceso dà "alta", spento dà "media"), mentre la biometria abbassa
  semmai la sicurezza rispetto al solo PIN. Non considera 2FA, tempo di blocco, logout dopo 14 giorni né modalità AI.
  Proposta: punteggio basato su 2FA attiva, PIN obbligatorio, blocco ≤ 2 min, wipe attivo, recovery key creata, backup
  recente.

**AI e privacy (1.10)**

- **La modalità AI non viene propagata.** Nessuno legge `aiMode`: la chat (7.2) mostra sempre "Importi anonimizzati" e
  il giro dell'agente (7.4) "modello cloud anonimizzato", qualunque sia la scelta.
- **"Registro attività AI" porta a 7.3**, che mostra risvegli, articoli e notifiche, non le "23 richieste · 2 modifiche
  approvate". Serve un registro vero (richieste, dati inviati, modalità, proposte, approvazioni).
- **"Cancella cronologia chat" azzera solo i contatori**, non la chat. Da decidere se le approvazioni firmate (traccia di
  audit) possano essere cancellate.
- **"Cloud anonimizzato" non è anonimo.** Percentuali e nomi degli asset di un portafoglio piccolo, legati a un account,
  sono pseudonimi e potenzialmente identificativi; il testo libero della chat può contenere importi. Servono redazione
  lato client e un testo più onesto ("pseudonimizzato").
- **"Sul dispositivo" e agente programmato.** Notizie, report del mattino e allarmi richiedono rete e risvegli in
  background: definire cosa resta attivo in questa modalità.
- **Conti condivisi e modalità diverse** tra co-titolari (vedi sopra): serve una regola.
- **Prima del login non c'è modalità AI.** Se il riconoscimento di 1.2 diventa un LLM, gira prima di ogni consenso:
  deve essere on-device oppure chiedere il consenso esplicito.
- **"Muovere denaro: Mai, non è possibile"** è vero solo se al collegamento il sistema rifiuta chiavi API con permessi di
  trading o prelievo: va verificato tecnicamente, non solo dichiarato nella nota di 1.3.

**Onboarding (1.2)**

- "Modifica" permette solo di eliminare un'intera categoria (le 4 righe tematiche spariscono insieme), non di correggere
  importi, percentuali o categoria.
- Nessuna validazione: Σ% può superare 100 (il donut mostra più di 100%), e importi e percentuali possono contraddirsi
  (440 € = 44% implica un totale di 1.000 €, ma nessuno lo verifica né chiede il reddito mensile).
- Il donut mescola spese (budget) e investimenti nello stesso "piano mensile"; definire se il piano dell'onboarding
  corrisponde al "Piano mensile" (4.4) o al budget (5.1).
- Il parser per parole chiave ha falsi positivi prevedibili ("casa" finisce in budget anche per un "Fondo casa 2030" che
  è risparmio; ogni riga non riconosciuta cade in "Altro").

**Privacy e regolamentazione**

- La città dei dispositivi (1.9) e "ultimo accesso" (1.6) sono dati personali derivati dall'IP: servono informativa e
  conservazione limitata.
- I dati dei minori (conti dei figli) vanno trattati con cautela, soprattutto verso l'AI in cloud.
- Le proposte dell'agente su target e strumenti possono rientrare nella consulenza finanziaria regolamentata: serve una
  valutazione legale.
- Il backup su iCloud (1.8) e il vault sul server sono due sistemi di persistenza: chiarire se il backup serve ancora con
  la sync, con quale chiave è cifrato (vault key, così sopravvive al cambio password) e come funziona il trasferimento
  via QR (consegna della chiave da dispositivo a dispositivo).
