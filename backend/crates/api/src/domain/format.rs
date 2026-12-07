//! Italian number formatting for user-facing messages (warnings, validation errors, notifications), matching the
//! frontend's `shared/format/format.ts`: `.` groups thousands, `,` separates decimals, `−` (U+2212) is the minus
//! sign and the euro sign follows the amount (`1.234,50 €`).

use rust_decimal::{Decimal, RoundingStrategy};

/// `1234.5` with 2 decimals → `1.234,50`.
pub fn num(v: Decimal, dp: u32) -> String {
    let v = v.round_dp_with_strategy(dp, RoundingStrategy::MidpointAwayFromZero);
    let negative = v.is_sign_negative() && !v.is_zero();
    let s = format!("{:.*}", dp as usize, v.abs());
    let (int, frac) = s.split_once('.').unwrap_or((s.as_str(), ""));
    let mut grouped = String::with_capacity(int.len() + int.len() / 3);
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    let sign = if negative { "−" } else { "" };
    if frac.is_empty() { format!("{sign}{grouped}") } else { format!("{sign}{grouped},{frac}") }
}

/// Whole amounts without decimals, others with two: `220` → `220`, `180.5` → `180,50`.
pub fn amount(v: Decimal) -> String {
    let v = v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero);
    num(v, if v.fract().is_zero() { 0 } else { 2 })
}

/// `220 €`, `1.234,50 €`.
pub fn eur(v: Decimal) -> String {
    format!("{} €", amount(v))
}

/// `220 €/mese`.
pub fn eur_month(v: Decimal) -> String {
    format!("{} €/mese", amount(v))
}

/// Up to two decimals, trailing zeros dropped: `50.00` → `50`, `12.50` → `12,5`, `88000` → `88.000`.
pub fn short(v: Decimal) -> String {
    let v = v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero).normalize();
    num(v, v.scale())
}

/// Percentage with up to two decimals, trailing zeros dropped: `50` → `50%`, `33.33` → `33,33%`, `12.5` → `12,5%`.
pub fn pct(v: Decimal) -> String {
    format!("{}%", short(v))
}

/// A count with the Italian noun in the right number: `1 notizia`, `0 notizie`, `3 notizie`.
pub fn count(n: usize, singular: &str, plural: &str) -> String {
    format!("{n} {}", noun(n, singular, plural))
}

/// The noun (or any word that agrees with it) for a count: singular for exactly one, plural otherwise.
pub fn noun<'a>(n: usize, singular: &'a str, plural: &'a str) -> &'a str {
    if n == 1 { singular } else { plural }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    #[test]
    fn italian_counts() {
        assert_eq!(count(1, "notizia", "notizie"), "1 notizia");
        assert_eq!(count(0, "notizia", "notizie"), "0 notizie");
        assert_eq!(count(3, "posizione", "posizioni"), "3 posizioni");
        assert_eq!(noun(1, "riga", "righe"), "riga");
    }

    #[test]
    fn italian_separators() {
        assert_eq!(num(dec!(1234.5), 2), "1.234,50");
        assert_eq!(num(dec!(-1234567), 0), "−1.234.567");
        assert_eq!(num(dec!(999), 0), "999");
        assert_eq!(num(dec!(0.004), 2), "0,00");
    }

    #[test]
    fn amounts_drop_zero_cents() {
        assert_eq!(eur(dec!(180.0000)), "180 €");
        assert_eq!(eur(dec!(180.5)), "180,50 €");
        assert_eq!(eur(dec!(1000)), "1.000 €");
        assert_eq!(eur_month(dec!(220.0000)), "220 €/mese");
        assert_eq!(eur_month(dec!(39.999)), "40 €/mese");
    }

    #[test]
    fn percentages() {
        assert_eq!(pct(dec!(50.00)), "50%");
        assert_eq!(pct(dec!(33.33)), "33,33%");
        assert_eq!(pct(dec!(12.50)), "12,5%");
        assert_eq!(short(dec!(88000)), "88.000");
        assert_eq!(short(dec!(-2.40)), "−2,4");
    }
}
