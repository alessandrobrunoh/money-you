mod common;

use axum::http::{Method, StatusCode};
use chrono::{Duration, Utc};
use entity::{instruments, persons, platforms, price_bars, quotes};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set, sea_query::Expr};
use serde_json::{Value, json};
use uuid::Uuid;

/// A random, catalog-unique suffix (the tail of a v4 UUID).
fn unique() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_uppercase()
}

async fn seed(app: &common::TestApp) -> (platforms::Model, instruments::Model) {
    let tag = unique();
    let platform = platforms::ActiveModel {
        id: Set(Uuid::now_v7()),
        slug: Set(format!("broker-{}", tag.to_lowercase())),
        name: Set(format!("Broker {tag}")),
        kind: Set("broker".into()),
        integration_methods: Set(vec!["csv".into(), "manual".into()]),
        initials: Set("BR".into()),
        color: Set("primary".into()),
        household_id: Set(None),
    }
    .insert(&app.db)
    .await
    .unwrap();
    let instrument = instruments::ActiveModel {
        id: Set(Uuid::now_v7()),
        name: Set(format!("Catalog World {tag} UCITS ETF")),
        isin: Set(Some(format!("IE{tag}"))),
        ticker: Set(format!("C{tag}")),
        kind: Set("etf".into()),
        currency: Set("EUR".into()),
        ter_pct: Set(Some(dec!(0.19))),
        distribution: Set(Some("acc".into())),
        default_category: Set(Some("etf-core".into())),
        tax_regime: Set("standard".into()),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&app.db)
    .await
    .unwrap();
    quotes::ActiveModel {
        instrument_id: Set(instrument.id),
        price: Set(dec!(101.25)),
        change_pct_day: Set(dec!(0.8)),
        as_of: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    let today = Utc::now().date_naive();
    for days in 0..5 {
        price_bars::ActiveModel {
            instrument_id: Set(instrument.id),
            day: Set(today - Duration::days(days)),
            close: Set(dec!(100) + Decimal::from(days)),
        }
        .insert(&app.db)
        .await
        .unwrap();
    }
    (platform, instrument)
}

#[tokio::test]
async fn catalog_requires_authentication() {
    let app = common::TestApp::new().await;
    let (status, _) = app.send(Method::GET, "/instruments", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = app.send(Method::GET, "/platforms", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn platforms_filter_by_kind_and_name() {
    let app = common::TestApp::new().await;
    let (platform, _) = seed(&app).await;
    let user = app.register("Cat Alog").await;

    let (status, body) =
        user.get(&format!("/platforms?kind=broker&q={}", platform.name.to_lowercase().replace(' ', "%20"))).await;
    assert_eq!(status, StatusCode::OK);
    let list = body.as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["slug"], platform.slug);
    assert_eq!(list[0]["integrationMethods"], serde_json::json!(["csv", "manual"]));

    let (status, body) = user.get(&format!("/platforms?kind=bank&q={}", platform.slug)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.as_array().unwrap().is_empty());

    let (status, body) = user.get("/platforms?kind=spaceship").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["message"], "Tipo di piattaforma «spaceship» non valido");
}

#[tokio::test]
async fn instrument_search_by_ticker_isin_and_words() {
    let app = common::TestApp::new().await;
    let (_, instrument) = seed(&app).await;
    let user = app.register("Cat Search").await;

    for q in [instrument.ticker.to_lowercase(), instrument.isin.clone().unwrap()] {
        let (status, body) = user.get(&format!("/instruments?q={q}")).await;
        assert_eq!(status, StatusCode::OK);
        let list = body.as_array().unwrap();
        assert_eq!(list.len(), 1, "query {q}");
        assert_eq!(list[0]["id"], instrument.id.to_string());
        assert_eq!(list[0]["quote"]["price"], 101.25);
    }

    // Every word must match somewhere (name, ticker or ISIN).
    let tag = &instrument.ticker[1..];
    let (_, body) = user.get(&format!("/instruments?q=world%20{tag}&kind=etf")).await;
    assert_eq!(body.as_array().unwrap().len(), 1);
    let (_, body) = user.get(&format!("/instruments?q=world%20{tag}&kind=crypto")).await;
    assert!(body.as_array().unwrap().is_empty());
    let (_, body) = user.get(&format!("/instruments?q=nomatch%20{tag}")).await;
    assert!(body.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn instrument_detail_and_prices() {
    let app = common::TestApp::new().await;
    let (_, instrument) = seed(&app).await;
    let user = app.register("Cat Detail").await;

    let (status, body) = user.get(&format!("/instruments/{}", instrument.id)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["terPct"], 0.19);
    assert_eq!(body["taxRegime"], "standard");
    assert_eq!(body["quote"]["changePctDay"], 0.8);

    let (status, body) = user.get(&format!("/instruments/{}/prices", instrument.id)).await;
    assert_eq!(status, StatusCode::OK);
    let bars = body["bars"].as_array().unwrap();
    assert_eq!(bars.len(), 5);
    assert!(bars[0]["day"].as_str() < bars[4]["day"].as_str(), "ascending by day");
    assert_eq!(bars[4]["close"], 100.0);

    let from = (Utc::now().date_naive() - Duration::days(1)).format("%Y-%m-%d");
    let (_, body) = user.get(&format!("/instruments/{}/prices?from={from}", instrument.id)).await;
    assert_eq!(body["bars"].as_array().unwrap().len(), 2);

    let (status, _) = user.get(&format!("/instruments/{}", Uuid::now_v7())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = user.get(&format!("/instruments/{}/prices?from=2026-02-01&to=2026-01-01", instrument.id)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

// ---------- custom platforms ----------

fn position(list: &[Value], id: &str) -> usize {
    list.iter().position(|p| p["id"] == id).unwrap_or_else(|| panic!("platform {id} not listed"))
}

#[tokio::test]
async fn households_add_list_and_rename_their_platforms() {
    let app = common::TestApp::new().await;
    let (standard, _) = seed(&app).await;
    let user = app.register("Plat Owner").await;
    let tag = unique();

    let (status, zeta) = user
        .post("/platforms", json!({ "name": format!("  Zeta Banca {tag} "), "kind": "bank", "color": "tertiary" }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{zeta}");
    assert_eq!(zeta["name"], format!("Zeta Banca {tag}"), "the name is trimmed");
    assert_eq!(zeta["slug"], format!("zeta-banca-{}", tag.to_lowercase()));
    assert_eq!(zeta["initials"], "ZB");
    assert_eq!(zeta["kind"], "bank");
    assert_eq!(zeta["color"], "tertiary");
    assert_eq!(zeta["integrationMethods"], json!(["csv", "manual"]));
    assert_eq!(zeta["custom"], true);

    let (status, alfa) =
        user.post("/platforms", json!({ "name": format!("Alfa Wallet {tag}"), "kind": "wallet" })).await;
    assert_eq!(status, StatusCode::CREATED, "{alfa}");
    assert_eq!(alfa["color"], "primary", "default colour");

    // Standard platforms first, then the household's own by name.
    let (status, body) = user.get("/platforms").await;
    assert_eq!(status, StatusCode::OK);
    let list = body.as_array().unwrap();
    let (s, a, z) = (
        position(list, &standard.id.to_string()),
        position(list, alfa["id"].as_str().unwrap()),
        position(list, zeta["id"].as_str().unwrap()),
    );
    assert!(s < a && a < z, "standard {s}, alfa {a}, zeta {z}");
    assert_eq!(list[s]["custom"], false);
    let first_custom = list.iter().position(|p| p["custom"] == true).unwrap();
    assert!(list[first_custom..].iter().all(|p| p["custom"] == true), "no standard platform after a custom one");
    assert_eq!(list.len() - first_custom, 2, "only this household's custom platforms");

    // Filters apply to custom platforms too.
    let (_, body) = user.get(&format!("/platforms?kind=wallet&q=alfa%20wallet%20{tag}")).await;
    assert_eq!(body.as_array().unwrap().len(), 1);
    assert_eq!(body[0]["id"], alfa["id"]);

    // Rename: the initials follow the name, the slug stays.
    let id = zeta["id"].as_str().unwrap();
    let (status, renamed) = user
        .patch(&format!("/platforms/{id}"), json!({ "name": format!("Omega Broker {tag}"), "kind": "broker" }))
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["name"], format!("Omega Broker {tag}"));
    assert_eq!(renamed["initials"], "OB");
    assert_eq!(renamed["kind"], "broker");
    assert_eq!(renamed["color"], "tertiary", "absent fields stay");
    assert_eq!(renamed["slug"], zeta["slug"]);
    assert_eq!(renamed["custom"], true);

    // Same name again only differing in case: still fine for the platform itself.
    let (status, _) = user.patch(&format!("/platforms/{id}"), json!({ "name": format!("omega broker {tag}") })).await;
    assert_eq!(status, StatusCode::OK);

    // Invalid fields.
    let (status, body) = user.post("/platforms", json!({ "name": "   ", "kind": "bank" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["details"]["name"][0]["message"], "Il nome deve avere da 1 a 60 caratteri");
    let (status, _) = user.post("/platforms", json!({ "name": "x".repeat(61), "kind": "bank" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = user.post("/platforms", json!({ "name": format!("Nave {tag}"), "kind": "spaceship" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = user.patch(&format!("/platforms/{id}"), json!({ "color": "not a colour!" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn platform_names_are_unique_in_the_household() {
    let app = common::TestApp::new().await;
    let (standard, _) = seed(&app).await;
    let user = app.register("Plat Dup").await;
    let tag = unique();
    let name = format!("Banca Doppia {tag}");

    let (status, first) = user.post("/platforms", json!({ "name": name, "kind": "bank" })).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, body) = user.post("/platforms", json!({ "name": name.to_uppercase(), "kind": "broker" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], "Esiste già una piattaforma con questo nome");

    // A standard platform's name is taken too, ignoring case.
    let (status, body) =
        user.post("/platforms", json!({ "name": standard.name.to_lowercase(), "kind": "broker" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], "Esiste già una piattaforma con questo nome");

    // Renaming onto another platform's name is refused the same way.
    let (status, other) = user.post("/platforms", json!({ "name": format!("Altra {tag}"), "kind": "bank" })).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = user
        .patch(&format!("/platforms/{}", other["id"].as_str().unwrap()), json!({ "name": name.to_lowercase() }))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Another household may use the same name: it gets the same slug, in its own namespace.
    let neighbour = app.register("Plat Neighbour").await;
    let (status, theirs) = neighbour.post("/platforms", json!({ "name": name, "kind": "bank" })).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(theirs["slug"], first["slug"]);
    assert_ne!(theirs["id"], first["id"]);
}

#[tokio::test]
async fn slugs_avoid_the_ones_already_taken() {
    let app = common::TestApp::new().await;
    let user = app.register("Plat Slug").await;
    let tag = unique().to_lowercase();

    let (_, a) = user.post("/platforms", json!({ "name": format!("Conto {tag}"), "kind": "bank" })).await;
    let (_, b) = user.post("/platforms", json!({ "name": format!("Conto · {tag}"), "kind": "bank" })).await;
    let (_, c) = user.post("/platforms", json!({ "name": format!("Conto-{tag}"), "kind": "bank" })).await;
    assert_eq!(a["slug"], format!("conto-{tag}"));
    assert_eq!(b["slug"], format!("conto-{tag}-2"));
    assert_eq!(c["slug"], format!("conto-{tag}-3"));
}

#[tokio::test]
async fn another_households_platform_is_unreachable() {
    let app = common::TestApp::new().await;
    let (_, instrument) = seed(&app).await;
    let owner = app.register("Plat Mine").await;
    let other = app.register("Plat Theirs").await;
    let (status, mine) =
        owner.post("/platforms", json!({ "name": format!("Privata {}", unique()), "kind": "broker" })).await;
    assert_eq!(status, StatusCode::CREATED);
    let id = mine["id"].as_str().unwrap();

    let (_, body) = other.get("/platforms").await;
    assert!(body.as_array().unwrap().iter().all(|p| p["id"] != id), "not listed for another household");
    let (status, body) = other.patch(&format!("/platforms/{id}"), json!({ "name": "Presa" })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["message"], "Piattaforma non trovata");
    let (status, _) = other.delete(&format!("/platforms/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Nor can it be referenced from another household's account.
    let (status, body) = other.post(&other.acct("/connections"), json!({ "platformId": id, "method": "csv" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["details"]["platformId"][0]["message"], "Piattaforma non trovata");
    let pac = json!({ "instrumentId": instrument.id, "platformId": id, "amount": 10, "dayOfMonth": 1 });
    let (status, body) = other.post(&other.acct("/recurring-investments"), pac.clone()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["details"]["platformId"].is_array(), "{body}");
    let (status, body) = owner.post(&owner.acct("/recurring-investments"), pac).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    // Its own household uses it like a standard one.
    let (status, c) = owner.post(&owner.acct("/connections"), json!({ "platformId": id, "method": "csv" })).await;
    assert_eq!(status, StatusCode::CREATED, "{c}");
    assert_eq!(c["platform"]["custom"], true);
}

#[tokio::test]
async fn standard_platforms_are_read_only() {
    let app = common::TestApp::new().await;
    let (standard, _) = seed(&app).await;
    let user = app.register("Plat Standard").await;

    let (status, body) = user.patch(&format!("/platforms/{}", standard.id), json!({ "name": "Mio" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], "Le piattaforme standard non si possono modificare né eliminare");
    let (status, _) = user.delete(&format!("/platforms/{}", standard.id)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = user.delete(&format!("/platforms/{}", Uuid::now_v7())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn minors_do_not_manage_platforms() {
    let app = common::TestApp::new().await;
    let adult = app.register("Plat Adult").await;
    let (_, platform) =
        adult.post("/platforms", json!({ "name": format!("Di Casa {}", unique()), "kind": "bank" })).await;
    let teen = app.register("Plat Teen").await;
    persons::Entity::update_many()
        .col_expr(persons::Column::Kind, Expr::value("minor"))
        .filter(persons::Column::Id.eq(teen.person_id))
        .exec(&app.db)
        .await
        .unwrap();

    let (status, body) = teen.post("/platforms", json!({ "name": "Paghetta", "kind": "wallet" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["message"], "household.member");
    let (status, _) = teen.get("/platforms").await;
    assert_eq!(status, StatusCode::OK, "reading stays open");
    let (status, _) = teen.patch(&format!("/platforms/{}", platform["id"].as_str().unwrap()), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn platforms_in_use_cannot_be_deleted() {
    let app = common::TestApp::new().await;
    let user = app.register("Plat Delete").await;
    let tag = unique();

    let (_, used) = user.post("/platforms", json!({ "name": format!("Usata {tag}"), "kind": "broker" })).await;
    let used_id = used["id"].as_str().unwrap();
    let (status, _) = user.post(&user.acct("/connections"), json!({ "platformId": used_id, "method": "manual" })).await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, categories) = user.get(&user.acct("/categories")).await;
    let category = categories.as_array().unwrap().iter().find(|c| c["key"] == "liquidita").unwrap()["id"].clone();
    let (status, holding) = user
        .post(
            &user.acct("/holdings"),
            json!({ "kind": "manual", "name": "Polizza", "categoryId": category, "platformId": used_id, "manualValue": 1000 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{holding}");
    assert_eq!(holding["platform"]["id"], used["id"]);

    let (status, body) = user.delete(&format!("/platforms/{used_id}")).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        body["error"]["message"],
        "Non puoi eliminare la piattaforma: è ancora usata da 1 collegamento e 1 posizione"
    );

    let (_, unused) = user.post("/platforms", json!({ "name": format!("Inutile {tag}"), "kind": "other" })).await;
    let unused_id = unused["id"].as_str().unwrap();
    let (status, body) = user.delete(&format!("/platforms/{unused_id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (_, list) = user.get("/platforms").await;
    let ids: Vec<&str> = list.as_array().unwrap().iter().filter_map(|p| p["id"].as_str()).collect();
    assert!(ids.contains(&used_id) && !ids.contains(&unused_id));
    let (status, _) = user.delete(&format!("/platforms/{unused_id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(platforms::Entity::find_by_id(unused_id.parse::<Uuid>().unwrap()).one(&app.db).await.unwrap().is_none());
}
