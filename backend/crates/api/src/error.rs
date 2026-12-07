//! API error type. Every handler returns `ApiResult<T>`; errors become a JSON body
//! `{ "error": { "code": "...", "message": "...", "details": ... } }` with the right status.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use serde_json::Value;

pub type ApiResult<T> = Result<T, ApiError>;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("{0}")]
    BadRequest(String),
    #[error("Controlla i dati inseriti")]
    Validation(Value),
    #[error("Accesso richiesto")]
    Unauthorized,
    /// The message is a machine-readable key (a permission such as `plan.approve`, `strong_auth_required`,
    /// `invalid_credentials`) that clients match on.
    #[error("{0}")]
    Forbidden(String),
    /// The payload is the resource key (`"goal"`, `"monthly run"`…); the response message is Italian.
    #[error("{}", not_found_message(.0))]
    NotFound(&'static str),
    #[error("{0}")]
    Conflict(String),
    #[error(transparent)]
    Database(#[from] sea_orm::DbErr),
    #[error(transparent)]
    Internal(#[from] anyhow::Error),
}

#[derive(Serialize)]
struct ErrorBody<'a> {
    error: ErrorPayload<'a>,
}

#[derive(Serialize)]
struct ErrorPayload<'a> {
    code: &'a str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<Value>,
}

impl ApiError {
    fn status_and_code(&self) -> (StatusCode, &'static str) {
        match self {
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, "bad_request"),
            Self::Validation(_) => (StatusCode::UNPROCESSABLE_ENTITY, "validation_failed"),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            Self::Forbidden(_) => (StatusCode::FORBIDDEN, "forbidden"),
            Self::NotFound(_) => (StatusCode::NOT_FOUND, "not_found"),
            Self::Conflict(_) => (StatusCode::CONFLICT, "conflict"),
            Self::Database(_) | Self::Internal(_) => (StatusCode::INTERNAL_SERVER_ERROR, "internal"),
        }
    }

    pub fn forbidden(msg: impl Into<String>) -> Self {
        Self::Forbidden(msg.into())
    }
}

const INTERNAL_MESSAGE: &str = "Qualcosa è andato storto. Riprova tra poco.";

/// Italian "not found" message for a resource key used with [`ApiError::NotFound`].
fn not_found_message(resource: &str) -> String {
    let what = match resource {
        "account" => "Conto non trovato",
        "alert" => "Avviso non trovato",
        "approval" => "Richiesta di approvazione non trovata",
        "automation" => "Automazione non trovata",
        "budget category" | "category" => "Categoria non trovata",
        "child policy" => "Regole del conto figlio non trovate",
        "connection" => "Collegamento non trovato",
        "expense" => "Spesa non trovata",
        "goal" => "Obiettivo non trovato",
        "grant" => "Accesso non trovato",
        "holding" => "Posizione non trovata",
        "household" => "Famiglia non trovata",
        "import" => "Importazione non trovata",
        "instrument" => "Strumento non trovato",
        "invitation" => "Invito non trovato",
        "loan" => "Finanziamento non trovato",
        "memory entry" => "Ricordo non trovato",
        "monthly run" => "Piano del mese non trovato",
        "monthly run item" => "Voce del piano non trovata",
        "notification" => "Notifica non trovata",
        "person" => "Persona non trovata",
        "plan" => "Piano non trovato",
        "platform" => "Piattaforma non trovata",
        "prediction" => "Previsione non trovata",
        "recurring cost" => "Costo ricorrente non trovato",
        "recurring investment" => "Investimento ricorrente non trovato",
        "report" => "Report non trovato",
        "run" => "Esecuzione non trovata",
        "session" => "Sessione non trovata",
        "suggestion" => "Proposta non trovata",
        "thread" => "Conversazione non trovata",
        "transaction" => "Movimento non trovato",
        "user" => "Utente non trovato",
        "wake" => "Sveglia non trovata",
        _ => "Elemento non trovato",
    };
    what.to_owned()
}

impl From<validator::ValidationErrors> for ApiError {
    fn from(errors: validator::ValidationErrors) -> Self {
        Self::Validation(serde_json::to_value(errors).unwrap_or(Value::Null))
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code) = self.status_and_code();
        let (message, details) = match &self {
            Self::Database(e) => {
                tracing::error!(error = %e, "database error");
                (INTERNAL_MESSAGE.to_owned(), None)
            }
            Self::Internal(e) => {
                tracing::error!(error = ?e, "internal error");
                (INTERNAL_MESSAGE.to_owned(), None)
            }
            Self::Validation(v) => (self.to_string(), Some(v.clone())),
            other => (other.to_string(), None),
        };
        (status, Json(ErrorBody { error: ErrorPayload { code, message, details } })).into_response()
    }
}
