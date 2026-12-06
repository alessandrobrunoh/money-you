DROP INDEX IF EXISTS wakes_one_pending_per_automation_key;
ALTER TABLE agent_runs DROP COLUMN IF EXISTS model;
ALTER TABLE wakes DROP COLUMN IF EXISTS skip_reason;

-- Back to one linked contribution per item: the earliest keeps the link, the others get the note tag again.
DROP INDEX IF EXISTS goal_contributions_run_item_goal_key;
UPDATE goal_contributions c
SET note = concat_ws(' ', c.note, '[voce:' || c.monthly_run_item_id || ']'),
    monthly_run_item_id = NULL
WHERE c.monthly_run_item_id IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM goal_contributions o
      WHERE o.monthly_run_item_id = c.monthly_run_item_id
        AND (o.created_at, o.id) < (c.created_at, c.id)
  );
CREATE UNIQUE INDEX goal_contributions_run_item_key ON goal_contributions (monthly_run_item_id)
    WHERE monthly_run_item_id IS NOT NULL;

ALTER TABLE totp_factors DROP COLUMN IF EXISTS last_used_step;
