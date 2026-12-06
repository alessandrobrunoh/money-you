//! Households phase 2: child-policy changes signed by every guardian, and the expiry job.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{Client, TestApp};
use entity::{account_grants, approval_requests, audit_events, invitations, persons};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

/// A child account of `a` (beneficiary Ethan) with `b` as second guardian. Returns the account id. A guardian can
/// only invite viewers, so `b` joins the household and gets the grant directly.
async fn child_with_two_guardians(app: &TestApp, a: &Client<'_>, b: &Client<'_>) -> String {
    let (status, ethan) =
        a.post("/household/persons", json!({ "displayName": "Ethan", "birthDate": "2019-10-05" })).await;
    assert_eq!(status, StatusCode::CREATED, "{ethan}");
    let (status, child) = a
        .post("/accounts", json!({ "name": "Conto Ethan", "kind": "child", "beneficiaryPersonId": ethan["id"] }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    let id = child["id"].as_str().unwrap().to_owned();
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(a.household_id),
        user_id: Set(Some(b.me["user"]["id"].as_str().unwrap().parse().unwrap())),
        display_name: Set("Giulia".into()),
        initials: Set("GR".into()),
        color: Set("secondary".into()),
        kind: Set("adult".into()),
        household_role: Set("member".into()),
        birth_date: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    api::domain::setup::grant(&app.db, id.parse().unwrap(), person.id, "guardian", Some(a.person_id)).await.unwrap();
    id
}

fn policy(withdraw: i32, notice: i32) -> Value {
    json!({
        "withdrawApprovals": withdraw, "beneficiaryViewAge": 14, "transferAge": 18, "transferNoticeDays": notice,
        "targetAmount": 20000, "monthlyContribution": 50
    })
}

#[tokio::test]
async fn child_policy_with_two_guardians_needs_both() {
    let app = TestApp::new().await;
    let a = app.register("Marco Rossi").await;
    let b = app.register("Giulia Rossi").await;
    let stranger = app.register("Estraneo").await;
    let child = child_with_two_guardians(&app, &a, &b).await;
    let path = format!("/accounts/{child}/child-policy");

    // Two guardians: the change becomes a request (202), signed by the proposer.
    let (status, request) = a.put(&path, policy(1, 30)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{request}");
    assert_eq!(request["action"], "child_policy.update");
    assert_eq!(request["minApprovals"], 2);
    assert_eq!(request["approvals"], 1);
    assert_eq!(request["payload"]["policy"]["transferNoticeDays"], 30);
    let request_id = request["id"].as_str().unwrap().to_owned();

    // Nothing applied yet; the pending change is shown next to the policy.
    let (_, current) = a.get(&path).await;
    assert_eq!(current["withdrawApprovals"], 2);
    assert_eq!(current["transferNoticeDays"], 90);
    assert_eq!(current["pendingChange"]["id"], request_id.as_str());
    assert_eq!(current["guardians"].as_array().unwrap().len(), 1, "guardianships list the creator");
    let (status, _) = a.put(&path, policy(1, 45)).await;
    assert_eq!(status, StatusCode::CONFLICT, "one pending change at a time");

    // The other guardian gets a notification and approves: the policy applies.
    let (_, notifications) = b.get("/notifications").await;
    assert!(notifications.as_array().unwrap().iter().any(|n| n["link"] == format!("/approvals/{request_id}")));
    let (status, _) =
        stranger.post(&format!("/approvals/{request_id}/decide"), json!({ "decision": "approved" })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, decided) = b.post(&format!("/approvals/{request_id}/decide"), json!({ "decision": "approved" })).await;
    assert_eq!(status, StatusCode::OK, "{decided}");
    assert_eq!(decided["status"], "approved");
    let (_, applied) = a.get(&path).await;
    assert_eq!(applied["withdrawApprovals"], 1);
    assert_eq!(applied["transferNoticeDays"], 30);
    assert!(applied["pendingChange"].is_null());
    let (_, audit) = a.get(&format!("/accounts/{child}/audit")).await;
    assert!(audit.as_array().unwrap().iter().any(|e| e["action"] == "child_policy.updated"));

    // A rejection leaves the policy as it was.
    let (status, request) = b.put(&path, policy(2, 10)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{request}");
    let (status, _) = a
        .post(&format!("/approvals/{}/decide", request["id"].as_str().unwrap()), json!({ "decision": "rejected" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, unchanged) = a.get(&path).await;
    assert_eq!(unchanged["transferNoticeDays"], 30);
}

#[tokio::test]
async fn expire_stale_expires_requests_invitations_and_grants_once() {
    let app = TestApp::new().await;
    let a = app.register("Marco Scade").await;
    let b = app.register("Giulia Scade").await;
    let child = child_with_two_guardians(&app, &a, &b).await;
    let child_id: Uuid = child.parse().unwrap();
    let past = || -> chrono::DateTime<chrono::FixedOffset> { (Utc::now() - Duration::hours(1)).into() };

    // A pending request, an invitation and b's grant, all past their date.
    let (status, request) = a.put(&format!("/accounts/{child}/child-policy"), policy(1, 30)).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let request_id: Uuid = request["id"].as_str().unwrap().parse().unwrap();
    let mut r =
        approval_requests::Entity::find_by_id(request_id).one(&app.db).await.unwrap().unwrap().into_active_model();
    r.expires_at = Set(Some(past()));
    r.update(&app.db).await.unwrap();

    let (status, inv) = a
        .post(&format!("/accounts/{child}/invitations"), json!({ "email": "nonna-scade@test.local", "role": "viewer" }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    let inv_id: Uuid = inv["id"].as_str().unwrap().parse().unwrap();
    let mut i = invitations::Entity::find_by_id(inv_id).one(&app.db).await.unwrap().unwrap().into_active_model();
    i.invite_expires_at = Set(past());
    i.update(&app.db).await.unwrap();

    let grant = account_grants::Entity::find()
        .filter(account_grants::Column::AccountId.eq(child_id))
        .filter(account_grants::Column::Status.eq("active"))
        .filter(account_grants::Column::Role.eq("guardian"))
        .all(&app.db)
        .await
        .unwrap()
        .into_iter()
        .find(|g| g.person_id != a.person_id)
        .expect("b's grant");
    let grant_id = grant.id;
    let mut g = grant.into_active_model();
    g.expires_at = Set(Some(past()));
    g.update(&app.db).await.unwrap();

    let changed = api::routes::households::jobs::expire_stale(&app.state).await.unwrap();
    assert!(changed >= 3, "changed {changed}");

    let r = approval_requests::Entity::find_by_id(request_id).one(&app.db).await.unwrap().unwrap();
    assert_eq!(r.status, "expired");
    assert!(r.resolved_at.is_some());
    let i = invitations::Entity::find_by_id(inv_id).one(&app.db).await.unwrap().unwrap();
    assert_eq!(i.status, "expired");
    let g = account_grants::Entity::find_by_id(grant_id).one(&app.db).await.unwrap().unwrap();
    assert_eq!(g.status, "expired");

    // b lost access and was told; a was told about the request, the invitation and b's access.
    let (status, _) = b.get(&format!("/accounts/{child}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, b_notes) = b.get("/notifications").await;
    let titles: Vec<&str> = b_notes.as_array().unwrap().iter().filter_map(|n| n["title"].as_str()).collect();
    assert!(titles.contains(&"Accesso scaduto"), "{titles:?}");
    assert!(titles.contains(&"Richiesta scaduta"), "{titles:?}");
    let (_, a_notes) = a.get("/notifications").await;
    let titles: Vec<&str> = a_notes.as_array().unwrap().iter().filter_map(|n| n["title"].as_str()).collect();
    for t in ["Richiesta scaduta", "Invito scaduto", "Accesso scaduto"] {
        assert!(titles.contains(&t), "{t} missing in {titles:?}");
    }

    // Running again changes nothing for these rows: one audit event each.
    api::routes::households::jobs::expire_stale(&app.state).await.unwrap();
    for (action, subject) in
        [("approval.expired", request_id), ("invitation.expired", inv_id), ("grant.expired", grant_id)]
    {
        let n = audit_events::Entity::find()
            .filter(audit_events::Column::Action.eq(action))
            .filter(audit_events::Column::SubjectId.eq(subject))
            .count(&app.db)
            .await
            .unwrap();
        assert_eq!(n, 1, "{action}");
    }
}
