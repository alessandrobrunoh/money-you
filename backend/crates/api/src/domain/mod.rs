//! Business rules shared by several route modules. Pure functions first; the few loaders that read the
//! database to feed them live next to them so every module computes totals the same way (decision D4).

pub mod month;
pub mod projection;
pub mod rebalance;
pub mod setup;
pub mod valuation;
