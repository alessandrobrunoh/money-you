//! Background work of the portfolio module, called by the scheduler in `crate::jobs`. Both jobs are idempotent:
//! snapshots are upserts per day, and an alert is claimed with a conditional update before it notifies.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use chrono::{DateTime, Duration, FixedOffset, Utc};
use entity::{accounts, holdings, instruments, price_alerts};
use rust_decimal::Decimal;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect, TransactionTrait, sea_query::Expr};
use serde_json::json;
use uuid::Uuid;

use super::{
    alerts::{Readings, fires},
    summary,
};
use crate::{
    audit::{Actor, Event},
    routes::households::notify_account,
    state::AppState,
};

/// An alert that fired is not fired again for this long, even if the condition still holds.
pub const ALERT_REFIRE_AFTER: Duration = Duration::hours(24);

/// Take today's snapshot of every active, non-simulated account that has holdings (an account that never had any
/// has nothing to chart); returns how many were written. Re-running the same day overwrites with fresh values.
pub async fn snapshot_all(state: &AppState) -> anyhow::Result<usize> {
    let db = &state.db;
    let with_holdings: BTreeSet<Uuid> = holdings::Entity::find()
        .select_only()
        .column(holdings::Column::AccountId)
        .distinct()
        .into_tuple::<Uuid>()
        .all(db)
        .await?
        .into_iter()
        .collect();
    if with_holdings.is_empty() {
        return Ok(0);
    }
    let ids: Vec<Uuid> = accounts::Entity::find()
        .select_only()
        .column(accounts::Column::Id)
        .filter(accounts::Column::Status.eq("active"))
        .filter(accounts::Column::IsSimulated.eq(false))
        .filter(accounts::Column::Id.is_in(with_holdings))
        .into_tuple()
        .all(db)
        .await?;
    let mut written = 0;
    for account_id in ids {
        match summary::snapshot(db, account_id).await {
            Ok(_) => written += 1,
            Err(e) => tracing::warn!(%account_id, error = %e, "portfolio snapshot failed"),
        }
    }
    Ok(written)
}

/// Evaluate active price alerts against the latest quotes and weights. A firing alert gets `last_triggered_at` and
/// notifies everyone who can see the account, at most once every [`ALERT_REFIRE_AFTER`]; returns how many fired.
pub async fn check_alerts(state: &AppState) -> anyhow::Result<usize> {
    let db = &state.db;
    let now = Utc::now();
    let cutoff: DateTime<FixedOffset> = (now - ALERT_REFIRE_AFTER).into();
    let not_recent = || {
        Condition::any()
            .add(price_alerts::Column::LastTriggeredAt.is_null())
            .add(price_alerts::Column::LastTriggeredAt.lt(cutoff))
    };
    let due =
        price_alerts::Entity::find().filter(price_alerts::Column::Active.eq(true)).filter(not_recent()).all(db).await?;
    if due.is_empty() {
        return Ok(0);
    }
    let mut by_account: BTreeMap<Uuid, Vec<price_alerts::Model>> = BTreeMap::new();
    for a in due {
        by_account.entry(a.account_id).or_default().push(a);
    }
    let accounts: HashMap<Uuid, accounts::Model> = accounts::Entity::find()
        .filter(accounts::Column::Id.is_in(by_account.keys().copied().collect::<Vec<_>>()))
        .filter(accounts::Column::Status.is_in(["active", "closing"]))
        .all(db)
        .await?
        .into_iter()
        .map(|a| (a.id, a))
        .collect();
    let instrument_ids: BTreeSet<Uuid> = by_account.values().flatten().map(|a| a.instrument_id).collect();
    let instruments: HashMap<Uuid, instruments::Model> = instruments::Entity::find()
        .filter(instruments::Column::Id.is_in(instrument_ids))
        .all(db)
        .await?
        .into_iter()
        .map(|i| (i.id, i))
        .collect();

    let mut fired = 0;
    for (account_id, alerts) in by_account {
        let Some(account) = accounts.get(&account_id) else { continue };
        let readings = match Readings::load(db, account_id, alerts.iter().map(|a| a.instrument_id).collect()).await {
            Ok(r) => r,
            Err(e) => {
                tracing::warn!(%account_id, error = %e, "alert readings failed");
                continue;
            }
        };
        for alert in alerts {
            let current = readings.current(&alert);
            let Some(reading) = current.filter(|_| fires(&alert.kind, alert.threshold, current)) else { continue };
            let txn = db.begin().await?;
            let claimed = price_alerts::Entity::update_many()
                .col_expr(price_alerts::Column::LastTriggeredAt, Expr::value(DateTime::<FixedOffset>::from(now)))
                .filter(price_alerts::Column::Id.eq(alert.id))
                .filter(not_recent())
                .exec(&txn)
                .await?;
            if claimed.rows_affected == 0 {
                continue;
            }
            let instrument = instruments.get(&alert.instrument_id);
            let (title, body) = alert_message(&alert, instrument, &account.name, reading);
            let link = format!("/markets/{}", alert.instrument_id);
            notify_account(&txn, account_id, &title, &body, Some(&link)).await?;
            Event {
                household_id: account.household_id,
                account_id: Some(account_id),
                actor: Actor::System,
                action: "alert.triggered",
                subject_id: Some(alert.id),
                before: None,
                after: Some(json!({ "kind": alert.kind, "threshold": alert.threshold, "current": reading })),
            }
            .record(&txn)
            .await?;
            txn.commit().await?;
            fired += 1;
        }
    }
    Ok(fired)
}

/// Italian notification text for a fired alert.
fn alert_message(
    alert: &price_alerts::Model,
    instrument: Option<&instruments::Model>,
    account_name: &str,
    reading: Decimal,
) -> (String, String) {
    let name = instrument.map_or("Lo strumento", |i| i.name.as_str());
    let ticker = instrument.map_or("", |i| i.ticker.as_str());
    let title = if ticker.is_empty() { "Avviso di prezzo".to_owned() } else { format!("Avviso di prezzo · {ticker}") };
    let body = match alert.kind.as_str() {
        "below" => format!(
            "{name} è sceso a {} € (soglia {} €) · conto {account_name}",
            it_number(reading),
            it_number(alert.threshold)
        ),
        "above" => format!(
            "{name} è salito a {} € (soglia {} €) · conto {account_name}",
            it_number(reading),
            it_number(alert.threshold)
        ),
        _ => format!(
            "{name} pesa il {}% del portafoglio (soglia {}%) · conto {account_name}",
            it_number(reading),
            it_number(alert.threshold)
        ),
    };
    (title, body)
}

/// `1234.5` → `1.234,50` (Italian grouping, two decimals).
fn it_number(v: Decimal) -> String {
    let s = format!("{:.2}", v.round_dp(2));
    let (int, dec) = s.split_once('.').unwrap_or((&s, "00"));
    let (sign, digits) = int.strip_prefix('-').map_or(("", int), |d| ("-", d));
    let mut grouped = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(c);
    }
    format!("{sign}{grouped},{dec}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    #[test]
    fn italian_numbers() {
        assert_eq!(it_number(dec!(1234.5)), "1.234,50");
        assert_eq!(it_number(dec!(95)), "95,00");
        assert_eq!(it_number(dec!(1234567.891)), "1.234.567,89");
        assert_eq!(it_number(dec!(-1000)), "-1.000,00");
    }
}
