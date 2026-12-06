//! Catalog instruments and their deterministic daily prices.
//!
//! Each instrument's history is a random walk generated *backwards* from today's quote: the last close equals the
//! quote exactly, the last trading day moves by the quote's `change_pct_day`, and the drift reproduces roughly the
//! yearly change shown in the markets screens (2.5). Non-crypto instruments only move on weekdays.

use std::collections::HashMap;

use chrono::{Datelike, NaiveDate, Weekday};
use rust_decimal::{Decimal, dec, prelude::FromPrimitive};

use super::{TODAY, date, rng::Lcg};

/// First day of the generated history (the demo portfolio starts in January 2024).
pub const WALK_START: NaiveDate = date(2023, 12, 1);
/// How many calendar days of bars are stored in `price_bars`.
pub const STORED_DAYS: i64 = 400;

pub struct InstrumentSpec {
    pub ticker: &'static str,
    pub name: &'static str,
    pub isin: Option<&'static str>,
    /// `etf`, `etc`, `stock`, `crypto`, `bond`, `fund`, `cash`.
    pub kind: &'static str,
    /// Trading currency (prices are always stored in EUR).
    pub currency: &'static str,
    pub ter_pct: Option<Decimal>,
    pub distribution: Option<&'static str>,
    /// Asset category key a new holding of this instrument lands in.
    pub category: Option<&'static str>,
    pub tax_regime: &'static str,
    /// Latest price in EUR.
    pub quote: Decimal,
    pub day_change_pct: Decimal,
    /// Approximate change over the last year, percent (drift of the walk).
    pub yearly_return_pct: f64,
    /// Daily volatility (standard deviation of daily log returns).
    pub daily_vol: f64,
    /// Live feed and symbol (`instruments.price_source` / `price_source_id`), see [`price_source`].
    pub price_source: Option<(&'static str, &'static str)>,
}

impl InstrumentSpec {
    pub fn trades_every_day(&self) -> bool {
        self.kind == "crypto"
    }
}

fn spec(
    ticker: &'static str,
    name: &'static str,
    isin: Option<&'static str>,
    kind: &'static str,
    currency: &'static str,
    ter_pct: Option<Decimal>,
    distribution: Option<&'static str>,
    category: Option<&'static str>,
    quote: Decimal,
    day_change_pct: Decimal,
    yearly_return_pct: f64,
    daily_vol: f64,
) -> InstrumentSpec {
    let tax_regime = match kind {
        "crypto" => "crypto",
        "bond" if isin.is_some_and(|i| i.starts_with("IT")) => "government_bond",
        _ => "standard",
    };
    InstrumentSpec {
        ticker,
        name,
        isin,
        kind,
        currency,
        ter_pct,
        distribution,
        category,
        tax_regime,
        quote,
        day_change_pct,
        yearly_return_pct,
        daily_vol,
        price_source: price_source(ticker),
    }
}

/// Where `PRICE_PROVIDER=live` reads each instrument (see `crate::prices`): CoinGecko coin ids for crypto, Yahoo
/// Finance symbols on a EUR listing for ETFs/ETCs (Xetra `.DE`, Borsa Italiana `.MI`, Euronext `.PA`/`.AS`) and on
/// the home exchange for stocks (US stocks are converted from USD). Italian government bonds have no free feed and
/// keep their last quote.
pub fn price_source(ticker: &str) -> Option<(&'static str, &'static str)> {
    let yahoo = |symbol| Some(("yahoo", symbol));
    let coingecko = |id| Some(("coingecko", id));
    match ticker {
        "VWCE" => yahoo("VWCE.DE"),
        "SWDA" => yahoo("SWDA.MI"),
        "XDWD" => yahoo("XDWD.DE"),
        "CW8" => yahoo("CW8.PA"),
        "SPYI" => yahoo("SPYI.DE"),
        "IWRD" => yahoo("IWRD.AS"),
        "VWRL" => yahoo("VWRL.MI"),
        "SXR8" => yahoo("SXR8.DE"),
        // iShares Nasdaq 100 trades as CNDX in London (USD) and SXRV on Xetra (EUR).
        "CNDX" => yahoo("SXRV.DE"),
        "EIMI" => yahoo("EIMI.MI"),
        "AGGH" => yahoo("AGGH.MI"),
        "XEON" => yahoo("XEON.DE"),
        "ISPY" => yahoo("ISPY.MI"),
        "GRID" => yahoo("GRID.MI"),
        "SMH" => yahoo("SMH.MI"),
        "UFO" => yahoo("UFO.L"),
        "INRG" => yahoo("INRG.MI"),
        "RBOT" => yahoo("RBOT.MI"),
        "IGLN" => yahoo("IGLN.MI"),
        "SGLD" => yahoo("SGLD.MI"),
        "PHAG" => yahoo("PHAG.MI"),
        "ABTC" => yahoo("ABTC.SW"),
        "NVDA" => yahoo("NVDA"),
        "AAPL" => yahoo("AAPL"),
        "ENEL" => yahoo("ENEL.MI"),
        "BTC" => coingecko("bitcoin"),
        "ETH" => coingecko("ethereum"),
        "SOL" => coingecko("solana"),
        "LINK" => coingecko("chainlink"),
        "USDC" => coingecko("usd-coin"),
        _ => None,
    }
}

/// Every instrument the mockups mention: the 3.5 catalog, the positions of 2.2/2.5/3.3, the plan drafts (4.2) and
/// the family's other accounts. ISINs, TERs and distribution policies are the real ones; prices are realistic EUR
/// values for late 2026 (the mockups' BTC at 10.850 € and VWCE at 84,84 € contradict 2.2 and the 3.5 catalog).
pub fn instruments() -> Vec<InstrumentSpec> {
    let (acc, dist) = (Some("acc"), Some("dist"));
    let (core, themes, cash, crypto, trading) =
        (Some("etf-core"), Some("tematici"), Some("liquidita"), Some("crypto"), Some("trading"));
    vec![
        // Global equity ETFs (core).
        spec(
            "VWCE",
            "Vanguard FTSE All-World UCITS ETF Acc",
            Some("IE00BK5BQT80"),
            "etf",
            "EUR",
            Some(dec!(0.22)),
            acc,
            core,
            dec!(131.08),
            dec!(0.58),
            14.1,
            0.009,
        ),
        spec(
            "SWDA",
            "iShares Core MSCI World UCITS ETF",
            Some("IE00B4L5Y983"),
            "etf",
            "EUR",
            Some(dec!(0.20)),
            acc,
            core,
            dec!(104.62),
            dec!(0.47),
            13.5,
            0.009,
        ),
        spec(
            "XDWD",
            "Xtrackers MSCI World UCITS ETF 1C",
            Some("IE00BJ0KDQ92"),
            "etf",
            "EUR",
            Some(dec!(0.19)),
            acc,
            core,
            dec!(112.40),
            dec!(0.45),
            13.4,
            0.009,
        ),
        spec(
            "CW8",
            "Amundi MSCI World UCITS ETF",
            Some("LU1681043599"),
            "etf",
            "EUR",
            Some(dec!(0.38)),
            acc,
            core,
            dec!(538.90),
            dec!(0.44),
            13.0,
            0.009,
        ),
        spec(
            "SPYI",
            "SPDR MSCI ACWI IMI UCITS ETF",
            Some("IE00B3YLTY66"),
            "etf",
            "EUR",
            Some(dec!(0.17)),
            acc,
            core,
            dec!(228.15),
            dec!(0.52),
            13.8,
            0.009,
        ),
        spec(
            "IWRD",
            "iShares MSCI World UCITS ETF Dist",
            Some("IE00B0M62Q58"),
            "etf",
            "EUR",
            Some(dec!(0.50)),
            dist,
            core,
            dec!(78.90),
            dec!(0.46),
            12.1,
            0.009,
        ),
        spec(
            "VWRL",
            "Vanguard FTSE All-World UCITS ETF Dist",
            Some("IE00B3RBWM25"),
            "etf",
            "EUR",
            Some(dec!(0.22)),
            dist,
            core,
            dec!(121.40),
            dec!(0.57),
            12.6,
            0.009,
        ),
        spec(
            "SXR8",
            "iShares Core S&P 500 UCITS ETF (CSPX)",
            Some("IE00B5BMR087"),
            "etf",
            "EUR",
            Some(dec!(0.07)),
            acc,
            core,
            dec!(560.10),
            dec!(0.61),
            17.8,
            0.010,
        ),
        spec(
            "CNDX",
            "iShares Nasdaq 100 UCITS ETF",
            Some("IE00B53SZB19"),
            "etf",
            "EUR",
            Some(dec!(0.33)),
            acc,
            core,
            dec!(1148.20),
            dec!(0.83),
            21.0,
            0.012,
        ),
        spec(
            "EIMI",
            "iShares Core MSCI EM IMI UCITS ETF",
            Some("IE00BKM4GZ66"),
            "etf",
            "EUR",
            Some(dec!(0.18)),
            acc,
            core,
            dec!(33.45),
            dec!(0.31),
            9.8,
            0.010,
        ),
        spec(
            "AGGH",
            "iShares Core Global Aggregate Bond UCITS ETF EUR Hedged",
            Some("IE00BDBRDM35"),
            "etf",
            "EUR",
            Some(dec!(0.10)),
            acc,
            None,
            dec!(4.92),
            dec!(0.04),
            2.1,
            0.002,
        ),
        spec(
            "XEON",
            "Xtrackers II EUR Overnight Rate Swap UCITS ETF 1C",
            Some("LU0290358497"),
            "etf",
            "EUR",
            Some(dec!(0.10)),
            acc,
            cash,
            dec!(147.21),
            dec!(0.01),
            2.6,
            0.0002,
        ),
        // Thematic ETFs.
        spec(
            "ISPY",
            "L&G Cyber Security UCITS ETF",
            Some("IE00BYPLS672"),
            "etf",
            "EUR",
            Some(dec!(0.69)),
            acc,
            themes,
            dec!(26.84),
            dec!(1.12),
            18.6,
            0.014,
        ),
        spec(
            "GRID",
            "First Trust Nasdaq Clean Edge Smart Grid Infrastructure UCITS ETF",
            Some("IE000J80JTL1"),
            "etf",
            "EUR",
            Some(dec!(0.70)),
            acc,
            themes,
            dec!(36.93),
            dec!(0.21),
            9.7,
            0.013,
        ),
        spec(
            "SMH",
            "VanEck Semiconductor UCITS ETF",
            Some("IE00BMC38736"),
            "etf",
            "EUR",
            Some(dec!(0.35)),
            acc,
            themes,
            dec!(48.10),
            dec!(-0.87),
            27.4,
            0.018,
        ),
        spec(
            "UFO",
            "Procure Space UCITS ETF",
            Some("IE00BLH3CV30"),
            "etf",
            "EUR",
            Some(dec!(0.75)),
            acc,
            themes,
            dec!(27.45),
            dec!(2.30),
            12.2,
            0.016,
        ),
        spec(
            "INRG",
            "iShares Global Clean Energy UCITS ETF",
            Some("IE00B1XNHC34"),
            "etf",
            "EUR",
            Some(dec!(0.65)),
            dist,
            themes,
            dec!(7.48),
            dec!(0.35),
            -4.0,
            0.016,
        ),
        spec(
            "RBOT",
            "iShares Automation & Robotics UCITS ETF",
            Some("IE00BYZK4552"),
            "etf",
            "EUR",
            Some(dec!(0.40)),
            acc,
            themes,
            dec!(13.12),
            dec!(0.62),
            11.0,
            0.013,
        ),
        // ETC / ETP.
        spec(
            "IGLN",
            "iShares Physical Gold ETC",
            Some("IE00B4ND3602"),
            "etc",
            "EUR",
            Some(dec!(0.12)),
            None,
            None,
            dec!(58.20),
            dec!(0.15),
            22.0,
            0.009,
        ),
        spec(
            "SGLD",
            "Invesco Physical Gold ETC",
            Some("IE00B579F325"),
            "etc",
            "EUR",
            Some(dec!(0.12)),
            None,
            None,
            dec!(251.30),
            dec!(0.15),
            22.0,
            0.009,
        ),
        spec(
            "PHAG",
            "WisdomTree Physical Silver",
            Some("JE00B1VS3333"),
            "etc",
            "EUR",
            Some(dec!(0.49)),
            None,
            None,
            dec!(28.10),
            dec!(0.40),
            18.0,
            0.015,
        ),
        spec(
            "ABTC",
            "21Shares Bitcoin ETP",
            Some("CH0454664001"),
            "etc",
            "EUR",
            Some(dec!(1.49)),
            None,
            crypto,
            dec!(31.50),
            dec!(-1.20),
            42.0,
            0.027,
        ),
        // Single stocks (prices converted to EUR).
        spec(
            "NVDA",
            "NVIDIA",
            Some("US67066G1040"),
            "stock",
            "USD",
            None,
            None,
            trading,
            dec!(152.40),
            dec!(1.40),
            32.0,
            0.025,
        ),
        spec(
            "AAPL",
            "Apple",
            Some("US0378331005"),
            "stock",
            "USD",
            None,
            None,
            trading,
            dec!(198.60),
            dec!(0.30),
            12.0,
            0.015,
        ),
        spec(
            "ENEL",
            "Enel",
            Some("IT0003128367"),
            "stock",
            "EUR",
            None,
            None,
            trading,
            dec!(7.42),
            dec!(0.50),
            15.0,
            0.012,
        ),
        // Crypto (no ISIN).
        spec("BTC", "Bitcoin", None, "crypto", "EUR", None, None, crypto, dec!(91500), dec!(-1.24), 42.6, 0.028),
        spec("ETH", "Ethereum", None, "crypto", "EUR", None, None, crypto, dec!(3567), dec!(-0.45), 31.5, 0.035),
        spec("SOL", "Solana", None, "crypto", "EUR", None, None, crypto, dec!(138), dec!(3.10), 54.1, 0.045),
        spec("LINK", "Chainlink", None, "crypto", "EUR", None, None, crypto, dec!(13.36), dec!(0.90), -8.9, 0.040),
        spec("USDC", "USD Coin", None, "crypto", "EUR", None, None, crypto, dec!(0.86), dec!(0.00), -4.0, 0.002),
        // Bonds (Italian government bonds: 12,5% regime).
        spec(
            "BTPV27",
            "BTP Valore 2027",
            Some("IT0005547408"),
            "bond",
            "EUR",
            None,
            None,
            None,
            dec!(101.20),
            dec!(0.02),
            2.5,
            0.001,
        ),
        spec(
            "BTPV30",
            "BTP Valore 2030",
            Some("IT0005583486"),
            "bond",
            "EUR",
            None,
            None,
            None,
            dec!(102.35),
            dec!(0.03),
            3.1,
            0.0015,
        ),
    ]
}

/// Daily closes for every instrument, from [`WALK_START`] to [`TODAY`].
pub struct PriceBook {
    series: HashMap<&'static str, Vec<Decimal>>,
}

impl PriceBook {
    pub fn generate(specs: &[InstrumentSpec]) -> Self {
        Self { series: specs.iter().map(|s| (s.ticker, walk(s))).collect() }
    }

    /// Close on `day` (the previous trading day's close on weekends), clamped to the generated range.
    pub fn price_on(&self, ticker: &str, day: NaiveDate) -> Decimal {
        let Some(closes) = self.series.get(ticker) else { return Decimal::ZERO };
        let index = (day - WALK_START).num_days().clamp(0, closes.len() as i64 - 1) as usize;
        closes[index]
    }

    /// Bars to store: the last [`STORED_DAYS`] days, trading days only.
    pub fn bars<'a>(&'a self, spec: &'a InstrumentSpec) -> impl Iterator<Item = (NaiveDate, Decimal)> + 'a {
        let from = TODAY - chrono::Duration::days(STORED_DAYS - 1);
        from.iter_days()
            .take_while(|d| *d <= TODAY)
            .filter(move |d| spec.trades_every_day() || is_weekday(*d))
            .map(move |d| (d, self.price_on(spec.ticker, d)))
    }
}

pub fn is_weekday(day: NaiveDate) -> bool {
    !matches!(day.weekday(), Weekday::Sat | Weekday::Sun)
}

/// Last day on or before `TODAY` the instrument traded.
pub fn last_trading_day(spec: &InstrumentSpec) -> NaiveDate {
    let mut day = TODAY;
    while !(spec.trades_every_day() || is_weekday(day)) {
        day = day.pred_opt().unwrap_or(day);
    }
    day
}

fn walk(spec: &InstrumentSpec) -> Vec<Decimal> {
    let days = (TODAY - WALK_START).num_days() as usize;
    let periods = if spec.trades_every_day() { 365.0 } else { 261.0 };
    let drift = (1.0 + spec.yearly_return_pct / 100.0).ln() / periods;
    let last_trading = (last_trading_day(spec) - WALK_START).num_days() as usize;
    let day_change = (1.0 + decimal_f64(spec.day_change_pct) / 100.0).ln();
    let mut rng = Lcg::from_label(spec.ticker);

    let mut prices = vec![0.0f64; days + 1];
    prices[days] = decimal_f64(spec.quote);
    for i in (1..=days).rev() {
        let day = WALK_START + chrono::Duration::days(i as i64);
        let trades = spec.trades_every_day() || is_weekday(day);
        let log_return = match (trades, i == last_trading) {
            (false, _) => 0.0,
            (true, true) => day_change,
            (true, false) => drift + spec.daily_vol * rng.noise(),
        };
        prices[i - 1] = prices[i] / log_return.exp();
    }
    let mut closes: Vec<Decimal> =
        prices.iter().map(|p| Decimal::from_f64(*p).unwrap_or_default().round_dp(4)).collect();
    // The quote itself is exact, as are the flat days after the last trading day.
    for close in closes.iter_mut().skip(last_trading) {
        *close = spec.quote;
    }
    closes
}

fn decimal_f64(d: Decimal) -> f64 {
    d.to_string().parse().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn walk_ends_at_the_quote_and_is_deterministic() {
        let specs = instruments();
        let book = PriceBook::generate(&specs);
        let again = PriceBook::generate(&specs);
        for s in &specs {
            assert_eq!(book.price_on(s.ticker, TODAY), s.quote, "{}", s.ticker);
            assert!(book.price_on(s.ticker, WALK_START) > Decimal::ZERO, "{}", s.ticker);
            assert_eq!(book.price_on(s.ticker, date(2025, 6, 3)), again.price_on(s.ticker, date(2025, 6, 3)));
            let bars: Vec<_> = book.bars(s).collect();
            assert!(bars.len() > 250 && bars.len() <= 400, "{} has {} bars", s.ticker, bars.len());
            assert_eq!(bars.last().map(|b| b.1), Some(s.quote));
        }
    }

    #[test]
    fn last_session_moves_by_the_daily_change() {
        let specs = instruments();
        let book = PriceBook::generate(&specs);
        let vwce = specs.iter().find(|s| s.ticker == "VWCE").unwrap();
        // Today is a Sunday: the ETF last traded on Friday 4 December.
        assert_eq!(last_trading_day(vwce), date(2026, 12, 4));
        let friday = book.price_on("VWCE", date(2026, 12, 4));
        let thursday = book.price_on("VWCE", date(2026, 12, 3));
        let change = (friday / thursday - Decimal::ONE) * Decimal::ONE_HUNDRED;
        assert!((change - dec!(0.58)).abs() < dec!(0.01), "{change}");
        assert_eq!(book.price_on("VWCE", date(2026, 12, 5)), friday);
    }

    #[test]
    fn every_priced_instrument_has_a_feed() {
        for s in instruments() {
            match (s.kind, s.price_source) {
                ("bond", source) => assert_eq!(source, None, "{}", s.ticker),
                ("crypto", Some((source, _))) => assert_eq!(source, "coingecko", "{}", s.ticker),
                (_, Some((source, id))) => {
                    assert_eq!(source, "yahoo", "{}", s.ticker);
                    assert!(!id.is_empty());
                }
                (_, None) => panic!("{} has no price source", s.ticker),
            }
        }
    }

    #[test]
    fn isins_are_unique() {
        let specs = instruments();
        let mut isins: Vec<_> = specs.iter().filter_map(|s| s.isin).collect();
        let n = isins.len();
        isins.sort_unstable();
        isins.dedup();
        assert_eq!(isins.len(), n);
    }
}
