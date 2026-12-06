//! Position math: a holding's state is the replay of its append-only transactions
//! (docs/features/03-collegamenti-posizioni.md, "Effetto delle operazioni").
//!
//! | Holding | Raises | Lowers | Sets | Recorded only |
//! |---|---|---|---|---|
//! | security | buy, pac, gift, transfer_in: `+q`, weighted average price | sell, transfer_out: `−q` (never below 0), avg kept | — | dividend, interest, fee, tax |
//! | cash, deposit | deposit, interest, dividend, transfer_in: `balance += amount − fees − taxes` | withdrawal, fee, tax, transfer_out: `balance −= amount + fees + taxes` | value_update: `balance = amount` | — |
//! | manual | same as cash, on `manual_value` | same | value_update: `manual_value = amount` | — |
//!
//! Average price (Italian "costo medio ponderato"): `avg' = (q × avg + q_new × price + fees) / (q + q_new)`.
//! Realized gain of a sell: `q × price − fees − q × avg`.

use rust_decimal::{Decimal, RoundingStrategy};

/// Decimals stored for `holdings.avg_price` (`numeric(18, 4)`).
const AVG_PRICE_DP: u32 = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HoldingKind {
    Security,
    Cash,
    Deposit,
    Manual,
}

impl HoldingKind {
    pub const KEYS: [&'static str; 4] = ["security", "cash", "deposit", "manual"];

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "security" => Self::Security,
            "cash" => Self::Cash,
            "deposit" => Self::Deposit,
            "manual" => Self::Manual,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Security => "security",
            Self::Cash => "cash",
            Self::Deposit => "deposit",
            Self::Manual => "manual",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TxKind {
    Buy,
    Sell,
    Pac,
    Gift,
    Deposit,
    Withdrawal,
    Interest,
    Dividend,
    Fee,
    Tax,
    ValueUpdate,
    TransferIn,
    TransferOut,
}

impl TxKind {
    pub const KEYS: [&'static str; 13] = [
        "buy",
        "sell",
        "pac",
        "gift",
        "deposit",
        "withdrawal",
        "interest",
        "dividend",
        "fee",
        "tax",
        "value_update",
        "transfer_in",
        "transfer_out",
    ];

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "buy" => Self::Buy,
            "sell" => Self::Sell,
            "pac" => Self::Pac,
            "gift" => Self::Gift,
            "deposit" => Self::Deposit,
            "withdrawal" => Self::Withdrawal,
            "interest" => Self::Interest,
            "dividend" => Self::Dividend,
            "fee" => Self::Fee,
            "tax" => Self::Tax,
            "value_update" => Self::ValueUpdate,
            "transfer_in" => Self::TransferIn,
            "transfer_out" => Self::TransferOut,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Buy => "buy",
            Self::Sell => "sell",
            Self::Pac => "pac",
            Self::Gift => "gift",
            Self::Deposit => "deposit",
            Self::Withdrawal => "withdrawal",
            Self::Interest => "interest",
            Self::Dividend => "dividend",
            Self::Fee => "fee",
            Self::Tax => "tax",
            Self::ValueUpdate => "value_update",
            Self::TransferIn => "transfer_in",
            Self::TransferOut => "transfer_out",
        }
    }

    /// The kind a reversal entry is recorded with. Replay drops both the original and its reversal, so this is
    /// only what the history shows.
    pub fn opposite(self) -> Self {
        match self {
            Self::Buy | Self::Pac => Self::Sell,
            Self::Gift | Self::TransferIn => Self::TransferOut,
            Self::Sell => Self::Buy,
            Self::TransferOut => Self::TransferIn,
            Self::Deposit | Self::Interest | Self::Dividend => Self::Withdrawal,
            Self::Withdrawal | Self::Fee | Self::Tax => Self::Deposit,
            Self::ValueUpdate => Self::ValueUpdate,
        }
    }

    /// Kinds that bring units in and move the average price.
    pub fn raises_quantity(self) -> bool {
        matches!(self, Self::Buy | Self::Pac | Self::Gift | Self::TransferIn)
    }

    pub fn lowers_quantity(self) -> bool {
        matches!(self, Self::Sell | Self::TransferOut)
    }

    /// Money coming into a cash or manual holding.
    fn is_inflow(self) -> bool {
        matches!(
            self,
            Self::Deposit | Self::Interest | Self::Dividend | Self::TransferIn
        )
    }

    fn is_outflow(self) -> bool {
        matches!(
            self,
            Self::Withdrawal | Self::Fee | Self::Tax | Self::TransferOut
        )
    }
}

/// The parts of a transaction that move a holding.
#[derive(Debug, Clone, PartialEq)]
pub struct TxLine {
    pub kind: TxKind,
    pub quantity: Option<Decimal>,
    pub unit_price: Option<Decimal>,
    pub amount: Decimal,
    pub fees: Decimal,
    pub taxes: Decimal,
}

impl TxLine {
    /// Explicit unit price, else `amount / quantity`.
    pub fn price(&self) -> Option<Decimal> {
        self.unit_price.or_else(|| match self.quantity {
            Some(q) if q > Decimal::ZERO && self.amount > Decimal::ZERO => Some(self.amount / q),
            _ => None,
        })
    }
}

/// What the replay stores back on the holding row.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PositionState {
    pub quantity: Decimal,
    pub avg_price: Option<Decimal>,
    pub balance: Decimal,
    pub manual_value: Option<Decimal>,
}

/// Gain or loss realized by a sell.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Realized {
    pub quantity: Decimal,
    pub proceeds: Decimal,
    pub cost: Decimal,
    pub gain: Decimal,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum PositionError {
    #[error("a `{tx}` cannot be recorded on a {holding} holding")]
    NotApplicable {
        tx: &'static str,
        holding: &'static str,
    },
    #[error("a `{0}` needs a positive quantity")]
    MissingQuantity(&'static str),
    #[error("a `{0}` needs a unit price or an amount")]
    MissingPrice(&'static str),
    #[error("cannot remove {requested} units: only {held} held")]
    Oversold { held: Decimal, requested: Decimal },
}

impl PositionState {
    /// Apply one transaction. Returns the realized gain for sells.
    pub fn apply(
        &mut self,
        holding: HoldingKind,
        tx: &TxLine,
    ) -> Result<Option<Realized>, PositionError> {
        let not_applicable = || PositionError::NotApplicable {
            tx: tx.kind.as_str(),
            holding: holding.as_str(),
        };
        match holding {
            HoldingKind::Security => {
                if tx.kind.raises_quantity() {
                    let q = positive_quantity(tx)?;
                    let price = tx
                        .price()
                        .ok_or(PositionError::MissingPrice(tx.kind.as_str()))?;
                    let held_cost = self.quantity * self.avg_price.unwrap_or_default();
                    let new_qty = self.quantity + q;
                    let avg = (held_cost + q * price + tx.fees) / new_qty;
                    self.quantity = new_qty;
                    self.avg_price = Some(avg.round_dp_with_strategy(
                        AVG_PRICE_DP,
                        RoundingStrategy::MidpointAwayFromZero,
                    ));
                    Ok(None)
                } else if tx.kind.lowers_quantity() {
                    let q = positive_quantity(tx)?;
                    if q > self.quantity {
                        return Err(PositionError::Oversold {
                            held: self.quantity,
                            requested: q,
                        });
                    }
                    self.quantity -= q;
                    if tx.kind != TxKind::Sell {
                        return Ok(None);
                    }
                    let price = tx
                        .price()
                        .ok_or(PositionError::MissingPrice(tx.kind.as_str()))?;
                    let proceeds = q * price - tx.fees;
                    let cost = q * self.avg_price.unwrap_or_default();
                    Ok(Some(Realized {
                        quantity: q,
                        proceeds,
                        cost,
                        gain: proceeds - cost,
                    }))
                } else {
                    match tx.kind {
                        TxKind::Dividend | TxKind::Interest | TxKind::Fee | TxKind::Tax => Ok(None),
                        _ => Err(not_applicable()),
                    }
                }
            }
            HoldingKind::Cash | HoldingKind::Deposit | HoldingKind::Manual => {
                let current = if holding == HoldingKind::Manual {
                    self.manual_value.unwrap_or_default()
                } else {
                    self.balance
                };
                let next = if tx.kind.is_inflow() {
                    current + tx.amount - tx.fees - tx.taxes
                } else if tx.kind.is_outflow() {
                    current - tx.amount - tx.fees - tx.taxes
                } else if tx.kind == TxKind::ValueUpdate {
                    tx.amount
                } else {
                    return Err(not_applicable());
                };
                if holding == HoldingKind::Manual {
                    self.manual_value = Some(next);
                } else {
                    self.balance = next;
                }
                Ok(None)
            }
        }
    }
}

fn positive_quantity(tx: &TxLine) -> Result<Decimal, PositionError> {
    tx.quantity
        .filter(|q| *q > Decimal::ZERO)
        .ok_or(PositionError::MissingQuantity(tx.kind.as_str()))
}

/// Replay transactions (already in trade order, reversed pairs removed) from an empty holding.
/// Returns the final state and, per transaction, the realized gain when it was a sell.
pub fn replay<'a>(
    holding: HoldingKind,
    txs: impl IntoIterator<Item = &'a TxLine>,
) -> Result<(PositionState, Vec<Option<Realized>>), PositionError> {
    let mut state = PositionState::default();
    let realized = txs
        .into_iter()
        .map(|tx| state.apply(holding, tx))
        .collect::<Result<Vec<_>, _>>()?;
    Ok((state, realized))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn trade(kind: TxKind, q: Decimal, price: Decimal, fees: Decimal) -> TxLine {
        TxLine {
            kind,
            quantity: Some(q),
            unit_price: Some(price),
            amount: q * price,
            fees,
            taxes: Decimal::ZERO,
        }
    }

    fn cash(kind: TxKind, amount: Decimal) -> TxLine {
        TxLine {
            kind,
            quantity: None,
            unit_price: None,
            amount,
            fees: Decimal::ZERO,
            taxes: Decimal::ZERO,
        }
    }

    #[test]
    fn weighted_average_includes_fees_and_sells_keep_it() {
        let txs = [
            trade(TxKind::Buy, dec!(10), dec!(100), dec!(1)),
            trade(TxKind::Pac, dec!(10), dec!(110), dec!(0)),
            trade(TxKind::Sell, dec!(5), dec!(120), dec!(1)),
        ];
        let (state, realized) = replay(HoldingKind::Security, &txs).unwrap();
        // (1000 + 1 + 1100) / 20 = 105.05
        assert_eq!(state.avg_price, Some(dec!(105.05)));
        assert_eq!(state.quantity, dec!(15));
        let r = realized[2].unwrap();
        // 5 × 120 − 1 − 5 × 105.05 = 73.75
        assert_eq!(r.gain, dec!(73.75));
        assert!(realized[0].is_none());
    }

    #[test]
    fn overselling_is_refused() {
        let txs = [
            trade(TxKind::Buy, dec!(2), dec!(50), dec!(0)),
            trade(TxKind::Sell, dec!(3), dec!(60), dec!(0)),
        ];
        assert_eq!(
            replay(HoldingKind::Security, &txs).unwrap_err(),
            PositionError::Oversold {
                held: dec!(2),
                requested: dec!(3)
            }
        );
    }

    #[test]
    fn rebuying_after_selling_everything_restarts_the_average() {
        let txs = [
            trade(TxKind::Buy, dec!(10), dec!(10), dec!(0)),
            trade(TxKind::Sell, dec!(10), dec!(12), dec!(0)),
            trade(TxKind::Buy, dec!(4), dec!(20), dec!(0)),
        ];
        let (state, _) = replay(HoldingKind::Security, &txs).unwrap();
        assert_eq!(state.quantity, dec!(4));
        assert_eq!(state.avg_price, Some(dec!(20)));
    }

    #[test]
    fn price_falls_back_to_amount_over_quantity() {
        let tx = TxLine {
            kind: TxKind::Buy,
            quantity: Some(dec!(4)),
            unit_price: None,
            amount: dec!(410),
            fees: dec!(0),
            taxes: dec!(0),
        };
        let (state, _) = replay(HoldingKind::Security, [&tx]).unwrap();
        assert_eq!(state.avg_price, Some(dec!(102.5)));
        let no_price = TxLine {
            amount: Decimal::ZERO,
            ..tx
        };
        assert_eq!(
            replay(HoldingKind::Security, [&no_price]).unwrap_err(),
            PositionError::MissingPrice("buy")
        );
    }

    #[test]
    fn cash_flows_adjust_the_balance() {
        let mut interest = cash(TxKind::Interest, dec!(10));
        interest.taxes = dec!(2.6);
        let txs = [
            cash(TxKind::ValueUpdate, dec!(1000)),
            cash(TxKind::Deposit, dec!(500)),
            cash(TxKind::Withdrawal, dec!(200)),
            interest,
        ];
        let (state, _) = replay(HoldingKind::Deposit, &txs).unwrap();
        assert_eq!(state.balance, dec!(1307.4));
        assert_eq!(state.manual_value, None);
    }

    #[test]
    fn manual_value_updates_and_misapplied_kinds() {
        let (state, _) = replay(
            HoldingKind::Manual,
            &[cash(TxKind::ValueUpdate, dec!(250000))],
        )
        .unwrap();
        assert_eq!(state.manual_value, Some(dec!(250000)));
        assert!(matches!(
            replay(
                HoldingKind::Cash,
                &[trade(TxKind::Buy, dec!(1), dec!(1), dec!(0))]
            ),
            Err(PositionError::NotApplicable { .. })
        ));
        assert!(matches!(
            replay(HoldingKind::Security, &[cash(TxKind::Deposit, dec!(1))]),
            Err(PositionError::NotApplicable { .. })
        ));
    }

    #[test]
    fn every_kind_has_an_opposite_and_keys_round_trip() {
        for key in TxKind::KEYS {
            let kind = TxKind::parse(key).unwrap();
            assert_eq!(kind.as_str(), key);
            let _ = kind.opposite();
        }
        assert_eq!(TxKind::Buy.opposite(), TxKind::Sell);
        assert_eq!(TxKind::Deposit.opposite(), TxKind::Withdrawal);
    }
}
