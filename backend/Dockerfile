# syntax=docker/dockerfile:1
#
# Money You API (`money-you-api`). Build from `backend/`:
#   docker build -t money-you-api backend
# The binary runs pending migrations at startup (RUN_MIGRATIONS=true) and needs DATABASE_URL and JWT_SECRET.
# The migration CLI is in the image too: docker run --rm -e DATABASE_URL=... --entrypoint migration money-you-api status

ARG RUST_VERSION=1.98

# --- build ---------------------------------------------------------------------------------------------------------
FROM rust:${RUST_VERSION}-bookworm AS builder
WORKDIR /src

# 1. Dependencies only: the workspace manifests plus empty crate roots. This layer is rebuilt only when Cargo.toml or
#    Cargo.lock change, so editing the code does not recompile the ~400 dependencies.
COPY Cargo.toml Cargo.lock ./
COPY crates/api/Cargo.toml crates/api/
COPY crates/entity/Cargo.toml crates/entity/
COPY crates/migration/Cargo.toml crates/migration/
RUN mkdir -p crates/api/src crates/entity/src crates/migration/src \
    && echo 'fn main() {}' > crates/api/src/main.rs \
    && echo 'fn main() {}' > crates/migration/src/main.rs \
    && touch crates/api/src/lib.rs crates/entity/src/lib.rs crates/migration/src/lib.rs \
    && cargo build --release --locked -p api \
    && rm -rf crates/*/src

# 2. The real sources. COPY keeps the files' original mtimes, which can be older than the dummy build above, so touch
#    them to make cargo rebuild the workspace crates (dependencies stay cached). The `migration` CLI (status, down…)
#    ships too; it shares every dependency with the API, so it costs only a few seconds.
COPY crates crates
RUN find crates -type f -exec touch {} + \
    && cargo build --release --locked -p api -p migration \
    && cp target/release/money-you-api target/release/migration /usr/local/bin/

# --- runtime -------------------------------------------------------------------------------------------------------
FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin money-you

COPY --from=builder /usr/local/bin/money-you-api /usr/local/bin/migration /usr/local/bin/

# NO_COLOR: plain log lines (no ANSI escapes) for log collectors.
ENV APP_ADDR=0.0.0.0:8080 \
    RUN_MIGRATIONS=true \
    RUST_LOG=info,sea_orm=warn,sqlx=warn \
    NO_COLOR=1

USER money-you:money-you
WORKDIR /home/money-you
EXPOSE 8080

# The server shuts down gracefully on Ctrl-C (SIGINT); make `docker stop` send that instead of SIGTERM.
STOPSIGNAL SIGINT

HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/api/v1/health > /dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/money-you-api"]
