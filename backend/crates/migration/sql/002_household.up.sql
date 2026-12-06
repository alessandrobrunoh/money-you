-- Household (tenant), people, accounts and per-account access (docs/features/08-conti-famiglia.md).

CREATE TABLE households (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text        NOT NULL,
    created_by uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- People exist with or without a login (children). A user belongs to a household through a person.
CREATE TABLE persons (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    user_id      uuid        REFERENCES users (id) ON DELETE SET NULL,
    display_name text        NOT NULL,
    initials     text        NOT NULL,
    color        text        NOT NULL DEFAULT 'primary',
    kind         text        NOT NULL DEFAULT 'adult' CHECK (kind IN ('adult', 'minor')),
    household_role text      NOT NULL DEFAULT 'member' CHECK (household_role IN ('admin', 'member', 'external')),
    birth_date   date,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX persons_household_idx ON persons (household_id);
CREATE UNIQUE INDEX persons_household_user_key ON persons (household_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE accounts (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id          uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    name                  text        NOT NULL,
    kind                  text        NOT NULL CHECK (kind IN ('personal', 'joint', 'child', 'sandbox')),
    status                text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closing', 'closed', 'transferred')),
    is_simulated          boolean     NOT NULL DEFAULT false,
    base_currency         text        NOT NULL DEFAULT 'EUR',
    color                 text        NOT NULL DEFAULT 'primary',
    beneficiary_person_id uuid        REFERENCES persons (id) ON DELETE SET NULL,
    created_by            uuid        REFERENCES persons (id) ON DELETE SET NULL,
    created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accounts_household_idx ON accounts (household_id);

-- Access: default deny, a person sees an account only through an active grant.
CREATE TABLE account_grants (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id           uuid        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    person_id            uuid        NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    role                 text        NOT NULL CHECK (role IN ('owner', 'co_owner', 'viewer', 'guardian', 'beneficiary')),
    permission_overrides jsonb       NOT NULL DEFAULT '{}'::jsonb,
    approval_threshold   numeric(18, 4),
    expires_at           timestamptz,
    status               text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked', 'expired')),
    granted_by           uuid        REFERENCES persons (id) ON DELETE SET NULL,
    created_at           timestamptz NOT NULL DEFAULT now(),
    revoked_at           timestamptz
);
CREATE UNIQUE INDEX account_grants_active_key ON account_grants (account_id, person_id) WHERE status = 'active';
CREATE INDEX account_grants_person_idx ON account_grants (person_id) WHERE status = 'active';

-- Ownership (tax, "Di chi è"), separate from access. Basis points, 10000 = 100%.
CREATE TABLE ownership_shares (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid    NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    person_id  uuid    NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    share_bp   integer NOT NULL CHECK (share_bp BETWEEN 0 AND 10000),
    valid_from date    NOT NULL DEFAULT current_date,
    valid_to   date
);
CREATE INDEX ownership_shares_account_idx ON ownership_shares (account_id);

CREATE TABLE guardianships (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id         uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    guardian_person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    since              date NOT NULL DEFAULT current_date,
    until              date,
    UNIQUE (account_id, guardian_person_id)
);

CREATE TABLE child_account_policies (
    account_id           uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
    withdraw_approvals   integer        NOT NULL DEFAULT 2,
    beneficiary_view_age integer        NOT NULL DEFAULT 14,
    transfer_age         integer        NOT NULL DEFAULT 18,
    transfer_notice_days integer        NOT NULL DEFAULT 90,
    target_amount        numeric(18, 4),
    monthly_contribution numeric(18, 4)
);

CREATE TABLE invitations (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id      uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    account_id        uuid        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    email             text        NOT NULL,
    role              text        NOT NULL CHECK (role IN ('co_owner', 'viewer', 'guardian')),
    permission_overrides jsonb    NOT NULL DEFAULT '{}'::jsonb,
    share_bp          integer CHECK (share_bp BETWEEN 0 AND 10000),
    access_expires_at timestamptz,
    invite_expires_at timestamptz NOT NULL,
    token_hash        text        NOT NULL UNIQUE,
    status            text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired')),
    invited_by        uuid        REFERENCES persons (id) ON DELETE SET NULL,
    accepted_by_user  uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invitations_account_idx ON invitations (account_id) WHERE status = 'pending';

-- Generic multi-signature requests (plan approval, share changes, closing a joint account...).
CREATE TABLE approval_requests (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id    uuid        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    action        text        NOT NULL,
    subject_id    uuid,
    payload       jsonb       NOT NULL DEFAULT '{}'::jsonb,
    requested_by  uuid        REFERENCES persons (id) ON DELETE SET NULL,
    min_approvals integer     NOT NULL DEFAULT 1,
    status        text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'withdrawn')),
    expires_at    timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    resolved_at   timestamptz
);
CREATE INDEX approval_requests_account_idx ON approval_requests (account_id, status);

CREATE TABLE approval_decisions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id  uuid        NOT NULL REFERENCES approval_requests (id) ON DELETE CASCADE,
    person_id   uuid        NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    decision    text        NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'approved', 'rejected')),
    strong_auth boolean     NOT NULL DEFAULT false,
    comment     text,
    decided_at  timestamptz,
    UNIQUE (request_id, person_id)
);

CREATE TABLE audit_events (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    account_id   uuid        REFERENCES accounts (id) ON DELETE SET NULL,
    actor_person_id uuid     REFERENCES persons (id) ON DELETE SET NULL,
    actor_kind   text        NOT NULL CHECK (actor_kind IN ('person', 'agent', 'system')),
    action       text        NOT NULL,
    subject_id   uuid,
    before       jsonb,
    after        jsonb,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_household_idx ON audit_events (household_id, created_at DESC);

-- Per-user preferences (active account, hide amounts, AI data-sharing mode, 1.8 / 1.10 / 2.1).
CREATE TABLE user_preferences (
    user_id           uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    active_household_id uuid      REFERENCES households (id) ON DELETE SET NULL,
    active_account_id uuid        REFERENCES accounts (id) ON DELETE SET NULL,
    hide_amounts      boolean     NOT NULL DEFAULT false,
    ai_mode           text        NOT NULL DEFAULT 'cloud_anonymized' CHECK (ai_mode IN ('on_device', 'cloud_anonymized', 'cloud_full')),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
