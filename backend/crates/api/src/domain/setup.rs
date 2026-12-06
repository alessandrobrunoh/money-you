//! Creating households and accounts with everything they need to be usable on day one.

use chrono::Utc;
use entity::{account_grants, accounts, asset_categories, households, ownership_shares, persons, user_preferences};
use sea_orm::{ActiveModelTrait, ConnectionTrait, Set};
use uuid::Uuid;

use crate::error::ApiResult;

/// Default asset categories of a new account (key, label, color token), as in the mockups.
pub const DEFAULT_CATEGORIES: &[(&str, &str, &str)] = &[
    ("liquidita", "Liquidità", "cash"),
    ("etf-core", "ETF core", "etf"),
    ("tematici", "Tematici", "thematic"),
    ("crypto", "Crypto", "crypto"),
    ("trading", "Trading", "trading"),
];

/// Initials for an avatar: first letter of the first two words ("Mario Rossi" → "MR").
pub fn initials(name: &str) -> String {
    let letters: String = name.split_whitespace().filter_map(|w| w.chars().next()).take(2).collect();
    if letters.is_empty() { "?".into() } else { letters.to_uppercase() }
}

/// A new household for a freshly registered user: the household, the user's person (admin) and preferences.
pub async fn household_for_user(
    db: &impl ConnectionTrait,
    user_id: Uuid,
    display_name: &str,
    household_name: &str,
) -> ApiResult<(households::Model, persons::Model)> {
    let household = households::ActiveModel {
        id: Set(Uuid::now_v7()),
        name: Set(household_name.into()),
        created_by: Set(Some(user_id)),
        created_at: Set(Utc::now().into()),
    }
    .insert(db)
    .await?;
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(household.id),
        user_id: Set(Some(user_id)),
        display_name: Set(display_name.into()),
        initials: Set(initials(display_name)),
        color: Set("primary".into()),
        kind: Set("adult".into()),
        household_role: Set("admin".into()),
        birth_date: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(db)
    .await?;
    user_preferences::ActiveModel {
        user_id: Set(user_id),
        active_household_id: Set(Some(household.id)),
        active_account_id: Set(None),
        hide_amounts: Set(false),
        ai_mode: Set("cloud_anonymized".into()),
        updated_at: Set(Utc::now().into()),
    }
    .insert(db)
    .await?;
    Ok((household, person))
}

pub struct NewAccount<'a> {
    pub household_id: Uuid,
    pub creator: &'a persons::Model,
    pub name: &'a str,
    /// `personal`, `joint`, `child` or `sandbox`.
    pub kind: &'a str,
    pub color: &'a str,
    pub beneficiary_person_id: Option<Uuid>,
}

/// Create an account with the creator as owner (or guardian for a child account), a 100% ownership share
/// for the owner (or the beneficiary), and the default categories.
pub async fn account(db: &impl ConnectionTrait, new: NewAccount<'_>) -> ApiResult<accounts::Model> {
    let now = Utc::now();
    let account = accounts::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(new.household_id),
        name: Set(new.name.into()),
        kind: Set(new.kind.into()),
        status: Set("active".into()),
        is_simulated: Set(new.kind == "sandbox"),
        base_currency: Set("EUR".into()),
        color: Set(new.color.into()),
        beneficiary_person_id: Set(new.beneficiary_person_id),
        created_by: Set(Some(new.creator.id)),
        created_at: Set(now.into()),
    }
    .insert(db)
    .await?;

    let role = if new.kind == "child" { "guardian" } else { "owner" };
    grant(db, account.id, new.creator.id, role, Some(new.creator.id)).await?;

    let owner = new.beneficiary_person_id.filter(|_| new.kind == "child").unwrap_or(new.creator.id);
    ownership_shares::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account.id),
        person_id: Set(owner),
        share_bp: Set(10_000),
        valid_from: Set(now.date_naive()),
        valid_to: Set(None),
    }
    .insert(db)
    .await?;

    for (sort, (key, label, color)) in DEFAULT_CATEGORIES.iter().enumerate() {
        asset_categories::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account.id),
            key: Set((*key).into()),
            label: Set((*label).into()),
            color: Set((*color).into()),
            sort: Set(sort as i32),
        }
        .insert(db)
        .await?;
    }
    Ok(account)
}

/// An active grant with default permissions.
pub async fn grant(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    person_id: Uuid,
    role: &str,
    granted_by: Option<Uuid>,
) -> ApiResult<account_grants::Model> {
    Ok(account_grants::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        person_id: Set(person_id),
        role: Set(role.into()),
        permission_overrides: Set(serde_json::json!({})),
        approval_threshold: Set(None),
        expires_at: Set(None),
        status: Set("active".into()),
        granted_by: Set(granted_by),
        created_at: Set(Utc::now().into()),
        revoked_at: Set(None),
    }
    .insert(db)
    .await?)
}

#[cfg(test)]
mod tests {
    #[test]
    fn initials() {
        assert_eq!(super::initials("Mario Rossi"), "MR");
        assert_eq!(super::initials("ethan"), "E");
        assert_eq!(super::initials("  "), "?");
    }
}
