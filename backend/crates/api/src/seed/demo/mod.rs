//! The demo household of the mockups: Papà (owner), Mamma (co-owner of the joint account), Ethan (6) and Carol (3)
//! with their child accounts, plus a read-only accountant. See the report of each submodule for the decisions taken
//! where the mockups contradict each other.

mod agent;
mod budget;
mod family;
mod goals;
mod plans;
mod portfolio;

use std::collections::{BTreeMap, HashMap};

use chrono::NaiveDate;
use rust_decimal::Decimal;
use sea_orm::ConnectionTrait;
use uuid::Uuid;

use super::{catalog::Catalog, ledger::Ledger};

pub const OWNER_EMAIL: &str = "papa@demo.money-you.app";
pub const MAMMA_EMAIL: &str = "mamma@demo.money-you.app";
pub const DEMO_PASSWORD: &str = "demo-password";

/// Ids created so far, by the stable keys used in this module (`"personale"`, `"papa"`, `"vwce"`…).
pub struct Ctx<'a> {
    pub catalog: &'a Catalog,
    pub household: Uuid,
    pub users: HashMap<&'static str, Uuid>,
    pub persons: HashMap<&'static str, Uuid>,
    pub accounts: HashMap<&'static str, Uuid>,
    /// (account, category key) → id.
    pub categories: HashMap<(&'static str, &'static str), Uuid>,
    /// (account, version number) → id.
    pub versions: HashMap<(&'static str, i32), Uuid>,
    /// (account, version number, label) → id.
    pub plan_items: HashMap<(&'static str, i32, &'static str), Uuid>,
    pub connections: HashMap<(&'static str, &'static str), Uuid>,
    pub holdings: HashMap<&'static str, Uuid>,
    /// Holding key → (account, category, ledger), in insertion order.
    pub ledgers: BTreeMap<&'static str, (&'static str, &'static str, Ledger)>,
    /// Flow link → transaction id.
    pub tx_links: HashMap<String, Uuid>,
}

impl Ctx<'_> {
    fn id(map: &HashMap<&'static str, Uuid>, what: &str, key: &str) -> anyhow::Result<Uuid> {
        map.get(key).copied().ok_or_else(|| anyhow::anyhow!("demo seed: unknown {what} `{key}`"))
    }

    pub fn person(&self, key: &str) -> anyhow::Result<Uuid> {
        Self::id(&self.persons, "person", key)
    }

    pub fn account(&self, key: &str) -> anyhow::Result<Uuid> {
        Self::id(&self.accounts, "account", key)
    }

    pub fn category(&self, account: &'static str, key: &'static str) -> anyhow::Result<Uuid> {
        self.categories
            .get(&(account, key))
            .copied()
            .ok_or_else(|| anyhow::anyhow!("demo seed: unknown category `{key}` on `{account}`"))
    }

    pub fn plan_item(&self, account: &'static str, version: i32, label: &'static str) -> anyhow::Result<Uuid> {
        self.plan_items
            .get(&(account, version, label))
            .copied()
            .ok_or_else(|| anyhow::anyhow!("demo seed: unknown plan item `{label}` (v{version} of `{account}`)"))
    }

    /// Total, money paid in and value per category of an account at the end of `day`, from the ledgers.
    pub fn totals_on(&self, account: &str, day: NaiveDate) -> (Decimal, Decimal, BTreeMap<&'static str, Decimal>) {
        let mut by_category = BTreeMap::new();
        let (mut total, mut contributed) = (Decimal::ZERO, Decimal::ZERO);
        for (acct, category, ledger) in self.ledgers.values() {
            if *acct != account {
                continue;
            }
            let value = ledger.value_on(day, &self.catalog.prices);
            total += value;
            contributed += ledger.contributed_on(day);
            *by_category.entry(*category).or_default() += value;
        }
        (total, contributed, by_category)
    }
}

pub async fn insert(db: &impl ConnectionTrait, catalog: &Catalog) -> anyhow::Result<()> {
    let mut ctx = Ctx {
        catalog,
        household: Uuid::nil(),
        users: HashMap::new(),
        persons: HashMap::new(),
        accounts: HashMap::new(),
        categories: HashMap::new(),
        versions: HashMap::new(),
        plan_items: HashMap::new(),
        connections: HashMap::new(),
        holdings: HashMap::new(),
        ledgers: BTreeMap::new(),
        tx_links: HashMap::new(),
    };
    family::insert(db, &mut ctx).await?;
    plans::insert_versions(db, &mut ctx).await?;
    portfolio::insert(db, &mut ctx).await?;
    plans::insert_runs(db, &ctx).await?;
    budget::insert(db, &ctx).await?;
    goals::insert(db, &ctx).await?;
    agent::insert(db, &ctx).await?;
    portfolio::verify(db, &ctx).await?;
    Ok(())
}
