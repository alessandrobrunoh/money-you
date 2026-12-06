//! Outbox delivery without SMTP: queued emails are logged and marked `logged`.

mod common;

use std::time::Duration;

use common::TestApp;
use entity::outbox_emails;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use uuid::Uuid;

/// Run deliveries until the row leaves `pending` (another delivery may hold it for a moment).
async fn delivered(app: &TestApp, id: Uuid) -> outbox_emails::Model {
    for _ in 0..50 {
        api::mail::deliver_pending(&app.state).await.expect("delivery runs");
        let row = outbox_emails::Entity::find_by_id(id).one(&app.db).await.unwrap().unwrap();
        if row.status != "pending" {
            return row;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("email {id} still pending");
}

#[tokio::test]
async fn queued_email_is_logged_without_smtp() {
    let app = TestApp::new().await;
    let to = format!("mail-{}@test.local", Uuid::now_v7());
    let id = api::mail::enqueue(&app.db, &to, "Oggetto", "Testo dell'email", "test").await.unwrap();
    let row = outbox_emails::Entity::find_by_id(id).one(&app.db).await.unwrap().unwrap();
    assert_eq!((row.status.as_str(), row.attempts), ("pending", 0));

    let row = delivered(&app, id).await;
    assert_eq!(row.status, "logged");
    assert_eq!(row.attempts, 1);
    assert!(row.sent_at.is_some());
    assert!(row.last_error.is_none());
}

#[tokio::test]
async fn registration_email_is_delivered_in_the_background() {
    let app = TestApp::new().await;
    let user = app.register("Elena").await;
    // Registration spawned a delivery: wait for it without running one ourselves.
    for _ in 0..50 {
        let row = outbox_emails::Entity::find()
            .filter(outbox_emails::Column::ToAddress.eq(user.email.as_str()))
            .filter(outbox_emails::Column::Kind.eq("verify_email"))
            .one(&app.db)
            .await
            .unwrap()
            .expect("verification email queued");
        if row.status == "logged" {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the verification email was not delivered in the background");
}
