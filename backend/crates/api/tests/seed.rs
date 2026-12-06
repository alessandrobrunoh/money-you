//! Demo seed against the real database: idempotent, the demo owner can sign in, and the valuation engine reproduces
//! the mockups' totals and adherence from the inserted rows.

mod common;

use api::{
    domain::valuation,
    seed::{self, DEMO_PASSWORD, MAMMA_EMAIL, OWNER_EMAIL},
};
use axum::http::{Method, StatusCode};
use common::TestApp;
use std::collections::BTreeSet;

use entity::{
    accounts, agent_runs, expenses, goals, instruments, persons, plan_versions, price_bars, reports, transactions,
    users,
};
use rust_decimal::{Decimal, dec};
use sea_orm::{ColumnTrait, DatabaseConnection, EntityTrait, PaginatorTrait, QueryFilter};
use serde_json::{Value, json};
use tokio::sync::OnceCell;
use uuid::Uuid;

static SEEDED: OnceCell<()> = OnceCell::const_new();

/// Seed once per test binary (test functions run concurrently on the shared database).
async fn seeded() -> TestApp {
    let app = TestApp::new().await;
    SEEDED.get_or_init(|| async { seed::seed_demo_if_empty(&app.db).await.expect("demo seed") }).await;
    app
}

async fn demo_household(db: &DatabaseConnection) -> Uuid {
    let user = users::Entity::find().filter(users::Column::Email.eq(OWNER_EMAIL)).one(db).await.unwrap().unwrap();
    let person = persons::Entity::find().filter(persons::Column::UserId.eq(user.id)).one(db).await.unwrap().unwrap();
    person.household_id
}

async fn account_id(db: &DatabaseConnection, household: Uuid, name: &str) -> Uuid {
    accounts::Entity::find()
        .filter(accounts::Column::HouseholdId.eq(household))
        .filter(accounts::Column::Name.eq(name))
        .one(db)
        .await
        .unwrap()
        .unwrap_or_else(|| panic!("account {name}"))
        .id
}

/// Row counts that a second seed run must leave untouched.
async fn counts(db: &DatabaseConnection) -> Vec<(&'static str, u64)> {
    let household = demo_household(db).await;
    let account_ids: Vec<Uuid> = accounts::Entity::find()
        .filter(accounts::Column::HouseholdId.eq(household))
        .all(db)
        .await
        .unwrap()
        .into_iter()
        .map(|a| a.id)
        .collect();
    // Only demo rows are counted: other test binaries share the database and may be writing at the same time.
    let demo_users: Vec<Uuid> = users::Entity::find()
        .filter(users::Column::Email.like("%@demo.money-you.app"))
        .all(db)
        .await
        .unwrap()
        .into_iter()
        .map(|u| u.id)
        .collect();
    let demo_households: BTreeSet<Uuid> = persons::Entity::find()
        .filter(persons::Column::UserId.is_in(demo_users.clone()))
        .all(db)
        .await
        .unwrap()
        .into_iter()
        .map(|p| p.household_id)
        .collect();
    let catalog: Vec<Uuid> = instruments::Entity::find()
        .filter(instruments::Column::Ticker.is_in(["VWCE", "BTC", "NVDA"]))
        .all(db)
        .await
        .unwrap()
        .into_iter()
        .map(|i| i.id)
        .collect();
    vec![
        ("demo users", demo_users.len() as u64),
        ("households", demo_households.len() as u64),
        ("catalog instruments", catalog.len() as u64),
        ("accounts", account_ids.len() as u64),
        (
            "persons",
            persons::Entity::find().filter(persons::Column::HouseholdId.eq(household)).count(db).await.unwrap(),
        ),
        (
            "transactions",
            transactions::Entity::find()
                .filter(transactions::Column::AccountId.is_in(account_ids.clone()))
                .count(db)
                .await
                .unwrap(),
        ),
        (
            "plan versions",
            plan_versions::Entity::find()
                .filter(plan_versions::Column::AccountId.is_in(account_ids.clone()))
                .count(db)
                .await
                .unwrap(),
        ),
        (
            "goals",
            goals::Entity::find().filter(goals::Column::AccountId.is_in(account_ids.clone())).count(db).await.unwrap(),
        ),
        (
            "expenses",
            expenses::Entity::find().filter(expenses::Column::AccountId.is_in(account_ids)).count(db).await.unwrap(),
        ),
        (
            "runs",
            agent_runs::Entity::find().filter(agent_runs::Column::HouseholdId.eq(household)).count(db).await.unwrap(),
        ),
        (
            "reports",
            reports::Entity::find().filter(reports::Column::HouseholdId.eq(household)).count(db).await.unwrap(),
        ),
        (
            "price bars",
            price_bars::Entity::find().filter(price_bars::Column::InstrumentId.is_in(catalog)).count(db).await.unwrap(),
        ),
    ]
}

#[tokio::test]
async fn seeding_twice_is_a_no_op() {
    let app = seeded().await;
    let before = counts(&app.db).await;
    assert_eq!(before[0], ("demo users", 2));
    assert_eq!(before[1], ("households", 1));
    assert_eq!(before[2], ("catalog instruments", 3));
    assert_eq!(before[3], ("accounts", 6));
    assert!(before.iter().all(|(_, n)| *n > 0), "every seeded table has rows: {before:?}");

    seed::seed_demo_if_empty(&app.db).await.expect("second seed");
    assert_eq!(counts(&app.db).await, before);
}

#[tokio::test]
async fn demo_owner_signs_in_and_sees_the_family_accounts() {
    let app = seeded().await;
    let (status, tokens) = app
        .send(
            Method::POST,
            "/auth/login",
            None,
            Some(json!({"email": OWNER_EMAIL, "password": DEMO_PASSWORD, "deviceName": "seed test"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "login: {tokens}");
    let token = tokens["accessToken"].as_str().unwrap();

    let (status, me) = app.send(Method::GET, "/auth/me", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "me: {me}");
    assert_eq!(me["user"]["email"], OWNER_EMAIL);
    assert_eq!(me["household"]["name"], "Famiglia Rossi");
    let accounts: Vec<(String, String)> = me["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| (a["name"].as_str().unwrap().to_owned(), a["role"].as_str().unwrap().to_owned()))
        .collect();
    let expected = [
        ("Personale", "owner"),
        ("Cointestato", "owner"),
        ("Conto Ethan", "guardian"),
        ("Mamma", "viewer"),
        ("Conto Carol", "guardian"),
        ("Prova · Casa 2030", "owner"),
    ];
    assert_eq!(accounts, expected.map(|(n, r)| (n.to_owned(), r.to_owned())).to_vec());
    let personal = &me["accounts"][0];
    assert_eq!(me["activeAccountId"], personal["id"]);

    // Mamma signs in with the same password and lands on the joint account.
    let (status, tokens) = app
        .send(
            Method::POST,
            "/auth/login",
            None,
            Some(json!({"email": MAMMA_EMAIL, "password": DEMO_PASSWORD, "deviceName": "seed test"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "mamma login: {tokens}");
    let (_, me) = app.send(Method::GET, "/auth/me", tokens["accessToken"].as_str(), None).await;
    let active = me["accounts"].as_array().unwrap().iter().find(|a| a["id"] == me["activeAccountId"]).cloned();
    assert_eq!(active.as_ref().map(|a| a["name"].clone()), Some(Value::from("Cointestato")));
}

async fn login(app: &TestApp, email: &str, password: &str) -> (StatusCode, Value) {
    app.send(Method::POST, "/auth/login", None, Some(json!({"email": email, "password": password, "deviceName": "t"})))
        .await
}

fn permissions(me: &Value, account: &str) -> Vec<String> {
    let account = me["accounts"].as_array().unwrap().iter().find(|a| a["name"] == account).unwrap();
    account["permissions"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_owned()).collect()
}

#[tokio::test]
async fn demo_grants_limit_what_each_person_sees() {
    let app = seeded().await;
    let (status, _) = login(&app, OWNER_EMAIL, "wrong-password").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // A stranger's household never contains the demo accounts.
    let stranger = app.register("Estraneo").await;
    let names: Vec<&str> =
        stranger.me["accounts"].as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap()).collect();
    assert!(!names.contains(&"Cointestato") && !names.contains(&"Conto Ethan"), "{names:?}");

    // Mamma does not see Papà's personal account or his sandbox.
    let (_, tokens) = login(&app, MAMMA_EMAIL, DEMO_PASSWORD).await;
    let (_, mamma) = app.send(Method::GET, "/auth/me", tokens["accessToken"].as_str(), None).await;
    let names: Vec<&str> = mamma["accounts"].as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap()).collect();
    assert!(!names.contains(&"Personale") && !names.contains(&"Prova · Casa 2030"), "{names:?}");
    // Co-owner of the joint account, but the plan is edited by Papà only (D7 override).
    let joint = permissions(&mamma, "Cointestato");
    assert!(joint.contains(&"portfolio.write".to_owned()) && !joint.contains(&"plan.edit".to_owned()), "{joint:?}");

    // Papà only views Mamma's account.
    let (_, tokens) = login(&app, OWNER_EMAIL, DEMO_PASSWORD).await;
    let (_, papa) = app.send(Method::GET, "/auth/me", tokens["accessToken"].as_str(), None).await;
    let hers = permissions(&papa, "Mamma");
    assert!(hers.contains(&"account.view".to_owned()) && !hers.contains(&"portfolio.write".to_owned()), "{hers:?}");
}

#[tokio::test]
async fn valuation_reproduces_the_mockup_totals() {
    let app = seeded().await;
    let household = demo_household(&app.db).await;

    let personal = valuation::load(&app.db, account_id(&app.db, household, "Personale").await).await.unwrap();
    assert_eq!(personal.total(), dec!(12480.35));
    assert_eq!(personal.allocation.adherence_pct, Some(dec!(94)));
    let weights: Vec<(String, Decimal)> =
        personal.allocation.categories.iter().map(|c| (c.key.clone(), c.weight_pct.round_dp(1))).collect();
    for (key, weight) in [
        ("liquidita", dec!(37.5)),
        ("etf-core", dec!(41.6)),
        ("tematici", dec!(12.8)),
        ("crypto", dec!(6.3)),
        ("trading", dec!(1.8)),
    ] {
        assert!(weights.contains(&(key.to_owned(), weight)), "{key} {weight}: {weights:?}");
    }

    let joint = valuation::load(&app.db, account_id(&app.db, household, "Cointestato").await).await.unwrap();
    assert_eq!(joint.total(), dec!(8210));
    assert_eq!(joint.allocation.adherence_pct, Some(dec!(96.2)));

    let mut family = Decimal::ZERO;
    for name in ["Personale", "Cointestato", "Conto Ethan", "Mamma", "Conto Carol"] {
        family += valuation::load(&app.db, account_id(&app.db, household, name).await).await.unwrap().total();
    }
    assert_eq!(family, dec!(31080.35));
}
