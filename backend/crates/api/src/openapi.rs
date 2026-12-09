//! OpenAPI description of the API, served as JSON at `/api/v1/openapi.json` and browsable with Scalar at
//! `/api/v1/docs`.
//!
//! Each route module owns its part of the document in `routes::<module>::openapi()` (a `#[derive(OpenApi)]` listing
//! its `#[utoipa::path]` handlers and `ToSchema` DTOs); [`spec`] merges them under the shared info, server and
//! security scheme. Paths are relative to the `/api/v1` server.

use utoipa::{
    Modify, OpenApi,
    openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme},
};

use crate::routes;

/// Name of the bearer security scheme; handlers that need a session declare `security(("bearer" = []))`.
pub const BEARER: &str = "bearer";

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Money You API",
        description = "API della piattaforma Money You: famiglia, conti e permessi, portafoglio, piani, obiettivi, \
                       budget e agente AI. Importi in EUR come numeri, percentuali 0–100, mesi come `YYYY-MM-01`. \
                       Errori: `{ \"error\": { \"code\", \"message\", \"details?\" } }`.",
    ),
    servers((url = "/api/v1")),
    components(schemas(ErrorResponse)),
    modifiers(&BearerScheme),
    tags(
        (name = "health", description = "Stato del servizio"),
        (name = "auth", description = "Registrazione, accesso, sessioni, verifica in due passaggi"),
        (name = "households", description = "Famiglia, conti, membri, inviti, approvazioni, preferenze, notifiche"),
        (name = "catalog", description = "Piattaforme e strumenti"),
        (name = "portfolio", description = "Posizioni, movimenti, collegamenti, avvisi, importazioni, tasse"),
        (name = "plans", description = "Piani, piano del mese, ribilanciamento"),
        (name = "goals", description = "Obiettivi e versamenti"),
        (name = "risk", description = "Regole di rischio e rapporto di rischio del conto"),
        (name = "budget", description = "Budget mensile, spese, costi ricorrenti, finanziamenti"),
        (name = "agent", description = "Agente AI: chat, esecuzioni, sveglie, automazioni, report, memoria"),
    )
)]
struct ApiDoc;

/// Body of every error response (documentation mirror of the private type in [`crate::error`]). Handlers reference
/// it as `body = crate::openapi::ErrorResponse` for their 4xx responses.
#[derive(utoipa::ToSchema)]
#[allow(dead_code)]
pub struct ErrorResponse {
    error: ErrorPayload,
}

#[derive(utoipa::ToSchema)]
#[allow(dead_code)]
struct ErrorPayload {
    /// Stable machine code: `bad_request`, `validation_failed`, `unauthorized`, `forbidden`, `not_found`,
    /// `conflict`, `too_many_requests` (auth only), `internal`.
    #[schema(example = "not_found")]
    code: String,
    /// Italian message, ready to show.
    #[schema(example = "Conto non trovato")]
    message: String,
    /// Validation: `{ field: [{ code, message }] }` or `{ field: ["message"] }`; throttling: `{ retryAfter }`.
    #[schema(value_type = Option<Object>)]
    details: Option<serde_json::Value>,
}

struct BearerScheme;

impl Modify for BearerScheme {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Default::default);
        components.add_security_scheme(
            BEARER,
            SecurityScheme::Http(HttpBuilder::new().scheme(HttpAuthScheme::Bearer).bearer_format("JWT").build()),
        );
    }
}

/// The full document: shared info merged with every module's paths and schemas.
pub fn spec() -> utoipa::openapi::OpenApi {
    let mut doc = ApiDoc::openapi();
    for part in [
        routes::health::openapi(),
        routes::auth::openapi(),
        routes::households::openapi(),
        routes::catalog::openapi(),
        routes::portfolio::openapi(),
        routes::plans::openapi(),
        routes::goals::openapi(),
        routes::risk::openapi(),
        routes::budget::openapi(),
        routes::agent::openapi(),
    ] {
        doc.merge(part);
    }
    doc
}
