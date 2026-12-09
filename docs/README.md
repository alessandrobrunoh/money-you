# Documentazione di Money You

Documentazione del prodotto: PWA Angular (57 schermate dai mockup Material 3 più 4 schermate di accesso) collegata
al backend Rust/Axum, con le decisioni di dominio e il deploy.

## Da leggere in ordine

1. [00-panoramica.md](00-panoramica.md) — cos'è, per chi, concetti e glossario.
2. [01-architettura-frontend.md](01-architettura-frontend.md) — come è fatto il frontend Angular: flusso dei dati verso
   l'API, sessione, guardie, store, errori e strong auth, PWA, limiti noti.
3. [02-mappa-navigazione.md](02-mappa-navigazione.md) — come ci si muove davvero tra le schermate (dal codice), guardie e cosa manca.
4. [03-flussi-utente.md](03-flussi-utente.md) — i percorsi end-to-end (registrazione, accesso, mattino, mese, piano, famiglia…).
5. [04-modello-dominio.md](04-modello-dominio.md) — entità unificate e decisioni per il backend.
6. [05-revisione-coerenza.md](05-revisione-coerenza.md) — **ha senso?** contraddizioni, lacune, numeri, rischi: cosa ha risolto il backend e cosa resta.
7. [06-architettura-backend.md](06-architettura-backend.md) — backend Rust (Axum, SeaORM, PostgreSQL): endpoint, auth, job, dati demo.
8. [07-deploy.md](07-deploy.md) — immagini Docker, stack Compose, variabili d'ambiente, CI e checklist di produzione.

## Schede per area

| Area | Schermate | Scheda |
|---|---|---|
| Onboarding, accesso, sicurezza | 1.1–1.10, 1.4a–1.4d | [features/01-onboarding-accesso-sicurezza.md](features/01-onboarding-accesso-sicurezza.md) |
| Home e analisi (Mercati rimosso) | 2.1–2.4, 2.7 | [features/02-home-analisi-mercati.md](features/02-home-analisi-mercati.md) |
| Collegamenti e posizioni | 3.1–3.7 | [features/03-collegamenti-posizioni.md](features/03-collegamenti-posizioni.md) |
| Piani | 4.1–4.6 | [features/04-piani.md](features/04-piani.md) |
| Budget, costi, tasse | 5.1–5.6 | [features/05-budget-costi-tasse.md](features/05-budget-costi-tasse.md) |
| Obiettivi | 6.1–6.3 | [features/06-obiettivi.md](features/06-obiettivi.md) |
| Agente AI | 7.1–7.13 | [features/07-agente.md](features/07-agente.md) |
| Conti e famiglia | 8.1–8.6 | [features/08-conti-famiglia.md](features/08-conti-famiglia.md) |

Ogni scheda ha: scopo, schermate (cosa mostra, endpoint chiamati, permessi, azioni, logica), flusso, modello dati,
API usate e mancanti, fallback lato client rimasti, incoerenze (risolte e aperte) e domande aperte.

## Altre risorse

- Mockup originali: `material-you.pdf` / `material-you.html` (radice del repository, non versionati).
- Componenti condivisi del frontend: `src/app/shared/docs/` e la pagina `/ui` dell'app.
- Indice delle schermate nell'app: `/screens`.
