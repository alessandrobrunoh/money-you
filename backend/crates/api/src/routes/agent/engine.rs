//! The reasoning engine behind runs and chat.
//!
//! Handlers do the deterministic work (load the portfolio with the caller's permissions, compute values,
//! weights and deviations, pick the news) and hand the engine a plain [`EngineContext`]. The engine only
//! decides what to say and what to propose: it never touches the database and has no tool that moves money
//! (D2/D9). Two implementations exist: the deterministic, rule-based [`MockEngine`] and
//! [`OpenAiEngine`](super::openai::OpenAiEngine), which calls an OpenAI-compatible Chat Completions API. [`select`]
//! picks one per call from the configuration and the person's privacy mode.

use std::{future::Future, pin::Pin};

use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use chrono_tz::Tz;
use rust_decimal::{Decimal, RoundingStrategy, dec};
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    openai::OpenAiEngine,
    parse,
    rules::{ActionSpec, NotifyChannel, NotifySpec, TriggerSpec},
};
use crate::{
    config::Config,
    domain::{
        format::{count, noun},
        rebalance, valuation,
    },
};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// A pluggable agent engine. Implementations must be deterministic about numbers: every amount and
/// percentage comes from the context, never from the model.
pub trait AgentEngine: Send + Sync {
    /// Model label shown next to costs ("modello cloud anonimizzato").
    fn model_label(&self) -> String;
    /// The model behind the engine, stored on each run (`agent_runs.model`): `mock` or the configured `AI_MODEL`.
    fn model_id(&self) -> String;
    /// Cost estimate checked against the monthly budget before a run starts.
    fn estimate_run_cost(&self, req: &RunRequest) -> Decimal;
    /// Cost estimate checked against the monthly budget before a chat reply.
    fn estimate_chat_cost(&self, req: &ChatRequest) -> Decimal;
    /// Cost estimate checked against the monthly budget before parsing an automation sentence.
    fn estimate_parse_cost(&self, req: &ParseRequest) -> Decimal;
    fn run<'a>(&'a self, req: &'a RunRequest) -> BoxFuture<'a, anyhow::Result<RunOutcome>>;
    fn reply<'a>(&'a self, req: &'a ChatRequest) -> BoxFuture<'a, anyhow::Result<ChatReply>>;
    /// Turn an Italian sentence into an automation draft (7.11). The handler validates the draft again.
    fn parse_automation<'a>(&'a self, req: &'a ParseRequest) -> BoxFuture<'a, anyhow::Result<ParseOutcome>>;
}

/// `user_preferences.ai_mode`: where the person allows their data to be processed (1.10).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrivacyMode {
    /// Nothing leaves the device: never call a cloud model.
    OnDevice,
    /// Cloud model with roles instead of names, no account names, percentages instead of amounts, no ids.
    CloudAnonymized,
    /// Cloud model with the data as it is.
    CloudFull,
}

impl PrivacyMode {
    /// Unknown values fall back to the safer default (`cloud_anonymized`).
    pub fn parse(s: &str) -> Self {
        match s {
            "on_device" => Self::OnDevice,
            "cloud_full" => Self::CloudFull,
            _ => Self::CloudAnonymized,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::OnDevice => "sul dispositivo",
            Self::CloudAnonymized => "cloud anonimizzato",
            Self::CloudFull => "cloud completo",
        }
    }
}

/// The engine for one call: the OpenAI-compatible provider when `AI_PROVIDER=openai` (with its URL and model) and
/// the person allows the cloud, otherwise the deterministic mock.
pub fn select(config: &Config, mode: PrivacyMode) -> Box<dyn AgentEngine> {
    if mode == PrivacyMode::OnDevice || config.ai_provider != "openai" {
        return Box::new(MockEngine);
    }
    match OpenAiEngine::new(config, mode) {
        Some(engine) => Box::new(engine),
        None => Box::new(MockEngine),
    }
}

// ---------- context ----------

/// A household member as the engine may mention them: the anonymizer replaces `name` with `role`.
#[derive(Debug, Clone)]
pub struct PersonRef {
    pub name: String,
    /// Italian role label: `titolare`, `cointestatario`, `familiare`, ...
    pub role: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Autonomy {
    Observe,
    Propose,
}

#[derive(Debug, Clone)]
pub struct CategorySnapshot {
    pub key: String,
    pub label: String,
    /// `domain::category` role.
    pub role: String,
    pub value: Decimal,
    pub weight_pct: Decimal,
    pub target_pct: Option<Decimal>,
    pub deviation_pts: Option<Decimal>,
    pub off_target: bool,
}

#[derive(Debug, Clone)]
pub struct HoldingSnapshot {
    pub name: String,
    pub ticker: Option<String>,
    pub category_key: String,
    pub value: Decimal,
    pub change_pct_day: Option<Decimal>,
}

/// One account as the agent sees it, already restricted to what the caller may see.
#[derive(Debug, Clone)]
pub struct PortfolioSnapshot {
    pub account_id: Uuid,
    pub account_name: String,
    /// False when the caller lacks `balance.view`: the engine then speaks in percentages only.
    pub show_amounts: bool,
    pub total: Decimal,
    /// Market return since yesterday's close and since last week's close, in percent
    /// (`portfolio::day_and_week_returns`); `None` without a snapshot that old.
    pub day_return_pct: Option<Decimal>,
    pub week_return_pct: Option<Decimal>,
    pub adherence_pct: Option<Decimal>,
    pub tolerance_pts: Decimal,
    pub categories: Vec<CategorySnapshot>,
    pub holdings: Vec<HoldingSnapshot>,
    pub quotes: usize,
    pub quotes_as_of: Option<DateTime<Utc>>,
}

/// This month's spending against the budget of the account in context, from the same summary as
/// `GET /budget/{month}`. Only loaded when the caller may see amounts (`balance.view`), as the budget routes require.
#[derive(Debug, Clone)]
pub struct BudgetSnapshot {
    /// First day of the month.
    pub month: NaiveDate,
    pub variable_budget: Decimal,
    pub total_spent: Decimal,
    pub remaining_budget: Decimal,
    pub spent_pct: Decimal,
    pub over_budget: bool,
    pub days_in_month: u32,
    pub days_passed: u32,
    /// Budget categories with spending this month, most spent first.
    pub categories: Vec<BudgetCategorySnapshot>,
    pub uncategorized_spent: Decimal,
}

#[derive(Debug, Clone)]
pub struct BudgetCategorySnapshot {
    pub label: String,
    pub spent: Decimal,
    pub cap: Decimal,
    pub used_pct: Decimal,
    /// `ok`, `warning` or `over`.
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct NewsItem {
    pub title: String,
    pub publisher: String,
    pub url: String,
    pub level: String,
    pub direction: String,
    pub instruments: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct EngineContext {
    pub now: DateTime<Utc>,
    /// Today in the household's time zone.
    pub today: NaiveDate,
    /// The household's time zone (`agent_settings.timezone`): times written in text use it.
    pub tz: Tz,
    pub person_name: String,
    /// The caller's role label (on the account when there is one).
    pub person_role: String,
    /// Everyone in the household, for the anonymizer.
    pub people: Vec<PersonRef>,
    pub autonomy: Autonomy,
    pub portfolio: Option<PortfolioSnapshot>,
    /// The budget of the same account this month (`None` without an account or without `balance.view`).
    pub budget: Option<BudgetSnapshot>,
    pub memory: Vec<String>,
    pub news: Vec<NewsItem>,
}

/// Quote of the instrument a price trigger watches, loaded by the handler.
#[derive(Debug, Clone)]
pub struct WatchedQuote {
    pub name: String,
    pub price: Option<Decimal>,
    pub change_pct_day: Option<Decimal>,
}

#[derive(Debug, Clone)]
pub struct AutomationRun {
    pub name: String,
    pub prompt: String,
    pub trigger: TriggerSpec,
    pub action: ActionSpec,
    pub notify: NotifySpec,
    pub watched: Option<WatchedQuote>,
}

#[derive(Debug, Clone)]
pub struct RunRequest {
    pub trigger_label: String,
    pub automation: Option<AutomationRun>,
    pub ctx: EngineContext,
}

#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub message: String,
    /// Earlier messages of the thread, oldest first: (`user` | `agent`, content).
    pub history: Vec<(String, String)>,
    pub ctx: EngineContext,
}

/// An instrument the automation sentence may refer to.
#[derive(Debug, Clone)]
pub struct InstrumentRef {
    pub id: Uuid,
    pub name: String,
    pub ticker: String,
}

/// A category of the account the automation would watch.
#[derive(Debug, Clone)]
pub struct CategoryRef {
    pub key: String,
    pub label: String,
    /// `domain::category` role: sentences name what a category holds ("le crypto"), not its key.
    pub role: String,
    pub target_pct: Option<Decimal>,
}

#[derive(Debug, Clone)]
pub struct ParseRequest {
    pub text: String,
    /// The account the automation would be tied to (the one named, else the default one).
    pub account_id: Option<Uuid>,
    /// Held instruments first, then catalog instruments named in the text.
    pub instruments: Vec<InstrumentRef>,
    pub categories: Vec<CategoryRef>,
    /// Household members, for the anonymizer.
    pub people: Vec<PersonRef>,
}

/// An automation the person can review and save with `POST /agent/automations`.
#[derive(Debug, Clone, PartialEq)]
pub struct AutomationDraft {
    pub name: String,
    pub account_id: Option<Uuid>,
    pub trigger: Value,
    pub action: Value,
    pub notify: Value,
}

#[derive(Debug, Clone)]
pub struct ParseOutcome {
    /// `None` when the sentence did not describe a rule the agent can follow.
    pub draft: Option<AutomationDraft>,
    pub cost_eur: Decimal,
    pub calls: i32,
}

// ---------- outcome ----------

#[derive(Debug, Clone)]
pub struct StepDraft {
    pub title: String,
    pub detail: Option<String>,
    pub duration_ms: i32,
}

#[derive(Debug, Clone)]
pub struct SourceDraft {
    pub title: String,
    pub url: Option<String>,
    pub publisher: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReportDraft {
    pub kind: String,
    pub title: String,
    pub period_start: NaiveDate,
    pub period_end: NaiveDate,
    pub body: Value,
}

#[derive(Debug, Clone)]
pub struct PredictionDraft {
    pub statement: String,
    pub confidence: Decimal,
    pub check_by: NaiveDate,
}

/// Something dispositive the agent would do: always a proposal for a person to approve (D9).
#[derive(Debug, Clone)]
pub struct SuggestionDraft {
    pub kind: String,
    pub title: String,
    pub body: String,
    pub payload: Value,
}

#[derive(Debug, Clone)]
pub struct NotificationDraft {
    pub title: String,
    pub body: String,
    pub link: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RunOutcome {
    pub steps: Vec<StepDraft>,
    pub sources: Vec<SourceDraft>,
    pub conclusion: String,
    pub report: Option<ReportDraft>,
    pub prediction: Option<PredictionDraft>,
    pub suggestions: Vec<SuggestionDraft>,
    pub notification: Option<NotificationDraft>,
    pub cost_eur: Decimal,
    pub calls: i32,
}

#[derive(Debug, Clone)]
pub struct ChatReply {
    pub content: String,
    pub rich: Option<Value>,
    /// A proposal born in the conversation; the handler stores it like a run's suggestion.
    pub suggestion: Option<SuggestionDraft>,
    pub cost_eur: Decimal,
    pub calls: i32,
}

/// Kinds of suggestion the agent may propose (`next_step` in the suggestions module knows each of them).
pub const SUGGESTION_KINDS: &[&str] =
    &["rebalance", "pause_category_buys", "move_contribution", "target_change", "cash_options"];

// ---------- mock engine ----------

/// Rule-based, deterministic engine: Italian replies and run steps built only from the context.
pub struct MockEngine;

const RUN_COST: Decimal = dec!(0.03);
const CHAT_COST: Decimal = dec!(0.01);

impl AgentEngine for MockEngine {
    fn model_label(&self) -> String {
        "mock deterministico".into()
    }

    fn model_id(&self) -> String {
        "mock".into()
    }

    fn estimate_run_cost(&self, _req: &RunRequest) -> Decimal {
        RUN_COST
    }

    fn estimate_chat_cost(&self, _req: &ChatRequest) -> Decimal {
        CHAT_COST
    }

    /// Keyword rules run on the server: no model call, no cost.
    fn estimate_parse_cost(&self, _req: &ParseRequest) -> Decimal {
        Decimal::ZERO
    }

    fn run<'a>(&'a self, req: &'a RunRequest) -> BoxFuture<'a, anyhow::Result<RunOutcome>> {
        Box::pin(async move { Ok(mock_run(req)) })
    }

    fn reply<'a>(&'a self, req: &'a ChatRequest) -> BoxFuture<'a, anyhow::Result<ChatReply>> {
        Box::pin(async move { Ok(mock_reply(req)) })
    }

    fn parse_automation<'a>(&'a self, req: &'a ParseRequest) -> BoxFuture<'a, anyhow::Result<ParseOutcome>> {
        Box::pin(async move { Ok(ParseOutcome { draft: parse::mock_parse(req), cost_eur: Decimal::ZERO, calls: 0 }) })
    }
}

fn step(title: &str, detail: impl Into<String>, duration_ms: i32) -> StepDraft {
    StepDraft { title: title.into(), detail: Some(detail.into()), duration_ms }
}

/// The deterministic run: also the skeleton the model's text is laid on (sources, report period, KPIs, payloads).
pub(super) fn mock_run(req: &RunRequest) -> RunOutcome {
    let ctx = &req.ctx;
    let mut steps = Vec::new();
    let mut summary = Vec::new();
    let mut kpis = Vec::new();
    let mut suggestions = Vec::new();

    // 1. Portfolio
    match &ctx.portfolio {
        Some(p) => {
            let positions = count(p.holdings.len(), "posizione", "posizioni");
            let detail = if p.show_amounts {
                format!("{positions} in «{}», totale {}", p.account_name, fmt_eur(p.total))
            } else {
                format!("{positions} in «{}» (importi non visibili)", p.account_name)
            };
            steps.push(step("Ha letto il portafoglio", detail, 120 + 15 * p.holdings.len() as i32));
            if p.show_amounts {
                kpis.push(json!({ "label": "Patrimonio", "value": fmt_eur(p.total) }));
            }
            let quotes = match p.quotes_as_of {
                Some(at) => format!(
                    "{}, {} al {}",
                    count(p.quotes, "quotazione", "quotazioni"),
                    noun(p.quotes, "aggiornata", "aggiornate"),
                    at.with_timezone(&ctx.tz).format("%d/%m/%Y %H:%M")
                ),
                None => "Nessuna quotazione: uso il prezzo medio di carico".into(),
            };
            steps.push(step("Ha letto i prezzi", quotes, 300 + 40 * p.quotes as i32));
        }
        None => {
            steps.push(step(
                "Ha cercato un conto da analizzare",
                "Nessun conto su cui puoi usare l'agente: lavoro solo con le notizie",
                80,
            ));
        }
    }

    // 2. Automation-specific check
    if let Some(a) = &req.automation {
        if let Some(detail) = trigger_check(a, ctx.portfolio.as_ref()) {
            steps.push(step("Ha controllato la condizione", detail, 250));
        }
    }

    // 3. Plan comparison
    let off: Vec<&CategorySnapshot> =
        ctx.portfolio.iter().flat_map(|p| p.categories.iter()).filter(|c| c.off_target).collect();
    if let Some(p) = &ctx.portfolio {
        let detail = match p.adherence_pct {
            Some(adh) => {
                kpis.push(json!({ "label": "Aderenza", "value": fmt_adherence(adh) }));
                let offs = if off.is_empty() {
                    "nessuna categoria fuori target".to_owned()
                } else {
                    let list: Vec<String> = off
                        .iter()
                        .map(|c| format!("{} {}", c.label, fmt_pts(c.deviation_pts.unwrap_or_default())))
                        .collect();
                    format!("{} fuori target ({})", count(off.len(), "categoria", "categorie"), list.join(", "))
                };
                summary.push(format!("Aderenza al piano {}%: {offs}.", fmt_adherence(adh)));
                format!("Aderenza {}% · tolleranza ±{} pt · {offs}", fmt_adherence(adh), fmt_num(p.tolerance_pts, 1))
            }
            None => {
                summary.push("Non c'è un piano attivo: niente target da confrontare.".into());
                "Nessun piano attivo: niente target da confrontare".into()
            }
        };
        steps.push(step("Ha confrontato con il piano", detail, 300));
    }

    // 4. News
    let high = ctx.news.iter().filter(|n| n.level == "high").count();
    let news_detail = if ctx.news.is_empty() {
        "Nessuna notizia sui tuoi strumenti".to_owned()
    } else {
        format!("{} sui tuoi strumenti, {high} ad alto impatto", count(ctx.news.len(), "notizia", "notizie"))
    };
    steps.push(step("Ha letto le notizie", news_detail, 1_800 + 600 * ctx.news.len().min(5) as i32));
    let sources: Vec<SourceDraft> = ctx
        .news
        .iter()
        .take(3)
        .map(|n| SourceDraft { title: n.title.clone(), url: Some(n.url.clone()), publisher: Some(n.publisher.clone()) })
        .collect();
    if high > 0 {
        summary.push(format!("{} ad alto impatto sui tuoi strumenti.", count(high, "notizia", "notizie")));
    }

    // 5. Decision
    let action = req.automation.as_ref().map(|a| &a.action);
    let wants_proposal = matches!(action, None | Some(ActionSpec::SuggestRebalance {}));
    let mut decision = "Niente da fare: annoto il giro nel registro".to_owned();
    if let (Some(p), false) = (&ctx.portfolio, off.is_empty()) {
        if ctx.autonomy == Autonomy::Propose && wants_proposal {
            suggestions.push(rebalance_suggestion(p, &off));
            decision = "Preparo una proposta di ribilanciamento: la applichi tu, se vuoi".into();
        } else {
            decision = "Ci sono scostamenti dal piano: li segnalo senza proporre modifiche".into();
        }
    }
    steps.push(step("Ha deciso", decision.clone(), 900));

    // 6. Output
    let mut report = None;
    let mut prediction = None;
    let mut notification = None;
    let mut calls = 1;
    let conclusion = conclusion_text(ctx, &off, high);
    if let Some(a) = &req.automation {
        if let ActionSpec::Report { kind, .. } = &a.action {
            let (draft, pred) = report_draft(kind.as_str(), ctx, &summary, kpis.clone(), &off);
            steps.push(step("Ha scritto il report", draft.title.clone(), 2_400));
            report = Some(draft);
            prediction = pred;
            calls += 1;
        }
        if a.notify.channel != NotifyChannel::ReportOnly || matches!(a.action, ActionSpec::Notify { .. }) {
            let lines = match a.action {
                ActionSpec::Notify { max_lines: Some(n) } => n,
                _ => a.notify.max_lines.unwrap_or(3),
            };
            let body: Vec<&str> = conclusion.split(". ").take(lines as usize).collect();
            notification =
                Some(NotificationDraft { title: a.name.clone(), body: body.join(". "), link: Some("/agent".into()) });
            steps.push(step(
                "Ha preparato la notifica",
                format!("Al massimo {}", count(lines as usize, "riga", "righe")),
                100,
            ));
        }
    }

    RunOutcome { steps, sources, conclusion, report, prediction, suggestions, notification, cost_eur: RUN_COST, calls }
}

fn trigger_check(a: &AutomationRun, portfolio: Option<&PortfolioSnapshot>) -> Option<String> {
    match &a.trigger {
        TriggerSpec::Price { condition, value, .. } => {
            let q = a.watched.as_ref()?;
            let price = q.price.map(fmt_eur).unwrap_or_else(|| "prezzo non disponibile".into());
            let change = q.change_pct_day.map(|c| format!(", oggi {}%", fmt_signed(c, 1))).unwrap_or_default();
            Some(format!("{}: {price}{change} (condizione: {} {})", q.name, condition.label(), fmt_num(*value, 2)))
        }
        TriggerSpec::WeightDrift { threshold_pts, category_key } => {
            let p = portfolio?;
            let worst = p
                .categories
                .iter()
                .filter(|c| category_key.as_ref().is_none_or(|k| *k == c.key))
                .filter_map(|c| c.deviation_pts.map(|d| (c, d)))
                .max_by_key(|(_, d)| d.abs())?;
            Some(format!(
                "Scostamento massimo {} {} contro soglia {} pt",
                worst.0.label,
                fmt_pts(worst.1),
                fmt_num(*threshold_pts, 1)
            ))
        }
        TriggerSpec::News { min_impact, .. } => Some(format!("Notizie con impatto almeno {}", min_impact.label())),
        TriggerSpec::Schedule { time, .. } => Some(format!("Giro pianificato delle {time}")),
    }
}

pub(super) fn rebalance_suggestion(p: &PortfolioSnapshot, off: &[&CategorySnapshot]) -> SuggestionDraft {
    let worst = off.iter().max_by_key(|c| c.deviation_pts.unwrap_or_default().abs());
    let title = match worst {
        Some(c) => format!(
            "{} al {}%, target {}%",
            c.label,
            fmt_num(c.weight_pct, 1),
            fmt_num(c.target_pct.unwrap_or_default(), 1)
        ),
        None => "Portafoglio fuori target".into(),
    };
    let categories: Vec<Value> = off
        .iter()
        .map(|c| {
            json!({
                "key": c.key,
                "label": c.label,
                "weightPct": c.weight_pct,
                "targetPct": c.target_pct,
                "deviationPts": c.deviation_pts,
            })
        })
        .collect();
    SuggestionDraft {
        kind: "rebalance".into(),
        title,
        body: "Riporta le categorie verso il target indirizzando i prossimi versamenti, senza vendere. \
               Registra tu i movimenti dopo averli fatti."
            .into(),
        payload: json!({ "accountId": p.account_id, "adherencePct": p.adherence_pct, "categories": categories }),
    }
}

fn conclusion_text(ctx: &EngineContext, off: &[&CategorySnapshot], high_news: usize) -> String {
    let Some(p) = &ctx.portfolio else {
        return "Nessun conto da analizzare. Ho controllato solo le notizie.".into();
    };
    let mut parts = Vec::new();
    match (p.adherence_pct, off.is_empty()) {
        (Some(adh), true) => parts.push(format!("Il piano è in linea (aderenza {}%)", fmt_adherence(adh))),
        (Some(adh), false) => parts.push(format!(
            "Aderenza {}% con {} fuori target",
            fmt_adherence(adh),
            off.iter().map(|c| c.label.as_str()).collect::<Vec<_>>().join(", ")
        )),
        (None, _) => parts.push("Nessun piano attivo da seguire".into()),
    }
    if high_news > 0 {
        parts.push(format!("{} ad alto impatto da leggere", count(high_news, "notizia", "notizie")));
    } else {
        parts.push("Nessuna notizia che cambi il piano".into());
    }
    parts.push("Non serve fare nulla d'urgente".into());
    format!("{}.", parts.join(". "))
}

fn report_draft(
    kind: &str,
    ctx: &EngineContext,
    summary: &[String],
    kpis: Vec<Value>,
    off: &[&CategorySnapshot],
) -> (ReportDraft, Option<PredictionDraft>) {
    let today = ctx.today;
    let (title, start, end) = match kind {
        "weekly" => {
            let start = today - Duration::days(today.weekday().num_days_from_monday() as i64);
            (format!("Settimana del {}", start.format("%d/%m")), start, start + Duration::days(6))
        }
        "briefing" => {
            let start = today.with_day(1).unwrap_or(today);
            (format!("Briefing di {}", month_name(today.month())), start, today)
        }
        "morning" => ("Report del mattino".to_owned(), today, today),
        _ => ("Report speciale".to_owned(), today, today),
    };
    let title = if off.is_empty() {
        format!("{title}: giornata tranquilla")
    } else {
        format!("{title}: {} da riallineare", off.iter().map(|c| c.label.as_str()).collect::<Vec<_>>().join(", "))
    };
    let news: Vec<Value> = ctx.news.iter().take(5).map(report_news).collect();
    let mut actions = Vec::new();
    if off.is_empty() {
        actions.push(report_action("Niente da comprare o vendere oggi.", "check", "success", None));
    } else {
        let under: Vec<&str> = off
            .iter()
            .filter(|c| c.deviation_pts.is_some_and(|d| d < Decimal::ZERO))
            .map(|c| c.label.as_str())
            .collect();
        let text = if under.is_empty() {
            "Rallenta i versamenti sulle categorie sopra target, senza vendere.".to_owned()
        } else {
            format!("Indirizza i prossimi versamenti verso {}, sotto target.", under.join(", "))
        };
        actions.push(report_action(&text, "savings", "primary", Some(("Ribilancia", "/plans/rebalance"))));
    }
    let high = ctx.news.iter().filter(|n| n.level == "high").count();
    if high > 0 {
        let text = if high == 1 {
            "Leggi la notizia ad alto impatto.".to_owned()
        } else {
            format!("Leggi le {high} notizie ad alto impatto.")
        };
        actions.push(report_action(&text, "article", "warning", Some(("Notizie", "/agent/news"))));
    }
    let mut body = json!({ "summary": summary, "kpis": kpis, "news": news, "actions": actions });
    if let Some(adherence) = ctx.portfolio.as_ref().and_then(|p| p.adherence_pct) {
        body["adherence"] = json!(adherence);
    }
    // The morning hero: market return since yesterday's and since last week's close (`meta` is added when the run
    // is recorded, with its real time and duration).
    if let ("morning", Some(p)) = (kind, ctx.portfolio.as_ref()) {
        if let Some(day) = p.day_return_pct {
            body["yesterdayPct"] = json!(day);
        }
        if let Some(week) = p.week_return_pct {
            body["weekPct"] = json!(week);
        }
    }
    let prediction = match (kind, ctx.portfolio.as_ref().and_then(|p| p.adherence_pct)) {
        ("weekly" | "briefing", Some(adh)) => {
            let floor = (adh - dec!(5)).max(Decimal::ZERO);
            Some(PredictionDraft {
                statement: format!(
                    "L'aderenza al piano resterà sopra il {}% per i prossimi 7 giorni",
                    fmt_num(floor, 0)
                ),
                confidence: dec!(0.7),
                check_by: today + Duration::days(7),
            })
        }
        _ => None,
    };
    (ReportDraft { kind: kind.into(), title, period_start: start, period_end: end, body }, prediction)
}

/// A "Cosa fare" row of a report body (`AgentReportAction` in OpenAPI): text, icon, tone and an optional link.
pub fn report_action(text: &str, icon: &str, tone: &str, link: Option<(&str, &str)>) -> Value {
    let mut row = json!({ "text": text, "icon": icon, "tone": tone });
    if let Some((label, link)) = link {
        row["action"] = json!({ "label": label, "link": link });
    }
    row
}

/// A news row of a report body (`AgentReportNews` in OpenAPI): the pill under the title says the impact.
pub fn report_news(n: &NewsItem) -> Value {
    let impact = match n.level.as_str() {
        "high" => "Impatto alto",
        "medium" => "Impatto medio",
        _ => "Impatto basso",
    };
    let (icon, tone) = match (n.direction.as_str(), n.level.as_str()) {
        ("negative", "high") => ("trending_down", "error"),
        ("negative", _) => ("trending_down", "warning"),
        ("positive", _) => ("trending_up", "success"),
        _ => ("article", "secondary"),
    };
    let meta = if n.instruments.is_empty() {
        n.publisher.clone()
    } else {
        format!("{} · {}", n.publisher, n.instruments.join(", "))
    };
    json!({
        "title": n.title,
        "meta": meta,
        "icon": icon,
        "tone": tone,
        "impact": impact,
        "impactTone": tone,
        "url": n.url,
        "publisher": n.publisher,
        "level": n.level,
        "direction": n.direction,
    })
}

fn month_name(m: u32) -> &'static str {
    const NAMES: [&str; 12] = [
        "gennaio",
        "febbraio",
        "marzo",
        "aprile",
        "maggio",
        "giugno",
        "luglio",
        "agosto",
        "settembre",
        "ottobre",
        "novembre",
        "dicembre",
    ];
    NAMES[(m.clamp(1, 12) - 1) as usize]
}

// ---------- chat ----------

fn mock_reply(req: &ChatRequest) -> ChatReply {
    let text = req.message.to_lowercase();
    let ctx = &req.ctx;
    let reply = |content: String, rich: Option<Value>| ChatReply {
        content,
        rich,
        suggestion: None,
        cost_eur: CHAT_COST,
        calls: 1,
    };

    if ["compra", "vendi", "ordine", "bonifico", "trasferisci", "esegui"].iter().any(|k| text.contains(k)) {
        return reply(
            "Non posso muovere denaro né fare ordini: posso solo prepararti una proposta da approvare. \
             Quando hai fatto l'operazione, registrala nell'app."
                .into(),
            Some(json!({ "kind": "text", "text": "L'agente non può muovere denaro." })),
        );
    }
    let Some(p) = &ctx.portfolio else {
        return reply(
            "Non ho accesso a nessun conto su cui puoi usare l'agente, quindi posso parlarti solo in generale.".into(),
            None,
        );
    };

    // Spending: answered from the month's budget, before "mese" sends the question to the portfolio summary.
    if is_spending_question(&text) {
        let content = match &ctx.budget {
            Some(b) => spending_text(b),
            None => format!(
                "Non vedi gli importi di «{}», quindi non posso dirti quanto hai speso questo mese.",
                p.account_name
            ),
        };
        return reply(content.clone(), Some(json!({ "kind": "text", "text": content })));
    }
    if ["scend", "croll", "calo", "perd", "dimezz"].iter().any(|k| text.contains(k)) {
        let pct = parse_percent(&text).unwrap_or(dec!(10)).min(dec!(100));
        return impact_reply(p, &text, pct, reply);
    }
    if ["investire", "dove li metto", "versare", "verso", "investo"].iter().any(|k| text.contains(k)) {
        if let Some(amount) = parse_amount(&text).filter(|a| *a > Decimal::ZERO) {
            return allocation_reply(p, amount, reply);
        }
    }
    if text.contains("espost") || text.contains("rischi") {
        let top = p.categories.iter().max_by_key(|c| c.weight_pct);
        let mut content = match top {
            Some(c) => {
                format!("La categoria più pesante è {} con il {}% del conto.", c.label, fmt_num(c.weight_pct, 1))
            }
            None => "Il conto non ha ancora posizioni.".into(),
        };
        let off: Vec<String> = p
            .categories
            .iter()
            .filter(|c| c.off_target)
            .map(|c| format!("{} {}", c.label, fmt_pts(c.deviation_pts.unwrap_or_default())))
            .collect();
        if off.is_empty() {
            content.push_str(" Sei dentro le tolleranze del piano.");
        } else {
            content.push_str(&format!(" Fuori target: {}.", off.join(", ")));
        }
        return reply(content.clone(), Some(json!({ "kind": "text", "text": content })));
    }
    if text.contains("riassunto") || text.contains("mese") || text.contains("come va") {
        let mut content = if p.show_amounts {
            format!(
                "«{}» vale {} su {}.",
                p.account_name,
                fmt_eur(p.total),
                count(p.holdings.len(), "posizione", "posizioni")
            )
        } else {
            format!("«{}» ha {}.", p.account_name, count(p.holdings.len(), "posizione", "posizioni"))
        };
        match p.adherence_pct {
            Some(a) => content.push_str(&format!(" Aderenza al piano {}%.", fmt_adherence(a))),
            None => content.push_str(" Non c'è un piano attivo."),
        }
        return reply(content.clone(), Some(json!({ "kind": "text", "text": content })));
    }
    if text.starts_with("ciao") || text.starts_with("buongiorno") {
        return reply(
            format!("Ciao {}! Chiedimi del tuo portafoglio, del piano o di uno scenario.", ctx.person_name),
            None,
        );
    }
    reply(
        "Posso dirti quanto sei esposto, riassumere il mese, simulare un calo (\"e se Bitcoin scende del 30%?\") \
         o suggerirti dove mettere un versamento (\"ho 500 € da investire\")."
            .into(),
        None,
    )
}

/// "Quanto ho speso?", "come va il budget", "le mie spese di questo mese"… Words are matched by their start, so
/// "sospeso" (a paused item) is not spending.
pub(super) fn is_spending_question(text: &str) -> bool {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| ["spes", "spend", "budget", "uscit"].iter().any(|k| w.starts_with(k)))
}

/// This month's spending against the variable budget and the categories that weigh most, with the numbers of
/// `GET /budget/{month}` (`totalSpent`, `variableBudget`, `remainingBudget`, `spentPct`, `categories[].spent`).
pub(super) fn spending_text(b: &BudgetSnapshot) -> String {
    let month = month_name(b.month.month());
    let days_left = b.days_in_month.saturating_sub(b.days_passed);
    if b.total_spent.is_zero() {
        return if b.variable_budget.is_zero() {
            format!("A {month} non hai ancora registrato spese e non hai fissato un budget per le spese variabili.")
        } else {
            format!(
                "A {month} non hai ancora registrato spese: il budget di {} è tutto da usare.",
                fmt_eur(b.variable_budget)
            )
        };
    }
    let mut text = if b.variable_budget.is_zero() {
        format!("A {month} hai speso {}; non hai fissato un budget per le spese variabili.", fmt_eur(b.total_spent))
    } else if b.over_budget {
        format!(
            "A {month} hai speso {} su un budget di {}: l'hai superato di {}.",
            fmt_eur(b.total_spent),
            fmt_eur(b.variable_budget),
            fmt_eur(b.total_spent - b.variable_budget)
        )
    } else {
        let left = if days_left > 0 {
            format!(", restano {} per {}", fmt_eur(b.remaining_budget), count(days_left as usize, "giorno", "giorni"))
        } else {
            format!(", ne restano {}", fmt_eur(b.remaining_budget))
        };
        format!(
            "A {month} hai speso {} su un budget di {} ({}%){left}.",
            fmt_eur(b.total_spent),
            fmt_eur(b.variable_budget),
            fmt_num(b.spent_pct, 0)
        )
    };
    let top: Vec<String> = b
        .categories
        .iter()
        .take(3)
        .map(|c| {
            let of_cap = if c.cap.is_zero() {
                String::new()
            } else if c.status == "over" {
                format!(", oltre il tetto di {}", fmt_eur(c.cap))
            } else {
                format!(", {}% del tetto", fmt_num(c.used_pct, 0))
            };
            format!("{} {}{of_cap}", c.label, fmt_eur(c.spent))
        })
        .collect();
    match top.len() {
        0 => {}
        1 => text.push_str(&format!(" La voce principale: {}.", top[0])),
        _ => text.push_str(&format!(" Le voci principali: {}.", top.join("; "))),
    }
    if !b.uncategorized_spent.is_zero() {
        text.push_str(&format!(" Senza categoria: {}.", fmt_eur(b.uncategorized_spent)));
    }
    text
}

fn impact_reply(
    p: &PortfolioSnapshot,
    text: &str,
    pct: Decimal,
    reply: impl Fn(String, Option<Value>) -> ChatReply,
) -> ChatReply {
    let matches_word = |s: &str| {
        let s = s.to_lowercase();
        s.split_whitespace().any(|w| w.len() > 2 && text.contains(w))
    };
    let held: Vec<&HoldingSnapshot> =
        p.holdings.iter().filter(|h| matches_word(&h.name) || h.ticker.as_deref().is_some_and(&matches_word)).collect();
    let (subject, exposure) = if !held.is_empty() {
        (held.iter().map(|h| h.name.as_str()).collect::<Vec<_>>().join(", "), held.iter().map(|h| h.value).sum())
    } else if let Some(c) = p.categories.iter().find(|c| matches_word(&c.label) || text.contains(&c.key)) {
        (c.label.clone(), c.value)
    } else {
        ("il portafoglio".to_owned(), p.total)
    };
    let impact = money(-(exposure * pct / dec!(100)));
    let share = if p.total.is_zero() { Decimal::ZERO } else { impact.abs() / p.total * dec!(100) };
    let share_label = format!("{}% del portafoglio", fmt_num(share, 1));
    let content = if p.show_amounts {
        format!("Se {subject} scende del {}%, perdi circa {} ({share_label}).", fmt_num(pct, 0), fmt_eur(impact.abs()))
    } else {
        format!("Se {subject} scende del {}%, il conto perde circa il {share_label}.", fmt_num(pct, 0))
    };
    let text_note = "Il calcolo usa i valori attuali delle posizioni; obiettivi e liquidità non vengono toccati.";
    reply(
        content,
        Some(json!({
            "kind": "impact",
            "amount": if p.show_amounts { Some(impact) } else { None },
            "share": share_label,
            "text": text_note,
        })),
    )
}

fn allocation_reply(
    p: &PortfolioSnapshot,
    amount: Decimal,
    reply: impl Fn(String, Option<Value>) -> ChatReply,
) -> ChatReply {
    let Some(before) = p.adherence_pct else {
        return reply(
            "Senza un piano attivo non ho target su cui distribuire il versamento: crea o attiva un piano prima."
                .into(),
            None,
        );
    };
    let split = split_contribution(&p.categories, amount);
    let after = adherence_after(&p.categories, &split);
    let rows: Vec<Value> = p
        .categories
        .iter()
        .zip(&split)
        .filter(|(_, a)| !a.is_zero())
        .map(|(c, a)| json!({ "name": c.label, "key": c.key, "amount": a }))
        .collect();
    let content = format!(
        "Per avvicinarti al piano senza vendere, dividi {} così: {}.",
        fmt_eur(amount),
        p.categories
            .iter()
            .zip(&split)
            .filter(|(_, a)| !a.is_zero())
            .map(|(c, a)| format!("{} {}", c.label, fmt_eur(*a)))
            .collect::<Vec<_>>()
            .join(", ")
    );
    reply(
        content,
        Some(json!({
            "kind": "allocation",
            "intro": "Per tornare in linea senza vendere nulla:",
            "rows": rows,
            "score": format!("Aderenza {} → {}", fmt_adherence(before), fmt_adherence(after)),
            "context": format!("{} · target del piano attivo", count(p.holdings.len(), "posizione", "posizioni")),
        })),
    )
}

/// Split a contribution across categories without selling. This is the "Ribilancia" preview in `contributions`
/// mode (`domain::rebalance`, water-filling towards the targets), so the chat, the rebalance screen and the
/// agent's proposals give the same split for the same amount. Amounts are in cents and sum exactly to `amount`.
pub fn split_contribution(categories: &[CategorySnapshot], amount: Decimal) -> Vec<Decimal> {
    let inputs: Vec<rebalance::CategoryInput> = categories
        .iter()
        .map(|c| rebalance::CategoryInput {
            id: Uuid::nil(),
            current: c.value,
            target_pct: c.target_pct.unwrap_or_default(),
        })
        .collect();
    rebalance::compute(&inputs, amount, rebalance::Mode::Contributions).categories.iter().map(|c| c.delta).collect()
}

/// Plan adherence after adding `extra` to each category, as `valuation::adherence_pct`.
pub fn adherence_after(categories: &[CategorySnapshot], extra: &[Decimal]) -> Decimal {
    let values: Vec<(Decimal, Decimal)> =
        categories.iter().zip(extra).map(|(c, e)| (c.value + e, c.target_pct.unwrap_or_default())).collect();
    if values.iter().all(|(v, _)| v.is_zero()) {
        return Decimal::ZERO;
    }
    valuation::adherence_pct(&values)
}

// ---------- parsing and Italian formatting ----------

/// Numbers in Italian text: `1.000`, `1.000,50`, `500`, `12,5`. Returns each number with whether a `%` follows.
pub(super) fn numbers(text: &str) -> Vec<(Decimal, bool)> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len()
            && (chars[i].is_ascii_digit()
                || ((chars[i] == '.' || chars[i] == ',') && chars.get(i + 1).is_some_and(|c| c.is_ascii_digit())))
        {
            i += 1;
        }
        let raw: String = chars[start..i].iter().collect();
        let normalized = raw.replace('.', "").replace(',', ".");
        let is_pct = chars[i..].iter().find(|c| !c.is_whitespace()) == Some(&'%');
        if let Ok(v) = normalized.parse::<Decimal>() {
            out.push((v, is_pct));
        }
    }
    out
}

pub fn parse_percent(text: &str) -> Option<Decimal> {
    numbers(text).into_iter().find(|(_, pct)| *pct).map(|(v, _)| v)
}

pub fn parse_amount(text: &str) -> Option<Decimal> {
    numbers(text).into_iter().find(|(_, pct)| !*pct).map(|(v, _)| v)
}

pub(super) fn money(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
}

/// `1234.5` with 1 decimal → `1.234,5`.
pub fn fmt_num(v: Decimal, dp: u32) -> String {
    let v = v.round_dp_with_strategy(dp, RoundingStrategy::MidpointAwayFromZero);
    let negative = v.is_sign_negative() && !v.is_zero();
    let s = format!("{:.*}", dp as usize, v.abs());
    let (int, frac) = s.split_once('.').map_or((s.as_str(), ""), |(i, f)| (i, f));
    let mut grouped = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    let sign = if negative { "−" } else { "" };
    if frac.is_empty() { format!("{sign}{grouped}") } else { format!("{sign}{grouped},{frac}") }
}

/// Plan adherence as the app shows it: one decimal, dropped when zero (`93,5`, `94`). Same rounding as
/// `Allocation.adherencePct`, so text and numbers never disagree.
pub fn fmt_adherence(v: Decimal) -> String {
    let v = crate::domain::valuation::pct(v);
    fmt_num(v, if v.fract().is_zero() { 0 } else { 1 })
}

/// `€ 1.234,56`, or `€ 1.234` for whole amounts.
pub fn fmt_eur(v: Decimal) -> String {
    let v = money(v);
    let dp = if v.fract().is_zero() { 0 } else { 2 };
    format!("€ {}", fmt_num(v, dp))
}

fn fmt_signed(v: Decimal, dp: u32) -> String {
    if v > Decimal::ZERO { format!("+{}", fmt_num(v, dp)) } else { fmt_num(v, dp) }
}

fn fmt_pts(v: Decimal) -> String {
    format!("{} pt", fmt_signed(v, 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cat(key: &str, value: Decimal, target: Decimal) -> CategorySnapshot {
        CategorySnapshot {
            key: key.into(),
            label: key.into(),
            role: "other".into(),
            value,
            weight_pct: Decimal::ZERO,
            target_pct: Some(target),
            deviation_pts: None,
            off_target: false,
        }
    }

    #[test]
    fn parses_italian_numbers() {
        assert_eq!(parse_amount("Ho 1.000 € da investire"), Some(dec!(1000)));
        assert_eq!(parse_amount("ho 1.250,50€"), Some(dec!(1250.50)));
        assert_eq!(parse_percent("e se bitcoin scende del 50%?"), Some(dec!(50)));
        assert_eq!(parse_percent("cala del 12,5 %"), Some(dec!(12.5)));
        assert_eq!(parse_amount("scende del 50%"), None);
        assert_eq!(parse_amount("nessun numero."), None);
    }

    #[test]
    fn formats_in_italian() {
        assert_eq!(fmt_eur(dec!(1234.5)), "€ 1.234,50");
        assert_eq!(fmt_eur(dec!(1000)), "€ 1.000");
        assert_eq!(fmt_num(dec!(-2.25), 1), "−2,3");
        assert_eq!(fmt_num(dec!(1234567), 0), "1.234.567");
        assert_eq!(fmt_pts(dec!(3.1)), "+3,1 pt");
    }

    #[test]
    fn contribution_fills_gaps_and_sums_exactly() {
        // 10k: etf 5.500 (target 60), cash 3.500 (30), crypto 1.000 (10); +1.000 → total 11k.
        let cats =
            [cat("etf", dec!(5500), dec!(60)), cat("cash", dec!(3500), dec!(30)), cat("crypto", dec!(1000), dec!(10))];
        let split = split_contribution(&cats, dec!(1000));
        // Same as the rebalance preview (water-filling): etf and crypto rise to the same level 10.714,29, so they
        // end at 60% and 10% of it; cash is already over its share and gets nothing.
        assert_eq!(split, vec![dec!(928.57), dec!(0), dec!(71.43)]);
        let preview = rebalance::compute(
            &cats
                .iter()
                .map(|c| rebalance::CategoryInput {
                    id: Uuid::nil(),
                    current: c.value,
                    target_pct: c.target_pct.unwrap(),
                })
                .collect::<Vec<_>>(),
            dec!(1000),
            rebalance::Mode::Contributions,
        );
        assert_eq!(split, preview.categories.iter().map(|c| c.delta).collect::<Vec<_>>());
        assert_eq!(split.iter().copied().sum::<Decimal>(), dec!(1000));
        let before = adherence_after(&cats, &[Decimal::ZERO; 3]);
        let after = adherence_after(&cats, &split);
        assert_eq!(before, dec!(90));
        assert!(after > before);
        assert_eq!(after, preview.adherence_after);
    }

    #[test]
    fn spending_questions_are_told_apart() {
        assert!(is_spending_question("Quanto ho speso questo mese?"));
        assert!(is_spending_question("come va il budget"));
        assert!(is_spending_question("Le mie spese di dicembre"));
        assert!(!is_spending_question("Perché Bitcoin è sospeso?"));
        assert!(!is_spending_question("Come va il mese?"));
    }

    #[test]
    fn spending_text_reads_the_budget() {
        let cat = |label: &str, spent, cap, used_pct, status: &str| BudgetCategorySnapshot {
            label: label.into(),
            spent,
            cap,
            used_pct,
            status: status.into(),
        };
        let mut b = BudgetSnapshot {
            month: NaiveDate::from_ymd_opt(2026, 12, 1).unwrap(),
            variable_budget: dec!(1000),
            total_spent: dec!(512),
            remaining_budget: dec!(488),
            spent_pct: dec!(51.2),
            over_budget: false,
            days_in_month: 31,
            days_passed: 7,
            categories: vec![
                cat("Cibo", dec!(312), dec!(400), dec!(78), "warning"),
                cat("Svago", dec!(150), dec!(100), dec!(150), "over"),
            ],
            uncategorized_spent: dec!(50),
        };
        assert_eq!(
            spending_text(&b),
            "A dicembre hai speso € 512 su un budget di € 1.000 (51%), restano € 488 per 24 giorni. \
             Le voci principali: Cibo € 312, 78% del tetto; Svago € 150, oltre il tetto di € 100. \
             Senza categoria: € 50."
        );
        b.total_spent = dec!(1200);
        b.over_budget = true;
        b.categories.truncate(1);
        b.uncategorized_spent = Decimal::ZERO;
        assert_eq!(
            spending_text(&b),
            "A dicembre hai speso € 1.200 su un budget di € 1.000: l'hai superato di € 200. \
             La voce principale: Cibo € 312, 78% del tetto."
        );
        b.total_spent = Decimal::ZERO;
        assert!(spending_text(&b).contains("non hai ancora registrato spese"));
    }

    #[test]
    fn mock_reply_refuses_to_move_money() {
        let ctx = EngineContext {
            now: Utc::now(),
            today: Utc::now().date_naive(),
            tz: chrono_tz::Europe::Rome,
            person_name: "Mario".into(),
            person_role: "titolare".into(),
            people: vec![],
            autonomy: Autonomy::Propose,
            portfolio: None,
            budget: None,
            memory: vec![],
            news: vec![],
        };
        let r = mock_reply(&ChatRequest { message: "Compra 100 € di bitcoin".into(), history: vec![], ctx });
        assert!(r.content.contains("Non posso muovere denaro"));
    }

    #[test]
    fn engine_selection_follows_provider_config_and_privacy_mode() {
        let mut config = Config::for_tests("postgres://unused");
        let label = |c: &Config, m: &str| select(c, PrivacyMode::parse(m)).model_label();
        let id = |c: &Config, m: &str| select(c, PrivacyMode::parse(m)).model_id();
        assert_eq!(label(&config, "cloud_full"), "mock deterministico");
        assert_eq!(id(&config, "cloud_full"), "mock");

        config.ai_provider = "openai".into();
        // No URL or model: the mock, whatever the mode.
        assert_eq!(label(&config, "cloud_full"), "mock deterministico");

        // No key is fine (local servers).
        config.ai_api_url = Some("http://localhost:11434/v1".into());
        config.ai_model = Some("gpt-4o-mini".into());
        assert_eq!(label(&config, "cloud_full"), "gpt-4o-mini · cloud completo");
        assert_eq!(id(&config, "cloud_full"), "gpt-4o-mini");
        assert_eq!(id(&config, "on_device"), "mock");
        assert_eq!(label(&config, "cloud_anonymized"), "gpt-4o-mini · cloud anonimizzato");
        // Unknown modes are treated as anonymized, on_device never reaches the cloud.
        assert_eq!(label(&config, "something"), "gpt-4o-mini · cloud anonimizzato");
        assert_eq!(label(&config, "on_device"), "mock deterministico");

        config.ai_provider = "mock".into();
        assert_eq!(label(&config, "cloud_full"), "mock deterministico");
    }
}
