ALTER TABLE asset_categories DROP CONSTRAINT IF EXISTS asset_categories_role_check;
ALTER TABLE asset_categories DROP COLUMN IF EXISTS role;
