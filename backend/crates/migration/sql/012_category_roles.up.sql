-- Category roles: categories are user-defined, so rules that need to know what a category holds (cash for the
-- emergency fund, crypto and thematic limits, equity vs bond in templates) read its role instead of its key.
--   cash         liquidity: current and savings accounts, deposits, money-market
--   equity       diversified equity: world/index ETFs, single stocks, equity funds
--   bond         bonds and bond ETFs, government bonds
--   thematic     sector or theme equity (semiconductors, clean energy…): the satellite part
--   crypto       crypto-assets
--   trading      short-term, speculative positions
--   commodity    gold and other commodities (ETCs)
--   real_estate  property and real-estate funds
--   other        anything else (pension funds, collectibles…)

ALTER TABLE asset_categories ADD COLUMN role text NOT NULL DEFAULT 'other';

-- Backfill from the key (the defaults of every account) and, for custom categories, the key and the label.
UPDATE asset_categories SET role = CASE
    WHEN key = 'liquidita' THEN 'cash'
    WHEN key = 'etf-core' THEN 'equity'
    WHEN key = 'tematici' THEN 'thematic'
    WHEN key = 'crypto' THEN 'crypto'
    WHEN key = 'trading' THEN 'trading'
    WHEN lower(key || ' ' || label) ~ '(liquid|cash|contant|conto|risparm|deposit)' THEN 'cash'
    WHEN lower(key || ' ' || label) ~ '(obbligaz|bond|btp|titoli di stato)' THEN 'bond'
    WHEN lower(key || ' ' || label) ~ '(crypto|cripto|bitcoin)' THEN 'crypto'
    WHEN lower(key || ' ' || label) ~ '(tematic|thematic|settor)' THEN 'thematic'
    WHEN lower(key || ' ' || label) ~ 'trading' THEN 'trading'
    WHEN lower(key || ' ' || label) ~ '(immobil|real.?estate|mattone|reit)' THEN 'real_estate'
    WHEN lower(key || ' ' || label) ~ '(\moro\M|gold|commod|materie prime)' THEN 'commodity'
    WHEN lower(key || ' ' || label) ~ '(azion|equity|etf|stock|indic)' THEN 'equity'
    ELSE 'other'
END;

ALTER TABLE asset_categories ADD CONSTRAINT asset_categories_role_check
    CHECK (role IN ('cash', 'equity', 'bond', 'thematic', 'crypto', 'trading', 'commodity', 'real_estate', 'other'));
