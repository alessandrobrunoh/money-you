//! Goals (6.1–6.3, 8.2 shared goals, 8.6) funded by plan items (D6). A goal's saved amount is a labelled share of
//! real holdings of the same account, so the sum of goals never exceeds what the account holds in the matching
//! categories ("ogni euro ha un solo obiettivo"), with a few percent of margin so ordinary market moves of the demo
//! prices don't push an account's goals above its patrimonio.
//!
//! Decisions where the mockups disagree (the goal mockups are dated February 2026, the demo's today is 6 Dec 2026):
//! - Fondo emergenza (7.200 €) + Giappone (1.860 €) exceeded the personal liquidity (4.630 €). Giappone moves to the
//!   joint account as in 6.1 ("Cointestato") and is funded by the joint plan's "Risparmio Giappone". The emergency
//!   fund holds 3.600 €; its target follows the personal account's risk rule (3 months of expenses, seeded here, the
//!   other limits as recommended) × the budget's monthly expenses (≈ 9.000 €), so it is 40% there with 140 €/month of
//!   "Risparmio Revolut" (H4: Rischio and Obiettivi read the same figure).
//! - MacBook (1.150 € saved from a 175 € Trading category) is funded by "Risparmio Revolut" (40 €/month) and holds
//!   1.050 € (37,5%, as the briefing says); its deadline moves to June 2027, still late at 40 €/month.
//! - Indipendenza keeps 450.000 € by 2051 with 300 €/month from FTSE All-World and two themes; the projection (≈
//!   212.000 € at 6%) is computed, so the goal reads as off track rather than "in linea".
//! - Shared goals of 8.2: "Università Ethan" (Ethan's account, 3.050 / 25.000 € = 12,2%, the computed value instead of
//!   the mockup's 18%; the account is worth 3.150 €) and "Anticipo casa" (joint account, 41%). "Futuro Carol" holds
//!   1.200 € of Carol's 1.240 €.

use chrono::NaiveDate;
use entity::{goal_contributions, goal_funding_sources, goals, risk_role_limits, risk_settings};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, ConnectionTrait, EntityTrait, Set};
use uuid::Uuid;

use super::Ctx;
use crate::{
    domain::{month, risk},
    seed::{TODAY, at, date},
};

struct GoalSpec {
    account: &'static str,
    name: &'static str,
    icon: &'static str,
    color: &'static str,
    kind: &'static str,
    target: Decimal,
    deadline: Option<NaiveDate>,
    policy: &'static str,
    expected_return: Decimal,
    saved: Decimal,
    achieved: Option<NaiveDate>,
    /// (plan version, plan item label, monthly amount).
    sources: Vec<(i32, &'static str, Decimal)>,
    /// First month of contributions.
    since: NaiveDate,
    created_by: &'static str,
}

fn specs() -> Vec<GoalSpec> {
    vec![
        GoalSpec {
            account: "personale",
            name: "Fondo emergenza",
            icon: "health_and_safety",
            color: "success",
            kind: "emergency_fund",
            // Shown target: 3 months of expenses (the personal account's risk rule) × the budget's monthly expenses.
            target: dec!(3600),
            deadline: Some(date(2030, 6, 1)),
            policy: "liquid",
            expected_return: dec!(2.25),
            saved: dec!(3600),
            achieved: None,
            sources: vec![(3, "Risparmio Revolut", dec!(140))],
            since: date(2024, 2, 1),
            created_by: "papa",
        },
        GoalSpec {
            account: "cointestato",
            name: "Giappone 2027",
            icon: "flight",
            color: "primary",
            kind: "standard",
            target: dec!(3000),
            deadline: Some(date(2027, 8, 1)),
            policy: "liquid",
            expected_return: dec!(2.0),
            saved: dec!(1860),
            achieved: None,
            sources: vec![(1, "Risparmio Giappone", dec!(180))],
            since: date(2026, 1, 1),
            created_by: "mamma",
        },
        GoalSpec {
            account: "personale",
            name: "MacBook Pro",
            icon: "laptop_mac",
            color: "warning",
            kind: "standard",
            target: dec!(2800),
            deadline: Some(date(2027, 6, 1)),
            policy: "liquid",
            expected_return: dec!(2.25),
            saved: dec!(1050),
            achieved: None,
            sources: vec![(3, "Risparmio Revolut", dec!(40))],
            since: date(2025, 3, 1),
            created_by: "papa",
        },
        GoalSpec {
            account: "personale",
            name: "Indipendenza",
            icon: "beach_access",
            color: "secondary",
            kind: "retirement",
            target: dec!(450000),
            deadline: Some(date(2051, 12, 1)),
            policy: "growth",
            expected_return: dec!(6),
            saved: dec!(844),
            achieved: None,
            sources: vec![
                (3, "FTSE All-World", dec!(260)),
                (3, "Cybersecurity", dec!(20)),
                (3, "Smart Grid", dec!(20)),
            ],
            since: date(2026, 9, 1),
            created_by: "papa",
        },
        GoalSpec {
            account: "cointestato",
            name: "Anticipo casa",
            icon: "home",
            color: "tertiary",
            kind: "standard",
            target: dec!(8000),
            deadline: Some(date(2030, 6, 1)),
            policy: "balanced",
            expected_return: dec!(3),
            saved: dec!(3280),
            achieved: None,
            sources: vec![(1, "Anticipo casa", dec!(120))],
            since: date(2026, 1, 1),
            created_by: "papa",
        },
        GoalSpec {
            account: "ethan",
            name: "Università Ethan",
            icon: "school",
            color: "success",
            kind: "standard",
            target: dec!(25000),
            deadline: Some(date(2038, 10, 1)),
            policy: "growth",
            expected_return: dec!(5),
            saved: dec!(3050),
            achieved: None,
            sources: vec![(1, "FTSE All-World", dec!(100))],
            since: date(2025, 12, 1),
            created_by: "papa",
        },
        GoalSpec {
            account: "carol",
            name: "Futuro Carol",
            icon: "child_care",
            color: "warning",
            kind: "standard",
            target: dec!(25000),
            deadline: Some(date(2041, 3, 1)),
            policy: "growth",
            expected_return: dec!(5),
            saved: dec!(1200),
            achieved: None,
            sources: vec![(1, "FTSE All-World", dec!(60))],
            since: date(2025, 12, 1),
            created_by: "papa",
        },
    ]
}

/// Papà's own risk rules: an emergency fund of 3 months of expenses instead of 6, the rest as recommended.
async fn insert_risk_rules(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let account = ctx.account("personale")?;
    let defaults = risk::defaults();
    risk_settings::ActiveModel {
        account_id: Set(account),
        emergency_fund_months: Set(dec!(3)),
        max_single_holding_pct: Set(defaults.max_single_holding_pct),
        profile_min: Set(defaults.profile_min),
        profile_max: Set(defaults.profile_max),
        updated_by: Set(Some(ctx.person("papa")?)),
        updated_at: Set(at(date(2025, 10, 28), 9, 0)),
    }
    .insert(db)
    .await?;
    for (role, max_pct) in defaults.role_limits {
        risk_role_limits::ActiveModel { account_id: Set(account), role: Set(role), max_pct: Set(max_pct) }
            .insert(db)
            .await?;
    }
    Ok(())
}

pub async fn insert(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    insert_risk_rules(db, ctx).await?;
    for g in specs() {
        let goal = goals::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(ctx.account(g.account)?),
            name: Set(g.name.into()),
            icon: Set(g.icon.into()),
            color: Set(g.color.into()),
            kind: Set(g.kind.into()),
            target_amount: Set(g.target),
            deadline: Set(g.deadline),
            holding_policy: Set(g.policy.into()),
            expected_return_pct: Set(g.expected_return),
            saved_amount: Set(g.saved),
            achieved_at: Set(g.achieved.map(|d| at(d, 9, 0))),
            archived_at: Set(None),
            created_by: Set(Some(ctx.person(g.created_by)?)),
            created_at: Set(at(g.since, 20, 0)),
        }
        .insert(db)
        .await?;

        for (version, label, monthly) in &g.sources {
            goal_funding_sources::ActiveModel {
                id: Set(Uuid::now_v7()),
                goal_id: Set(goal.id),
                plan_item_id: Set(Some(ctx.plan_item(g.account, *version, label)?)),
                label: Set((*label).into()),
                monthly_amount: Set(*monthly),
            }
            .insert(db)
            .await?;
        }

        let creator = ctx.person(g.created_by)?;
        let rows: Vec<goal_contributions::ActiveModel> = contributions(&g)
            .into_iter()
            .map(|(day, amount, note)| goal_contributions::ActiveModel {
                id: Set(Uuid::now_v7()),
                goal_id: Set(goal.id),
                day: Set(day),
                amount: Set(amount),
                note: Set(Some(note.into())),
                created_by: Set(Some(creator)),
                created_at: Set(at(day, 20, 0)),
                ..Default::default()
            })
            .collect();
        goal_contributions::Entity::insert_many(rows).exec_without_returning(db).await?;
    }
    Ok(())
}

/// Monthly allocations of the funding amount from `since`, plus an opening allocation so they sum to `saved`.
/// Reached goals spread the whole amount over the months up to the achievement date.
fn contributions(g: &GoalSpec) -> Vec<(NaiveDate, Decimal, &'static str)> {
    let monthly: Decimal = g.sources.iter().map(|s| s.2).sum();
    let end = g.achieved.unwrap_or(TODAY);
    let months: Vec<NaiveDate> = (0..).map(|i| month::add(g.since, i)).take_while(|m| *m <= end).collect();
    if monthly.is_zero() {
        let n = Decimal::from(months.len().max(1) as i64);
        let each = (g.saved / n).floor();
        let mut out: Vec<_> = months.iter().map(|m| (*m, each, "Accantonamento mensile")).collect();
        if let Some(last) = out.last_mut() {
            last.1 += g.saved - each * n;
        }
        return out;
    }
    let mut out = Vec::new();
    let mut total = Decimal::ZERO;
    for m in months.iter().rev() {
        if total + monthly > g.saved {
            break;
        }
        total += monthly;
        out.push((*m, monthly, "Dal piano del mese"));
    }
    out.reverse();
    if total < g.saved {
        out.insert(0, (g.since, g.saved - total, "Saldo iniziale"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contributions_add_up_to_the_saved_amount() {
        for g in specs() {
            let sum: Decimal = contributions(&g).iter().map(|c| c.1).sum();
            assert_eq!(sum, g.saved, "{}", g.name);
            assert!(contributions(&g).iter().all(|c| c.1 > Decimal::ZERO), "{}", g.name);
        }
    }

    #[test]
    fn goals_fit_in_the_accounts() {
        let liquid: Decimal =
            specs().iter().filter(|g| g.account == "personale" && g.policy == "liquid").map(|g| g.saved).sum();
        // Personal liquidity is 4.685,87 € (portfolio seed).
        assert!(liquid <= dec!(4685.87));
        let joint: Decimal = specs().iter().filter(|g| g.account == "cointestato").map(|g| g.saved).sum();
        assert!(joint <= dec!(8210));
        // Every account: goals within 97% of the patrimonio (`exceeds_wealth`), so demo price moves keep it valid.
        for (account, total) in super::super::portfolio::EXPECTED_TOTALS {
            let saved: Decimal = specs().iter().filter(|g| g.account == account).map(|g| g.saved).sum();
            assert!(saved <= total * dec!(0.97), "{account}: {saved} of {total}");
        }
    }
}
