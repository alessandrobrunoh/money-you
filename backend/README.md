# Money You — backend

Rust API for Money You: Axum 0.8, SeaORM 2, PostgreSQL 17. Architecture and decisions:
[`docs/06-architettura-backend.md`](../docs/06-architettura-backend.md); domain model:
[`docs/04-modello-dominio.md`](../docs/04-modello-dominio.md).

```
backend/
├── crates/
│   ├── api/         # HTTP API (binary `money-you-api`)
│   ├── entity/      # SeaORM entities, generated from the schema
│   └── migration/   # schema: plain SQL per bounded context in sql/, wrapped as SeaORM migrations
├── Dockerfile          # production image (see Deploy)
├── docker-compose.yml  # dev database only
└── .env.example
```

## Run it

```sh
cd backend
docker compose up -d postgres          # or any PostgreSQL 17
cp .env.example .env                   # set JWT_SECRET
cargo run -p api                       # migrates, seeds the demo household (SEED_DEMO=true), listens on :8080
curl localhost:8080/api/v1/health
```

The Angular dev server (`npm start` at the repo root, port 4200) is already allowed by `CORS_ORIGINS`.

## Schema changes

1. Add `crates/migration/sql/NNN_name.up.sql` and `.down.sql`, register them in `crates/migration/src/lib.rs`.
2. Apply: `cargo run -p migration -- up` (`down`, `fresh`, `status` also work).
3. Regenerate entities from the migrated database:

   ```sh
   sea-orm-cli generate entity -u "$DATABASE_URL" -o crates/entity/src -l \
     --entity-format dense --with-serde serialize --date-time-crate chrono
   ```

Never edit generated entities by hand; change the SQL and regenerate.

## Tests

```sh
cargo test -p api                      # unit + integration tests
```

Integration tests run the real router against PostgreSQL (`TEST_DATABASE_URL`, default
`postgres://postgres@127.0.0.1:54329/money_you`). Each test registers fresh users, so tests do not interfere and
the database does not need resetting.

CI (`.github/workflows/ci.yml`) runs `cargo fmt --all --check`, `cargo clippy --all-targets -- -D warnings` and
`cargo test -p api` against a `postgres:17` service.

## Deploy

`Dockerfile` builds a slim image with `money-you-api` and the `migration` CLI (non-root, port 8080, healthcheck on
`/api/v1/health`, migrations at startup). The full stack (PostgreSQL + API + nginx serving the Angular app and
proxying `/api/`) is the `docker-compose.yml` at the repository root:

```sh
docker compose up --build              # from the repo root; http://localhost:8081
docker compose run --rm --no-deps --entrypoint migration api status
```

Environment variables, migrations, logs and the production checklist (secrets, TLS, backups, jobs, SMTP, price and
AI providers): [`docs/07-deploy.md`](../docs/07-deploy.md).
