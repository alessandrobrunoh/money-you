//! Pure bookkeeping for demo holdings: turns planned money flows into an append-only transaction list whose sum is
//! exactly the holding's current value (decision D4: totals are computed from rows, so the rows must add up).
//!
//! - **Security**: each flow buys `amount / price(day)` units; one *opening* transaction carries the remaining units so
//!   that `quantity × quote` equals the target value to the cent. A holding can also be closed by selling everything.
//! - **Deposit**: flows are deposits, monthly interest is credited on day 1 at the holding's rate, and one opening
//!   deposit (or a withdrawal, if the flows already exceed the target) makes the final balance exact.
//! - **Cash**: a current account synced via PSD2: one `value_update` per month, the last one equal to the target.

use chrono::{Datelike, NaiveDate};
use rust_decimal::{Decimal, RoundingStrategy};

use super::{TODAY, market::PriceBook, rng::Lcg};
use crate::domain::month;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Security { ticker: &'static str },
    Deposit { rate_pct: Decimal, pays_monthly: bool },
    Cash,
}

/// Money going into a holding on a day.
#[derive(Debug, Clone)]
pub struct Flow {
    pub day: NaiveDate,
    /// Transaction kind: `pac`, `buy`, `gift`, `deposit`.
    pub kind: &'static str,
    pub amount: Decimal,
    pub fees: Decimal,
    pub note: Option<String>,
    /// Caller's key to find the resulting transaction again (e.g. to link a monthly-run item).
    pub link: Option<String>,
}

impl Flow {
    pub fn new(day: NaiveDate, kind: &'static str, amount: Decimal) -> Self {
        Self { day, kind, amount, fees: Decimal::ZERO, note: None, link: None }
    }

    pub fn note(mut self, note: impl Into<String>) -> Self {
        self.note = Some(note.into());
        self
    }

    pub fn fees(mut self, fees: Decimal) -> Self {
        self.fees = fees;
        self
    }

    pub fn link(mut self, link: impl Into<String>) -> Self {
        self.link = Some(link.into());
        self
    }
}

/// How the balancing transaction is recorded.
#[derive(Debug, Clone)]
pub struct Opening {
    pub day: NaiveDate,
    /// `buy`, `transfer_in` (securities) or `deposit`.
    pub kind: &'static str,
    pub note: &'static str,
    pub fees: Decimal,
    /// Deposits only: where a negative balance correction is recorded as a withdrawal.
    pub withdrawal: Option<(NaiveDate, &'static str)>,
}

#[derive(Debug, Clone)]
pub struct Spec {
    pub kind: Kind,
    /// Current value in EUR (ignored for closed holdings).
    pub target: Decimal,
    pub opening: Option<Opening>,
    pub flows: Vec<Flow>,
    /// Sell everything on this day (the holding is closed).
    pub close: Option<(NaiveDate, &'static str)>,
    /// Seed for the cash balance wobble.
    pub label: &'static str,
}

#[derive(Debug, Clone)]
pub struct Tx {
    pub day: NaiveDate,
    pub kind: &'static str,
    pub quantity: Option<Decimal>,
    pub unit_price: Option<Decimal>,
    pub amount: Decimal,
    pub fees: Decimal,
    pub note: Option<String>,
    pub link: Option<String>,
    /// Signed change of units (securities) or of balance (deposits); the new balance for `value_update`.
    effect: Decimal,
    /// Signed change of money paid in.
    contribution: Decimal,
}

#[derive(Debug, Clone)]
pub struct Ledger {
    pub kind: Kind,
    pub txs: Vec<Tx>,
    pub quantity: Option<Decimal>,
    pub avg_price: Option<Decimal>,
    pub balance: Option<Decimal>,
    pub closed_on: Option<NaiveDate>,
}

pub fn money(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
}

fn units(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(8, RoundingStrategy::MidpointAwayFromZero)
}

pub fn build(spec: &Spec, prices: &PriceBook) -> anyhow::Result<Ledger> {
    match spec.kind {
        Kind::Security { ticker } => security(spec, ticker, prices),
        Kind::Deposit { rate_pct, pays_monthly } => deposit(spec, if pays_monthly { rate_pct } else { Decimal::ZERO }),
        Kind::Cash => Ok(cash(spec)),
    }
}

fn security(spec: &Spec, ticker: &'static str, prices: &PriceBook) -> anyhow::Result<Ledger> {
    let mut txs: Vec<Tx> = spec
        .flows
        .iter()
        .map(|f| {
            let price = prices.price_on(ticker, f.day);
            let quantity = units(f.amount / price);
            Tx {
                day: f.day,
                kind: f.kind,
                quantity: Some(quantity),
                unit_price: Some(price),
                amount: f.amount,
                fees: f.fees,
                note: f.note.clone(),
                link: f.link.clone(),
                effect: quantity,
                contribution: f.amount,
            }
        })
        .collect();
    let bought: Decimal = txs.iter().map(|t| t.effect).sum();

    if let Some((day, note)) = spec.close {
        let price = prices.price_on(ticker, day);
        txs.push(Tx {
            day,
            kind: "sell",
            quantity: Some(bought),
            unit_price: Some(price),
            amount: money(bought * price),
            fees: Decimal::ZERO,
            note: Some(note.into()),
            link: None,
            effect: -bought,
            contribution: -txs.iter().map(|t| t.amount).sum::<Decimal>(),
        });
        txs.sort_by_key(|t| t.day);
        return Ok(Ledger {
            kind: spec.kind,
            txs,
            quantity: Some(Decimal::ZERO),
            avg_price: None,
            balance: None,
            closed_on: Some(day),
        });
    }

    let quote = prices.price_on(ticker, TODAY);
    let quantity = units(spec.target / quote);
    anyhow::ensure!(money(quantity * quote) == spec.target, "{ticker}: cannot hit {} at {quote}", spec.target);
    let missing = quantity - bought;
    let opening = spec.opening.as_ref().ok_or_else(|| anyhow::anyhow!("{ticker}: no opening transaction"))?;
    anyhow::ensure!(
        missing > Decimal::ZERO,
        "{ticker} ({}): planned flows buy {bought} units but the holding has {quantity}; lower the flows",
        spec.label
    );
    let price = prices.price_on(ticker, opening.day);
    let amount = money(missing * price);
    txs.push(Tx {
        day: opening.day,
        kind: opening.kind,
        quantity: Some(missing),
        unit_price: Some(price),
        amount,
        fees: opening.fees,
        note: Some(opening.note.into()),
        link: None,
        effect: missing,
        contribution: amount,
    });
    txs.sort_by_key(|t| t.day);
    let cost: Decimal = txs.iter().map(|t| t.amount).sum();
    let avg_price = (cost / quantity).round_dp_with_strategy(4, RoundingStrategy::MidpointAwayFromZero);
    Ok(Ledger {
        kind: spec.kind,
        txs,
        quantity: Some(quantity),
        avg_price: Some(avg_price),
        balance: None,
        closed_on: None,
    })
}

/// First day of each month after `from`'s month, up to `TODAY`.
fn month_starts_after(from: NaiveDate) -> impl Iterator<Item = NaiveDate> {
    let first = month::add(from, 1);
    (0..).map(move |i| month::add(first, i)).take_while(|d| *d <= TODAY)
}

fn deposit(spec: &Spec, rate_pct: Decimal) -> anyhow::Result<Ledger> {
    let opening = spec.opening.as_ref().ok_or_else(|| anyhow::anyhow!("{}: no opening", spec.label))?;
    // Final balance is affine in the opening amount (up to cent rounding): simulate twice and solve.
    let simulate = |opening_amount: Decimal| simulate_deposit(spec, opening, rate_pct, opening_amount);
    let f0 = simulate(Decimal::ZERO).1;
    let f1 = simulate(Decimal::ONE_THOUSAND).1;
    let slope = (f1 - f0) / Decimal::ONE_THOUSAND;
    let correction = money((spec.target - f0) / slope);

    let (mut txs, mut final_balance) = if correction >= Decimal::ZERO {
        simulate(correction)
    } else {
        // Flows exceed the target: record a withdrawal instead of an opening deposit.
        let (day, note) = opening.withdrawal.ok_or_else(|| {
            anyhow::anyhow!("{}: flows exceed the target by {} and no withdrawal is allowed", spec.label, -correction)
        })?;
        let mut with_withdrawal = spec.clone();
        with_withdrawal.flows.push(Flow::new(day, "withdrawal", -correction).note(note));
        simulate_deposit(&with_withdrawal, opening, rate_pct, Decimal::ZERO)
    };
    // Fix the last cents on the latest interest credit (or on the opening deposit when there is no interest).
    let residual = spec.target - final_balance;
    if !residual.is_zero() {
        let slot = txs
            .iter()
            .rposition(|t| t.kind == "interest")
            .or_else(|| txs.iter().position(|t| t.note.as_deref() == Some(opening.note)))
            .ok_or_else(|| anyhow::anyhow!("{}: cannot place a residual of {residual}", spec.label))?;
        let tx = &mut txs[slot];
        tx.amount += residual;
        tx.effect += residual;
        if tx.kind != "interest" {
            tx.contribution += residual;
        }
        final_balance += residual;
    }
    anyhow::ensure!(final_balance == spec.target, "{}: balance {final_balance} != {}", spec.label, spec.target);
    let mut running = Decimal::ZERO;
    for tx in &txs {
        running += tx.effect;
        anyhow::ensure!(running >= Decimal::ZERO, "{}: balance goes negative on {}", spec.label, tx.day);
    }
    Ok(Ledger { kind: spec.kind, txs, quantity: None, avg_price: None, balance: Some(spec.target), closed_on: None })
}

fn simulate_deposit(spec: &Spec, opening: &Opening, rate_pct: Decimal, opening_amount: Decimal) -> (Vec<Tx>, Decimal) {
    let mut events: Vec<Tx> = spec
        .flows
        .iter()
        .map(|f| {
            let sign = if f.kind == "withdrawal" { -Decimal::ONE } else { Decimal::ONE };
            Tx {
                day: f.day,
                kind: f.kind,
                quantity: None,
                unit_price: None,
                amount: f.amount,
                fees: f.fees,
                note: f.note.clone(),
                link: f.link.clone(),
                effect: sign * f.amount,
                contribution: sign * f.amount,
            }
        })
        .collect();
    if opening_amount > Decimal::ZERO {
        events.push(Tx {
            day: opening.day,
            kind: opening.kind,
            quantity: None,
            unit_price: None,
            amount: opening_amount,
            fees: Decimal::ZERO,
            note: Some(opening.note.into()),
            link: None,
            effect: opening_amount,
            contribution: opening_amount,
        });
    }
    events.sort_by_key(|t| t.day);

    let monthly_rate = rate_pct / Decimal::ONE_HUNDRED / Decimal::from(12);
    let mut out = Vec::with_capacity(events.len() * 2);
    let mut balance = Decimal::ZERO;
    let mut pending = events.into_iter().peekable();
    for month in month_starts_after(opening.day) {
        while let Some(tx) = pending.next_if(|t| t.day < month) {
            balance += tx.effect;
            out.push(tx);
        }
        let interest = money(balance * monthly_rate);
        if interest > Decimal::ZERO {
            balance += interest;
            out.push(Tx {
                day: month,
                kind: "interest",
                quantity: None,
                unit_price: None,
                amount: interest,
                fees: Decimal::ZERO,
                note: Some(format!("Interessi {}% lordo", rate_pct.normalize())),
                link: None,
                effect: interest,
                contribution: Decimal::ZERO,
            });
        }
    }
    for tx in pending {
        balance += tx.effect;
        out.push(tx);
    }
    (out, balance)
}

fn cash(spec: &Spec) -> Ledger {
    let start = spec.opening.as_ref().map_or(TODAY, |o| o.day);
    let months: Vec<NaiveDate> = std::iter::once(start).chain(month_starts_after(start)).collect();
    let mut rng = Lcg::from_label(spec.label);
    let n = months.len();
    let txs = months
        .into_iter()
        .enumerate()
        .map(|(i, day)| {
            let balance = if i + 1 == n {
                spec.target
            } else {
                // Grows towards today's balance with a ±12% monthly wobble.
                let progress = Decimal::from(i as i64 + 1) / Decimal::from(n as i64);
                let wobble = Decimal::from_f64_retain(0.88 + 0.24 * rng.unit()).unwrap_or(Decimal::ONE);
                money(spec.target * (Decimal::new(7, 1) + Decimal::new(3, 1) * progress) * wobble)
            };
            Tx {
                day,
                kind: "value_update",
                quantity: None,
                unit_price: None,
                amount: balance,
                fees: Decimal::ZERO,
                note: Some("Saldo aggiornato".into()),
                link: None,
                effect: balance,
                contribution: Decimal::ZERO,
            }
        })
        .collect();
    Ledger { kind: spec.kind, txs, quantity: None, avg_price: None, balance: Some(spec.target), closed_on: None }
}

impl Ledger {
    /// Value of the holding at the end of `day`.
    pub fn value_on(&self, day: NaiveDate, prices: &PriceBook) -> Decimal {
        let done = self.txs.iter().filter(|t| t.day <= day);
        match self.kind {
            Kind::Security { ticker } => money(done.map(|t| t.effect).sum::<Decimal>() * prices.price_on(ticker, day)),
            Kind::Deposit { .. } => done.map(|t| t.effect).sum(),
            Kind::Cash => self.value_on_cash(day),
        }
    }

    /// Money paid in up to `day` (a current account counts its whole balance).
    pub fn contributed_on(&self, day: NaiveDate) -> Decimal {
        match self.kind {
            Kind::Cash => self.value_on_cash(day),
            _ => self.txs.iter().filter(|t| t.day <= day).map(|t| t.contribution).sum(),
        }
    }

    fn value_on_cash(&self, day: NaiveDate) -> Decimal {
        self.txs.iter().rfind(|t| t.day <= day).map_or(Decimal::ZERO, |t| t.effect)
    }
}

/// Day of month clamped to the month's length.
pub fn day_in(month: NaiveDate, day: u32) -> NaiveDate {
    let mut d = day.max(1);
    loop {
        if let Some(date) = month.with_day(d) {
            return date;
        }
        d -= 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seed::{date, market};
    use rust_decimal::dec;

    fn book() -> PriceBook {
        PriceBook::generate(&market::instruments())
    }

    #[test]
    fn security_hits_the_target_and_keeps_flows() {
        let prices = book();
        let spec = Spec {
            kind: Kind::Security { ticker: "VWCE" },
            target: dec!(5197.57),
            opening: Some(Opening {
                day: date(2025, 3, 10),
                kind: "buy",
                note: "Acquisto iniziale",
                fees: dec!(1),
                withdrawal: None,
            }),
            flows: (1..=9).map(|m| Flow::new(date(2026, m, 2), "pac", dec!(440)).link(format!("m{m}"))).collect(),
            close: None,
            label: "vwce",
        };
        let ledger = build(&spec, &prices).unwrap();
        let q = ledger.quantity.unwrap();
        assert_eq!(money(q * prices.price_on("VWCE", TODAY)), dec!(5197.57));
        assert_eq!(ledger.value_on(TODAY, &prices), dec!(5197.57));
        assert_eq!(ledger.txs.len(), 10);
        assert_eq!(ledger.txs[0].note.as_deref(), Some("Acquisto iniziale"));
        assert!(ledger.txs.iter().any(|t| t.link.as_deref() == Some("m3")));
        assert_eq!(ledger.value_on(date(2025, 1, 1), &prices), Decimal::ZERO);
        assert!(ledger.avg_price.unwrap() < prices.price_on("VWCE", TODAY));
    }

    #[test]
    fn deposit_balance_is_exact_with_interest() {
        let prices = book();
        let spec = Spec {
            kind: Kind::Deposit { rate_pct: dec!(2.25), pays_monthly: true },
            target: dec!(2139.87),
            opening: Some(Opening {
                day: date(2024, 1, 28),
                kind: "deposit",
                note: "Apertura",
                fees: dec!(0),
                withdrawal: Some((date(2025, 7, 25), "Prelievo")),
            }),
            flows: (1..=11).map(|m| Flow::new(date(2026, m, 1), "deposit", dec!(180))).collect(),
            close: None,
            label: "risparmio",
        };
        let ledger = build(&spec, &prices).unwrap();
        assert_eq!(ledger.value_on(TODAY, &prices), dec!(2139.87));
        assert!(ledger.txs.iter().any(|t| t.kind == "interest"));
        let contributed = ledger.contributed_on(TODAY);
        assert!(contributed < dec!(2139.87) && contributed > dec!(1900), "{contributed}");
    }

    #[test]
    fn deposit_withdraws_when_flows_exceed_the_target() {
        let prices = book();
        let spec = Spec {
            kind: Kind::Deposit { rate_pct: dec!(2.25), pays_monthly: true },
            target: dec!(500),
            opening: Some(Opening {
                day: date(2025, 1, 2),
                kind: "deposit",
                note: "Apertura",
                fees: dec!(0),
                withdrawal: Some((date(2026, 6, 20), "Prelievo")),
            }),
            flows: (1..=11).map(|m| Flow::new(date(2026, m, 1), "deposit", dec!(100))).collect(),
            close: None,
            label: "small",
        };
        let ledger = build(&spec, &prices).unwrap();
        assert_eq!(ledger.value_on(TODAY, &prices), dec!(500));
        assert!(ledger.txs.iter().any(|t| t.kind == "withdrawal"));
    }

    #[test]
    fn cash_ends_on_the_target() {
        let prices = book();
        let spec = Spec {
            kind: Kind::Cash,
            target: dec!(2546),
            opening: Some(Opening {
                day: date(2024, 1, 1),
                kind: "deposit",
                note: "",
                fees: dec!(0),
                withdrawal: None,
            }),
            flows: vec![],
            close: None,
            label: "spese",
        };
        let ledger = build(&spec, &prices).unwrap();
        assert_eq!(ledger.value_on(TODAY, &prices), dec!(2546));
        assert_eq!(ledger.txs.last().unwrap().day, date(2026, 12, 1));
        assert!(ledger.value_on(date(2025, 5, 15), &prices) > Decimal::ZERO);
    }

    #[test]
    fn closed_security_sells_everything() {
        let prices = book();
        let spec = Spec {
            kind: Kind::Security { ticker: "SWDA" },
            target: Decimal::ZERO,
            opening: None,
            flows: (1..=12).map(|m| Flow::new(date(2024, m, 5), "pac", dec!(100))).collect(),
            close: Some((date(2025, 2, 20), "Vendita")),
            label: "swda",
        };
        let ledger = build(&spec, &prices).unwrap();
        assert_eq!(ledger.value_on(TODAY, &prices), Decimal::ZERO);
        assert!(ledger.value_on(date(2024, 12, 31), &prices) > dec!(1000));
        assert_eq!(ledger.contributed_on(TODAY), Decimal::ZERO);
    }
}
