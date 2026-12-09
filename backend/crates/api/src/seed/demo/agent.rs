//! Agent (7.1–7.13): settings, automations, wakes, runs, news, reports, predictions, memory, suggestions, chat,
//! notifications, AI usage, plus the audit trail of the main changes.
//!
//! Decisions where the mockups disagree:
//! - The agent mockups are dated "venerdì 5 dicembre" (a 2025 calendar); the demo's today is Sunday 6 December 2026,
//!   so today's runs are the 07:00 morning report, the 09:00 weekly briefing n° 48 (30 Nov – 6 Dec) and the 10:14
//!   Bitcoin alert; the ECB decision moves to its real slot (Thursday 17 December).
//! - Prices in reports use the catalog quotes (BTC ≈ 91.500 €, not 10.850 €) and every portfolio figure in a report
//!   body is computed from the seeded ledgers (weekly waterfall, daily change, impact of a BTC −50%).
//! - AI spend: 0,42 € is December to date and 2,60 € is November (7.1 vs 7.3 showed both as "this month").
//! - Quiet hours 23:00–07:00 and 8 wakes per day follow the alarms screen (7.10).
//! - The crypto pause proposed in Home/2.2/briefing is recorded as an applied suggestion for Bitcoin (the December
//!   run shows Bitcoin "paused"; the weekly report lists the pause as applied). The December briefing's crypto card
//!   points (`suggestionId`) at an open follow-up from the 10:14 Bitcoin run, extending the pause to February, so
//!   the demo briefing has an actionable card.
//! - Automations use the canonical rule shapes of `routes::agent::rules` (see [`automation_specs`]); run steps are
//!   numbered from 1 like the executor's.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, FixedOffset, NaiveDate, NaiveTime};
use entity::{
    agent_run_sources, agent_run_steps, agent_runs, agent_settings, ai_usage, article_impacts, articles, audit_events,
    automations, chat_messages, chat_threads, memory_entries, notifications, predictions, reports, suggestions, wakes,
};
use rust_decimal::{Decimal, RoundingStrategy, dec};
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

use super::Ctx;
use crate::{
    domain::{
        performance::{self, ValuePoint},
        rebalance, valuation,
    },
    routes::agent::{engine::fmt_adherence, rules},
    seed::{TODAY, at, date},
};

pub async fn insert(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let numbers = Numbers::compute(ctx);
    settings(db, ctx).await?;
    let automations = automations(db, ctx).await?;
    let wakes = wakes(db, ctx, &automations).await?;
    articles(db, ctx).await?;
    let runs = runs(db, ctx, &wakes, &numbers).await?;
    let suggestions = suggestions(db, ctx, &runs, &numbers).await?;
    let reports = reports(db, ctx, &runs, &numbers, &suggestions).await?;
    predictions(db, ctx, &reports).await?;
    memory(db, ctx).await?;
    chat(db, ctx, &numbers).await?;
    notifications(db, ctx).await?;
    usage(db, ctx).await?;
    audit(db, ctx).await?;
    Ok(())
}

// ---------------------------------------------------------------- figures computed from the ledgers

struct Numbers {
    total: Decimal,
    by_category: BTreeMap<&'static str, Decimal>,
    week_start: Decimal,
    week_contributions: Decimal,
    week_market: BTreeMap<&'static str, Decimal>,
    btc_value: Decimal,
}

/// Market return of the personal account from the close of `from` to the close of `to`, with the app's one
/// definition (`performance::between(..).return_pct`, new money left out), as the engine's morning report reads it.
fn return_pct(ctx: &Ctx<'_>, from: NaiveDate, to: NaiveDate) -> Decimal {
    let point = |day| {
        let (total_value, net_contributions, _) = ctx.totals_on("personale", day);
        ValuePoint { day, total_value, net_contributions }
    };
    performance::between(point(from), point(to)).return_pct
}

/// `yesterdayPct` and `weekPct` of a morning report written on `day`: since the previous day's close and since the
/// previous Sunday's close (`portfolio::day_and_week_returns`).
fn morning_returns(ctx: &Ctx<'_>, day: NaiveDate) -> (Decimal, Decimal) {
    let yesterday = day.pred_opt().unwrap_or(day);
    (return_pct(ctx, yesterday, day), return_pct(ctx, performance::previous_week_end(day), day))
}

impl Numbers {
    fn compute(ctx: &Ctx<'_>) -> Self {
        let week_start_day = performance::previous_week_end(TODAY);
        let (total, _, by_category) = ctx.totals_on("personale", TODAY);
        let (week_start, _, _) = ctx.totals_on("personale", week_start_day);
        let mut week_contributions = Decimal::ZERO;
        let mut week_market: BTreeMap<&'static str, Decimal> = BTreeMap::new();
        for (account, category, ledger) in ctx.ledgers.values() {
            if *account != "personale" {
                continue;
            }
            let prices = &ctx.catalog.prices;
            let contributed = ledger.contributed_on(TODAY) - ledger.contributed_on(week_start_day);
            let moved = ledger.value_on(TODAY, prices) - ledger.value_on(week_start_day, prices);
            week_contributions += contributed;
            *week_market.entry(*category).or_default() += moved - contributed;
        }
        let btc_value =
            ctx.ledgers.get("btc").map_or(Decimal::ZERO, |(_, _, l)| l.value_on(TODAY, &ctx.catalog.prices));
        Self { total, by_category, week_start, week_contributions, week_market, btc_value }
    }

    fn week_gain(&self) -> Decimal {
        self.total - self.week_start
    }

    fn market(&self, category: &str) -> Decimal {
        self.week_market.get(category).copied().unwrap_or_default()
    }

    fn weight(&self, category: &str) -> Decimal {
        pct1(self.by_category.get(category).copied().unwrap_or_default() / self.total * Decimal::ONE_HUNDRED)
    }

    /// (value, target) per category of the personal account's active plan.
    fn against_targets(&self) -> Vec<(&'static str, Decimal, Decimal)> {
        PERSONAL_TARGETS.iter().map(|(k, t)| (*k, self.by_category.get(k).copied().unwrap_or_default(), *t)).collect()
    }

    /// Plan adherence with the app's one definition (`valuation::adherence_pct`).
    fn adherence(&self) -> Decimal {
        let values: Vec<(Decimal, Decimal)> = self.against_targets().iter().map(|(_, v, t)| (*v, *t)).collect();
        valuation::adherence_pct(&values)
    }
}

/// Targets of the personal account's active plan (v3), as seeded in `plans.rs`.
const PERSONAL_TARGETS: [(&str, Decimal); 5] = [
    ("liquidita", dec!(38)),
    ("etf-core", dec!(44)),
    ("tematici", dec!(12)),
    ("crypto", dec!(4)),
    ("trading", dec!(2)),
];

fn pct1(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(1, RoundingStrategy::MidpointAwayFromZero)
}

fn pct2(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
}

/// Italian money format: `1.312,40 €` style without the symbol, integer when whole.
fn it(v: Decimal) -> String {
    let rounded = v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero);
    let negative = rounded.is_sign_negative() && !rounded.is_zero();
    let abs = rounded.abs();
    let int = abs.trunc().to_string();
    let mut grouped = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    let cents = ((abs - abs.trunc()) * Decimal::ONE_HUNDRED).round();
    let body = if cents.is_zero() { grouped } else { format!("{grouped},{cents:0>2}") };
    if negative { format!("−{body}") } else { body }
}

/// Italian percentage with one decimal: `6,3`.
fn pct(v: Decimal) -> String {
    format!("{:.1}", pct1(v)).replace('.', ",")
}

fn signed(v: Decimal) -> String {
    if v >= Decimal::ZERO { format!("+{}", it(v)) } else { it(v) }
}

fn ts(day: NaiveDate, h: u32, m: u32) -> DateTime<FixedOffset> {
    at(day, h, m)
}

// ---------------------------------------------------------------- settings, automations, wakes

async fn settings(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    agent_settings::ActiveModel {
        household_id: Set(ctx.household),
        monthly_budget_eur: Set(dec!(3)),
        max_wakes_per_day: Set(8),
        quiet_from: Set(NaiveTime::from_hms_opt(23, 0, 0).unwrap_or_default()),
        quiet_to: Set(NaiveTime::from_hms_opt(7, 0, 0).unwrap_or_default()),
        autonomy: Set("propose".into()),
        paused_until: Set(None),
        updated_at: Set(ts(date(2026, 10, 12), 21, 0)),
        ..Default::default()
    }
    .insert(db)
    .await?;
    Ok(())
}

/// One seeded automation: key, name, prompt, trigger, action, notify, enabled, last run.
type AutomationSpec =
    (&'static str, &'static str, &'static str, Value, Value, Value, bool, Option<DateTime<FixedOffset>>);

/// The demo automations in the canonical rule shapes (`routes::agent::rules`, the same `POST
/// /agent/automations/parse` produces), so they have a summary and can be edited. Rules without a canonical
/// equivalent keep their meaning in the prompt: the news scan is a news trigger on the portfolio, the "±5%" alarm
/// watches Bitcoin (the asset it fired on), the stale-data reminder is a daily 07:00 check that notifies.
fn automation_specs(btc: Uuid, etfs: [Uuid; 5]) -> [AutomationSpec; 7] {
    [
        (
            "morning",
            "Report del mattino",
            "Ogni mattina riassumi in 5 righe cosa è successo ai miei asset.",
            json!({"type": "schedule", "time": "07:00"}),
            json!({"type": "report", "kind": "morning", "maxLines": 5}),
            json!({"channel": "push", "quietHoursFallback": "morning_report"}),
            true,
            Some(ts(TODAY, 7, 0)),
        ),
        (
            "weekly",
            "Briefing settimanale",
            "La domenica scrivi il briefing della settimana con le previsioni verificate.",
            json!({"type": "schedule", "time": "09:00", "days": ["sun"]}),
            json!({"type": "report", "kind": "weekly"}),
            json!({"channel": "push", "quietHoursFallback": "morning_report"}),
            true,
            Some(ts(TODAY, 9, 0)),
        ),
        (
            "news",
            "Notizie sui miei asset",
            "Leggi le notizie sui miei asset e avvisami solo se sono rilevanti.",
            json!({"type": "news", "minImpact": "medium"}),
            json!({"type": "notify"}),
            json!({"channel": "push", "quietHoursFallback": "morning_report"}),
            true,
            Some(ts(date(2026, 12, 5), 18, 30)),
        ),
        (
            "volatility",
            "Allarme volatilità",
            "Se un mio asset si muove oltre il 5%, capisci perché e dimmi se cambia qualcosa.",
            json!({"type": "price", "instrumentId": btc, "condition": "move", "value": 5.0, "windowHours": 4}),
            json!({"type": "notify"}),
            json!({"channel": "push", "quietHoursFallback": "morning_report"}),
            true,
            Some(ts(TODAY, 10, 14)),
        ),
        (
            "reminder",
            "Promemoria aggiornamento",
            "Ricordami di aggiornare i dati quando una piattaforma è ferma da 30 giorni.",
            json!({"type": "schedule", "time": "07:00"}),
            json!({"type": "notify", "maxLines": 1}),
            json!({"channel": "push", "maxLines": 1, "quietHoursFallback": "morning_report"}),
            true,
            Some(ts(TODAY, 7, 0)),
        ),
        (
            "opportunities",
            "Cerca opportunità",
            "Ogni lunedì cerca ETF più economici di quelli che ho.",
            json!({"type": "schedule", "time": "08:00", "days": ["mon"]}),
            json!({"type": "report", "kind": "special"}),
            json!({"channel": "report_only", "quietHoursFallback": "morning_report"}),
            false,
            None,
        ),
        (
            "etf-news",
            "Notizie importanti sugli ETF",
            "Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3 righe se cambia qualcosa per il mio piano.",
            json!({"type": "news", "minImpact": "medium", "instrumentIds": etfs}),
            json!({"type": "notify", "maxLines": 3}),
            json!({"channel": "push", "maxLines": 3, "quietHoursFallback": "morning_report"}),
            true,
            Some(ts(date(2026, 12, 4), 11, 20)),
        ),
    ]
}

async fn automations(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<HashMap<&'static str, Uuid>> {
    let personal = ctx.account("personale")?;
    let papa = ctx.person("papa")?;
    let etf = |t: &str| ctx.catalog.instrument(t);
    let etfs = [etf("VWCE")?, etf("ISPY")?, etf("GRID")?, etf("SMH")?, etf("UFO")?];
    let mut ids = HashMap::new();
    for (key, name, prompt, trigger, action, notify, enabled, last_run) in
        automation_specs(ctx.catalog.instrument("BTC")?, etfs)
    {
        // Store the normalised form the API itself writes.
        let rule = rules::parse_rule(&trigger, &action, Some(&notify), true)
            .map_err(|e| anyhow::anyhow!("demo automation `{key}` is not a valid rule: {e:?}"))?;
        let row = automations::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            account_id: Set(Some(personal)),
            owner_person_id: Set(papa),
            name: Set(name.into()),
            prompt: Set(prompt.into()),
            trigger: Set(rule.trigger_json()),
            action: Set(rule.action_json()),
            notify: Set(rule.notify_json()),
            enabled: Set(enabled),
            last_run_at: Set(last_run),
            created_at: Set(ts(date(2026, 3, 2), 21, 0)),
        }
        .insert(db)
        .await?;
        ids.insert(key, row.id);
    }
    Ok(ids)
}

async fn wakes(
    db: &impl ConnectionTrait,
    ctx: &Ctx<'_>,
    automations: &HashMap<&'static str, Uuid>,
) -> anyhow::Result<HashMap<&'static str, Uuid>> {
    let d = |day: u32| date(2026, 12, day);
    let list: [(&str, Option<&str>, &str, &str, NaiveDate, u32, u32, &str); 12] = [
        ("m05", Some("morning"), "scheduled", "Report del mattino", d(5), 7, 0, "done"),
        ("n05", Some("news"), "scheduled", "Notizie sui miei asset", d(5), 18, 30, "done"),
        ("m06", Some("morning"), "scheduled", "Report del mattino", d(6), 7, 0, "done"),
        ("w06", Some("weekly"), "scheduled", "Briefing settimanale n° 48", d(6), 9, 0, "done"),
        ("btc", Some("volatility"), "market", "Bitcoin −5,2% in 4 ore", d(6), 10, 14, "done"),
        ("recheck", None, "autonomous", "Ricontrolla Bitcoin · se scende sotto 88.000 €", d(6), 16, 0, "pending"),
        ("n06", Some("news"), "scheduled", "Notizie sui miei asset", d(6), 18, 30, "pending"),
        ("m07", Some("morning"), "scheduled", "Report del mattino", d(7), 7, 0, "pending"),
        ("cpi", None, "autonomous", "CPI USA · inflazione di novembre", d(10), 14, 30, "pending"),
        ("w13", Some("weekly"), "scheduled", "Briefing settimanale n° 49", d(13), 9, 0, "pending"),
        ("bce", None, "autonomous", "Decisione BCE sui tassi", d(17), 14, 15, "pending"),
        ("tr", Some("reminder"), "scheduled", "Promemoria: aggiorna Trade Republic", d(7), 19, 0, "pending"),
    ];
    let mut ids = HashMap::new();
    for (key, automation, kind, label, day, h, m, status) in list {
        let row = wakes::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            automation_id: Set(automation.and_then(|a| automations.get(a).copied())),
            kind: Set(kind.into()),
            label: Set(label.into()),
            scheduled_at: Set(ts(day, h, m)),
            status: Set(status.into()),
            created_at: Set(ts(day.pred_opt().unwrap_or(day), 22, 0)),
            ..Default::default()
        }
        .insert(db)
        .await?;
        ids.insert(key, row.id);
    }
    Ok(ids)
}

// ---------------------------------------------------------------- news

async fn articles(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let list: [(&str, &str, &str, &str, NaiveDate, u32, u32, &[(&str, &str, &str)]); 6] = [
        (
            "semis",
            "Semiconduttori: nuovi limiti all'export verso la Cina",
            "Washington allarga le restrizioni sui chip avanzati. Il tuo ETF SMH ha circa il 22% dei ricavi esposti alla Cina.",
            "Reuters",
            TODAY,
            7,
            10,
            &[("SMH", "high", "negative"), ("NVDA", "medium", "negative")],
        ),
        (
            "btc-slide",
            "Bitcoin scende: i trader incassano i guadagni",
            "Prese di profitto dopo il massimo di novembre, nessuna notizia negativa specifica.",
            "Reuters",
            TODAY,
            8,
            5,
            &[("BTC", "medium", "negative")],
        ),
        (
            "liquidations",
            "Liquidazioni da 400 milioni sui futures crypto",
            "Le posizioni a leva chiuse in poche ore hanno amplificato il calo.",
            "CoinDesk",
            TODAY,
            7,
            40,
            &[("BTC", "low", "negative"), ("ETH", "low", "negative")],
        ),
        (
            "crypto-why",
            "Cripto, perché scendono oggi",
            "Il calo segue il rally di novembre: gli analisti parlano di consolidamento.",
            "Il Sole 24 Ore",
            TODAY,
            9,
            10,
            &[("BTC", "low", "neutral")],
        ),
        (
            "ecb",
            "BCE: il 17 dicembre l'ultima decisione dell'anno, atteso un taglio di 25 pb",
            "Un taglio ridurrebbe il rendimento dei conti deposito, tra cui il tuo Risparmio Revolut al 2,25%.",
            "Il Sole 24 Ore",
            date(2026, 12, 5),
            11,
            30,
            &[("XEON", "medium", "negative")],
        ),
        (
            "btc-etf",
            "Bitcoin ETF: afflussi per 6 miliardi a novembre",
            "Gli afflussi sostengono il prezzo; nessuna azione richiesta.",
            "CoinDesk",
            date(2026, 12, 5),
            15,
            45,
            &[("BTC", "low", "positive"), ("ABTC", "low", "positive")],
        ),
    ];
    for (key, title, summary, publisher, day, h, m, impacts) in list {
        // Articles are global (shared across households): reuse one already stored under the same url.
        let url = format!("https://news.demo.money-you.app/{day}/{key}");
        if articles::Entity::find().filter(articles::Column::Url.eq(url.as_str())).one(db).await?.is_none() {
            let row = articles::ActiveModel {
                id: Set(Uuid::now_v7()),
                title: Set(title.into()),
                summary: Set(summary.into()),
                url: Set(url),
                publisher: Set(publisher.into()),
                published_at: Set(ts(day, h, m)),
            }
            .insert(db)
            .await?;
            for (ticker, level, direction) in impacts {
                article_impacts::ActiveModel {
                    article_id: Set(row.id),
                    instrument_id: Set(ctx.catalog.instrument(ticker)?),
                    level: Set((*level).into()),
                    direction: Set((*direction).into()),
                }
                .insert(db)
                .await?;
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- runs

struct RunIds {
    morning: Uuid,
    weekly: Uuid,
    btc: Uuid,
}

async fn run(
    db: &impl ConnectionTrait,
    ctx: &Ctx<'_>,
    wake: Option<Uuid>,
    label: &str,
    start: DateTime<FixedOffset>,
    seconds: i64,
    cost: Decimal,
    conclusion: &str,
    steps: &[(&str, String, i32)],
    sources: &[(&str, &str, &str)],
) -> anyhow::Result<Uuid> {
    let row = agent_runs::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(ctx.household),
        wake_id: Set(wake),
        on_behalf_of: Set(Some(ctx.person("papa")?)),
        trigger_label: Set(label.into()),
        status: Set("succeeded".into()),
        started_at: Set(start),
        finished_at: Set(Some(start + chrono::Duration::seconds(seconds))),
        cost_eur: Set(cost),
        conclusion: Set(Some(conclusion.into())),
        ..Default::default()
    }
    .insert(db)
    .await?;
    // Positions are 1-based, as the run executor writes them.
    for (position, (title, detail, ms)) in (1..).zip(steps) {
        agent_run_steps::ActiveModel {
            id: Set(Uuid::now_v7()),
            run_id: Set(row.id),
            position: Set(position),
            title: Set((*title).into()),
            detail: Set(Some(detail.clone())),
            duration_ms: Set(*ms),
        }
        .insert(db)
        .await?;
    }
    for (title, url, publisher) in sources {
        agent_run_sources::ActiveModel {
            id: Set(Uuid::now_v7()),
            run_id: Set(row.id),
            title: Set((*title).into()),
            url: Set(Some((*url).into())),
            publisher: Set(Some((*publisher).into())),
        }
        .insert(db)
        .await?;
    }
    Ok(row.id)
}

async fn runs(
    db: &impl ConnectionTrait,
    ctx: &Ctx<'_>,
    wakes: &HashMap<&'static str, Uuid>,
    n: &Numbers,
) -> anyhow::Result<RunIds> {
    let w = |k: &str| wakes.get(k).copied();
    run(
        db,
        ctx,
        w("m05"),
        "Report del mattino",
        ts(date(2026, 12, 5), 7, 0),
        39,
        dec!(0.04),
        "Sabato tranquillo: nessun asset si è mosso abbastanza da cambiare il piano.",
        &[
            ("Ha letto i prezzi", "14 strumenti · 4 exchange".into(), 900),
            ("Ha scritto il report", "5 righe".into(), 6100),
        ],
        &[],
    )
    .await?;
    run(
        db,
        ctx,
        w("n05"),
        "Notizie sui miei asset",
        ts(date(2026, 12, 5), 18, 30),
        22,
        dec!(0.02),
        "2 notizie sui tuoi asset, nessuna ad alto impatto: finiscono nel report del mattino.",
        &[
            ("Ha cercato notizie", "142 articoli letti, 18 sui tuoi asset".into(), 8200),
            ("Ha classificato l'impatto", "2 di impatto medio".into(), 2100),
        ],
        &[(
            "BCE: il 17 dicembre l'ultima decisione dell'anno",
            "https://news.demo.money-you.app/2026-12-05/ecb",
            "Il Sole 24 Ore",
        )],
    )
    .await?;
    let morning = run(
        db,
        ctx,
        w("m06"),
        "Report del mattino",
        ts(TODAY, 7, 0),
        41,
        dec!(0.04),
        "Domenica tranquilla per gli ETF; occhio ai semiconduttori e al Bitcoin.",
        &[
            ("Ha letto i prezzi", format!("14 strumenti · BTC {} €", it(dec!(91500))), 800),
            ("Ha letto le notizie", "37 fonti, 2 rilevanti".into(), 21400),
            ("Ha calcolato l'aderenza", format!("{} su 100", fmt_adherence(n.adherence())), 300),
            ("Ha scritto il report", "5 righe, come preferisci".into(), 6900),
        ],
        &[(
            "Semiconduttori: nuovi limiti all'export verso la Cina",
            "https://news.demo.money-you.app/2026-12-06/semis",
            "Reuters",
        )],
    )
    .await?;
    let weekly = run(
        db,
        ctx,
        w("w06"),
        "Briefing settimanale n° 48",
        ts(TODAY, 9, 0),
        63,
        dec!(0.06),
        &format!(
            "Settimana chiusa a {} €: {} € versati, {} € dal mercato.",
            it(n.total),
            it(n.week_contributions),
            signed(n.week_gain() - n.week_contributions)
        ),
        &[
            ("Ha riletto i report della settimana", "7 report del mattino, 1 speciale".into(), 4200),
            ("Ha verificato le previsioni", "2 giuste, 1 sbagliata".into(), 2800),
            ("Ha calcolato la crescita", "versamenti e mercato separati".into(), 400),
            ("Ha scritto il briefing", "3 minuti di lettura".into(), 11800),
        ],
        &[],
    )
    .await?;
    let btc_now = dec!(91500);
    let btc_before = (btc_now / dec!(0.948)).round_dp(0);
    let crypto_left = n.by_category.get("crypto").copied().unwrap_or_default() - n.btc_value * dec!(0.052);
    let crypto_after = crypto_left / n.total * Decimal::ONE_HUNDRED;
    let btc = run(db, ctx, w("btc"), "Bitcoin −5,2% in 4 ore", ts(TODAY, 10, 14), 38, dec!(0.03),
        "Il calo segue le prese di profitto dopo il massimo di novembre, non c'è una notizia negativa specifica. Il tuo piano non richiede azioni: la crypto resta sopra target anche dopo il calo.",
        &[
            ("Ha letto i prezzi", format!("BTC {} € (era {} €) · ETH {} € · 4 exchange", it(btc_now), it(btc_before), it(dec!(3567))), 800),
            ("Ha cercato notizie", "“bitcoin crollo oggi” · 14 risultati, 3 tenuti".into(), 6100),
            ("Ha letto le fonti", "Reuters, CoinDesk, Il Sole 24 Ore".into(), 18400),
            ("Ha calcolato l'impatto", format!("−€ {} sul portafoglio · crypto ora {}%", it((n.btc_value * dec!(0.052)).round_dp(0)), pct(crypto_after)), 300),
            ("Ha deciso", "Niente panico: notifica + nota nel report".into(), 4200),
            ("Si è riprogrammato", "Ricontrolla alle 16:00 se scende sotto 88.000 €".into(), 100),
        ],
        &[
            ("Bitcoin scende: i trader incassano i guadagni", "https://news.demo.money-you.app/2026-12-06/btc-slide", "Reuters"),
            ("Liquidazioni da 400 milioni sui futures crypto", "https://news.demo.money-you.app/2026-12-06/liquidations", "CoinDesk"),
            ("Cripto, perché scendono oggi", "https://news.demo.money-you.app/2026-12-06/crypto-why", "Il Sole 24 Ore"),
        ]).await?;
    Ok(RunIds { morning, weekly, btc })
}

// ---------------------------------------------------------------- reports

struct ReportIds {
    weekly: Uuid,
    morning: Uuid,
    previous_weekly: Uuid,
}

async fn report(
    db: &impl ConnectionTrait,
    ctx: &Ctx<'_>,
    run: Option<Uuid>,
    kind: &str,
    number: i32,
    period: (NaiveDate, NaiveDate),
    title: &str,
    body: Value,
    created: DateTime<FixedOffset>,
    read: bool,
) -> anyhow::Result<Uuid> {
    Ok(reports::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(ctx.household),
        account_id: Set(Some(ctx.account("personale")?)),
        run_id: Set(run),
        kind: Set(kind.into()),
        number: Set(number),
        period_start: Set(Some(period.0)),
        period_end: Set(Some(period.1)),
        title: Set(title.into()),
        body: Set(body),
        read_at: Set(read.then(|| created + chrono::Duration::minutes(40))),
        created_at: Set(created),
    }
    .insert(db)
    .await?
    .id)
}

async fn reports(
    db: &impl ConnectionTrait,
    ctx: &Ctx<'_>,
    runs: &RunIds,
    n: &Numbers,
    suggestions: &SuggestionIds,
) -> anyhow::Result<ReportIds> {
    let adherence = n.adherence();
    let (yesterday_pct, week_pct) = morning_returns(ctx, TODAY);
    let morning_body = json!({
        "meta": "Scritto dall'agente · dom 6 dic, 07:00 · 41 s",
        "yesterdayPct": yesterday_pct,
        "weekPct": week_pct,
        "adherence": adherence,
        "summary": [
            "Borse chiuse nel weekend: gli ETF restano ai prezzi di venerdì.",
            format!("Bitcoin è a {} €.", it(dec!(91500))),
            "Nessun asset si è mosso abbastanza da cambiare il tuo piano."
        ],
        "news": [
            {"title": "Semiconduttori: nuovi limiti all'export verso la Cina", "meta": "Semiconduttori · 3% del piano",
             "icon": "memory", "tone": "warning", "impact": "Impatto medio", "impactTone": "warning"},
            {"title": "BCE: il 17 dicembre atteso un taglio di 25 pb", "meta": "Risparmio Revolut · tasso 2,25%",
             "icon": "account_balance", "tone": "secondary", "impact": "Da seguire", "impactTone": "secondary"},
            {"title": "Bitcoin ETF: afflussi per 6 miliardi a novembre", "meta": format!("Bitcoin · {}%", pct(n.weight("crypto"))),
             "icon": "currency_bitcoin", "tone": "success", "impact": "Positivo", "impactTone": "success"}
        ],
        "actions": [
            {"text": "Niente da vendere o comprare oggi", "icon": "check", "tone": "success"},
            {"text": "Se la BCE taglia, il conto Revolut potrebbe scendere al 2%: ti avviso io", "icon": "notifications_active", "tone": "secondary"},
            {"text": "Aggiorna Trade Republic: dati fermi da 34 giorni", "icon": "sync_problem", "tone": "warning",
             "action": {"label": "Aggiorna", "link": "/connections"}}
        ]
    });
    let morning = report(
        db,
        ctx,
        Some(runs.morning),
        "morning",
        340,
        (TODAY, TODAY),
        "Domenica tranquilla, occhio ai semiconduttori",
        morning_body,
        ts(TODAY, 7, 1),
        true,
    )
    .await?;
    let (saturday_pct, saturday_week_pct) = morning_returns(ctx, date(2026, 12, 5));
    report(
        db,
        ctx,
        None,
        "morning",
        339,
        (date(2026, 12, 5), date(2026, 12, 5)),
        "Sabato tranquillo, nessuna azione",
        json!({"meta": "Scritto dall'agente · sab 5 dic, 07:00 · 39 s", "adherence": adherence,
               "yesterdayPct": saturday_pct, "weekPct": saturday_week_pct,
               "summary": ["Mercati chiusi, crypto stabili.", "Nessuna azione sul piano."], "news": [], "actions": []}),
        ts(date(2026, 12, 5), 7, 1),
        true,
    )
    .await?;

    let market_total = n.week_gain() - n.week_contributions;
    let weekly_body = json!({
        "number": 48,
        "overline": "30 nov – 6 dic · 3 min di lettura",
        // Wording only: the amounts travel in their own fields, so the client formats (and masks) them.
        "title": "Una settimana quasi tutta merito tuo.",
        "subtitle": "Il versamento di dicembre pesa più del mercato: hai fatto la cosa giusta.",
        "weekChange": n.week_gain(),
        "weekContributions": n.week_contributions,
        "weekPct": morning_returns(ctx, TODAY).1,
        "predictions": [
            {"title": "La BCE lascia i tassi invariati a dicembre", "outcome": "In attesa · 17 dic", "tone": "secondary"},
            {"title": "BTC resta sopra 95.000 €", "outcome": format!("Sbagliata · ora {} €", it(dec!(91500))), "tone": "error"},
            {"title": "Pausa sugli acquisti di Bitcoin", "outcome": "Applicata", "tone": "secondary"}
        ],
        "growth": [
            {"label": "Inizio", "value": n.week_start, "total": true},
            {"label": "Versato", "value": n.week_contributions},
            {"label": "ETF", "value": n.market("etf-core") + n.market("tematici")},
            {"label": "Crypto", "value": n.market("crypto")},
            {"label": "Liquidità", "value": n.market("liquidita")},
            {"label": "Trading", "value": n.market("trading")},
            {"label": "Fine", "value": n.total, "total": true}
        ],
        "marketTotal": market_total,
        "scenarioTitle": "Se la BCE taglia il 17 dicembre",
        "scenarios": {
            "none": {"rows": [["Tasso conto deposito", "2,25%", "invariato"], ["Interessi all'anno", "€ 48", "invariato"], ["Giappone 2027", "luglio", "invariato"]],
                     "verdict": "Non serve spostare soldi."},
            "cut25": {"rows": [["Tasso conto deposito", "2,00%", "−0,25"], ["Interessi all'anno", "€ 43", "−€ 5"], ["Giappone 2027", "luglio", "invariato"]],
                      "verdict": "Non serve spostare soldi."},
            "cut50": {"rows": [["Tasso conto deposito", "1,75%", "−0,50"], ["Interessi all'anno", "€ 37", "−€ 11"], ["Giappone 2027", "luglio", "invariato"]],
                      "verdict": "Valuta un conto vincolato: rende ancora il 3%."}
        },
        "nextWeek": [
            {"day": "GIO", "title": "Inflazione USA", "detail": "CPI di novembre", "link": "/agent/news"},
            {"day": "GIO 17", "title": "Decisione BCE", "detail": "Tassi e conto deposito", "link": "/agent/alarms"}
        ]
    });
    let weekly = report(
        db,
        ctx,
        Some(runs.weekly),
        "weekly",
        48,
        (date(2026, 11, 30), TODAY),
        "Quasi tutto merito tuo",
        weekly_body,
        ts(TODAY, 9, 1),
        false,
    )
    .await?;
    let previous_weekly = report(
        db,
        ctx,
        None,
        "weekly",
        47,
        (date(2026, 11, 23), date(2026, 11, 29)),
        "Bitcoin vola, tu no",
        json!({"number": 47, "overline": "23–29 nov · 3 min di lettura", "title": "Bitcoin vola, tu no",
               "subtitle": "La crypto è sopra target dopo il rally: il piano propone una pausa, non una vendita."}),
        ts(date(2026, 11, 29), 9, 1),
        true,
    )
    .await?;
    report(
        db,
        ctx,
        None,
        "weekly",
        46,
        (date(2026, 11, 16), date(2026, 11, 22)),
        "Mese da record per gli ETF",
        json!({"number": 46, "overline": "16–22 nov · 3 min di lettura", "title": "Mese da record per gli ETF"}),
        ts(date(2026, 11, 22), 9, 1),
        true,
    )
    .await?;
    report(db, ctx, None, "special", 7, (date(2026, 11, 28), date(2026, 11, 28)),
        "Cosa significherebbe un taglio BCE",
        json!({"title": "Cosa significherebbe un taglio BCE",
               "summary": ["Un taglio di 25 pb ridurrebbe di circa 5 € l'anno gli interessi del Risparmio Revolut.", "Gli obiettivi restano invariati."]}),
        ts(date(2026, 11, 28), 12, 0), true).await?;

    let crypto_weight = n.weight("crypto");
    let briefing_body = json!({
        "month": "dicembre",
        "kpis": [
            {"id": "month", "icon": "trending_up", "value": format!("{} €", signed(n.total - ctx.totals_on("personale", date(2026, 11, 30)).0)), "label": "questo mese"},
            {"id": "plan", "icon": "task_alt", "value": format!("{}%", fmt_adherence(adherence)), "label": "piano seguito"},
            {"id": "crypto", "icon": "warning", "value": format!("{}%", pct(crypto_weight)), "label": "crypto oltre target"}
        ],
        "actions": [
            {"id": "crypto", "title": format!("Crypto al {}%, target 4%", pct(crypto_weight)),
             "body": "Bitcoin è già in pausa fino a gennaio: estendi la pausa a febbraio e con i nuovi versamenti la crypto torna nella tolleranza senza vendere.",
             "visual": {"kind": "target", "value": crypto_weight, "max": 8, "target": 4}, "cta": "Estendi pausa",
             "appliedText": "Acquisti di Bitcoin in pausa fino a febbraio", "suggestionKind": "pause_plan_items",
             "suggestionId": suggestions.extend_pause},
            {"id": "macbook", "title": "MacBook in ritardo",
             "body": "Con 40 €/mese arrivi nel 2030. Sposta 20 €/mese dal Trading per avvicinarti a giugno.",
             "visual": {"kind": "wavy", "value": 37.5}, "cta": "Sposta 20 €",
             "appliedText": "20 €/mese spostati dal Trading al MacBook", "suggestionKind": "goal_funding_change",
             "suggestionId": suggestions.macbook},
            {"id": "cash", "title": "Liquidità oltre il fondo emergenza",
             "body": "Circa 1.000 € oltre il fondo emergenza sono sul conto corrente allo 0%. Il salvadanaio rende il 2,25%.",
             "visual": {"kind": "split", "segments": [{"value": 3600, "label": "Fondo emergenza"}, {"value": 1086, "label": "Oltre il fondo"}]},
             "cta": "Vedi opzioni", "appliedText": "Opzioni salvate: te le ripropongo nel report di domenica", "suggestionKind": "info"}
        ]
    });
    report(
        db,
        ctx,
        Some(runs.btc),
        "briefing",
        12,
        (date(2026, 12, 1), date(2026, 12, 31)),
        "Briefing di dicembre",
        briefing_body,
        ts(TODAY, 8, 0),
        false,
    )
    .await?;

    Ok(ReportIds { weekly, morning, previous_weekly })
}

async fn predictions(db: &impl ConnectionTrait, ctx: &Ctx<'_>, reports: &ReportIds) -> anyhow::Result<()> {
    let list: [(Option<Uuid>, &str, Decimal, NaiveDate, &str, Option<NaiveDate>); 6] = [
        (
            Some(reports.previous_weekly),
            "La crypto supera il target dopo il rally di novembre",
            dec!(0.7),
            date(2026, 12, 6),
            "right",
            Some(TODAY),
        ),
        (
            Some(reports.previous_weekly),
            "BTC resta sopra 95.000 € fino a domenica",
            dec!(0.55),
            date(2026, 12, 6),
            "wrong",
            Some(TODAY),
        ),
        (
            Some(reports.weekly),
            "La BCE taglia i tassi di 25 pb il 17 dicembre",
            dec!(0.65),
            date(2026, 12, 17),
            "pending",
            None,
        ),
        (
            Some(reports.weekly),
            "BTC torna sopra 95.000 € entro fine anno",
            dec!(0.3),
            date(2026, 12, 31),
            "pending",
            None,
        ),
        (
            Some(reports.morning),
            "Semiconduttori −3% in settimana per i limiti all'export",
            dec!(0.5),
            date(2026, 12, 11),
            "pending",
            None,
        ),
        (None, "Il fondo emergenza resta intatto per tutto il 2026", dec!(0.9), date(2026, 12, 31), "pending", None),
    ];
    for (report_id, statement, confidence, check_by, outcome, checked) in list {
        predictions::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            report_id: Set(report_id),
            statement: Set(statement.into()),
            confidence: Set(confidence),
            check_by: Set(check_by),
            outcome: Set(outcome.into()),
            checked_at: Set(checked.map(|d| ts(d, 9, 0))),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

async fn memory(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let papa = ctx.person("papa")?;
    let list: [(&str, &str, &str, Decimal, NaiveDate); 8] = [
        (
            "preference",
            "Report del mattino al massimo 5 righe",
            "Da un tuo feedback · report 41",
            dec!(1),
            date(2026, 4, 2),
        ),
        ("preference", "Grafici invece di tabelle", "Feedback · 3 volte", dec!(0.9), date(2026, 5, 18)),
        ("preference", "Non proporre mai vendite", "Chat · 12 ott", dec!(1), date(2026, 10, 12)),
        ("pattern", "Versi meno a maggio e settembre", "12 mesi di dati", dec!(0.8), date(2026, 10, 1)),
        ("pattern", "La crypto supera il target dopo i rally", "Report 39, 44, 47", dec!(0.75), date(2026, 11, 29)),
        (
            "pattern",
            "Sopravvalutava i rally di Bitcoin: ora è più cauto",
            "Previsioni verificate",
            dec!(0.7),
            date(2026, 11, 29),
        ),
        (
            "fact",
            "Fondo emergenza: 3 mesi di spese come regola, 3.600 € messi da parte",
            "Obiettivi",
            dec!(1),
            date(2025, 10, 28),
        ),
        ("fact", "Il piano v4 parte il 1 gennaio 2027 se approvato", "Piani", dec!(1), date(2026, 12, 4)),
    ];
    for (kind, text, source, confidence, day) in list {
        memory_entries::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            person_id: Set(Some(papa)),
            kind: Set(kind.into()),
            text: Set(text.into()),
            source: Set(source.into()),
            confidence: Set(confidence),
            created_at: Set(ts(day, 21, 0)),
            created_by: Set(Some(papa)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

/// Suggestions the December briefing's cards point at.
struct SuggestionIds {
    /// Open: extend the Bitcoin pause to February (the December–January pause is already applied).
    extend_pause: Uuid,
    /// Open: move 20 €/month from Trading to the MacBook.
    macbook: Uuid,
}

async fn suggestions(
    db: &impl ConnectionTrait,
    ctx: &Ctx<'_>,
    runs: &RunIds,
    n: &Numbers,
) -> anyhow::Result<SuggestionIds> {
    let personal = Some(ctx.account("personale")?);
    let papa = ctx.person("papa")?;
    let etf_gap = ((dec!(44)
        - n.by_category.get("etf-core").copied().unwrap_or_default() / n.total * Decimal::ONE_HUNDRED)
        * n.total
        / Decimal::ONE_HUNDRED)
        .round_dp(0);
    let cash_gap = ((dec!(38)
        - n.by_category.get("liquidita").copied().unwrap_or_default() / n.total * Decimal::ONE_HUNDRED)
        * n.total
        / Decimal::ONE_HUNDRED)
        .round_dp(0);
    let list: [(Option<Uuid>, &str, String, &str, Value, &str, Option<NaiveDate>, NaiveDate); 8] = [
        (
            None,
            "pause_plan_items",
            "Metti in pausa Bitcoin per 2 mesi".into(),
            "Crypto sopra il target: con i nuovi versamenti torna nella tolleranza senza vendere.",
            json!({"planItems": ["Bitcoin"], "months": ["2026-12", "2027-01"]}),
            "applied",
            Some(date(2026, 12, 3)),
            date(2026, 12, 1),
        ),
        (
            Some(runs.btc),
            "pause_plan_items",
            "Estendi a febbraio la pausa di Bitcoin".into(),
            "Anche dopo il calo la crypto resta sopra il target: un mese di pausa in più la riporta nella tolleranza \
             senza vendere.",
            json!({"planItems": ["Bitcoin"], "months": ["2027-02"]}),
            "open",
            None,
            TODAY,
        ),
        (
            Some(runs.weekly),
            "add_to_monthly_run",
            format!("Versa {} € in VWCE con il prossimo piano", it(etf_gap)),
            "ETF core sotto il target: recuperi senza vendere nulla.",
            json!({"category": "etf-core", "instrument": "VWCE", "amount": etf_gap}),
            "open",
            None,
            TODAY,
        ),
        (
            Some(runs.weekly),
            "add_to_monthly_run",
            format!("Versa {} € sul salvadanaio per tornare in target", it(cash_gap)),
            "Liquidità poco sotto il target.",
            json!({"category": "liquidita", "amount": cash_gap}),
            "open",
            None,
            TODAY,
        ),
        (
            None,
            "cancel_recurring_costs",
            "Disdici TradingView e Il Sole 24 Ore".into(),
            "Usati 3 volte e 1 volta negli ultimi mesi: −17,94 € al mese.",
            json!({"recurringCosts": ["TradingView Essential", "Il Sole 24 Ore digitale"], "monthlySaving": 17.94}),
            "open",
            None,
            date(2026, 12, 1),
        ),
        (
            None,
            "loan_prepayment",
            "Anticipa 2.000 € del finanziamento auto".into(),
            "Riduci la durata invece della rata: meno interessi, nessuna penale oltre quella di legge.",
            json!({"loan": "Finanziamento auto", "amount": 2000}),
            "open",
            None,
            date(2026, 11, 20),
        ),
        (
            None,
            "goal_funding_change",
            "Sposta 20 €/mese dal Trading al MacBook".into(),
            "Il MacBook è in ritardo: avvicini la data senza toccare il resto del piano.",
            json!({"goal": "MacBook Pro", "from": "Trading", "monthly": 20}),
            "open",
            None,
            TODAY,
        ),
        (
            None,
            "instrument_switch",
            "Space Economy costa 0,75% l'anno".into(),
            "Esiste un ETF simile allo 0,45%: vuoi un confronto?",
            json!({"from": "UFO", "terPct": 0.75, "alternativeTerPct": 0.45}),
            "ignored",
            Some(date(2026, 11, 2)),
            date(2026, 10, 30),
        ),
    ];
    let mut extend_pause = None;
    let mut macbook = None;
    for (run_id, kind, title, body, payload, status, resolved, created) in list {
        let row = suggestions::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            account_id: Set(personal),
            run_id: Set(run_id),
            kind: Set(kind.into()),
            title: Set(title),
            body: Set(body.into()),
            payload: Set(payload),
            status: Set(status.into()),
            resolved_by: Set(resolved.map(|_| papa)),
            resolved_at: Set(resolved.map(|d| ts(d, 20, 15))),
            // Proposals of the 10:14 Bitcoin run come right after it; the others with the morning report.
            created_at: Set(if run_id == Some(runs.btc) { ts(created, 10, 15) } else { ts(created, 7, 5) }),
            ..Default::default()
        }
        .insert(db)
        .await?;
        match kind {
            "pause_plan_items" if status == "open" => extend_pause = Some(row.id),
            "goal_funding_change" => macbook = Some(row.id),
            _ => {}
        }
    }
    let missing = || anyhow::anyhow!("demo seed: briefing suggestion missing");
    Ok(SuggestionIds { extend_pause: extend_pause.ok_or_else(missing)?, macbook: macbook.ok_or_else(missing)? })
}

/// "Ho 1.000 € da investire": the same split as the rebalance preview in `contributions` mode
/// (`domain::rebalance`), and the adherence after it.
fn allocate_new_money(n: &Numbers, amount: Decimal) -> (Vec<(&'static str, Decimal)>, Decimal) {
    let cats = n.against_targets();
    let inputs: Vec<rebalance::CategoryInput> = cats
        .iter()
        .map(|(_, v, t)| rebalance::CategoryInput { id: Uuid::nil(), current: *v, target_pct: *t })
        .collect();
    let result = rebalance::compute(&inputs, amount, rebalance::Mode::Contributions);
    let split = cats.iter().zip(&result.categories).map(|((k, ..), r)| (*k, r.delta)).collect();
    (split, result.adherence_after)
}

async fn chat(db: &impl ConnectionTrait, ctx: &Ctx<'_>, n: &Numbers) -> anyhow::Result<()> {
    let thread = chat_threads::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(ctx.household),
        person_id: Set(ctx.person("papa")?),
        title: Set("Dove metto i 1.000 € di dicembre?".into()),
        created_at: Set(ts(date(2026, 12, 1), 21, 2)),
        updated_at: Set(ts(date(2026, 12, 1), 21, 4)),
    }
    .insert(db)
    .await?;
    let (split, adherence_after) = allocate_new_money(n, dec!(1000));
    let amount_of = |k: &str| split.iter().find(|s| s.0 == k).map_or(Decimal::ZERO, |s| s.1);
    // Everything that is neither the core ETF nor the savings account (crypto gets nothing: it is over target).
    let others = dec!(1000) - amount_of("etf-core") - amount_of("liquidita");
    anyhow::ensure!(amount_of("crypto").is_zero(), "demo chat: crypto would get money from the split");
    let btc_loss = pct2(n.btc_value / Decimal::TWO);
    let messages: [(&str, &str, Option<Value>, u32); 4] = [
        ("user", "Ho 1.000 € da investire questo mese. Dove li metto?", None, 2),
        (
            "agent",
            "Per tornare in linea senza vendere nulla:",
            Some(json!({
                "kind": "allocation",
                "intro": "Per tornare in linea senza vendere nulla:",
                "rows": [
                    {"name": "FTSE All-World", "platform": "Trade Republic", "amount": amount_of("etf-core")},
                    {"name": "Risparmio Revolut", "platform": "Revolut", "amount": amount_of("liquidita")},
                    {"name": "Temi e trading", "platform": "Trade Republic · Revolut", "amount": others}
                ],
                "score": format!("Aderenza {} → {}", fmt_adherence(n.adherence()), fmt_adherence(adherence_after)),
                "scoreNote": "· crypto in pausa",
                "context": "14 posizioni · target v3 · tolleranza ±2 pt"
            })),
            2,
        ),
        ("user", "E se Bitcoin scende del 50%?", None, 3),
        (
            "agent",
            "Fondo emergenza e obiettivi non vengono toccati: sono su liquidità.",
            Some(json!({
                "kind": "impact",
                "amount": -btc_loss,
                "share": format!("{}% del portafoglio", pct(btc_loss / n.total * Decimal::ONE_HUNDRED)),
                "text": "Fondo emergenza e obiettivi non vengono toccati: sono su liquidità."
            })),
            4,
        ),
    ];
    for (role, content, rich, minute) in messages {
        chat_messages::ActiveModel {
            id: Set(Uuid::now_v7()),
            thread_id: Set(thread.id),
            role: Set(role.into()),
            content: Set(content.into()),
            rich: Set(rich),
            created_at: Set(ts(date(2026, 12, 1), 21, minute)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

async fn notifications(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let papa = ctx.person("papa")?;
    let mamma = ctx.person("mamma")?;
    let list: [(Uuid, &str, &str, &str, NaiveDate, u32, u32, bool); 7] = [
        (
            papa,
            "Bitcoin −5,2% in 4 ore",
            "Prese di profitto, nessuna azione sul piano. Ricontrollo alle 16:00.",
            "/agent/runs",
            TODAY,
            10,
            15,
            false,
        ),
        (
            papa,
            "Briefing settimanale n° 48",
            "Quasi tutto merito tuo: leggi il riepilogo della settimana.",
            "/agent/reports/weekly",
            TODAY,
            9,
            1,
            false,
        ),
        (
            papa,
            "Report del mattino pronto",
            "2 notizie rilevanti · prossimo giro 18:30",
            "/agent/reports/morning",
            TODAY,
            7,
            1,
            true,
        ),
        (
            papa,
            "Trade Republic: dati fermi da 34 giorni",
            "Importa il CSV per aggiornare le posizioni.",
            "/connections",
            date(2026, 12, 5),
            19,
            0,
            true,
        ),
        (
            papa,
            "Piano v4 in attesa della tua firma",
            "«Globale + Nasdaq 2027» partirebbe il 1 gennaio.",
            "/plans",
            date(2026, 12, 4),
            21,
            12,
            false,
        ),
        (
            mamma,
            "Papà ti chiede di approvare «Famiglia 2027»",
            "Conto cointestato · partirebbe il 1 gennaio 2027.",
            "/plans",
            date(2026, 12, 4),
            21,
            12,
            false,
        ),
        (
            mamma,
            "Giappone 2027 in linea",
            "1.860 € su 3.000 €: arrivi a luglio.",
            "/goals",
            date(2026, 12, 1),
            8,
            0,
            true,
        ),
    ];
    for (person, title, body, link, day, h, m, read) in list {
        notifications::ActiveModel {
            id: Set(Uuid::now_v7()),
            person_id: Set(person),
            title: Set(title.into()),
            body: Set(body.into()),
            link: Set(Some(link.into())),
            read_at: Set(read.then(|| ts(day, h, m) + chrono::Duration::minutes(30))),
            created_at: Set(ts(day, h, m)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

async fn usage(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let months: [(NaiveDate, Decimal, i32); 4] = [
        (date(2026, 9, 1), dec!(2.18), 231),
        (date(2026, 10, 1), dec!(2.31), 248),
        (date(2026, 11, 1), dec!(2.60), 262),
        (date(2026, 12, 1), dec!(0.42), 14),
    ];
    for (month, cost, calls) in months {
        ai_usage::ActiveModel {
            household_id: Set(ctx.household),
            month: Set(month),
            cost_eur: Set(cost),
            calls: Set(calls),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

/// The audit trail of the main changes ("chi ha cambiato cosa").
async fn audit(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let papa = Some(ctx.person("papa")?);
    let mamma = Some(ctx.person("mamma")?);
    let joint = ctx.account("cointestato")?;
    let personal = ctx.account("personale")?;
    let v3 = ctx.versions.get(&("personale", 3)).copied();
    let v4 = ctx.versions.get(&("personale", 4)).copied();
    let joint_v2 = ctx.versions.get(&("cointestato", 2)).copied();
    let list: [(
        Option<Uuid>,
        Option<Uuid>,
        &str,
        &str,
        Option<Uuid>,
        Option<Value>,
        Option<Value>,
        DateTime<FixedOffset>,
    ); 10] = [
        (
            None,
            papa,
            "person",
            "household.created",
            Some(ctx.household),
            None,
            Some(json!({"name": "Famiglia Rossi"})),
            ts(date(2024, 1, 2), 20, 15),
        ),
        (
            Some(joint),
            papa,
            "person",
            "account.created",
            Some(joint),
            None,
            Some(json!({"name": "Cointestato", "kind": "joint"})),
            ts(date(2025, 6, 1), 21, 30),
        ),
        (
            Some(joint),
            papa,
            "person",
            "grant.created",
            mamma,
            None,
            Some(json!({"role": "co_owner", "overrides": {"plan.edit": false}, "approvalThreshold": 500})),
            ts(date(2025, 6, 2), 9, 0),
        ),
        (
            Some(joint),
            papa,
            "person",
            "share.changed",
            Some(joint),
            Some(json!({"papa": 10000})),
            Some(json!({"papa": 5000, "mamma": 5000})),
            ts(date(2025, 6, 2), 9, 5),
        ),
        (
            Some(joint),
            papa,
            "person",
            "grant.created",
            Some(ctx.person("commercialista")?),
            None,
            Some(json!({"role": "viewer", "expiresAt": "2027-06-30"})),
            ts(date(2026, 3, 1), 10, 0),
        ),
        (
            Some(personal),
            None,
            "system",
            "plan.activated",
            v3,
            None,
            Some(json!({"version": 3, "name": "Crescita 2026"})),
            ts(date(2026, 3, 1), 0, 5),
        ),
        (
            Some(personal),
            papa,
            "person",
            "plan.submitted",
            v4,
            None,
            Some(json!({"version": 4, "name": "Globale + Nasdaq 2027", "effectiveFrom": "2027-01-01"})),
            ts(date(2026, 12, 4), 21, 5),
        ),
        (
            Some(joint),
            papa,
            "person",
            "plan.approved",
            joint_v2,
            None,
            Some(json!({"version": 2, "approvals": "1 di 2", "method": "password"})),
            ts(date(2026, 12, 4), 21, 10),
        ),
        (
            Some(personal),
            papa,
            "person",
            "suggestion.applied",
            None,
            None,
            Some(json!({"kind": "pause_plan_items", "planItems": ["Bitcoin"]})),
            ts(date(2026, 12, 3), 20, 15),
        ),
        (
            Some(personal),
            None,
            "system",
            "risk.rules_updated",
            None,
            None,
            Some(json!({"emergencyFundMonths": 3})),
            ts(date(2025, 10, 28), 9, 0),
        ),
    ];
    for (account_id, actor, actor_kind, action, subject, before, after, when) in list {
        audit_events::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            account_id: Set(account_id),
            actor_person_id: Set(actor),
            actor_kind: Set(actor_kind.into()),
            action: Set(action.into()),
            subject_id: Set(subject),
            before: Set(before),
            after: Set(after),
            created_at: Set(when),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{automation_specs, it, pct, rules};
    use rust_decimal::dec;
    use uuid::Uuid;

    #[test]
    fn demo_automations_are_canonical_rules() {
        let btc = Uuid::now_v7();
        let etfs = [(); 5].map(|_| Uuid::now_v7());
        for (key, _, _, trigger, action, notify, _, _) in automation_specs(btc, etfs) {
            let rule = rules::parse_rule(&trigger, &action, Some(&notify), true)
                .unwrap_or_else(|e| panic!("automation `{key}` is not canonical: {e:?}"));
            // Already in normalised form: storing it changes nothing, and it has a summary.
            assert_eq!(rule.trigger_json(), trigger, "{key}");
            assert_eq!(rule.action_json(), action, "{key}");
            assert_eq!(rule.notify_json(), notify, "{key}");
            assert!(rule.describe()["when"].is_string(), "{key}");
        }
        let specs = automation_specs(btc, etfs);
        let when = |key: &str| {
            let (_, _, _, t, a, n, _, _) = specs.iter().find(|s| s.0 == key).unwrap();
            rules::parse_rule(t, a, Some(n), true).unwrap().describe()["when"].clone()
        };
        assert_eq!(when("morning"), "Ogni giorno alle 07:00");
        assert_eq!(when("weekly"), "dom alle 09:00");
        assert_eq!(when("volatility"), "Il prezzo si muove oltre il 5% in 4 ore");
        assert_eq!(when("etf-news"), "Notizia di impatto medio o superiore su 5 strumenti");
    }

    #[test]
    fn italian_numbers() {
        assert_eq!(it(dec!(91500)), "91.500");
        assert_eq!(it(dec!(1312.4)), "1.312,40");
        assert_eq!(it(dec!(-28)), "−28");
        assert_eq!(pct(dec!(6.3)), "6,3");
        assert_eq!(pct(dec!(2.127)), "2,1");
        assert_eq!(pct(dec!(6)), "6,0");
    }
}
