//! Plans (4.1–4.5): versions with allocation targets (stock) and plan items (monthly flows), approvals and the
//! "Piano del mese" runs (D3).
//!
//! Decisions where the mockups disagree:
//! - **Plans are per account** (04-piani "Piano di conto o di famiglia?"). The personal account carries the history
//!   of 4.1: v1 "Primo PAC", v2 "Base + temi", v3 "Crescita 2026" (active, 12 items, 1.000 €/month) and the draft v4
//!   "Globale + Nasdaq 2027". A personal account has one holder, so v4 waits for Papà's own signature (the author
//!   signs like everyone else). The two-signature flow of 4.3 ("Approvazioni 1 di 2", Mamma pending) lives on the
//!   joint account, the only account where Mamma is a holder: its v2 "Famiglia 2027" is approved by Papà and pending
//!   for Mamma.
//! - **Targets sum to 100**: v3 targets are 38/44/12/4/2 (4.5 sliders: cushion 20 + Risparmio 18, FTSE 44, four
//!   themes × 3, crypto 4, trading 2), not the 98% of `PortfolioStore`.
//! - **v4 targets** follow the 4.3 table mapped onto the account's categories (MSCI World + Nasdaq + emerging 58 →
//!   ETF core, BTP + gold + liquidity 37 → Liquidità, crypto 5); the deltas then sum to zero.
//! - **The December run** follows 4.4 item by item; done items sum to 900 € (Home's "890 €" was a typo).
//!   Past months follow the 4.4 timeline: May, September and November are "missed" (manual items skipped, automatic
//!   PACs executed), so 8 of 11 months are complete.
//! - Trading is recorded on Revolut, where the trading positions are (2.2), not on Kraken.

use chrono::{Datelike, NaiveDate};
use entity::{allocation_targets, monthly_run_items, monthly_runs, plan_approvals, plan_items, plan_versions};
use rust_decimal::{Decimal, RoundingStrategy, dec};
use sea_orm::{ActiveModelTrait, ConnectionTrait, Set};
use uuid::Uuid;

use super::Ctx;
use crate::{
    domain::month,
    seed::{TODAY, at, date, ledger::day_in},
};

pub struct ItemSpec {
    pub label: &'static str,
    /// `spending`, `savings`, `investment`, `trading`.
    pub kind: &'static str,
    pub category: &'static str,
    pub ticker: Option<&'static str>,
    pub platform: &'static str,
    pub amount: Decimal,
    /// Automatic PAC day: always executed by the broker.
    pub pac_day: Option<u32>,
    /// Day the item is due when it is manual.
    pub due_day: u32,
    /// Demo holding the money goes to, when it is recorded as a transaction.
    pub holding: Option<&'static str>,
}

pub struct VersionSpec {
    pub account: &'static str,
    pub number: i32,
    pub name: &'static str,
    pub note: Option<&'static str>,
    pub status: &'static str,
    pub from: NaiveDate,
    pub to: Option<NaiveDate>,
    pub targets: Vec<(&'static str, Decimal)>,
    pub items: Vec<ItemSpec>,
    pub author: &'static str,
    pub created: NaiveDate,
    pub based_on: Option<i32>,
    /// (person, decision, method, decided on, comment).
    pub approvals: Vec<(&'static str, &'static str, Option<&'static str>, Option<NaiveDate>, Option<&'static str>)>,
}

impl VersionSpec {
    pub fn monthly(&self) -> Decimal {
        self.items.iter().map(|i| i.amount).sum()
    }

    /// Months the version was in force, up to the current one.
    pub fn months(&self) -> Vec<NaiveDate> {
        if !matches!(self.status, "active" | "archived") {
            return Vec::new();
        }
        let last = self.to.map_or(TODAY, |to| to.min(TODAY));
        (0..).map(|i| month::add(self.from, i)).take_while(|m| *m <= last).collect()
    }
}

fn item(
    label: &'static str,
    kind: &'static str,
    category: &'static str,
    ticker: Option<&'static str>,
    platform: &'static str,
    amount: Decimal,
    pac_day: Option<u32>,
    due_day: u32,
    holding: Option<&'static str>,
) -> ItemSpec {
    ItemSpec { label, kind, category, ticker, platform, amount, pac_day, due_day, holding }
}

pub fn versions() -> Vec<VersionSpec> {
    const TR: &str = "trade-republic";
    vec![
        VersionSpec {
            account: "personale",
            number: 1,
            name: "Primo PAC",
            note: Some("Il primo piano: un PAC sul mondo e un salvadanaio."),
            status: "archived",
            from: date(2024, 1, 1),
            to: Some(date(2025, 2, 28)),
            targets: vec![("liquidita", dec!(40)), ("etf-core", dec!(60))],
            items: vec![
                item(
                    "Risparmio Revolut",
                    "savings",
                    "liquidita",
                    None,
                    "revolut",
                    dec!(50),
                    None,
                    1,
                    Some("risparmio"),
                ),
                item(
                    "MSCI World",
                    "investment",
                    "etf-core",
                    Some("SWDA"),
                    "scalable",
                    dec!(100),
                    Some(5),
                    5,
                    Some("swda"),
                ),
            ],
            author: "papa",
            created: date(2023, 12, 28),
            based_on: None,
            approvals: vec![("papa", "approved", Some("password"), Some(date(2023, 12, 28)), None)],
        },
        VersionSpec {
            account: "personale",
            number: 2,
            name: "Base + temi",
            note: Some("Passaggio a FTSE All-World e primi ETF tematici."),
            status: "archived",
            from: date(2025, 3, 1),
            to: Some(date(2026, 2, 28)),
            targets: vec![
                ("liquidita", dec!(40)),
                ("etf-core", dec!(44)),
                ("tematici", dec!(10)),
                ("crypto", dec!(4)),
                ("trading", dec!(2)),
            ],
            items: vec![
                item("Spese variabili", "spending", "liquidita", None, "revolut", dec!(120), None, 1, None),
                item(
                    "Risparmio Revolut",
                    "savings",
                    "liquidita",
                    None,
                    "revolut",
                    dec!(60),
                    None,
                    1,
                    Some("risparmio"),
                ),
                item("FTSE All-World", "investment", "etf-core", Some("VWCE"), TR, dec!(10), Some(2), 2, Some("vwce")),
                item("Semiconduttori", "investment", "tematici", Some("SMH"), TR, dec!(15), None, 15, Some("smh")),
                item("Bitcoin", "investment", "crypto", Some("BTC"), "kraken", dec!(5), None, 10, Some("btc")),
                item("Trading", "trading", "trading", None, "revolut", dec!(15), None, 20, None),
            ],
            author: "papa",
            created: date(2025, 2, 22),
            based_on: Some(1),
            approvals: vec![("papa", "approved", Some("password"), Some(date(2025, 2, 22)), None)],
        },
        VersionSpec {
            account: "personale",
            number: 3,
            name: "Crescita 2026",
            note: Some("12 voci: FTSE al 44%, quattro temi al 3%, crypto L1 al 4%."),
            status: "active",
            from: date(2026, 3, 1),
            to: None,
            targets: vec![
                ("liquidita", dec!(38)),
                ("etf-core", dec!(44)),
                ("tematici", dec!(12)),
                ("crypto", dec!(4)),
                ("trading", dec!(2)),
            ],
            items: v3_items(),
            author: "papa",
            created: date(2026, 2, 20),
            based_on: Some(2),
            approvals: vec![("papa", "approved", Some("password"), Some(date(2026, 2, 20)), None)],
        },
        VersionSpec {
            account: "personale",
            number: 4,
            name: "Globale + Nasdaq 2027",
            note: Some(
                "Bozza di Papà: MSCI World, Nasdaq 100, emergenti, BTP e oro; via i temi. Le posizioni attuali non vengono vendute.",
            ),
            status: "pending_approval",
            from: date(2027, 1, 1),
            to: None,
            targets: vec![("liquidita", dec!(37)), ("etf-core", dec!(58)), ("crypto", dec!(5))],
            items: vec![
                item("MSCI World", "investment", "etf-core", Some("SWDA"), "scalable", dec!(350), Some(2), 2, None),
                item("Nasdaq 100", "investment", "etf-core", Some("CNDX"), "scalable", dec!(150), Some(2), 2, None),
                item("Mercati emergenti", "investment", "etf-core", Some("EIMI"), "scalable", dec!(80), None, 2, None),
                item("BTP Valore 2030", "savings", "liquidita", Some("BTPV30"), "fineco", dec!(70), None, 10, None),
                item("Bitcoin + Ethereum", "investment", "crypto", Some("BTC"), "kraken", dec!(50), None, 10, None),
                item("Oro fisico", "investment", "liquidita", Some("SGLD"), "trade-republic", dec!(30), None, 10, None),
                item("Liquidità e spese", "savings", "liquidita", None, "revolut", dec!(270), None, 1, None),
            ],
            author: "papa",
            created: date(2026, 12, 4),
            based_on: Some(3),
            approvals: vec![("papa", "pending", None, None, None)],
        },
        VersionSpec {
            account: "cointestato",
            number: 1,
            name: "Famiglia 2026",
            note: Some("Viaggio in Giappone, anticipo casa e un PAC sul mondo."),
            status: "active",
            from: date(2026, 1, 1),
            to: None,
            targets: vec![("liquidita", dec!(80)), ("etf-core", dec!(20))],
            items: joint_items(dec!(180), dec!(120), dec!(100)),
            author: "papa",
            created: date(2025, 12, 10),
            based_on: None,
            approvals: vec![
                ("papa", "approved", Some("password"), Some(date(2025, 12, 10)), None),
                ("mamma", "approved", Some("password"), Some(date(2025, 12, 11)), None),
            ],
        },
        VersionSpec {
            account: "cointestato",
            number: 2,
            name: "Famiglia 2027",
            note: Some("Più anticipo casa e più PAC dal 1 gennaio 2027."),
            status: "pending_approval",
            from: date(2027, 1, 1),
            to: None,
            targets: vec![("liquidita", dec!(75)), ("etf-core", dec!(25))],
            items: joint_items(dec!(180), dec!(200), dec!(120)),
            author: "papa",
            created: date(2026, 12, 4),
            based_on: Some(1),
            approvals: vec![
                ("papa", "approved", Some("password"), Some(date(2026, 12, 4)), Some("Approvato ora")),
                ("mamma", "pending", None, None, None),
            ],
        },
        child_plan("ethan", "PAC Ethan", dec!(100), dec!(90)),
        child_plan("carol", "PAC Carol", dec!(60), dec!(90)),
    ]
}

fn v3_items() -> Vec<ItemSpec> {
    const TR: &str = "trade-republic";
    vec![
        item("Spese variabili", "spending", "liquidita", None, "revolut", dec!(200), None, 1, None),
        item("Risparmio Revolut", "savings", "liquidita", None, "revolut", dec!(180), None, 1, Some("risparmio")),
        item("FTSE All-World", "investment", "etf-core", Some("VWCE"), TR, dec!(440), Some(2), 2, Some("vwce")),
        item("Cybersecurity", "investment", "tematici", Some("ISPY"), TR, dec!(30), Some(2), 2, Some("ispy")),
        item("Smart Grid", "investment", "tematici", Some("GRID"), TR, dec!(30), Some(2), 2, Some("grid")),
        item("Semiconduttori", "investment", "tematici", Some("SMH"), TR, dec!(30), None, 15, Some("smh")),
        item("Space Economy", "investment", "tematici", Some("UFO"), TR, dec!(30), None, 15, Some("ufo")),
        item("Bitcoin", "investment", "crypto", Some("BTC"), "kraken", dec!(20), None, 10, Some("btc")),
        item("Ethereum", "investment", "crypto", Some("ETH"), "kraken", dec!(10), None, 10, Some("eth")),
        item("Solana", "investment", "crypto", Some("SOL"), "kraken", dec!(6), None, 10, Some("sol")),
        item("Chainlink", "investment", "crypto", Some("LINK"), "kraken", dec!(4), None, 10, Some("link")),
        item("Trading", "trading", "trading", None, "revolut", dec!(20), None, 20, None),
    ]
}

fn joint_items(japan: Decimal, house: Decimal, world: Decimal) -> Vec<ItemSpec> {
    vec![
        item("Risparmio Giappone", "savings", "liquidita", Some("XEON"), "fineco", japan, None, 5, Some("xeon")),
        item("Anticipo casa", "savings", "liquidita", None, "fineco", house, None, 5, None),
        item(
            "FTSE All-World",
            "investment",
            "etf-core",
            Some("VWCE"),
            "fineco",
            world,
            Some(5),
            5,
            Some("vwce-cointestato"),
        ),
    ]
}

fn child_plan(account: &'static str, name: &'static str, pac: Decimal, equity: Decimal) -> VersionSpec {
    let holding = if account == "ethan" { "vwce-ethan" } else { "vwce-carol" };
    VersionSpec {
        account,
        number: 1,
        name,
        note: Some("PAC mensile dei tutori sul mondo; l'azionario scende con l'età."),
        status: "active",
        from: date(2026, 1, 1),
        to: None,
        targets: vec![("etf-core", equity), ("liquidita", Decimal::ONE_HUNDRED - equity)],
        items: vec![item(
            "FTSE All-World",
            "investment",
            "etf-core",
            Some("VWCE"),
            "fineco",
            pac,
            Some(5),
            5,
            Some(holding),
        )],
        author: "papa",
        created: date(2025, 12, 15),
        based_on: None,
        approvals: vec![
            ("papa", "approved", Some("password"), Some(date(2025, 12, 15)), None),
            ("mamma", "approved", Some("password"), Some(date(2025, 12, 15)), None),
        ],
    }
}

/// State of a plan item in a month (4.4 timeline and December list).
pub fn item_state(account: &str, month_start: NaiveDate, item: &ItemSpec) -> &'static str {
    if account != "personale" {
        return "done";
    }
    if month_start == month::start_of(TODAY) {
        return match item.label {
            "Spese variabili" | "Risparmio Revolut" | "FTSE All-World" | "Cybersecurity" | "Smart Grid" | "Trading" => {
                "done"
            }
            "Bitcoin" => "paused",
            _ => "todo",
        };
    }
    let missed = month_start.year() == 2026 && matches!(month_start.month(), 5 | 9 | 11);
    if missed && item.pac_day.is_none() && item.kind != "spending" { "skipped" } else { "done" }
}

/// Day the item's money moves in a month.
pub fn item_day(month_start: NaiveDate, item: &ItemSpec) -> NaiveDate {
    day_in(month_start, item.pac_day.unwrap_or(item.due_day))
}

/// Stable key linking a plan flow, its transaction and its monthly-run item.
pub fn link(account: &str, version: i32, label: &str, month_start: NaiveDate) -> String {
    format!("{account}:v{version}:{label}:{month_start}")
}

pub async fn insert_versions(db: &impl ConnectionTrait, ctx: &mut Ctx<'_>) -> anyhow::Result<()> {
    for v in versions() {
        let account = ctx.account(v.account)?;
        let based_on = match v.based_on {
            Some(n) => ctx.versions.get(&(v.account, n)).copied(),
            None => None,
        };
        let row = plan_versions::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account),
            number: Set(v.number),
            name: Set(v.name.into()),
            note: Set(v.note.map(Into::into)),
            status: Set(v.status.into()),
            monthly_amount: Set(v.monthly()),
            tolerance_pts: Set(dec!(2)),
            effective_from: Set(Some(v.from)),
            effective_to: Set(v.to),
            based_on_id: Set(based_on),
            created_by: Set(Some(ctx.person(v.author)?)),
            created_at: Set(at(v.created, 21, 0)),
            // Every version past the draft was sent for approval by its author, right after writing it.
            submitted_by: Set(if v.status == "draft" { None } else { Some(ctx.person(v.author)?) }),
            submitted_at: Set((v.status != "draft").then(|| at(v.created, 21, 0))),
        }
        .insert(db)
        .await?;
        ctx.versions.insert((v.account, v.number), row.id);

        let total: Decimal = v.targets.iter().map(|t| t.1).sum();
        anyhow::ensure!(total == Decimal::ONE_HUNDRED, "{} v{} targets sum to {total}", v.account, v.number);
        for (category, pct) in &v.targets {
            allocation_targets::ActiveModel {
                plan_version_id: Set(row.id),
                category_id: Set(ctx.category(v.account, category)?),
                target_pct: Set(*pct),
            }
            .insert(db)
            .await?;
        }

        let monthly = v.monthly();
        for (sort, it) in v.items.iter().enumerate() {
            let instrument_id = match it.ticker {
                Some(t) => Some(ctx.catalog.instrument(t)?),
                None => None,
            };
            let pct = (it.amount / monthly * Decimal::ONE_HUNDRED)
                .round_dp_with_strategy(4, RoundingStrategy::MidpointAwayFromZero);
            let item_row = plan_items::ActiveModel {
                id: Set(Uuid::now_v7()),
                plan_version_id: Set(row.id),
                kind: Set(it.kind.into()),
                label: Set(it.label.into()),
                category_id: Set(Some(ctx.category(v.account, it.category)?)),
                instrument_id: Set(instrument_id),
                platform_id: Set(Some(ctx.catalog.platform(it.platform)?)),
                pct: Set(Some(pct)),
                amount: Set(Some(it.amount)),
                pac_day: Set(it.pac_day.map(|d| d as i32)),
                sort: Set(sort as i32),
            }
            .insert(db)
            .await?;
            ctx.plan_items.insert((v.account, v.number, it.label), item_row.id);
        }

        for (person, decision, method, decided, comment) in &v.approvals {
            plan_approvals::ActiveModel {
                id: Set(Uuid::now_v7()),
                plan_version_id: Set(row.id),
                person_id: Set(ctx.person(person)?),
                decision: Set((*decision).into()),
                method: Set(method.map(Into::into)),
                comment: Set(comment.map(Into::into)),
                decided_at: Set(decided.map(|d| at(d, 21, 10))),
            }
            .insert(db)
            .await?;
        }
    }
    Ok(())
}

/// Monthly runs of the personal account for the last 12 months: closed Jan–Nov, open December (4.4).
pub async fn insert_runs(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let versions = versions();
    let current = month::start_of(TODAY);
    for offset in (0..12).rev() {
        let month_start = month::add(current, -offset);
        let Some(v) = versions.iter().find(|v| v.account == "personale" && v.months().contains(&month_start)) else {
            continue;
        };
        let run = monthly_runs::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(ctx.account("personale")?),
            plan_version_id: Set(ctx.versions[&("personale", v.number)]),
            month: Set(month_start),
            status: Set(if month_start == current { "open" } else { "closed" }.into()),
            total_amount: Set(v.monthly()),
            created_at: Set(at(month_start, 6, 0)),
        }
        .insert(db)
        .await?;
        for (sort, it) in v.items.iter().enumerate() {
            let state = item_state("personale", month_start, it);
            let day = item_day(month_start, it);
            let transaction_id = if state == "done" {
                ctx.tx_links.get(&link("personale", v.number, it.label, month_start)).copied()
            } else {
                None
            };
            monthly_run_items::ActiveModel {
                id: Set(Uuid::now_v7()),
                run_id: Set(run.id),
                plan_item_id: Set(Some(ctx.plan_item("personale", v.number, it.label)?)),
                label: Set(it.label.into()),
                kind: Set(it.kind.into()),
                category_id: Set(Some(ctx.category("personale", it.category)?)),
                amount: Set(it.amount),
                due_day: Set(Some(day.day() as i32)),
                state: Set(state.into()),
                source: Set("plan".into()),
                transaction_id: Set(transaction_id),
                done_at: Set((state == "done").then(|| at(day.min(TODAY), 9, 30))),
                sort: Set(sort as i32),
                ..Default::default()
            }
            .insert(db)
            .await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn december_matches_the_monthly_plan_screen() {
        let versions = versions();
        let v3 = versions.iter().find(|v| v.account == "personale" && v.number == 3).unwrap();
        assert_eq!(v3.items.len(), 12);
        assert_eq!(v3.monthly(), dec!(1000));
        let december = month::start_of(TODAY);
        let done: Decimal =
            v3.items.iter().filter(|i| item_state("personale", december, i) == "done").map(|i| i.amount).sum();
        assert_eq!(done, dec!(900));
        let done_count = v3.items.iter().filter(|i| item_state("personale", december, i) == "done").count();
        assert_eq!(done_count, 6);
    }

    #[test]
    fn targets_sum_to_100_and_v4_deltas_cancel_out() {
        for v in versions() {
            assert_eq!(v.targets.iter().map(|t| t.1).sum::<Decimal>(), dec!(100), "{} v{}", v.account, v.number);
        }
        assert_eq!(versions().iter().find(|v| v.number == 4).unwrap().monthly(), dec!(1000));
    }

    #[test]
    fn timeline_has_three_missed_months() {
        let versions = versions();
        let complete = (1..=11)
            .filter(|m| {
                let start = date(2026, *m, 1);
                let v = versions.iter().find(|v| v.account == "personale" && v.months().contains(&start)).unwrap();
                v.items.iter().all(|i| item_state("personale", start, i) == "done")
            })
            .count();
        assert_eq!(complete, 8);
    }
}
