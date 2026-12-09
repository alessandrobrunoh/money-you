//! Business rules shared by several route modules. Pure functions first; the few loaders that read the
//! database to feed them live next to them so every module computes totals the same way (decision D4).

pub mod category;
pub mod format;
pub mod loan;
pub mod month;
pub mod performance;
pub mod position;
pub mod projection;
pub mod rebalance;
pub mod risk;
pub mod setup;
pub mod tax;
pub mod valuation;
