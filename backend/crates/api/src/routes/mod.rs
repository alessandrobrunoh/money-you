//! One module per bounded context. Each module's `router()` declares its full paths (relative to `/api/v1`)
//! and owns them exclusively, so modules merge without overlapping. Account-scoped resources live under
//! `/accounts/{account_id}/...` and check access with [`crate::authz::account`].
//!
//! | Module | Owns |
//! |---|---|
//! | `health` | `/health` |
//! | `auth` | `/auth/**` |
//! | `households` | `/household/**`, `/accounts`, `/accounts/{id}`, `/accounts/{id}/{members,grants,shares,invitations,child-policy,approvals,audit}/**`, `/invitations/**`, `/approvals/**`, `/me/**`, `/notifications/**` |
//! | `catalog` | `/platforms/**`, `/instruments/**` |
//! | `portfolio` | `/accounts/{id}/{portfolio,categories,connections,holdings,transactions,recurring-investments,alerts,imports,taxes}/**` |
//! | `plans` | `/accounts/{id}/{plans,monthly-runs,rebalance}/**` |
//! | `goals` | `/accounts/{id}/goals/**`, `/goals/**` |
//! | `risk` | `/accounts/{id}/risk/**` |
//! | `budget` | `/accounts/{id}/{budget,expenses,recurring-costs,loans}/**` |
//! | `agent` | `/agent/**` |

use axum::Router;

use crate::state::AppState;

pub mod agent;
pub mod auth;
pub mod budget;
pub mod catalog;
pub mod goals;
pub mod health;
pub mod households;
pub mod plans;
pub mod portfolio;
pub mod risk;

pub fn api() -> Router<AppState> {
    Router::new()
        .merge(health::router())
        .merge(auth::router())
        .merge(households::router())
        .merge(catalog::router())
        .merge(portfolio::router())
        .merge(plans::router())
        .merge(goals::router())
        .merge(risk::router())
        .merge(budget::router())
        .merge(agent::router())
}
