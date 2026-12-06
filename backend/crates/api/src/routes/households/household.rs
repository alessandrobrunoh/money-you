//! `/household`: the caller's active household, its people, renaming it and adding people without a login.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{households, persons};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::shared::{age_on, invalid, validate_color};
use crate::{
    audit::{Actor, Event},
    auth::AuthUser,
    authz::{self, HouseholdCtx},
    domain::setup,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/household", get(get_household).patch(rename))
        .route("/household/persons", post(add_person))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HouseholdDetail {
    pub id: Uuid,
    pub name: String,
    pub created_at: DateTime<FixedOffset>,
    pub me: Uuid,
    pub is_admin: bool,
    pub persons: Vec<PersonDto>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonDto {
    pub id: Uuid,
    pub display_name: String,
    pub initials: String,
    pub color: String,
    /// `adult` or `minor`.
    pub kind: String,
    /// `admin`, `member` or `external`.
    pub household_role: String,
    pub birth_date: Option<NaiveDate>,
    pub age: Option<i32>,
    pub has_login: bool,
    pub is_me: bool,
}

impl PersonDto {
    fn new(p: persons::Model, me: Uuid) -> Self {
        let today = Utc::now().date_naive();
        Self {
            is_me: p.id == me,
            has_login: p.user_id.is_some(),
            age: p.birth_date.map(|b| age_on(b, today)),
            id: p.id,
            display_name: p.display_name,
            initials: p.initials,
            color: p.color,
            kind: p.kind,
            household_role: p.household_role,
            birth_date: p.birth_date,
        }
    }
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct RenameRequest {
    #[validate(length(min = 1, max = 80))]
    pub name: String,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct NewPersonRequest {
    #[validate(length(min = 1, max = 80))]
    pub display_name: String,
    pub birth_date: Option<NaiveDate>,
    /// `adult` or `minor` (default `minor`: people without a login are usually children).
    pub kind: Option<String>,
    pub color: Option<String>,
}

async fn load(state: &AppState, ctx: &HouseholdCtx) -> ApiResult<HouseholdDetail> {
    let household = households::Entity::find_by_id(ctx.household_id)
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("household"))?;
    // External people (an accountant) see only themselves, not the whole family.
    let persons = if ctx.person.household_role == "external" {
        vec![ctx.person.clone()]
    } else {
        persons::Entity::find()
            .filter(persons::Column::HouseholdId.eq(ctx.household_id))
            .order_by_asc(persons::Column::CreatedAt)
            .all(&state.db)
            .await?
    };
    Ok(HouseholdDetail {
        id: household.id,
        name: household.name,
        created_at: household.created_at,
        me: ctx.person.id,
        is_admin: ctx.is_admin(),
        persons: persons
            .into_iter()
            .map(|p| PersonDto::new(p, ctx.person.id))
            .collect(),
    })
}

async fn get_household(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<HouseholdDetail>> {
    let ctx = authz::household(&state.db, &user).await?;
    Ok(Json(load(&state, &ctx).await?))
}

async fn rename(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<RenameRequest>,
) -> ApiResult<Json<HouseholdDetail>> {
    req.validate()?;
    let ctx = authz::household(&state.db, &user).await?;
    if !ctx.is_admin() {
        return Err(ApiError::forbidden("household.admin"));
    }
    let household = households::Entity::find_by_id(ctx.household_id)
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("household"))?;
    let before = household.name.clone();
    let name = req.name.trim().to_owned();
    let txn = state.db.begin().await?;
    let mut active = household.into_active_model();
    active.name = Set(name.clone());
    active.update(&txn).await?;
    Event {
        household_id: ctx.household_id,
        account_id: None,
        actor: Actor::Person(ctx.person.id),
        action: "household.renamed",
        subject_id: Some(ctx.household_id),
        before: Some(serde_json::json!({ "name": before })),
        after: Some(serde_json::json!({ "name": name })),
    }
    .record(&txn)
    .await?;
    txn.commit().await?;
    Ok(Json(load(&state, &ctx).await?))
}

/// Add someone without a login (a child) so accounts can name them as beneficiary or owner of a share.
async fn add_person(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<NewPersonRequest>,
) -> ApiResult<(StatusCode, Json<PersonDto>)> {
    req.validate()?;
    let ctx = authz::household(&state.db, &user).await?;
    if ctx.person.household_role == "external" || ctx.person.kind == "minor" {
        return Err(ApiError::forbidden("household.member"));
    }
    let kind = req.kind.as_deref().unwrap_or("minor");
    if !matches!(kind, "adult" | "minor") {
        return Err(invalid("kind", "one_of", "must be adult or minor"));
    }
    let today = Utc::now().date_naive();
    match req.birth_date {
        Some(b) if b > today => {
            return Err(invalid("birthDate", "future", "cannot be in the future"));
        }
        Some(b) if kind == "minor" && age_on(b, today) >= 18 => {
            return Err(invalid(
                "birthDate",
                "not_minor",
                "a minor must be younger than 18",
            ));
        }
        None if kind == "minor" => {
            return Err(invalid("birthDate", "required", "required for a minor"));
        }
        _ => {}
    }
    let color = req.color.as_deref().unwrap_or("success");
    validate_color(color)?;
    let display_name = req.display_name.trim();

    let txn = state.db.begin().await?;
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(ctx.household_id),
        user_id: Set(None),
        display_name: Set(display_name.into()),
        initials: Set(setup::initials(display_name)),
        color: Set(color.into()),
        kind: Set(kind.into()),
        household_role: Set("member".into()),
        birth_date: Set(req.birth_date),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    Event {
        household_id: ctx.household_id,
        account_id: None,
        actor: Actor::Person(ctx.person.id),
        action: "person.created",
        subject_id: Some(person.id),
        before: None,
        after: Some(serde_json::json!({ "displayName": person.display_name, "kind": person.kind })),
    }
    .record(&txn)
    .await?;
    txn.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(PersonDto::new(person, ctx.person.id)),
    ))
}
