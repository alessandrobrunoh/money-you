//! Risk rules and the risk report (2.4 Rischio).
//!
//! - **Rules** are per account (holdings, categories, budget and goals are per account, and a child account must
//!   not inherit its parents' crypto limit). Without saved rules the account follows [`defaults`].
//! - Limits are keyed by category **role** (`domain::category`), never by a category key, so renaming or deleting a
//!   category never drops a rule.
//! - **Score** (0–10): value-weighted volatility class of each holding's role ([`risk_class`]).
//! - **Exposure**: share of the total per role, one decimal, for every role held or limited.
//! - **Emergency fund** (one definition, shared with Obiettivi): target = `months × spese mensili`, where spese mensili
//!   = average fixed costs + variable budget (`budget::monthly_expenses`). What covers it is the money set aside in the
//!   account's emergency-fund goal when there is one (the goal's target is the same `months × spese mensili`), else the
//!   account's liquidity.
//!
//! Every comparison uses the rounded figures that are shown, so a rule never reads "5,0% ≤ 5%" in red.

use std::collections::{BTreeMap, HashMap};

use rust_decimal::{Decimal, RoundingStrategy, dec};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    category,
    valuation::{money, pct, share_pct},
};

/// Highest risk score.
pub const MAX_SCORE: Decimal = dec!(10);
/// Most months of expenses an emergency-fund rule may ask for.
pub const MAX_EMERGENCY_MONTHS: Decimal = dec!(36);

/// An account's risk rules.
#[derive(Debug, Clone, PartialEq)]
pub struct Rules {
    /// Months of expenses the emergency fund should cover.
    pub emergency_fund_months: Decimal,
    /// Largest share of the total one holding may have (`None` = no limit).
    pub max_single_holding_pct: Option<Decimal>,
    /// Risk score range the user aims for.
    pub profile_min: Decimal,
    pub profile_max: Decimal,
    /// Largest share of the total per category role; a missing role has no limit.
    pub role_limits: BTreeMap<String, Decimal>,
}

/// The recommended limit of a role: speculative and concentrated roles are capped, diversified ones are not.
pub fn default_role_limit(role: &str) -> Option<Decimal> {
    match role {
        category::THEMATIC => Some(dec!(15)),
        category::CRYPTO => Some(dec!(5)),
        category::TRADING => Some(dec!(5)),
        category::COMMODITY => Some(dec!(10)),
        _ => None,
    }
}

/// The recommended rules: 6 months of emergency fund, no holding above 50%, profile 4–6 and the role caps of
/// [`default_role_limit`].
pub fn defaults() -> Rules {
    Rules {
        emergency_fund_months: dec!(6),
        max_single_holding_pct: Some(dec!(50)),
        profile_min: dec!(4),
        profile_max: dec!(6),
        role_limits: category::ROLES
            .iter()
            .filter_map(|r| default_role_limit(r).map(|l| ((*r).to_owned(), l)))
            .collect(),
    }
}

/// Typical volatility class (0–10) of what a role holds.
pub fn risk_class(role: &str) -> Decimal {
    match role {
        category::CASH => dec!(0),
        category::BOND => dec!(3),
        category::REAL_ESTATE => dec!(4),
        category::EQUITY => dec!(6),
        category::THEMATIC => dec!(7),
        category::TRADING => dec!(8),
        category::CRYPTO => dec!(10),
        _ => dec!(5),
    }
}

/// Italian label of a role, as the category picker shows it.
pub fn role_label(role: &str) -> &'static str {
    match role {
        category::CASH => "Liquidità",
        category::EQUITY => "Azioni/ETF",
        category::BOND => "Obbligazioni",
        category::THEMATIC => "Tematici",
        category::CRYPTO => "Crypto",
        category::TRADING => "Trading",
        category::COMMODITY => "Materie prime",
        category::REAL_ESTATE => "Immobili",
        _ => "Altro",
    }
}

/// One open holding, valued.
#[derive(Debug, Clone)]
pub struct HoldingInput {
    pub name: String,
    pub role: String,
    /// The category it belongs to, for links.
    pub category_key: String,
    pub category_label: String,
    pub value: Decimal,
}

/// Where the emergency fund's money is counted from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EmergencySource {
    /// The money set aside in the account's emergency-fund goal(s).
    Goal,
    /// The account's liquidity (no emergency-fund goal).
    Cash,
}

/// What the emergency fund needs: monthly expenses and the money that covers them.
#[derive(Debug, Clone)]
pub struct EmergencyInput {
    /// 0 when the budget is not set up.
    pub monthly_expenses: Decimal,
    /// The account's active emergency-fund goal, when there is one: (id, name, saved amount).
    pub goal: Option<(Uuid, String, Decimal)>,
}

/// The risk score against the profile the user chose.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskScore)]
pub struct Score {
    /// 0–10, one decimal.
    pub value: Decimal,
    pub max: Decimal,
    pub profile_min: Decimal,
    pub profile_max: Decimal,
    /// `below`, `within` or `above` the profile.
    #[schema(value_type = String, example = "within")]
    pub position: &'static str,
    /// The category that adds most to the score.
    pub top_category: Option<String>,
}

/// Share of the total in one role.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskExposure)]
pub struct Exposure {
    #[schema(example = "crypto")]
    pub role: String,
    #[schema(example = "Crypto")]
    pub label: String,
    pub value: Decimal,
    /// One decimal.
    pub pct: Decimal,
    /// The role's limit, when it has one.
    pub max_pct: Option<Decimal>,
}

/// The emergency fund, as Rischio and Obiettivi both read it.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskEmergencyFund)]
pub struct Emergency {
    /// Months of expenses the rule asks for.
    pub months: Decimal,
    /// Average fixed costs + variable budget; `None` when the budget is not set up.
    pub monthly_expenses: Option<Decimal>,
    /// `months × monthlyExpenses`.
    pub target: Option<Decimal>,
    /// The money that covers it (see `source`).
    pub covered: Decimal,
    /// `covered / monthlyExpenses`, one decimal.
    pub covered_months: Option<Decimal>,
    pub source: EmergencySource,
    pub goal_id: Option<Uuid>,
    pub goal_name: Option<String>,
    /// `coveredMonths ≥ months`; `None` without a budget.
    pub ok: Option<bool>,
}

/// One rule checked against the portfolio.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskRuleCheck)]
pub struct RuleCheck {
    /// `emergency_fund`, `single_holding` or `role:<role>`.
    #[schema(example = "role:crypto")]
    pub id: String,
    /// `min` (at least) or `max` (at most).
    #[schema(value_type = String, example = "max")]
    pub kind: &'static str,
    /// `months` or `pct`.
    #[schema(value_type = String, example = "pct")]
    pub unit: &'static str,
    /// What is limited: "Fondo emergenza", "Singola posizione", the role label.
    #[schema(example = "Crypto")]
    pub label: String,
    /// One decimal; `None` when it cannot be computed (emergency fund without a budget).
    pub current: Option<Decimal>,
    pub limit: Decimal,
    /// `None` when `current` is unknown.
    pub ok: Option<bool>,
    pub role: Option<String>,
    /// A category with this role and some value, for a link to its allocation detail.
    pub category_key: Option<String>,
    /// The largest holding (`single_holding`).
    pub holding_name: Option<String>,
    /// The emergency-fund goal (`emergency_fund`).
    pub goal_id: Option<Uuid>,
}

/// The whole report.
#[derive(Debug, Clone)]
pub struct Report {
    pub total: Decimal,
    pub score: Score,
    pub exposure: Vec<Exposure>,
    pub emergency: Emergency,
    pub checks: Vec<RuleCheck>,
}

fn one_dp(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(1, RoundingStrategy::MidpointAwayFromZero)
}

/// The emergency fund under `rules` (one definition: see the module docs).
pub fn emergency(rules: &Rules, input: &EmergencyInput, cash: Decimal) -> Emergency {
    let expenses = (input.monthly_expenses > Decimal::ZERO).then_some(money(input.monthly_expenses));
    let (covered, source, goal_id, goal_name) = match &input.goal {
        Some((id, name, saved)) => (money(*saved), EmergencySource::Goal, Some(*id), Some(name.clone())),
        None => (money(cash), EmergencySource::Cash, None, None),
    };
    let covered_months = expenses.map(|e| one_dp(covered / e));
    Emergency {
        months: rules.emergency_fund_months,
        monthly_expenses: expenses,
        target: emergency_target(rules.emergency_fund_months, input.monthly_expenses),
        covered,
        covered_months,
        source,
        goal_id,
        goal_name,
        ok: covered_months.map(|m| m >= rules.emergency_fund_months),
    }
}

/// `months × monthly expenses`, or `None` without a budget: the target of the emergency-fund goal too.
pub fn emergency_target(months: Decimal, monthly_expenses: Decimal) -> Option<Decimal> {
    (monthly_expenses > Decimal::ZERO && months > Decimal::ZERO).then(|| money(months * monthly_expenses))
}

/// Evaluate `rules` on the account's holdings and emergency fund.
pub fn evaluate(rules: &Rules, holdings: &[HoldingInput], emergency_input: &EmergencyInput) -> Report {
    let total: Decimal = holdings.iter().map(|h| h.value).sum();

    // Score and the category that weighs most on it.
    let weighted: Decimal = holdings.iter().map(|h| h.value * risk_class(&h.role)).sum();
    let value = if total > Decimal::ZERO { one_dp(weighted / total) } else { Decimal::ZERO };
    let mut by_category: HashMap<&str, Decimal> = HashMap::new();
    for h in holdings {
        *by_category.entry(h.category_label.as_str()).or_default() += h.value * risk_class(&h.role);
    }
    let top_key = by_category
        .iter()
        .filter(|(_, p)| **p > Decimal::ZERO)
        .max_by(|a, b| a.1.cmp(b.1).then_with(|| b.0.cmp(a.0)))
        .map(|(k, _)| (*k).to_owned());
    let position = if value > rules.profile_max {
        "above"
    } else if value < rules.profile_min {
        "below"
    } else {
        "within"
    };
    let score = Score {
        value,
        max: MAX_SCORE,
        profile_min: rules.profile_min,
        profile_max: rules.profile_max,
        position,
        top_category: top_key,
    };

    // Exposure per role.
    let mut by_role: HashMap<&str, Decimal> = HashMap::new();
    for h in holdings {
        *by_role.entry(h.role.as_str()).or_default() += h.value;
    }
    let role_pct = |role: &str| pct(share_pct(by_role.get(role).copied().unwrap_or_default(), total));
    let mut exposure: Vec<Exposure> = category::ROLES
        .iter()
        .filter(|r| by_role.get(**r).is_some_and(|v| *v > Decimal::ZERO) || rules.role_limits.contains_key(**r))
        .map(|r| Exposure {
            role: (*r).to_owned(),
            label: role_label(r).to_owned(),
            value: money(by_role.get(*r).copied().unwrap_or_default()),
            pct: role_pct(r),
            max_pct: rules.role_limits.get(*r).copied(),
        })
        .collect();
    // Biggest first; roles not held (shown for their limit) keep the picker order at the end.
    exposure.sort_by_key(|e| std::cmp::Reverse(e.value));

    let category_of = |role: &str| {
        holdings.iter().filter(|h| h.role == role && h.value > Decimal::ZERO).map(|h| h.category_key.clone()).next()
    };

    // Rule checks: emergency fund, single holding, then role limits in picker order.
    let cash = by_role.get(category::CASH).copied().unwrap_or_default();
    let emergency = emergency(rules, emergency_input, cash);
    let mut checks = vec![RuleCheck {
        id: "emergency_fund".into(),
        kind: "min",
        unit: "months",
        label: "Fondo emergenza".into(),
        current: emergency.covered_months,
        limit: rules.emergency_fund_months,
        ok: emergency.ok,
        role: None,
        category_key: None,
        holding_name: None,
        goal_id: emergency.goal_id,
    }];
    if let Some(limit) = rules.max_single_holding_pct {
        let biggest = holdings.iter().filter(|h| h.value > Decimal::ZERO).max_by(|a, b| a.value.cmp(&b.value));
        let current = biggest.map_or(Decimal::ZERO, |h| pct(share_pct(h.value, total)));
        checks.push(RuleCheck {
            id: "single_holding".into(),
            kind: "max",
            unit: "pct",
            label: "Singola posizione".into(),
            current: Some(current),
            limit,
            ok: Some(current <= limit),
            role: None,
            category_key: None,
            holding_name: biggest.map(|h| h.name.clone()),
            goal_id: None,
        });
    }
    for role in category::ROLES {
        let Some(limit) = rules.role_limits.get(*role).copied() else { continue };
        let current = role_pct(role);
        checks.push(RuleCheck {
            id: format!("role:{role}"),
            kind: "max",
            unit: "pct",
            label: role_label(role).to_owned(),
            current: Some(current),
            limit,
            ok: Some(current <= limit),
            role: Some((*role).to_owned()),
            category_key: category_of(role),
            holding_name: None,
            goal_id: None,
        });
    }

    Report { total: money(total), score, exposure, emergency, checks }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(name: &str, role: &str, value: Decimal) -> HoldingInput {
        HoldingInput {
            name: name.into(),
            role: role.into(),
            category_key: role.into(),
            category_label: role_label(role).into(),
            value,
        }
    }

    fn no_budget() -> EmergencyInput {
        EmergencyInput { monthly_expenses: Decimal::ZERO, goal: None }
    }

    #[test]
    fn defaults_cap_speculative_roles_only() {
        let d = defaults();
        assert_eq!(d.role_limits.get("crypto"), Some(&dec!(5)));
        assert_eq!(d.role_limits.get("thematic"), Some(&dec!(15)));
        assert_eq!(d.role_limits.get("trading"), Some(&dec!(5)));
        assert!(!d.role_limits.contains_key("equity"));
        assert_eq!(d.emergency_fund_months, dec!(6));
    }

    #[test]
    fn score_is_value_weighted() {
        // 50% cash (0) + 50% crypto (10) = 5.
        let r = evaluate(&defaults(), &[h("Conto", "cash", dec!(500)), h("BTC", "crypto", dec!(500))], &no_budget());
        assert_eq!(r.score.value, dec!(5));
        assert_eq!(r.score.position, "within");
        assert_eq!(r.score.top_category.as_deref(), Some("Crypto"));
        assert_eq!(r.total, dec!(1000));
    }

    #[test]
    fn rules_use_the_saved_limits() {
        let mut rules = defaults();
        let holdings = [h("ETF", "equity", dec!(920)), h("BTC", "crypto", dec!(80))];
        let crypto = |r: &Report| r.checks.iter().find(|c| c.id == "role:crypto").unwrap().clone();
        let r = evaluate(&rules, &holdings, &no_budget());
        assert_eq!(crypto(&r).current, Some(dec!(8)));
        assert_eq!(crypto(&r).ok, Some(false));
        assert_eq!(crypto(&r).category_key.as_deref(), Some("crypto"));
        rules.role_limits.insert("crypto".into(), dec!(10));
        assert_eq!(crypto(&evaluate(&rules, &holdings, &no_budget())).ok, Some(true));
        // Single holding: 92% > 50%.
        let single = r.checks.iter().find(|c| c.id == "single_holding").unwrap();
        assert_eq!(single.current, Some(dec!(92)));
        assert_eq!(single.holding_name.as_deref(), Some("ETF"));
        assert_eq!(single.ok, Some(false));
        // Removing the limit removes the rule.
        rules.role_limits.remove("crypto");
        rules.max_single_holding_pct = None;
        let r = evaluate(&rules, &holdings, &no_budget());
        assert!(r.checks.iter().all(|c| c.id != "role:crypto" && c.id != "single_holding"));
    }

    #[test]
    fn exposure_lists_held_and_limited_roles_with_one_decimal() {
        let r = evaluate(
            &defaults(),
            &[h("ETF", "equity", dec!(560)), h("Conto", "cash", dec!(376)), h("Oro", "commodity", dec!(64))],
            &no_budget(),
        );
        let roles: Vec<&str> = r.exposure.iter().map(|e| e.role.as_str()).collect();
        // Held roles by value, then limited roles that are not held (trading, thematic, crypto…).
        assert_eq!(&roles[..3], &["equity", "cash", "commodity"]);
        assert!(roles.contains(&"trading") && roles.contains(&"crypto") && roles.contains(&"thematic"));
        assert!(!roles.contains(&"bond"));
        assert_eq!(r.exposure[0].pct, dec!(56.0));
        assert_eq!(r.exposure[1].pct, dec!(37.6));
        // A limited role that is not held is a rule that holds, never a missing rule.
        let thematic = r.checks.iter().find(|c| c.id == "role:thematic").unwrap();
        assert_eq!((thematic.current, thematic.ok), (Some(Decimal::ZERO), Some(true)));
    }

    #[test]
    fn emergency_fund_prefers_the_goal_and_needs_a_budget() {
        let rules = defaults();
        let holdings = [h("Conto", "cash", dec!(4685.87)), h("ETF", "equity", dec!(5000))];
        // No budget: unknown.
        let r = evaluate(&rules, &holdings, &no_budget());
        assert_eq!(r.emergency.covered_months, None);
        assert_eq!(r.checks[0].ok, None);
        // Cash covers 4685.87 / 2000 = 2.3 months.
        let input = EmergencyInput { monthly_expenses: dec!(2000), goal: None };
        let r = evaluate(&rules, &holdings, &input);
        assert_eq!(r.emergency.source, EmergencySource::Cash);
        assert_eq!(r.emergency.covered_months, Some(dec!(2.3)));
        assert_eq!(r.emergency.target, Some(dec!(12000)));
        assert_eq!(r.checks[0].ok, Some(false));
        // With an emergency-fund goal, its saved amount covers it (the same figure Obiettivi shows).
        let id = Uuid::now_v7();
        let input = EmergencyInput { monthly_expenses: dec!(2000), goal: Some((id, "Fondo".into(), dec!(12000))) };
        let r = evaluate(&rules, &holdings, &input);
        assert_eq!(r.emergency.source, EmergencySource::Goal);
        assert_eq!(r.emergency.covered_months, Some(dec!(6)));
        assert_eq!(r.checks[0].ok, Some(true));
        assert_eq!(r.checks[0].goal_id, Some(id));
    }
}
