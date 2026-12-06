# Flussi utente end-to-end

I percorsi principali che attraversano più aree. Per il dettaglio di ogni schermata vedi le schede in [features/](features/).
Dove il frontend oggi simula un passaggio (mock), è indicato.

## J1 · Primo avvio

```mermaid
flowchart LR
  A["1.1 Benvenuto"] -->|Inizia| B["1.2 Il tuo piano<br/>incolla la lista"]
  B -->|Continua| C["1.3 Collega<br/>piattaforme"]
  C -->|Continua| D["1.4 Accedi<br/>email + password"]
  D --> E["1.5 2FA"]
  E --> F["1.6 Chi usa l'app"]
  F --> G["1.7 PIN"]
  G --> H["2.1 Home"]
  A -->|Ripristina da backup| D
```

1. L'utente incolla la propria lista in testo libero ("FTSE All-World 440 € 44%…"): l'app la trasforma in un piano
   di 12 voci raggruppate in 6 categorie (parser locale, `onboarding-plan.ts`).
2. Sceglie come collegare le piattaforme: API sola lettura (Kraken), open banking PSD2 (Revolut), import CSV/screenshot
   (Trade Republic).
3. Crea/accede al profilo con password principale da cui si deriva la chiave di cifratura (zero-knowledge), poi 2FA.
4. Sceglie il profilo sul dispositivo e imposta/inserisce il PIN.

**Ordine discutibile**: il piano e i collegamenti vengono prima dell'account. Senza account non c'è dove salvarli; o si
tengono in locale fino al login, o l'account va creato prima. Manca anche una schermata "Crea account" distinta da "Accedi".

## J2 · Apertura quotidiana

`1.6 Profili → 1.7 PIN → 2.1 Home`. Con un solo profilo sul dispositivo si può saltare 1.6. Il PIN sblocca la chiave
locale; il backend non lo vede mai. Dopo N tentativi errati i dati locali si cancellano (1.9).

## J3 · Controllo del mattino (il cuore del prodotto)

```mermaid
sequenceDiagram
  participant S as Scheduler
  participant A as Agente
  participant U as Utente
  S->>A: sveglia pianificata 07:00
  A->>A: legge 12 fonti, filtra per impatto sul portafoglio
  A-->>U: notifica "Report del mattino pronto"
  U->>U: 2.1 Home, card report
  U->>U: 7.5 Report del mattino
  alt serve un'azione
    U->>U: "Cosa fare" (es. aggiorna Trade Republic) → 3.1
  else vuole capire
    U->>U: "Chiedi approfondimento" → 7.2 Chat
  end
  U->>A: feedback pollice su/giù (memoria)
```

## J4 · Ciclo del mese

```mermaid
flowchart TB
  H["2.1 Home<br/>card Piano di dicembre"] -->|Apri il piano| M["4.4 Piano mensile"]
  M -->|spunta voci fatte| M
  M --> R["4.6 Ribilancia<br/>dove mettere 1.000 €"]
  R -->|Segna tutto come eseguito| M
  H --> AL["2.2 Allocazione<br/>categoria fuori target"]
  AL -->|Aggiungi al piano| M
  AG["Agente: crypto sopra target"] -->|Applica pausa| M
```

1. A inizio mese il piano attivo genera le voci (budget, risparmio, investimenti) con importi.
2. L'utente fa i bonifici/acquisti sulle sue piattaforme (fuori dall'app) e spunta le voci; il progresso e la timeline
   dei 12 mesi si aggiornano.
3. Se una categoria è fuori tolleranza, l'app (o l'agente) suggerisce di riequilibrare con i versamenti
   ("solo acquisti") o anche con vendite.
4. A fine mese l'aderenza viene ricalcolata e il mese entra nella timeline (fatto / saltato).

## J5 · Cambiare strategia

```mermaid
sequenceDiagram
  participant P as Papà
  participant App
  participant M as Mamma
  P->>App: 4.1 Duplica come bozza / Nuovo piano
  P->>App: 4.2 Bozza v4: allocazione e importi
  P->>App: 4.3 Confronta v3 → v4, Approva con PIN
  App-->>M: notifica: approvazione richiesta (conto cointestato)
  M->>App: approva
  App->>App: v4 attivo dal 1 gennaio, v3 in storico
```

I target per categoria si possono anche modificare direttamente in 4.5 (con tolleranza). Va chiarito se 4.5 crea
una nuova versione del piano (e quindi passa da approvazione) o modifica quella attiva.

## J6 · Portare dentro gli investimenti

| Via | Percorso | Cosa succede |
|---|---|---|
| API sola lettura | 3.1 → 3.2 → collega | Sync periodico di saldi e storico |
| Open banking PSD2 | 3.1 → 3.2 → consenso banca | Consenso 180 giorni da rinnovare (3.1 "Rinnova") |
| Import screenshot/CSV con AI | 3.1 → 3.7 | Righe riconosciute con confidenza; quelle incerte vanno corrette; si salvano N posizioni |
| Manuale | 3.3 / 2.1 "+" → 3.5 cerca strumento → 3.6 | Acquisto/vendita/PAC/regalo con calcolo tasse e commissioni |

## J7 · Un obiettivo

`6.1 → 6.2 Nuovo obiettivo` (icona, nome, importo, data, fonti, accantonamento mensile → l'app calcola quando ci arrivi)
`→ 6.1 → 6.3 Dettaglio` (proiezione, scenari, "Aggiungi soldi"). Gli obiettivi condivisi compaiono in 8.2 Famiglia.
L'accantonamento mensile dovrebbe diventare una voce del piano mensile (oggi i due mondi non sono collegati nel codice).

## J8 · Insegnare qualcosa all'agente

`7.1 → 7.11 Nuova automazione`: l'utente scrive "Se esce una notizia importante su un ETF che ho…", l'agente la traduce in
QUANDO / FA / AVVISA, l'utente la prova (7.4 esecuzione di test) e la attiva. Le automazioni attive compaiono in 7.1 e le
sveglie risultanti in 7.10. Le preferenze apprese (dal feedback e dalla chat) finiscono in 7.12 Memoria.

## J9 · Aprire un conto cointestato

`8.2 Famiglia → 8.3 Nuovo conto (Cointestato) → 8.5 Invita (email, ruolo, scadenza) → 8.4 Membri e permessi`.
L'invitata riceve un'email, conferma la propria identità e accede al conto con i permessi scelti (vedere, versare,
vendere, usare l'agente, modificare target…). Quote di proprietà modificabili (50/50).

## J10 · Conto di un figlio

`8.2 → 8.6 Conto Ethan`: proiezione a 18 anni, percorso di rischio che si riduce nel tempo, contributi di parenti via
link regalo, regole dei tutori (due firme per i prelievi, il figlio vede il conto da 14 anni, passaggio automatico a 18).

## J11 · Telefono rubato

`1.8 → 1.9 → "Telefono rubato? Disconnetti tutto"`: revoca tutte le sessioni/dispositivi tranne quello corrente.
Serve però anche il caso inverso: farlo **da un altro dispositivo o dal web**, perché il telefono rubato è proprio quello
che non si ha in mano. Oggi il flusso esiste solo dentro l'app sul telefono.

## J12 · Cambiare conto attivo

`2.1 chip "Personale" → 8.1 bottom sheet → scelta conto → 2.1` con dati del conto scelto. "Vista famiglia" porta a 8.2.
Nel frontend il cambio aggiorna `HouseholdStore.activeAccountId`, ma i dati del portafoglio in Home restano quelli del
conto Personale (mock unico): il backend dovrà rendere tutto **scoped al conto attivo**.
