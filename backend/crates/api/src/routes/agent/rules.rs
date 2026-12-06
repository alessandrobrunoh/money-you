//! Automation rules (7.11): the QUANDO / FA / AVVISA blocks stored as `trigger`, `action` and `notify` JSON.
//!
//! Accepted shapes (unknown fields are rejected):
//!
//! ```text
//! trigger: { "type": "schedule", "time": "07:00", "days": ["mon", ...]? }
//!        | { "type": "price", "instrumentId": uuid, "condition": "move"|"above"|"below", "value": n,
//!            "windowHours": 1..168? (move only) }
//!        | { "type": "weight_drift", "thresholdPts": n, "categoryKey": "crypto"? }      (needs an account)
//!        | { "type": "news", "minImpact": "medium"|"high", "instrumentIds": [uuid]? }  (empty = portfolio)
//! action:  { "type": "report", "kind": "morning"|"weekly"|"special"|"briefing", "maxLines": 1..20? }
//!        | { "type": "suggest_rebalance" }                                            (needs an account)
//!        | { "type": "notify", "maxLines": 1..10? }
//! notify:  { "channel": "push"|"email"|"report_only"?, "maxLines": 1..10?,
//!            "quietHoursFallback": "morning_report"|"drop"? }
//! ```
//!
//! An action can only produce a report, a suggestion or a notification: anything that would move money or
//! place an order is refused (D2/D9).

use chrono::NaiveTime;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Weekday {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

impl Weekday {
    fn label(self) -> &'static str {
        match self {
            Self::Mon => "lun",
            Self::Tue => "mar",
            Self::Wed => "mer",
            Self::Thu => "gio",
            Self::Fri => "ven",
            Self::Sat => "sab",
            Self::Sun => "dom",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PriceCondition {
    Move,
    Above,
    Below,
}

impl PriceCondition {
    pub fn label(self) -> &'static str {
        match self {
            Self::Move => "variazione ±%",
            Self::Above => "sopra",
            Self::Below => "sotto",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Impact {
    Medium,
    High,
}

impl Impact {
    pub fn label(self) -> &'static str {
        match self {
            Self::Medium => "medio",
            Self::High => "alto",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum TriggerSpec {
    Schedule {
        time: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        days: Vec<Weekday>,
    },
    Price {
        instrument_id: Uuid,
        condition: PriceCondition,
        value: Decimal,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window_hours: Option<u32>,
    },
    WeightDrift {
        threshold_pts: Decimal,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category_key: Option<String>,
    },
    News {
        min_impact: Impact,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        instrument_ids: Vec<Uuid>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReportKind {
    Morning,
    Weekly,
    Special,
    Briefing,
}

impl ReportKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Morning => "morning",
            Self::Weekly => "weekly",
            Self::Special => "special",
            Self::Briefing => "briefing",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Morning => "report del mattino",
            Self::Weekly => "report settimanale",
            Self::Special => "report speciale",
            Self::Briefing => "briefing mensile",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ActionSpec {
    Report {
        kind: ReportKind,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_lines: Option<u8>,
    },
    SuggestRebalance {},
    Notify {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_lines: Option<u8>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotifyChannel {
    #[default]
    Push,
    Email,
    ReportOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuietFallback {
    #[default]
    MorningReport,
    Drop,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NotifySpec {
    #[serde(default)]
    pub channel: NotifyChannel,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_lines: Option<u8>,
    #[serde(default)]
    pub quiet_hours_fallback: QuietFallback,
}

/// A validated rule, ready to be stored in normalised form.
#[derive(Debug, Clone)]
pub struct Rule {
    pub trigger: TriggerSpec,
    pub action: ActionSpec,
    pub notify: NotifySpec,
}

impl Rule {
    pub fn trigger_json(&self) -> Value {
        serde_json::to_value(&self.trigger).unwrap_or(Value::Null)
    }
    pub fn action_json(&self) -> Value {
        serde_json::to_value(&self.action).unwrap_or(Value::Null)
    }
    pub fn notify_json(&self) -> Value {
        serde_json::to_value(&self.notify).unwrap_or(Value::Null)
    }

    /// Italian labels of the three blocks, as 7.11 shows them.
    pub fn describe(&self) -> Value {
        let when = match &self.trigger {
            TriggerSpec::Schedule { time, days } if days.is_empty() => {
                format!("Ogni giorno alle {time}")
            }
            TriggerSpec::Schedule { time, days } => {
                format!(
                    "{} alle {time}",
                    days.iter()
                        .map(|d| d.label())
                        .collect::<Vec<_>>()
                        .join(", ")
                )
            }
            TriggerSpec::Price {
                condition: PriceCondition::Move,
                value,
                window_hours,
                ..
            } => {
                format!(
                    "Il prezzo si muove oltre il {value}% in {} ore",
                    window_hours.unwrap_or(24)
                )
            }
            TriggerSpec::Price {
                condition, value, ..
            } => format!("Il prezzo va {} {value} €", condition.label()),
            TriggerSpec::WeightDrift {
                threshold_pts,
                category_key,
            } => match category_key {
                Some(k) => format!("{k} si scosta dal target di almeno {threshold_pts} pt"),
                None => format!("Una categoria si scosta dal target di almeno {threshold_pts} pt"),
            },
            TriggerSpec::News {
                min_impact,
                instrument_ids,
            } if instrument_ids.is_empty() => {
                format!(
                    "Notizia di impatto {} o superiore sui tuoi strumenti",
                    min_impact.label()
                )
            }
            TriggerSpec::News {
                min_impact,
                instrument_ids,
            } => format!(
                "Notizia di impatto {} o superiore su {} strumenti",
                min_impact.label(),
                instrument_ids.len()
            ),
        };
        let act = match &self.action {
            ActionSpec::Report { kind, .. } => format!("Scrive il {} · sola lettura", kind.label()),
            ActionSpec::SuggestRebalance {} => {
                "Prepara una proposta di ribilanciamento da approvare".to_owned()
            }
            ActionSpec::Notify { .. } => {
                "Legge le fonti e stima l'impatto · sola lettura".to_owned()
            }
        };
        let lines = self
            .notify
            .max_lines
            .map(|n| format!(" di {n} righe"))
            .unwrap_or_default();
        let notify = match self.notify.channel {
            NotifyChannel::Push => format!("Push{lines}"),
            NotifyChannel::Email => format!("Email{lines}"),
            NotifyChannel::ReportOnly => "Solo nel report".to_owned(),
        };
        let fallback = match self.notify.quiet_hours_fallback {
            QuietFallback::MorningReport => "Di notte va nel report del mattino",
            QuietFallback::Drop => "Di notte non avvisa",
        };
        json!({ "when": when, "do": act, "notify": notify, "notifyDetail": fallback })
    }

    /// Instruments the rule refers to (checked against the catalog by the handler).
    pub fn instrument_ids(&self) -> Vec<Uuid> {
        match &self.trigger {
            TriggerSpec::Price { instrument_id, .. } => vec![*instrument_id],
            TriggerSpec::News { instrument_ids, .. } => instrument_ids.clone(),
            _ => vec![],
        }
    }
}

/// Action types that would move money or place orders. Named explicitly so the error says why.
const MONEY_MOVEMENT: &[&str] = &[
    "buy",
    "sell",
    "order",
    "trade",
    "transfer",
    "deposit",
    "withdraw",
    "withdrawal",
    "payment",
    "pay",
    "invest",
    "rebalance",
    "execute",
];

fn errors(field: &str, messages: Vec<String>) -> ApiError {
    ApiError::Validation(json!({ field: messages }))
}

fn parse_block<T: serde::de::DeserializeOwned>(field: &str, value: &Value) -> ApiResult<T> {
    serde_json::from_value(value.clone()).map_err(|e| errors(field, vec![e.to_string()]))
}

/// Validate and normalise the three blocks. `has_account` says whether the automation is tied to an account.
pub fn parse_rule(
    trigger: &Value,
    action: &Value,
    notify: Option<&Value>,
    has_account: bool,
) -> ApiResult<Rule> {
    if let Some(kind) = action.get("type").and_then(Value::as_str) {
        if MONEY_MOVEMENT.contains(&kind) {
            return Err(errors(
                "action",
                vec![format!(
                    "action `{kind}` is not allowed: the agent never moves money, it only reports, suggests or notifies"
                )],
            ));
        }
    }
    let trigger: TriggerSpec = parse_block("trigger", trigger)?;
    let action: ActionSpec = parse_block("action", action)?;
    let notify: NotifySpec = match notify {
        None | Some(Value::Null) => NotifySpec::default(),
        Some(v) => parse_block("notify", v)?,
    };

    let mut trigger_errors = Vec::new();
    match &trigger {
        TriggerSpec::Schedule { time, .. } => {
            if NaiveTime::parse_from_str(time, "%H:%M").is_err() {
                trigger_errors.push(format!("time `{time}` must be HH:MM"));
            }
        }
        TriggerSpec::Price {
            condition,
            value,
            window_hours,
            ..
        } => {
            if *value <= Decimal::ZERO {
                trigger_errors.push("value must be positive".into());
            }
            match condition {
                PriceCondition::Move => {
                    if *value > Decimal::ONE_HUNDRED {
                        trigger_errors.push("a move is a percentage up to 100".into());
                    }
                    if window_hours.is_some_and(|h| !(1..=168).contains(&h)) {
                        trigger_errors.push("windowHours must be between 1 and 168".into());
                    }
                }
                PriceCondition::Above | PriceCondition::Below => {
                    if window_hours.is_some() {
                        trigger_errors.push("windowHours only applies to `move`".into());
                    }
                }
            }
        }
        TriggerSpec::WeightDrift { threshold_pts, .. } => {
            if *threshold_pts <= Decimal::ZERO || *threshold_pts > Decimal::ONE_HUNDRED {
                trigger_errors.push("thresholdPts must be in (0, 100]".into());
            }
            if !has_account {
                trigger_errors.push("weight_drift needs an accountId".into());
            }
        }
        TriggerSpec::News { instrument_ids, .. } => {
            if instrument_ids.len() > 50 {
                trigger_errors.push("at most 50 instruments".into());
            }
        }
    }
    if !trigger_errors.is_empty() {
        return Err(errors("trigger", trigger_errors));
    }

    let action_error = match &action {
        ActionSpec::Report {
            max_lines: Some(n), ..
        } if !(1..=20).contains(n) => Some("maxLines must be 1–20"),
        ActionSpec::Notify { max_lines: Some(n) } if !(1..=10).contains(n) => {
            Some("maxLines must be 1–10")
        }
        ActionSpec::SuggestRebalance {} if !has_account => {
            Some("suggest_rebalance needs an accountId")
        }
        _ => None,
    };
    if let Some(msg) = action_error {
        return Err(errors("action", vec![msg.into()]));
    }
    if notify.max_lines.is_some_and(|n| !(1..=10).contains(&n)) {
        return Err(errors("notify", vec!["maxLines must be 1–10".into()]));
    }
    Ok(Rule {
        trigger,
        action,
        notify,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(trigger: Value, action: Value) -> Rule {
        parse_rule(&trigger, &action, None, true).unwrap()
    }

    fn err(trigger: Value, action: Value, has_account: bool) -> Value {
        match parse_rule(&trigger, &action, None, has_account) {
            Err(ApiError::Validation(v)) => v,
            other => panic!("expected a validation error, got {other:?}"),
        }
    }

    #[test]
    fn accepts_and_normalises_the_documented_shapes() {
        let r = ok(
            json!({"type": "schedule", "time": "07:00", "days": ["mon", "fri"]}),
            json!({"type": "report", "kind": "morning"}),
        );
        assert_eq!(
            r.trigger_json(),
            json!({"type": "schedule", "time": "07:00", "days": ["mon", "fri"]})
        );
        assert_eq!(
            r.notify_json(),
            json!({"channel": "push", "quietHoursFallback": "morning_report"})
        );

        let id = Uuid::now_v7();
        let r = ok(
            json!({"type": "price", "instrumentId": id, "condition": "move", "value": 5, "windowHours": 4}),
            json!({"type": "notify", "maxLines": 3}),
        );
        assert_eq!(r.instrument_ids(), vec![id]);
        ok(
            json!({"type": "weight_drift", "thresholdPts": 2.5}),
            json!({"type": "suggest_rebalance"}),
        );
        ok(
            json!({"type": "news", "minImpact": "high"}),
            json!({"type": "notify"}),
        );
        assert_eq!(
            r.describe()["when"],
            "Il prezzo si muove oltre il 5% in 4 ore"
        );
    }

    #[test]
    fn refuses_money_movement_and_unknown_shapes() {
        let v = err(
            json!({"type": "schedule", "time": "07:00"}),
            json!({"type": "buy", "amount": 100}),
            true,
        );
        assert!(
            v["action"][0]
                .as_str()
                .unwrap()
                .contains("never moves money")
        );
        let v = err(
            json!({"type": "schedule", "time": "07:00"}),
            json!({"type": "report", "kind": "morning", "execute": true}),
            true,
        );
        assert!(v.get("action").is_some());
        let v = err(
            json!({"type": "cron", "expr": "* * *"}),
            json!({"type": "notify"}),
            true,
        );
        assert!(v.get("trigger").is_some());
        let v = err(
            json!({"type": "schedule", "time": "25:00"}),
            json!({"type": "notify"}),
            true,
        );
        assert!(v.get("trigger").is_some());
        let v = err(
            json!({"type": "price", "instrumentId": Uuid::now_v7(), "condition": "below", "value": 9800, "windowHours": 4}),
            json!({"type": "notify"}),
            true,
        );
        assert!(v.get("trigger").is_some());
    }

    #[test]
    fn account_bound_rules_need_an_account() {
        let v = err(
            json!({"type": "weight_drift", "thresholdPts": 2}),
            json!({"type": "notify"}),
            false,
        );
        assert!(v.get("trigger").is_some());
        let v = err(
            json!({"type": "schedule", "time": "07:00"}),
            json!({"type": "suggest_rebalance"}),
            false,
        );
        assert!(v.get("action").is_some());
    }
}
