//! Time-based one-time passwords (RFC 6238 over RFC 4226 HOTP): HMAC-SHA1, 6 digits, 30-second steps, and a
//! tolerance of one step either side for clock drift. Also the single-use recovery codes shown at enrolment.

use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, KeyInit, Mac};
use sha1::Sha1;

/// Digits in a code.
pub const DIGITS: u32 = 6;
/// Length of a time step in seconds.
pub const PERIOD: i64 = 30;
/// Steps accepted before and after the current one.
pub const SKEW: i64 = 1;
/// Recovery codes generated at once.
pub const RECOVERY_CODES: usize = 10;

/// A fresh 160-bit secret, base32 without padding (the form authenticator apps expect).
pub fn generate_secret() -> String {
    let mut bytes = [0u8; 20];
    getrandom::fill(&mut bytes).expect("OS random number generator");
    BASE32_NOPAD.encode(&bytes)
}

/// Decode a base32 secret (case-insensitive, padding and spaces ignored).
pub fn decode_secret(secret: &str) -> Option<Vec<u8>> {
    let cleaned: String =
        secret.chars().filter(|c| !c.is_whitespace() && *c != '=').map(|c| c.to_ascii_uppercase()).collect();
    BASE32_NOPAD.decode(cleaned.as_bytes()).ok().filter(|k| !k.is_empty())
}

/// RFC 4226 HOTP value for `counter`, zero-padded to `digits`.
pub fn hotp(key: &[u8], counter: u64, digits: u32) -> String {
    let mut mac = <Hmac<Sha1> as KeyInit>::new_from_slice(key).expect("HMAC accepts keys of any length");
    mac.update(&counter.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let offset = (digest[digest.len() - 1] & 0x0f) as usize;
    let binary = (u32::from(digest[offset]) & 0x7f) << 24
        | u32::from(digest[offset + 1]) << 16
        | u32::from(digest[offset + 2]) << 8
        | u32::from(digest[offset + 3]);
    let value = u64::from(binary) % 10u64.pow(digits);
    format!("{value:0width$}", width = digits as usize)
}

/// The time step containing `unix_time`.
pub fn step_at(unix_time: i64) -> i64 {
    unix_time.div_euclid(PERIOD)
}

/// The 6-digit code for `unix_time`.
pub fn code_at(key: &[u8], unix_time: i64) -> String {
    hotp(key, step_at(unix_time).max(0) as u64, DIGITS)
}

/// Check `code` against the steps around `unix_time`; returns the matching step so callers can refuse replays.
pub fn verify(key: &[u8], code: &str, unix_time: i64) -> Option<i64> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if code.len() != DIGITS as usize || !code.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let current = step_at(unix_time);
    (current - SKEW..=current + SKEW)
        .filter(|step| *step >= 0)
        .find(|step| constant_time_eq(hotp(key, *step as u64, DIGITS).as_bytes(), code.as_bytes()))
}

/// `otpauth://` URI for the QR code shown at enrolment.
pub fn otpauth_uri(secret: &str, email: &str) -> String {
    format!(
        "otpauth://totp/Money%20You:{}?secret={secret}&issuer=Money%20You&algorithm=SHA1&digits={DIGITS}&period={PERIOD}",
        percent_encode(email)
    )
}

/// Fresh recovery codes, `xxxx-xxxx` in lowercase base32 (40 random bits each; they are single-use and only
/// accepted on the rate-limited second login step).
pub fn generate_recovery_codes() -> Vec<String> {
    (0..RECOVERY_CODES)
        .map(|_| {
            let mut bytes = [0u8; 5];
            getrandom::fill(&mut bytes).expect("OS random number generator");
            let raw = BASE32_NOPAD.encode(&bytes).to_ascii_lowercase();
            format!("{}-{}", &raw[..4], &raw[4..])
        })
        .collect()
}

/// The canonical form a recovery code is hashed in: lowercase, without separators or spaces.
pub fn normalize_recovery_code(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Percent-encode everything but RFC 3986 unreserved characters and `@` (kept readable in the account label).
fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'@') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RFC 6238 appendix B, SHA-1 key: ASCII "12345678901234567890", 8 digits.
    #[test]
    fn rfc6238_sha1_vectors() {
        let key = b"12345678901234567890";
        for (time, expected) in [
            (59, "94287082"),
            (1_111_111_109, "07081804"),
            (1_111_111_111, "14050471"),
            (1_234_567_890, "89005924"),
            (2_000_000_000, "69279037"),
            (20_000_000_000, "65353130"),
        ] {
            assert_eq!(hotp(key, step_at(time) as u64, 8), expected, "time {time}");
        }
    }

    /// RFC 4226 appendix D: HOTP values for counters 0..9, 6 digits.
    #[test]
    fn rfc4226_hotp_vectors() {
        let key = b"12345678901234567890";
        let expected =
            ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
        for (counter, code) in expected.iter().enumerate() {
            assert_eq!(hotp(key, counter as u64, 6), *code);
        }
    }

    #[test]
    fn six_digit_codes_match_the_vectors_suffix() {
        // A 6-digit code is the same truncation modulo 10^6.
        assert_eq!(code_at(b"12345678901234567890", 59), "287082");
    }

    #[test]
    fn verify_accepts_one_step_of_drift_and_returns_the_step() {
        let key = decode_secret(&generate_secret()).unwrap();
        let now = 1_700_000_015;
        let step = step_at(now);
        assert_eq!(verify(&key, &code_at(&key, now), now), Some(step));
        assert_eq!(verify(&key, &code_at(&key, now - PERIOD), now), Some(step - 1));
        assert_eq!(verify(&key, &code_at(&key, now + PERIOD), now), Some(step + 1));
        assert_eq!(verify(&key, &code_at(&key, now + 3 * PERIOD), now), None);
        assert_eq!(verify(&key, "12345", now), None);
        assert_eq!(verify(&key, "abcdef", now), None);
    }

    #[test]
    fn secrets_round_trip_through_base32() {
        let secret = generate_secret();
        assert_eq!(secret.len(), 32);
        assert_eq!(decode_secret(&secret).unwrap().len(), 20);
        assert_eq!(decode_secret(&secret.to_lowercase()), decode_secret(&secret));
        assert!(decode_secret("not base32!").is_none());
    }

    #[test]
    fn otpauth_uri_has_issuer_and_label() {
        let uri = otpauth_uri("JBSWY3DPEHPK3PXP", "mario+test@example.com");
        assert!(uri.starts_with("otpauth://totp/Money%20You:mario%2Btest@example.com?secret=JBSWY3DPEHPK3PXP"));
        assert!(uri.contains("&issuer=Money%20You"));
    }

    #[test]
    fn recovery_codes_are_distinct_and_normalize() {
        let codes = generate_recovery_codes();
        assert_eq!(codes.len(), RECOVERY_CODES);
        assert!(codes.iter().all(|c| c.len() == 9 && c.as_bytes()[4] == b'-'));
        let mut unique = codes.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), RECOVERY_CODES);
        assert_eq!(normalize_recovery_code(" ABCD-EFGHI "), "abcdefghi");
    }
}
