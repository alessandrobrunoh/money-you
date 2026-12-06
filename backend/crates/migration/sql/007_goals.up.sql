-- Goals are funded by plan items (D6); the saved amount is a labelled share of real holdings.

CREATE TABLE goals (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          uuid           NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    name                text           NOT NULL,
    icon                text           NOT NULL DEFAULT 'flag',
    color               text           NOT NULL DEFAULT 'primary',
    kind                text           NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard', 'emergency_fund', 'retirement')),
    target_amount       numeric(18, 4) NOT NULL CHECK (target_amount > 0),
    deadline            date CHECK (deadline IS NULL OR extract(day FROM deadline) = 1),
    holding_policy      text           NOT NULL DEFAULT 'balanced' CHECK (holding_policy IN ('liquid', 'balanced', 'growth')),
    expected_return_pct numeric(7, 4)  NOT NULL DEFAULT 0,
    saved_amount        numeric(18, 4) NOT NULL DEFAULT 0,
    achieved_at         timestamptz,
    archived_at         timestamptz,
    created_by          uuid           REFERENCES persons (id) ON DELETE SET NULL,
    created_at          timestamptz    NOT NULL DEFAULT now()
);
CREATE INDEX goals_account_idx ON goals (account_id) WHERE archived_at IS NULL;

CREATE TABLE goal_funding_sources (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    goal_id        uuid           NOT NULL REFERENCES goals (id) ON DELETE CASCADE,
    plan_item_id   uuid           REFERENCES plan_items (id) ON DELETE SET NULL,
    label          text           NOT NULL,
    monthly_amount numeric(18, 4) NOT NULL CHECK (monthly_amount >= 0)
);
CREATE INDEX goal_funding_sources_goal_idx ON goal_funding_sources (goal_id);

CREATE TABLE goal_contributions (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    goal_id    uuid           NOT NULL REFERENCES goals (id) ON DELETE CASCADE,
    day        date           NOT NULL,
    amount     numeric(18, 4) NOT NULL,
    note       text,
    created_by uuid           REFERENCES persons (id) ON DELETE SET NULL,
    created_at timestamptz    NOT NULL DEFAULT now()
);
CREATE INDEX goal_contributions_goal_idx ON goal_contributions (goal_id, day DESC);
