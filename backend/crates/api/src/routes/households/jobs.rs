//! Background work of the households module, called by the scheduler in `crate::jobs`.
//!
//! Every expiry is a conditional update (`… WHERE status = 'pending'/'active'`), so a row is expired, audited and
//! notified exactly once even when two runs overlap.

use std::collections::BTreeSet;

use chrono::{DateTime, FixedOffset, Utc};
use entity::{account_grants, accounts, approval_decisions, approval_requests, invitations, persons};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseConnection, EntityTrait, QueryFilter, TransactionTrait, sea_query::Expr,
};
use serde_json::json;
use uuid::Uuid;

use super::{approvals::describe, notifications::notify};
use crate::{
    audit::{Actor, Event},
    state::AppState,
};

/// Expire approval requests, invitations and grants past their date; returns how many rows changed.
pub async fn expire_stale(state: &AppState) -> anyhow::Result<usize> {
    let db = &state.db;
    let now: DateTime<FixedOffset> = Utc::now().into();
    let mut changed = expire_approvals(db, now).await?;
    changed += expire_invitations(db, now).await?;
    changed += expire_grants(db, now).await?;
    Ok(changed)
}

fn system_event<'a>(account: &accounts::Model, action: &'a str, subject_id: Uuid) -> Event<'a> {
    Event {
        household_id: account.household_id,
        account_id: Some(account.id),
        actor: Actor::System,
        action,
        subject_id: Some(subject_id),
        before: None,
        after: None,
    }
}

async fn expire_approvals(db: &DatabaseConnection, now: DateTime<FixedOffset>) -> anyhow::Result<usize> {
    let stale = approval_requests::Entity::find()
        .filter(approval_requests::Column::Status.eq("pending"))
        .filter(approval_requests::Column::ExpiresAt.lte(now))
        .find_also_related(accounts::Entity)
        .all(db)
        .await?;
    let mut changed = 0;
    for (request, account) in stale {
        let Some(account) = account else { continue };
        let txn = db.begin().await?;
        let updated = approval_requests::Entity::update_many()
            .col_expr(approval_requests::Column::Status, Expr::value("expired"))
            .col_expr(approval_requests::Column::ResolvedAt, Expr::value(now))
            .filter(approval_requests::Column::Id.eq(request.id))
            .filter(approval_requests::Column::Status.eq("pending"))
            .exec(&txn)
            .await?;
        if updated.rows_affected == 0 {
            continue;
        }
        system_event(&account, "approval.expired", request.id)
            .before(json!({ "status": "pending", "action": request.action }))
            .after(json!({ "status": "expired" }))
            .record(&txn)
            .await?;
        let mut people: BTreeSet<Uuid> = approval_decisions::Entity::find()
            .filter(approval_decisions::Column::RequestId.eq(request.id))
            .all(&txn)
            .await?
            .into_iter()
            .map(|d| d.person_id)
            .collect();
        people.extend(request.requested_by);
        let body = format!("{} · {}: nessuna decisione entro la scadenza", account.name, describe(&request.action));
        let link = format!("/approvals/{}", request.id);
        for person_id in people {
            notify(&txn, person_id, "Richiesta scaduta", &body, Some(&link)).await?;
        }
        txn.commit().await?;
        changed += 1;
    }
    Ok(changed)
}

async fn expire_invitations(db: &DatabaseConnection, now: DateTime<FixedOffset>) -> anyhow::Result<usize> {
    let stale = invitations::Entity::find()
        .filter(invitations::Column::Status.eq("pending"))
        .filter(invitations::Column::InviteExpiresAt.lte(now))
        .find_also_related(accounts::Entity)
        .all(db)
        .await?;
    let mut changed = 0;
    for (invitation, account) in stale {
        let Some(account) = account else { continue };
        let txn = db.begin().await?;
        let updated = invitations::Entity::update_many()
            .col_expr(invitations::Column::Status, Expr::value("expired"))
            .filter(invitations::Column::Id.eq(invitation.id))
            .filter(invitations::Column::Status.eq("pending"))
            .exec(&txn)
            .await?;
        if updated.rows_affected == 0 {
            continue;
        }
        system_event(&account, "invitation.expired", invitation.id)
            .after(json!({ "email": invitation.email, "role": invitation.role }))
            .record(&txn)
            .await?;
        if let Some(inviter) = invitation.invited_by {
            let body =
                format!("L'invito a {} per il conto {} è scaduto senza risposta", invitation.email, account.name);
            let link = format!("/accounts/{}/members", account.id);
            notify(&txn, inviter, "Invito scaduto", &body, Some(&link)).await?;
        }
        txn.commit().await?;
        changed += 1;
    }
    Ok(changed)
}

async fn expire_grants(db: &DatabaseConnection, now: DateTime<FixedOffset>) -> anyhow::Result<usize> {
    let stale = account_grants::Entity::find()
        .filter(account_grants::Column::Status.eq("active"))
        .filter(account_grants::Column::ExpiresAt.lte(now))
        .find_also_related(accounts::Entity)
        .all(db)
        .await?;
    let mut changed = 0;
    for (grant, account) in stale {
        let Some(account) = account else { continue };
        let txn = db.begin().await?;
        let updated = account_grants::Entity::update_many()
            .col_expr(account_grants::Column::Status, Expr::value("expired"))
            .filter(account_grants::Column::Id.eq(grant.id))
            .filter(account_grants::Column::Status.eq("active"))
            .exec(&txn)
            .await?;
        if updated.rows_affected == 0 {
            continue;
        }
        system_event(&account, "grant.expired", grant.id)
            .before(json!({ "status": "active", "role": grant.role, "personId": grant.person_id }))
            .after(json!({ "status": "expired" }))
            .record(&txn)
            .await?;
        notify_grant_expired(&txn, &grant, &account).await?;
        txn.commit().await?;
        changed += 1;
    }
    Ok(changed)
}

/// Tell the person who lost access, and whoever granted it.
async fn notify_grant_expired(
    db: &impl ConnectionTrait,
    grant: &account_grants::Model,
    account: &accounts::Model,
) -> anyhow::Result<()> {
    let body = format!("Il tuo accesso al conto {} è scaduto", account.name);
    notify(db, grant.person_id, "Accesso scaduto", &body, None).await?;
    if let Some(granter) = grant.granted_by.filter(|g| *g != grant.person_id) {
        let name = persons::Entity::find_by_id(grant.person_id).one(db).await?.map(|p| p.display_name);
        let body =
            format!("L'accesso di {} al conto {} è scaduto", name.as_deref().unwrap_or("un membro"), account.name);
        let link = format!("/accounts/{}/members", account.id);
        notify(db, granter, "Accesso scaduto", &body, Some(&link)).await?;
    }
    Ok(())
}
