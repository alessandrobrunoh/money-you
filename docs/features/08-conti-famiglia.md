# Conti e famiglia (8.1–8.6, più l'uso in Home 2.1)

## Scopo

Quest'area rende Money You **multi-persona e multi-conto**. Un'unica installazione serve una famiglia
(household): ogni persona ha i suoi conti personali, può aprire conti cointestati con il partner, gestire
come tutore i conti dei figli minori, condividere un conto in sola lettura con un commercialista e creare
conti di prova per simulare senza soldi veri.

Problemi che risolve:

- **Vista unica del patrimonio familiare** (8.2) senza rinunciare alla privacy: "Ognuno vede solo i conti a
  cui è stato invitato. I conti personali restano privati se non li condividi." Il backend lo applica davvero:
  nessun conto è visibile senza un grant attivo (default deny, D7).
- **Contesto attivo**: tutta l'app (Home, piano, allocazione, budget, agente) lavora su *un* conto alla volta;
  8.1 è il selettore di quel contesto, persistito in `/me/preferences`.
- **Collaborazione controllata**: inviti con ruolo e scadenza (8.5), permessi per persona e quote di proprietà
  (8.4); le modifiche che toccano un altro titolare diventano richieste di approvazione (HTTP 202).
- **Risparmio per i figli** (8.6): proiezione a 18 anni, percorso di rischio (glide path), contributi dell'anno,
  regole dei tutori.

Nota terminologica importante: nell'app un **"conto" non è un conto bancario**, è un *contenitore logico di
patrimonio* che aggrega posizioni su più piattaforme. L'app non muove denaro (D2): "versare" e "comprare"
significano *registrare* (permesso `portfolio.write`).

Sorgenti principali:

- `src/app/core/data/household-store.ts` — persone, conti, conto attivo, totale famiglia, "nascondi importi"
- `src/app/core/auth/session.ts` — `/auth/me`, conto attivo, `can(permission, accountId?)`
- `src/app/core/api/models.ts` — `Permission`, `Role`, `AccountDto`, `PersonDto`, `PreferencesDto`, `ROLE_LABEL`
- `src/app/core/models/finance.ts` — tipi di presentazione `Person`, `Account`, `AccountKind`
- `src/app/features/accounts/data/accounts-api.ts` — letture e scritture di 8.1–8.6 (`AccountsApi`)
- `src/app/features/accounts/data/accounts.dto.ts` — DTO di membri, quote, inviti, approvazioni, policy figlio
- `src/app/features/accounts/data/accounts.config.ts` — solo presentazione (forme, toni, etichette, ruoli
  assegnabili, titoli delle richieste di approvazione)
- `src/app/features/accounts/data/child-projection.ts` — proiezione e glide path del conto figlio (calcolati nel client)
- `src/app/features/accounts/pages/*` — le sei pagine
- `src/app/shared/ui/strong-auth-sheet/strong-auth-sheet.ts` — conferma password/TOTP per le azioni sensibili (D8)
- Uso in Home: `src/app/features/home/pages/home-page/*`, `src/app/features/home/components/account-cards/account-cards.ts`,
  `src/app/features/home/data/home.models.ts`
- Collegamenti esterni all'area: `src/app/features/onboarding/pages/profile-picker-page/*` (1.6 "Aggiungi persona"),
  `src/app/features/settings/pages/security-page/*` (1.8 "Nascondi importi").

## Stato condiviso: `HouseholdStore`

`HouseholdStore` (root) legge tre `httpResource` appena c'è una sessione e si ricarica quando cambia l'utente:
`GET /household`, `GET /accounts`, `GET /me/preferences`.

| Campo | Fonte | Usato da |
|---|---|---|
| `me` | `/auth/me` (persona) + ruolo sul conto attivo | Home (saluto), 8.1 (sfondo) |
| `people` / `personRows` | `GET /household` → `persons` | 8.2 ("Di chi è"), 8.3 (figli), 8.6 |
| `accounts` / `accountRows` | `GET /accounts`: solo i conti con grant attivo; `totalValue` è `null` senza `balance.view` | 2.1, 8.1, 8.2, 8.4, 8.5, 8.6 |
| `activeAccountId` / `activeAccount` | `SessionService.activeAccountId` (da `/auth/me`, poi dalla scelta dell'utente) | 2.1 (chip), 8.1 (radio), tutte le aree |
| `familyTotal` | **calcolato**: `Σ totalValue` dei conti della famiglia attiva, simulazioni escluse | 2.1, 8.1, 8.2 |
| `hideAmounts` | `GET /me/preferences`, salvato con `PATCH /me/preferences` | 2.1, 8.2, 1.8 |

Azioni: `switchTo(id)` → `SessionService.switchAccount()` (cambio immediato in locale, poi
`PATCH /me/preferences { activeAccountId }`: gli altri dispositivi si aprono sullo stesso conto; se la PATCH
fallisce resta la scelta locale); `toggleHideAmounts()` (ottimistico, ripristinato se la PATCH fallisce);
`reload()` dopo una creazione o chiusura (ricarica household, conti e `/auth/me`).

Cambiare conto attivo cambia davvero i dati: `PortfolioStore`, `BudgetApi` e le altre risorse per conto sono chiavate su
`activeAccountId` e si ricaricano da sole.

## Dati dell'area: `AccountsApi`

`AccountsApi` (root) offre fabbriche di `httpResource` (da chiamare nel costruttore/campi della pagina) e scritture
promise-based. Le scritture che possono richiedere la firma degli altri titolari restituiscono un `Outcome<T>`:
`{ applied: true, value }` oppure `{ applied: false, approval }`. `ApiClient` non espone lo status, quindi il 202 si
riconosce dal corpo (le richieste di approvazione hanno `minApprovals` e `action`).

| Metodo | Endpoint | Note |
|---|---|---|
| `membersResource` | `GET /accounts/{id}/members` | grant vivi con ruolo, permessi effettivi, override, quota, scadenza |
| `sharesResource` | `GET /accounts/{id}/shares` | quote in punti base + eventuale modifica in attesa |
| `invitationsResource` | `GET /accounts/{id}/invitations` | inviti pendenti non scaduti |
| `childPolicyResource` | `GET /accounts/{id}/child-policy` | età, tutori, regole, obiettivo e PAC |
| `accountGoalsResource` | `GET /accounts/{id}/goals` | obiettivo del conto figlio |
| `portfolioResource` / `historyResource` | `GET /accounts/{id}/portfolio`, `/portfolio/history?range=ytd` | 8.6 (quota azionaria, delta anno = `gain` dal 1° gennaio) |
| `transactionsResource` | `GET /accounts/{id}/transactions?from=AAAA-01-01&limit=200` | contributi dell'anno (8.6) |
| `approvalsResource` | `GET /approvals?scope=mine\|created\|all` | richieste multi-firma in attesa: da firmare (`mine`, 8.6), aperte dal chiamante (`created`) o entrambe (`all`, 8.4) |
| `familyGoalsResource` | `GET /goals` | obiettivi di tutti i conti visibili (8.2) |
| `familyExtrasResource` | `GET /accounts/{id}/shares` + `/portfolio/history?range=ytd` per ogni conto | un conto che fallisce (es. senza `balance.view`) dà `null` invece di far fallire tutto |
| `createAccount` | `POST /accounts` | strong auth se richiesta |
| `addPerson` | `POST /household/persons` | figlio senza login |
| `updateGrant` | `PATCH /accounts/{id}/grants/{grantId}` | `Outcome`: restringere un altro titolare → 202 |
| `revokeGrant` | `DELETE /accounts/{id}/grants/{grantId}` | |
| `putShares` | `PUT /accounts/{id}/shares` | `Outcome`: con più titolari → 202 |
| `closeAccount` | `POST /accounts/{id}/close` | `Outcome`: conto condiviso → 202 |
| `createInvitation` / `revokeInvitation` | `POST` / `DELETE /accounts/{id}/invitations[/{id}]` | il token in chiaro torna solo alla creazione |
| `decide` | `POST /approvals/{id}/decide` | `{ decision: 'approved' \| 'rejected' }`, strong auth |

Strong auth (D8): le pagine 8.3, 8.4 e 8.5 contengono uno `<mu-strong-auth-sheet>` e avvolgono le scritture in
`auth().run(...)`. Se il server risponde `403 strong_auth_required` lo sheet chiede la password (o il codice TOTP se la
verifica in due passaggi è attiva), chiama `POST /auth/strong-auth` e ripete l'azione una volta; se l'utente annulla,
`run()` restituisce `undefined` e la pagina non fa nulla. I messaggi d'errore del backend sono già in italiano: le
pagine li mostrano con l'`errorMessage()` condiviso.

## Schermate

### 2.1 Home (solo la parte conti/famiglia) — `/home`

- **A cosa serve**: punto d'ingresso; mostra il conto attivo e dà accesso a cambio conto e vista famiglia.
- **Cosa mostra**
  - Chip in alto a sinistra con avatar e nome di `activeAccount()` e freccia a tendina.
  - Icona occhio per nascondere gli importi (`hideAmounts`, persistito).
  - Saluto `Buongiorno|Buon pomeriggio|Buonasera, ${me().name}` con il nome reale della persona.
  - Sezione "I tuoi conti" con azione testuale `Famiglia € …` (mascherata con `maskAmount`) e la fila di card
    `mu-account-cards`: i conti reali della famiglia attiva in ordine API, al massimo tre, includendo sempre quello attivo.
  - Hero patrimonio, piano, allocazione: leggono `PortfolioStore`, quindi **il conto attivo**.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Chip conto | `/accounts/switch` (8.1) |
| Icona occhio | `household.toggleHideAmounts()`; maschera hero, piano, card conti e "Famiglia €" |
| "Famiglia € …" | `/family` (8.2) |
| Card di un conto personale o cointestato | `/accounts/switch` (apre il selettore, **non** attiva il conto) |
| Card di un conto figlio | `/accounts/child/{id}` (8.6) |

### 8.1 Cambia conto — `/accounts/switch`

Sorgenti: `pages/account-switcher-page/*`; dati `HouseholdStore`, `PortfolioStore`.

- **A cosa serve**: scegliere il conto su cui lavora l'app, oppure passare alla vista famiglia.
- **Cosa mostra**: un bottom sheet sopra una copia attenuata e inerte della Home (`inert`, `aria-hidden`) con
  "Ciao, {nome}", nome e valore del conto attivo, delta del mese e aderenza dal `PortfolioStore`.
  - Card "Vista famiglia · Tutti i conti insieme" con `familyTotal`.
  - Gruppo **I MIEI CONTI**: personali e simulazioni di cui si è `owner`, con saldo visibile.
  - Gruppo **CONDIVISI**: tutto il resto (cointestati, figli, conti altrui in lettura), senza saldo.
  - I conti chiusi non compaiono. Ogni riga è un radio (`role="radio"`, `aria-checked`); visual da `switcherVisual()`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Riga conto | `household.switchTo(id)` **immediato** (anche senza confermare), persistito in `/me/preferences` |
| Card "Vista famiglia" | chiude lo sheet, poi `/family` |
| "Gestisci" | chiude lo sheet, poi `/family` |
| "Cambia conto" | chiude lo sheet, poi `/home` |
| Chiusura sheet (trascinamento, scrim, Esc) | `location.back()` se c'è cronologia, altrimenti `/home` |

- **Logica e regole** (`account-switcher-page.ts`)
  - Navigazione differita: `go(url)` salva `pendingUrl`, chiude lo sheet e naviga solo in `onClosed()`, così lo
    sheet rilascia il blocco dello scroll.
  - Chiudere lo sheet dopo aver toccato una riga **non annulla** la selezione.
  - La barra di avanzamento dello sfondo è fissa (63%).
  - Gli importi **non** rispettano `hideAmounts` (saldi e totale famiglia sempre visibili).

### 8.2 Patrimonio famiglia — `/family`

Sorgenti: `pages/family-page/*`; dati `HouseholdStore`, `familyExtrasResource`, `familyGoalsResource`.

- **A cosa serve**: vista aggregata dei conti reali della famiglia attiva visibili all'utente, ripartizione per persona e
  obiettivi condivisi.
- **Cosa mostra**
  - Hero scuro: donut per conto, caption "N conti · M persone" (derivata dai dati), totale `familyTotal`, badge
    "▲ € … · +x%" = guadagno di mercato da inizio anno (versamenti esclusi): somma dei `gain` dello storico
    `range=ytd` di ogni conto, in percentuale sulla somma dei loro `startValue`.
  - Lista **Conti** (simulazioni e conti chiusi esclusi), per ognuno importo e quota sul totale:
    - personale: intitolato al proprietario (dalle quote, o "tu"), "Personale" o "Personale · sola lettura";
    - cointestato: nome del conto, sottotitolo con i titolari dalle quote ("Papà e Mamma");
    - figlio: nome del conto, "Tutore: tu", "Sola lettura" o "Conto figlio".
  - Card **Di chi è**: ogni conto diviso secondo le sue quote (`/shares`); un conto figlio senza quote va al beneficiario;
    etichetta "cointestato 50/50" dalle quote del primo cointestato.
  - **Obiettivi condivisi**: fino a tre anelli con gli obiettivi non archiviati dei conti cointestati e figli (`/goals`).
  - Callout privacy (testo citato in Scopo).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Occhio | `toggleHideAmounts()` (stesso stato di Home e 1.8) |
| Menu ⋮ → "Nuovo conto" | `/accounts/new` (8.3) |
| Menu ⋮ → "Cambia conto" | `/accounts/switch` (8.1) |
| Riga del mio conto personale | `switchTo(id)` + `/home` |
| Riga cointestato | `/accounts/{id}/members` (8.4), **non** il conto stesso |
| Riga personale di un altro (sola lettura) | nessuna (riga non cliccabile) |
| Riga conto figlio | `/accounts/child/{id}` (8.6) |
| Anello obiettivo | `/goals/{id}` (6.3) |

- **Logica e regole** (`family-page.ts`)
  - `share = value / familyTotal × 100`; totale e quote derivano dagli stessi conti, quindi sommano 100%.
  - Maschera: `money()` restituisce `€ •••` (tre punti; Home ne usa quattro).

### 8.3 Nuovo conto (passo 1 di 2) — `/accounts/new`

Sorgenti: `pages/new-account-page/*`; dati `HouseholdStore`, `AccountsApi`.

- **A cosa serve**: creare un conto scegliendo per chi è e dandogli un nome.
- **Cosa mostra**: indicatore "Passo 1 di 2" (50%), titolo "Per chi è questo conto?", radio card connesse
  (`ACCOUNT_TYPES`), campo "Nome del conto" (default "Casa e viaggi"), CTA che cambia con il tipo. Per "Per un figlio"
  compare la scelta del beneficiario tra i minori della famiglia, oppure "Un altro figlio" con nome e data di nascita.

| Tipo (`AccountType`) | Conto creato (`kind`) | CTA | Passo successivo |
|---|---|---|---|
| `personal` | `personal` | Crea conto | `/home` |
| `joint` (default) | `joint` | Continua · invita {partner} (se c'è un solo altro adulto) | `/accounts/{id}/invite` |
| `child` | `child` con `beneficiaryPersonId` | Continua · dati del figlio | `/accounts/child/{id}` |
| `readonly` | `personal` | Continua · invita | `/accounts/{id}/invite?role=readonly` |
| `sandbox` | `sandbox` | Crea conto di prova | `/home` |

- **Azioni**: indietro → `/family`; CTA bloccata se il nome è vuoto ("Dai un nome al conto") o, per un nuovo figlio,
  senza nome o data di nascita.
- **Logica e regole** (`new-account-page.ts`)
  - Per un nuovo figlio prima `POST /household/persons { displayName, birthDate, kind: 'minor' }`, poi il conto.
  - `POST /accounts { name, kind, beneficiaryPersonId? }` dentro lo sheet di strong auth; poi `household.reload()`,
    `switchTo(nuovo conto)` e navigazione al passo successivo.
  - "Condiviso in lettura" non è un tipo di conto: crea un conto personale e apre l'invito con ruolo "Sola lettura"
    preselezionato. Il "passo 2" è quindi l'invito (8.5) o il conto figlio (8.6), non una schermata dedicata.

### 8.4 Membri e permessi — `/accounts/:id/members`

Sorgenti: `pages/members-page/*`; dati `membersResource`, `sharesResource`, `invitationsResource`, `approvalsResource`.

- **A cosa serve**: vedere chi ha accesso a un conto, gestire inviti, ruoli, permessi e quote, chiudere il conto,
  firmare le richieste degli altri titolari.
- **Cosa mostra**
  - Titolo = nome del conto, sottotitolo "N persone".
  - Card membri: nome ("(tu)" per sé), ruolo (`ROLE_LABEL`), quota "%" per i titolari oppure "fino al …" per gli accessi
    a scadenza; avatar non pieno per viewer e beneficiario.
  - Inviti in attesa: "email · ruolo · scade tra N giorni", con "Annulla" (con `members.manage`).
  - Richieste da firmare su questo conto: "{titolo} · {chi} chiede la tua firma · approvazioni/minimo" con "Rifiuta" /
    "Approva".
  - Le richieste aperte dal chiamante su questo conto e ancora in attesa ("Modifica dei permessi in attesa di
    approvazione · Giulia deve confermare · 1/2"), lette da `GET /approvals?scope=all` e quindi visibili anche dopo un
    ricaricamento; una 202 appena ricevuta compare subito, prima che la lista si aggiorni. Le quote in attesa restano
    nella loro card.
  - "Cosa può fare {persona}": switch legati ai permessi del grant (`PERMISSION_ROWS`).

| Switch | Permesso | Nota |
|---|---|---|
| Vedere il saldo | `balance.view` | — |
| Versare e comprare | `portfolio.write` | "Oltre € X serve la tua conferma" se il grant ha `approvalThreshold` |
| Usare l'agente AI | `agent.use` | "Le proposte arrivano a entrambi" |
| Modificare target e piano | `plan.edit` | — |
| Vedere i tuoi conti personali | grant `viewer` sul *mio* conto personale | solo per adulti, se ho un conto personale |

  - Card "Quote e tasse": barra impilata dalle quote; "Modifica" apre uno slider 0–100 a passi di 5 sulla quota del primo
    titolare (il secondo prende il resto); se c'è una modifica in attesa viene mostrata al posto dello slider.
  - Bottone "Chiudi o dividi il conto" (con `account.manage` e conto attivo) → sheet di conferma "Chiudere il conto?".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | `/family` (fisso, anche se si arriva da 8.6) |
| Icona persona+ (con `members.manage`) | `/accounts/{id}/invite` (8.5) |
| Tap su un membro | lo seleziona per gli switch; se gestibile apre lo sheet ruolo/rimozione |
| Sheet membro → "Salva" | `PATCH /grants/{grantId} { role }` (strong auth); 202 → avviso "deve confermare" |
| Sheet membro → "Rimuovi" | `DELETE /grants/{grantId}` (strong auth) |
| Switch permesso | `PATCH /grants/{grantId} { permissionOverrides }` (strong auth se restringe un titolare); 202 o errore → lo switch torna com'era |
| Switch "Vedere i tuoi conti personali" | on → apre 8.5 sul mio conto personale con ruolo sola lettura; off → `DELETE` del grant |
| "Annulla" sull'invito | `DELETE /accounts/{id}/invitations/{invId}` |
| "Approva" / "Rifiuta" | `POST /approvals/{id}/decide` (strong auth); chiusura approvata → `/family` |
| "Modifica" / "Fatto" quote | `PUT /accounts/{id}/shares` (strong auth); con più titolari → 202 |
| "Chiudi il conto" | `POST /accounts/{id}/close` (strong auth); applicata → `/family`, altrimenti avviso di attesa |

- **Logica e regole** (`members-page.ts`)
  - `canManage = session.can('members.manage', id)`; i titolari (owner, co-owner) gestiscono tutti, gli altri gestori
    (tutori) solo i viewer. I ruoli assegnabili dipendono dal tipo di conto (`assignableRoles()`: cointestato →
    co-titolare/sola lettura; figlio → tutore/sola lettura/beneficiario; altri → sola lettura), come nel backend.
  - Il soggetto degli switch è, di default, il primo altro titolare; si cambia toccando un altro membro.
  - Le quote si modificano solo tra due titolari e solo da owner/co-owner; il backend richiede `account.manage`.
  - Si può solo chiudere, non dividere: lo split non è implementato.

### 8.5 Invita persona — `/accounts/:id/invite`

Sorgenti: `pages/invite-page/*`; dati `HouseholdStore`, `invitationsResource`.

- **A cosa serve**: invitare una persona a un conto, con ruolo e scadenza dell'accesso.
- **Cosa mostra**: illustrazione; titolo "Chi vuoi invitare nel {nome conto}?"; campo email (con selettore contatti solo
  se il browser ha la Contact Picker API); ruoli in tile; scadenza come button group; callout "{Nome} riceverà un'email e
  dovrà confermare la sua identità prima di accedere" (vero: creando l'invito il backend mette in coda un'email in
  italiano con il link `{PUBLIC_APP_URL}/invitations/{token}`); elenco degli inviti già in attesa, revocabili.

| Ruolo (`InviteRole`) | Grant creato all'accettazione | Conti che lo accettano |
|---|---|---|
| `co-owner` | `co_owner` | cointestati |
| `depositor` ("Può versare") | `viewer` + override `portfolio.write` | tutti |
| `readonly` | `viewer` | tutti |
| `tutor` | `guardian` | conti figlio |

Chi non è titolare può invitare solo in sola lettura. Il ruolo si può preselezionare con `?role=` (8.3 e 8.4 passano
`readonly`). Scadenza (`InviteExpiry`): `never` (Mai, default), `30d` (30 giorni), `fiscal` (Anno fiscale).

- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | cronologia (fallback `/home`) |
| Icona contatti | selettore contatti del sistema, se disponibile |
| "Invia invito" (con `members.manage`, email valida) | `POST /accounts/{id}/invitations { email, role, permissionOverrides?, accessExpiry }` (strong auth) → sheet "invito creato": "Abbiamo inviato il link a {email}", con il link monouso da copiare se lo si vuole condividere anche a mano |
| "Copia link" | copia `origin + link` negli appunti (diventa "Copiato") |
| "Fatto" | `/accounts/{id}/members` |
| "Annulla" su un invito in attesa | `DELETE /accounts/{id}/invitations/{invId}` |

- **Logica e regole** (`invite-page.ts`)
  - Validazione email `^[^\s@]+@[^\s@]+\.[^\s@]+$`; nome dell'invitato derivato dalla parte locale dell'email.
  - Il backend rifiuta ruoli non ammessi sul tipo di conto, un secondo invito pendente per la stessa email e chi ha già
    accesso (con il messaggio italiano del server).
  - **Accettazione**: il link ha la forma `/invitations/{token}`. Il backend espone `GET /invitations/{token}` (anteprima
    pubblica: famiglia, conto, ruolo, chi invita, scadenza, senza importi; l'interceptor la tratta come pubblica),
    `POST /invitations/{token}/accept` e `.../decline` (utente autenticato con la stessa email dell'invito).
    `app.routes.ts` mette `invitations/:token` tra le route aperte, ma **nel frontend non esiste ancora una schermata**
    in `SCREENS`: oggi il link cade sulla route jolly (`/home`, quindi login) e l'invito non si può accettare dall'app.

### 8.6 Conto figlio — `/accounts/child/:id`

Sorgenti: `pages/child-account-page/*`, `data/child-projection.ts`; dati `childPolicyResource`, `accountGoalsResource`,
`historyResource`, `portfolioResource`, `transactionsResource`, `approvalsResource`.

- **A cosa serve**: seguire il risparmio di un figlio minore fino alla maggiore età, gestito dai tutori.
- **Cosa mostra**
  - Top bar con nome del conto e "Tutore: tu" / "Tutori: tu e Mamma" (dai `guardians` della policy).
  - Hero verde: età nel badge a fiore, saldo (da `/accounts`), "▲/▼ € … quest'anno" (guadagno di mercato da inizio anno,
    `gain` dello storico `range=ytd`), "N anni · M alla maggiore età".
  - Card obiettivo: anello con il progresso dell'obiettivo del conto (o `saldo / targetAmount` della policy), "A 18 anni ·
    ott 2038" (data di nascita + età di passaggio), importo obiettivo (link a 6.3 se è un obiettivo vero), "Stima € … con
    PAC € …/mese", grafico con due serie: "Obiettivo" (tratteggiata, retta dal saldo di oggi all'obiettivo) e "Stima con
    PAC".
  - Card "Percorso di rischio · automatico": una barra per anno fino al passaggio, dalla quota azionaria di oggi (tutto
    tranne la liquidità, da `/portfolio`) fino al 30%.
  - "Chi ha contribuito quest'anno": dalle transazioni dell'anno, raggruppate in PAC dei tutori, regali (il nome è nella
    nota: "Regalo di compleanno · Nonna Carla") e versamenti; storni esclusi.
  - Card "Link regalo · Parenti e amici versano senza app" con "Condividi".
  - Richieste da firmare su questo conto (link a 8.4, dove si firmano).
  - "Regole dei tutori" dalla policy: N firme per i prelievi; {Nome} vede il conto da {età}; passaggio automatico a {età}
    con avviso N mesi prima. Ogni riga apre un bottom sheet con il dettaglio.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | `/family` |
| Menu ⋮ → "Tutori e permessi" | `/accounts/{id}/members` (8.4) dello stesso conto |
| Menu ⋮ → "Vista famiglia" | `/family` |
| Importo obiettivo | `/goals/{goalId}` (6.3) |
| Richiesta in attesa | `/accounts/{id}/members` |
| "Condividi" (link regalo) | **fallback locale**: il bottone diventa "Copiato"; nessun link generato (non esiste un endpoint) |
| Riga regola | apre il bottom sheet; "Ho capito" lo chiude (le regole non si modificano da qui) |

- **Logica e regole** (`child-account-page.ts`, `child-projection.ts`; **proiezione e glide path sono calcolati nel
  client**, il backend non ha un endpoint)
  - PAC mensile = `monthlyContribution` della policy, altrimenti `monthlyFunding` dell'obiettivo; rendimento =
    `expectedReturnPct` dell'obiettivo, altrimenti 5% (`DEFAULT_RETURN_PCT`).
  - `futureValue` con capitalizzazione mensile `r = (1 + annuo)^(1/12) − 1`; 12 punti da oggi al passaggio.
  - Glide path lineare dalla quota azionaria attuale a `GLIDE_END_EQUITY_PCT = 30`.
  - Scala Y: `max = hi + (hi − lo) / 64 × 4` per posizionare il punto finale come nel mockup.

## Flusso dell'area

```mermaid
flowchart TD
  H["2.1 Home"] -->|"chip conto"| S["8.1 Cambia conto"]
  H -->|"card personale / cointestato"| S
  H -->|"card conto figlio"| C["8.6 Conto figlio"]
  H -->|"Famiglia €"| F["8.2 Patrimonio famiglia"]
  S -->|"riga: attiva conto"| S
  S -->|"Cambia conto"| H
  S -->|"Vista famiglia / Gestisci"| F
  F -->|"riga mio personale (attiva)"| H
  F -->|"riga cointestato"| M["8.4 Membri e permessi"]
  F -->|"riga figlio"| C
  F -->|"menu: Nuovo conto"| N["8.3 Nuovo conto"]
  F -->|"menu: Cambia conto"| S
  F -->|"anello obiettivo"| G["6.3 Dettaglio obiettivo"]
  N -->|"Cointestato / In lettura (dopo POST /accounts)"| I["8.5 Invita persona"]
  N -->|"Per un figlio"| C
  N -->|"Solo per me / Prova"| H
  M -->|"persona+ / conti personali"| I
  M -->|"chiusura applicata"| F
  I -->|"Fatto"| M
  C -->|"menu: Tutori e permessi / richiesta"| M
  C -->|"menu: Vista famiglia"| F
  C -->|"obiettivo"| G
  P["1.6 Chi usa l'app"] -->|"Aggiungi persona (members.manage)"| I
  E["Link /invitations/:token"] -. "schermata mancante" .-> H
```

## Modello dati

### Modello nel frontend

```ts
// core/api/models.ts (DTO condivisi)
type Permission = 'account.view' | 'balance.view' | 'reports.view' | 'portfolio.write' | 'plan.edit' | 'plan.approve'
  | 'budget.edit' | 'goals.edit' | 'agent.use' | 'agent.approve' | 'members.manage' | 'account.manage';
type Role = 'owner' | 'co_owner' | 'viewer' | 'guardian' | 'beneficiary';
interface MeAccount { id; name; kind; status; color; isSimulated; role: Role; permissions: Permission[] } // /auth/me
interface AccountDto { id; householdId; householdName; name; kind; status; color; isSimulated; baseCurrency;
  beneficiaryPersonId; createdAt; role; permissions; totalValue: number | null }                 // GET /accounts
interface PersonDto { id; displayName; initials; color; kind: 'adult' | 'minor';
  householdRole: 'admin' | 'member' | 'external'; birthDate; age; hasLogin; isMe }                // GET /household
interface PreferencesDto { activeAccountId; activeHouseholdId; hideAmounts; aiMode }              // /me/preferences

// features/accounts/data/accounts.dto.ts
interface MemberDto { grantId; personId; displayName; personKind; householdRole; hasLogin; isMe; role; isHolder;
  permissions; permissionOverrides; approvalThreshold: number | null; expiresAt; shareBp: number | null; grantedAt }
interface SharesResponse { shares: { personId; displayName; shareBp; validFrom }[]; pending: ApprovalDto | null }
interface ApprovalDto { id; accountId; accountName; action; subjectId; payload; requestedBy; minApprovals; approvals;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'withdrawn'; expiresAt;
  decisions: { person; decision; decidedAt }[]; myDecision }
interface InvitationDto { id; accountId; email; role: 'co_owner' | 'viewer' | 'guardian'; permissionOverrides; shareBp;
  accessExpiresAt; inviteExpiresAt; status; invitedBy; createdAt }
interface CreatedInvitation extends InvitationDto { token: string; link: string }   // solo alla creazione
interface ChildPolicyDto { withdrawApprovals; beneficiaryViewAge; transferAge; transferNoticeDays; targetAmount;
  monthlyContribution; beneficiary; beneficiaryAge; guardians: PersonRefDto[] }
```

I tipi di presentazione di `core/models/finance.ts` (`Person`, `Account` con `owners: string[]`) restano per i
componenti condivisi; `HouseholdStore` li ricava dai DTO (`owners` è sempre vuoto: la relazione persona–conto vera sta
nei grant e nelle quote).

### Modello nel backend

Gerarchia: **Household (tenant) → Person → Account**, con le relazioni persona–conto espresse da **grant** (accesso),
**share** (proprietà, punti base con somma 10.000, storicizzate) e **tutela** (grant `guardian` + `ChildAccountPolicy`),
separate tra loro. Entità e campi sono in [04-modello-dominio.md](../04-modello-dominio.md) (sezione "Famiglia e
accessi") e lo schema in `backend/crates/migration`; le rotte in `backend/crates/api/src/routes/households/`.

Rispetto alla proposta iniziale di questa scheda:

- **Fatti**: tenant isolation e default deny per conto; ruoli `owner`, `co_owner`, `viewer`, `guardian`, `beneficiary`;
  override per grant; scadenza dell'accesso; inviti con token monouso (hash in DB) legati all'email; richieste di
  approvazione multi-firma (`/approvals`) per restringere un titolare, cambiare quote e chiudere un conto condiviso, e per
  le modifiche alla policy figlio con più tutori; strong auth sulle azioni sensibili; audit (`GET /accounts/{id}/audit`).
- **Non fatti**: ruolo `depositor` (sostituito da viewer + `portfolio.write`), livelli KYC, link regalo e pagamenti,
  divisione di un conto, job dei 14 e 18 anni (da verificare in [06-architettura-backend.md](../06-architettura-backend.md)).

| Dato | Natura | Dove |
|---|---|---|
| Household, Person, Account, Grant, Share, Invitation, ApprovalRequest, ChildAccountPolicy | persistente | server |
| Saldo conto (`totalValue`) | calcolato dalle posizioni (D4), `null` senza `balance.view` | server |
| Permessi effettivi per conto | ruolo + override | server (`/auth/me`, `/accounts`, `/members`) |
| Totale famiglia | `Σ totalValue` dei conti visibili, simulazioni escluse | client (`HouseholdStore`) |
| Quota sul totale, "Di chi è" | da `totalValue` e `/shares` | client (8.2) |
| Delta da inizio anno | `gain` = `Δ (totalValue − netContributions)` dal 1° gennaio (`range=ytd`) | server (8.2 somma i conti) |
| Età, data di passaggio | da `birthDate` e policy | server (`beneficiaryAge`) + client |
| Proiezione a 18 anni, glide path | `futureValue`, `glidePath` | client (`child-projection.ts`) |
| Conto attivo, nascondi importi | preferenza per utente | server (`/me/preferences`) |

## Modello di autorizzazione

### Principi (applicati dal backend)

1. **Tenant isolation**: ogni riga di dominio ha `household_id`; nessuna query senza filtro di tenant.
2. **Default deny per conto**: appartenere alla famiglia non dà accesso a nessun conto; l'accesso nasce solo da un grant
   attivo e non scaduto.
3. **RBAC per i default, override per grant**: il ruolo dà un insieme di permessi; gli switch di 8.4 sono override sul grant.
4. **Proprietà ≠ accesso**: le quote servono a fisco e attribuzione patrimoniale; non concedono permessi.
5. **Tre esiti, non due**: applicato (200/201), negato (403 con la chiave del permesso mancante, o `strong_auth_required`),
   in attesa di approvazione (202 con la richiesta).

### Permessi (quelli reali dell'API)

| Permesso | Significato | UI che lo usa |
|---|---|---|
| `account.view` | vedere che il conto esiste, nome e membri | 8.1, 8.2 |
| `balance.view` | saldo, posizioni, andamento | 2.1, 8.2, "Vedere il saldo" |
| `reports.view` | report e dati fiscali | sola lettura, commercialista |
| `portfolio.write` | registrare posizioni, transazioni, versamenti | "Versare e comprare", ruolo "Può versare" |
| `plan.edit` / `plan.approve` | bozze, target, piano del mese / firmare un piano | "Modificare target e piano", area 4 |
| `budget.edit` | budget, ricorrenti, prestiti | area 5 |
| `goals.edit` | obiettivi del conto | area 6 |
| `agent.use` / `agent.approve` | usare l'agente sul conto / applicare le sue proposte | "Usare l'agente AI", area 7 |
| `members.manage` | inviti, ruoli, override, revoca | 8.4, 8.5, 1.6 |
| `account.manage` | quote, chiusura, policy figlio | 8.4 |

### Ruoli e permessi predefiniti (`backend/crates/api/src/authz.rs`)

| Ruolo | Permessi di default |
|---|---|
| `owner`, `co_owner` | tutti |
| `guardian` | tutti (gestisce il conto del minore) |
| `viewer`, `beneficiary` | `account.view`, `balance.view`, `reports.view` |

Regole aggiuntive: solo owner/co-owner invitano ruoli diversi da viewer e cambiano le quote; un tutore gestisce solo i
viewer; restringere i permessi di un altro titolare richiede il suo consenso (approvazione); la chiusura di un conto
condiviso richiede la firma di tutti i titolari; "Vedere i tuoi conti personali" è un grant `viewer` sul conto personale
di chi condivide, non un permesso del cointestato.

## API backend usate

Tutte sotto `/api/v1`, autenticate salvo l'anteprima dell'invito.

| Metodo e path | Request / Response | Chi | Schermata |
|---|---|---|---|
| `GET /auth/me` | → utente, persona, famiglia, conti con ruolo e permessi, conto attivo | autenticato | tutte |
| `GET /household` | → famiglia e persone | membro | 8.2, 8.3, 8.6 |
| `POST /household/persons` | `{ displayName, birthDate, kind: 'minor' }` → persona | admin | 8.3 |
| `GET /accounts` | → conti con grant attivo, `totalValue` o `null` | autenticato | 2.1, 8.1–8.6 |
| `POST /accounts` | `{ name, kind, beneficiaryPersonId? }` → `AccountDto` | membro adulto (non esterno) | 8.3 |
| `POST /accounts/{id}/close` | → `AccountDto` o 202 | `account.manage` + strong auth | 8.4 |
| `GET /accounts/{id}/members` | → `MemberDto[]` | `account.view` | 8.4 |
| `PATCH /accounts/{id}/grants/{gid}` | `{ role?, permissionOverrides? }` → `MemberDto` o 202 | `members.manage` | 8.4 |
| `DELETE /accounts/{id}/grants/{gid}` | — | `members.manage` | 8.4 |
| `GET /accounts/{id}/shares` · `PUT` | `{ shares: [{ personId, shareBp }] }` → `SharesResponse` o 202 | `account.manage` (owner/co-owner) + strong auth | 8.2, 8.4 |
| `GET /accounts/{id}/invitations` | → inviti pendenti | `account.view` | 8.4, 8.5 |
| `POST /accounts/{id}/invitations` | `{ email, role, permissionOverrides?, accessExpiry }` → `CreatedInvitation` | `members.manage` | 8.5 |
| `DELETE /accounts/{id}/invitations/{iid}` | — | `members.manage` | 8.4, 8.5 |
| `GET /accounts/{id}/child-policy` | → `ChildPolicyDto` | `account.view` | 8.6 |
| `GET /approvals?scope=` · `POST /approvals/{id}/decide` | `{ decision }` → `ApprovalDto` | approvatore + strong auth | 8.4, 8.6 |
| `GET /goals` · `GET /accounts/{id}/goals` | → obiettivi | `account.view` | 8.2, 8.6 |
| `GET /accounts/{id}/portfolio` · `/portfolio/history?range=ytd` | → riepilogo, storico | `balance.view` | 8.2, 8.6 |
| `GET /accounts/{id}/transactions?from=&limit=` | → transazioni | `balance.view` | 8.6 |
| `GET` · `PATCH /me/preferences` | `{ activeAccountId?, hideAmounts? }` | autenticato | 2.1, 8.1, 8.2 |

Esistono nel backend ma il frontend non li usa ancora: `GET /invitations/{token}`, `POST /invitations/{token}/accept`,
`POST /invitations/{token}/decline` (manca la schermata), `PUT /accounts/{id}/child-policy` (le regole dei tutori non si
modificano), `PATCH /accounts/{id}` (rinomina), `PATCH /household`, `GET /approvals/{id}`, `GET /accounts/{id}/audit`,
`GET /notifications`.

Mancano ancora: link regalo (`/accounts/{id}/gift-links`, pagina pubblica, PSP), divisione di un conto, rinvio di un invito,
proiezione del conto figlio lato server.

## Incoerenze, lacune e domande aperte

### Risolti dal backend

- **Totale famiglia e quote**: il totale è la somma dei conti visibili (simulazioni escluse) e le quote in 8.2 sommano
  100%; caption e donut derivano dagli stessi dati.
- **"Di chi è"** usa le quote reali (`/shares`), non più `value / owners.length`; l'etichetta "cointestato 50/50" viene
  dalle quote.
- **Conto attivo con effetto**: Home, allocazione, piano, budget e agente leggono i dati del conto attivo.
- **8.3 crea davvero il conto** (anche il figlio, con la persona minore se serve) e porta al passo successivo sul conto
  appena creato.
- **8.4 e 8.6 usano l'id reale**: niente più membri del cointestato sotto il titolo di un altro conto; "Tutori e permessi"
  apre i membri del conto figlio giusto.
- **8.5 crea l'invito** con ruolo e scadenza; i ruoli proposti dipendono dal tipo di conto; il selettore contatti è quello
  del sistema.
- **Switch, quote, revoca inviti e chiusura** sono persistiti; le modifiche che toccano un altro titolare passano da
  un'approvazione e restano visibili come "in attesa".
- **8.6**: età, tutori e regole vengono dalla policy; contributi e delta dell'anno dalle transazioni e dallo storico; la
  serie "Obiettivo" è ora la retta verso l'importo obiettivo (non più serie scambiate).
- **Identità**: saluto e titoli usano il `displayName` reale.
- **8.1** mostra tutti i conti visibili (anche quelli altrui in lettura), esclusi solo i chiusi.

### Ancora aperti

- **Accettazione degli inviti**: nessuna schermata per `/invitations/:token` (route aperta in `app.routes.ts` ma assente in
  `SCREENS`); il link creato in 8.5 porta alla Home/login. Va aggiunta una schermata con anteprima pubblica, accetta/rifiuta
  e, per chi non ha un account, registrazione con ritorno all'invito. Non è chiaro se il backend invii l'email: la UI
  mostra il link da condividere a mano.
- **Link regalo**: "Condividi" cambia solo l'etichetta; non esiste un endpoint (D2: fuori dalla v1). Il testo della card
  promette ancora "Parenti e amici versano senza app".
- **Proiezione del figlio nel client** con rendimento di default 5% e glide path lineare fino al 30%: ipotesi non mostrate
  all'utente (rischio di comunicazione ingannevole), e il glide path disegnato non viene applicato a nulla.
- **Regole dei tutori in sola lettura**: la policy si legge ma non si modifica (manca l'uso di `PUT /child-policy`).
- **2.1 card personale/cointestato** aprono il selettore invece di attivare il conto; la card figlio apre 8.6 senza
  attivarlo: comportamento diverso per card simili.
- **8.1 selezione immediata**: toccare una riga attiva il conto anche se poi si chiude lo sheet; "Cambia conto" non
  conferma niente.
- **8.2 riga del personale altrui non cliccabile** e riga cointestato che apre i membri anziché il conto.
- **"Nascondi importi" non rispettato ovunque**: 8.1 (saldi, totale famiglia, sfondo) e 8.6 (saldo, contributi, obiettivo)
  mostrano sempre gli importi; maschera diversa tra Home (`••••`) e Famiglia (`•••`).
- **"Chiudi o dividi il conto"**: si può solo chiudere.
- **Quote con più di due titolari**: lo slider supporta solo due persone.
- **1.6 "Aggiungi persona" → `/accounts/{id}/invite`**: aggiungere un profilo sul dispositivo resta confuso con l'invito
  al conto attivo.
- **Soglia di conferma** (`approvalThreshold`): esiste sul grant ed è mostrata nello switch, ma l'app non muove denaro e non
  c'è un flusso che la applichi.
- **Totale famiglia per chi guarda**: Papà e Mamma vedono insiemi diversi; la UI dovrebbe dire "i conti che vedi".
- **Scadenza "Anno fiscale"**: va definita una data concreta (es. fine campagna dichiarativa) o un selettore data.

### Concetti ambigui

- **Cointestato logico vs legale**: un conto "cointestato" in app composto da conti esterni intestati a una sola persona non
  è un cointestato legale; le quote in app non cambiano chi è il titolare presso il broker né chi paga le imposte.
  Chiarire se le quote hanno valore fiscale (oggi servono a "Di chi è").
- **Co-titolare "stessi poteri" (8.5) vs switch limitabili (8.4)**: risolto in parte, perché restringere un titolare
  richiede il suo consenso; resta da decidere se ha senso offrire lo switch.
- **"Le proposte arrivano a entrambi"**: serve una regola su chi approva (uno qualsiasi o tutti) le proposte dell'agente.

### Privacy e sicurezza

- **Profili su dispositivo condiviso (1.6/1.7)**: ogni profilo ha una sessione server separata; il PIN locale (D8) non
  sostituisce l'autenticazione.
- **Commercialista ed esterni**: vedono solo i conti concessi, ma 8.2 e 8.1 sono comunque raggiungibili e mostrano i loro
  conti visibili; servono log degli accessi consultabili dall'owner (l'audit c'è lato server, non in UI).
- **Inviti**: token monouso con hash e scadenza, accettazione solo con la stessa email (fatto). Mancano verifica di identità
  per co-titolari e tutori e un rate limit visibile sull'invio.
- **Agente AI**: agisce con i permessi della persona per cui opera (D9); le sue proposte su un conto condiviso richiedono
  `agent.approve`.

### Rischi regolamentari

- **Minori**: in Italia i beni del minore sono amministrati da entrambi i genitori; gli atti di straordinaria
  amministrazione possono richiedere l'autorizzazione del giudice tutelare. "Due firme" è un buon default ma non sostituisce
  le autorizzazioni di legge. Va previsto il caso "genitore unico/affidatario" e la revoca di un tutore.
- **Passaggio a 18 anni** e **visibilità a 14 anni**: richiedono consenso, identificazione e un account del minore; non
  possono essere completamente automatici.
- **Link regalo**: incassare denaro da terzi è un servizio di pagamento (PSD2, AML); resta fuori dalla v1 (D2).
- **Quote e tasse**: se le quote hanno effetto fiscale, la modifica deve essere consensuale, storicizzata e documentata
  (consensuale e storicizzata già oggi).
- **Conti di prova**: marcati come simulati ed esclusi dal totale famiglia e da 8.2; va verificato che lo siano anche in
  report ed esportazioni.
