//! What a cloud model is allowed to see, by the person's `user_preferences.ai_mode` (1.10, "Anonimizzazione").
//!
//! - `cloud_full`: the context goes as it is (names, account names, amounts in euro).
//! - `cloud_anonymized`: people become their role ("titolare", "cointestatario"), account names are dropped,
//!   every absolute amount becomes a percentage of the account total, emails and ids are stripped. The
//!   [`Mapping`] keeps what is needed to put real values back into the answer; it never leaves the server.
//! - Without `balance.view` amounts are never sent, whatever the mode.
//!
//! News titles keep their market numbers (a price in a headline is public, not a household amount); only names,
//! emails and ids are scrubbed there.

use rust_decimal::{Decimal, dec};
use serde_json::{Value, json};

use super::engine::{EngineContext, PersonRef, PrivacyMode, fmt_num, money};

/// What an account name becomes in anonymized free text.
const ACCOUNT_PLACEHOLDER: &str = "[conto]";

/// Server-side state of one request to the model.
#[derive(Debug, Clone, Default)]
pub struct Mapping {
    pub anonymized: bool,
    /// Real total of the account in context (zero without one).
    pub total: Decimal,
    /// The caller may see amounts (`balance.view`).
    pub show_amounts: bool,
    /// (name, role), longest names first.
    names: Vec<(String, String)>,
    /// (placeholder sent to the model, original text).
    placeholders: Vec<(String, String)>,
}

impl Mapping {
    pub fn new(ctx: &EngineContext, mode: PrivacyMode) -> Self {
        let mut m = Self::for_people(&ctx.people, mode, ctx.portfolio.as_ref().map(|p| (p.total, p.show_amounts)));
        // The account's name is dropped from free text too ("sul conto Personale" → "sul conto [conto]").
        if let Some(name) = ctx.portfolio.as_ref().map(|p| p.account_name.trim()).filter(|n| n.chars().count() >= 3) {
            m.names.push((name.to_owned(), ACCOUNT_PLACEHOLDER.to_owned()));
            m.names.sort_by_key(|(n, _)| std::cmp::Reverse(n.chars().count()));
        }
        m
    }

    /// `portfolio` is `(total, show_amounts)` of the account in context.
    pub fn for_people(people: &[PersonRef], mode: PrivacyMode, portfolio: Option<(Decimal, bool)>) -> Self {
        let mut names: Vec<(String, String)> = Vec::new();
        for p in people {
            let name = p.name.trim();
            if name.is_empty() {
                continue;
            }
            names.push((name.to_owned(), p.role.clone()));
            // "Mario Rossi" is also "Mario" and "Rossi" in free text.
            for part in name.split_whitespace().filter(|w| w.chars().count() >= 3) {
                if !names.iter().any(|(n, _)| n.eq_ignore_ascii_case(part)) {
                    names.push((part.to_owned(), p.role.clone()));
                }
            }
        }
        names.sort_by_key(|(n, _)| std::cmp::Reverse(n.chars().count()));
        let (total, show_amounts) = portfolio.unwrap_or((Decimal::ZERO, true));
        Self { anonymized: mode != PrivacyMode::CloudFull, total, show_amounts, names, placeholders: Vec::new() }
    }

    /// Names, emails and ids (anonymized mode only).
    pub fn scrub_identity(&self, text: &str) -> String {
        if !self.anonymized {
            return text.to_owned();
        }
        let mut out = scrub_ids(&scrub_emails(text));
        for (name, role) in &self.names {
            out = replace_word_ci(&out, name, role);
        }
        out
    }

    /// Identity plus amounts in euro, which become `[25% del patrimonio]` placeholders (anonymized mode only).
    pub fn scrub(&mut self, text: &str) -> String {
        if !self.anonymized {
            return text.to_owned();
        }
        let text = self.scrub_identity(text);
        self.replace_amounts(&text)
    }

    /// Put the original amounts back where the model echoed a placeholder.
    pub fn rehydrate(&self, text: &str) -> String {
        let mut out = text.to_owned();
        for (placeholder, original) in &self.placeholders {
            out = out.replace(placeholder.as_str(), original);
        }
        out
    }

    /// An amount for the caller from a percentage of the total, when they may see amounts.
    pub fn amount_of(&self, pct_of_total: Decimal) -> Option<Decimal> {
        (self.show_amounts && !self.total.is_zero()).then(|| money(self.total * pct_of_total / dec!(100)))
    }

    fn placeholder_for(&mut self, value: Decimal, original: &str) -> String {
        let placeholder = if self.total > Decimal::ZERO {
            let pct = (value / self.total * dec!(100))
                .round_dp_with_strategy(1, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
                .normalize();
            format!("[{}% del patrimonio]", fmt_num(pct, pct.scale()))
        } else {
            format!("[importo {}]", self.placeholders.len() + 1)
        };
        if !self.placeholders.iter().any(|(p, _)| *p == placeholder) {
            self.placeholders.push((placeholder.clone(), original.trim().to_owned()));
        }
        placeholder
    }

    /// Numbers written next to `€`, `euro` or `eur` (before or after).
    fn replace_amounts(&mut self, text: &str) -> String {
        let chars: Vec<char> = text.chars().collect();
        let mut out = String::with_capacity(text.len());
        let mut i = 0;
        while i < chars.len() {
            let starts_number = chars[i].is_ascii_digit() && (i == 0 || !chars[i - 1].is_alphanumeric());
            if !starts_number {
                out.push(chars[i]);
                i += 1;
                continue;
            }
            let start = i;
            let mut end = i;
            while end < chars.len()
                && (chars[end].is_ascii_digit()
                    || ((chars[end] == '.' || chars[end] == ',')
                        && chars.get(end + 1).is_some_and(|c| c.is_ascii_digit())))
            {
                end += 1;
            }
            // Currency before the number: "€ 1.000" / "€1.000".
            let mut before = start;
            while before > 0 && chars[before - 1] == ' ' {
                before -= 1;
            }
            let currency_before = before > 0 && chars[before - 1] == '€';
            // Currency after: "1.000 €", "1.000€", "1.000 euro", "1.000 EUR".
            let mut after = end;
            while after < chars.len() && chars[after] == ' ' {
                after += 1;
            }
            let rest: String = chars[after..chars.len().min(after + 4)].iter().collect::<String>().to_lowercase();
            let word_ends = |n: usize| chars.get(after + n).is_none_or(|c| !c.is_alphanumeric());
            let currency_after = if chars.get(after) == Some(&'€') {
                Some(after + 1)
            } else if rest.starts_with("euro") && word_ends(4) {
                Some(after + 4)
            } else if rest.starts_with("eur") && word_ends(3) {
                Some(after + 3)
            } else {
                None
            };
            let raw: String = chars[start..end].iter().collect();
            let value = raw.replace('.', "").replace(',', ".").parse::<Decimal>().ok();
            match (value, currency_before, currency_after) {
                (Some(v), true, _) => {
                    // Drop the "€ " already copied.
                    let keep = out.trim_end_matches(' ').trim_end_matches('€').len();
                    let original = format!("€ {raw}");
                    out.truncate(keep);
                    let placeholder = self.placeholder_for(v, &original);
                    out.push_str(&placeholder);
                    i = end;
                }
                (Some(v), false, Some(next)) => {
                    let original: String = chars[start..next].iter().collect();
                    let placeholder = self.placeholder_for(v, &original);
                    out.push_str(&placeholder);
                    i = next;
                }
                _ => {
                    out.push_str(&raw);
                    i = end;
                }
            }
        }
        out
    }
}

/// The data context sent to the model, already restricted by the person's permissions and privacy mode.
pub fn context_json(ctx: &EngineContext, mapping: &mut Mapping) -> Value {
    let anon = mapping.anonymized;
    let portfolio = ctx.portfolio.as_ref().map(|p| {
        let amounts = p.show_amounts && !anon;
        let share = |v: Decimal| if p.total.is_zero() { Decimal::ZERO } else { round1(v / p.total * dec!(100)) };
        let categories: Vec<Value> = p
            .categories
            .iter()
            .map(|c| {
                let mut v = json!({
                    "key": c.key,
                    "label": c.label,
                    "weightPct": c.weight_pct,
                    "targetPct": c.target_pct,
                    "deviationPts": c.deviation_pts,
                    "offTarget": c.off_target,
                });
                if amounts {
                    v["valueEur"] = json!(c.value);
                }
                v
            })
            .collect();
        let holdings: Vec<Value> = p
            .holdings
            .iter()
            .map(|h| {
                let mut v = json!({
                    "name": mapping.scrub_identity(&h.name),
                    "ticker": h.ticker.as_deref().map(|t| mapping.scrub_identity(t)),
                    "categoryKey": h.category_key,
                    "weightPct": share(h.value),
                    "changePctDay": h.change_pct_day,
                });
                if amounts {
                    v["valueEur"] = json!(h.value);
                }
                v
            })
            .collect();
        let mut v = json!({
            "amountsVisible": p.show_amounts,
            "anonymized": anon,
            "adherencePct": p.adherence_pct,
            "tolerancePts": p.tolerance_pts,
            "categories": categories,
            "holdings": holdings,
            "quotes": p.quotes,
            "quotesAsOf": p.quotes_as_of,
        });
        if amounts {
            v["totalEur"] = json!(p.total);
        }
        if !anon {
            v["accountName"] = json!(p.account_name);
        }
        v
    });
    // This month's budget (only loaded with `balance.view`); amounts stay home in anonymized mode.
    let budget = ctx.budget.as_ref().map(|b| {
        let categories: Vec<Value> = b
            .categories
            .iter()
            .map(|c| {
                let mut v = json!({
                    "label": mapping.scrub_identity(&c.label),
                    "usedPct": c.used_pct,
                    "status": c.status,
                });
                if !anon {
                    v["spentEur"] = json!(c.spent);
                    v["capEur"] = json!(c.cap);
                }
                v
            })
            .collect();
        let mut v = json!({
            "month": b.month.format("%Y-%m").to_string(),
            "spentPct": b.spent_pct,
            "overBudget": b.over_budget,
            "daysPassed": b.days_passed,
            "daysInMonth": b.days_in_month,
            "categories": categories,
        });
        if !anon {
            v["variableBudgetEur"] = json!(b.variable_budget);
            v["totalSpentEur"] = json!(b.total_spent);
            v["remainingBudgetEur"] = json!(b.remaining_budget);
            v["uncategorizedSpentEur"] = json!(b.uncategorized_spent);
        }
        v
    });
    let memory: Vec<String> = ctx.memory.iter().map(|m| mapping.scrub(m)).collect();
    let news: Vec<Value> = ctx
        .news
        .iter()
        .map(|n| {
            let mut v = json!({
                "title": mapping.scrub_identity(&n.title),
                "publisher": n.publisher,
                "impact": n.level,
                "direction": n.direction,
                "instruments": n.instruments,
            });
            if !anon {
                v["url"] = json!(n.url);
            }
            v
        })
        .collect();
    let person = if anon {
        json!({ "role": ctx.person_role })
    } else {
        json!({ "name": ctx.person_name, "role": ctx.person_role })
    };
    json!({
        "today": ctx.today,
        "person": person,
        "autonomy": match ctx.autonomy {
            super::engine::Autonomy::Observe => "observe",
            super::engine::Autonomy::Propose => "propose",
        },
        "account": portfolio,
        "budget": budget,
        "memory": memory,
        "news": news,
    })
}

fn round1(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(1, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
}

/// Replace whole-word, case-insensitive occurrences of `word`.
fn replace_word_ci(text: &str, word: &str, replacement: &str) -> String {
    let hay: Vec<char> = text.chars().collect();
    let needle: Vec<char> = word.chars().flat_map(char::to_lowercase).collect();
    if needle.is_empty() {
        return text.to_owned();
    }
    let lower: Vec<char> = hay.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < hay.len() {
        let matches = i + needle.len() <= hay.len()
            && lower[i..i + needle.len()] == needle[..]
            && (i == 0 || !hay[i - 1].is_alphanumeric())
            && hay.get(i + needle.len()).is_none_or(|c| !c.is_alphanumeric());
        if matches {
            out.push_str(replacement);
            i += needle.len();
        } else {
            out.push(hay[i]);
            i += 1;
        }
    }
    out
}

/// Whitespace-separated tokens that look like an email address become `[email]`.
fn scrub_emails(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for piece in text.split_inclusive(char::is_whitespace) {
        let core_len = piece.trim_end().len();
        let (core, tail) = piece.split_at(core_len);
        let token = core.trim_end_matches(['.', ',', ';', ':', '!', '?', ')']);
        let trailing = &core[token.len()..];
        let token = token.trim_start_matches(['(', '<', '"']);
        let leading = &core[..core.len() - trailing.len() - token.len()];
        let is_email = token.split_once('@').is_some_and(|(user, domain)| {
            !user.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.')
        });
        if is_email {
            out.push_str(leading);
            out.push_str("[email]");
            out.push_str(trailing);
        } else {
            out.push_str(core);
        }
        out.push_str(tail);
    }
    out
}

/// UUIDs anywhere in the text (`BTC-0193…` included) become `[id]`.
fn scrub_ids(text: &str) -> String {
    const LEN: usize = 36;
    let chars: Vec<char> = text.chars().collect();
    let is_uuid = |w: &[char]| {
        w.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == '-' } else { c.is_ascii_hexdigit() })
    };
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if i + LEN <= chars.len() && is_uuid(&chars[i..i + LEN]) {
            out.push_str("[id]");
            i += LEN;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;
    use crate::routes::agent::engine::{Autonomy, CategorySnapshot, HoldingSnapshot, NewsItem, PortfolioSnapshot};

    fn people() -> Vec<PersonRef> {
        vec![
            PersonRef { name: "Mario Rossi".into(), role: "titolare".into() },
            PersonRef { name: "Bea".into(), role: "cointestatario".into() },
        ]
    }

    fn ctx(show_amounts: bool) -> EngineContext {
        let account_id = Uuid::now_v7();
        EngineContext {
            now: Utc::now(),
            today: Utc::now().date_naive(),
            tz: chrono_tz::Europe::Rome,
            person_name: "Mario Rossi".into(),
            person_role: "titolare".into(),
            people: people(),
            autonomy: Autonomy::Propose,
            portfolio: Some(PortfolioSnapshot {
                account_id,
                account_name: "Conto di Mario".into(),
                show_amounts,
                total: dec!(4000),
                day_return_pct: None,
                week_return_pct: None,
                adherence_pct: Some(dec!(50)),
                tolerance_pts: dec!(2),
                categories: vec![CategorySnapshot {
                    key: "crypto".into(),
                    label: "Crypto".into(),
                    role: "crypto".into(),
                    value: dec!(1000),
                    weight_pct: dec!(25),
                    target_pct: Some(dec!(50)),
                    deviation_pts: Some(dec!(-25)),
                    off_target: true,
                }],
                holdings: vec![HoldingSnapshot {
                    name: "Bitcoin".into(),
                    ticker: Some(format!("BTC-{account_id}")),
                    category_key: "crypto".into(),
                    value: dec!(1000),
                    change_pct_day: Some(dec!(-1.5)),
                }],
                quotes: 1,
                quotes_as_of: None,
            }),
            budget: None,
            memory: vec!["Mario tiene un fondo emergenza di 6.000 € e scrive a mario@example.com".into()],
            news: vec![NewsItem {
                title: "Bitcoin sotto 90.000 €, Bea preoccupata".into(),
                publisher: "Reuters".into(),
                url: format!("https://example.com/{account_id}"),
                level: "high".into(),
                direction: "negative".into(),
                instruments: vec!["Bitcoin".into()],
            }],
        }
    }

    #[test]
    fn scrubs_names_emails_ids_and_amounts() {
        let mut m = Mapping::for_people(&people(), PrivacyMode::CloudAnonymized, Some((dec!(4000), true)));
        let id = Uuid::now_v7();
        let out = m.scrub(&format!(
            "Ciao, sono MARIO. Ho 1.000 € da investire, Bea ne ha €500 e 250 euro; scrivi a bea.rossi@mail.it, id {id}."
        ));
        assert_eq!(
            out,
            "Ciao, sono titolare. Ho [25% del patrimonio] da investire, cointestatario ne ha [12,5% del patrimonio] \
             e [6,3% del patrimonio]; scrivi a [email], id [id]."
        );
        // Not amounts: percentages, plain numbers, words that only contain a name.
        assert_eq!(m.scrub("Se scende del 10% in 3 giorni, Mariolina?"), "Se scende del 10% in 3 giorni, Mariolina?");
        // The answer gets the original amounts back.
        assert_eq!(m.rehydrate("Metti [25% del patrimonio] in ETF."), "Metti 1.000 € in ETF.");
        assert_eq!(m.rehydrate("Ne ha [12,5% del patrimonio]"), "Ne ha € 500");
        assert_eq!(m.amount_of(dec!(25)), Some(dec!(1000)));
    }

    #[test]
    fn without_a_total_amounts_become_numbered_placeholders() {
        let mut m = Mapping::for_people(&[], PrivacyMode::CloudAnonymized, None);
        assert_eq!(m.scrub("ho 300 € e 200 €"), "ho [importo 1] e [importo 2]");
        assert_eq!(m.rehydrate("[importo 2]"), "200 €");
        assert_eq!(m.amount_of(dec!(10)), None);
    }

    #[test]
    fn full_mode_sends_text_as_is() {
        let mut m = Mapping::for_people(&people(), PrivacyMode::CloudFull, Some((dec!(4000), true)));
        assert_eq!(m.scrub("Mario ha 1.000 € (mario@x.it)"), "Mario ha 1.000 € (mario@x.it)");
    }

    #[test]
    fn anonymized_context_has_roles_percentages_and_no_ids() {
        let c = ctx(true);
        let mut m = Mapping::new(&c, PrivacyMode::CloudAnonymized);
        let v = context_json(&c, &mut m);
        let s = v.to_string();
        for leak in ["Mario", "Bea", "Conto di", "4000", "1000", "6.000", "mario@example.com", "https://"] {
            assert!(!s.contains(leak), "{leak} leaked: {s}");
        }
        assert!(!s.contains(&c.portfolio.as_ref().unwrap().account_id.to_string()), "{s}");
        assert_eq!(v["person"], json!({ "role": "titolare" }));
        assert_eq!(v["account"]["holdings"][0]["weightPct"], json!(25.0));
        assert_eq!(v["account"]["holdings"][0]["ticker"], "BTC-[id]");
        assert!(v["account"].get("totalEur").is_none());
        assert_eq!(v["memory"][0], "titolare tiene un fondo emergenza di [150% del patrimonio] e scrive a [email]");
        // Market numbers in headlines stay; names do not.
        assert_eq!(v["news"][0]["title"], "Bitcoin sotto 90.000 €, cointestatario preoccupata");
        // The account name is dropped from free text as well.
        assert_eq!(m.scrub_identity("Quanto c'è nel conto di mario?"), "Quanto c'è nel [conto]?");
    }

    #[test]
    fn full_context_keeps_amounts_unless_hidden_by_permissions() {
        let c = ctx(true);
        let mut m = Mapping::new(&c, PrivacyMode::CloudFull);
        let v = context_json(&c, &mut m);
        assert_eq!(v["person"]["name"], "Mario Rossi");
        assert_eq!(v["account"]["accountName"], "Conto di Mario");
        assert_eq!(v["account"]["totalEur"], json!(4000.0));
        assert_eq!(v["account"]["holdings"][0]["valueEur"], json!(1000.0));

        // Without balance.view no amount is sent even in full mode.
        let c = ctx(false);
        let mut m = Mapping::new(&c, PrivacyMode::CloudFull);
        let v = context_json(&c, &mut m);
        assert!(v["account"].get("totalEur").is_none());
        assert!(v["account"]["holdings"][0].get("valueEur").is_none());
        assert_eq!(v["account"]["amountsVisible"], false);
        assert_eq!(m.amount_of(dec!(25)), None);
    }
}
