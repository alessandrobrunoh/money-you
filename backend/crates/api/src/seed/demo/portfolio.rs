//! Portfolio (2.1–2.6, 3.1–3.4): connections, holdings, transactions, PAC, snapshots and price alerts.
//!
//! One set of positions per account (D4). The mockups have four portfolios for the personal account (Home/2.2,
//! 3.3/3.4, 2.5/2.6 and the risk page); the seed keeps:
//! - the **totals and category weights of Home** (12.480,35 €; 37,5 / 41,6 / 12,8 / 6,3 / 1,8 %, which is the store's
//!   37,1 / 41,2 / 12,4 / 5,9 / 1,4 plus the 2 points it was missing, and matches the risk page and 4.6), so adherence
//!   computes to 94 with deviations −0,5 / −2,4 / +0,8 / +2,3 / −0,2 as shown in 2.2;
//! - the **platforms and instruments of 3.3 and the plan** (Trade Republic, Kraken, Revolut; VWCE, the four themes of
//!   the plan, BTC/ETH/SOL/LINK, the Revolut current and savings accounts) with values close to 3.3, plus the three
//!   single stocks on Revolut of 2.2 for the trading category;
//! - Fineco and Illimity (the "Fineco · Binance · Illimity" caption of the personal account) move to the joint
//!   account and Binance to Mamma's account, since one account cannot have both sets of platforms.
//!
//! Quantities and average prices come from the transaction history (plan flows + one opening transaction), so
//! `quantity × quote` reproduces the values exactly.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use entity::{connections, holdings, portfolio_snapshots, price_alerts, recurring_investments, transactions};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, ConnectionTrait, EntityTrait, Set};
use serde_json::json;
use uuid::Uuid;

use super::{Ctx, plans};
use crate::{
    domain::{month, valuation},
    seed::{
        TODAY, at, date,
        ledger::{self, Flow, Kind, Opening},
    },
};

struct HoldingSpec {
    key: &'static str,
    account: &'static str,
    platform: &'static str,
    category: &'static str,
    name: &'static str,
    location: &'static str,
    kind: Kind,
    interest_rate: Option<Decimal>,
    target: Decimal,
    opening: Option<Opening>,
    flows: Vec<Flow>,
    close: Option<(NaiveDate, &'static str)>,
}

fn security(ticker: &'static str) -> Kind {
    Kind::Security { ticker }
}

fn opening(day: NaiveDate, kind: &'static str, note: &'static str) -> Option<Opening> {
    Some(Opening { day, kind, note, fees: Decimal::ZERO, withdrawal: None })
}

fn buy(day: NaiveDate, note: &'static str, fees: Decimal) -> Option<Opening> {
    Some(Opening { day, kind: "buy", note, fees, withdrawal: None })
}

fn h(
    key: &'static str,
    account: &'static str,
    platform: &'static str,
    category: &'static str,
    name: &'static str,
    location: &'static str,
    kind: Kind,
    target: Decimal,
    opening: Option<Opening>,
) -> HoldingSpec {
    HoldingSpec {
        key,
        account,
        platform,
        category,
        name,
        location,
        kind,
        interest_rate: None,
        target,
        opening,
        flows: Vec::new(),
        close: None,
    }
}

/// Every demo holding. Values per account: personal 12.480,35 · joint 8.210 · Ethan 3.150 · Mamma 6.000 · Carol
/// 1.240 (8.1/8.2), sandbox empty.
fn holdings_specs() -> Vec<HoldingSpec> {
    const TR: &str = "trade-republic";
    let p = "personale";
    let mut risparmio = h(
        "risparmio",
        p,
        "revolut",
        "liquidita",
        "Risparmio",
        "Conto deposito · Salvadanaio",
        Kind::Deposit { rate_pct: dec!(2.25), pays_monthly: true },
        dec!(2139.87),
        None,
    );
    risparmio.interest_rate = Some(dec!(2.25));
    risparmio.opening = Some(Opening {
        day: date(2024, 1, 2),
        kind: "deposit",
        note: "Apertura salvadanaio",
        fees: Decimal::ZERO,
        withdrawal: Some((date(2025, 7, 25), "Prelievo per le vacanze")),
    });

    let mut swda = h("swda", p, "scalable", "etf-core", "MSCI World", "PAC", security("SWDA"), Decimal::ZERO, None);
    swda.close = Some((date(2025, 2, 20), "Vendita per l'anticipo dell'auto"));

    let mut nvda = h(
        "nvda",
        p,
        "revolut",
        "trading",
        "NVIDIA",
        "Azioni",
        security("NVDA"),
        dec!(91.44),
        buy(date(2026, 4, 15), "Acquisto", dec!(1)),
    );
    nvda.flows.push(Flow::new(date(2026, 10, 7), "buy", dec!(20)).fees(dec!(1)).note("Acquisto"));

    let mut illimity = h(
        "illimity",
        "cointestato",
        "illimity",
        "liquidita",
        "Conto deposito Illimity",
        "Vincolato 12 mesi · 3,25%",
        Kind::Deposit { rate_pct: dec!(3.25), pays_monthly: false },
        dec!(3000),
        opening(date(2025, 12, 1), "deposit", "Vincolo 12 mesi"),
    );
    illimity.interest_rate = Some(dec!(3.25));

    let mut vwce_ethan = h(
        "vwce-ethan",
        "ethan",
        "fineco",
        "etf-core",
        "FTSE All-World",
        "PAC",
        security("VWCE"),
        dec!(2880),
        opening(date(2025, 12, 15), "transfer_in", "Trasferito dal libretto di risparmio"),
    );
    vwce_ethan.flows.push(Flow::new(date(2026, 10, 14), "gift", dec!(300)).note("Regalo di compleanno · Nonna Carla"));
    vwce_ethan.flows.push(Flow::new(date(2026, 10, 20), "gift", dec!(150)).note("Regalo · Zio Marco"));

    let mut vwce_carol = h(
        "vwce-carol",
        "carol",
        "fineco",
        "etf-core",
        "FTSE All-World",
        "PAC",
        security("VWCE"),
        dec!(1100),
        opening(date(2025, 12, 15), "transfer_in", "Trasferito dal libretto di risparmio"),
    );
    vwce_carol.flows.push(Flow::new(date(2025, 12, 24), "gift", dec!(200)).note("Regalo di Natale · Nonna Carla"));

    let mut swda_mamma = h(
        "swda-mamma",
        "mamma",
        "scalable",
        "etf-core",
        "MSCI World",
        "Deposito",
        security("SWDA"),
        dec!(3000),
        buy(date(2025, 3, 10), "Acquisto", dec!(0.99)),
    );
    swda_mamma.flows.push(Flow::new(date(2025, 9, 10), "buy", dec!(800)).fees(dec!(0.99)).note("Acquisto"));
    swda_mamma.flows.push(Flow::new(date(2026, 3, 10), "buy", dec!(600)).fees(dec!(0.99)).note("Acquisto"));

    vec![
        // Personale · Revolut (liquidity 4.685,87 € = 37,5%).
        h(
            "spese",
            p,
            "revolut",
            "liquidita",
            "Spese mensili",
            "Conto corrente · EUR",
            Kind::Cash,
            dec!(2546),
            opening(date(2024, 1, 1), "value_update", "Saldo iniziale"),
        ),
        risparmio,
        // Personale · Trade Republic (ETF core 5.197,57 € = 41,6%; themes 1.591,74 € = 12,8%).
        h(
            "vwce",
            p,
            TR,
            "etf-core",
            "FTSE All-World",
            "Deposito",
            security("VWCE"),
            dec!(5197.57),
            opening(date(2025, 3, 3), "transfer_in", "Trasferimento titoli in ingresso"),
        ),
        h(
            "ispy",
            p,
            TR,
            "tematici",
            "Cybersecurity",
            "PAC",
            security("ISPY"),
            dec!(429.44),
            buy(date(2026, 2, 24), "Primo acquisto", dec!(1)),
        ),
        h(
            "grid",
            p,
            TR,
            "tematici",
            "Smart Grid",
            "PAC",
            security("GRID"),
            dec!(361.91),
            buy(date(2026, 2, 24), "Primo acquisto", dec!(1)),
        ),
        h(
            "smh",
            p,
            TR,
            "tematici",
            "Semiconduttori",
            "Deposito",
            security("SMH"),
            dec!(481),
            buy(date(2025, 3, 4), "Primo acquisto", dec!(1)),
        ),
        h(
            "ufo",
            p,
            TR,
            "tematici",
            "Space Economy",
            "Deposito",
            security("UFO"),
            dec!(319.39),
            buy(date(2025, 3, 4), "Primo acquisto", dec!(1)),
        ),
        // Personale · Kraken (crypto 780,52 € = 6,3%).
        h(
            "btc",
            p,
            "kraken",
            "crypto",
            "Bitcoin",
            "Wallet Layer 1",
            security("BTC"),
            dec!(530.93),
            buy(date(2024, 3, 5), "Primo acquisto", Decimal::ZERO),
        ),
        h(
            "eth",
            p,
            "kraken",
            "crypto",
            "Ethereum",
            "Spot",
            security("ETH"),
            dec!(149.81),
            buy(date(2025, 4, 14), "Primo acquisto", Decimal::ZERO),
        ),
        h(
            "sol",
            p,
            "kraken",
            "crypto",
            "Solana",
            "Staking",
            security("SOL"),
            dec!(62.38),
            buy(date(2025, 2, 9), "Primo acquisto", Decimal::ZERO),
        ),
        h(
            "link",
            p,
            "kraken",
            "crypto",
            "Chainlink",
            "Spot",
            security("LINK"),
            dec!(37.40),
            buy(date(2025, 1, 11), "Primo acquisto", Decimal::ZERO),
        ),
        // Personale · Revolut single stocks (trading 224,65 € = 1,8%; 4 orders at 1 € each, 2.2).
        nvda,
        h(
            "aapl",
            p,
            "revolut",
            "trading",
            "Apple",
            "Azioni",
            security("AAPL"),
            dec!(79.44),
            buy(date(2026, 6, 10), "Acquisto", dec!(1)),
        ),
        h(
            "enel",
            p,
            "revolut",
            "trading",
            "Enel",
            "Azioni",
            security("ENEL"),
            dec!(53.77),
            buy(date(2026, 8, 20), "Acquisto", dec!(1)),
        ),
        // Personale · v1 PAC on Scalable, sold in February 2025 (closed).
        swda,
        // Cointestato (8.210 €): Illimity + Fineco liquidity, XEON for Japan, a world PAC.
        illimity,
        h(
            "fineco-cointestato",
            "cointestato",
            "fineco",
            "liquidita",
            "Conto corrente Fineco",
            "Conto cointestato · fondo spese",
            Kind::Cash,
            dec!(1200),
            opening(date(2025, 6, 1), "value_update", "Saldo iniziale"),
        ),
        h(
            "xeon",
            "cointestato",
            "fineco",
            "liquidita",
            "XEON · ETF monetario",
            "Xtrackers €STR",
            security("XEON"),
            dec!(2210),
            buy(date(2025, 12, 10), "Primo acquisto", dec!(2.95)),
        ),
        h(
            "vwce-cointestato",
            "cointestato",
            "fineco",
            "etf-core",
            "FTSE All-World",
            "PAC",
            security("VWCE"),
            dec!(1800),
            buy(date(2025, 12, 10), "Primo acquisto", dec!(2.95)),
        ),
        // Conto Ethan (3.150 €) and Conto Carol (1.240 €).
        vwce_ethan,
        h(
            "cash-ethan",
            "ethan",
            "fineco",
            "liquidita",
            "Conto Ethan",
            "Conto minori",
            Kind::Cash,
            dec!(270),
            opening(date(2025, 12, 1), "value_update", "Saldo iniziale"),
        ),
        vwce_carol,
        h(
            "cash-carol",
            "carol",
            "fineco",
            "liquidita",
            "Conto Carol",
            "Conto minori",
            Kind::Cash,
            dec!(140),
            opening(date(2025, 12, 1), "value_update", "Saldo iniziale"),
        ),
        // Mamma (6.000 €): Intesa, Scalable, Binance.
        h(
            "intesa",
            "mamma",
            "intesa",
            "liquidita",
            "Conto corrente Intesa",
            "Conto corrente",
            Kind::Cash,
            dec!(2400),
            opening(date(2025, 1, 1), "value_update", "Saldo iniziale"),
        ),
        swda_mamma,
        h(
            "eth-mamma",
            "mamma",
            "binance",
            "crypto",
            "Ethereum",
            "Spot",
            security("ETH"),
            dec!(600),
            buy(date(2025, 6, 2), "Acquisto", dec!(0.6)),
        ),
    ]
}

/// Connections per account: platform, method, status, last sync, PSD2 consent expiry, read-only key.
fn connection_specs() -> Vec<(&'static str, &'static str, &'static str, &'static str, NaiveDate, Option<NaiveDate>)> {
    vec![
        // Kraken synced 4 minutes ago, Trade Republic's last CSV is 34 days old (7.5 "dati fermi da 34 giorni").
        ("personale", "kraken", "api_key", "active", TODAY, None),
        ("personale", "revolut", "psd2", "active", TODAY, Some(date(2027, 3, 14))),
        ("personale", "trade-republic", "csv", "active", date(2026, 11, 2), None),
        ("personale", "scalable", "csv", "disconnected", date(2025, 2, 20), None),
        ("cointestato", "fineco", "psd2", "active", TODAY, Some(date(2027, 5, 30))),
        ("cointestato", "illimity", "manual", "active", date(2025, 12, 1), None),
        ("ethan", "fineco", "psd2", "active", TODAY, Some(date(2027, 5, 30))),
        ("carol", "fineco", "psd2", "active", TODAY, Some(date(2027, 5, 30))),
        ("mamma", "intesa", "psd2", "active", date(2026, 12, 5), Some(date(2027, 2, 1))),
        ("mamma", "scalable", "csv", "active", date(2026, 11, 15), None),
        ("mamma", "binance", "api_key", "active", TODAY, None),
    ]
}

fn tx_source(method: Option<&str>) -> &'static str {
    match method {
        Some("api_key" | "psd2" | "wallet") => "sync",
        Some("csv" | "screenshot_ai") => "import",
        _ => "manual",
    }
}

/// Plan flows reaching a holding, from every version in force (see `plans::item_state`).
fn plan_flows(holding: &HoldingSpec) -> Vec<Flow> {
    let mut flows = Vec::new();
    for v in plans::versions().iter().filter(|v| v.account == holding.account) {
        for month_start in v.months() {
            for it in v.items.iter().filter(|i| i.holding == Some(holding.key)) {
                let day = plans::item_day(month_start, it);
                if day > TODAY || plans::item_state(v.account, month_start, it) != "done" {
                    continue;
                }
                let kind = match (holding.kind, it.pac_day) {
                    (Kind::Security { .. }, Some(_)) => "pac",
                    (Kind::Security { .. }, None) => "buy",
                    _ => "deposit",
                };
                let note = match kind {
                    "pac" => "PAC mensile".to_owned(),
                    "deposit" => "Versamento da Spese mensili".to_owned(),
                    _ => format!("Piano {} · {}", v.name, it.label),
                };
                let fees = if kind == "buy" && holding.platform == "trade-republic" { dec!(1) } else { Decimal::ZERO };
                flows.push(Flow::new(day, kind, it.amount).fees(fees).note(note).link(plans::link(
                    v.account,
                    v.number,
                    it.label,
                    month_start,
                )));
            }
        }
    }
    flows
}

pub async fn insert(db: &impl ConnectionTrait, ctx: &mut Ctx<'_>) -> anyhow::Result<()> {
    for (account, platform, method, status, last_sync, consent) in connection_specs() {
        let synced = if last_sync == TODAY { at(TODAY, 9, 56) } else { at(last_sync, 18, 0) };
        let row = connections::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(ctx.account(account)?),
            platform_id: Set(ctx.catalog.platform(platform)?),
            method: Set(method.into()),
            status: Set(status.into()),
            secret_ref: Set((method == "api_key").then(|| format!("vault://demo/{account}/{platform}"))),
            verified_read_only: Set(method == "api_key"),
            last_sync_at: Set(Some(synced)),
            consent_expires_at: Set(consent.map(|d| at(d, 23, 59))),
            created_at: Set(at(date(2025, 12, 1).min(last_sync), 20, 0)),
        }
        .insert(db)
        .await?;
        ctx.connections.insert((account, platform), row.id);
    }
    let methods: BTreeMap<(&str, &str), &str> =
        connection_specs().into_iter().map(|(a, p, m, ..)| ((a, p), m)).collect();

    for mut spec in holdings_specs() {
        let mut flows = plan_flows(&spec);
        flows.append(&mut spec.flows);
        let ledger_spec = ledger::Spec {
            kind: spec.kind,
            target: spec.target,
            opening: spec.opening.clone(),
            flows,
            close: spec.close,
            label: spec.key,
        };
        let book = ledger::build(&ledger_spec, &ctx.catalog.prices)?;
        let first_day = book.txs.first().map_or(TODAY, |t| t.day);
        let (kind, instrument_id) = match spec.kind {
            Kind::Security { ticker } => ("security", Some(ctx.catalog.instrument(ticker)?)),
            Kind::Deposit { .. } => ("deposit", None),
            Kind::Cash => ("cash", None),
        };
        let account_id = ctx.account(spec.account)?;
        let row = holdings::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account_id),
            platform_id: Set(Some(ctx.catalog.platform(spec.platform)?)),
            connection_id: Set(ctx.connections.get(&(spec.account, spec.platform)).copied()),
            instrument_id: Set(instrument_id),
            category_id: Set(ctx.category(spec.account, spec.category)?),
            name: Set(spec.name.into()),
            location: Set(spec.location.into()),
            kind: Set(kind.into()),
            quantity: Set(book.quantity),
            avg_price: Set(book.avg_price),
            balance: Set(book.balance),
            manual_value: Set(None),
            interest_rate: Set(spec.interest_rate),
            closed_at: Set(book.closed_on.map(|d| at(d, 17, 0))),
            created_at: Set(at(first_day, 8, 0)),
            updated_at: Set(at(TODAY, 9, 56)),
        }
        .insert(db)
        .await?;
        ctx.holdings.insert(spec.key, row.id);

        let source = tx_source(methods.get(&(spec.account, spec.platform)).copied());
        let creator = if spec.account == "mamma" { ctx.person("mamma")? } else { ctx.person("papa")? };
        let mut rows = Vec::with_capacity(book.txs.len());
        for tx in &book.txs {
            let id = Uuid::now_v7();
            if let Some(link) = &tx.link {
                ctx.tx_links.insert(link.clone(), id);
            }
            rows.push(transactions::ActiveModel {
                id: Set(id),
                account_id: Set(account_id),
                holding_id: Set(row.id),
                kind: Set(tx.kind.into()),
                trade_date: Set(tx.day),
                quantity: Set(tx.quantity),
                unit_price: Set(tx.unit_price),
                amount: Set(tx.amount),
                fees: Set(tx.fees),
                taxes: Set(if tx.kind == "interest" { ledger::money(tx.amount * dec!(0.26)) } else { Decimal::ZERO }),
                note: Set(tx.note.clone()),
                source: Set(source.into()),
                external_id: Set(None),
                created_by: Set(Some(creator)),
                created_at: Set(at(tx.day, 9, 30)),
            });
        }
        for chunk in rows.chunks(500) {
            transactions::Entity::insert_many(chunk.to_vec()).exec_without_returning(db).await?;
        }
        ctx.ledgers.insert(spec.key, (spec.account, spec.category, book));
    }

    recurring(db, ctx).await?;
    snapshots(db, ctx).await?;
    alerts(db, ctx).await?;
    Ok(())
}

/// Automatic PACs (3.3 "PAC mensile", 4.4 "PAC 2 dic").
async fn recurring(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let pacs: [(&str, &str, &str, Decimal, i32, bool, NaiveDate); 7] = [
        ("personale", "VWCE", "trade-republic", dec!(440), 2, true, date(2026, 2, 24)),
        ("personale", "ISPY", "trade-republic", dec!(30), 2, true, date(2026, 2, 24)),
        ("personale", "GRID", "trade-republic", dec!(30), 2, true, date(2026, 2, 24)),
        ("personale", "SWDA", "scalable", dec!(100), 5, false, date(2023, 12, 28)),
        ("cointestato", "VWCE", "fineco", dec!(100), 5, true, date(2025, 12, 10)),
        ("ethan", "VWCE", "fineco", dec!(100), 5, true, date(2025, 12, 15)),
        ("carol", "VWCE", "fineco", dec!(60), 5, true, date(2025, 12, 15)),
    ];
    for (account, ticker, platform, amount, day, active, created) in pacs {
        recurring_investments::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(ctx.account(account)?),
            instrument_id: Set(ctx.catalog.instrument(ticker)?),
            platform_id: Set(Some(ctx.catalog.platform(platform)?)),
            amount: Set(amount),
            day_of_month: Set(day),
            active: Set(active),
            created_at: Set(at(created, 21, 0)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

/// Month-end snapshots for the last 12 months plus today, computed from the same ledgers.
async fn snapshots(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let current = month::start_of(TODAY);
    let days: Vec<NaiveDate> = (1..=11)
        .rev()
        .filter_map(|back| month::add(current, -back + 1).pred_opt())
        .chain(std::iter::once(TODAY))
        .collect();
    for account in ["personale", "cointestato", "ethan", "mamma", "carol"] {
        let mut rows = Vec::new();
        for day in &days {
            let (total, contributed, by_category) = ctx.totals_on(account, *day);
            if total.is_zero() {
                continue;
            }
            rows.push(portfolio_snapshots::ActiveModel {
                account_id: Set(ctx.account(account)?),
                day: Set(*day),
                total_value: Set(total),
                net_contributions: Set(contributed),
                by_category: Set(json!(by_category)),
            });
        }
        portfolio_snapshots::Entity::insert_many(rows).exec_without_returning(db).await?;
    }
    Ok(())
}

/// Price alerts of 2.6, thresholds rescaled to the realistic prices.
async fn alerts(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let alerts: [(&str, &str, Decimal, bool); 9] = [
        ("VWCE", "below", dec!(120), true),
        ("ISPY", "above", dec!(29.5), false),
        ("SMH", "below", dec!(44), true),
        ("SMH", "above", dec!(55), false),
        ("BTC", "below", dec!(80000), true),
        ("BTC", "above", dec!(110000), true),
        ("BTC", "weight", dec!(5), false),
        ("ETH", "below", dec!(3000), true),
        ("LINK", "above", dec!(16), true),
    ];
    for (ticker, kind, threshold, active) in alerts {
        price_alerts::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(ctx.account("personale")?),
            instrument_id: Set(ctx.catalog.instrument(ticker)?),
            kind: Set(kind.into()),
            threshold: Set(threshold),
            active: Set(active),
            last_triggered_at: Set(None),
            created_at: Set(at(date(2026, 9, 14), 20, 30)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

/// Expected totals (8.1/8.2) and the personal adherence of Home (2.1).
pub const EXPECTED_TOTALS: [(&str, Decimal); 6] = [
    ("personale", dec!(12480.35)),
    ("cointestato", dec!(8210)),
    ("ethan", dec!(3150)),
    ("mamma", dec!(6000)),
    ("carol", dec!(1240)),
    ("prova", dec!(0)),
];

/// Fail the seed (and roll back) if the computed valuation drifts from the numbers above.
pub async fn verify(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    for (account, expected) in EXPECTED_TOTALS {
        let v = valuation::load(db, ctx.account(account)?).await.map_err(|e| anyhow::anyhow!("{e}"))?;
        anyhow::ensure!(v.total() == expected, "demo {account}: total {} != {expected}", v.total());
    }
    let personal = valuation::load(db, ctx.account("personale")?).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    anyhow::ensure!(
        personal.allocation.adherence_pct == Some(dec!(94)),
        "demo personale: adherence {:?} != 94",
        personal.allocation.adherence_pct
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seed::market::{self, PriceBook};

    /// Every ledger builds (positive openings, exact values) and accounts add up to the expected totals.
    #[test]
    fn ledgers_reproduce_the_account_totals() {
        let prices = PriceBook::generate(&market::instruments());
        let mut totals: BTreeMap<&str, Decimal> = BTreeMap::new();
        for mut spec in holdings_specs() {
            let mut flows = plan_flows(&spec);
            flows.append(&mut spec.flows);
            let ledger_spec = ledger::Spec {
                kind: spec.kind,
                target: spec.target,
                opening: spec.opening.clone(),
                flows,
                close: spec.close,
                label: spec.key,
            };
            let book = ledger::build(&ledger_spec, &prices).unwrap_or_else(|e| panic!("{}: {e}", spec.key));
            let value = book.value_on(TODAY, &prices);
            *totals.entry(spec.account).or_default() += value;
        }
        for (account, expected) in EXPECTED_TOTALS {
            assert_eq!(totals.get(account).copied().unwrap_or_default(), expected, "{account}");
        }
    }
}
