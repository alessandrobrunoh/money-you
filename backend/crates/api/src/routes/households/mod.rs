//! Household, people, accounts, grants, ownership shares, invitations, approvals, preferences, notifications
//! (docs/features/08-conti-famiglia.md, 1.8 / 1.10 for preferences).

use axum::Router;
use utoipa::OpenApi;

use crate::state::AppState;

mod accounts;
mod approvals;
mod household;
mod invitations;
pub mod jobs;
mod members;
mod notifications;
mod preferences;
mod shared;

pub use notifications::{notify, notify_account};
pub use shared::PersonRef;
pub(crate) use shared::{invalid, validate_color};

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(household::router())
        .merge(accounts::router())
        .merge(members::router())
        .merge(invitations::router())
        .merge(approvals::router())
        .merge(preferences::router())
        .merge(notifications::router())
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(
            household::get_household,
            household::rename,
            household::add_person,
            accounts::list,
            accounts::create,
            accounts::get_one,
            accounts::update,
            accounts::close,
            accounts::get_policy,
            accounts::put_policy,
            accounts::audit_log,
            members::list_members,
            members::update_grant,
            members::revoke_grant,
            members::get_shares,
            members::put_shares,
            invitations::list,
            invitations::create,
            invitations::revoke,
            invitations::preview,
            invitations::accept,
            invitations::decline,
            approvals::list,
            approvals::get_one,
            approvals::decide,
            preferences::get_preferences,
            preferences::update_preferences,
            notifications::list,
            notifications::read_all,
            notifications::read_one,
        ),
        components(schemas(
            shared::PersonRef,
            shared::AccountDto,
            household::HouseholdDetail,
            household::PersonDto,
            household::RenameRequest,
            household::NewPersonRequest,
            accounts::NewAccountRequest,
            accounts::AccountPatch,
            accounts::ChildPolicyDto,
            accounts::ChildPolicyResponse,
            accounts::AuditEventDto,
            members::MemberDto,
            members::ShareDto,
            members::SharesResponse,
            members::ShareInput,
            members::PutSharesRequest,
            members::GrantPatch,
            invitations::NewInvitation,
            invitations::InvitationDto,
            invitations::CreatedInvitation,
            invitations::InvitationPreview,
            approvals::ApprovalDto,
            approvals::DecisionDto,
            approvals::DecideRequest,
            preferences::PreferencesDto,
            preferences::PreferencesPatch,
            notifications::NotificationDto,
        ))
    )]
    struct Doc;
    Doc::openapi()
}
