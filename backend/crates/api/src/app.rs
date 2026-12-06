//! Router and middleware stack.

use std::{sync::Arc, time::Duration};

use axum::{
    Json, Router,
    http::{HeaderName, HeaderValue, Method, StatusCode, header},
    routing::get,
};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    timeout::TimeoutLayer,
    trace::TraceLayer,
};

use utoipa_scalar::{Scalar, Servable};

use crate::{openapi, routes, state::AppState};

const REQUEST_ID: HeaderName = HeaderName::from_static("x-request-id");

/// `GET /openapi.json` (the OpenAPI document) and `GET /docs` (Scalar API reference), both public.
fn docs() -> Router<AppState> {
    let spec = Arc::new(openapi::spec());
    let json = Arc::clone(&spec);
    Router::new()
        .route("/openapi.json", get(move || async move { Json(json.as_ref().clone()) }))
        .merge(Scalar::with_url("/docs", spec.as_ref().clone()))
}

/// The whole API under `/api/v1`.
pub fn router(state: AppState) -> Router {
    let origins: Vec<HeaderValue> =
        state.config.cors_origins.iter().filter_map(|o| HeaderValue::from_str(o).ok()).collect();
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
        .max_age(Duration::from_secs(600));

    Router::new()
        .nest("/api/v1", routes::api().merge(docs()))
        .layer(TimeoutLayer::with_status_code(StatusCode::REQUEST_TIMEOUT, Duration::from_secs(30)))
        .layer(cors)
        .layer(PropagateRequestIdLayer::new(REQUEST_ID))
        .layer(TraceLayer::new_for_http())
        .layer(SetRequestIdLayer::new(REQUEST_ID, MakeRequestUuid))
        .with_state(state)
}
