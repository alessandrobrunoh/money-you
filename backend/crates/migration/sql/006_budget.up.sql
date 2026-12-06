-- Budget: income − fixed costs − variable budget = available for the plan (D5). Taxes and costs are computed.

CREATE TABLE budget_months (
    account_id      uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    month           date           NOT NULL CHECK (extract(day FROM month) = 1),
    expected_income numeric(18, 4) NOT NULL DEFAULT 0,
    variable_budget numeric(18, 4) NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, month)
);

CREATE TABLE budget_categories (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id  uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    label       text           NOT NULL,
    icon        text           NOT NULL DEFAULT 'category',
    monthly_cap numeric(18, 4) NOT NULL DEFAULT 0,
    sort        integer        NOT NULL DEFAULT 0
);
CREATE INDEX budget_categories_account_idx ON budget_categories (account_id);

CREATE TABLE expenses (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id         uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    budget_category_id uuid           REFERENCES budget_categories (id) ON DELETE SET NULL,
    day                date           NOT NULL,
    amount             numeric(18, 4) NOT NULL CHECK (amount >= 0),
    description        text           NOT NULL,
    source             text           NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'sync', 'import')),
    created_by         uuid           REFERENCES persons (id) ON DELETE SET NULL,
    created_at         timestamptz    NOT NULL DEFAULT now()
);
CREATE INDEX expenses_account_day_idx ON expenses (account_id, day DESC);

CREATE TABLE loans (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id         uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    title              text           NOT NULL,
    lender             text           NOT NULL,
    principal          numeric(18, 4) NOT NULL,
    tan_pct            numeric(7, 4)  NOT NULL,
    taeg_pct           numeric(7, 4)  NOT NULL,
    instalments        integer        NOT NULL CHECK (instalments > 0),
    instalment_amount  numeric(18, 4) NOT NULL,
    first_due_date     date           NOT NULL,
    created_at         timestamptz    NOT NULL DEFAULT now()
);

CREATE TABLE recurring_costs (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    cost_group          text           NOT NULL CHECK (cost_group IN ('home', 'utilities', 'subscriptions', 'insurance', 'loans', 'taxes', 'investing', 'other')),
    label               text           NOT NULL,
    amount              numeric(18, 4) NOT NULL,
    frequency           text           NOT NULL CHECK (frequency IN ('monthly', 'bimonthly', 'quarterly', 'semiannual', 'annual')),
    due_months          integer[]      NOT NULL DEFAULT '{}',
    due_day             integer CHECK (due_day BETWEEN 1 AND 31),
    is_estimate         boolean        NOT NULL DEFAULT false,
    loan_id             uuid           REFERENCES loans (id) ON DELETE CASCADE,
    investment_related  boolean        NOT NULL DEFAULT false,
    active              boolean        NOT NULL DEFAULT true,
    created_at          timestamptz    NOT NULL DEFAULT now()
);
CREATE INDEX recurring_costs_account_idx ON recurring_costs (account_id);
