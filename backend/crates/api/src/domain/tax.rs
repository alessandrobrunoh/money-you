//! Italian tax and cost rules used for estimates (docs/features/05-budget-costi-tasse.md, 5.4).
//!
//! Everything here is an indicative estimate, never stored: rates are named constants so a rule change is
//! a one-line edit with a test next to it.

use rust_decimal::{Decimal, dec};

use crate::domain::valuation::money;

/// Imposta di bollo on financial products (securities and crypto): 0.20% a year of the value.
pub const STAMP_DUTY_PCT: Decimal = dec!(0.20);
/// Capital gains on shares, ETFs, funds and corporate bonds.
pub const STANDARD_RATE_PCT: Decimal = dec!(26);
/// Capital gains on government bonds (Italian and white-list states).
pub const GOVERNMENT_BOND_RATE_PCT: Decimal = dec!(12.5);
/// Crypto gains from 2026 on (Legge di bilancio 2025), with no exemption threshold.
pub const CRYPTO_RATE_PCT_FROM_2026: Decimal = dec!(33);
/// Crypto gains in 2025 (the €2,000 exemption was already abolished).
pub const CRYPTO_RATE_PCT_UNTIL_2025: Decimal = dec!(26);
/// First tax year with the 33% crypto rate.
pub const CRYPTO_33_FROM_YEAR: i32 = 2026;

/// `instruments.tax_regime`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TaxRegime {
    Standard,
    GovernmentBond,
    Crypto,
}

impl TaxRegime {
    pub const ALL: [TaxRegime; 3] = [Self::Standard, Self::GovernmentBond, Self::Crypto];

    /// Unknown values fall back to the standard regime.
    pub fn parse(s: &str) -> Self {
        match s {
            "government_bond" => Self::GovernmentBond,
            "crypto" => Self::Crypto,
            _ => Self::Standard,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Standard => "ETF, azioni e fondi",
            Self::GovernmentBond => "Titoli di Stato",
            Self::Crypto => "Crypto",
        }
    }
}

/// Capital gains rate in percent for gains realized in `year`.
pub fn capital_gains_rate_pct(regime: TaxRegime, year: i32) -> Decimal {
    match regime {
        TaxRegime::Standard => STANDARD_RATE_PCT,
        TaxRegime::GovernmentBond => GOVERNMENT_BOND_RATE_PCT,
        TaxRegime::Crypto if year >= CRYPTO_33_FROM_YEAR => CRYPTO_RATE_PCT_FROM_2026,
        TaxRegime::Crypto => CRYPTO_RATE_PCT_UNTIL_2025,
    }
}

/// Tax due on a net gain (gains minus losses of the same class). Net losses owe nothing.
pub fn tax_on_gain(net_gain: Decimal, rate_pct: Decimal) -> Decimal {
    money(net_gain.max(Decimal::ZERO) * rate_pct / Decimal::ONE_HUNDRED)
}

/// Yearly stamp duty on `value` (no pro rata temporis).
pub fn stamp_duty(value: Decimal) -> Decimal {
    money(value.max(Decimal::ZERO) * STAMP_DUTY_PCT / Decimal::ONE_HUNDRED)
}

/// Yearly fund cost: `value × TER`. Already inside the NAV, never charged separately.
pub fn fund_cost(value: Decimal, ter_pct: Decimal) -> Decimal {
    money(value.max(Decimal::ZERO) * ter_pct / Decimal::ONE_HUNDRED)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rates_by_regime_and_year() {
        assert_eq!(capital_gains_rate_pct(TaxRegime::Standard, 2026), dec!(26));
        assert_eq!(
            capital_gains_rate_pct(TaxRegime::GovernmentBond, 2026),
            dec!(12.5)
        );
        assert_eq!(capital_gains_rate_pct(TaxRegime::Crypto, 2026), dec!(33));
        assert_eq!(capital_gains_rate_pct(TaxRegime::Crypto, 2027), dec!(33));
        assert_eq!(capital_gains_rate_pct(TaxRegime::Crypto, 2025), dec!(26));
    }

    #[test]
    fn tax_matches_the_mockup_and_ignores_losses() {
        // 5.4: guadagno € 1.020 al 26% = 265,2; € 180 al 33% = 59,4.
        assert_eq!(tax_on_gain(dec!(1020), STANDARD_RATE_PCT), dec!(265.20));
        assert_eq!(
            tax_on_gain(dec!(180), CRYPTO_RATE_PCT_FROM_2026),
            dec!(59.40)
        );
        assert_eq!(tax_on_gain(dec!(-500), STANDARD_RATE_PCT), Decimal::ZERO);
    }

    #[test]
    fn stamp_duty_and_fund_costs() {
        assert_eq!(stamp_duty(dec!(12480)), dec!(24.96));
        assert_eq!(stamp_duty(dec!(-10)), Decimal::ZERO);
        // 10.000 € at TER 0,19% = 19 € a year.
        assert_eq!(fund_cost(dec!(10000), dec!(0.19)), dec!(19));
    }

    #[test]
    fn regime_parse_falls_back_to_standard() {
        assert_eq!(TaxRegime::parse("crypto"), TaxRegime::Crypto);
        assert_eq!(
            TaxRegime::parse("government_bond"),
            TaxRegime::GovernmentBond
        );
        assert_eq!(TaxRegime::parse("whatever"), TaxRegime::Standard);
    }
}
