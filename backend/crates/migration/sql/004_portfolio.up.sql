-- Portfolio: categories, connections, holdings, append-only transactions, PAC, snapshots, alerts, imports.
-- Totals, allocation and plan adherence are computed from holdings (D4), never stored by hand.

CREATE TABLE asset_categories (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid    NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    key        text    NOT NULL,
    label      text    NOT NULL,
    color      text    NOT NULL,
    sort       integer NOT NULL DEFAULT 0,
    UNIQUE (account_id, key)
);

-- Credentials are never stored in clear: `secret_ref` points to an external vault entry.
CREATE TABLE connections (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id         uuid        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    platform_id        uuid        NOT NULL REFERENCES platforms (id),
    method             text        NOT NULL CHECK (method IN ('api_key', 'psd2', 'csv', 'screenshot_ai', 'manual', 'wallet')),
    status             text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'syncing', 'error', 'expired', 'disconnected')),
    secret_ref         text,
    verified_read_only boolean     NOT NULL DEFAULT false,
    last_sync_at       timestamptz,
    consent_expires_at timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX connections_account_idx ON connections (account_id);

CREATE TABLE holdings (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id    uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    platform_id   uuid           REFERENCES platforms (id),
    connection_id uuid           REFERENCES connections (id) ON DELETE SET NULL,
    instrument_id uuid           REFERENCES instruments (id),
    category_id   uuid           NOT NULL REFERENCES asset_categories (id),
    name          text           NOT NULL,
    location      text           NOT NULL DEFAULT '',
    kind          text           NOT NULL CHECK (kind IN ('security', 'cash', 'deposit', 'manual')),
    quantity      numeric(24, 8),
    avg_price     numeric(18, 4),
    balance       numeric(18, 4),
    manual_value  numeric(18, 4),
    interest_rate numeric(7, 4),
    closed_at     timestamptz,
    created_at    timestamptz    NOT NULL DEFAULT now(),
    updated_at    timestamptz    NOT NULL DEFAULT now(),
    CHECK (kind <> 'security' OR (instrument_id IS NOT NULL AND quantity IS NOT NULL))
);
CREATE INDEX holdings_account_idx ON holdings (account_id) WHERE closed_at IS NULL;

CREATE TABLE transactions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id  uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    holding_id  uuid           NOT NULL REFERENCES holdings (id) ON DELETE CASCADE,
    kind        text           NOT NULL CHECK (kind IN ('buy', 'sell', 'pac', 'gift', 'deposit', 'withdrawal', 'interest', 'dividend', 'fee', 'tax', 'value_update', 'transfer_in', 'transfer_out')),
    trade_date  date           NOT NULL,
    quantity    numeric(24, 8),
    unit_price  numeric(18, 4),
    amount      numeric(18, 4) NOT NULL,
    fees        numeric(18, 4) NOT NULL DEFAULT 0,
    taxes       numeric(18, 4) NOT NULL DEFAULT 0,
    note        text,
    source      text           NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'sync', 'import', 'plan', 'agent')),
    external_id text,
    created_by  uuid           REFERENCES persons (id) ON DELETE SET NULL,
    created_at  timestamptz    NOT NULL DEFAULT now()
);
CREATE INDEX transactions_account_idx ON transactions (account_id, trade_date DESC);
CREATE INDEX transactions_holding_idx ON transactions (holding_id, trade_date DESC);
CREATE UNIQUE INDEX transactions_external_key ON transactions (holding_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE recurring_investments (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id    uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    instrument_id uuid           NOT NULL REFERENCES instruments (id),
    platform_id   uuid           REFERENCES platforms (id),
    amount        numeric(18, 4) NOT NULL CHECK (amount > 0),
    day_of_month  integer        NOT NULL CHECK (day_of_month BETWEEN 1 AND 28),
    active        boolean        NOT NULL DEFAULT true,
    created_at    timestamptz    NOT NULL DEFAULT now()
);

CREATE TABLE portfolio_snapshots (
    account_id        uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    day               date           NOT NULL,
    total_value       numeric(18, 4) NOT NULL,
    net_contributions numeric(18, 4) NOT NULL,
    by_category       jsonb          NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (account_id, day)
);

CREATE TABLE price_alerts (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id        uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    instrument_id     uuid           NOT NULL REFERENCES instruments (id),
    kind              text           NOT NULL CHECK (kind IN ('below', 'above', 'weight')),
    threshold         numeric(18, 4) NOT NULL,
    active            boolean        NOT NULL DEFAULT true,
    last_triggered_at timestamptz,
    created_at        timestamptz    NOT NULL DEFAULT now()
);

CREATE TABLE import_batches (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id  uuid        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    platform_id uuid        REFERENCES platforms (id),
    source      text        NOT NULL CHECK (source IN ('csv', 'screenshot_ai')),
    file_name   text        NOT NULL,
    status      text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
    created_by  uuid        REFERENCES persons (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE import_rows (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id   uuid          NOT NULL REFERENCES import_batches (id) ON DELETE CASCADE,
    raw        jsonb         NOT NULL,
    parsed     jsonb         NOT NULL DEFAULT '{}'::jsonb,
    confidence numeric(5, 4) NOT NULL DEFAULT 1,
    status     text          NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected'))
);
CREATE INDEX import_rows_batch_idx ON import_rows (batch_id);
