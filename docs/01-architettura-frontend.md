# Architettura del frontend

## Stack

- **Angular 22** (standalone, zoneless, signals; style guide 2025: `home-page.ts` / `HomePage`).
- **SCSS** con design token Material 3 Expressive come CSS custom properties (`src/styles.scss`).
- Nessuna libreria UI o di grafici: componenti e grafici SVG scritti a mano.
- Font: Roboto Flex; icone: Material Symbols Rounded (Google Fonts).
- Locale `it-IT`; formattazione numeri italiana custom (`€ 12.480`, `37,1%`, `−2,4 pt` con U+2212).
- **Nessun backend**: tutti i dati sono mock tipizzati tenuti in signal/servizi.

## Avvio

```bash
npm install
npm start            # http://localhost:4200
npm run build        # build di produzione in dist/money-you
```

Pagine utili in sviluppo: `/screens` (indice delle 57 schermate), `/ui` (catalogo dei componenti condivisi).

## Struttura

```
src/
├── styles.scss                     token (colori, forme, spaziature, motion) + classi tipografiche
└── app/
    ├── app.ts / app.html           shell: cornice telefono (max 430px) + barra di navigazione
    ├── app.routes.ts               route generate da SCREENS
    ├── core/
    │   ├── navigation/screens.ts   registro delle 57 schermate (codice mockup, path, nav, tab, lazy load)
    │   ├── navigation/screen-index indice /screens
    │   ├── models/finance.ts       tipi condivisi (Account, Person, AssetCategory…)
    │   └── data/                   store condivisi: HouseholdStore, PortfolioStore
    ├── shared/
    │   ├── ui/                     ~40 componenti layout e controlli (mu-card, mu-list, mu-button…)
    │   ├── charts/                 16 grafici/progressi SVG (mu-donut-chart, mu-line-chart…)
    │   ├── format/                 funzioni e pipe euro / pct / pts / num
    │   ├── docs/                   documentazione API dei componenti (layout, controls, charts)
    │   └── showcase/               catalogo vivo /ui
    └── features/<area>/
        ├── pages/<nome>-page/      una cartella per schermata (ts + html + scss)
        ├── components/             componenti locali dell'area
        └── data/                   mock tipizzati, logica di calcolo, store locali
```

Aree: `onboarding`, `settings`, `home`, `insights`, `markets`, `positions`, `plans`, `budget`, `goals`, `agent`, `accounts`.

## Routing e shell

- `SCREENS` (`core/navigation/screens.ts`) è la fonte unica: per ogni schermata ha codice mockup, titolo, path,
  `nav` (mostra la barra in basso), `tab` attiva, e `load()` lazy.
- `app.routes.ts` genera una route per schermata con `data: { code, nav, tab }`; `''` → `/home`, `**` → `/home`.
- La shell legge `data.nav/tab` della route attiva e mostra `mu-navigation-bar` (Home, Posizioni, Agente, Obiettivi).
- Router con `withComponentInputBinding()` (i parametri `:id` arrivano come `input()`), view transitions,
  scroll in cima a ogni navigazione.
- Su schermi larghi l'app è una colonna da telefono centrata.

## Stato e dati mock

| Store | Scope | Contenuto | Usato da |
|---|---|---|---|
| `HouseholdStore` | root | persone, conti, conto attivo, totale famiglia, `hideAmounts` | Home, 1.6, 1.8, 8.x |
| `PortfolioStore` | root | categorie con attuale/target, totale, storico, `outOfTarget` | Home, 2.2, 4.x |
| `GoalsStore` | root | obiettivi, `add`, `addMoney`, `remove` | 6.x, 8.2 |
| `DeviceLock` | root | PIN del dispositivo (hash PBKDF2 in `localStorage`, D8), blocco automatico, difese locali | 1.7, 1.8, 1.9 |
| `DeviceProfiles` | root | persone che hanno fatto accesso su questo dispositivo (per il cambio profilo) | 1.4–1.7 |

Gli altri dati sono costanti in `features/<area>/data/*.mock.ts`, con funzioni di calcolo pure accanto
(es. `simulate()` del simulatore costi, `planGoal()` degli obiettivi, ammortamento del prestito, parser del piano incollato).
Lo stato locale delle schermate (filtri, toggle, form) è in `signal()`/`computed()` dentro la pagina e si azzera
cambiando pagina. Questo è il punto in cui il backend andrà innestato: ogni `*.mock.ts` corrisponde a uno o più endpoint
(vedi le sezioni "API backend necessarie" nelle schede di area).

## Libreria condivisa (sintesi)

- **Layout e superfici**: `mu-top-app-bar`, `mu-page`, `mu-bottom-actions`, `mu-section-header`, `mu-card`, `mu-media`,
  `mu-callout`, `mu-list` / `mu-list-item` / `mu-list-icon`, `mu-shape` (forme espressive M3), `mu-avatar`, `mu-badge`,
  `mu-stat-tile` / `mu-stat-grid`, `mu-amount`, `mu-key-value`, `mu-divider`, `mu-scroll-row`, `mu-tabs`, `mu-bottom-sheet`.
- **Controlli**: `mu-button`, `mu-icon-button`, `mu-split-button`, `mu-menu`, `mu-select`, `mu-fab`, `mu-chip` / `mu-chip-set`,
  `mu-button-group`, `mu-switch`, `mu-checkbox`, `mu-radio*`, `mu-text-field`, `mu-search-bar`, `mu-prompt-field`,
  `mu-slider`, `mu-code-input`, `mu-pin-pad` / `mu-pin-dots`, `mu-icon-picker`, `mu-feedback`.
- **Grafici**: `mu-donut-chart`, `mu-progress-ring`, `mu-progress-bar` (anche ondulata), `mu-segmented-progress`,
  `mu-line-chart`, `mu-sparkline`, `mu-bar-chart`, `mu-waterfall-chart`, `mu-gauge`, `mu-stacked-bar`, `mu-legend`,
  `mu-bar-list`, `mu-heatmap`, `mu-heat-tiles`, `mu-dot-timeline`, `mu-funnel`.

API complete in `src/app/shared/docs/{layout,controls,charts}.md`.

## Limiti noti del frontend

- Lo stato non persiste (ricaricare la pagina riporta i mock iniziali).
- Nessuna guardia di autenticazione: tutte le route sono raggiungibili direttamente.
- Alcune schermate non hanno un punto di ingresso nella navigazione (vedi [02-mappa-navigazione.md](02-mappa-navigazione.md)).
- Diversi numeri dei mockup non sono coerenti tra loro; dove possibile le pagine li calcolano, altrove li riportano
  tal quali (elenco in [05-revisione-coerenza.md](05-revisione-coerenza.md)).
- La barra di stato finta del telefono (9:41) dei mockup non è riprodotta: è chrome del dispositivo.
