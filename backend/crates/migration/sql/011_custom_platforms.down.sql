-- Custom platforms cannot become global: detach what points at them, drop their connections, then the rows.
UPDATE holdings SET platform_id = NULL
WHERE platform_id IN (SELECT id FROM platforms WHERE household_id IS NOT NULL);
UPDATE recurring_investments SET platform_id = NULL
WHERE platform_id IN (SELECT id FROM platforms WHERE household_id IS NOT NULL);
UPDATE import_batches SET platform_id = NULL
WHERE platform_id IN (SELECT id FROM platforms WHERE household_id IS NOT NULL);
UPDATE plan_items SET platform_id = NULL
WHERE platform_id IN (SELECT id FROM platforms WHERE household_id IS NOT NULL);
DELETE FROM connections
WHERE platform_id IN (SELECT id FROM platforms WHERE household_id IS NOT NULL);
DELETE FROM platforms WHERE household_id IS NOT NULL;

DROP INDEX IF EXISTS platforms_custom_name_key;
DROP INDEX IF EXISTS platforms_custom_slug_key;
DROP INDEX IF EXISTS platforms_standard_slug_key;
ALTER TABLE platforms DROP COLUMN IF EXISTS household_id;
ALTER TABLE platforms ADD CONSTRAINT platforms_slug_key UNIQUE (slug);
