//! Helpers shared by the household submodules: DTOs, grant/holder lookups, validation and response shapes.

use std::collections::HashMap;

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{account_grants, accounts, households, ownership_shares, persons};
use rust_decimal::Decimal;
use sea_orm::{ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use utoipa::ToSchema;
use uuid::Uuid;

use super::approvals::ApprovalDto;
use crate::{
    authz::{self, Permission, Role},
    domain::valuation,
    error::{ApiError, ApiResult},
};

// ---------- responses ----------

/// A write that either took effect (200) or became an approval request other holders must sign (202).
pub enum Outcome<T> {
    Applied(T),
    Pending(Box<ApprovalDto>),
}

impl<T> Outcome<T> {
    pub fn pending(approval: ApprovalDto) -> Self {
        Self::Pending(Box::new(approval))
    }
}

impl<T: Serialize> IntoResponse for Outcome<T> {
    fn into_response(self) -> Response {
        match self {
            Self::Applied(v) => (StatusCode::OK, Json(v)).into_response(),
            Self::Pending(a) => (StatusCode::ACCEPTED, Json(a)).into_response(),
        }
    }
}

/// A person of the household, as shown next to what they did.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = HouseholdPersonRef)]
pub struct PersonRef {
    pub id: Uuid,
    #[schema(example = "Mario Rossi")]
    pub display_name: String,
    #[schema(example = "MR")]
    pub initials: String,
    #[schema(example = "primary")]
    pub color: String,
}

impl From<&persons::Model> for PersonRef {
    fn from(p: &persons::Model) -> Self {
        Self { id: p.id, display_name: p.display_name.clone(), initials: p.initials.clone(), color: p.color.clone() }
    }
}

/// An account as the caller sees it: their role and effective permissions on it.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Account)]
pub struct AccountDto {
    pub id: Uuid,
    pub household_id: Uuid,
    #[schema(example = "La mia famiglia")]
    pub household_name: String,
    #[schema(example = "Conto personale")]
    pub name: String,
    /// `personal`, `joint`, `child` or `sandbox`.
    #[schema(example = "personal")]
    pub kind: String,
    /// `active`, `closing`, `closed` or `transferred`.
    #[schema(example = "active")]
    pub status: String,
    #[schema(example = "primary")]
    pub color: String,
    pub is_simulated: bool,
    #[schema(example = "EUR")]
    pub base_currency: String,
    /// The minor a `child` account belongs to.
    pub beneficiary_person_id: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
    /// `owner`, `co_owner`, `viewer`, `guardian` or `beneficiary`.
    #[schema(value_type = String, example = "owner")]
    pub role: Role,
    /// Effective permissions, such as `account.view` or `plan.approve`.
    #[schema(value_type = Vec<String>, example = json!(["account.view", "balance.view"]))]
    pub permissions: Vec<Permission>,
    /// Market value of the account; omitted (null) without `balance.view`.
    pub total_value: Option<Decimal>,
}

/// The account as `grant`'s person sees it. Loads the valuation only when the grant allows `balance.view`.
pub async fn account_dto(
    db: &impl ConnectionTrait,
    account: accounts::Model,
    grant: &account_grants::Model,
    household_name: String,
) -> ApiResult<AccountDto> {
    let role = Role::parse(&grant.role).ok_or_else(|| anyhow::anyhow!("unknown role {}", grant.role))?;
    let permissions = authz::effective_permissions(role, &grant.permission_overrides);
    let total_value = if permissions.contains(&Permission::BalanceView) {
        Some(valuation::load(db, account.id).await?.total())
    } else {
        None
    };
    Ok(AccountDto {
        id: account.id,
        household_id: account.household_id,
        household_name,
        name: account.name,
        kind: account.kind,
        status: account.status,
        color: account.color,
        is_simulated: account.is_simulated,
        base_currency: account.base_currency,
        beneficiary_person_id: account.beneficiary_person_id,
        created_at: account.created_at,
        role,
        permissions,
        total_value,
    })
}

pub async fn household_name(db: &impl ConnectionTrait, household_id: Uuid) -> ApiResult<String> {
    households::Entity::find_by_id(household_id).one(db).await?.map(|h| h.name).ok_or(ApiError::NotFound("household"))
}

// ---------- lookups ----------

/// Every person the user is, one per household they belong to.
pub async fn user_persons(db: &impl ConnectionTrait, user_id: Uuid) -> ApiResult<Vec<persons::Model>> {
    Ok(persons::Entity::find()
        .filter(persons::Column::UserId.eq(user_id))
        .order_by_asc(persons::Column::CreatedAt)
        .all(db)
        .await?)
}

pub fn grant_is_live(grant: &account_grants::Model) -> bool {
    grant.status == "active" && grant.expires_at.is_none_or(|at| at > Utc::now())
}

/// Active, unexpired grants on the account with their person, in creation order.
pub async fn live_grants(
    db: &impl ConnectionTrait,
    account_id: Uuid,
) -> ApiResult<Vec<(account_grants::Model, persons::Model)>> {
    let grants: Vec<_> = account_grants::Entity::find()
        .filter(account_grants::Column::AccountId.eq(account_id))
        .filter(account_grants::Column::Status.eq("active"))
        .order_by_asc(account_grants::Column::CreatedAt)
        .all(db)
        .await?
        .into_iter()
        .filter(grant_is_live)
        .collect();
    let people = persons_by_id(db, grants.iter().map(|g| g.person_id)).await?;
    Ok(grants.into_iter().filter_map(|g| people.get(&g.person_id).cloned().map(|p| (g, p))).collect())
}

/// Holders (owner, co-owner, guardian) decide together on shares, closing and restricting each other.
pub async fn holders(
    db: &impl ConnectionTrait,
    account_id: Uuid,
) -> ApiResult<Vec<(account_grants::Model, persons::Model)>> {
    Ok(live_grants(db, account_id)
        .await?
        .into_iter()
        .filter(|(g, _)| Role::parse(&g.role).is_some_and(Role::is_holder))
        .collect())
}

pub async fn persons_by_id(
    db: &impl ConnectionTrait,
    ids: impl IntoIterator<Item = Uuid>,
) -> ApiResult<HashMap<Uuid, persons::Model>> {
    let mut ids: Vec<Uuid> = ids.into_iter().collect();
    ids.sort();
    ids.dedup();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    Ok(persons::Entity::find()
        .filter(persons::Column::Id.is_in(ids))
        .all(db)
        .await?
        .into_iter()
        .map(|p| (p.id, p))
        .collect())
}

/// The ownership shares in force today (open-ended rows).
pub async fn current_shares(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Vec<ownership_shares::Model>> {
    Ok(ownership_shares::Entity::find()
        .filter(ownership_shares::Column::AccountId.eq(account_id))
        .filter(ownership_shares::Column::ValidTo.is_null())
        .order_by_desc(ownership_shares::Column::ShareBp)
        .all(db)
        .await?)
}

// ---------- messages ----------
//
// Every message a household endpoint returns is Italian and can be shown as is; the machine-readable part is the
// error `code` (and, for 422s, the field and its `code`), which stays stable.

pub const ROLE_NOT_ALLOWED: &str = "Questo ruolo non è previsto per questo tipo di conto";
pub const LAST_HOLDER: &str = "Il conto deve avere almeno un titolare";
pub const NOT_IN_HOUSEHOLD: &str = "Questa persona non fa parte della famiglia";

/// "Il conto è chiuso" and friends, for a conflict on an account that is not open.
pub fn account_status_message(status: &str) -> String {
    match status {
        "closed" => "Il conto è chiuso".into(),
        "closing" => "Il conto è in chiusura".into(),
        "transferred" => "Il conto è stato trasferito".into(),
        _ => "Il conto non è attivo".into(),
    }
}

// ---------- validation ----------

/// A 422 in the same shape `validator` produces: `{ field: [{ code, message, params }] }`.
pub fn invalid(field: &str, code: &str, message: &str) -> ApiError {
    ApiError::Validation(json!({ field: [{ "code": code, "message": message, "params": {} }] }))
}

/// Overrides are `{ "<permission key>": bool }` with known keys only.
pub fn validate_overrides(overrides: &Value) -> ApiResult<()> {
    let Some(map) = overrides.as_object() else {
        return Err(invalid("permissionOverrides", "type", "I permessi devono essere un oggetto"));
    };
    for (key, value) in map {
        if !Permission::ALL.iter().any(|p| p.key() == key) {
            return Err(invalid("permissionOverrides", "unknown_permission", &format!("Permesso sconosciuto: {key}")));
        }
        if !value.is_boolean() {
            return Err(invalid("permissionOverrides", "type", "Ogni permesso va attivato o disattivato (sì/no)"));
        }
    }
    Ok(())
}

pub fn validate_future(field: &str, at: Option<DateTime<FixedOffset>>) -> ApiResult<()> {
    match at {
        Some(at) if at <= Utc::now() => Err(invalid(field, "past", "La data deve essere nel futuro")),
        _ => Ok(()),
    }
}

/// Distinguish "absent" (`None`) from "explicitly null" (`Some(None)`) in PATCH bodies.
pub fn double_option<'de, T, D>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(de).map(Some)
}

/// Whole years between `birth` and `today`.
pub fn age_on(birth: NaiveDate, today: NaiveDate) -> i32 {
    use chrono::Datelike;
    let mut age = today.year() - birth.year();
    if (today.month(), today.day()) < (birth.month(), birth.day()) {
        age -= 1;
    }
    age
}

/// Colour tokens are short identifiers (`primary`, `tertiary`, ...).
pub fn validate_color(color: &str) -> ApiResult<()> {
    let ok = !color.is_empty()
        && color.len() <= 32
        && color.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(()) } else { Err(invalid("color", "format", "Colore non valido")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn age_counts_birthdays() {
        let d = |y, m, day| NaiveDate::from_ymd_opt(y, m, day).unwrap();
        assert_eq!(age_on(d(2018, 10, 5), d(2026, 10, 4)), 7);
        assert_eq!(age_on(d(2018, 10, 5), d(2026, 10, 5)), 8);
    }

    #[test]
    fn overrides_must_use_known_keys_and_booleans() {
        assert!(validate_overrides(&json!({ "plan.edit": false })).is_ok());
        assert!(validate_overrides(&json!({ "funds.withdraw": true })).is_err());
        assert!(validate_overrides(&json!({ "plan.edit": "no" })).is_err());
        assert!(validate_overrides(&json!([])).is_err());
    }

    #[test]
    fn colour_tokens() {
        assert!(validate_color("primary").is_ok());
        assert!(validate_color("var(--x)").is_err());
        assert!(validate_color("").is_err());
    }
}
