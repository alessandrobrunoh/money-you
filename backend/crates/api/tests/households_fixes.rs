//! Approvals by scope, Italian messages and invitation emails.

mod common;

use axum::http::StatusCode;
use common::{Client, TestApp};
use entity::outbox_emails;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use uuid::Uuid;

async fn invite(a: &Client<'_>, account_id: &str, email: &str, role: &str) -> Value {
    let (status, inv) =
        a.post(&format!("/accounts/{account_id}/invitations"), json!({ "email": email, "role": role })).await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    inv
}

/// A creates a joint account and B joins it as co-owner. Returns the account id.
async fn joint_with(a: &Client<'_>, b: &Client<'_>) -> String {
    let (status, account) = a.post("/accounts", json!({ "name": "Casa", "kind": "joint" })).await;
    assert_eq!(status, StatusCode::CREATED, "{account}");
    let id = account["id"].as_str().unwrap().to_owned();
    let token = invite(a, &id, &b.email, "co_owner").await["token"].as_str().unwrap().to_owned();
    let (status, body) = b.post(&format!("/invitations/{token}/accept"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    id
}

fn ids(list: &Value) -> Vec<&str> {
    list.as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect()
}

#[tokio::test]
async fn requesters_see_their_pending_requests_with_scope() {
    let app = TestApp::new().await;
    let a = app.register("Anna").await;
    let b = app.register("Bruno").await;
    let joint = joint_with(&a, &b).await;
    let (_, members) = a.get(&format!("/accounts/{joint}/members")).await;
    let b_person = members.as_array().unwrap().iter().find(|m| m["isMe"] == false).unwrap()["personId"].clone();
    let (status, pending) = a
        .put(
            &format!("/accounts/{joint}/shares"),
            json!({ "shares": [{ "personId": a.person_id, "shareBp": 5000 }, { "personId": b_person, "shareBp": 5000 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{pending}");
    let id = pending["id"].as_str().unwrap();

    // Default (`mine`): only what waits for the caller's decision.
    let (_, mine) = a.get("/approvals").await;
    assert!(!ids(&mine).contains(&id));
    let (_, mine) = a.get("/approvals?scope=mine").await;
    assert!(!ids(&mine).contains(&id));
    // `created`: the requester sees it again after a reload.
    let (status, created) = a.get("/approvals?scope=created").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ids(&created), vec![id]);
    assert_eq!(created[0]["myDecision"], "approved");
    assert_eq!(created[0]["status"], "pending");
    let (_, all) = a.get("/approvals?scope=all").await;
    assert_eq!(ids(&all), vec![id]);

    // B is an approver, not the requester.
    let (_, theirs) = b.get("/approvals").await;
    assert_eq!(ids(&theirs), vec![id]);
    let (_, theirs) = b.get("/approvals?scope=created").await;
    assert!(ids(&theirs).is_empty());
    let (_, theirs) = b.get("/approvals?scope=all").await;
    assert_eq!(ids(&theirs), vec![id]);

    // Once decided it leaves every scope.
    let (status, _) = b.post(&format!("/approvals/{id}/decide"), json!({ "decision": "approved" })).await;
    assert_eq!(status, StatusCode::OK);
    let (_, created) = a.get("/approvals?scope=created").await;
    assert!(ids(&created).is_empty());

    let (status, err) = a.get("/approvals?scope=everything").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["error"]["details"]["scope"][0]["code"], "one_of");
}

#[tokio::test]
async fn household_errors_are_in_italian() {
    let app = TestApp::new().await;
    let a = app.register("Carla").await;
    let b = app.register("Dario").await;
    let joint = joint_with(&a, &b).await;

    // A owns 100% of the joint account: leaving it needs a new split first.
    let (_, members) = a.get(&format!("/accounts/{joint}/members")).await;
    let my_grant = members.as_array().unwrap().iter().find(|m| m["isMe"] == true).unwrap()["grantId"].clone();
    let (status, err) = a.delete(&format!("/accounts/{joint}/grants/{}", my_grant.as_str().unwrap())).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"]["code"], "conflict");
    assert_eq!(err["error"]["message"], "Questa persona ha una quota del conto: cambia prima le quote");

    // Duplicate invitation, already a member.
    invite(&a, &joint, "ospite@test.local", "viewer").await;
    let (status, err) = a
        .post(&format!("/accounts/{joint}/invitations"), json!({ "email": "ospite@test.local", "role": "viewer" }))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"]["message"], "C'è già un invito in attesa per questa email");
    let (status, err) =
        a.post(&format!("/accounts/{joint}/invitations"), json!({ "email": b.email, "role": "viewer" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"]["message"], "Questa persona ha già accesso al conto");

    // Validation keeps the field and code, with an Italian message.
    let (status, err) =
        a.post(&format!("/accounts/{joint}/invitations"), json!({ "email": "non-una-email", "role": "viewer" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["error"]["details"]["email"][0]["code"], "email");
    assert_eq!(err["error"]["details"]["email"][0]["message"], "Indirizzo email non valido");
    let (status, err) = a.post(&a.acct("/invitations"), json!({ "email": "x@test.local", "role": "co_owner" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["error"]["details"]["role"][0]["code"], "not_assignable");
    assert_eq!(err["error"]["details"]["role"][0]["message"], "Questo ruolo non è previsto per questo tipo di conto");

    // Approvals: deciding twice, and a pending duplicate.
    let (status, pending) = a.post(&format!("/accounts/{joint}/close"), json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{pending}");
    let id = pending["id"].as_str().unwrap();
    let (status, err) = a.post(&format!("/approvals/{id}/decide"), json!({ "decision": "approved" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"]["message"], "Hai già risposto a questa richiesta");
    let (status, err) = a.post(&format!("/accounts/{joint}/close"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"]["message"], "C'è già una richiesta in attesa per questa modifica");
    let (_, rejected) = b.post(&format!("/approvals/{id}/decide"), json!({ "decision": "rejected" })).await;
    assert_eq!(rejected["status"], "rejected");
    let (status, err) = b.post(&format!("/approvals/{id}/decide"), json!({ "decision": "approved" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"]["message"], "La richiesta è stata rifiutata");

    // People: a minor needs a birth date.
    let (status, err) = a.post("/household/persons", json!({ "displayName": "Leo", "kind": "minor" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{err}");
    assert_eq!(err["error"]["details"]["birthDate"][0]["message"], "Indica la data di nascita del minorenne");
}

#[tokio::test]
async fn invitations_are_emailed() {
    let app = TestApp::with_config(|c| c.public_app_url = "https://app.example".into()).await;
    let a = app.register("Elisa").await;
    let email = format!("nuovo-{}@test.local", Uuid::now_v7());
    let inv = invite(&a, &a.account_id.to_string(), &email, "viewer").await;
    let token = inv["token"].as_str().unwrap();

    let row = outbox_emails::Entity::find()
        .filter(outbox_emails::Column::ToAddress.eq(email.as_str()))
        .one(&app.db)
        .await
        .unwrap()
        .expect("invitation email queued");
    assert_eq!(row.kind, "invitation");
    assert_eq!(row.subject, "Elisa ti invita su Money You");
    assert!(row.body_text.contains(&format!("https://app.example/invitations/{token}\n")), "{}", row.body_text);
    assert!(row.body_text.contains("ospite in sola lettura"), "{}", row.body_text);

    // An existing user gets the email and the in-app notification.
    let b = app.register("Fabio").await;
    let inv = invite(&a, &a.account_id.to_string(), &b.email, "viewer").await;
    let token = inv["token"].as_str().unwrap();
    let rows = outbox_emails::Entity::find()
        .filter(outbox_emails::Column::ToAddress.eq(b.email.as_str()))
        .filter(outbox_emails::Column::Kind.eq("invitation"))
        .all(&app.db)
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    let (_, notes) = b.get("/notifications").await;
    assert!(notes.as_array().unwrap().iter().any(|n| n["link"] == format!("/invitations/{token}")));
}
