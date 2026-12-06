# Conti e famiglia (8.1–8.6, più l'uso in Home 2.1)

## Scopo

Quest'area rende Money You **multi-persona e multi-conto**. Un'unica installazione serve una famiglia
(household): ogni persona ha i suoi conti personali, può aprire conti cointestati con il partner, gestire
come tutore i conti dei figli minori, condividere un conto in sola lettura con un commercialista e creare
conti di prova per simulare senza soldi veri.

Problemi che risolve:

- **Vista unica del patrimonio familiare** (8.2) senza rinunciare alla privacy: "Ognuno vede solo i conti a
  cui è stato invitato. I conti personali restano privati se non li condividi."
- **Contesto attivo**: tutta l'app (Home, piano, allocazione, agente) lavora su *un* conto alla volta; 8.1 è
  il selettore di quel contesto.
- **Collaborazione controllata**: inviti via email con ruolo e scadenza (8.5), permessi granulari per
  persona e quote di proprietà con effetti fiscali (8.4).
- **Risparmio per i figli** (8.6): proiezione a 18 anni, percorso di rischio automatico (glide path),
  contributi di parenti tramite link regalo, regole dei tutori (due firme, visibilità a 14 anni,
  passaggio a 18 anni).

Nota terminologica importante: nell'app un **"conto" non è un conto bancario**, è un *contenitore logico di
patrimonio* che aggrega posizioni su più piattaforme (il conto "Personale" ha `detail: 'Fineco · Binance ·
Illimity'`). Questo ha conseguenze forti su permessi come "versare" e "prelevare" (vedi lacune).

Sorgenti principali:

- `src/app/core/data/household-store.ts` — persone, conti, conto attivo, totale famiglia, toggle "nascondi importi"
- `src/app/core/models/finance.ts` — tipi `Person`, `Account`, `AccountKind`
- `src/app/features/accounts/data/accounts.mock.ts` — dati e tipi di 8.1–8.6
- `src/app/features/accounts/pages/*` — le sei pagine
- `src/app/features/home/pages/home-page/*`, `src/app/features/home/components/account-cards/account-cards.ts`,
  `src/app/features/home/data/home.mock.ts` — uso in Home 2.1
- Collegamenti esterni all'area: `src/app/features/onboarding/data/auth-session.ts` (profili 1.6/1.7),
  `src/app/features/settings/pages/security-page/*` (1.8 "Nascondi importi"), `src/app/features/goals/data/*`
  (obiettivo "Giappone 2027" condiviso).

## Stato condiviso: `HouseholdStore`

| Campo | Tipo | Valore mock | Usato da |
|---|---|---|---|
| `me` | `Person` | Papà, "Proprietario" | Home (saluto), 1.6 (profilo predefinito) |
| `people` | `Person[]` | Papà, Mamma ("Co-titolare"), Ethan ("Figlio · 6 anni"), Carol ("Figlia") | 8.2 ("Di chi è"), 1.6 |
| `accounts` | `Account[]` | personale 12.480, cointestato 8.210, ethan 3.150, mamma 6.000, carol 1.240, prova 0 | 2.1, 8.1, 8.2, 8.4, 8.5, 8.6, 1.6 |
| `activeAccountId` | `string` | `'personale'` | 2.1 (chip), 8.1 (radio) |
| `activeAccount` | computed | primo match o `accounts[0]` | 2.1, 8.1 |
| `familyTotal` | `signal(29840)` | **costante**, non calcolata | 2.1, 8.1, 8.2 |
| `hideAmounts` | `signal(false)` | — | 2.1, 8.2, 1.8 |

Azioni: `switchTo(id)` imposta il conto attivo; `toggleHideAmounts()` inverte la maschera degli importi.

Il campo `Account.owners: string[]` è l'unica relazione persona–conto del modello: non distingue proprietario,
co-titolare, tutore, beneficiario o lettore. Per i conti figlio `owners` contiene il *figlio* (`['ethan']`),
mentre il tutore compare solo come testo (`detail: 'Sei tutore'`).

## Schermate

### 2.1 Home (solo la parte conti/famiglia) — `/home`

- **A cosa serve**: punto d'ingresso; mostra il conto attivo e dà accesso a cambio conto e vista famiglia.
- **Cosa mostra**
  - Chip in alto a sinistra con avatar e nome di `activeAccount()` e freccia a tendina.
  - Icona occhio per nascondere gli importi (`hideAmounts`).
  - Saluto `Buongiorno|Buon pomeriggio|Buonasera, ${me().name}` (fasce orarie 5–13, 13–18, resto).
  - Sezione "I tuoi conti" con azione testuale `Famiglia € 29.840` (mascherata con `maskAmount`) e la fila di
    card `mu-account-cards`: solo tre conti, definiti da `HOME_ACCOUNT_CARDS` (personale, cointestato, ethan).
    La card attiva è evidenziata (sfondo primary container, avatar pieno, larghezza fissa 130px).
  - Hero patrimonio, piano, allocazione: leggono `PortfolioStore`, **non** il conto attivo.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Chip conto | `/accounts/switch` (8.1) |
| Icona occhio | `household.toggleHideAmounts()`; maschera hero, piano, card conti e "Famiglia €" |
| "Famiglia € 29.840" | `/family` (8.2) |
| Card Personale | `/accounts/switch` (apre il selettore, **non** attiva il conto) |
| Card Cointestato | `/accounts/switch` (idem) |
| Card Conto Ethan | `/accounts/child/ethan` (8.6) |

- **Logica e regole**
  - `account-cards.ts`: `value = maskAmount(formatEuro(a.value), hidden)`; `tone = active ? 'primary' : a.tone`.
  - `maskAmount` sostituisce ogni numero con `••••` (`home/components/mask.ts`).
  - Cambiare conto attivo cambia solo chip e card evidenziata: l'hero continua a mostrare 12.480,35 di
    `PortfolioStore` (unico portafoglio mock).

### 8.1 Cambia conto — `/accounts/switch`

- **A cosa serve**: scegliere il conto su cui lavora l'app, oppure passare alla vista famiglia.
- **Cosa mostra**: un bottom sheet sopra una copia attenuata e inerte della Home (`inert`, `aria-hidden`).
  - Card "Vista famiglia · Tutti i conti insieme" con `familyTotal` (29.840).
  - Gruppo **I MIEI CONTI** (`personale`, `prova`) con saldo visibile.
  - Gruppo **CONDIVISI** (`cointestato`, `ethan`) senza saldo (`showValue: false`).
  - Ogni riga è un radio (`role="radio"`, `aria-checked`); visual da `SWITCHER_VISUALS`.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Riga conto | `household.switchTo(id)` **immediato** (anche senza confermare) |
| Card "Vista famiglia" | chiude lo sheet, poi `/family` |
| "Gestisci" | chiude lo sheet, poi `/family` (stessa destinazione della card) |
| "Cambia conto" | chiude lo sheet, poi `/home` |
| Chiusura sheet (trascinamento, scrim, Esc) | `location.back()` se c'è cronologia, altrimenti `/home` |

- **Logica e regole** (`account-switcher-page.ts`)
  - Navigazione differita: `go(url)` salva `pendingUrl`, chiude lo sheet e naviga solo in `onClosed()`, così lo
    sheet rilascia il blocco dello scroll.
  - Il conto selezionato viene attivato al tap: "Cambia conto" non conferma nulla, si limita a tornare in Home.
    Chiudere lo sheet dopo aver toccato una riga **non annulla** la selezione.
  - Lo sfondo finto mostra `activeAccount().value` ma con valori fissi (avanzamento 63, mese +312, piano 94%) e
    titolo "Ciao, Marco".
  - Gli importi **non** rispettano `hideAmounts` (saldi e totale famiglia sempre visibili).
  - I conti `mamma` e `carol` non compaiono nel selettore pur essendo nello store.

### 8.2 Patrimonio famiglia — `/family`

- **A cosa serve**: vista aggregata di tutti i conti visibili all'utente, ripartizione per persona e obiettivi condivisi.
- **Cosa mostra**
  - Hero scuro: donut per conto con al centro `rows().length` "conti" (5); caption fissa "4 conti · 3 persone";
    totale `familyTotal`; badge "▲ € 1.920 · +6,9%" da inizio anno (costanti in `FAMILY_HERO`).
  - Lista **Conti** (`FAMILY_ROWS`): Papà/Personale, Cointestato (Papà e Mamma), Mamma (Personale · sola lettura),
    Conto Ethan (Tutore: tu), Conto Carol (Figlia); per ognuno importo e quota percentuale sul totale.
  - Card **Di chi è**: barra impilata e legenda con il patrimonio attribuito a ogni persona; etichetta fissa
    "cointestato 50/50".
  - **Obiettivi condivisi**: tre anelli (Giappone 2027, Università Ethan, Anticipo casa).
  - Callout privacy (testo citato in Scopo).
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Occhio | `toggleHideAmounts()` (stesso stato di Home e 1.8) |
| Menu ⋮ → "Nuovo conto" | `/accounts/new` (8.3) |
| Menu ⋮ → "Cambia conto" | `/accounts/switch` (8.1) |
| Riga Papà | `switchTo('personale')` + `/home` |
| Riga Cointestato | `/accounts/cointestato/members` (8.4), **non** il conto stesso |
| Riga Mamma | nessuna (riga non cliccabile) |
| Riga Conto Ethan / Carol | `/accounts/child/ethan` / `/accounts/child/carol` (8.6) |
| Anello Giappone 2027 | `/goals/giappone-2027` (6.3) |
| Anelli Università Ethan, Anticipo casa | nessuna (non esistono nello store obiettivi) |

- **Logica e regole** (`family-page.ts`)
  - `share = value / familyTotal * 100` per riga. Con `familyTotal = 29.840` fisso e somma dei conti in lista
    pari a **31.080**, le quote sommano **104,2%** (41,8 + 27,5 + 20,1 + 10,6 + 4,2). Il 29.840 corrisponde al
    totale *senza* Carol: Carol è stata aggiunta dopo senza aggiornare totale e caption.
  - "Di chi è": per ogni conto non sandbox con valore > 0, `value / owners.length` a ciascun owner. Risultato:
    Papà 16.585 (12.480 + 4.105), Mamma 10.105 (6.000 + 4.105), Ethan 3.150, Carol 1.240. Ignora le quote
    configurabili in 8.4.
  - Obiettivi: se `goalId` è nello `GoalsStore`, `pct = round(goalProgress(goal))` (Giappone: 1.860 / 3.000 = 62%);
    altrimenti percentuale fissa (18%, 41%).
  - Maschera: `money()` restituisce `€ •••` (tre punti; Home ne usa quattro).

### 8.3 Nuovo conto (passo 1 di 2) — `/accounts/new`

- **A cosa serve**: creare un conto scegliendo per chi è e dandogli un nome.
- **Cosa mostra**: indicatore "Passo 1 di 2" (50%), titolo "Per chi è questo conto?", radio card connesse
  (`ACCOUNT_TYPES`), campo "Nome del conto" (default "Casa e viaggi"), CTA che cambia con il tipo.

| Tipo (`AccountType`) | Descrizione | CTA | Destinazione |
|---|---|---|---|
| `personal` | Solo per me | Crea conto | `/home` |
| `joint` (default) | Cointestato, "con il partner, quote e permessi" | Continua · invita Mamma | `/accounts/cointestato/invite` |
| `child` | Per un figlio, "passa a lui a 18 anni" | Continua · dati del figlio | `/accounts/child/ethan` |
| `readonly` | Condiviso in lettura, "per commercialista o familiari" | Continua · invita | `/accounts/cointestato/invite` |
| `sandbox` | Conto di prova, "simula senza soldi veri" | Crea conto di prova | `/home` |

- **Azioni**: indietro → `/family`; CTA → destinazione del tipo, bloccata solo se il nome è vuoto
  (errore "Dai un nome al conto").
- **Logica e regole** (`new-account-page.ts`): nessun conto viene creato; il nome non viene usato; il passo 2
  non esiste (le destinazioni puntano a schermate di conti già esistenti).

### 8.4 Membri e permessi — `/accounts/:id/members` (esempio `cointestato`)

- **A cosa serve**: vedere chi ha accesso a un conto, gestire gli inviti, i permessi di un membro e le quote.
- **Cosa mostra**
  - Titolo = nome del conto dallo store, sottotitolo "N persone".
  - Card membri: Papà (tu) Proprietario 50%, Mamma Co-titolare 50%, Commercialista Sola lettura "fino al 30 giu"
    (avatar non pieno = esterno).
  - Banner "Invito in attesa · mamma@email.it · scade tra 5 giorni".
  - "Cosa può fare Mamma": sei switch.

| Permesso | Nota | Default |
|---|---|---|
| Vedere il saldo | — | on |
| Versare e comprare | — | on |
| Vendere e prelevare | "Oltre € 500 serve la tua conferma" | on |
| Usare l'agente AI | "Le proposte arrivano a entrambi" | on |
| Modificare target e piano | — | off |
| Vedere i tuoi conti personali | — | off |

  - Card "Quote e tasse": barra impilata 50/50; "Modifica" apre uno slider 0–100 a passi di 5 sulla quota del
    primo titolare (il secondo prende il resto).
  - Bottone "Chiudi o dividi il conto".
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | `/family` (fisso, anche se si arriva da 8.6) |
| Icona persona+ | `/accounts/:id/invite` (8.5) |
| "Annulla" sull'invito | nasconde il banner (stato locale) |
| Switch permesso | aggiorna lo stato locale (`linkedSignal`), non persistito |
| "Modifica" / "Fatto" quote | mostra/nasconde lo slider; valore locale |
| "Chiudi o dividi il conto" | **no-op** |

- **Logica e regole** (`members-page.ts`)
  - `ACCOUNT_MEMBERS` contiene solo `cointestato`: per qualunque altro `:id` la pagina mostra i membri del
    cointestato con il titolo dell'altro conto (es. `/accounts/ethan/members` → "Conto Ethan" con Papà, Mamma,
    Commercialista e quote 50/50).
  - Quote: `shares = [first, 100 - first]`; il modello supporta **solo due titolari**.
  - I permessi sono mostrati per un solo soggetto (`subjectName: 'Mamma'`); non si possono vedere/modificare i
    permessi del commercialista.

### 8.5 Invita persona — `/accounts/:id/invite` (esempio `cointestato`)

- **A cosa serve**: invitare una persona a un conto via email, con ruolo e scadenza dell'accesso.
- **Cosa mostra**: illustrazione; titolo "Chi vuoi invitare nel {nome conto}?"; campo email (precompilato
  `mamma@email.it`, icona contatti); ruoli in tile; scadenza come button group; callout
  "{Nome} riceverà un'email e dovrà confermare la sua identità prima di accedere".

| Ruolo (`InviteRole`) | Descrizione |
|---|---|
| `co-owner` (default) | Co-titolare: stessi poteri, quote condivise |
| `depositor` | Può versare: aggiunge soldi, non preleva |
| `readonly` | Sola lettura: vede saldi e report |
| `tutor` | Tutore: gestisce per un minore |

Scadenza (`InviteExpiry`): `never` (Mai, default), `30d` (30 giorni), `fiscal` (Anno fiscale).

- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | cronologia (fallback `/home`) |
| Icona contatti | reimposta `mamma@email.it` (finto selettore contatti) |
| "Invia invito" | se email valida → `/accounts/:id/members`; nessun invito creato |

- **Logica e regole** (`invite-page.ts`)
  - Validazione email `^[^\s@]+@[^\s@]+\.[^\s@]+$`; bottone disabilitato se non valida.
  - Nome invitato derivato dalla parte locale dell'email: primo token prima di `.`, `_` o `-`, con iniziale
    maiuscola ("mario.rossi@…" → "Mario").
  - Ruolo e scadenza vengono scelti ma non usati. Tutti i ruoli sono proposti per qualunque tipo di conto
    (si può invitare un "Tutore" nel cointestato).

### 8.6 Conto figlio — `/accounts/child/:id` (esempi `ethan`, `carol`)

- **A cosa serve**: seguire il risparmio di un figlio minore fino alla maggiore età, gestito dai tutori.
- **Cosa mostra**
  - Hero verde: età nel badge a fiore, saldo (dallo store), "▲ € 410 quest'anno", "6 anni · 12 alla maggiore età".
  - Card obiettivo: anello 18%, "A 18 anni · ott 2038", € 25.000, "Stima € 27.900 con PAC € 100/mese", grafico
    a linee con due serie.
  - Card "Percorso di rischio · automatico": una barra per anno fino ai 18 con quota azionaria/obbligazionaria
    (`equityPath`, Ethan da 85% a 28% azionario; Carol da 90% a 33%).
  - "Chi ha contribuito quest'anno": Tu e Mamma (PAC mensile € 1.200), Nonna Carla (regalo € 300), Zio Marco
    (tramite link regalo € 150).
  - Card "Link regalo · Parenti e amici versano senza app" con "Condividi".
  - "Regole dei tutori": Due firme per i prelievi; {Nome} vede il conto da 14 anni; Passaggio automatico a 18
    anni (avviso ai tutori 3 mesi prima). Ogni riga apre un bottom sheet con il dettaglio.
- **Azioni**

| Elemento | Effetto / destinazione |
|---|---|
| Indietro | `/family` |
| Menu ⋮ → "Tutori e permessi" | `/accounts/cointestato/members` (**conto sbagliato**) |
| Menu ⋮ → "Vista famiglia" | `/family` |
| "Condividi" (link regalo) | il bottone diventa "Copiato" con spunta; nessun link generato né copiato |
| Riga regola | apre il bottom sheet; "Ho capito" lo chiude |

- **Logica e regole** (`child-account-page.ts`, `CHILD_ACCOUNTS`)
  - Saldo dallo store (`accounts[id].value`); tutto il resto (età, obiettivo, proiezione, contributi, regole) è
    statico nel mock. `id` sconosciuto → fallback su Ethan.
  - Serie del grafico: `projection.base` (fine 27.900) è etichettata "Stima con PAC"; `projection.estimate`
    (fine 26.739, tratteggiata) è etichettata "Obiettivo", ma l'obiettivo è 25.000 (nomi dei campi invertiti
    rispetto al significato, e la linea "obiettivo" non è l'obiettivo).
  - Scala Y: `min = base[0]`, `max = hi + (hi - lo) / 64 * 4` per posizionare il punto finale come nel mockup.
  - Legenda glide path: `Azionario globale ${equityPath[0]}%`, `Obbligazioni ${100 - equityPath[0]}%`.

## Flusso dell'area

```mermaid
flowchart TD
  H["2.1 Home"] -->|"chip conto"| S["8.1 Cambia conto"]
  H -->|"card Personale / Cointestato"| S
  H -->|"card Conto Ethan"| C["8.6 Conto figlio"]
  H -->|"Famiglia €"| F["8.2 Patrimonio famiglia"]
  S -->|"riga: attiva conto"| S
  S -->|"Cambia conto"| H
  S -->|"Vista famiglia / Gestisci"| F
  F -->|"riga Papà (attiva personale)"| H
  F -->|"riga Cointestato"| M["8.4 Membri e permessi"]
  F -->|"riga Ethan / Carol"| C
  F -->|"menu: Nuovo conto"| N["8.3 Nuovo conto"]
  F -->|"menu: Cambia conto"| S
  F -->|"anello Giappone 2027"| G["6.3 Dettaglio obiettivo"]
  N -->|"Cointestato / In lettura"| I["8.5 Invita persona"]
  N -->|"Per un figlio"| C
  N -->|"Solo per me / Prova"| H
  M -->|"persona+"| I
  I -->|"Invia invito"| M
  C -->|"menu: Tutori e permessi"| M
  C -->|"menu: Vista famiglia"| F
  P["1.6 Chi usa l'app"] -->|"Aggiungi persona"| I
```

## Modello dati

### Modello attuale nel frontend (mock)

```ts
// core/models/finance.ts
interface Person { id: string; name: string; initials: string; tone: Tone; role: string /* testo libero */ }
type AccountKind = 'personal' | 'joint' | 'child' | 'sandbox';
interface Account {
  id: string; name: string; initials: string; kind: AccountKind;
  value: number;      // saldo, euro
  caption: string;    // "solo tu", "tu e Mamma", "6 anni · PAC"
  detail: string;     // "Fineco · Binance · Illimity", "Sei tutore"
  owners: string[];   // Person.id; unica relazione persona-conto
  tone: Tone;
}
// accounts.mock.ts (solo UI)
type AccountType = AccountKind | 'readonly';            // 8.3
type InviteRole = 'co-owner' | 'depositor' | 'readonly' | 'tutor'; // 8.5
type InviteExpiry = 'never' | '30d' | 'fiscal';         // 8.5
interface Permission { id: string; headline: string; enabled: boolean }  // 8.4
interface AccountMembers { members: Member[]; invite?: { email; expires }; permissions; shares: { name; pct }[] }
interface ChildAccount { age; yearDelta; goal: { target; pct }; projection; equityPath: number[];
  contributors: { name; detail; amount }[]; rules: { headline; detail }[] }
```

Ruoli, permessi, quote, inviti, tutori e regole esistono solo come testo o stato locale delle pagine.

### Modello proposto per il backend

Gerarchia: **Household (tenant) → Person → Account**, con le relazioni persona–conto espresse da
**grant** (accesso), **share** (proprietà) e **guardianship** (tutela), tutte separate tra loro.

```mermaid
erDiagram
  HOUSEHOLD ||--o{ HOUSEHOLD_MEMBER : "ha"
  USER ||--o{ HOUSEHOLD_MEMBER : "è"
  HOUSEHOLD ||--o{ PERSON : "contiene"
  USER |o--o| PERSON : "login di"
  HOUSEHOLD ||--o{ ACCOUNT : "contiene"
  ACCOUNT ||--o{ ACCOUNT_GRANT : "accesso"
  PERSON ||--o{ ACCOUNT_GRANT : "riceve"
  ACCOUNT ||--o{ OWNERSHIP_SHARE : "quote"
  PERSON ||--o{ OWNERSHIP_SHARE : "detiene"
  ACCOUNT ||--o{ GUARDIANSHIP : "tutela"
  PERSON ||--o{ GUARDIANSHIP : "tutore"
  ACCOUNT ||--o{ INVITATION : "inviti"
  ACCOUNT ||--o{ APPROVAL_REQUEST : "doppia firma"
  APPROVAL_REQUEST ||--o{ APPROVAL_DECISION : "decisioni"
  ACCOUNT ||--o{ GIFT_LINK : "link regalo"
  GIFT_LINK ||--o{ GIFT_CONTRIBUTION : "versamenti"
  ACCOUNT ||--o{ GOAL : "obiettivi"
  ACCOUNT ||--o{ AUDIT_EVENT : "storico"
```

```ts
// Identità e tenant
interface User {               // credenziali; una per persona adulta con login
  id: uuid; email: string; emailVerifiedAt?: timestamptz;
  kycLevel: 'none' | 'email' | 'identity_verified';   // "dovrà confermare la sua identità"
  createdAt: timestamptz;
}
interface Household { id: uuid; name: string; createdBy: uuid /* User */; createdAt: timestamptz }
interface HouseholdMember {     // appartenenza al tenant; un User può stare in più household
  householdId: uuid; userId: uuid; personId: uuid;
  householdRole: 'admin' | 'member' | 'external';      // external = commercialista, consulente
  joinedAt: timestamptz;
}
interface Person {              // anche senza login (figli minori)
  id: uuid; householdId: uuid; userId?: uuid;
  displayName: string; initials: string; color: string;
  birthDate?: date;             // obbligatoria per i minori: età, 14 e 18 anni derivati
  kind: 'adult' | 'minor';
}

// Conti
interface Account {
  id: uuid; householdId: uuid; name: string;
  kind: 'personal' | 'joint' | 'child' | 'sandbox';    // 'readonly' NON è un tipo: è un grant viewer
  status: 'active' | 'closing' | 'closed' | 'transferred';
  isSimulated: boolean;          // true per sandbox: nessun ordine reale, esclusa dai totali
  baseCurrency: 'EUR';
  beneficiaryPersonId?: uuid;    // solo child
  createdBy: uuid; createdAt: timestamptz;
}
interface ChildAccountPolicy {   // 1:1 con Account child; regole dei tutori configurabili
  accountId: uuid;
  withdrawApprovals: number;     // 2 = "due firme"
  beneficiaryViewAge: number;    // 14
  transferAge: number;           // 18
  transferNoticeDays: number;    // 90 = "avviso 3 mesi prima"
  glidePathId: uuid;             // percorso di rischio automatico
  targetAmount?: numeric; monthlyContribution?: numeric;
}
interface OwnershipShare {       // quote di proprietà, rilevanti per le tasse
  accountId: uuid; personId: uuid;
  shareBp: int;                  // punti base; somma per conto = 10000
  validFrom: date; validTo?: date;  // storicizzato: le tasse si calcolano per periodo
}
interface Guardianship { accountId: uuid; guardianPersonId: uuid; since: date; until?: date }

// Accesso
type Role = 'owner' | 'co_owner' | 'depositor' | 'viewer' | 'guardian' | 'beneficiary';
interface AccountGrant {
  id: uuid; accountId: uuid; personId: uuid; role: Role;
  overrides: Partial<Record<Permission, boolean>>;     // gli switch di 8.4
  approvalThresholdCents?: bigint;                     // "Oltre € 500 serve la tua conferma"
  expiresAt?: timestamptz;                             // "fino al 30 giu"
  status: 'active' | 'suspended' | 'revoked' | 'expired';
  grantedBy: uuid; createdAt: timestamptz; revokedAt?: timestamptz;
}
interface Invitation {
  id: uuid; householdId: uuid; accountId: uuid;
  email: string /* normalizzata */; role: Role; overrides; shareBp?: int;
  accessExpiresAt?: timestamptz;    // scadenza dell'accesso concesso (Mai / 30 giorni / Anno fiscale)
  inviteExpiresAt: timestamptz;     // scadenza del link d'invito ("scade tra 5 giorni")
  tokenHash: bytea; requiredKyc: 'email' | 'identity_verified';
  status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
  invitedBy: uuid; acceptedByUserId?: uuid; createdAt: timestamptz;
}

// Doppia firma e conferme
interface ApprovalRequest {
  id: uuid; accountId: uuid;
  action: 'withdraw' | 'sell' | 'share_change' | 'role_change' | 'close' | 'split' | 'plan_change';
  payload: jsonb; amountCents?: bigint;
  requestedBy: uuid; requiredApprovers: uuid[]; minApprovals: int;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'executed';
  expiresAt: timestamptz; createdAt: timestamptz;
}
interface ApprovalDecision { requestId: uuid; personId: uuid; decision: 'approve' | 'reject'; decidedAt: timestamptz; strongAuth: boolean }

// Link regalo
interface GiftLink {
  id: uuid; accountId: uuid; tokenHash: bytea; createdBy: uuid;
  status: 'active' | 'revoked' | 'expired'; expiresAt: timestamptz;
  maxPerContributionCents: bigint; maxTotalCents?: bigint; message?: string;
}
interface GiftContribution {
  id: uuid; giftLinkId: uuid; payerName: string; payerEmail: string; amountCents: bigint;
  occasion?: string;               // "Regalo di compleanno"
  pspPaymentId: string; status: 'pending' | 'settled' | 'refunded' | 'blocked';
  amlCheck: 'ok' | 'review' | 'blocked'; createdAt: timestamptz;
}

interface AuditEvent { id: uuid; householdId: uuid; accountId?: uuid; actorPersonId?: uuid; actorKind: 'person' | 'agent' | 'system';
  action: string; before?: jsonb; after?: jsonb; at: timestamptz }

// Preferenze per utente (non per household)
interface UserPreferences { userId: uuid; activeAccountId?: uuid; hideAmounts: boolean }
```

### Persistente, calcolato, configurazione

| Dato | Natura | Formula / note |
|---|---|---|
| Household, Person, Account, Grant, Share, Guardianship, Invitation, GiftLink, ApprovalRequest | persistente | — |
| Saldo conto (`value`) | calcolato | somma valori di mercato delle posizioni del conto (area Posizioni), escluse se `isSimulated` dai totali reali |
| Totale famiglia | calcolato **per chi guarda** | `Σ value(a)` per `a` con `can(viewer, view_balance, a)` e `!a.isSimulated` |
| Quota sul totale (8.2) | calcolato | `value(a) / totaleFamiglia * 100` (deve sommare 100) |
| Di chi è (8.2) | calcolato | `Σ value(a) * shareBp(a, p) / 10000` sui conti visibili; per i conti figlio la quota va al beneficiario |
| Delta da inizio anno | calcolato | `totale(oggi) - totale(1 gen) - versamenti netti` (va definito se include i versamenti) |
| Età, "vede da 14", "passa a 18" | calcolato | da `Person.birthDate` e `ChildAccountPolicy` |
| Obiettivo figlio % | calcolato | `value / targetAmount * 100` |
| Proiezione a 18 anni | calcolato | `FV = V0·(1+r)^n + PAC·12·((1+r)^n − 1)/r` con `r` dal glide path |
| Glide path | configurazione | tabella età → % azionario |
| Conto attivo, nascondi importi | preferenza utente | per utente/dispositivo, non per household |

## Modello di autorizzazione proposto (RBAC + ABAC)

### Principi

1. **Tenant isolation**: ogni riga di dominio ha `household_id`; nessuna query senza filtro di tenant.
2. **Default deny per conto**: appartenere alla famiglia non dà accesso a nessun conto. L'accesso nasce solo da
   un `AccountGrant` attivo (traduce "ognuno vede solo i conti a cui è stato invitato").
3. **RBAC per i default, ABAC per le condizioni**: il ruolo dà un insieme di permessi; override per grant (gli
   switch di 8.4) e attributi di contesto (importo, scadenza, età, KYC, tipo conto, simulazione) decidono il caso
   concreto.
4. **Proprietà ≠ accesso**: `OwnershipShare` serve a fisco e attribuzione patrimoniale; non concede permessi.
   Un commercialista ha accesso senza quota; un figlio ha quota (100%) senza accesso fino a 14 anni.
5. **Tre esiti, non due**: `Allow`, `Deny`, `RequiresApproval { approvers, min }` (soglia € 500, due firme).

### Permessi atomici

| Permesso | Significato | UI che lo usa |
|---|---|---|
| `account.view` | vedere che il conto esiste, nome e membri | 8.1, 8.2 |
| `balance.view` | saldo, posizioni, andamento | 2.1, 8.2, "Vedere il saldo" |
| `reports.view` / `reports.export` | report, estratti, dati fiscali | sola lettura, commercialista |
| `funds.deposit` | versare | "Versare e comprare", ruolo "Può versare" |
| `orders.buy` | acquisti | "Versare e comprare" |
| `orders.sell` | vendite | "Vendere e prelevare" |
| `funds.withdraw` | prelievi | "Vendere e prelevare", "Due firme" |
| `agent.use` | chiedere/eseguire proposte dell'agente sul conto | "Usare l'agente AI" |
| `agent.approve` | approvare proposte dell'agente | "Le proposte arrivano a entrambi" |
| `plan.edit` | target, piano, ribilanciamento | "Modificare target e piano" |
| `members.invite` / `members.manage` | inviti, ruoli, override, revoca | 8.4, 8.5 |
| `shares.edit` | modificare le quote | "Quote e tasse" |
| `account.close_split` | chiudere o dividere | "Chiudi o dividi il conto" |
| `gift_link.manage` | creare/revocare link regalo | 8.6 |
| `goals.view` / `goals.edit` | obiettivi del conto | obiettivi condivisi |

"Vedere i tuoi conti personali" (switch di 8.4) **non è un permesso del cointestato**: è la concessione di un
grant `viewer` sui conti personali del proprietario. In 8.4 deve diventare una scorciatoia che crea/revoca quei
grant, non un flag sul conto cointestato.

### Ruoli e permessi predefiniti

| Permesso | owner | co_owner | depositor | viewer | guardian | beneficiary (14–17) |
|---|---|---|---|---|---|---|
| account.view | si | si | si | si | si | si |
| balance.view | si | si | opz. | si | si | si |
| reports.view / export | si | si | no | si | si | view |
| funds.deposit | si | si | si | no | si | no |
| orders.buy | si | si | no | no | si (vincolato al glide path) | no |
| orders.sell | si | si (soglia) | no | no | approvazione | no |
| funds.withdraw | si | si (soglia) | no | no | approvazione (2 tutori) | no |
| agent.use | si | si | no | no | si | no |
| agent.approve | si | si | no | no | si | no |
| plan.edit | si | opz. | no | no | si | no |
| members.invite / manage | si | si (consenso reciproco) | no | no | si (solo viewer) | no |
| shares.edit | approvazione di tutti i titolari | idem | no | no | no | no |
| account.close_split | approvazione di tutti i titolari | idem | no | no | approvazione 2 tutori | no |
| gift_link.manage | si (solo child) | — | no | no | si | no |

Note:

- `owner` e `co_owner` differiscono solo per chi ha creato il conto; legalmente sono co-titolari. Restringere un
  co-titolare (switch di 8.4) deve richiedere il suo consenso, altrimenti contraddice "Stessi poteri" di 8.5.
- `depositor` ha senso solo se l'app muove davvero denaro (vedi lacune).
- `viewer` deve avere `expiresAt` consigliato (commercialista: fine campagna dichiarativa).

### Condizioni ABAC

```text
allow(subject, action, account, ctx) =
     subject.household_id == account.household_id
  && grant := active_grant(subject.person_id, account.id)
  && grant.status == 'active' && (grant.expires_at is null || now() < grant.expires_at)
  && effective(grant.role, grant.overrides).contains(action)
  && kyc_ok(subject.user, action)            // azioni dispositive: identity_verified
  && !(account.is_simulated && action.moves_real_money)   // sandbox: solo ordini simulati
  && account.status in ('active')             // closing/transferred: sola lettura
  && guardian_rules(account, subject, action) // vedi sotto
  && beneficiary_rules(account, subject, ctx) // età >= beneficiaryViewAge per vedere

requires_approval(...) se:
  - action in (funds.withdraw, orders.sell) && ctx.amount > grant.approval_threshold
        → approvatori = altri owner/co_owner, min 1          ("oltre € 500 serve la tua conferma")
  - account.kind == 'child' && action in (funds.withdraw, account.close_split)
        → approvatori = tutti i guardian attivi, min = policy.withdraw_approvals   ("due firme")
  - action in (shares.edit, account.close_split, role_change di un co_owner)
        → approvatori = tutti i titolari con quota > 0
  - actor_kind == 'agent' → l'azione eredita i permessi della persona per cui agisce
        e, se dispositiva, va sempre in ApprovalRequest verso chi ha agent.approve
```

Regole dei tutori:

- Un `guardian` può operare solo **dentro** il conto figlio (versamenti, acquisti coerenti con il glide path);
  i prelievi verso conti dei tutori richiedono tutte le firme e una causale (spese nell'interesse del minore).
- A `beneficiaryViewAge` (14) un job crea un grant `beneficiary` in sola lettura, solo se il figlio ha un `User`
  con identità verificata.
- A `transferAge` (18) un job apre la transizione: notifica ai tutori a `T − transferNoticeDays`, al compimento
  `status = 'transferred'`, il beneficiario diventa `owner` con quota 100% **dopo** il suo KYC e accettazione,
  i grant `guardian` vengono revocati, i link regalo disattivati. Senza KYC il conto resta congelato in sola lettura.

### Implementazione in Rust (Axum + SeaORM + PostgreSQL)

- **Extractor `AuthContext`**: da JWT/sessione ricava `user_id`, `household_id` attivo, `person_id`, `kyc_level`,
  `strong_auth_at`. Il cambio di household (un commercialista può servire più famiglie) emette un nuovo token.
- **Modulo `authz`** puro e testabile:
  `fn decide(ctx: &AuthContext, action: Action, account: &AccountFacts, grant: Option<&GrantFacts>, env: &Env) -> Decision`
  con `Decision::{Allow, Deny(reason), RequiresApproval { approvers, min }}`. Tabella ruoli→permessi come
  costante Rust (o tabella `role_permissions` se deve essere configurabile). In alternativa si può adottare un
  motore di policy dichiarativo (es. Cedar), ma la logica qui è abbastanza contenuta da stare in codice.
- **Scoping delle letture**: ogni repository riceve `AuthContext` e filtra con
  `JOIN account_grants g ON g.account_id = a.id AND g.person_id = $person AND g.status = 'active' AND (g.expires_at IS NULL OR g.expires_at > now())`.
  I totali di famiglia si calcolano lato server **solo** sui conti così filtrati.
- **Difesa in profondità**: Row Level Security PostgreSQL su `household_id` e su `account_id ∈ visible_accounts(current_person)`,
  impostando `app.person_id` / `app.household_id` per transazione (`SET LOCAL`).
- **Azioni sensibili** (prelievi, quote, ruoli, chiusura): richiedono strong auth recente (PIN/biometria/2FA,
  coerente con 1.7) e vanno sempre in `audit_events`.
- **Scadenze**: job periodico che porta `expired` grant, inviti e link regalo scaduti; la verifica a runtime
  controlla comunque `expires_at` (il job è solo pulizia).

## API backend necessarie

Tutte sotto `/api/v1`, autenticate; `{hid}` = household, `{aid}` = account. "Chi" indica il permesso richiesto.

### Household e persone

| Metodo e path | Request / Response | Chi |
|---|---|---|
| `GET /me` | → user, persone collegate, households, preferenze | autenticato |
| `PATCH /me/preferences` | `{ activeAccountId?, hideAmounts? }` | autenticato |
| `GET /households/{hid}` | → household, persone visibili | membro |
| `POST /households/{hid}/people` | `{ displayName, birthDate, kind: 'minor' }` → Person | admin |
| `GET /households/{hid}/overview` | → `{ total, ytdDelta, ytdPct, accounts: [{id, name, kind, value, sharePct, roleOfViewer}], byPerson: [{personId, value}], sharedGoals: [...] }` calcolato sui conti visibili (8.2, 2.1 "Famiglia €") | membro |

### Conti

| Metodo e path | Request / Response | Chi |
|---|---|---|
| `GET /households/{hid}/accounts` | → conti con grant attivo, raggruppati `mine` / `shared` (8.1), `value` omesso se manca `balance.view` | membro |
| `POST /households/{hid}/accounts` | `{ name, kind, beneficiaryPersonId?, childPolicy?, initialShares? }` → Account (8.3); per `joint`/`child` restituisce anche il passo successivo (inviti) | adulto con KYC |
| `GET /accounts/{aid}` | → dettaglio + `myPermissions[]` (la UI nasconde le azioni non permesse) | `account.view` |
| `PATCH /accounts/{aid}` | `{ name }` | owner/co_owner |
| `POST /accounts/{aid}/close` · `POST /accounts/{aid}/split` | → `ApprovalRequest` | `account.close_split` |
| `GET /accounts/{aid}/child` | → età, obiettivo, proiezione, glide path, contributi, regole (8.6) | `balance.view` |
| `PUT /accounts/{aid}/child-policy` | `ChildAccountPolicy` parziale | guardian (con approvazione degli altri tutori) |

### Membri, permessi, quote

| Metodo e path | Request / Response | Chi |
|---|---|---|
| `GET /accounts/{aid}/members` | → grant (persona, ruolo, scadenza, override, quota), inviti pendenti (8.4) | `account.view` |
| `PATCH /accounts/{aid}/grants/{gid}` | `{ overrides?, approvalThresholdCents?, expiresAt? }`; su co_owner → ApprovalRequest | `members.manage` |
| `DELETE /accounts/{aid}/grants/{gid}` | revoca; un titolare con quota non si revoca, si fa split | `members.manage` |
| `GET /accounts/{aid}/shares` · `PUT /accounts/{aid}/shares` | `{ shares: [{personId, shareBp}], validFrom }` (somma 10000) → ApprovalRequest | `shares.edit` |

### Inviti

| Metodo e path | Request / Response | Chi |
|---|---|---|
| `POST /accounts/{aid}/invitations` | `{ email, role, overrides?, shareBp?, accessExpiry: 'never' \| '30d' \| 'fiscal' \| date }` → Invitation (8.5); valida ruolo vs tipo conto; invia email | `members.invite` |
| `DELETE /accounts/{aid}/invitations/{iid}` | revoca ("Annulla" in 8.4) | `members.invite` |
| `POST /accounts/{aid}/invitations/{iid}/resend` | rigenera token, nuova scadenza | `members.invite` |
| `GET /invitations/{token}` | pubblico, → anteprima minima (chi invita, nome conto, ruolo), senza importi | chiunque col token |
| `POST /invitations/{token}/accept` | richiede login + KYC del livello richiesto, email dell'utente = email invitata | invitato |
| `POST /invitations/{token}/decline` | — | invitato |

### Approvazioni (doppia firma, conferma oltre soglia)

| Metodo e path | Request / Response | Chi |
|---|---|---|
| `GET /me/approvals?status=pending` | → richieste in cui sono approvatore | autenticato |
| `POST /approvals/{rid}/decision` | `{ decision, strongAuthProof }` | approvatore designato |

### Link regalo

| Metodo e path | Request / Response | Chi |
|---|---|---|
| `POST /accounts/{aid}/gift-links` | `{ expiresAt?, maxPerContributionCents, maxTotalCents?, message? }` → `{ url }` | `gift_link.manage` |
| `DELETE /accounts/{aid}/gift-links/{lid}` | revoca | `gift_link.manage` |
| `GET /gift/{token}` | pubblico: nome di battesimo del figlio, messaggio; **nessun saldo** | chiunque |
| `POST /gift/{token}/payments` | `{ payerName, payerEmail, amountCents, occasion }` → sessione di pagamento PSP | chiunque (rate limit, captcha) |
| `POST /webhooks/psp` | conferma pagamento → `GiftContribution.settled` + movimento sul conto | PSP firmato |

### Job ed eventi asincroni

- `expire-access` (ogni ora): scadenza grant, inviti, link regalo; notifica all'owner "accesso del commercialista scaduto".
- `child-milestones` (giornaliero): a 14 anni grant beneficiary; a 18 meno 90 giorni avviso tutori; a 18 anni
  avvio transizione (vedi regole tutori).
- `approval-expiry`: richieste non decise entro N giorni → `expired`, notifica al richiedente.
- Eventi di dominio per notifiche e agente: `invitation.sent|accepted|expired`, `grant.changed`,
  `shares.changed`, `approval.requested|decided`, `gift.received`, `account.transferred`.
- Ricalcolo `overview` della famiglia dopo ogni sync delle piattaforme (area Posizioni).

## Incoerenze, lacune e domande aperte

### Numeri che non tornano

- **8.2 / 8.1 / 2.1 — totale famiglia sbagliato**: `familyTotal` è una costante 29.840, ma i cinque conti in lista
  sommano 31.080 (manca Carol). Le quote in 8.2 sommano 104,2%. Proposta: totale sempre calcolato lato server
  sui conti visibili.
- **8.2 — conteggi incoerenti**: caption "4 conti · 3 persone", donut "5 conti", store con 4 persone e 6 conti
  (sandbox inclusa). Proposta: derivare entrambi dai dati, escludendo la sandbox.
- **8.2 "Di chi è" ignora le quote**: divide ogni conto in parti uguali (`value / owners.length`) e l'etichetta
  "cointestato 50/50" è fissa; se in 8.4 la quota diventa 70/30 la vista famiglia non cambia. Proposta: usare
  `OwnershipShare`.
- **8.6 — obiettivo 18% non coerente col saldo**: 3.150 / 25.000 = 12,6%, non 18% (Carol invece torna:
  1.240 / 25.000 ≈ 5%). Lo stesso 18% fisso compare in 8.2 "Università Ethan".
- **8.6 — "▲ € 410 quest'anno" vs contributi di € 1.650** (1.200 + 300 + 150): non è chiaro se 410 sia
  rendimento, variazione netta o altro. Va definito.
- **8.6 — rendimenti impliciti diversi**: per arrivare a 27.900 con 3.150 iniziali e 100 €/mese in 12 anni serve
  circa 6,6% annuo; per Carol (1.240 + 60 €/mese per 15 anni → 24.300) serve circa 8,3% annuo, con un glide path
  che scende verso il 30% azionario. Ipotesi di rendimento non dichiarate e non omogenee: rischio di comunicazione
  ingannevole (le proiezioni devono esplicitare ipotesi e scenari).
- **8.6 — grafico con serie scambiate**: la serie tratteggiata etichettata "Obiettivo" finisce a 26.739 mentre
  l'obiettivo è 25.000; i campi `base`/`estimate` hanno nomi invertiti rispetto al loro uso.
- **2.1 — conto attivo senza effetto**: cambiando conto, hero, piano e allocazione restano quelli di
  `PortfolioStore` (12.480,35 del Personale). Il backend deve rendere ogni dato di portafoglio funzione di `accountId`.

### Flussi rotti, no-op e destinazioni sbagliate

- **8.6 menu "Tutori e permessi" → `/accounts/cointestato/members`**: porta ai membri del cointestato.
- **8.4 per id diversi da `cointestato`** mostra i membri del cointestato col titolo dell'altro conto.
- **8.3 "Passo 1 di 2"** senza passo 2: nessun conto viene creato, il nome è ignorato, "Per un figlio" apre il
  conto di Ethan già esistente, "Continua · invita Mamma" è testo fisso.
- **8.5 "Invia invito"** non crea l'invito; ruolo e scadenza ignorati; il selettore contatti reimposta sempre
  `mamma@email.it`.
- **8.4 "Chiudi o dividi il conto"** no-op; switch, quote e "Annulla" invito non persistiti.
- **8.6 "Condividi" link regalo** cambia solo l'etichetta in "Copiato": niente link, niente clipboard, niente share sheet.
- **2.1 card Personale/Cointestato** aprono il selettore invece di attivare il conto (doppio passaggio); la card
  Ethan apre 8.6 senza attivare il conto: comportamento diverso per card simili.
- **8.1 selezione immediata**: toccare una riga attiva il conto anche se poi si chiude lo sheet; "Cambia conto"
  non conferma niente. Decidere: selezione con conferma, oppure selezione immediata senza bottone.
- **8.1 conti mancanti**: `mamma` (sola lettura) e `carol` non compaiono; in 8.2 invece sì.
- **8.2 riga Mamma non cliccabile**: un conto in sola lettura dovrebbe comunque essere consultabile (in lettura).
  La riga Cointestato apre i membri anziché il conto.
- **8.2 obiettivi "Università Ethan" e "Anticipo casa"** non esistono nello store obiettivi e non sono cliccabili.
- **1.6 "Aggiungi persona" → `/accounts/cointestato/invite`**: aggiungere un profilo sul dispositivo viene
  confuso con l'invito a un conto specifico.

### Concetti ambigui

- **Cosa è un "conto"**: aggregato di piattaforme esterne (Fineco, Binance, Illimity) o conto custodito
  dall'app? Permessi come "Versare", "Prelevare", "Due firme per i prelievi" e il link regalo presuppongono che
  l'app muova denaro. Se è un aggregatore (lettura via open banking e API broker), quei permessi vanno ridefiniti
  come *autorizzazioni a proporre/eseguire ordini tramite le piattaforme collegate* o rimossi. Domanda aperta
  bloccante per il backend.
- **Cointestato logico vs legale**: un conto "cointestato" in app composto da conti esterni intestati a una sola
  persona non è un cointestato legale; le quote in app non cambiano chi è il titolare presso il broker né chi
  paga le imposte. Chiarire se le quote sono solo per la vista o hanno valore fiscale.
- **`readonly` in 8.3 è un tipo di conto?** No: è un modo di condividere un conto esistente (grant `viewer`).
  Va tolto da 8.3 o trasformato in "Condividi un conto esistente".
- **Co-titolare "stessi poteri" (8.5) vs switch limitabili dall'owner (8.4)**: contraddizione. Proposta:
  co-titolari simmetrici; le limitazioni richiedono consenso; per accessi limitati usare `depositor`/`viewer`.
- **"Vedere i tuoi conti personali" (8.4)** è sul conto sbagliato: è una condivisione dei conti personali, non un
  permesso del cointestato. Inoltre Papà vede il personale di Mamma in sola lettura mentre Mamma non vede quello
  di Papà: asimmetria possibile ma da rendere esplicita e reversibile da chi condivide.
- **Invito pendente per Mamma (8.4)** mentre Mamma risulta già co-titolare al 50%: o è membro o è invitata.
- **Scadenza "Anno fiscale"** in Italia coincide con l'anno solare; il commercialista "fino al 30 giu" suggerisce
  piuttosto la scadenza della dichiarazione. Definire date concrete (es. "fino al 30 settembre") o selettore data.
- **Soglia € 500** fissa nel testo: deve essere configurabile, e va chiarito se è per singola operazione o cumulata
  (aggirabile con più prelievi da 499 €).
- **"Le proposte arrivano a entrambi"**: serve una regola su chi approva (uno qualsiasi o tutti) e su cosa succede
  se i co-titolari decidono in modo opposto.
- **Totale famiglia per chi guarda**: Papà vede 5 conti, Mamma vedrebbe un insieme diverso; "Famiglia €" non è
  un numero unico della famiglia. La UI dovrebbe dire "i conti che vedi".
- **Quote con più di due titolari**: la UI (slider) e il mock supportano solo due persone.
- **Identità**: mockup "Ciao, Marco" e avatar "M" sul Personale; app "Papà" e iniziale "P". Il saluto in Home usa
  `me().name` = "Papà". Serve un `displayName` reale distinto dal ruolo familiare.
- **Conto figlio**: `owners: ['ethan']` mentre i tutori stanno solo nel testo; `Person.role` è testo libero
  ("Figlio · 6 anni") anziché data di nascita. Carol non ha età nello store ma 3 anni in 8.6.

### Privacy e sicurezza

- **"Nascondi importi" non rispettato ovunque**: 8.1 (saldi e totale famiglia) e 8.6 (saldo, contributi,
  obiettivo) mostrano sempre gli importi; maschera diversa tra Home (`••••`) e Famiglia (`•••`); l'icona occhio ha
  semantica opposta tra Home (mostra l'azione) e Famiglia (mostra lo stato). La preferenza va per utente/dispositivo.
- **Profili su dispositivo condiviso (1.6/1.7)**: più persone sullo stesso telefono con PIN per profilo. Ogni
  profilo deve avere una sessione/token separato lato server; il PIN locale non può sostituire l'autenticazione.
- **Commercialista ed esterni**: devono vedere solo i conti concessi, mai la vista famiglia aggregata né gli altri
  membri oltre al necessario; accesso a scadenza con revoca immediata e log degli accessi.
- **Inviti**: token monouso con hash in DB, scadenza breve, legato all'email; accettazione solo da utente con quella
  email verificata; anteprima pubblica senza importi; rate limit sull'invio (evitare spam e enumerazione).
- **Verifica identità** ("dovrà confermare la sua identità"): flusso assente. Per co-titolari e tutori serve KYC
  completo; per i lettori almeno email verificata e 2FA.
- **Agente AI**: deve agire con i permessi della persona per cui opera, mai con permessi propri; ogni azione
  dispositiva in un conto condiviso passa da `ApprovalRequest`.

### Rischi regolamentari

- **Minori**: in Italia i beni del minore sono amministrati da entrambi i genitori (responsabilità genitoriale);
  gli atti di straordinaria amministrazione possono richiedere l'autorizzazione del giudice tutelare. "Tutore" ha
  un significato giuridico specifico (diverso dal genitore); "due firme" è un buon default ma non sostituisce le
  autorizzazioni di legge. Va previsto un caso "genitore unico/affidatario" e la revoca di un tutore (separazioni).
- **Passaggio automatico a 18 anni**: il trasferimento richiede consenso, identificazione e onboarding del neo
  maggiorenne; non può essere completamente automatico.
- **Visibilità a 14 anni**: coincide con l'età del consenso digitale in Italia, ma richiede un account del minore
  e un'informativa adatta.
- **Link regalo**: incassare denaro da terzi "senza app" è un servizio di pagamento (PSD2, istituto di pagamento
  o PSP terzo) con obblighi antiriciclaggio (identificazione del pagatore, limiti, segnalazioni). Proposta: PSP
  esterno, importi massimi per versamento e per anno, nome ed email del pagatore obbligatori, link revocabile e a
  scadenza, nessun dato del minore oltre al nome di battesimo nella pagina pubblica.
- **Quote e tasse**: se le quote hanno effetto fiscale, la modifica deve essere consensuale, storicizzata e
  documentata; il backend non deve permettere modifiche unilaterali o retroattive.
- **Conti di prova**: devono essere marcati come simulati in ogni schermata, report ed esportazione, esclusi da
  totali e da qualunque esecuzione reale (anche da parte dell'agente).
