# Deploy e CI

Come si costruisce, si avvia e si mette in produzione Money You: due immagini Docker (API e web), uno stack Compose
per l'uso locale e una pipeline GitHub Actions. Architettura dell'API: [06-architettura-backend.md](06-architettura-backend.md).

## Topologia

```
browser ──► web (nginx :8080)  ──/api/──►  api (money-you-api :8080)  ──►  postgres (17)
              │                              │
              └─ file statici Angular        └─ migrazioni all'avvio, job in background, email, quotazioni, AI
```

| Immagine | Dockerfile | Contenuto |
|---|---|---|
| API | [`backend/Dockerfile`](../backend/Dockerfile) | Build `rust:1.98-bookworm`, runtime `debian:bookworm-slim` con `money-you-api` e la CLI `migration`, utente non root (uid 10001), porta 8080, healthcheck su `/api/v1/health` |
| Web | [`Dockerfile.web`](../Dockerfile.web) | Build `node:24-alpine` (`npm ci`, `ng build`), runtime `nginxinc/nginx-unprivileged:1.30-alpine` (utente non root uid 101, porta 8080) con `dist/money-you/browser` e la configurazione in [`nginx/`](../nginx) |

Il browser parla solo con nginx: `/api/` viene inoltrato all'API, quindi l'app e l'API hanno la stessa origine e
il CORS non serve. L'healthcheck dell'API (`/api/v1/health`) fa anche un `SELECT 1` sul database.

> Tutte le schermate del frontend chiamano `/api/v1/…` sulla stessa origine, quindi passano dal proxy senza
> configurazione ([01-architettura-frontend.md](01-architettura-frontend.md#flusso-dei-dati)).

## Stack locale

Serve Docker con Compose 2.24 o successivo.

```sh
docker compose up --build          # dalla radice del repository
open http://localhost:8081         # login demo: papa@demo.money-you.app / demo-password
curl http://localhost:8081/api/v1/health
docker compose down                # ferma; con -v cancella anche il volume del database
```

Il primo avvio applica le migrazioni e, con `SEED_DEMO=true`, carica la famiglia demo (utenti in
[06-architettura-backend.md](06-architettura-backend.md#dati-demo)).

Da dove arrivano le impostazioni dell'API nello stack:

1. [`backend/.env.example`](../backend/.env.example): valori predefiniti per lo sviluppo, compreso un `JWT_SECRET`
   **solo per uso locale** e `SEED_DEMO=true`;
2. `backend/.env`, se esiste (non versionato): sovrascrive i valori sopra;
3. `docker-compose.yml` imposta sempre i valori che dipendono dalla topologia: `APP_ADDR=0.0.0.0:8080`,
   `DATABASE_URL` (verso il servizio `postgres`) e `PUBLIC_APP_URL` (default `http://localhost:8081`).

Variabili lette da Compose stesso (dalla shell o da un `.env` nella radice, modello in
[`.env.example`](../.env.example)): `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (default `money_you`),
`PUBLIC_APP_URL`, `WEB_PORT` (default `8081`). Se la password contiene
caratteri speciali (`@`, `:`, `/`…) va codificata per l'URL in `DATABASE_URL`.

PostgreSQL e API non sono pubblicati sull'host: `docker compose exec postgres psql -U money_you` per il database,
`http://localhost:8081/api/…` per l'API. Per lo sviluppo con `cargo run` resta il database di
[`backend/docker-compose.yml`](../backend/docker-compose.yml) sulla porta 5432 (vedi il README del backend).

Le immagini si costruiscono anche da sole:

```sh
docker build -t money-you-api backend
docker build -f Dockerfile.web -t money-you-web .
```

## Produzione: balance.alessandrobrunoh.it

Lo stack di produzione è [`deploy/docker-compose.yml`](../deploy/docker-compose.yml). Usa le immagini pubblicate su
GHCR dalla CI (sotto) e sta dietro un Traefik già presente sul server, collegato alla rete Docker esterna `proxy`, con
entrypoint `websecure` e certificate resolver `le`.

```
Internet ──► Traefik ──Host(balance…) && /api──►  api      ──(rete interna "database")──►  postgres
                     └─Host(balance…)──────────►  web (nginx, solo file statici)
```

Traefik manda `/api` direttamente all'API: così l'ultimo `X-Forwarded-For` che l'API riceve è l'indirizzo del
client aggiunto da Traefik, e il limite sui tentativi di login conta per IP (con nginx in mezzo l'ultimo indirizzo
sarebbe sempre quello di Traefik).

### Primo avvio

```sh
docker network create proxy                       # solo se Traefik non l'ha già creata
cp deploy/.env.example deploy/.env && chmod 600 deploy/.env
#   POSTGRES_PASSWORD: openssl rand -hex 32  (finisce dentro DATABASE_URL: niente @ : / ?)
#   JWT_SECRET:        openssl rand -base64 48
docker compose -f deploy/docker-compose.yml pull
docker compose -f deploy/docker-compose.yml up -d
curl https://balance.alessandrobrunoh.it/api/v1/health
```

Il DNS di `balance.alessandrobrunoh.it` deve puntare al server prima dell'avvio, altrimenti Let's Encrypt non
rilascia il certificato. Per un altro dominio basta `APP_DOMAIN` in `deploy/.env`: cambia le regole di Traefik,
`PUBLIC_APP_URL` e `CORS_ORIGINS`.

Le impostazioni arrivano **solo** dalle variabili `${…}` del compose, lette da `deploy/.env`, da `--env-file` o
dall'ambiente del tool di deploy. Non c'è `env_file`, quindi una variabile in più nella shell non cambia il
comportamento dell'API. `POSTGRES_PASSWORD` e `JWT_SECRET` sono obbligatorie: se mancano, `docker compose` si ferma
subito. Modello con tutti i valori: [`deploy/.env.example`](../deploy/.env.example).

### Aggiornamento

```sh
docker compose -f deploy/docker-compose.yml pull && docker compose -f deploy/docker-compose.yml up -d
```

`IMAGE_TAG` (default `latest`) blocca una versione: `1.2.3` dopo un tag `v1.2.3`, oppure `sha-<commit>` per una
build precisa. Per tornare indietro si rimette il tag precedente e si rilancia `up -d`. Attenzione: le migrazioni non si
annullano da sole, quindi prima di un aggiornamento con migrazioni serve un backup.

### Immagini private su GHCR

Il package GHCR eredita la visibilità del repository: se il repository è privato, il server deve autenticarsi prima
del `pull`. Serve un token GitHub *classic* con il solo scope `read:packages` (o un fine-grained token con accesso in
lettura ai package):

```sh
echo "$GHCR_TOKEN" | docker login ghcr.io -u alessandrobrunoh --password-stdin
```

Le credenziali restano in `~/.docker/config.json` dell'utente che lancia Compose. In alternativa si rendono pubblici
i due package (*GitHub → Packages → money-you-api / money-you-web → Package settings → Change visibility*): le
immagini non contengono segreti.

### Sicurezza dello stack

| Misura | Dove |
|---|---|
| Nessuna porta pubblicata: si entra solo da Traefik con HTTPS | tutti i servizi |
| PostgreSQL su una rete `internal` senza uscita verso Internet, raggiunta solo dall'API | `postgres`, `api` |
| Filesystem di root in sola lettura, `tmpfs` solo dove serve scrivere | tutti i servizi |
| Nessuna capability Linux (`cap_drop: ALL`); PostgreSQL ha solo quelle che servono al suo entrypoint | tutti i servizi |
| `no-new-privileges`, utenti non root (API uid 10001, nginx uid 101, PostgreSQL `postgres`) | tutti i servizi |
| Limiti di memoria e di processi, log ruotati (`json-file` 10 MB × 5) | tutti i servizi |
| HSTS sul dominio; `nosniff`, `X-Frame-Options`, `Referrer-Policy` sulle risposte dell'API; CSP e header di sicurezza da nginx | middleware Traefik, nginx |
| Corpo delle richieste API al massimo di 10 MB; rate limit di 20 richieste/s (burst 100) per IP, oltre al limite dell'API sui login | middleware Traefik |
| Nomi DNS univoci (`money-you-api`, `money-you-postgres`): sulla rete condivisa `proxy` un nome generico come `api` potrebbe risolversi nel container di un altro stack | reti Compose |
| `SEED_DEMO=false` per default, segreti solo in `deploy/.env` (non versionato, `chmod 600`) | `.env` |

Il database non è raggiungibile dall'host. Per una shell SQL o un backup:

```sh
docker compose -f deploy/docker-compose.yml exec postgres psql -U money_you
docker compose -f deploy/docker-compose.yml exec -T postgres pg_dump -U money_you -Fc money_you > money_you-$(date +%F).dump
```

## Variabili d'ambiente dell'API

Lette da [`backend/crates/api/src/config.rs`](../backend/crates/api/src/config.rs) all'avvio (in sviluppo anche da
`.env`). Un valore non valido ferma l'avvio con un errore che nomina la variabile.

| Variabile | Obbligatoria | Default | Significato |
|---|---|---|---|
| `DATABASE_URL` | sì | — | Connessione PostgreSQL, es. `postgres://utente:password@host:5432/money_you` |
| `JWT_SECRET` | sì | — | Segreto per firmare gli access token (HS256), **almeno 32 byte**: `openssl rand -base64 48` |
| `APP_ADDR` | | `127.0.0.1:8080` (immagine: `0.0.0.0:8080`) | Indirizzo `host:porta` su cui ascolta il server |
| `ACCESS_TOKEN_TTL_MINUTES` | | `15` | Durata degli access token |
| `REFRESH_TOKEN_TTL_DAYS` | | `30` | Durata di refresh token e sessioni |
| `CORS_ORIGINS` | | `http://localhost:4200` | Origini browser ammesse, separate da virgola. Dietro il proxy nginx (stessa origine) non serve |
| `PUBLIC_APP_URL` | | `http://localhost:4200` | URL pubblico dell'app, usato nei link delle email (es. inviti) |
| `RUN_MIGRATIONS` | | `true` | Applica le migrazioni mancanti all'avvio |
| `SEED_DEMO` | | `false` (`.env.example` e stack locale: `true`) | Carica catalogo e famiglia demo se il database è vuoto; riscrive le quotazioni demo a ogni avvio |
| `JOBS_ENABLED` | | `true` | Avvia lo scheduler dei job in background in questo processo |
| `PRICE_PROVIDER` | | `none` | Fonte delle quotazioni: `none`, `demo` (andamento deterministico), `coingecko` (rete esterna) |
| `AI_PROVIDER` | | `mock` | Motore dell'agente: `mock` (deterministico, locale) o `openai` (qualsiasi API compatibile con le Chat Completions di OpenAI). Altri valori bloccano l'avvio |
| `AI_API_URL` | con `AI_PROVIDER=openai` | — | URL base dell'API, a cui si aggiunge `/chat/completions`: `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama), … |
| `AI_API_KEY` | | — | Chiave inviata come `Authorization: Bearer`. Vuota per i server locali (Ollama, LM Studio): nessun header |
| `AI_MODEL` | con `AI_PROVIDER=openai` | — | Id del modello del provider, es. `gpt-4o-mini`, `openai/gpt-4o-mini`, `llama3.1` |
| `AI_PRICE_INPUT_PER_MTOK`, `AI_PRICE_OUTPUT_PER_MTOK` | | `0` | Prezzi del provider in USD per milione di token, per il costo di ogni chiamata e il budget AI mensile. Con entrambi a 0 le chiamate costano 0 e il budget non le ferma mai (all'avvio compare un avviso) |
| `SMTP_URL` | | — | Server SMTP, es. `smtps://utente:password@smtp.example.com`. Se manca le email sono solo registrate nei log e in `outbox_emails` |
| `MAIL_FROM` | | `Money You <no-reply@money-you.app>` | Mittente delle email |
| `RUST_LOG` | | `info,api=debug,sea_orm=warn,sqlx=warn` (immagine: `info,sea_orm=warn,sqlx=warn`) | Livelli di log (sintassi `tracing` `EnvFilter`) |

Segreti: `JWT_SECRET` è l'unico obbligatorio. Sono segreti anche `AI_API_KEY`, `SMTP_URL` (contiene le
credenziali) e la password dentro `DATABASE_URL`. Opzionali, ma con effetti all'esterno: `PRICE_PROVIDER`,
`AI_PROVIDER`/`AI_API_URL`, `SMTP_URL`.

Esempi per l'agente, nel `.env`:

```sh
# OpenAI
AI_PROVIDER=openai
AI_API_URL=https://api.openai.com/v1
AI_API_KEY=sk-...
AI_MODEL=gpt-4o-mini
AI_PRICE_INPUT_PER_MTOK=0.15
AI_PRICE_OUTPUT_PER_MTOK=0.60

# OpenRouter
AI_PROVIDER=openai
AI_API_URL=https://openrouter.ai/api/v1
AI_API_KEY=sk-or-...
AI_MODEL=openai/gpt-4o-mini

# Ollama sulla stessa macchina (nessuna chiave, nessun costo)
AI_PROVIDER=openai
AI_API_URL=http://localhost:11434/v1
AI_MODEL=llama3.1
```

I prezzi sono quelli pubblicati dal provider per il modello scelto: vanno aggiornati a mano quando cambiano.

Variabili dell'immagine web: `API_UPSTREAM` (default `http://api:8080`, schema + host + porta senza path; in produzione
`http://money-you-api:8080`) indica
dove nginx trova l'API. Il nome viene risolto a ogni richiesta con i DNS del container, quindi nginx parte anche se
l'API non è ancora su.

## Immagine web: nginx

Configurazione in [`nginx/default.conf.template`](../nginx/default.conf.template):

- **SPA**: ogni path che non è un file torna `index.html` (route Angular come `/home` o `/plans/…`); `/api/` non
  arriva mai al fallback, quindi un endpoint mancante è un 404 dell'API e non la shell dell'app;
- **cache**: JS e CSS (nomi con hash, `outputHashing: all`) e `/media/` hanno `max-age` di un anno e `immutable`;
  un file mancante è un 404, non `index.html`. `index.html` e gli altri file hanno `no-cache`, quindi un deploy si
  vede al caricamento successivo;
- **PWA**: i file del service worker di Angular non hanno hash e sono serviti con `no-cache` (`ngsw-worker.js`,
  `ngsw.json`, `safety-worker.js`, `worker-basic.min.js`, `manifest.webmanifest`, oltre a `index.html`), così i client
  scoprono subito una nuova versione; `manifest.webmanifest` ha il tipo `application/manifest+json`;
- **gzip** per testo, CSS, JS, JSON e SVG;
- **proxy** `/api/` con `X-Forwarded-For`, `X-Forwarded-Proto` (conserva quello del terminatore TLS se c'è) e
  `client_max_body_size 10m` per gli import;
- **header di sicurezza** ([`nginx/security-headers.conf.template`](../nginx/security-headers.conf.template)):
  Content-Security-Policy, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `X-Frame-Options: DENY`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`.

La CSP ammette Google Fonts (`fonts.googleapis.com` per i CSS, `fonts.gstatic.com` per i font), `style-src
'unsafe-inline'` (Angular inserisce gli stili dei componenti come `<style>`), `connect-src 'self'` più i
due host di Google Fonts (il service worker mette in cache i font con `fetch()` ed è soggetto alla CSP con cui è
stato servito), `worker-src 'self'`, `manifest-src 'self'` e `frame-ancestors 'none'`. Per gli script vale `'self'` più gli hash degli script inline di `index.html`: Angular
inline il CSS critico e aggiunge uno script che attiva il foglio di stile differito. Gli hash sono calcolati durante
la build da [`nginx/csp-hashes.mjs`](../nginx/csp-hashes.mjs), così la policy resta giusta se Angular cambia lo
snippet. Se l'app comincia a chiamare domini esterni dal browser, vanno aggiunti a `connect-src`.

`Strict-Transport-Security` non è impostato qui: va messo sul terminatore TLS (vedi checklist).

## Migrazioni

Lo schema è in `backend/crates/migration/sql/` (SQL puro, una migrazione per contesto), compilato dentro i binari.

- **All'avvio**: con `RUN_MIGRATIONS=true` (default) l'API applica le migrazioni mancanti prima di accettare
  richieste. Con una sola istanza non serve altro.
- **Con più istanze**: le migrazioni concorrenti non sono coordinate. Applicarle con un'istanza sola (o con un
  comando una tantum, sotto) e avviare le altre con `RUN_MIGRATIONS=false`.
- **CLI `migration`** (inclusa nell'immagine API; legge `DATABASE_URL`):

  ```sh
  docker compose run --rm --no-deps --entrypoint migration api status   # stato
  docker compose run --rm --no-deps --entrypoint migration api up       # applica
  docker compose run --rm --no-deps --entrypoint migration api down     # annulla l'ultima (attenzione: perde dati)
  ```

  Dal sorgente: `cd backend && cargo run -p migration -- up|down|status`.

Le migrazioni `down` cancellano tabelle e dati: in produzione si va solo avanti, con un backup fatto prima.

## Log

L'API scrive i log su stdout in formato testo (`tracing`) e restituisce un header `x-request-id` per ogni richiesta; nginx scrive access e
error log su stdout/stderr. Si leggono con:

```sh
docker compose logs -f api
docker compose logs -f web
docker compose logs --since 10m postgres
```

Il livello si regola con `RUST_LOG`, es. `RUST_LOG=info,api=debug` per più dettaglio o `warn` per meno. In
produzione conviene raccogliere stdout con il driver di log della piattaforma (journald, Loki, CloudWatch…) e
impostare una rotazione (`max-size`/`max-file` del driver `json-file`).

## Arresto

L'API si chiude in modo pulito con SIGINT: l'immagine imposta `STOPSIGNAL SIGINT`, quindi `docker stop` e
`docker compose down` completano le richieste in corso prima di uscire.

## CI (GitHub Actions)

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) gira su ogni pull request, sui push in `main` e nel branch
di default (`feat/angular-mock-app`) e sui tag `v*`:

| Job | Cosa fa |
|---|---|
| `backend` | Rust 1.98 con `rustup`, cache `Swatinem/rust-cache`, servizio `postgres:17` con auth `trust` e database `money_you`; `cargo fmt --all --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test -p api` con `TEST_DATABASE_URL=postgres://postgres@localhost:5432/money_you` |
| `frontend` | Node 24, `npm ci`, `ng build --configuration production`. Non ci sono test unitari: `angular.json` non ha un target `test` |
| `docker` | Solo sui push (mai sulle pull request), dopo i due job sopra: costruisce le due immagini per `linux/amd64` e le pubblica su `ghcr.io/alessandrobrunoh/money-you-api` e `money-you-web` con il `GITHUB_TOKEN` (permesso `packages: write`), con provenance e SBOM. Tag: `latest` (branch di default), nome del branch, `sha-<commit>` e, per un tag `v1.2.3`, `1.2.3` e `1.2`. Cache GHA |

Le versioni di Rust e Node sono in cima al workflow e vanno tenute allineate con gli `ARG` dei Dockerfile.

## Checklist di produzione

- [ ] **Segreti**: `JWT_SECRET` nuovo e casuale (`openssl rand -base64 48`), mai quello di `.env.example`;
      password del database forte. Passarli con il secret manager della piattaforma o un `backend/.env` con
      permessi ristretti, mai nell'immagine o nel repository. Cambiare `JWT_SECRET` invalida gli access token
      (le sessioni si rinnovano con il refresh token).
- [ ] **`SEED_DEMO=false`**: la famiglia demo ha password note.
- [ ] **TLS**: un terminatore davanti a `web` (Caddy, Traefik, load balancer del cloud) con HTTPS, redirect da HTTP e
      `Strict-Transport-Security`. Il terminatore deve inviare `X-Forwarded-Proto`. Pubblicare solo il terminatore,
      non le porte di `web`, `api` o `postgres`. HTTPS serve anche alla PWA: i browser registrano il service worker
      solo su origini sicure (`localhost` è l'unica eccezione), quindi senza TLS l'app funziona ma non si installa e
      non lavora offline.
- [ ] **Cache davanti a nginx**: se c'è una CDN o un proxy con cache, deve rispettare i `Cache-Control` di nginx
      (in particolare `no-cache` su `index.html`, `ngsw.json` e `ngsw-worker.js`), altrimenti i client restano
      sulla versione vecchia.
- [ ] **`PUBLIC_APP_URL`** con l'URL HTTPS reale, altrimenti i link nelle email puntano a localhost.
- [ ] **CORS**: con il proxy nginx l'origine è una sola e `CORS_ORIGINS` può restare al solo dominio pubblico. Se il
      frontend è servito da un'altra origine (CDN), elencarla esattamente lì, senza `*`.
- [ ] **Backup di PostgreSQL**: `pg_dump` pianificato (es. `docker compose exec -T postgres pg_dump -U money_you -Fc
      money_you > money_you-$(date +%F).dump`) o backup gestiti/PITR del provider; copie fuori dalla macchina,
      cifrate; un ripristino di prova (`pg_restore`) almeno una volta. Backup prima di ogni deploy con migrazioni.
- [ ] **Job in background**: `JOBS_ENABLED=true` su almeno un'istanza, altrimenti sveglie dell'agente, piani
      programmati, snapshot, alert, scadenze, quotazioni ed email in uscita non partono. I job sono idempotenti e
      prendono un advisory lock di PostgreSQL, quindi possono girare su più istanze senza lavoro doppio; per
      isolarli si può dedicare un'istanza (`JOBS_ENABLED=true`) e spegnerli sulle altre (`JOBS_ENABLED=false`).
- [ ] **Migrazioni**: con più repliche, `RUN_MIGRATIONS=true` su una sola o un passo di migrazione prima del rollout
      (vedi sopra).
- [ ] **SMTP**: `SMTP_URL` (preferire `smtps://` o STARTTLS) e `MAIL_FROM` con un dominio che ha SPF/DKIM/DMARC.
      Senza `SMTP_URL` le email restano in `outbox_emails` e nei log.
- [ ] **Quotazioni**: `PRICE_PROVIDER=coingecko` chiama un servizio esterno (limiti di frequenza; copre le cripto);
      `demo` genera prezzi finti e non va usato con utenti reali; `none` lascia le quotazioni come sono.
- [ ] **AI e privacy**: con `AI_PROVIDER=openai` i dati finanziari letti dall'agente (posizioni, saldi, piani dei
      conti dove la persona ha `agent.use`) vengono inviati al server di `AI_API_URL`. Se è un provider esterno
      serve una base giuridica e un'informativa (GDPR) e la verifica delle sue condizioni sui dati e sulla
      conservazione; un server sulla propria infrastruttura (Ollama, LM Studio) tiene i dati in casa. Per il
      controllo dei costi (`ai_usage`, budget mensile) impostare `AI_PRICE_INPUT_PER_MTOK` e
      `AI_PRICE_OUTPUT_PER_MTOK`. Con `mock` nessun dato esce dal server.
- [ ] **Risorse**: limiti di memoria/CPU per i container; il pool dell'API apre fino a 20 connessioni per istanza,
      quindi `max_connections` di PostgreSQL deve bastare per tutte le repliche.
- [ ] **Log e monitoraggio**: raccolta di stdout, `RUST_LOG=info`, controllo esterno su `/api/v1/health`.
- [ ] **Aggiornamenti**: ricostruire periodicamente le immagini per gli aggiornamenti di sicurezza di Debian e nginx.
