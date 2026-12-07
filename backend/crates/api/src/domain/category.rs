//! Category roles. Asset categories are user-defined (key, label, colour), so every rule that needs to know what a
//! category holds reads its `role`, never its key: the agent's sentence parser, the default category of an
//! instrument, the defaults of a new account. The set mirrors the `asset_categories_role_check` constraint
//! (migration `012_category_roles`).

/// Liquidity: current and savings accounts, deposits, money-market. Counts towards the emergency fund.
pub const CASH: &str = "cash";
/// Diversified equity: world and index ETFs, single stocks, equity funds (the core).
pub const EQUITY: &str = "equity";
/// Bonds, bond ETFs, government bonds.
pub const BOND: &str = "bond";
/// Sector or theme equity (semiconductors, clean energy…): the satellite part.
pub const THEMATIC: &str = "thematic";
pub const CRYPTO: &str = "crypto";
/// Short-term, speculative positions.
pub const TRADING: &str = "trading";
/// Gold and other commodities (ETCs).
pub const COMMODITY: &str = "commodity";
/// Property and real-estate funds.
pub const REAL_ESTATE: &str = "real_estate";
/// Anything else (pension funds, collectibles…).
pub const OTHER: &str = "other";

/// Every role, in the order a picker shows them.
pub const ROLES: &[&str] = &[CASH, EQUITY, BOND, THEMATIC, CRYPTO, TRADING, COMMODITY, REAL_ESTATE, OTHER];

pub fn is_role(s: &str) -> bool {
    ROLES.contains(&s)
}

/// Default categories of a new account: (key, label, colour token, role), as in the mockups.
pub const DEFAULTS: &[(&str, &str, &str, &str)] = &[
    ("liquidita", "Liquidità", "cash", CASH),
    ("etf-core", "ETF core", "etf", EQUITY),
    ("tematici", "Tematici", "thematic", THEMATIC),
    ("crypto", "Crypto", "crypto", CRYPTO),
    ("trading", "Trading", "trading", TRADING),
];

/// The role a category most likely has from its key and label, for a category created without one. Same rules as
/// the backfill of migration `012_category_roles`.
pub fn infer_role(key: &str, label: &str) -> &'static str {
    if let Some((_, _, _, role)) = DEFAULTS.iter().find(|(k, ..)| *k == key) {
        return role;
    }
    let text = format!("{key} {label}").to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    let has_word = |words: &[&str]| text.split(|c: char| !c.is_alphanumeric()).any(|t| words.contains(&t));
    if has(&["liquid", "cash", "contant", "conto", "risparm", "deposit"]) {
        CASH
    } else if has(&["obbligaz", "bond", "btp", "titoli di stato"]) {
        BOND
    } else if has(&["crypto", "cripto", "bitcoin"]) {
        CRYPTO
    } else if has(&["tematic", "thematic", "settor"]) {
        THEMATIC
    } else if has(&["trading"]) {
        TRADING
    } else if has(&["immobil", "real estate", "real-estate", "real_estate", "mattone", "reit"]) {
        REAL_ESTATE
    } else if has_word(&["oro", "gold"]) || has(&["commod", "materie prime"]) {
        COMMODITY
    } else if has(&["azion", "equity", "etf", "stock", "indic"]) {
        EQUITY
    } else {
        OTHER
    }
}

/// The role an instrument belongs to: from the catalog's `default_category` key when it has one (`tematici` →
/// thematic), otherwise from its kind (`etf`, `stock`, `fund` → equity, `bond` → bond, `etc` → commodity…).
pub fn instrument_role(default_category: Option<&str>, kind: &str) -> &'static str {
    if let Some(key) = default_category {
        if let Some((_, _, _, role)) = DEFAULTS.iter().find(|(k, ..)| *k == key) {
            return role;
        }
    }
    match kind {
        "cash" => CASH,
        "bond" => BOND,
        "crypto" => CRYPTO,
        "etc" => COMMODITY,
        "etf" | "stock" | "fund" => EQUITY,
        _ => OTHER,
    }
}

/// Italian words a sentence may use for a role ("Se le crypto superano il 5%…").
pub fn role_words(role: &str) -> &'static [&'static str] {
    match role {
        CASH => &["liquidità", "liquidita", "contanti", "cash"],
        EQUITY => &["etf core", "azioni", "azionario", "etf"],
        BOND => &["obbligazioni", "obbligazionario", "bond", "btp"],
        THEMATIC => &["tematic"],
        CRYPTO => &["crypto", "cripto", "criptovalut"],
        TRADING => &["trading"],
        COMMODITY => &["oro", "materie prime", "commodity"],
        REAL_ESTATE => &["immobil", "mattone"],
        _ => &[],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_custom_categories_get_a_role() {
        assert_eq!(infer_role("liquidita", "Liquidità"), CASH);
        assert_eq!(infer_role("etf-core", "ETF core"), EQUITY);
        assert_eq!(infer_role("obbligazioni", "Obbligazioni"), BOND);
        assert_eq!(infer_role("immobili", "Immobili"), REAL_ESTATE);
        assert_eq!(infer_role("oro", "Oro fisico"), COMMODITY);
        assert_eq!(infer_role("tesoretto", "Tesoretto"), OTHER);
        assert_eq!(infer_role("azioni-usa", "Azioni USA"), EQUITY);
        assert!(DEFAULTS.iter().all(|(.., role)| is_role(role)));
    }

    #[test]
    fn instruments_map_to_roles() {
        assert_eq!(instrument_role(Some("tematici"), "etf"), THEMATIC);
        assert_eq!(instrument_role(Some("etf-core"), "etf"), EQUITY);
        assert_eq!(instrument_role(None, "bond"), BOND);
        assert_eq!(instrument_role(Some("unknown"), "etc"), COMMODITY);
        assert_eq!(instrument_role(None, "crypto"), CRYPTO);
    }
}
