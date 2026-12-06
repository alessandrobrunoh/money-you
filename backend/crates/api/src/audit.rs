//! Audit trail: every state change worth explaining later ("chi ha cambiato cosa") goes through here.

use entity::audit_events;
use sea_orm::{ActiveModelTrait, ConnectionTrait, Set};
use serde_json::Value;
use uuid::Uuid;

use crate::{authz::AccountCtx, error::ApiResult};

#[derive(Debug, Clone, Copy)]
pub enum Actor {
    Person(Uuid),
    Agent,
    System,
}

pub struct Event<'a> {
    pub household_id: Uuid,
    pub account_id: Option<Uuid>,
    pub actor: Actor,
    /// Dotted verb, e.g. `plan.approved`, `holding.created`, `grant.revoked`.
    pub action: &'a str,
    pub subject_id: Option<Uuid>,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

impl<'a> Event<'a> {
    /// An event by the person acting on `ctx`'s account.
    pub fn on(ctx: &AccountCtx, action: &'a str, subject_id: Option<Uuid>) -> Self {
        Self {
            household_id: ctx.household_id(),
            account_id: Some(ctx.account_id()),
            actor: Actor::Person(ctx.person_id()),
            action,
            subject_id,
            before: None,
            after: None,
        }
    }

    pub fn before(mut self, v: impl serde::Serialize) -> Self {
        self.before = serde_json::to_value(v).ok();
        self
    }

    pub fn after(mut self, v: impl serde::Serialize) -> Self {
        self.after = serde_json::to_value(v).ok();
        self
    }

    pub async fn record(self, db: &impl ConnectionTrait) -> ApiResult<()> {
        let (kind, person) = match self.actor {
            Actor::Person(id) => ("person", Some(id)),
            Actor::Agent => ("agent", None),
            Actor::System => ("system", None),
        };
        audit_events::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(self.household_id),
            account_id: Set(self.account_id),
            actor_person_id: Set(person),
            actor_kind: Set(kind.into()),
            action: Set(self.action.into()),
            subject_id: Set(self.subject_id),
            before: Set(self.before),
            after: Set(self.after),
            created_at: Set(chrono::Utc::now().into()),
        }
        .insert(db)
        .await?;
        Ok(())
    }
}
