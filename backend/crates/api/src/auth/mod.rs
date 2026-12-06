//! Identity: password hashing, access tokens, TOTP and the authenticated-user extractor.
//!
//! - Passwords are hashed with Argon2id.
//! - An access token is a short-lived HS256 JWT (`sub` = user, `sid` = device session).
//! - A refresh token is 32 random bytes, stored only as a SHA-256 hash on the session row and rotated on every use;
//!   the previous hash is kept so a replayed (stolen) token revokes the session.
//! - With two-step verification on, the password only earns a 5-minute MFA token (audience `money-you:mfa`) that
//!   the second factor (a [`totp`] code or a single-use recovery code) exchanges for a session.
//! - Every request re-reads the session, so revoking a device ("Dispositivi connessi") takes effect immediately.
//! - Sensitive actions (approvals, closing accounts, changing shares) need a recent "strong auth": the user
//!   re-enters the password (or TOTP) and the session records `strong_auth_at`. The device PIN never reaches
//!   the server (decision D8).

mod extractor;
pub mod password;
pub mod tokens;
pub mod totp;

pub use extractor::AuthUser;
