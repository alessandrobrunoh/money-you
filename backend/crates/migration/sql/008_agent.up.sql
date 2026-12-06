-- Agent: settings, automations, wakes, runs, news, reports, predictions, memory, suggestions, chat,
-- notifications and AI usage. The agent acts with the permissions of the person it works for (D9).

CREATE TABLE agent_settings (
    household_id      uuid PRIMARY KEY REFERENCES households (id) ON DELETE CASCADE,
    monthly_budget_eur numeric(18, 4) NOT NULL DEFAULT 5,
    max_wakes_per_day integer        NOT NULL DEFAULT 6,
    quiet_from        time           NOT NULL DEFAULT '22:00',
    quiet_to          time           NOT NULL DEFAULT '07:00',
    autonomy          text           NOT NULL DEFAULT 'propose' CHECK (autonomy IN ('observe', 'propose')),
    paused_until      timestamptz,
    updated_at        timestamptz    NOT NULL DEFAULT now()
);

CREATE TABLE automations (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    account_id   uuid        REFERENCES accounts (id) ON DELETE CASCADE,
    owner_person_id uuid     NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    name         text        NOT NULL,
    prompt       text        NOT NULL DEFAULT '',
    trigger      jsonb       NOT NULL,
    action       jsonb       NOT NULL,
    notify       jsonb       NOT NULL DEFAULT '{}'::jsonb,
    enabled      boolean     NOT NULL DEFAULT true,
    last_run_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX automations_household_idx ON automations (household_id);

CREATE TABLE wakes (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id  uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    automation_id uuid        REFERENCES automations (id) ON DELETE SET NULL,
    kind          text        NOT NULL CHECK (kind IN ('scheduled', 'market', 'autonomous', 'manual')),
    label         text        NOT NULL,
    scheduled_at  timestamptz NOT NULL,
    status        text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'skipped', 'cancelled')),
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wakes_household_idx ON wakes (household_id, scheduled_at);

CREATE TABLE agent_runs (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id  uuid           NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    wake_id       uuid           REFERENCES wakes (id) ON DELETE SET NULL,
    on_behalf_of  uuid           REFERENCES persons (id) ON DELETE SET NULL,
    trigger_label text           NOT NULL,
    status        text           NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled')),
    started_at    timestamptz    NOT NULL DEFAULT now(),
    finished_at   timestamptz,
    cost_eur      numeric(18, 4) NOT NULL DEFAULT 0,
    conclusion    text
);
CREATE INDEX agent_runs_household_idx ON agent_runs (household_id, started_at DESC);

CREATE TABLE agent_run_steps (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id      uuid        NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    position    integer     NOT NULL,
    title       text        NOT NULL,
    detail      text,
    duration_ms integer     NOT NULL DEFAULT 0
);
CREATE INDEX agent_run_steps_run_idx ON agent_run_steps (run_id, position);

CREATE TABLE agent_run_sources (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id    uuid NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    title     text NOT NULL,
    url       text,
    publisher text
);

-- News is global; impact is per instrument.
CREATE TABLE articles (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title        text        NOT NULL,
    summary      text        NOT NULL DEFAULT '',
    url          text        NOT NULL UNIQUE,
    publisher    text        NOT NULL,
    published_at timestamptz NOT NULL
);

CREATE TABLE article_impacts (
    article_id    uuid NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
    instrument_id uuid NOT NULL REFERENCES instruments (id) ON DELETE CASCADE,
    level         text NOT NULL CHECK (level IN ('high', 'medium', 'low')),
    direction     text NOT NULL DEFAULT 'neutral' CHECK (direction IN ('positive', 'negative', 'neutral')),
    PRIMARY KEY (article_id, instrument_id)
);

CREATE TABLE reports (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    account_id   uuid        REFERENCES accounts (id) ON DELETE CASCADE,
    run_id       uuid        REFERENCES agent_runs (id) ON DELETE SET NULL,
    kind         text        NOT NULL CHECK (kind IN ('morning', 'weekly', 'special', 'briefing')),
    number       integer     NOT NULL,
    period_start date,
    period_end   date,
    title        text        NOT NULL,
    body         jsonb       NOT NULL DEFAULT '{}'::jsonb,
    read_at      timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (household_id, kind, number)
);

CREATE TABLE predictions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid          NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    report_id    uuid          REFERENCES reports (id) ON DELETE SET NULL,
    statement    text          NOT NULL,
    confidence   numeric(5, 4) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    check_by     date          NOT NULL,
    outcome      text          NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'right', 'wrong')),
    checked_at   timestamptz
);

CREATE TABLE memory_entries (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid          NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    person_id    uuid          REFERENCES persons (id) ON DELETE CASCADE,
    kind         text          NOT NULL CHECK (kind IN ('preference', 'pattern', 'fact')),
    text         text          NOT NULL,
    source       text          NOT NULL DEFAULT 'chat',
    confidence   numeric(5, 4) NOT NULL DEFAULT 1,
    created_at   timestamptz   NOT NULL DEFAULT now()
);

-- Everything dispositive the agent wants to do becomes a suggestion to approve (D9).
CREATE TABLE suggestions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    account_id   uuid        REFERENCES accounts (id) ON DELETE CASCADE,
    run_id       uuid        REFERENCES agent_runs (id) ON DELETE SET NULL,
    kind         text        NOT NULL,
    title        text        NOT NULL,
    body         text        NOT NULL DEFAULT '',
    payload      jsonb       NOT NULL DEFAULT '{}'::jsonb,
    status       text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ignored', 'applied', 'expired')),
    resolved_by  uuid        REFERENCES persons (id) ON DELETE SET NULL,
    resolved_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX suggestions_household_idx ON suggestions (household_id, status);

CREATE TABLE chat_threads (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid        NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    person_id    uuid        NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    title        text        NOT NULL DEFAULT 'Nuova conversazione',
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chat_messages (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id  uuid        NOT NULL REFERENCES chat_threads (id) ON DELETE CASCADE,
    role       text        NOT NULL CHECK (role IN ('user', 'agent')),
    content    text        NOT NULL,
    rich       jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_thread_idx ON chat_messages (thread_id, created_at);

CREATE TABLE notifications (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id  uuid        NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
    title      text        NOT NULL,
    body       text        NOT NULL DEFAULT '',
    link       text,
    read_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_person_idx ON notifications (person_id, created_at DESC);

CREATE TABLE ai_usage (
    household_id uuid           NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    month        date           NOT NULL CHECK (extract(day FROM month) = 1),
    cost_eur     numeric(18, 4) NOT NULL DEFAULT 0,
    calls        integer        NOT NULL DEFAULT 0,
    PRIMARY KEY (household_id, month)
);
