-- Custom platforms: a household adds its own banks, brokers, exchanges and wallets next to the standard catalog.
-- `household_id` NULL is a standard platform, visible to everyone; otherwise only that household sees and uses it.

ALTER TABLE platforms ADD COLUMN household_id uuid REFERENCES households (id) ON DELETE CASCADE;

-- Slugs stay unique among standard platforms (the seed upserts them by slug) and within each household.
ALTER TABLE platforms DROP CONSTRAINT IF EXISTS platforms_slug_key;
CREATE UNIQUE INDEX platforms_standard_slug_key ON platforms (slug) WHERE household_id IS NULL;
CREATE UNIQUE INDEX platforms_custom_slug_key ON platforms (household_id, slug) WHERE household_id IS NOT NULL;

-- One custom platform per name in a household, ignoring case. Clashes with a standard name are checked by the API.
CREATE UNIQUE INDEX platforms_custom_name_key ON platforms (household_id, lower(name)) WHERE household_id IS NOT NULL;
