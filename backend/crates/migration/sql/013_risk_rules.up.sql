-- Risk rules (2.4 Rischio), per account: the limits the risk report checks. An account without a `risk_settings`
-- row follows the recommended defaults (`domain::risk::defaults`). Once saved, `risk_role_limits` holds the full set
-- of per-role limits: a role without a row has no limit.

CREATE TABLE risk_settings (
    account_id             uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
    -- Emergency fund: months of expenses (average fixed costs + variable budget). Also the target of the account's
    -- emergency-fund goal, so Rischio and Obiettivi share one definition.
    emergency_fund_months  numeric(5, 2) NOT NULL CHECK (emergency_fund_months BETWEEN 0 AND 36),
    -- Largest share a single holding may have; NULL = no limit.
    max_single_holding_pct numeric(7, 4) CHECK (max_single_holding_pct BETWEEN 0 AND 100),
    -- Risk score range (0–10) the user aims for.
    profile_min            numeric(4, 2) NOT NULL,
    profile_max            numeric(4, 2) NOT NULL,
    updated_by             uuid REFERENCES persons (id) ON DELETE SET NULL,
    updated_at             timestamptz   NOT NULL DEFAULT now(),
    CHECK (profile_min >= 0 AND profile_min <= profile_max AND profile_max <= 10)
);

-- Largest share of the account a category role may have ("Crypto ≤ 5%").
CREATE TABLE risk_role_limits (
    account_id uuid          NOT NULL REFERENCES risk_settings (account_id) ON DELETE CASCADE,
    role       text          NOT NULL CHECK (role IN ('cash', 'equity', 'bond', 'thematic', 'crypto', 'trading', 'commodity', 'real_estate', 'other')),
    max_pct    numeric(7, 4) NOT NULL CHECK (max_pct BETWEEN 0 AND 100),
    PRIMARY KEY (account_id, role)
);
