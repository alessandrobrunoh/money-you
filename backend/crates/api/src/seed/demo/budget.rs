//! Budget, recurring costs and loans of the personal account (5.1–5.3), following D5:
//! `income − fixed costs − variable budget = available for the plan`.
//!
//! Decisions where the mockups disagree:
//! - With 2.480 € of income, 1.030 € of fixed costs and a 1.450 € variable budget nothing is left for the 1.000 € plan
//!   (5.1 shows "risparmio previsto 0 €"). The seed keeps the variable budget (1.450 €) and the plan (1.000 €) and
//!   raises the expected income to 3.800 € (salary 3.500 € + garage rent 300 €); fixed costs are computed from the
//!   recurring costs (≈ 1.341 €/month as a monthly equivalent), leaving ≈ 1.009 € for the plan.
//! - The "Casa" group of 5.2 is split into the schema's `home` (rent, condo fees), `utilities` (power, internet) and
//!   `insurance` groups; its 820 €/month total is unchanged.
//! - Category caps sum to 1.310 € against a 1.450 € budget: an "Altro" category with 140 € closes the gap.
//! - The car loan is 12.000 € at TAN 4,9% in 60 instalments, so the instalment is the computed 225,91 € (not 210 €);
//!   22 instalments are paid (first on 15 February 2025, last on 15 January 2030).
//! - Bollo titoli and capital-gain tax are computed by the tax module from holdings, not recurring costs; the
//!   investing subscriptions of 5.5 (TradingView, Il Sole 24 Ore, the app's Pro plan) and PAC fees are.
//! - "Today" is 6 December: December has 6 days of expenses; November is a full month with the 5.1 pattern
//!   (Svago over its cap).

use entity::{budget_categories, budget_months, expenses, loans, recurring_costs};
use rust_decimal::{Decimal, dec, prelude::ToPrimitive};
use sea_orm::{ActiveModelTrait, ConnectionTrait, EntityTrait, Set};
use uuid::Uuid;

use super::Ctx;
use crate::{
    domain::month,
    seed::{TODAY, at, date},
};

/// label, icon, monthly cap.
const CATEGORIES: [(&str, &str, Decimal); 7] = [
    ("Cibo e spesa", "restaurant", dec!(400)),
    ("Trasporti", "directions_car", dec!(200)),
    ("Svago", "sports_esports", dec!(140)),
    ("Shopping", "shopping_bag", dec!(250)),
    ("Salute", "health_and_safety", dec!(120)),
    ("Regali", "redeem", dec!(200)),
    ("Altro", "category", dec!(140)),
];

/// (month, day, category index, amount, description).
const EXPENSES: &[(u32, u32, usize, Decimal, &str)] = &[
    // November 2026, a complete month.
    (11, 2, 0, dec!(84.30), "Spesa settimanale · Esselunga"),
    (11, 3, 1, dec!(55.00), "Pieno di benzina"),
    (11, 5, 4, dec!(18.40), "Farmacia"),
    (11, 7, 2, dec!(42.00), "Cinema e pizza"),
    (11, 9, 0, dec!(91.75), "Spesa settimanale · Esselunga"),
    (11, 10, 1, dec!(39.00), "Abbonamento ATM"),
    (11, 12, 3, dec!(59.90), "Scarpe da corsa"),
    (11, 14, 2, dec!(68.00), "Concerto"),
    (11, 16, 0, dec!(102.10), "Spesa settimanale · Coop"),
    (11, 18, 6, dec!(36.00), "Lavanderia"),
    (11, 19, 1, dec!(48.00), "Pieno di benzina"),
    (11, 21, 2, dec!(55.00), "Cena fuori"),
    (11, 22, 5, dec!(30.00), "Regalo compleanno collega"),
    (11, 23, 0, dec!(73.45), "Spesa settimanale · Esselunga"),
    (11, 25, 4, dec!(23.60), "Visita oculistica (ticket)"),
    (11, 26, 3, dec!(36.10), "Libri"),
    (11, 27, 1, dec!(30.00), "Parcheggio e pedaggi"),
    (11, 28, 2, dec!(45.00), "Videogioco"),
    (11, 29, 6, dec!(28.00), "Ferramenta"),
    (11, 30, 0, dec!(34.40), "Mercato rionale"),
    // December 2026, up to today (6 December).
    (12, 1, 1, dec!(39.00), "Abbonamento ATM"),
    (12, 2, 0, dec!(88.20), "Spesa settimanale · Esselunga"),
    (12, 3, 4, dec!(12.50), "Farmacia"),
    (12, 4, 2, dec!(38.00), "Aperitivo"),
    (12, 5, 5, dec!(30.00), "Calendario dell'avvento"),
    (12, 6, 0, dec!(26.80), "Panetteria e frutta"),
];

pub async fn insert(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let account = ctx.account("personale")?;
    let papa = ctx.person("papa")?;

    for back in 0..6 {
        budget_months::ActiveModel {
            account_id: Set(account),
            month: Set(month::add(month::start_of(TODAY), -back)),
            expected_income: Set(dec!(3800)),
            variable_budget: Set(dec!(1450)),
        }
        .insert(db)
        .await?;
    }

    let mut category_ids = Vec::new();
    for (sort, (label, icon, cap)) in CATEGORIES.iter().enumerate() {
        let row = budget_categories::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account),
            label: Set((*label).into()),
            icon: Set((*icon).into()),
            monthly_cap: Set(*cap),
            sort: Set(sort as i32),
        }
        .insert(db)
        .await?;
        category_ids.push(row.id);
    }

    let rows: Vec<expenses::ActiveModel> = EXPENSES
        .iter()
        .map(|(m, d, cat, amount, description)| {
            let day = date(2026, *m, *d);
            expenses::ActiveModel {
                id: Set(Uuid::now_v7()),
                account_id: Set(account),
                budget_category_id: Set(category_ids.get(*cat).copied()),
                day: Set(day),
                amount: Set(*amount),
                description: Set((*description).into()),
                source: Set("sync".into()),
                created_by: Set(Some(papa)),
                created_at: Set(at(day, 19, 0)),
            }
        })
        .collect();
    expenses::Entity::insert_many(rows).exec_without_returning(db).await?;

    let principal = dec!(12000);
    let tan = dec!(4.9);
    let loan = loans::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account),
        title: Set("Finanziamento auto".into()),
        lender: Set("Banca · tasso fisso".into()),
        principal: Set(principal),
        tan_pct: Set(tan),
        taeg_pct: Set(dec!(5.6)),
        instalments: Set(60),
        instalment_amount: Set(instalment(principal, tan, 60)),
        first_due_date: Set(date(2025, 2, 15)),
        created_at: Set(at(date(2025, 1, 20), 18, 0)),
    }
    .insert(db)
    .await?;

    // (group, label, amount per occurrence, frequency, months, day, estimate, investment-related)
    let costs: [(&str, &str, Decimal, &str, &[i32], i32, bool, bool); 16] = [
        ("home", "Affitto", dec!(650), "monthly", &[], 1, false, false),
        ("home", "Spese condominiali", dec!(35), "monthly", &[], 1, false, false),
        ("utilities", "Luce e gas", dec!(95), "monthly", &[], 20, true, false),
        ("utilities", "Internet", dec!(25), "monthly", &[], 8, false, false),
        ("insurance", "Assicurazione casa", dec!(180), "annual", &[3], 15, false, false),
        ("taxes", "IRPEF saldo e acconti", dec!(920), "semiannual", &[6, 11], 30, true, false),
        ("taxes", "IMU / TARI", dec!(205), "semiannual", &[6, 12], 16, false, false),
        ("taxes", "Bollo auto", dec!(230), "annual", &[4], 30, false, false),
        ("subscriptions", "Streaming", dec!(96), "annual", &[9], 10, false, false),
        ("subscriptions", "Palestra", dec!(420), "annual", &[1], 10, false, false),
        ("subscriptions", "TradingView Essential", dec!(14.95), "monthly", &[], 12, false, true),
        ("subscriptions", "Money You · Pro", dec!(6.99), "monthly", &[], 3, false, true),
        ("subscriptions", "Il Sole 24 Ore digitale", dec!(35.88), "annual", &[10], 4, false, true),
        ("investing", "Commissioni PAC", dec!(5.70), "monthly", &[], 2, true, true),
        ("other", "Tagliando auto", dec!(180), "annual", &[5], 15, true, false),
        ("loans", "Finanziamento auto", instalment(principal, tan, 60), "monthly", &[], 15, false, false),
    ];
    for (group, label, amount, frequency, months, day, estimate, investing) in costs {
        recurring_costs::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account),
            cost_group: Set(group.into()),
            label: Set(label.into()),
            amount: Set(amount),
            frequency: Set(frequency.into()),
            due_months: Set(months.to_vec()),
            due_day: Set(Some(day)),
            is_estimate: Set(estimate),
            loan_id: Set((group == "loans").then_some(loan.id)),
            investment_related: Set(investing),
            active: Set(true),
            created_at: Set(at(date(2025, 1, 20), 18, 30)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

/// French amortisation: `P · r / (1 − (1 + r)^−n)` with `r = TAN / 12`, rounded to cents.
pub fn instalment(principal: Decimal, tan_pct: Decimal, n: i32) -> Decimal {
    let p = principal.to_f64().unwrap_or_default();
    let r = tan_pct.to_f64().unwrap_or_default() / 100.0 / 12.0;
    let value = if r == 0.0 { p / f64::from(n) } else { p * r / (1.0 - (1.0 + r).powi(-n)) };
    Decimal::from_f64_retain(value).unwrap_or_default().round_dp(2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn car_loan_instalment_is_computed() {
        assert_eq!(instalment(dec!(12000), dec!(4.9), 60), dec!(225.91));
    }

    #[test]
    fn caps_sum_to_the_variable_budget() {
        assert_eq!(CATEGORIES.iter().map(|c| c.2).sum::<Decimal>(), dec!(1450));
    }
}
