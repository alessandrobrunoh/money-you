# Mappa di navigazione

Questa mappa è ricavata **dal codice** (link `routerLink`/`router.navigate` di ogni pagina e dei componenti e mock che
importa), non dai mockup. Mostra come l'utente può davvero muoversi oggi e dove mancano punti di ingresso.

## Barra di navigazione

Quattro tab sempre visibili sulle schermate "di primo livello":

| Tab | Route | Schermate che la mostrano attiva |
|---|---|---|
| Home | `/home` | 2.1–2.5, 4.4, 5.1, 5.2, 5.4, 5.5, 8.2, 8.6 |
| Posizioni | `/positions` | 3.3 |
| Agente | `/agent` | 7.1, 7.3, 7.7, 7.9 |
| Obiettivi | `/goals` | 6.1, 4.1 |

Le altre schermate (dettagli, form, wizard) nascondono la barra e hanno una freccia indietro o una X.

## Grafo per area

```mermaid
flowchart TB
  subgraph S1["1 · Accesso"]
    W["1.1 Benvenuto"] --> PS["1.2 Il tuo piano"] --> CO["1.3 Collega"] --> LG["1.4 Accedi"]
    W --> LG
    LG --> TF["1.5 2FA"] --> PR["1.6 Profili"] --> PIN["1.7 PIN"]
    LG --> PR
  end
  PIN --> HOME
  subgraph S2["2 · Home e analisi"]
    HOME["2.1 Home"] --> AL["2.2 Allocazione"]
    HOME --> ST["2.3 Statistiche"]
    HOME --> RI["2.4 Rischio"]
    HOME --> MK["2.5 Mercati"] --> MD["2.6 Strumento"]
  end
  HOME --> TX["5.4 Tasse"]
  HOME --> MP["4.4 Piano mensile"]
  HOME --> TG["4.5 Target"]
  HOME --> NP["3.6 Nuova posizione"]
  HOME --> MR["7.5 Report mattino"]
  HOME --> SW["8.1 Cambia conto"]
  HOME --> FA["8.2 Famiglia"]
  AL --> RB["4.6 Ribilancia"]
  AL --> POS["3.3 Posizioni"]
  subgraph S3["3 · Posizioni"]
    POS --> PD["3.4 Dettaglio"] --> NP
    POS --> SE["3.5 Cerca"] --> NP
    CN["3.1 Collegamenti"] --> PP["3.2 Scegli piattaforma"]
    CN --> AI["3.7 Importa con AI"]
  end
  subgraph S4["4 · Piani"]
    PL["4.1 I miei piani"] --> PB["4.2 Bozza"] --> PA["4.3 Approva"]
    PL --> MP
    PL --> TG
    PL --> RB
  end
  PA --> PIN
  subgraph S6["6 · Obiettivi"]
    GO["6.1 Obiettivi"] --> GN["6.2 Nuovo"]
    GO --> GD["6.3 Dettaglio"]
  end
  subgraph S7["7 · Agente"]
    AG["7.1 Agente"] --> CH["7.2 Chat"]
    AG --> AC["7.3 Attività"]
    AG --> RN["7.4 Esecuzione"]
    AG --> MR
    AG --> WR["7.6 Report settimanale"]
    AG --> AR["7.7 Archivio"] --> BR["7.8 Briefing"]
    AG --> AL2["7.10 Sveglie"] --> AU["7.11 Automazione"]
    AG --> ME["7.12 Memoria"]
    MR --> NE["7.9 Notizie"]
    WR --> WI["7.13 Widget"]
  end
  MR --> CN
  FA --> GO
  subgraph S8["8 · Famiglia"]
    SW --> FA
    FA --> NA["8.3 Nuovo conto"] --> IN["8.5 Invita"] --> MB["8.4 Membri"]
    FA --> CHI["8.6 Conto figlio"]
    FA --> MB
  end
```

## Schermate senza punto di ingresso

Raggiungibili solo digitando l'URL (o da `/screens`). È la lacuna di navigazione più importante.

| Schermata | Problema | Proposta |
|---|---|---|
| **1.8 Sicurezza e privacy** | Nessun link. Manca una schermata "Profilo / Impostazioni". | Aggiungere un hub impostazioni (avatar in Home o voce in un menu) che porti a 1.8, 1.9, 1.10, 8.x |
| 1.9 Protezione dispositivo | Solo da 1.8 | Come sopra |
| **1.10 AI e privacy** | Nessun link | Da hub impostazioni e da 7.1 (icona impostazioni dell'agente) |
| **5.1 Budget mensile** | Nessun link | Card "Budget" in Home, oppure da 4.4 (sezione Budget del piano mensile) |
| **5.2 Costi ricorrenti** ↔ 5.3 Prestito | Si linkano solo tra loro | Da 5.1 e da 5.4 |
| **5.5 Costi degli investimenti** ↔ 5.6 Simulatore | Si linkano solo tra loro | Da 5.4 (sezione costi) e da 2.3 ("Dal lordo al netto") |
| 3.1 Collegamenti ↔ 3.2 | Raggiungibili solo da "Aggiorna" nei report 7.5/7.6 | Icona in 3.3 Posizioni ("Gestisci collegamenti") |
| 7.8 Briefing | Solo dalla riga "Speciali" dell'archivio 7.7 | Card in Home o notifica mensile |

## Vicoli ciechi

Schermate da cui si esce solo con "indietro" (nessun link in avanti). Accettabile per dettagli e analisi, ma da valutare:

- 2.3 Statistiche: "Chi ha fatto il rendimento" e "Dal lordo al netto" potrebbero portare a 2.2 e 5.5.
- 5.1 Budget: le categorie non hanno dettaglio; "Modifica" non porta da nessuna parte.
- 7.12 Memoria: nessun collegamento alle previsioni verificate nei report.

## Tab "Obiettivi" che contiene i piani

4.1 "I miei piani" attiva la tab Obiettivi, ma nessun elemento della tab Obiettivi (6.1) porta a 4.1, e 4.4 "Piano mensile"
attiva invece la tab Home. Piani e obiettivi sono concetti diversi: va deciso se i piani sono una sezione della Home
(come suggerisce 2.1 con "Apri il piano") o una quinta tab. Vedi [05-revisione-coerenza.md](05-revisione-coerenza.md).

## Elenco completo dei link uscenti

| Da | Verso |
|---|---|
| 1.1 | 1.2, 1.4 |
| 1.2 | 1.1, 1.3 |
| 1.3 | 1.2, 1.4 |
| 1.4 | 1.3, 1.5, 1.6 |
| 1.5 | 1.4, 1.6 |
| 1.6 | 1.7, 8.5 |
| 1.7 | 1.4, 1.6, 2.1 |
| 1.8 | 1.7, 1.9 |
| 1.9 | 1.4 |
| 1.10 | 7.3 |
| 2.1 | 2.2, 2.3, 2.4, 2.5, 3.6, 4.4, 4.5, 5.4, 7.3, 7.5, 8.1, 8.2, 8.6 |
| 2.2 | 3.3, 4.5, 4.6 |
| 2.4 | 2.2 |
| 2.5 | 2.6, 3.5 |
| 2.6 | 2.5, 3.6 |
| 3.1 | 3.2, 3.7 |
| 3.2 | 3.1, 3.6 |
| 3.3 | 3.4, 3.5, 3.6 |
| 3.4 | 3.3, 3.6 |
| 3.5 | 3.6 |
| 3.6, 3.7 | 3.3 |
| 4.1 | 4.2, 4.3, 4.4, 4.5, 4.6 |
| 4.2 | 3.5, 4.1, 4.3 |
| 4.3 | 1.7, 4.2 |
| 4.4 | 4.1, 4.5, 4.6 |
| 4.5 | 4.1, 7.2 |
| 4.6 | 4.4 |
| 5.3 | 5.2 |
| 5.4 | 7.2 |
| 5.5 | 5.6 |
| 5.6 | 4.4 |
| 6.1 | 6.2, 6.3 |
| 6.2 | 6.1 |
| 6.3 | 6.1, 6.2 |
| 7.1 | 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.10, 7.11, 7.12 |
| 7.2 | 4.6, 7.1, 7.3, 7.12 |
| 7.3 | 7.1 |
| 7.4 | 7.1, 7.9 |
| 7.5 | 3.1, 7.1, 7.2, 7.9, 7.13 |
| 7.6 | 3.1, 7.1, 7.9, 7.13 |
| 7.7 | 7.5, 7.6, 7.8, 7.12 |
| 7.9 | 2.2, 2.6 |
| 7.10 | 7.3, 7.11 |
| 7.11 | 7.1, 7.4 |
| 7.13 | 7.2 |
| 8.1 | 2.1, 8.2 |
| 8.2 | 2.1, 6.1, 6.3, 8.1, 8.3, 8.4, 8.6 |
| 8.3 | 8.5 |
| 8.4 | 8.2 |
| 8.5 | 8.4 |
| 8.6 | 8.2, 8.4 |
