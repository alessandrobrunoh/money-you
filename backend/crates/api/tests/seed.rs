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

fn num(v: &Value) -> Decimal {
    v.to_string().parse().unwrap_or_else(|_| panic!("not a number: {v}"))
}

/// The key numbers of the demo household (month gain, adherence, drift, fixed costs, the month's split, completed
/// months) read the same through every endpoint that shows them (docs/06, "Numeri chiave").
#[tokio::test]
async fn key_numbers_agree_across_endpoints() {
    let app = seeded().await;
    let household = demo_household(&app.db).await;
    let personal = account_id(&app.db, household, "Personale").await;
    let (_, tokens) = login(&app, OWNER_EMAIL, DEMO_PASSWORD).await;
    let token = tokens["accessToken"].as_str().unwrap().to_owned();
    let get = |path: String| {
        let token = token.clone();
        let app = &app;
        async move {
            let (status, body) = app.send(Method::GET, &path, Some(&token), None).await;
            assert_eq!(status, StatusCode::OK, "{path}: {body}");
            body
        }
    };
    let acct = |rest: &str| format!("/accounts/{personal}{rest}");

    // Adherence and drift: one Allocation behind the summary, the plan detail and the rebalance "before".
    let summary = get(acct("/portfolio")).await;
    let adherence = num(&summary["adherencePct"]);
    assert_eq!(adherence, dec!(94));
    assert_eq!(num(&summary["allocation"]["adherencePct"]), adherence);
    for c in summary["allocation"]["categories"].as_array().unwrap() {
        assert_eq!(num(&c["deviationPts"]), num(&c["weightPct"]) - num(&c["targetPct"]), "drift of {}", c["key"]);
    }
    let plan_id = summary["activePlan"]["id"].as_str().unwrap();
    let plan = get(acct(&format!("/plans/{plan_id}"))).await;
    assert_eq!(num(&plan["adherence"]["adherencePct"]), adherence, "{}", plan["adherence"]);
    let (status, preview) = app
        .send(
            Method::POST,
            &acct("/rebalance/preview"),
            Some(&token),
            Some(json!({"amount": 1000, "mode": "contributions"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(num(&preview["adherenceBefore"]), adherence);

    // The month's split: the chat answers with the rebalance preview's numbers.
    let buys: BTreeSet<(String, Decimal)> = preview["categories"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| !num(&c["buy"]).is_zero())
        .map(|c| (c["key"].as_str().unwrap().to_owned(), num(&c["buy"])))
        .collect();
    let (_, thread) = app.send(Method::POST, "/agent/threads", Some(&token), Some(json!({}))).await;
    let (status, ex) = app
        .send(
            Method::POST,
            &format!("/agent/threads/{}/messages", thread["id"].as_str().unwrap()),
            Some(&token),
            Some(json!({"content": "Ho 1.000 € da investire, dove li metto?", "accountId": personal})),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    let rich = &ex["reply"]["rich"];
    assert_eq!(rich["kind"], "allocation", "{ex}");
    let chat: BTreeSet<(String, Decimal)> = rich["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| (r["key"].as_str().unwrap().to_owned(), num(&r["amount"])))
        .collect();
    assert_eq!(chat, buys);
    assert_eq!(rich["score"], "Aderenza 94 → ".to_owned() + &preview["adherenceAfter"].to_string().replace('.', ","));

    // This month: from the month-close snapshot to the live value, the same as the history says.
    let month = &summary["month"];
    let all = get(acct("/portfolio/history?range=all")).await;
    let points = all["points"].as_array().unwrap();
    let live = points.last().unwrap();
    assert_eq!(live["live"], true);
    assert_eq!(num(&live["totalValue"]), num(&summary["total"]));
    assert_eq!(num(&live["netContributions"]), num(&summary["netContributions"]));
    let today = chrono::NaiveDate::parse_from_str(live["day"].as_str().unwrap(), "%Y-%m-%d").unwrap();
    let close = chrono::Datelike::with_day(&today, 1).unwrap().pred_opt().unwrap().to_string();
    let base = points.iter().rfind(|p| p["live"] == false && p["day"].as_str().unwrap() <= close.as_str());
    let base = base.expect("a month-close snapshot");
    assert_eq!(month["startDay"], base["day"]);
    assert_eq!(num(&month["change"]), num(&summary["total"]) - num(&base["totalValue"]));
    assert_eq!(num(&month["contributions"]), num(&summary["netContributions"]) - num(&base["netContributions"]));
    assert_eq!(num(&month["gain"]), num(&month["change"]) - num(&month["contributions"]));
    // Live contributions follow the snapshots' definition: the seeded snapshot of the demo's today (same prices,
    // deposit interest left out) matches the live point.
    let seeded_today = points.iter().find(|p| p["day"] == "2026-12-06" && p["live"] == false);
    if let Some(p) = seeded_today {
        assert_eq!(num(&p["totalValue"]), num(&summary["total"]));
        assert_eq!(num(&p["netContributions"]), num(&summary["netContributions"]));
    }

    // Fixed costs: the budget's monthly average is the total of "Costi ricorrenti"; what falls due is separate.
    let costs = get(acct("/recurring-costs")).await;
    let average: Decimal =
        costs.as_array().unwrap().iter().filter(|c| c["active"] == true).map(|c| num(&c["monthlyEquivalent"])).sum();
    let budget = get(acct("/budget/2026-12")).await;
    assert_eq!(num(&budget["fixedCostsMonthlyAverage"]), average);
    let due: Decimal = budget["fixedCosts"].as_array().unwrap().iter().map(|c| num(&c["amount"])).sum();
    assert_eq!(num(&budget["fixedCostsTotal"]), due);

    // Completed months: one flag. January–November 2026 has 8 complete months and 3 under the plan.
    let runs = get(acct("/monthly-runs")).await;
    let past: Vec<&Value> = runs
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["month"].as_str().unwrap().starts_with("2026-") && r["month"].as_str().unwrap() < "2026-12")
        .collect();
    assert_eq!(past.len(), 11);
    let complete = past.iter().filter(|r| r["progress"]["completed"] == true).count();
    let under: Vec<&str> =
        past.iter().filter(|r| r["progress"]["underPlan"] == true).map(|r| r["month"].as_str().unwrap()).collect();
    assert_eq!(complete, 8);
    assert_eq!(under, ["2026-11", "2026-09", "2026-05"]);

    // December: Bitcoin is paused, so it is not planned for the month (and the month cannot be completed).
    let december = get(acct("/monthly-runs/2026-12")).await;
    let items = december["items"].as_array().unwrap();
    let bitcoin = items.iter().find(|i| i["label"] == "Bitcoin").expect("Bitcoin in December");
    assert_eq!(bitcoin["state"], "paused");
    let sum = |keep: &dyn Fn(&str) -> bool| -> Decimal {
        items.iter().filter(|i| keep(i["state"].as_str().unwrap())).map(|i| num(&i["amount"])).sum()
    };
    let p = &december["progress"];
    assert_eq!(num(&p["planned"]), sum(&|s| s != "paused" && s != "skipped"));
    assert_eq!(num(&p["paused"]), num(&bitcoin["amount"]));
    assert_eq!(num(&p["done"]), sum(&|s| s == "done"));
    assert_eq!(num(&p["remaining"]), num(&p["planned"]) - num(&p["done"]));
    assert_eq!(p["completed"], false);
}

/// "Famiglia 2027" on the joint account: the list says who proposed it and that Mamma has to sign.
#[tokio::test]
async fn pending_joint_plan_names_its_submitter_in_the_list() {
    let app = seeded().await;
    let household = demo_household(&app.db).await;
    let joint = account_id(&app.db, household, "Cointestato").await;
    let mut lists = Vec::new();
    for email in [OWNER_EMAIL, MAMMA_EMAIL] {
        let (_, tokens) = login(&app, email, DEMO_PASSWORD).await;
        let token = tokens["accessToken"].as_str().unwrap().to_owned();
        let (status, list) = app.send(Method::GET, &format!("/accounts/{joint}/plans"), Some(&token), None).await;
        assert_eq!(status, StatusCode::OK, "{list}");
        lists.push(list);
    }
    let pending = |list: &Value| -> Value {
        list.as_array().unwrap().iter().find(|p| p["name"] == "Famiglia 2027").cloned().expect("Famiglia 2027")
    };
    let (papa_view, mamma_view) = (pending(&lists[0]), pending(&lists[1]));
    assert_eq!(papa_view["status"], "pending_approval");
    assert_eq!(papa_view["submitter"]["id"], papa_view["submittedBy"]);
    assert!(papa_view["submitter"]["displayName"].as_str().is_some_and(|n| !n.is_empty()));
    assert_eq!(papa_view["approvals"]["approved"][0]["id"], papa_view["submittedBy"]);
    assert_eq!(papa_view["approvals"]["pending"][0]["displayName"], "Mamma");
    assert_eq!(papa_view["approvals"]["awaitingMe"], false);
    assert_eq!(mamma_view["approvals"]["awaitingMe"], true);
}

/// Report bodies: titles are wording only (amounts in their own fields), labels are full words, and every morning
/// report has its `meta` line and both market returns.
#[tokio::test]
async fn seeded_report_bodies_keep_amounts_out_of_titles() {
    let app = seeded().await;
    let (_, tokens) = login(&app, OWNER_EMAIL, DEMO_PASSWORD).await;
    let token = tokens["accessToken"].as_str().unwrap().to_owned();
    let get = |path: String| {
        let token = token.clone();
        let app = &app;
        async move {
            let (status, body) = app.send(Method::GET, &path, Some(&token), None).await;
            assert_eq!(status, StatusCode::OK, "{path}: {body}");
            body
        }
    };

    let weekly = get("/agent/reports?kind=weekly".into()).await;
    let latest = &weekly.as_array().unwrap()[0];
    let detail = get(format!("/agent/reports/{}", latest["id"].as_str().unwrap())).await;
    let body = &detail["body"];
    let title = body["title"].as_str().unwrap();
    assert!(!title.contains('€') && !title.chars().any(|c| c.is_ascii_digit()), "{title}");
    let growth = body["growth"].as_array().unwrap();
    assert!(growth.iter().all(|g| !g["label"].as_str().unwrap().ends_with('.')), "{growth:?}");
    assert!(growth.iter().any(|g| g["label"] == "Liquidità"));
    let (start, end) = (num(&growth[0]["value"]), num(&growth[growth.len() - 1]["value"]));
    assert_eq!(num(&body["weekChange"]), end - start);
    assert_eq!(num(&body["weekChange"]) - num(&body["weekContributions"]), num(&body["marketTotal"]));

    let mornings = get("/agent/reports?kind=morning".into()).await;
    for r in mornings.as_array().unwrap() {
        let detail = get(format!("/agent/reports/{}", r["id"].as_str().unwrap())).await;
        let body = &detail["body"];
        assert!(body["meta"].as_str().is_some_and(|m| m.starts_with("Scritto dall'agente · ")), "{body}");
        assert!(body["yesterdayPct"].is_number() && body["weekPct"].is_number(), "{body}");
    }
    // The latest weekly and morning reports agree on the week's market return.
    let latest_morning = get(format!("/agent/reports/{}", mornings[0]["id"].as_str().unwrap())).await;
    assert_eq!(latest_morning["body"]["weekPct"], body["weekPct"]);
}
