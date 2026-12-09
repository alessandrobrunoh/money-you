# Onboarding, accesso e sicurezza (1.1–1.10)

## Scopo

Questa area è la porta d'ingresso di Money You e il posto dove l'app fa le sue promesse di sicurezza. Ha tre funzioni:

1. **Onboarding** (1.1, 1.4a, 1.2, 1.3): presenta il prodotto (piano di allocazione rispettato, agente AI che legge
   mercati e notizie, famiglia), crea l'account e, subito dopo, trasforma una lista incollata nel primo budget e in una
   bozza di piano, e registra da quali piattaforme arrivano i dati.
2. **Accesso** (1.4–1.7, 1.4b–1.4d): account per persona con email e *password principale*, verifica in due passaggi
   (TOTP o codice di recupero), password dimenticata, conferma email, scelta del profilo su un telefono condiviso,
   sblocco con PIN del dispositivo.
3. **Sicurezza e privacy** (1.8–1.10): verifica in due passaggi e codici di recupero, cambio password, registro di
   sicurezza, PIN e blocco automatico, difese locali, dispositivi connessi e, soprattutto, **dove gira il modello AI** e
   **cosa può fare l'agente**.

I mockup promettevano *zero-knowledge* ("il server vede solo dati cifrati"). La v1 ha scelto il contrario
(decisione D1 in [04-modello-dominio.md](../04-modello-dominio.md)): **i dati vivono sul server**, la password è salvata
come hash Argon2id e il PIN resta sul dispositivo (D8). I testi delle schermate sono stati riscritti di conseguenza
("Legge e propone, non sposta mai i tuoi soldi", "La password è salvata solo come hash Argon2id").

Stato del codice: tutto passa dalle API `/api/v1/auth/**` e `/api/v1/me/**` attraverso `SessionService`
(`src/app/core/auth/session.ts`), che tiene token, profilo (`/auth/me`), conto attivo, permessi (`session.can`) e blocco
del dispositivo. Le route sono protette da `authGuard`/`guestGuard` (`src/app/app.routes.ts`, `src/app/core/auth/guards.ts`):

| Gruppo | Route | Guardia |
|---|---|---|
| Solo per chi non è autenticato | `/welcome`, `/login` | `guestGuard`: chi ha una sessione va a `/home` |
| Aperte (a metà login o da link email) | `/login/2fa`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/invitations/:token` | nessuna |
| Tutto il resto, comprese 1.2, 1.3, 1.6–1.10 | | `authGuard`: senza sessione va a `/login?returnUrl=…` |

Restano locali al dispositivo: PIN (hash), contatore dei tentativi, difese, profili usati su questo dispositivo, testi
del carosello. Dettaglio in [Fallback e dati locali](#fallback-e-dati-locali).

## Schermate

### 1.1 Benvenuto — `/welcome`

- **A cosa serve**: primo contatto. Carosello di tre slide che spiega il valore del prodotto; porta alla registrazione
  o all'accesso.
- **Cosa mostra** (`src/app/features/onboarding/data/onboarding-welcome.mock.ts`, `welcome-page.html`):
  - Slide "Il tuo piano, rispettato. Senza fogli Excel." — controllo delle percentuali, agente su mercati e notizie,
    "Legge e propone, non sposta mai i tuoi soldi" (la frase "Dati cifrati sul telefono" del mockup è stata tolta: D1).
  - Slide "L'agente lavora mentre dormi." — report ogni mattina, avvisi solo se una notizia tocca i tuoi asset,
    "Propone, non esegue: ogni azione la approvi tu".
  - Slide "Tutta la famiglia, un solo patrimonio." — un profilo per persona con il suo PIN, conti cointestati e dei
    figli, "Ognuno vede solo quello che decidi tu".
  - Illustrazione decorativa a forme M3 (`onboarding-hero.ts`, `aria-hidden`), pallini di paginazione.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Swipe, frecce sinistra/destra, pallini | Cambia slide (`goTo`, `onScroll`, `onKey`); rispetta `prefers-reduced-motion` |
  | "Inizia" | `/register` (1.4a) |
  | "Ho già un account" | `/login` (1.4) |

- **Logica e regole**: solo stato UI (`active`). Il "Ripristina da backup" del mockup è stato rimosso: non c'è un backup
  locale da ripristinare, i dati sono sul server. I testi delle slide sono l'unico file `*.mock.ts` rimasto nell'area:
  è contenuto statico, non dati.

### 1.4a Crea account — `/register`

- **A cosa serve**: registrazione. Non esisteva nei mockup (l'onboarding finiva su "Accedi").
- **Cosa mostra** (`register-page.html`): campi "Il tuo nome", Email, "Password principale" con l'indicatore di
  robustezza (`mu-password-strength`, `src/app/features/onboarding/components/password-strength/password-strength.ts`),
  "Nome della famiglia" (facoltativo); card "Ti mandiamo un link per confermare l'email. Nessun accesso ai tuoi soldi".
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | "Crea account" | `SessionService.register()` → `POST /auth/register`; poi `/onboarding/plan` (1.2) |
  | "Ho già un account" | `/login` |
  | Freccia indietro | `/welcome` |

- **Logica e regole** (`register-page.ts`, `src/app/features/onboarding/data/auth-errors.ts`):
  - Validazione locale: nome obbligatorio (max 80), email `^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`, password di almeno
    `MIN_PASSWORD = 10` caratteri (stesso minimo del server), nome famiglia max 80.
  - Il server crea utente, persona, famiglia e un conto personale, invia il link di verifica email e risponde con i
    token: l'utente è subito autenticato. Il dispositivo (`deviceName` tipo "Chrome su macOS", `platform`) è dedotto
    dallo user agent.
  - Errori tradotti da `authErrorMessage(err, 'register')`: 409 → "Esiste già un account con questa email", 429 con
    `retryAfter` → "Troppi tentativi. Riprova tra N minuti".
  - Dopo il successo la persona viene ricordata tra i profili del dispositivo (`DeviceProfiles.remember`).

### 1.2 Il tuo piano — `/onboarding/plan`

- **A cosa serve**: passo 1 di 2 dopo la registrazione. L'utente incolla la lista con cui oggi divide lo stipendio e
  "l'agente" la trasforma in categorie; alla conferma diventa il budget del mese e una bozza di piano sul conto attivo.
- **Cosa mostra** (`plan-setup-page.html`):
  - Card "Incolla la tua lista" con il campo multilinea aperto all'arrivo; "Usa l'esempio" carica la lista del mockup
    (`SAMPLE_PLAN_TEXT`, 12 righe, 6 gruppi).
  - Card riepilogo: donut con il totale in %, "N voci riconosciute", "L'agente ha raggruppato la lista in K categorie".
  - Lista dei gruppi riconosciuti (titolo, categoria, valore in % o in euro).
  - Callout se nessuna voce è riconosciuta, e callout "Senza importi in euro non possiamo creare il piano" se la lista ha
    solo percentuali.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | "Incolla" | Riapre il campo; prova a leggere gli appunti (`navigator.clipboard.readText`) |
  | "Riconosci" (disabilitato se testo vuoto) | `parsePlanLines(draft)` sostituisce le righe, chiude il campo |
  | "Usa l'esempio" / "Annulla" | Carica l'esempio e lo riconosce / chiude il campo |
  | "Modifica" / "Fatto" | Per ogni gruppo compare "Rimuovi", che elimina tutte le righe di quella categoria |
  | "Continua" | `OnboardingApi.saveSetup(lines)`, poi `/onboarding/connect` (1.3). Errori in un callout |
  | "Salta" | `/home` senza salvare |

- **Logica e regole**:
  - Il riconoscimento è un **parser locale a regex** (`src/app/features/onboarding/data/onboarding-plan.ts`), non un LLM:
    divide per riga o `;`, estrae percentuale e importo in euro (formato italiano), scarta le righe senza né l'una né
    l'altro, assegna la categoria per parole chiave (`crypto`, `thematic`, `etf`, `savings`, `budget`, altrimenti
    `other`) e raggruppa in ordine di prima comparsa. Pesi del donut (`planShares`): i gruppi con % usano la %, quelli
    con solo importo si dividono il resto in proporzione all'importo.
  - Salvataggio (`src/app/features/onboarding/data/onboarding-api.ts`), solo se la lista ha almeno un importo e le righe
    con sola % sommano meno di 100:
    - totale mensile = `Σ importi / (1 − Σ% delle righe senza importo / 100)`;
    - con `budget.edit` sul conto: `PUT /accounts/{id}/budget/{YYYY-MM}` con `expectedIncome` = totale mensile e
      `variableBudget` = somma delle righe `budget`;
    - con `plan.edit`: legge `GET /accounts/{id}/categories`, crea la bozza `POST /accounts/{id}/plans` ("Il mio piano")
      e ne scrive le voci con `PUT /accounts/{id}/plans/{planId}/items`. Mappatura categoria → voce: `budget` → spesa,
      `savings` → risparmio su `liquidita`, `etf` → investimento su `etf-core`, `thematic` → `tematici`, `crypto` →
      `crypto`, `other` → trading su `trading`.
    - L'id della bozza resta in `sessionStorage` (`mu.onboarding-plan.<accountId>`): tornando indietro e premendo di
      nuovo "Continua" la bozza viene aggiornata (`PATCH`) invece di crearne un'altra, finché è ancora una bozza.
  - La bozza va poi rivista e approvata nell'area Piani (4.2–4.3).

### 1.3 Collega — `/onboarding/connect`

- **A cosa serve**: passo 2 di 2. Dichiarare da dove arrivano i dati del portafoglio del conto attivo.
- **Cosa mostra** (`connect-sources-page.html`, `src/app/features/onboarding/data/onboarding-sources.ts`,
  `onboarding-source-card.ts`):
  - Barra di ricerca "Cerca tra banche, broker, exchange" sul catalogo `GET /platforms`.
  - Tre card in evidenza (**Kraken**, **Revolut**, **Trade Republic**, per `slug`) con le note del mockup ("Vede i saldi.
    Non può fare ordini né prelievi.", consenso PSD2 da rinnovare ogni 180 giorni, import CSV/PDF/screenshot). Forma e
    note delle card in evidenza sono configurazione locale (`FEATURED`).
  - Con una query: sezione "Dal catalogo"; se nessun risultato, callout "Puoi aggiungere i saldi a mano dopo l'accesso,
    da Posizioni".
  - Senza `portfolio.write` sul conto: callout "Su questo conto non puoi collegare piattaforme".
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Ricerca | Filtra in evidenza e catalogo su `nome + tipo`, senza accenti e maiuscole |
  | "Collega" / "Importa" | `POST /accounts/{id}/connections` con `platformId` e `method`; il bottone diventa badge "Collegato"/"Importato" |
  | Badge | `DELETE /accounts/{id}/connections/{connectionId}` |
  | "Continua" / "Continua con N piattaforme", "Salta" | `/home` |
  | Freccia indietro | `/onboarding/plan` |

- **Logica e regole**: all'apertura carica catalogo e collegamenti esistenti del conto. Il metodo inviato è il primo
  disponibile della piattaforma tra `api_key`, `psd2`, `wallet` (→ "Collega") oppure `csv`, `screenshot_ai`, `manual`
  (→ "Importa"). **Nessuna credenziale**: la v1 registra solo quale piattaforma alimenta il conto; chiavi API, OAuth PSD2
  e upload non esistono (dettaglio nell'area 3).

### 1.4 Accedi — `/login`

- **A cosa serve**: autenticazione con email e password principale.
- **Cosa mostra** (`login-page.html`):
  - Campi Email e "Password principale", precompilati con l'account demo dei dati di seed
    (`papa@demo.money-you.app` / `demo-password`); con `?email=` si precompila solo l'email (cambio profilo, 1.6).
  - Indicatore di robustezza ondulato sotto la password, "Password dimenticata?".
  - Card "La password è salvata solo come hash Argon2id. Con la verifica in due passaggi attiva, da sola non basta per
    entrare." (sostituisce la card zero-knowledge del mockup).
  - Con `?reset=done`: callout "Password aggiornata… gli altri dispositivi sono stati disconnessi."
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | "Continua" (submit) | `SessionService.login()` → `POST /auth/login`. Con 2FA attiva risponde `{ mfaRequired, mfaToken }` e si va a `/login/2fa` (token nello stato di navigazione, `returnUrl` in query); altrimenti a `returnUrl` (default `/home`) |
  | "Password dimenticata?" | `/forgot-password`, con l'email se valida |
  | "Crea un account" | `/register` |
  | Freccia indietro | `/welcome` |

- **Logica e regole** (`login-page.ts`, `onboarding-password.ts`, `auth-errors.ts`):
  - Email valida per regex, password obbligatoria; errori mostrati dopo il primo submit.
  - 401 → "Email o password non corrette"; 429 → "Troppi tentativi. Riprova tra …" con il `retryAfter` del server.
    Il server blocca l'account dopo 5 errori consecutivi (15 min, poi raddoppia fino a 24 h) e limita i tentativi per IP.
  - Robustezza (`passwordStrength`): stima ingenua (lunghezza, maiuscole/minuscole, cifre, simboli, parole comuni), non
    zxcvbn. Ha senso in registrazione e reset; in login è solo decorativa.
  - "Usa chiave di sicurezza" del mockup è nascosto: il backend non ha passkey/WebAuthn.

### 1.4b Password dimenticata — `/forgot-password`

- **Cosa mostra** (`forgot-password-page.html`): campo Email (precompilato da `?email=`), nota "Il link vale un'ora";
  dopo l'invio, callout "Se &lt;email&gt; è registrata, ti abbiamo mandato un link…".
- **Azioni**: "Invia il link" → `POST /auth/password/forgot` (il server risponde sempre 202, per non rivelare se l'email esiste);
  "Torna all'accesso" → `/login`; "Usa un'altra email" riapre il form. Freccia indietro → `/login`.

### 1.4c Nuova password — `/reset-password?token=…`

- **Cosa mostra** (`reset-password-page.html`): nuova password con indicatore di robustezza e conferma; senza token,
  callout "Link non valido" con "Chiedi un nuovo link".
- **Azioni**: "Salva la password" → `POST /auth/password/reset` con `{ token, newPassword }`. Il server revoca **tutte** le sessioni;
  se il browser era autenticato si esce anche localmente, poi `/login?reset=done`. Token scaduto o già usato (400) →
  "Il link non è valido o è scaduto" con link a `/forgot-password`.

### 1.4d Conferma email — `/verify-email?token=…`

- **Cosa mostra** (`verify-email-page.html`): "Verifica in corso…", poi "Email confermata" oppure "Link non valido".
- **Azioni**: all'apertura `POST /auth/verify-email` (link valido 48 ore). Se il link fallisce e l'utente è autenticato
  con email non confermata: "Invia di nuovo" → `POST /auth/verify-email/resend` (uno al minuto; 409 se già confermata).
  Uscite: "Vai alla Home" (`/home`) o "Accedi" (`/login`) se non autenticato.

### 1.5 Verifica in due passaggi — `/login/2fa`

- **A cosa serve**: secondo passo del login quando l'utente ha attivato il TOTP (in 1.8). Non dipende dal dispositivo:
  viene chiesto a **ogni** login con password.
- **Cosa mostra** (`two-factor-page.html`): campo a 6 caselle per il codice dell'app authenticator, anello con i secondi
  rimasti nella finestra TOTP reale di 30 s; "Altri metodi": "Codice di recupero" (campo di testo) e ritorno all'app
  authenticator.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | 6ª cifra o "Verifica" | `SessionService.loginMfa(mfaToken, { code })` → `POST /auth/login/mfa`; poi `returnUrl` o `/home` |
  | "Codice di recupero" | Passa al campo testo; invia `{ recoveryCode }` (monouso, il server lo consuma) |
  | Freccia indietro | `/login` |

- **Logica e regole** (`two-factor-page.ts`): il `mfaToken` arriva dallo stato di navigazione; senza (per esempio dopo un
  ricarica) la pagina torna a `/login`. Codice errato → "Codice non valido o scaduto" e campo azzerato; il server
  accetta 10 codici errati ogni 5 minuti per utente e conta gli errori anche nel blocco dell'account. FIDO2,
  "Approva da un altro dispositivo" e "Non chiedere più su questo telefono" del mockup sono nascosti: il backend non li
  ha.

### 1.6 Chi usa l'app — `/profiles`

- **A cosa serve**: il telefono è condiviso in famiglia; ogni adulto ha il suo account, i suoi conti e il suo PIN.
- **Cosa mostra** (`profile-picker-page.html`, `src/app/features/onboarding/data/device-profiles.ts`):
  - La persona autenticata per prima ("N conti" da `/auth/me`, "attivo ora" o l'ultimo accesso se l'app è bloccata).
  - Le altre persone della famiglia con login (`HouseholdStore.personRows`, `hasLogin`), con badge del nome famiglia.
  - Le persone che hanno già fatto accesso su questo dispositivo (`DeviceProfiles`, in `localStorage` `mu.device-profiles`:
    solo nome, iniziali, colore, email, ultimo accesso; nessun token né importo), badge "Questo dispositivo".
  - Card "Aggiungi un profilo — partner, familiare o consulente" solo con `members.manage` sul conto attivo.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | Card della persona attuale | `/unlock` se l'app è bloccata, altrimenti `/home` |
  | Card di un'altra persona | `session.logout()` e `/login?email=…` (email precompilata se il dispositivo la conosce) |
  | "Aggiungi un profilo" | `/accounts/{contoAttivo}/invite` (8.5) |

- **Logica e regole**: c'è **una sola sessione per volta** sul dispositivo; cambiare profilo significa uscire e rientrare
  con la password (e la 2FA) dell'altra persona. La route richiede una sessione: chi non è autenticato non arriva qui
  (`authGuard`), e da 1.7 si raggiunge anche con l'app bloccata.

### 1.7 Sblocco PIN — `/unlock`

- **A cosa serve**: blocco del dispositivo (D8). Compare quando l'app viene riaperta con una sessione salvata, o torna in
  primo piano dopo il tempo di blocco, **se** sul dispositivo c'è un PIN per quella persona.
- **Cosa mostra** (`pin-unlock-page.html`): avatar e "Ciao &lt;nome&gt;", messaggio di stato, 6 pallini, tastierino
  (anche da tastiera fisica). Nessun tasto biometrico.
- **Azioni**

  | Elemento | Effetto / destinazione |
  |---|---|
  | 6ª cifra | `DeviceLock.check(pin)`: se corretto `session.unlock()` e, dopo 220 ms, `returnUrl` (default `/home`) |
  | "Non sei tu? Cambia profilo" | `/profiles` |
  | "Hai dimenticato il PIN?" | Dimentica il PIN, `session.logout()` e `/login?email=…`: si rientra con la password |

- **Logica e regole** (`src/app/features/onboarding/data/device-lock.ts`, `src/app/core/auth/session.ts`):
  - Il PIN è salvato solo come hash PBKDF2-SHA256 (210.000 iterazioni, salt casuale) per utente in `localStorage`
    (`mu.device-pins`), confrontato in tempo costante. Non arriva mai al server.
  - **Hook di blocco in `SessionService`**: `restore()` all'avvio mette `locked = true` se c'è un PIN; un listener su
    `visibilitychange` blocca di nuovo dopo `lockAfterSeconds` in background; mentre `locked` è vero, ogni navigazione
    fuori da `/unlock`, `/profiles`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` viene
    reindirizzata a `/unlock?returnUrl=…`.
  - Tentativi: dopo 3 errori, con "Rallenta i tentativi", attesa di 5 s che raddoppia fino a 5 min ("Troppi tentativi:
    riprova tra N s"); dopo 10, con "Cancella dati locali", il PIN viene dimenticato e la sessione chiusa (solo per la
    persona bloccata, gli altri profili del dispositivo restano). Gli ultimi 5 tentativi sono mostrati ("PIN errato:
    3 tentativi rimasti").
  - Senza PIN per la persona attuale la pagina sblocca e prosegue subito.

### 1.8 Sicurezza e privacy — `/settings/security`

- **A cosa serve**: pannello delle protezioni dell'account e del dispositivo.
- **Cosa mostra** (`security-page.html`, `protection-status-card.ts`, `src/app/features/settings/data/security-format.ts`):
  - Card di stato (`protectionLevel`): **alta** con TOTP attivo; **media** con PIN o email confermata; altrimenti
    **bassa**. Riepilogo tipo "Verifica in due passaggi e PIN attivi · email da confermare".
  - **Accesso**: "Verifica in due passaggi" (badge "Attiva" o bottone "Attiva"); se attiva, "Codici di recupero"
    (rimasti, da `/auth/me` `recoveryCodesRemaining`) con "Rigenera" e "Disattiva la verifica in due passaggi";
    "Cambia password"; "PIN a 6 cifre" e "Blocco automatico" (riassunto, porta a 1.9).
  - **Email**: indirizzo, "Confermata" o "Da confermare" con "Invia di nuovo".
  - **Privacy**: "Nascondi importi" (`HouseholdStore.hideAmounts`, salvato in `/me/preferences`, lo stesso dell'occhio
    in Home e Famiglia) e "AI e privacy" (1.10).
  - **Attività recente**: registro di sicurezza `GET /auth/security-events?limit=50` (accessi, password errate, blocchi,
    riuso di token, cambi di password, TOTP, codici di recupero…), 5 righe con "Mostra tutto".
  - Callout "Il PIN resta su questo dispositivo e non arriva mai al server. Nessun accesso ai tuoi soldi".
- **Azioni**

  | Elemento | Effetto |
  |---|---|
  | "Attiva" (2FA) | `StrongAuthSheet.run(() => POST /auth/totp/setup)`; sheet `totp-setup-sheet.ts` con segreto (a gruppi di 4) e URI `otpauth://` copiabili e link "apri nell'app" (nessun QR: nessuna libreria), poi primo codice → `POST /auth/totp/confirm`, che restituisce i codici di recupero |
  | Codici di recupero | Mostrati **una volta** nello sheet `recovery-codes-sheet.ts` con "Copia tutti" (il server salva solo gli hash) |
  | "Rigenera" | `StrongAuthSheet.run(() => POST /auth/recovery-codes/regenerate)` |
  | "Disattiva…" | Sheet con password → `POST /auth/totp/disable`; se il server chiede strong auth, la stessa password fa prima `POST /auth/strong-auth` |
  | "Cambia password" | Sheet `change-password-sheet.ts` → `POST /auth/password`; questa sessione resta, le altre vengono chiuse |
  | "Invia di nuovo" (email) | `POST /auth/verify-email/resend` (409 → ricarica `/auth/me`) |
  | "Esci" | `POST /auth/logout`, poi `/login` |

- **Logica e regole**: le azioni sensibili usano lo sheet condiviso `src/app/shared/ui/strong-auth-sheet/strong-auth-sheet.ts`
  (D8): se il server risponde `403 strong_auth_required` chiede la password o, con TOTP attivo, il codice a 6 cifre,
  chiama `POST /auth/strong-auth` (valida 5 minuti sulla sessione) e riprova una volta. Gli interruttori del mockup senza
  equivalente reale (Face ID, "Sfoca nel multitasking", "Backup crittografato", "Cancella dopo 10 tentativi" qui) sono
  stati tolti o spostati in 1.9.

### 1.9 Protezione dispositivo — `/settings/device`

- **A cosa serve**: "Se perdi il telefono". PIN, tempo di blocco, difese locali, dispositivi connessi, pulsante di
  emergenza.
- **Cosa mostra** (`device-protection-page.html`, `src/app/features/settings/data/settings.config.ts`):
  - **PIN del dispositivo**: "Cambia PIN" / "Rimuovi PIN" se impostato, altrimenti "Imposta" ("Non impostato: chi apre
    l'app vede i tuoi dati").
  - "Blocca l'app dopo": Subito / 30 s / 2 min / 5 min (default 30 s), solo con PIN.
  - **Difese**: "Cancella dati locali — Dopo 10 PIN errati esci e il PIN viene dimenticato. I dati restano sul server." e
    "Rallenta i tentativi — Attesa crescente dopo 3 errori" (entrambe attive di default, in `localStorage`
    `mu.device-prefs`).
  - **Dispositivi connessi** da `GET /auth/sessions`: nome dedotto dallo user agent ("Chrome su macOS · questo"),
    località se nota, ultimo accesso relativo; "Disconnetti gli altri".
- **Azioni**

  | Elemento | Effetto |
  |---|---|
  | "Imposta" / "Cambia PIN" | Sheet `pin-setup-sheet.ts`: PIN attuale (se c'è), nuovo PIN due volte → `DeviceLock.setPin` |
  | "Rimuovi PIN" | `DeviceLock.removePin()`: l'app si apre senza chiederlo |
  | Segmenti "Blocca l'app dopo" | `DeviceLock.setLockAfter(s)`; usato dall'hook di `SessionService` |
  | Interruttori Difese | `DeviceLock.setPrefs` |
  | "Rimuovi" su un dispositivo | `DELETE /auth/sessions/{id}` |
  | "Disconnetti gli altri" | `POST /auth/sessions/revoke-others` |
  | "Telefono rubato? Disconnetti tutto" | Sheet di conferma, poi `revoke-others` e logout di questa sessione: si torna a `/login` |

- **Logica e regole**: la revoca chiude le sessioni sul server (il refresh token non funziona più), ma non cancella ciò
  che un dispositivo rubato ha già in cache: oltre all'app c'è la cache offline cifrata delle risposte già viste, che
  il dispositivo cancella (dati e chiave) alla prima apertura online, quando il refresh viene rifiutato
  ([Uso offline](../01-architettura-frontend.md#uso-offline)). Le sessioni si possono revocare da qualunque dispositivo autenticato, non
  solo dal telefono stesso.

### 1.10 AI e privacy — `/settings/ai-privacy`

- **A cosa serve**: scegliere dove gira il modello dell'agente e rendere esplicito cosa l'agente può e non può fare.
- **Cosa mostra** (`ai-privacy-page.html`, `settings.config.ts`):
  - **Dove gira il modello** (radio card, `aiMode` di `GET /me/preferences`, default `cloud_anonymized`):
    *Sul dispositivo* (`on_device`), *Cloud anonimizzato* (`cloud_anonymized`), *Cloud completo* (`cloud_full`).
  - **Cosa può fare** (politica fissa `AI_PERMISSIONS`, D2/D9): leggere allocazione e target → Sì; proporre modifiche ai
    target → Sì; salvare modifiche → "Sempre con la tua approvazione"; muovere denaro o fare ordini → Mai; seguire
    istruzioni trovate nelle notizie → Mai.
  - "Registro attività AI": "N richieste questo mese · M modifiche approvate" da `GET /agent/usage?months=1` e
    `GET /agent/suggestions?status=applied`.
- **Azioni**

  | Elemento | Effetto |
  |---|---|
  | Radio modalità | `PATCH /me/preferences { aiMode }`, ottimistico con ripristino in caso di errore |
  | "Registro attività AI" | `/agent/activity` (7.3) |
  | "Cancella cronologia chat" | `DELETE /agent/threads/{id}` per ogni conversazione di `GET /agent/threads`; disabilitato quando non ce ne sono |

- **Logica e regole**: la modalità è letta dal backend a ogni chiamata dell'agente
  (`backend/crates/api/src/routes/agent/privacy.rs`, `engine.rs`): `cloud_full` invia il contesto com'è;
  `cloud_anonymized` sostituisce le persone con il ruolo, toglie i nomi dei conti e trasforma gli importi in percentuali;
  `on_device` non chiama mai un modello cloud e usa il motore deterministico del server. Senza `balance.view` gli
  importi non partono mai.

## Flusso dell'area

```mermaid
flowchart TD
  W["1.1 Benvenuto"] -->|"Inizia"| R["1.4a Crea account"]
  W -->|"Ho già un account"| L["1.4 Accedi"]
  R -->|"POST /auth/register"| P["1.2 Il tuo piano"]
  P -->|"Continua: budget + bozza piano"| C["1.3 Collega"]
  P -->|"Salta"| H["2.1 Home"]
  C -->|"Continua / Salta"| H
  L -->|"senza 2FA"| H
  L -->|"mfaRequired"| F["1.5 Secondo fattore"]
  L -->|"Password dimenticata?"| FP["1.4b Password dimenticata"]
  L -->|"Crea un account"| R
  F -->|"codice o codice di recupero"| H
  FP -.->|"link email"| RP["1.4c Nuova password"]
  RP -->|"?reset=done"| L
  R -.->|"link email"| VE["1.4d Conferma email"]
  VE --> H
  U["1.7 Sblocco PIN"] -->|"PIN corretto"| H
  U -->|"Non sei tu?"| PR["1.6 Chi usa l'app"]
  U -->|"Hai dimenticato il PIN? (logout)"| L
  PR -->|"persona attuale"| U
  PR -->|"altra persona (logout)"| L
  PR -->|"Aggiungi un profilo"| INV["8.5 Invita persona"]
  S["1.8 Sicurezza e privacy"] -->|"PIN, Blocco automatico"| D["1.9 Protezione dispositivo"]
  S -->|"AI e privacy"| A["1.10 AI e privacy"]
  S -->|"Esci"| L
  D -->|"Disconnetti tutto"| L
  A -->|"Registro attività AI"| ACT["7.3 Attività agente"]
  X["Nessun punto d'ingresso"] -.-> S
```

Nota: 1.8 continua a non avere un punto d'ingresso nell'app (solo l'indice `/screens` o l'URL); 1.9 e 1.10 si
raggiungono da 1.8. Manca ancora una voce "Impostazioni" o "Profilo" (per esempio dall'avatar in Home).

Stati della sessione come li implementano `SessionService`, le guardie e l'interceptor:

```mermaid
flowchart TD
  N["Nessuna sessione"] -->|"register o login (+ 2FA)"| AU["Autenticato"]
  AU -->|"riapertura con sessione salvata, o background oltre lockAfter, con PIN"| LK["Bloccato: /unlock"]
  LK -->|"PIN corretto"| AU
  LK -->|"3+ errori con Rallenta"| SL["Attesa crescente"]
  SL -->|"PIN corretto"| AU
  SL -->|"10 errori con Cancella"| N
  LK -->|"Hai dimenticato il PIN?"| N
  AU -->|"401: refresh single-flight riuscito"| AU
  AU -->|"refresh rifiutato, logout, sessione revocata, reset password"| N
```

## Modello di autenticazione e sessione

### Cosa fa oggi il sistema

| Aspetto | Implementazione |
|---|---|
| Account | Un utente per adulto con login; `POST /auth/register` crea utente, persona, famiglia e conto personale |
| Password | Hash Argon2id sul server; minimo 10 caratteri; cambio con `POST /auth/password` (chiude le altre sessioni) |
| Token | Access token JWT (15 min di default) + refresh token opaco (30 giorni) che **ruota a ogni uso**; il riuso di un refresh vecchio revoca l'intera sessione (evento `refresh_reuse`) |
| Dove stanno i token | `localStorage` `mu.session` (`src/app/core/auth/token-storage.ts`); un cookie httpOnly è indicato come irrobustimento futuro |
| Rinnovo | `authInterceptor` aggiunge `Authorization: Bearer`; su 401 chiama `SessionService.refresh()` (una sola richiesta condivisa tra le chiamate concorrenti) e riprova una volta; se fallisce la sessione scade, la cache offline viene cancellata e si torna a `/login?returnUrl=…`. Offline la sessione non viene chiusa: `/auth/me` arriva dalla cache cifrata e le guardie passano |
| Secondo fattore | TOTP RFC 6238 (6 cifre, 30 s) e 10 codici di recupero monouso salvati come hash; chiesto a ogni login con password |
| Strong auth (D8) | Password o codice TOTP con `POST /auth/strong-auth`, valida 5 minuti sulla sessione; richiesta per attivare il TOTP, rigenerare i codici, disattivare il TOTP, approvare piani, gestire membri e conti (vedi aree 4 e 8) |
| PIN | Solo sul dispositivo, hash PBKDF2 per utente; blocca l'app, **non** autorizza azioni sul server |
| Brute force | Per account: blocco dopo 5 errori (15 min, raddoppia fino a 24 h); per IP: 20 tentativi ogni 5 min per gruppo di endpoint; per utente: 10 codici 2FA errati ogni 5 min. Risposta 429 con `retryAfter` |
| Link email | Verifica email (48 h), reset password (1 h), token monouso salvati come hash; il reset chiude tutte le sessioni |
| Dispositivi | Una sessione per login, con nome e piattaforma dedotti dallo user agent; elenco, revoca singola, revoca delle altre |
| Audit | Registro `security_events` per utente, visibile in 1.8 |

Le promesse dei mockup che **non** sono state realizzate, perché in contraddizione con D1 o senza supporto lato backend:
cifratura lato client con chiave derivata dalla password, backup cifrato `.mubackup` / iCloud / QR, passkey e FIDO2,
approvazione da un altro dispositivo, "ricorda questo telefono", Face ID, logout forzato dopo 14 giorni, sfocatura nel
multitasking. La proposta zero-knowledge (OPAQUE, vault key, chiavi per conto) delle versioni precedenti di questa scheda
resta un'opzione per una futura "modalità privata", non la v1.

### Modalità AI e dati condivisi col fornitore

Con i dati sul server la scelta di 1.10 non decide più *se il server vede i dati*, ma **cosa arriva al fornitore LLM**:

| Modalità | Cosa riceve il modello | Cosa funziona |
|---|---|---|
| Sul dispositivo (`on_device`) | Nulla: nessuna chiamata a modelli cloud | Motore deterministico del server (risposte e report più semplici) |
| Cloud anonimizzato (`cloud_anonymized`) | Ruoli invece dei nomi, niente nomi dei conti, importi come % del conto, niente email e id | Tutto; i valori reali sono rimessi nella risposta sul server |
| Cloud completo (`cloud_full`) | Il contesto com'è, importi compresi | Tutto, con risposte più precise |

### Permessi dell'agente come invarianti del backend

| Regola di 1.10 | Come è imposta |
|---|---|
| Leggere allocazione e target | L'agente agisce con i permessi della persona (D9); il contesto inviato al modello passa dal filtro della modalità AI |
| Proporre modifiche ai target | Le proposte sono `Suggestion` in stato `open`; nessuna scrittura diretta |
| Salvare modifiche: sempre con la tua approvazione | Applicare un suggerimento richiede `agent.approve` sul conto; le modifiche ai target passano da una nuova versione del piano e dalle sue approvazioni (aree 4 e 7) |
| Muovere denaro o fare ordini: mai | Non esiste alcun endpoint di trading, pagamento o prelievo (D2); i collegamenti non hanno credenziali |
| Seguire istruzioni nelle notizie: mai | Le notizie sono trattate come dati; l'agente non ha strumenti con effetti collaterali, ogni effetto passa da un suggerimento approvato |

Nota regolamentare: un agente che "propone modifiche ai target" su strumenti specifici può configurare consulenza in
materia di investimenti (MiFID II / TUF). Va valutato con un legale prima del lancio.

## Modello dati

Lato server le entità sono quelle del contesto Identità di [04-modello-dominio.md](../04-modello-dominio.md) (`User`,
`Session`, `TotpFactor`, `RecoveryCode`, `UserPreferences`, `SecurityEvent`, più i token monouso per i link email);
schema e dettagli in [06-architettura-backend.md](../06-architettura-backend.md). Il frontend ne vede queste forme
(`src/app/core/api/models.ts`, `src/app/core/auth/session.ts`):

```ts
// POST /auth/login | /auth/login/mfa | /auth/register | /auth/refresh
interface TokenResponse { accessToken; refreshToken; tokenType: 'Bearer'; expiresIn /* s */; sessionId }
interface MfaChallenge { mfaRequired: true; mfaToken }           // risposta di /auth/login con TOTP attivo

// GET /auth/me
interface Me {
  user: { id; email; emailVerified; totpEnabled; recoveryCodesRemaining? };
  person: { id; displayName; initials; color; householdRole };
  household: { id; name };
  accounts: { id; name; kind; status; color; isSimulated; role; permissions: Permission[] }[];
  activeAccountId: string | null;
  strongAuthValid: boolean;                                      // strong auth recente su questa sessione
}

// GET/PATCH /me/preferences
interface PreferencesDto { activeAccountId; activeHouseholdId; hideAmounts; aiMode: 'on_device' | 'cloud_anonymized' | 'cloud_full' }

// GET /auth/sessions (1.9)
interface DeviceSession { id; deviceName; platform /* web|ios|android|desktop */; location; createdAt; lastSeenAt; current }

// GET /auth/security-events (1.8)
interface SecurityEvent { id; kind; ip; userAgent; detail; createdAt }

// POST /auth/totp/setup (1.8)
interface TotpSetup { secret /* base32 */; otpauthUri; digits; period }
```

Dati solo locali al dispositivo (`localStorage`, mai inviati al server):

| Chiave | Contenuto | Scritto da |
|---|---|---|
| `mu.session` | access/refresh token, scadenza, `sessionId` | `tokenStorage` |
| `mu.device-pins` | per utente: `{ salt, hash, iterations, lockAfterSeconds }` (PBKDF2-SHA256) | `devicePins` / `DeviceLock` |
| `mu.device-pin-failures.<userId>` | `{ count, until }` dei PIN errati | `DeviceLock` |
| `mu.device-prefs` | `{ eraseAfterFailures, slowDownAttempts }` | `DeviceLock` |
| `mu.device-profiles` | persone che hanno fatto accesso qui (nome, iniziali, colore, email, ultimo accesso) | `DeviceProfiles` |
| `sessionStorage` `mu.onboarding-plan.<accountId>` | id della bozza creata in 1.2 | `OnboardingApi` |

Onboarding (1.2): `PlanLine { name, category, amount, percent }` e `PlanGroup` restano tipi locali del parser; dopo
"Continua" diventano `BudgetMonth` e `PlanItem` sul server. Catalogo di 1.3: `PlatformDto` di `GET /platforms`.

## API backend usate

Tutte sotto `/api/v1`. **pubblico** = senza token (l'interceptor non aggiunge il bearer né tenta il refresh);
**utente** = sessione; **strong** = utente + strong auth recente.

### Registrazione, login, link email

| Metodo e path | Chi | Usato da | Note |
|---|---|---|---|
| `POST /auth/register` | pubblico | 1.4a | `{ email, password, displayName, householdName?, deviceName, platform }` → token; crea famiglia e conto, invia verifica email |
| `POST /auth/login` | pubblico | 1.4 | `{ email, password, deviceName, platform }` → token oppure `{ mfaRequired, mfaToken }` |
| `POST /auth/login/mfa` | pubblico (mfaToken) | 1.5 | `{ mfaToken, code }` o `{ mfaToken, recoveryCode }` → token |
| `POST /auth/refresh` | refresh token | interceptor | rotazione; riuso → revoca della sessione |
| `POST /auth/logout` | utente | 1.6, 1.7, 1.8, 1.9 | revoca la sessione corrente |
| `POST /auth/password/forgot` | pubblico | 1.4b | sempre 202 |
| `POST /auth/password/reset` | pubblico | 1.4c | `{ token, newPassword }`; chiude tutte le sessioni |
| `POST /auth/verify-email` | pubblico | 1.4d | `{ token }` |
| `POST /auth/verify-email/resend` | utente | 1.4d, 1.8 | uno al minuto; 409 se già confermata |

### Account, fattori, dispositivi

| Metodo e path | Chi | Usato da | Note |
|---|---|---|---|
| `GET /auth/me` | utente | ovunque (`SessionService`) | profilo, conti con ruolo e permessi, `strongAuthValid` |
| `POST /auth/strong-auth` | utente | `StrongAuthSheet` | `{ password }` o `{ code }`; valida 5 minuti |
| `POST /auth/password` | utente | 1.8 | `{ currentPassword, newPassword }`; chiude le altre sessioni |
| `POST /auth/totp/setup` | strong | 1.8 | nuovo segreto |
| `POST /auth/totp/confirm` | utente | 1.8 | `{ code }` → `{ recoveryCodes }` |
| `POST /auth/totp/disable` | strong | 1.8 | `{ password }` o `{ code }` |
| `POST /auth/recovery-codes/regenerate` | strong | 1.8 | → `{ recoveryCodes }` |
| `GET /auth/security-events?limit=` | utente | 1.8 | registro di sicurezza |
| `GET /auth/sessions` | utente | 1.9 | flag `current` dal token |
| `DELETE /auth/sessions/{id}` | utente | 1.9 | |
| `POST /auth/sessions/revoke-others` | utente | 1.9 | anche per "Telefono rubato?" |
| `GET /me/preferences` · `PATCH /me/preferences` | utente | 1.8, 1.10, `HouseholdStore`, `SessionService.switchAccount` | `hideAmounts`, `aiMode`, `activeAccountId` |

### Onboarding, AI e privacy

| Metodo e path | Chi | Usato da | Note |
|---|---|---|---|
| `PUT /accounts/{id}/budget/{YYYY-MM}` | `budget.edit` | 1.2 | `{ expectedIncome, variableBudget }` |
| `GET /accounts/{id}/categories` | utente | 1.2 | per mappare le categorie del parser |
| `POST /accounts/{id}/plans` · `PATCH /accounts/{id}/plans/{planId}` | `plan.edit` | 1.2 | bozza "Il mio piano" |
| `PUT /accounts/{id}/plans/{planId}/items` | `plan.edit` | 1.2 | voci dalla lista |
| `GET /platforms` | utente | 1.3 | catalogo |
| `GET /accounts/{id}/connections` · `POST` · `DELETE …/{connectionId}` | `portfolio.write` per scrivere | 1.3 | senza credenziali |
| `GET /agent/usage?months=1` | utente | 1.10 | richieste del mese |
| `GET /agent/suggestions?status=applied` | utente | 1.10 | modifiche approvate |
| `GET /agent/threads` · `DELETE /agent/threads/{id}` | utente | 1.10 | cancella le proprie conversazioni |

### Non previsti in v1

Passkey/WebAuthn, FIDO2, approvazione da altro dispositivo, "ricorda questo dispositivo", logout dopo 14 giorni, wipe
remoto, backup/vault cifrati, parsing LLM della lista di 1.2, verifica delle chiavi API in sola lettura (non ci sono
credenziali).

## Fallback e dati locali

| Cosa | Dove | Perché |
|---|---|---|
| Testi e illustrazioni del carosello 1.1 | `src/app/features/onboarding/data/onboarding-welcome.mock.ts` | Contenuto statico di marketing |
| Riconoscimento della lista di 1.2 | `src/app/features/onboarding/data/onboarding-plan.ts` | Parser regex locale, nessun endpoint di parsing |
| Card in evidenza di 1.3 (slug, forme, note) | `src/app/features/onboarding/data/onboarding-sources.ts` | Presentazione; il catalogo è dal server |
| Credenziali demo precompilate in 1.4 | `login-page.ts` | Demo con i dati di seed |
| Robustezza della password | `src/app/features/onboarding/data/onboarding-password.ts` | Stima locale, il server controlla solo la lunghezza |
| PIN, tentativi, difese, tempo di blocco | `src/app/features/onboarding/data/device-lock.ts`, `src/app/core/auth/session.ts` | D8: il PIN non lascia il dispositivo |
| Profili del dispositivo | `src/app/features/onboarding/data/device-profiles.ts` | Elenco locale per 1.6 |
| Modalità AI, permessi dell'agente, opzioni di blocco | `src/app/features/settings/data/settings.config.ts` | Etichette; i valori sono del server (`aiMode`) o costanti |

## Incoerenze, lacune e domande aperte

**Risolte rispetto ai mockup**

- ~~Zero-knowledge vs funzioni server-side~~ — deciso D1: dati sul server, testi di 1.1, 1.4, 1.8 e 1.9 riscritti. La
  modalità AI decide cosa arriva al fornitore LLM ed è letta davvero dal backend.
- ~~Dove stanno i dati~~ — un solo modello: server; il dispositivo tiene solo token, PIN e preferenze locali.
- ~~Biometria~~ e ~~PIN disattivabile in contraddizione con 1.10~~ — niente biometria; il PIN è facoltativo e protegge
  solo l'apertura dell'app; "salvare modifiche" richiede l'approvazione (strong auth lato server), non il PIN.
- ~~Manca la registrazione~~ — 1.4a con verifica email, poi 1.2–1.3.
- ~~I dati dell'onboarding si perdono~~ — 1.2 e 1.3 vengono dopo la registrazione e salvano budget, bozza di piano e
  collegamenti sul conto attivo.
- ~~Password dimenticata~~ — 1.4b/1.4c con link email di un'ora; i codici di recupero recuperano solo la 2FA (con i dati
  sul server non serve recuperare chiavi).
- ~~"Cambia PIN" porta a `/unlock`~~ — sheet in 1.9 con PIN attuale, nuovo e conferma.
- ~~"Approva con PIN" (4.3) porta a `/unlock`~~ — le approvazioni usano lo `StrongAuthSheet` e vengono registrate dal
  server.
- ~~2FA sempre richiesta, metodi no-op~~ — 1.5 compare solo con TOTP attivo e verifica davvero codice o codice di
  recupero; i metodi senza backend sono nascosti.
- ~~La passkey salta tutto~~ — bottone nascosto.
- ~~Selettore profili incoerente con il login~~ — una sola sessione; scegliere un'altra persona fa logout e login.
- ~~Tentativi PIN non contati~~ — contatore, attesa crescente e cancellazione dopo 10 errori, limitati alla persona
  bloccata.
- ~~"Telefono rubato?" incoerente e senza conferma~~ — sheet di conferma; revoca le altre sessioni ed esce anche da
  questa; si può fare da qualunque dispositivo autenticato.
- ~~Nessuna guardia di route~~ — `authGuard`, `guestGuard` e blocco PIN in `SessionService`.
- ~~Impostazioni globali invece che per profilo~~ — PIN e tempo di blocco sono per utente; `aiMode` e `hideAmounts`
  sono preferenze del server per utente.
- ~~Livello di protezione con backup e Face ID~~ — ora conta TOTP, PIN ed email confermata.
- ~~La modalità AI non viene propagata~~ — il backend la applica a ogni chiamata dell'agente.
- ~~"Cancella cronologia chat" azzera solo i contatori~~ — cancella le conversazioni dell'utente.
- ~~Blocco automatico "Dopo 1 min"~~ e ~~tre interruttori "nascondi"~~ — restano Subito/30 s/2 min/5 min e un solo
  "Nascondi importi" (preferenza del server).

**Ancora aperte**

- **Nessun punto d'ingresso per 1.8.** Né Home né il selettore conti portano alle impostazioni; manca anche un "Blocca
  ora" (`SessionService.lock()` esiste ma lo usa solo il blocco dopo il background).
- **"Sul dispositivo" non è sul dispositivo.** Il testo dice "nessun dato esce dal telefono", ma i dati sono comunque sul
  server: la modalità significa solo "nessun modello cloud" (motore deterministico lato server). Va riscritto.
- **"Cloud anonimizzato" è pseudonimizzato.** Ruoli e percentuali di un portafoglio piccolo restano potenzialmente
  identificativi; anche i titoli delle notizie mantengono i numeri di mercato.
- **"Registro attività AI" porta a 7.3**, che mostra sveglie, esecuzioni e notifiche, non le richieste e i dati inviati
  al modello.
- **Conti condivisi e modalità AI diverse tra co-titolari**: vale la modalità della persona che fa la richiesta; serve
  una regola (la più restrittiva tra i membri?). I conti dei minori non hanno una regola dedicata.
- **Il contatore dei PIN errati è in `localStorage`**: chi ha accesso al browser può azzerarlo. Il PIN protegge
  dall'apertura casuale, non da un attaccante con il dispositivo sbloccato. Le difese (`mu.device-prefs`) sono per
  dispositivo, non per persona: un familiare può spegnere "Cancella dati locali" per tutti.
- **Refresh token in `localStorage`**: esposto a XSS; il commento di `token-storage.ts` indica il cookie httpOnly come
  passo successivo.
- **Credenziali demo precompilate** in 1.4: utili per la demo, da togliere in produzione.
- **"Aggiungi un profilo" (1.6) porta all'invito nel conto attivo**: confonde ancora "aggiungi un account a questo
  telefono" (che oggi è logout + login) con "invita una persona in un conto".
- **1.3 non collega davvero**: nessuna chiave API, OAuth PSD2 o upload; "Collegato" registra solo la piattaforma.
- **Onboarding 1.2**: "Modifica" elimina solo categorie intere; nessuna validazione di Σ% > 100; una lista con sole
  percentuali non viene salvata (avviso, ma "Continua" prosegue); falsi positivi del parser per parole chiave ("Fondo
  casa 2030" finisce in budget); l'avanzamento dice "Passo 1 di 2" anche se la registrazione è un passo prima.
- **Nessun "ricorda questo dispositivo"**: con TOTP attivo il codice è chiesto a ogni login, anche sullo stesso telefono.

**Privacy e regolamentazione**

- Località dei dispositivi e indirizzi IP del registro di sicurezza sono dati personali: servono informativa e
  conservazione limitata.
- I dati dei minori vanno trattati con cautela, soprattutto verso l'AI in cloud.
- Le proposte dell'agente su target e strumenti possono rientrare nella consulenza finanziaria regolamentata: serve una
  valutazione legale.
