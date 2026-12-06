-- Catalog: platforms (banks, brokers, exchanges, wallets) and instruments with prices. Global, not per tenant.

CREATE TABLE platforms (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                text   NOT NULL UNIQUE,
    name                text   NOT NULL,
    kind                text   NOT NULL CHECK (kind IN ('bank', 'broker', 'exchange', 'wallet', 'pension', 'other')),
    integration_methods text[] NOT NULL DEFAULT '{}',
    initials            text   NOT NULL,
    color               text   NOT NULL DEFAULT 'primary'
);

CREATE TABLE instruments (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name             text          NOT NULL,
    isin             text UNIQUE,
    ticker           text          NOT NULL,
    kind             text          NOT NULL CHECK (kind IN ('etf', 'etc', 'stock', 'crypto', 'bond', 'fund', 'cash')),
    currency         text          NOT NULL DEFAULT 'EUR',
    ter_pct          numeric(7, 4),
    distribution     text CHECK (distribution IN ('acc', 'dist')),
    default_category text,
    tax_regime       text          NOT NULL DEFAULT 'standard' CHECK (tax_regime IN ('standard', 'government_bond', 'crypto')),
    created_at       timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX instruments_ticker_idx ON instruments (ticker);

-- Daily close in EUR.
CREATE TABLE price_bars (
    instrument_id uuid           NOT NULL REFERENCES instruments (id) ON DELETE CASCADE,
    day           date           NOT NULL,
    close         numeric(18, 4) NOT NULL,
    PRIMARY KEY (instrument_id, day)
);

-- Latest price.
CREATE TABLE quotes (
    instrument_id  uuid PRIMARY KEY REFERENCES instruments (id) ON DELETE CASCADE,
    price          numeric(18, 4) NOT NULL,
    change_pct_day numeric(7, 4)  NOT NULL DEFAULT 0,
    as_of          timestamptz    NOT NULL DEFAULT now()
);
