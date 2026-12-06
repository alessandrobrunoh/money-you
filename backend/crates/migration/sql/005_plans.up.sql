-- Plans: versioned allocation targets (stock) and plan items (monthly flows), approvals and monthly runs (D3).

CREATE TABLE plan_versions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id     uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    number         integer        NOT NULL,
    name           text           NOT NULL,
    note           text,
    status         text           NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'scheduled', 'active', 'archived', 'rejected', 'withdrawn')),
    monthly_amount numeric(18, 4) NOT NULL DEFAULT 0,
    tolerance_pts  numeric(7, 4)  NOT NULL DEFAULT 2,
    effective_from date,
    effective_to   date,
    based_on_id    uuid           REFERENCES plan_versions (id) ON DELETE SET NULL,
    created_by     uuid           REFERENCES persons (id) ON DELETE SET NULL,
    created_at     timestamptz    NOT NULL DEFAULT now(),
    UNIQUE (account_id, number)
);
CREATE UNIQUE INDEX plan_versions_one_active ON plan_versions (account_id) WHERE status = 'active';

CREATE TABLE allocation_targets (
    plan_version_id uuid          NOT NULL REFERENCES plan_versions (id) ON DELETE CASCADE,
    category_id     uuid          NOT NULL REFERENCES asset_categories (id) ON DELETE CASCADE,
    target_pct      numeric(7, 4) NOT NULL CHECK (target_pct BETWEEN 0 AND 100),
    PRIMARY KEY (plan_version_id, category_id)
);

CREATE TABLE plan_items (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    plan_version_id uuid           NOT NULL REFERENCES plan_versions (id) ON DELETE CASCADE,
    kind            text           NOT NULL CHECK (kind IN ('spending', 'savings', 'investment', 'trading')),
    label           text           NOT NULL,
    category_id     uuid           REFERENCES asset_categories (id) ON DELETE SET NULL,
    instrument_id   uuid           REFERENCES instruments (id),
    platform_id     uuid           REFERENCES platforms (id),
    pct             numeric(7, 4),
    amount          numeric(18, 4),
    pac_day         integer CHECK (pac_day BETWEEN 1 AND 28),
    sort            integer        NOT NULL DEFAULT 0,
    CHECK (pct IS NOT NULL OR amount IS NOT NULL)
);
CREATE INDEX plan_items_version_idx ON plan_items (plan_version_id);

CREATE TABLE plan_approvals (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    plan_version_id uuid        NOT NULL REFERENCES plan_versions (id) ON DELETE CASCADE,
    person_id       uuid        NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    decision        text        NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'approved', 'rejected')),
    method          text CHECK (method IN ('password', 'totp', 'passkey')),
    comment         text,
    decided_at      timestamptz,
    UNIQUE (plan_version_id, person_id)
);

-- "Piano del mese" (4.4): items are frozen copies of the plan items for that month.
CREATE TABLE monthly_runs (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id      uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    plan_version_id uuid           NOT NULL REFERENCES plan_versions (id),
    month           date           NOT NULL CHECK (extract(day FROM month) = 1),
    status          text           NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    total_amount    numeric(18, 4) NOT NULL DEFAULT 0,
    created_at      timestamptz    NOT NULL DEFAULT now(),
    UNIQUE (account_id, month)
);

CREATE TABLE monthly_run_items (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id         uuid           NOT NULL REFERENCES monthly_runs (id) ON DELETE CASCADE,
    plan_item_id   uuid           REFERENCES plan_items (id) ON DELETE SET NULL,
    label          text           NOT NULL,
    kind           text           NOT NULL CHECK (kind IN ('spending', 'savings', 'investment', 'trading', 'rebalance')),
    category_id    uuid           REFERENCES asset_categories (id) ON DELETE SET NULL,
    amount         numeric(18, 4) NOT NULL,
    due_day        integer CHECK (due_day BETWEEN 1 AND 31),
    state          text           NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'done', 'paused', 'skipped')),
    source         text           NOT NULL DEFAULT 'plan' CHECK (source IN ('plan', 'rebalance', 'manual')),
    transaction_id uuid           REFERENCES transactions (id) ON DELETE SET NULL,
    done_at        timestamptz,
    sort           integer        NOT NULL DEFAULT 0
);
CREATE INDEX monthly_run_items_run_idx ON monthly_run_items (run_id);
