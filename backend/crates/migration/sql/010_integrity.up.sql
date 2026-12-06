-- Integrity fixes found while wiring the frontend: a durable TOTP replay guard, one goal contribution per monthly
-- run item and goal, why a wake was skipped, the model behind each agent run, and one pending wake per automation.

-- Security --------------------------------------------------------------------------------------------------

-- The last TOTP time step accepted for the user. A code is accepted only for a later step (conditional UPDATE),
-- so it can never be replayed, whichever instance checks it.
ALTER TABLE totp_factors ADD COLUMN last_used_step bigint;

-- Goals -----------------------------------------------------------------------------------------------------

-- A monthly run item credits each goal it funds at most once. The old index allowed one row per item, so the
-- other goals of the same item were linked through a `[voce:<uuid>]` tag at the end of the note: move the tag
-- into the column and strip it from the note.
DROP INDEX IF EXISTS goal_contributions_run_item_key;
UPDATE goal_contributions c
SET monthly_run_item_id = i.id
FROM monthly_run_items i
WHERE c.monthly_run_item_id IS NULL
  AND c.note ~ '\[voce:[0-9a-fA-F-]{36}\]$'
  AND i.id = substring(c.note FROM '\[voce:([0-9a-fA-F-]{36})\]$')::uuid;
UPDATE goal_contributions
SET note = nullif(rtrim(regexp_replace(note, '\s*\[voce:[0-9a-fA-F-]{36}\]$', '')), '')
WHERE note ~ '\[voce:[0-9a-fA-F-]{36}\]$';
CREATE UNIQUE INDEX goal_contributions_run_item_goal_key ON goal_contributions (monthly_run_item_id, goal_id);

-- Agent -----------------------------------------------------------------------------------------------------

-- Why the scheduler did not run a wake (`paused`, `quiet_hours`, `daily_limit`, `budget`, `missed`, ...), also
-- kept in the audit trail as `agent.wake_skipped`; filled in from there for wakes skipped before this column.
ALTER TABLE wakes ADD COLUMN skip_reason text;
UPDATE wakes w
SET skip_reason = e.after ->> 'reason'
FROM audit_events e
WHERE w.status = 'skipped'
  AND e.action = 'agent.wake_skipped'
  AND e.subject_id = w.id
  AND e.household_id = w.household_id;

-- The model that ran it: `mock` or the Claude model id.
ALTER TABLE agent_runs ADD COLUMN model text;

-- At most one pending wake per automation. Should duplicates exist, the earliest stays and the others are
-- cancelled.
UPDATE wakes w
SET status = 'cancelled'
WHERE w.status = 'pending'
  AND w.automation_id IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM wakes o
      WHERE o.automation_id = w.automation_id
        AND o.status = 'pending'
        AND (o.scheduled_at, o.id) < (w.scheduled_at, w.id)
  );
CREATE UNIQUE INDEX wakes_one_pending_per_automation_key ON wakes (automation_id)
    WHERE status = 'pending' AND automation_id IS NOT NULL;
