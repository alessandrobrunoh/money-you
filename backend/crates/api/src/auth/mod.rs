//! Identity: password hashing, access tokens and the authenticated-user extractor.
//!
//! - Passwords are hashed with Argon2id.
//! - An access token is a short-lived HS256 JWT (`sub` = user, `sid` = device session).
//! - A refresh token is 32 random bytes, stored only as a SHA-256 hash on the session row and rotated on every use.
//! - Every request re-reads the session, so revoking a device ("Dispositivi connessi") takes effect immediately.
//! - Sensitive actions (approvals, closing accounts, changing shares) need a recent "strong auth": the user
//!   re-enters the password (or TOTP) and the session records `strong_auth_at`. The device PIN never reaches
//!   the server (decision D8).

mod extractor;
pub mod password;
pub mod tokens;

pub use extractor::AuthUser;
