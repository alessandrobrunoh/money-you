# Money You — panoramica del prodotto

## In una frase

Money You è un'app per famiglie che **tiene il patrimonio allineato a un piano di allocazione deciso dall'utente**,
aggregando conti e investimenti da più piattaforme, con un **agente AI** che legge mercati e notizie, propone
correzioni e prepara report — **senza mai poter muovere denaro**.

> Claim dell'onboarding (1.1): *"Il tuo piano, rispettato. Senza fogli Excel."*

## Il problema

Chi investe in modo "fai da te" (ETF, un po' di crypto, conto deposito, PAC) di solito:

- ha i soldi sparsi tra banca, broker, exchange e wallet;
- ha deciso delle percentuali ("44% ETF mondo, 4% crypto…") ma le controlla a mano in un foglio Excel;
- non sa quanto gli costano davvero TER, commissioni, bollo e tasse;
- non ha tempo di seguire notizie e mercati per capire cosa lo riguarda;
- gestisce anche soldi di altri (partner, figli) con regole diverse.

## La risposta di Money You

| Bisogno | Come risponde l'app | Area |
|---|---|---|
| Vedere tutto in un posto | Collegamenti read-only (API, open banking PSD2, import CSV/screenshot con AI) | 3 |
| Sapere se sto seguendo il piano | Allocazione attuale vs target per categoria, **punteggio di aderenza** 0–100 | 2, 4 |
| Decidere cosa comprare ogni mese | **Piano mensile** con voci spuntabili e **ribilanciamento** guidato | 4 |
| Capire costi e tasse | Budget, costi ricorrenti, prestiti, tasse italiane, simulatore a 20 anni | 5 |
| Mettere da parte per qualcosa | **Obiettivi** con fonti di finanziamento e proiezione | 6 |
| Non dover seguire i mercati | **Agente AI**: sveglie, automazioni, report, notizie filtrate, memoria | 7 |
| Gestire la famiglia | Conti personali, cointestati, dei figli; ruoli e permessi; inviti | 8 |
| Fidarsi | Dati sul server cifrati a riposo e in transito, PIN locale per dispositivo, 2FA, conferma con password o codice per le azioni sensibili, nessun accesso ai soldi | 1 |

## Persone

| Persona | Ruolo nell'app | Esempio nei mockup |
|---|---|---|
| **Titolare** | Crea la famiglia, possiede conti, decide piani e target, approva | "Papà" |
| **Co-titolare** | Condivide uno o più conti, co-firma i piani di quei conti | "Mamma" (conto Cointestato) |
| **Minore** | Ha un conto gestito da tutori, nessun accesso finché non cresce | "Ethan, 6 anni", "Carol" |
| **Ospite con ruolo limitato** | Sola lettura, "può versare", commercialista con scadenza | invito 8.5 |
| **Parente donatore** | Versa tramite link regalo, senza app | "Nonna Carla", "Zio Marco" (8.6) |
| **Agente AI** | Attore automatico con permessi espliciti: legge, propone, non esegue | 7.x, 1.10 |

## Concetti chiave (glossario)

| Termine | Significato |
|---|---|
| **Famiglia** (household) | Contenitore di persone e conti. Il patrimonio famiglia è la somma dei conti visibili. |
| **Conto** | Insieme di posizioni con titolari/ruoli. Tipi: personale, cointestato, figlio, prova (simulazione). |
| **Piattaforma** | Banca, broker, exchange, wallet o fondo pensione da cui arrivano i dati. |
| **Collegamento** | Il modo in cui una piattaforma è connessa: API sola lettura, PSD2 con consenso, import manuale/AI. |
| **Strumento** | ETF, azione, crypto, obbligazione, conto deposito… identificato da ISIN/ticker. |
| **Posizione** | Quantità di uno strumento su una piattaforma in un conto, con prezzo medio e valore. |
| **Categoria** | Raggruppamento di allocazione: Liquidità, ETF core, Tematici, Crypto, Trading. |
| **Piano** | Versione (v1, v2…) delle regole di allocazione: target per categoria e voci mensili. Una bozza va approvata. |
| **Target** | Percentuale desiderata di una categoria; la **tolleranza** (es. ±2 pt) definisce quando segnalare. |
| **Scostamento** | Differenza in punti percentuali tra allocazione attuale e target. |
| **Aderenza** | Punteggio 0–100 di quanto il portafoglio e i versamenti rispettano il piano. |
| **Piano mensile** | Le voci del mese (budget, risparmio, investimenti) da spuntare man mano. |
| **Ribilanciamento** | Elenco di acquisti (ed eventualmente vendite) per tornare in target. |
| **Obiettivo** | Somma da raggiungere entro una data, finanziata da una o più fonti. |
| **Sveglia** | Momento in cui l'agente si attiva: pianificata, su evento di mercato, o "da solo". |
| **Automazione** | Regola QUANDO / FA / AVVISA descritta a parole e interpretata dall'agente. |
| **Esecuzione** | Un giro dell'agente: trigger, passi, fonti, conclusione, costo. |
| **Report / Briefing** | Output periodici dell'agente (mattino, settimanale, speciali, briefing mensile). |
| **Memoria** | Preferenze, pattern e previsioni che l'agente ricorda e verifica nel tempo. |
| **Proposta** | Azione suggerita dall'agente (pausa, aggiunta al piano, ribilanciamento…): l'utente la applica o la ignora, e la decisione resta registrata. |
| **Approvazione** | Firma richiesta agli altri titolari di un conto condiviso per un nuovo piano, quote, permessi o chiusura. |
| **Strong auth** | Conferma recente con password o codice dell'app authenticator, chiesta dal server prima delle azioni sensibili. |
| **PIN del dispositivo** | Sblocco locale dell'app su un telefono; non arriva mai al server. |

## Principi di prodotto

Dichiarati nei mockup e adattati alle decisioni v1 ([04-modello-dominio.md](04-modello-dominio.md)):

1. **L'utente decide, l'agente propone.** Nessuna operazione automatica sui soldi; le proposte dell'agente si applicano
   o si ignorano a mano, le modifiche ai target creano una nuova versione del piano, le azioni sensibili chiedono una
   conferma con password o codice TOTP (D8) e i piani dei conti condivisi richiedono la firma di tutti i titolari.
2. **Sola lettura verso le piattaforme.** "Vede i saldi. Non può fare ordini né prelievi." L'app non muove denaro:
   versamenti e acquisti si *registrano* (D2).
3. **Privacy.** I dati vivono sul server, cifrati a riposo e in transito (D1: lo "zero-knowledge" dei mockup non è v1);
   per l'uso offline l'app tiene sul dispositivo una copia in sola lettura delle risposte già viste, cifrata
   (AES-GCM, chiave non estraibile) e cancellata all'uscita. La modalità AI (sul dispositivo / cloud anonimizzato / cloud
   completo) decide quanto si condivide con il fornitore del modello; "ognuno vede solo i conti a cui è invitato"
   (permessi per conto, D7).
4. **Rumore → segnale.** Su ~1.000 articoli letti, l'utente riceve poche notifiche filtrate per impatto sul *suo* portafoglio.
5. **Trasparenza dei costi**, anche quelli dell'AI (budget mensile con limite, costo per esecuzione).

## Com'è fatto

| Parte | Tecnologia | Documento |
|---|---|---|
| App | PWA Angular 22 installabile, una colonna da telefono; ogni schermata legge e scrive sull'API | [01-architettura-frontend.md](01-architettura-frontend.md) |
| API | Rust, Axum, SeaORM, PostgreSQL; calcola totali, aderenza, tasse e ribilanciamento; job in background (sveglie dell'agente, prezzi, piani programmati) | [06-architettura-backend.md](06-architettura-backend.md) |
| Agente | Un provider AI compatibile con OpenAI quando configurato, altrimenti un motore deterministico sul server | [features/07-agente.md](features/07-agente.md) |
| Deploy | Immagini Docker (API e nginx), Compose, CI GitHub Actions | [07-deploy.md](07-deploy.md) |

## Mappa delle aree

```mermaid
flowchart LR
  A["1 · Onboarding e sicurezza"] --> H["2 · Home e analisi"]
  H --> P["3 · Collegamenti e posizioni"]
  H --> PL["4 · Piani"]
  H --> B["5 · Budget, costi, tasse"]
  H --> G["6 · Obiettivi"]
  H --> AG["7 · Agente AI"]
  H --> F["8 · Conti e famiglia"]
  P --> PL
  PL --> G
  AG --> PL
  B --> PL
  F --> G
```

## Documenti collegati

- Mappa di navigazione reale: [02-mappa-navigazione.md](02-mappa-navigazione.md)
- Flussi utente end-to-end: [03-flussi-utente.md](03-flussi-utente.md)
- Modello di dominio: [04-modello-dominio.md](04-modello-dominio.md)
- Revisione di coerenza (ha senso?): [05-revisione-coerenza.md](05-revisione-coerenza.md)
- Architettura del backend: [06-architettura-backend.md](06-architettura-backend.md)
- Deploy e CI: [07-deploy.md](07-deploy.md)
- Schede per area: [features/](features/)
