use std::time::Duration;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::config::Config;

/// Access-token claims.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claims {
    /// User id.
    pub sub: Uuid,
    /// Session (device) id.
    pub sid: Uuid,
    pub iat: i64,
    pub exp: i64,
}

pub struct TokenKeys {
    encoding: EncodingKey,
    decoding: DecodingKey,
    validation: Validation,
    access_ttl: Duration,
}

impl TokenKeys {
    pub fn new(config: &Config) -> Self {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.leeway = 5;
        // `Config::from_env` already checked the secret is at least 32 bytes.
        let secret = config.jwt_secret.as_bytes();
        Self {
            encoding: EncodingKey::from_secret(secret).expect("valid HMAC secret"),
            decoding: DecodingKey::from_secret(secret).expect("valid HMAC secret"),
            validation,
            access_ttl: config.access_token_ttl,
        }
    }

    /// Issue an access token; returns the token and its lifetime in seconds.
    pub fn issue_access(&self, user_id: Uuid, session_id: Uuid) -> anyhow::Result<(String, i64)> {
        let now = chrono::Utc::now().timestamp();
        let ttl = self.access_ttl.as_secs() as i64;
        let claims = Claims { sub: user_id, sid: session_id, iat: now, exp: now + ttl };
        let token = encode(&Header::new(Algorithm::HS256), &claims, &self.encoding)?;
        Ok((token, ttl))
    }

    /// Verify signature and expiry.
    pub fn verify_access(&self, token: &str) -> Option<Claims> {
        decode::<Claims>(token, &self.decoding, &self.validation).ok().map(|d| d.claims)
    }
}

/// A fresh opaque token (refresh tokens, invitation links): 32 random bytes, base64url.
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("OS random number generator");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// The form an opaque token is stored in. Lookups compare hashes, never the token itself.
pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> TokenKeys {
        TokenKeys {
            encoding: EncodingKey::from_secret(b"0123456789abcdef0123456789abcdef").unwrap(),
            decoding: DecodingKey::from_secret(b"0123456789abcdef0123456789abcdef").unwrap(),
            validation: Validation::new(Algorithm::HS256),
            access_ttl: Duration::from_secs(60),
        }
    }

    #[test]
    fn access_token_round_trip() {
        let keys = keys();
        let (user, session) = (Uuid::now_v7(), Uuid::now_v7());
        let (token, ttl) = keys.issue_access(user, session).unwrap();
        assert_eq!(ttl, 60);
        let claims = keys.verify_access(&token).unwrap();
        assert_eq!((claims.sub, claims.sid), (user, session));
        assert!(keys.verify_access(&format!("{token}x")).is_none());
    }

    #[test]
    fn opaque_tokens_are_random_and_hashed() {
        let (a, b) = (random_token(), random_token());
        assert_ne!(a, b);
        assert_eq!(a.len(), 43);
        assert_eq!(hash_token(&a), hash_token(&a));
        assert_eq!(hash_token(&a).len(), 64);
    }
}
