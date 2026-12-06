-- v1 hardening: columns and tables needed by security, background jobs, price feeds, the AI agent and the
-- links between modules (docs/06-architettura-backend.md, "Limiti noti").

-- Security --------------------------------------------------------------------------------------------------

-- Refresh-token reuse detection: presenting the previous token of a session revokes it (it was stolen).
ALTER TABLE sessions ADD COLUMN previous_refresh_token_hash text;
CREATE INDEX sessions_previous_refresh_idx ON sessions (previous_refresh_token_hash)
    WHERE previous_refresh_token_hash IS NOT NULL;

-- Per-account login throttling.
ALTER TABLE users ADD COLUMN failed_login_count integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until timestamptz;

-- Single-use tokens sent by email: email verification and password reset.
CREATE TABLE auth_tokens (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    purpose    text        NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
    token_hash text        NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens (user_id, purpose);

-- Outgoing email. A mailer delivers pending rows; in development they are only logged and kept here.
CREATE TABLE outbox_emails (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    to_address text        NOT NULL,
    subject    text        NOT NULL,
    body_text  text        NOT NULL,
    kind       text        NOT NULL,
    status     text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'logged')),
    attempts   integer     NOT NULL DEFAULT 0,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at    timestamptz
);
CREATE INDEX outbox_emails_pending_idx ON outbox_emails (created_at) WHERE status = 'pending';

-- Background jobs -------------------------------------------------------------------------------------------

-- One row per job: when it last ran and how it went (also used to avoid running twice in a period).
CREATE TABLE job_runs (
    name        text PRIMARY KEY,
    last_run_at timestamptz,
    last_status text CHECK (last_status IN ('ok', 'error')),
    last_error  text,
    last_count  integer NOT NULL DEFAULT 0,
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Price feeds -----------------------------------------------------------------------------------------------

-- Which provider prices an instrument and under which symbol (e.g. coingecko / "bitcoin").
ALTER TABLE instruments ADD COLUMN price_source text;
ALTER TABLE instruments ADD COLUMN price_source_id text;

-- Agent -----------------------------------------------------------------------------------------------------

-- Runs about an account are visible to everyone with agent.use on it.
ALTER TABLE agent_runs ADD COLUMN account_id uuid REFERENCES accounts (id) ON DELETE SET NULL;
ALTER TABLE agent_runs ADD COLUMN automation_id uuid REFERENCES automations (id) ON DELETE SET NULL;
CREATE INDEX agent_runs_account_idx ON agent_runs (account_id, started_at DESC) WHERE account_id IS NOT NULL;

ALTER TABLE memory_entries ADD COLUMN created_by uuid REFERENCES persons (id) ON DELETE SET NULL;

-- The household's time zone, for quiet hours and per-day limits.
ALTER TABLE agent_settings ADD COLUMN timezone text NOT NULL DEFAULT 'Europe/Rome';

-- "Non te lo ripropongo questo mese".
ALTER TABLE suggestions ADD COLUMN ignored_until timestamptz;

-- Plans and goals -------------------------------------------------------------------------------------------

ALTER TABLE plan_versions ADD COLUMN submitted_by uuid REFERENCES persons (id) ON DELETE SET NULL;
ALTER TABLE plan_versions ADD COLUMN submitted_at timestamptz;

-- Marking a monthly item done can record the transaction on a holding and credit the goal it funds.
ALTER TABLE monthly_run_items ADD COLUMN holding_id uuid REFERENCES holdings (id) ON DELETE SET NULL;
ALTER TABLE monthly_run_items ADD COLUMN goal_id uuid REFERENCES goals (id) ON DELETE SET NULL;
ALTER TABLE goal_contributions ADD COLUMN monthly_run_item_id uuid REFERENCES monthly_run_items (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX goal_contributions_run_item_key ON goal_contributions (monthly_run_item_id)
    WHERE monthly_run_item_id IS NOT NULL;
