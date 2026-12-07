//! Keyword rules that turn an Italian sentence into an automation draft (7.11), used by the mock engine and as a
//! fallback when the model's draft does not validate.
//!
//! Recognised, in this order:
//! - **price**: an instrument named in the text plus "scende/cala/sale del N%" (→ `move`, 24 h unless "in N ore")
//!   or "sotto/sopra N €" (→ `below` / `above`);
//! - **weight**: a category, by its name or by words for its role ("crypto", "liquidità", "obbligazioni", "etf"…) plus "supera/oltre/si scosta
//!   ... N%" (→ `weight_drift`; "supera il 5%" with a 3% target means a drift of 2 points);
//! - **schedule**: "alle 8", "alle 18:30", weekdays, "ogni giorno/mattina/sera";
//! - **news**: "notizia/notizie" ("importante" → high impact).
//!
//! The action is a report when the text asks for one ("report", "riepilogo"; weekly for a single weekday or
//! "settimanale", briefing for "mese/mensile", else morning), a rebalance proposal for "ribilancia/proposta",
//! otherwise a notification. "email" and "solo nel report" pick the channel, "N righe" the length.

use rust_decimal::{Decimal, dec};
use serde_json::{Value, json};

use super::engine::{AutomationDraft, ParseRequest, numbers, parse_percent};
use crate::domain::category;

pub fn mock_parse(req: &ParseRequest) -> Option<AutomationDraft> {
    let t = req.text.to_lowercase();
    let trigger = price_trigger(req, &t)
        .or_else(|| weight_trigger(req, &t))
        .or_else(|| schedule_trigger(&t))
        .or_else(|| news_trigger(req, &t))?;
    let action = action_for(&t, &trigger, req.account_id.is_some());
    let notify = notify_for(&t);
    Some(AutomationDraft { name: name_for(&req.text), account_id: req.account_id, trigger, action, notify })
}

fn contains_any(t: &str, words: &[&str]) -> bool {
    words.iter().any(|w| t.contains(w))
}

fn word_in(t: &str, word: &str) -> bool {
    let word = word.to_lowercase();
    !word.is_empty()
        && t.match_indices(word.as_str()).any(|(i, _)| {
            let before = t[..i].chars().next_back();
            let after = t[i + word.len()..].chars().next();
            before.is_none_or(|c| !c.is_alphanumeric()) && after.is_none_or(|c| !c.is_alphanumeric())
        })
}

const DOWN: &[&str] = &["scend", "cala", "calo", "crolla", "crollo", "perde", "giù", "sotto"];
const UP: &[&str] = &["sale", "salg", "aument", "rialz", "sopra", "super", "oltre"];

fn price_trigger(req: &ParseRequest, t: &str) -> Option<Value> {
    let aliases = |name: &str| -> Vec<String> {
        let n = name.to_lowercase();
        let mut v = vec![n.clone()];
        match n.as_str() {
            "bitcoin" => v.push("btc".into()),
            "ethereum" => v.extend(["eth".into(), "ether".into()]),
            _ => {}
        }
        v
    };
    let instrument = req.instruments.iter().find(|i| {
        aliases(&i.name).iter().any(|a| word_in(t, a))
            || (!i.ticker.is_empty() && !i.ticker.contains('-') && word_in(t, &i.ticker))
    })?;
    if let Some(pct) = parse_percent(t) {
        if contains_any(t, DOWN) || contains_any(t, UP) || t.contains("muove") || t.contains("variazione") {
            let hours = hours_window(t).unwrap_or(24);
            return Some(json!({
                "type": "price",
                "instrumentId": instrument.id,
                "condition": "move",
                "value": pct.min(dec!(100)),
                "windowHours": hours,
            }));
        }
    }
    let level = numbers(t).into_iter().find(|(_, pct)| !pct).map(|(v, _)| v).filter(|v| *v > Decimal::ZERO)?;
    let condition = if contains_any(t, &["sotto", "scend", "cala"]) {
        "below"
    } else if contains_any(t, &["sopra", "super", "oltre", "sale"]) {
        "above"
    } else {
        return None;
    };
    Some(json!({ "type": "price", "instrumentId": instrument.id, "condition": condition, "value": level }))
}

/// "in 4 ore" → 4.
fn hours_window(t: &str) -> Option<u32> {
    let i = t.find(" ore")?;
    let digits: String =
        t[..i].chars().rev().take_while(char::is_ascii_digit).collect::<Vec<_>>().into_iter().rev().collect();
    digits.parse().ok().filter(|h| (1..=168).contains(h))
}

fn weight_trigger(req: &ParseRequest, t: &str) -> Option<Value> {
    // Roles in the order their words are tried: the generic "etf" of equity comes last, so "ETF tematici" is
    // thematic.
    const ROLE_ORDER: &[&str] = &[
        category::CRYPTO,
        category::CASH,
        category::THEMATIC,
        category::TRADING,
        category::BOND,
        category::COMMODITY,
        category::REAL_ESTATE,
        category::EQUITY,
    ];
    let pct = parse_percent(t)?;
    // The category's own name first, then what it holds: the account's category with that role.
    let key = req.categories.iter().find(|c| word_in(t, &c.label)).map(|c| c.key.clone()).or_else(|| {
        ROLE_ORDER
            .iter()
            .filter(|role| contains_any(t, category::role_words(role)))
            .find_map(|role| req.categories.iter().find(|c| c.role == *role))
            .map(|c| c.key.clone())
    })?;
    let drift_words = ["scost", "fuori target", "devia", "allontan"];
    let above_words = ["super", "oltre", "sopra", "più del", "piu del", "pesa"];
    let threshold = if contains_any(t, &drift_words) {
        pct
    } else if contains_any(t, &above_words) {
        // "Le crypto superano il 5%": a weight level; the rule watches the drift from the target.
        let target = req.categories.iter().find(|c| c.key == key).and_then(|c| c.target_pct);
        match target {
            Some(target) if pct > target => pct - target,
            _ => pct,
        }
    } else {
        return None;
    };
    if threshold <= Decimal::ZERO || threshold > dec!(100) {
        return None;
    }
    Some(json!({ "type": "weight_drift", "thresholdPts": threshold, "categoryKey": key }))
}

const DAYS: &[(&str, &[&str])] = &[
    ("mon", &["lunedì", "lunedi"]),
    ("tue", &["martedì", "martedi"]),
    ("wed", &["mercoledì", "mercoledi"]),
    ("thu", &["giovedì", "giovedi"]),
    ("fri", &["venerdì", "venerdi"]),
    ("sat", &["sabato", "sabati"]),
    ("sun", &["domenica", "domeniche"]),
];

fn days_in(t: &str) -> Vec<&'static str> {
    if contains_any(t, &["feriali", "lavorativ", "dal lunedì al venerdì", "dal lunedi al venerdi"]) {
        return vec!["mon", "tue", "wed", "thu", "fri"];
    }
    if contains_any(t, &["weekend", "fine settimana"]) {
        return vec!["sat", "sun"];
    }
    DAYS.iter().filter(|(_, words)| contains_any(t, words)).map(|(d, _)| *d).collect()
}

/// "alle 8", "alle 18:30", "ore 7.15", "a mezzogiorno".
fn time_in(t: &str) -> Option<String> {
    if t.contains("mezzogiorno") {
        return Some("12:00".into());
    }
    for marker in ["alle ", "ore ", "dalle "] {
        for (i, _) in t.match_indices(marker) {
            // "ore" inside "valore 5" is not a time.
            if t[..i].chars().next_back().is_some_and(char::is_alphanumeric) {
                continue;
            }
            let rest: Vec<char> = t[i + marker.len()..].chars().collect();
            let h: String = rest.iter().take_while(|c| c.is_ascii_digit()).collect();
            let Ok(hour) = h.parse::<u32>() else { continue };
            let mut minute = 0;
            if matches!(rest.get(h.len()), Some(':') | Some('.')) {
                let m: String = rest[h.len() + 1..].iter().take_while(|c| c.is_ascii_digit()).collect();
                minute = m.parse().unwrap_or(0);
            }
            if hour < 24 && minute < 60 {
                return Some(format!("{hour:02}:{minute:02}"));
            }
        }
    }
    None
}

fn schedule_trigger(t: &str) -> Option<Value> {
    let days = days_in(t);
    let time = time_in(t);
    let every = contains_any(t, &["ogni giorno", "ogni mattina", "ogni sera", "tutti i giorni", "ogni settimana"]);
    if days.is_empty() && time.is_none() && !every {
        return None;
    }
    let time = time.unwrap_or_else(|| {
        if t.contains("sera") {
            "18:00".into()
        } else if t.contains("settimana") {
            "09:00".into()
        } else {
            "07:00".into()
        }
    });
    let days = if days.is_empty() && t.contains("ogni settimana") { vec!["sun"] } else { days };
    let mut v = json!({ "type": "schedule", "time": time });
    if !days.is_empty() {
        v["days"] = json!(days);
    }
    Some(v)
}

fn news_trigger(req: &ParseRequest, t: &str) -> Option<Value> {
    if !t.contains("notizi") {
        return None;
    }
    let high = contains_any(t, &["important", "alto impatto", "grave", "rilevant"]);
    let instruments: Vec<_> =
        req.instruments.iter().filter(|i| word_in(t, &i.name.to_lowercase())).map(|i| i.id).collect();
    let mut v = json!({ "type": "news", "minImpact": if high { "high" } else { "medium" } });
    if !instruments.is_empty() {
        v["instrumentIds"] = json!(instruments);
    }
    Some(v)
}

fn max_lines(t: &str) -> Option<u8> {
    let i = t.find(" righ")?;
    let digits: String =
        t[..i].chars().rev().take_while(char::is_ascii_digit).collect::<Vec<_>>().into_iter().rev().collect();
    digits.parse::<u8>().ok().filter(|n| (1..=10).contains(n))
}

fn action_for(t: &str, trigger: &Value, has_account: bool) -> Value {
    if has_account && contains_any(t, &["ribilanc", "riequilibr", "proposta", "proponi"]) {
        return json!({ "type": "suggest_rebalance" });
    }
    if contains_any(t, &["report", "riepilogo", "resoconto", "riassunto", "briefing"]) {
        let single_day = trigger["days"].as_array().is_some_and(|d| d.len() == 1);
        let kind = if contains_any(t, &["mese", "mensil", "briefing"]) {
            "briefing"
        } else if t.contains("settiman") || single_day {
            "weekly"
        } else if trigger["type"] == "schedule" || t.contains("mattin") {
            "morning"
        } else {
            "special"
        };
        return json!({ "type": "report", "kind": kind });
    }
    match max_lines(t) {
        Some(n) => json!({ "type": "notify", "maxLines": n }),
        None => json!({ "type": "notify" }),
    }
}

fn notify_for(t: &str) -> Value {
    let channel = if contains_any(t, &["email", "e-mail", " mail"]) {
        "email"
    } else if contains_any(t, &["solo nel report", "solo report", "nel report"]) {
        "report_only"
    } else {
        "push"
    };
    let fallback = if contains_any(t, &["di notte no", "di notte non"]) { "drop" } else { "morning_report" };
    let mut v = json!({ "channel": channel, "quietHoursFallback": fallback });
    if let Some(n) = max_lines(t) {
        v["maxLines"] = json!(n);
    }
    v
}

/// The sentence itself, capitalised and trimmed to the 80 characters an automation name allows.
fn name_for(text: &str) -> String {
    let trimmed = text.trim().trim_end_matches(['.', '!', '?']);
    let mut chars = trimmed.chars();
    let mut name: String = match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => "Nuova automazione".into(),
    };
    if name.chars().count() > 80 {
        name = name.chars().take(79).collect::<String>().trim_end().to_owned() + "…";
    }
    name
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::*;
    use crate::routes::agent::{
        engine::{CategoryRef, InstrumentRef},
        rules,
    };

    fn req(text: &str) -> (ParseRequest, Uuid) {
        let btc = Uuid::now_v7();
        (
            ParseRequest {
                text: text.into(),
                account_id: Some(Uuid::now_v7()),
                instruments: vec![InstrumentRef { id: btc, name: "Bitcoin".into(), ticker: format!("BTC-{btc}") }],
                categories: vec![
                    CategoryRef {
                        key: "crypto".into(),
                        label: "Crypto".into(),
                        role: "crypto".into(),
                        target_pct: Some(dec!(3)),
                    },
                    // User-made categories: only their role says what they hold.
                    CategoryRef {
                        key: "salvadanaio".into(),
                        label: "Salvadanaio".into(),
                        role: "cash".into(),
                        target_pct: Some(dec!(30)),
                    },
                    CategoryRef {
                        key: "core".into(),
                        label: "Core".into(),
                        role: "equity".into(),
                        target_pct: Some(dec!(57)),
                    },
                    CategoryRef {
                        key: "temi".into(),
                        label: "Temi".into(),
                        role: "thematic".into(),
                        target_pct: Some(dec!(10)),
                    },
                ],
                people: vec![],
            },
            btc,
        )
    }

    fn parse(text: &str) -> (AutomationDraft, Uuid) {
        let (r, btc) = req(text);
        let draft = mock_parse(&r).unwrap_or_else(|| panic!("not understood: {text}"));
        // Every draft must pass the same validation as a saved automation.
        rules::parse_rule(&draft.trigger, &draft.action, Some(&draft.notify), draft.account_id.is_some())
            .unwrap_or_else(|e| panic!("{text}: {e:?}"));
        (draft, btc)
    }

    #[test]
    fn weekly_report_on_monday_morning() {
        let (d, _) = parse("Ogni lunedì alle 8 mandami un report");
        assert_eq!(d.trigger, json!({"type": "schedule", "time": "08:00", "days": ["mon"]}));
        assert_eq!(d.action, json!({"type": "report", "kind": "weekly"}));
        assert_eq!(d.notify["channel"], "push");
        assert_eq!(d.name, "Ogni lunedì alle 8 mandami un report");
    }

    #[test]
    fn price_drop_becomes_a_move_trigger() {
        let (d, btc) = parse("Se bitcoin scende del 10% avvisami in 3 righe");
        assert_eq!(
            d.trigger,
            json!({"type": "price", "instrumentId": btc, "condition": "move", "value": 10.0, "windowHours": 24})
        );
        assert_eq!(d.action, json!({"type": "notify", "maxLines": 3}));
        let (d, btc) = parse("Avvisami se BTC va sotto 80.000 € via email");
        assert_eq!(d.trigger, json!({"type": "price", "instrumentId": btc, "condition": "below", "value": 80000.0}));
        assert_eq!(d.notify["channel"], "email");
    }

    #[test]
    fn category_weight_becomes_a_drift_from_target() {
        let (d, _) = parse("Se le crypto superano il 5% proponimi un ribilanciamento");
        assert_eq!(d.trigger, json!({"type": "weight_drift", "thresholdPts": 2.0, "categoryKey": "crypto"}));
        assert_eq!(d.action, json!({"type": "suggest_rebalance"}));
        let (d, _) = parse("Se la liquidità si scosta di 4% dal target dimmelo");
        assert_eq!(d.trigger, json!({"type": "weight_drift", "thresholdPts": 4.0, "categoryKey": "salvadanaio"}));
        let (d, _) = parse("Se gli ETF tematici superano il 12% avvisami");
        assert_eq!(d.trigger, json!({"type": "weight_drift", "thresholdPts": 2.0, "categoryKey": "temi"}));
        let (d, _) = parse("Se le azioni si scostano di 3% dal target avvisami");
        assert_eq!(d.trigger["categoryKey"], "core");
    }

    #[test]
    fn news_and_daily_schedules() {
        let (d, btc) = parse("Se esce una notizia importante su Bitcoin dimmi in 3 righe se cambia qualcosa");
        assert_eq!(d.trigger, json!({"type": "news", "minImpact": "high", "instrumentIds": [btc]}));
        let (d, _) = parse("Ogni mattina un riepilogo solo nel report");
        assert_eq!(d.trigger, json!({"type": "schedule", "time": "07:00"}));
        assert_eq!(d.action, json!({"type": "report", "kind": "morning"}));
        assert_eq!(d.notify["channel"], "report_only");
        let (d, _) = parse("Nei giorni feriali alle 18:30 un report");
        assert_eq!(d.trigger["days"], json!(["mon", "tue", "wed", "thu", "fri"]));
        assert_eq!(d.trigger["time"], "18:30");
    }

    #[test]
    fn nonsense_is_not_understood() {
        assert!(mock_parse(&req("Comprami una pizza").0).is_none());
    }
}
