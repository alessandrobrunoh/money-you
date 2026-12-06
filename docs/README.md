# Documentazione di Money You

Documentazione del prodotto ricavata dal frontend (57 schermate dai mockup Material 3) e base per il backend.

## Da leggere in ordine

1. [00-panoramica.md](00-panoramica.md) — cos'è, per chi, concetti e glossario.
2. [01-architettura-frontend.md](01-architettura-frontend.md) — come è fatto il frontend Angular.
3. [02-mappa-navigazione.md](02-mappa-navigazione.md) — come ci si muove davvero tra le schermate (dal codice) e cosa manca.
4. [03-flussi-utente.md](03-flussi-utente.md) — i percorsi end-to-end (primo avvio, mattino, mese, piano, famiglia…).
5. [04-modello-dominio.md](04-modello-dominio.md) — entità unificate e decisioni per il backend.
6. [05-revisione-coerenza.md](05-revisione-coerenza.md) — **ha senso?** contraddizioni, lacune, numeri, rischi, decisioni.
7. [06-architettura-backend.md](06-architettura-backend.md) — backend Rust (Axum, SeaORM, PostgreSQL).

## Schede per area

| Area | Schermate | Scheda |
|---|---|---|
| Onboarding, accesso, sicurezza | 1.1–1.10 | [features/01-onboarding-accesso-sicurezza.md](features/01-onboarding-accesso-sicurezza.md) |
| Home, analisi, mercati | 2.1–2.6 | [features/02-home-analisi-mercati.md](features/02-home-analisi-mercati.md) |
| Collegamenti e posizioni | 3.1–3.7 | [features/03-collegamenti-posizioni.md](features/03-collegamenti-posizioni.md) |
| Piani | 4.1–4.6 | [features/04-piani.md](features/04-piani.md) |
| Budget, costi, tasse | 5.1–5.6 | [features/05-budget-costi-tasse.md](features/05-budget-costi-tasse.md) |
| Obiettivi | 6.1–6.3 | [features/06-obiettivi.md](features/06-obiettivi.md) |
| Agente AI | 7.1–7.13 | [features/07-agente.md](features/07-agente.md) |
| Conti e famiglia | 8.1–8.6 | [features/08-conti-famiglia.md](features/08-conti-famiglia.md) |

Ogni scheda ha: scopo, schermate (cosa mostra, azioni, logica), flusso, modello dati, API backend necessarie,
incoerenze e domande aperte.

## Altre risorse

- Mockup originali: `material-you.pdf` / `material-you.html` (radice del repository, non versionati).
- Componenti condivisi del frontend: `src/app/shared/docs/` e la pagina `/ui` dell'app.
- Indice delle schermate nell'app: `/screens`.
