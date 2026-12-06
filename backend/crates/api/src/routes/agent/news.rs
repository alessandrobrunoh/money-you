//! `/agent/news` (7.9): global articles, kept only when they touch an instrument held in an account the caller
//! may use the agent on, with the reason it concerns them.

use std::collections::{HashMap, HashSet};

use axum::{
    Json, Router,
    extract::{Query, State},
    routing::get,
};
use chrono::{DateTime, FixedOffset};
use entity::{article_impacts, articles, instruments};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;

use super::shared::{self, level_rank, strongest_level, validation};
use crate::{auth::AuthUser, error::ApiResult, state::AppState};

pub fn router() -> Router<AppState> {
    Router::new().route("/agent/news", get(list))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(paths(list), components(schemas(ImpactDto, ArticleDto)))]
    struct Doc;
    Doc::openapi()
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct NewsQuery {
    /// `high`, `medium` or `low`: keep articles with at least one impact of that level on a held instrument.
    #[param(example = "high")]
    pub impact: Option<String>,
    /// 1–200 (default 50).
    #[param(minimum = 1, maximum = 200)]
    pub limit: Option<u64>,
}

/// How an article touches one of the caller's instruments.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentNewsImpact)]
pub struct ImpactDto {
    pub instrument_id: Uuid,
    pub instrument_name: String,
    pub ticker: String,
    /// `high`, `medium` or `low`.
    #[schema(example = "high")]
    pub level: String,
    /// `positive`, `negative` or `neutral`.
    #[schema(example = "negative")]
    pub direction: String,
    /// Accounts (names) where the caller holds the instrument.
    pub accounts: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentNewsArticle)]
pub struct ArticleDto {
    pub id: Uuid,
    pub title: String,
    pub summary: String,
    pub url: String,
    pub publisher: String,
    pub published_at: DateTime<FixedOffset>,
    /// Strongest impact among the caller's instruments.
    #[schema(example = "high")]
    pub level: String,
    /// "Perché ti riguarda", built from the caller's holdings.
    #[schema(example = "Hai VWCE in Conto famiglia")]
    pub why: String,
    /// Strongest first.
    pub impacts: Vec<ImpactDto>,
}

/// Articles touching instruments held in the accounts the caller may use the agent on, newest first.
#[utoipa::path(
    get,
    path = "/agent/news",
    operation_id = "listAgentNews",
    tag = "agent",
    security(("bearer" = [])),
    params(NewsQuery),
    responses(
        (status = 200, description = "Notizie che ti riguardano", body = [ArticleDto]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Livello di impatto non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<NewsQuery>,
) -> ApiResult<Json<Vec<ArticleDto>>> {
    if let Some(level) = &q.impact {
        if !matches!(level.as_str(), "high" | "medium" | "low") {
            return Err(validation("impact", "Usa `high`, `medium` o `low`"));
        }
    }
    let db = &state.db;
    let scope = shared::scope(db, &user).await?;
    let account_names: HashMap<Uuid, String> =
        scope.accounts.iter().map(|a| (a.account.id, a.account.name.clone())).collect();

    // instrument → accounts holding it
    let mut held: HashMap<Uuid, Vec<String>> = HashMap::new();
    for h in shared::held_instruments(db, scope.account_ids()).await? {
        if let (Some(i), Some(name)) = (h.instrument_id, account_names.get(&h.account_id)) {
            let entry = held.entry(i).or_default();
            if !entry.contains(name) {
                entry.push(name.clone());
            }
        }
    }
    if held.is_empty() {
        return Ok(Json(vec![]));
    }

    let impacts = article_impacts::Entity::find()
        .filter(article_impacts::Column::InstrumentId.is_in(held.keys().copied()))
        .all(db)
        .await?;
    let article_ids: HashSet<Uuid> =
        impacts.iter().filter(|i| q.impact.as_ref().is_none_or(|l| *l == i.level)).map(|i| i.article_id).collect();
    if article_ids.is_empty() {
        return Ok(Json(vec![]));
    }
    let arts = articles::Entity::find()
        .filter(articles::Column::Id.is_in(article_ids))
        .order_by_desc(articles::Column::PublishedAt)
        .limit(q.limit.unwrap_or(50).clamp(1, 200))
        .all(db)
        .await?;
    let instr: HashMap<Uuid, instruments::Model> = instruments::Entity::find()
        .filter(instruments::Column::Id.is_in(held.keys().copied()))
        .all(db)
        .await?
        .into_iter()
        .map(|i| (i.id, i))
        .collect();

    let out = arts
        .into_iter()
        .map(|a| {
            let mut mine: Vec<ImpactDto> = impacts
                .iter()
                .filter(|i| i.article_id == a.id)
                .filter_map(|i| {
                    let ins = instr.get(&i.instrument_id)?;
                    Some(ImpactDto {
                        instrument_id: i.instrument_id,
                        instrument_name: ins.name.clone(),
                        ticker: ins.ticker.clone(),
                        level: i.level.clone(),
                        direction: i.direction.clone(),
                        accounts: held.get(&i.instrument_id).cloned().unwrap_or_default(),
                    })
                })
                .collect();
            mine.sort_by_key(|i| std::cmp::Reverse(level_rank(&i.level)));
            let level = strongest_level(mine.iter().map(|i| i.level.as_str())).to_owned();
            let why = why(&mine);
            ArticleDto {
                id: a.id,
                title: a.title,
                summary: a.summary,
                url: a.url,
                publisher: a.publisher,
                published_at: a.published_at,
                level,
                why,
                impacts: mine,
            }
        })
        .collect();
    Ok(Json(out))
}

fn why(impacts: &[ImpactDto]) -> String {
    match impacts {
        [] => String::new(),
        [one] => format!("Hai {} in {}", one.instrument_name, one.accounts.join(", ")),
        [first, rest @ ..] => format!("Hai {} e altri {} strumenti coinvolti", first.instrument_name, rest.len()),
    }
}
