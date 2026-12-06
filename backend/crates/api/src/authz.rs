//! Authorization: household tenant + per-account grants (decision D7).
//!
//! - A user belongs to a household through a `persons` row.
//! - A person sees an account only through an active, unexpired `account_grants` row (default deny).
//! - The grant's role gives a default permission set; `permission_overrides` (`{"plan.edit": false}`) adjust it.
//! - An account the caller cannot see answers 404, so its existence does not leak.
//! - Ownership shares (who owns what, for taxes) are separate and never grant access.
//!
//! Handlers resolve the context once and check permissions on it:
//!
//! ```ignore
//! let ctx = authz::account(&state.db, &user, account_id).await?;
//! ctx.require(Permission::PlanEdit)?;
//! ```

use chrono::Utc;
use entity::{account_grants, accounts, persons, user_preferences};
use sea_orm::{ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Owner,
    CoOwner,
    Viewer,
    Guardian,
    Beneficiary,
}

impl Role {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "owner" => Self::Owner,
            "co_owner" => Self::CoOwner,
            "viewer" => Self::Viewer,
            "guardian" => Self::Guardian,
            "beneficiary" => Self::Beneficiary,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::CoOwner => "co_owner",
            Self::Viewer => "viewer",
            Self::Guardian => "guardian",
            Self::Beneficiary => "beneficiary",
        }
    }

    /// Holders decide together: plan approvals, share changes and closing need all of them.
    pub fn is_holder(self) -> bool {
        matches!(self, Self::Owner | Self::CoOwner | Self::Guardian)
    }

    fn defaults(self) -> &'static [Permission] {
        use Permission::*;
        match self {
            Self::Owner | Self::CoOwner => Permission::ALL,
            Self::Guardian => &[
                AccountView,
                BalanceView,
                ReportsView,
                PortfolioWrite,
                PlanEdit,
                PlanApprove,
                BudgetEdit,
                GoalsEdit,
                AgentUse,
                AgentApprove,
                MembersManage,
                AccountManage,
            ],
            Self::Viewer | Self::Beneficiary => &[AccountView, BalanceView, ReportsView],
        }
    }
}

/// What a grant allows on one account. Moving money is out of scope (D2): "write" means recording.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Permission {
    #[serde(rename = "account.view")]
    AccountView,
    #[serde(rename = "balance.view")]
    BalanceView,
    #[serde(rename = "reports.view")]
    ReportsView,
    /// Holdings, transactions, connections, imports, PAC, alerts.
    #[serde(rename = "portfolio.write")]
    PortfolioWrite,
    /// Create and edit plan drafts, the monthly run, rebalancing.
    #[serde(rename = "plan.edit")]
    PlanEdit,
    #[serde(rename = "plan.approve")]
    PlanApprove,
    #[serde(rename = "budget.edit")]
    BudgetEdit,
    #[serde(rename = "goals.edit")]
    GoalsEdit,
    #[serde(rename = "agent.use")]
    AgentUse,
    /// Apply what the agent proposes.
    #[serde(rename = "agent.approve")]
    AgentApprove,
    /// Invite, change and revoke grants.
    #[serde(rename = "members.manage")]
    MembersManage,
    /// Rename, change policy, start closing or splitting the account.
    #[serde(rename = "account.manage")]
    AccountManage,
}

impl Permission {
    pub const ALL: &'static [Permission] = &[
        Self::AccountView,
        Self::BalanceView,
        Self::ReportsView,
        Self::PortfolioWrite,
        Self::PlanEdit,
        Self::PlanApprove,
        Self::BudgetEdit,
        Self::GoalsEdit,
        Self::AgentUse,
        Self::AgentApprove,
        Self::MembersManage,
        Self::AccountManage,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Self::AccountView => "account.view",
            Self::BalanceView => "balance.view",
            Self::ReportsView => "reports.view",
            Self::PortfolioWrite => "portfolio.write",
            Self::PlanEdit => "plan.edit",
            Self::PlanApprove => "plan.approve",
            Self::BudgetEdit => "budget.edit",
            Self::GoalsEdit => "goals.edit",
            Self::AgentUse => "agent.use",
            Self::AgentApprove => "agent.approve",
            Self::MembersManage => "members.manage",
            Self::AccountManage => "account.manage",
        }
    }
}

/// Effective permissions: role defaults, then overrides. `account.view` cannot be overridden away.
pub fn effective_permissions(role: Role, overrides: &serde_json::Value) -> Vec<Permission> {
    Permission::ALL
        .iter()
        .copied()
        .filter(|p| {
            let default = role.defaults().contains(p);
            if *p == Permission::AccountView {
                return default;
            }
            overrides.get(p.key()).and_then(|v| v.as_bool()).unwrap_or(default)
        })
        .collect()
}

/// The caller inside their active household.
#[derive(Debug, Clone)]
pub struct HouseholdCtx {
    pub user_id: Uuid,
    pub household_id: Uuid,
    pub person: persons::Model,
}

impl HouseholdCtx {
    pub fn is_admin(&self) -> bool {
        self.person.household_role == "admin"
    }
}

/// Resolve the caller's household: the one in their preferences, else the first they belong to.
pub async fn household(db: &impl ConnectionTrait, user: &AuthUser) -> ApiResult<HouseholdCtx> {
    let preferred =
        user_preferences::Entity::find_by_id(user.user_id).one(db).await?.and_then(|p| p.active_household_id);

    let mut query = persons::Entity::find().filter(persons::Column::UserId.eq(user.user_id));
    if let Some(household_id) = preferred {
        query = query.filter(persons::Column::HouseholdId.eq(household_id));
    }
    let person = match query.order_by_asc(persons::Column::CreatedAt).one(db).await? {
        Some(p) => p,
        None => persons::Entity::find()
            .filter(persons::Column::UserId.eq(user.user_id))
            .order_by_asc(persons::Column::CreatedAt)
            .one(db)
            .await?
            .ok_or_else(|| ApiError::forbidden("no_household"))?,
    };
    Ok(HouseholdCtx { user_id: user.user_id, household_id: person.household_id, person })
}

/// The caller on one account.
#[derive(Debug, Clone)]
pub struct AccountCtx {
    pub user_id: Uuid,
    pub account: accounts::Model,
    pub person: persons::Model,
    pub grant: account_grants::Model,
    pub role: Role,
    pub permissions: Vec<Permission>,
}

impl AccountCtx {
    pub fn account_id(&self) -> Uuid {
        self.account.id
    }

    pub fn household_id(&self) -> Uuid {
        self.account.household_id
    }

    pub fn person_id(&self) -> Uuid {
        self.person.id
    }

    pub fn can(&self, permission: Permission) -> bool {
        self.permissions.contains(&permission)
    }

    /// 403 with the missing permission's key as the message.
    pub fn require(&self, permission: Permission) -> ApiResult<()> {
        if self.can(permission) { Ok(()) } else { Err(ApiError::forbidden(permission.key())) }
    }

    /// Closed and transferred accounts are read-only.
    pub fn require_writable(&self) -> ApiResult<()> {
        match self.account.status.as_str() {
            "active" | "closing" => Ok(()),
            _ => Err(ApiError::Conflict("Il conto è chiuso: si può solo consultare".into())),
        }
    }
}

fn grant_is_live(grant: &account_grants::Model) -> bool {
    grant.status == "active" && grant.expires_at.is_none_or(|at| at > Utc::now())
}

/// Resolve the caller's access to `account_id`, or 404 if they have none.
pub async fn account(db: &impl ConnectionTrait, user: &AuthUser, account_id: Uuid) -> ApiResult<AccountCtx> {
    let not_found = || ApiError::NotFound("account");
    let account = accounts::Entity::find_by_id(account_id).one(db).await?.ok_or_else(not_found)?;
    let person = persons::Entity::find()
        .filter(persons::Column::HouseholdId.eq(account.household_id))
        .filter(persons::Column::UserId.eq(user.user_id))
        .one(db)
        .await?
        .ok_or_else(not_found)?;
    let grant = account_grants::Entity::find()
        .filter(account_grants::Column::AccountId.eq(account_id))
        .filter(account_grants::Column::PersonId.eq(person.id))
        .filter(account_grants::Column::Status.eq("active"))
        .one(db)
        .await?
        .filter(grant_is_live)
        .ok_or_else(not_found)?;
    let role = Role::parse(&grant.role).ok_or_else(|| anyhow::anyhow!("unknown role {}", grant.role))?;
    let permissions = effective_permissions(role, &grant.permission_overrides);
    Ok(AccountCtx { user_id: user.user_id, account, person, grant, role, permissions })
}

/// Every account the person can see, with the grant that allows it, in creation order.
pub async fn visible_accounts(
    db: &impl ConnectionTrait,
    person_id: Uuid,
) -> ApiResult<Vec<(accounts::Model, account_grants::Model)>> {
    let rows = account_grants::Entity::find()
        .filter(account_grants::Column::PersonId.eq(person_id))
        .filter(account_grants::Column::Status.eq("active"))
        .find_also_related(accounts::Entity)
        .all(db)
        .await?;
    let mut out: Vec<_> =
        rows.into_iter().filter(|(g, _)| grant_is_live(g)).filter_map(|(g, a)| a.map(|a| (a, g))).collect();
    out.sort_by_key(|(a, _)| a.created_at);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn viewer_is_read_only() {
        let perms = effective_permissions(Role::Viewer, &json!({}));
        assert!(perms.contains(&Permission::BalanceView));
        assert!(!perms.contains(&Permission::PortfolioWrite));
        assert!(!perms.contains(&Permission::PlanApprove));
    }

    #[test]
    fn overrides_restrict_and_extend() {
        let perms = effective_permissions(Role::CoOwner, &json!({"plan.edit": false}));
        assert!(!perms.contains(&Permission::PlanEdit));
        assert!(perms.contains(&Permission::PlanApprove));

        let perms = effective_permissions(Role::Viewer, &json!({"goals.edit": true, "account.view": false}));
        assert!(perms.contains(&Permission::GoalsEdit));
        assert!(perms.contains(&Permission::AccountView));
    }
}
