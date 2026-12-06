//! Outgoing email through the `outbox_emails` table: handlers [`enqueue`] inside their transaction, then
//! [`deliver_pending`] sends the rows over SMTP (`SMTP_URL`) or, when SMTP is not configured, only logs them and
//! marks them `logged` (development: the text stays readable in the table).
//!
//! Delivery runs from the scheduler and, right after a request enqueued something, in the background
//! ([`spawn_delivery`]) so a verification or reset email does not wait for the next tick. Rows are claimed with
//! `FOR UPDATE SKIP LOCKED`, so concurrent runs never send the same email twice. A failed send is retried on later
//! runs until [`MAX_ATTEMPTS`]; permanent failures (bad address, SMTP 5xx) stop at once. Either way the row ends
//! `failed` with `last_error`.

pub mod templates;

use anyhow::Context;
use chrono::Utc;
use entity::outbox_emails;
use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, header::ContentType},
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait,
    sea_query::{LockBehavior, LockType},
};
use uuid::Uuid;

use crate::{error::ApiResult, state::AppState};

/// Sends tried before a row is marked `failed`.
pub const MAX_ATTEMPTS: i32 = 5;
/// Rows handled per run.
const BATCH: u64 = 50;

/// Queue an email; it is delivered by [`deliver_pending`]. Call it inside the transaction that caused it, so the
/// email exists only if the change was committed.
pub async fn enqueue(
    db: &impl ConnectionTrait,
    to: &str,
    subject: &str,
    body_text: &str,
    kind: &str,
) -> ApiResult<Uuid> {
    let row = outbox_emails::ActiveModel {
        id: Set(Uuid::now_v7()),
        to_address: Set(to.into()),
        subject: Set(subject.into()),
        body_text: Set(body_text.into()),
        kind: Set(kind.into()),
        status: Set("pending".into()),
        attempts: Set(0),
        last_error: Set(None),
        created_at: Set(Utc::now().into()),
        sent_at: Set(None),
    }
    .insert(db)
    .await?;
    Ok(row.id)
}

/// Run [`deliver_pending`] in the background now (after the enqueuing transaction committed). Errors are only
/// logged: the scheduler retries.
pub fn spawn_delivery(state: &AppState) {
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(error) = deliver_pending(&state).await {
            tracing::warn!(error = ?error, "background email delivery failed");
        }
    });
}

/// Deliver pending emails; returns how many were processed.
pub async fn deliver_pending(state: &AppState) -> anyhow::Result<usize> {
    let mailer = match state.config.smtp_url.as_deref() {
        Some(url) => Some(AsyncSmtpTransport::<Tokio1Executor>::from_url(url).context("invalid SMTP_URL")?.build()),
        None => None,
    };

    let txn = state.db.begin().await?;
    let rows = outbox_emails::Entity::find()
        .filter(outbox_emails::Column::Status.eq("pending"))
        .order_by_asc(outbox_emails::Column::CreatedAt)
        .limit(BATCH)
        .lock_with_behavior(LockType::Update, LockBehavior::SkipLocked)
        .all(&txn)
        .await?;
    let processed = rows.len();

    for row in rows {
        let outcome = match &mailer {
            None => {
                tracing::info!(
                    to = %row.to_address,
                    subject = %row.subject,
                    kind = %row.kind,
                    body = %row.body_text,
                    "email logged (SMTP_URL not set)"
                );
                Ok("logged")
            }
            Some(mailer) => send(mailer, &state.config.mail_from, &row).await.map(|()| "sent"),
        };
        let attempts = row.attempts + 1;
        let id = row.id;
        let mut active = row.into_active_model();
        active.attempts = Set(attempts);
        match outcome {
            Ok(status) => {
                active.status = Set(status.into());
                active.sent_at = Set(Some(Utc::now().into()));
                active.last_error = Set(None);
            }
            Err(failure) => {
                let status = status_after_failure(attempts, failure.permanent);
                tracing::warn!(email_id = %id, attempts, status, error = %failure.message, "email delivery failed");
                active.status = Set(status.into());
                active.last_error = Set(Some(failure.message.chars().take(500).collect()));
            }
        }
        active.update(&txn).await?;
    }
    txn.commit().await?;
    Ok(processed)
}

struct SendFailure {
    message: String,
    /// Retrying cannot help (malformed address, SMTP 5xx).
    permanent: bool,
}

async fn send(
    mailer: &AsyncSmtpTransport<Tokio1Executor>,
    from: &str,
    row: &outbox_emails::Model,
) -> Result<(), SendFailure> {
    let permanent = |message: String| SendFailure { message, permanent: true };
    let from: Mailbox = from.parse().map_err(|e| permanent(format!("invalid MAIL_FROM: {e}")))?;
    let to: Mailbox = row.to_address.parse().map_err(|e| permanent(format!("invalid recipient: {e}")))?;
    let message = Message::builder()
        .from(from)
        .to(to)
        .subject(row.subject.clone())
        .header(ContentType::TEXT_PLAIN)
        .body(row.body_text.clone())
        .map_err(|e| permanent(format!("building message: {e}")))?;
    mailer
        .send(message)
        .await
        .map(|_| ())
        .map_err(|e| SendFailure { permanent: e.is_permanent(), message: e.to_string() })
}

/// Status of a row after a failed send: retried (`pending`) until [`MAX_ATTEMPTS`], `failed` afterwards or when
/// the failure is permanent.
fn status_after_failure(attempts: i32, permanent: bool) -> &'static str {
    if permanent || attempts >= MAX_ATTEMPTS { "failed" } else { "pending" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_failures_retry_until_the_limit() {
        assert_eq!(status_after_failure(1, false), "pending");
        assert_eq!(status_after_failure(MAX_ATTEMPTS - 1, false), "pending");
        assert_eq!(status_after_failure(MAX_ATTEMPTS, false), "failed");
        assert_eq!(status_after_failure(1, true), "failed");
    }
}
