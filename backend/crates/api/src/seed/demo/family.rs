//! People, accounts and access (8.1–8.6).
//!
//! - Papà and Mamma log in; Ethan (6) and Carol (3) are minors without a login; the accountant ("Commercialista",
//!   8.4) is an external person with a viewer grant on the joint account until 30 June 2027.
//! - "Mamma · sola lettura" (8.2) is Mamma's personal account on which Papà has a `viewer` grant, not a kind of
//!   account (05-revisione-coerenza §2.7).
//! - The joint account is owned 50/50; Mamma is co-owner without `plan.edit` and with a 500 € threshold (8.4).
//! - Both parents are guardians of the child accounts ("Tutori: tu e Mamma", 8.6).

use chrono::NaiveDate;
use entity::{
    account_grants, asset_categories, child_account_policies, guardianships, ownership_shares, persons,
    user_preferences, users,
};
use rust_decimal::{Decimal, dec};
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, Set};
use serde_json::json;
use uuid::Uuid;

use super::{Ctx, DEMO_PASSWORD, MAMMA_EMAIL, OWNER_EMAIL};
use crate::{
    auth::password,
    domain::setup,
    seed::{at, date},
};

struct PersonSpec {
    key: &'static str,
    name: &'static str,
    color: &'static str,
    kind: &'static str,
    role: &'static str,
    birth: Option<NaiveDate>,
}

const PEOPLE: &[PersonSpec] = &[
    PersonSpec {
        key: "mamma",
        name: "Mamma",
        color: "tertiary",
        kind: "adult",
        role: "member",
        birth: Some(date(1990, 9, 3)),
    },
    PersonSpec {
        key: "ethan",
        name: "Ethan",
        color: "success",
        kind: "minor",
        role: "member",
        birth: Some(date(2020, 10, 14)),
    },
    PersonSpec {
        key: "carol",
        name: "Carol",
        color: "warning",
        kind: "minor",
        role: "member",
        birth: Some(date(2023, 3, 9)),
    },
    PersonSpec {
        key: "commercialista",
        name: "Commercialista",
        color: "neutral",
        kind: "adult",
        role: "external",
        birth: None,
    },
];

/// key, name, kind, colour, creator, beneficiary, created on. Creation order is the order of the mockups' lists.
const ACCOUNTS: &[(&str, &str, &str, &str, &str, Option<&str>, NaiveDate)] = &[
    ("personale", "Personale", "personal", "primary", "papa", None, date(2024, 1, 2)),
    ("cointestato", "Cointestato", "joint", "secondary", "papa", None, date(2025, 6, 1)),
    ("ethan", "Conto Ethan", "child", "tertiary", "papa", Some("ethan"), date(2025, 12, 1)),
    ("mamma", "Mamma", "personal", "tertiary", "mamma", None, date(2025, 12, 2)),
    ("carol", "Conto Carol", "child", "warning", "papa", Some("carol"), date(2025, 12, 3)),
    ("prova", "Prova · Casa 2030", "sandbox", "neutral", "papa", None, date(2026, 11, 20)),
];

pub async fn insert(db: &impl ConnectionTrait, ctx: &mut Ctx<'_>) -> anyhow::Result<()> {
    let hash = password::hash(DEMO_PASSWORD)?;
    let papa_user = user(db, OWNER_EMAIL, &hash, date(2024, 1, 2)).await?;
    let mamma_user = user(db, MAMMA_EMAIL, &hash, date(2025, 6, 1)).await?;
    ctx.users.insert("papa", papa_user);
    ctx.users.insert("mamma", mamma_user);

    // Papà registers first: household, his person (admin) and preferences come from the registration helper.
    let (household, papa) = setup::household_for_user(db, papa_user, "Papà", "Famiglia Rossi").await?;
    ctx.household = household.id;
    ctx.persons.insert("papa", papa.id);
    let mut household = household.into_active_model();
    household.created_at = Set(at(date(2024, 1, 2), 20, 15));
    household.update(db).await?;
    let mut papa_row = papa.clone().into_active_model();
    papa_row.birth_date = Set(Some(date(1988, 5, 12)));
    papa_row.created_at = Set(at(date(2024, 1, 2), 20, 15));
    let papa = papa_row.update(db).await?;

    for p in PEOPLE {
        let created = if p.key == "mamma" { date(2025, 6, 1) } else { date(2025, 11, 30) };
        let row = persons::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(ctx.household),
            user_id: Set((p.key == "mamma").then_some(mamma_user)),
            display_name: Set(p.name.into()),
            initials: Set(setup::initials(p.name)),
            color: Set(p.color.into()),
            kind: Set(p.kind.into()),
            household_role: Set(p.role.into()),
            birth_date: Set(p.birth),
            created_at: Set(at(created, 21, 0)),
        }
        .insert(db)
        .await?;
        ctx.persons.insert(p.key, row.id);
    }
    let mamma = persons::Entity::find_by_id(ctx.person("mamma")?)
        .one(db)
        .await?
        .ok_or_else(|| anyhow::anyhow!("mamma person missing"))?;

    for (key, name, kind, color, creator, beneficiary, created) in ACCOUNTS {
        let creator_row = if *creator == "mamma" { &mamma } else { &papa };
        let beneficiary_person_id = match beneficiary {
            Some(b) => Some(ctx.person(b)?),
            None => None,
        };
        let account = setup::account(
            db,
            setup::NewAccount {
                household_id: ctx.household,
                creator: creator_row,
                name,
                kind,
                color,
                beneficiary_person_id,
            },
        )
        .await?;
        let mut row = account.clone().into_active_model();
        row.created_at = Set(at(*created, 21, 30));
        row.update(db).await?;
        ownership_shares::Entity::update_many()
            .col_expr(ownership_shares::Column::ValidFrom, Expr::value(*created))
            .filter(ownership_shares::Column::AccountId.eq(account.id))
            .exec(db)
            .await?;
        account_grants::Entity::update_many()
            .col_expr(account_grants::Column::CreatedAt, Expr::value(at(*created, 21, 30)))
            .filter(account_grants::Column::AccountId.eq(account.id))
            .exec(db)
            .await?;
        ctx.accounts.insert(key, account.id);
        let categories =
            asset_categories::Entity::find().filter(asset_categories::Column::AccountId.eq(account.id)).all(db).await?;
        for (cat_key, _, _) in setup::DEFAULT_CATEGORIES {
            let id = categories
                .iter()
                .find(|c| c.key == *cat_key)
                .map(|c| c.id)
                .ok_or_else(|| anyhow::anyhow!("category {cat_key} missing"))?;
            ctx.categories.insert((key, cat_key), id);
        }
    }

    grants(db, ctx).await?;
    joint_shares(db, ctx).await?;
    children(db, ctx).await?;
    preferences(db, ctx).await?;
    Ok(())
}

async fn user(db: &impl ConnectionTrait, email: &str, hash: &str, created: NaiveDate) -> anyhow::Result<Uuid> {
    let created = at(created, 20, 10);
    Ok(users::ActiveModel {
        id: Set(Uuid::now_v7()),
        email: Set(email.into()),
        password_hash: Set(hash.into()),
        email_verified_at: Set(Some(created)),
        totp_enabled: Set(false),
        created_at: Set(created),
        updated_at: Set(created),
        ..Default::default()
    }
    .insert(db)
    .await?
    .id)
}

/// Grants beyond the creator's own (which `setup::account` already created).
async fn grants(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let papa = ctx.person("papa")?;
    let mamma = ctx.person("mamma")?;
    let joint = ctx.account("cointestato")?;

    // Mamma co-owns the joint account but cannot edit targets and plan (8.4); above 500 € Papà confirms.
    let co_owner = setup::grant(db, joint, mamma, "co_owner", Some(papa)).await?;
    let mut co_owner = co_owner.into_active_model();
    co_owner.permission_overrides = Set(json!({ "plan.edit": false }));
    co_owner.approval_threshold = Set(Some(dec!(500)));
    co_owner.created_at = Set(at(date(2025, 6, 2), 9, 0));
    co_owner.update(db).await?;

    // The accountant reads the joint account until the end of the tax season.
    let accountant = setup::grant(db, joint, ctx.person("commercialista")?, "viewer", Some(papa)).await?;
    let mut accountant = accountant.into_active_model();
    accountant.expires_at = Set(Some(at(date(2027, 6, 30), 23, 59)));
    accountant.created_at = Set(at(date(2026, 3, 1), 10, 0));
    accountant.update(db).await?;

    // Papà sees Mamma's personal account read-only (8.2 "Personale · sola lettura").
    let viewer = setup::grant(db, ctx.account("mamma")?, papa, "viewer", Some(mamma)).await?;
    let mut viewer = viewer.into_active_model();
    viewer.created_at = Set(at(date(2025, 12, 2), 21, 40));
    viewer.update(db).await?;

    // Mamma is the second guardian of both child accounts.
    for child in ["ethan", "carol"] {
        let g = setup::grant(db, ctx.account(child)?, mamma, "guardian", Some(papa)).await?;
        let mut g = g.into_active_model();
        g.created_at = Set(at(date(2025, 12, 3), 22, 0));
        g.update(db).await?;
    }
    Ok(())
}

async fn joint_shares(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let joint = ctx.account("cointestato")?;
    ownership_shares::Entity::update_many()
        .col_expr(ownership_shares::Column::ShareBp, Expr::value(5_000))
        .filter(ownership_shares::Column::AccountId.eq(joint))
        .exec(db)
        .await?;
    ownership_shares::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(joint),
        person_id: Set(ctx.person("mamma")?),
        share_bp: Set(5_000),
        valid_from: Set(date(2025, 6, 1)),
        valid_to: Set(None),
    }
    .insert(db)
    .await?;
    Ok(())
}

/// Guardianships and policies of the child accounts (8.6): two signatures to withdraw, the child sees the account
/// from 14, the account passes to them at 18 with 3 months' notice.
async fn children(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let children: [(&str, Decimal, Decimal); 2] = [("ethan", dec!(25000), dec!(100)), ("carol", dec!(25000), dec!(60))];
    for (child, target, monthly) in children {
        let account = ctx.account(child)?;
        for guardian in ["papa", "mamma"] {
            guardianships::ActiveModel {
                id: Set(Uuid::now_v7()),
                account_id: Set(account),
                guardian_person_id: Set(ctx.person(guardian)?),
                since: Set(date(2025, 12, 1)),
                until: Set(None),
            }
            .insert(db)
            .await?;
        }
        child_account_policies::ActiveModel {
            account_id: Set(account),
            withdraw_approvals: Set(2),
            beneficiary_view_age: Set(14),
            transfer_age: Set(18),
            transfer_notice_days: Set(90),
            target_amount: Set(Some(target)),
            monthly_contribution: Set(Some(monthly)),
        }
        .insert(db)
        .await?;
    }
    Ok(())
}

async fn preferences(db: &impl ConnectionTrait, ctx: &Ctx<'_>) -> anyhow::Result<()> {
    let papa = user_preferences::Entity::find_by_id(ctx.users["papa"])
        .one(db)
        .await?
        .ok_or_else(|| anyhow::anyhow!("papà preferences missing"))?;
    let mut papa = papa.into_active_model();
    papa.active_account_id = Set(Some(ctx.account("personale")?));
    papa.updated_at = Set(at(date(2026, 12, 6), 7, 5));
    papa.update(db).await?;

    user_preferences::ActiveModel {
        user_id: Set(ctx.users["mamma"]),
        active_household_id: Set(Some(ctx.household)),
        active_account_id: Set(Some(ctx.account("cointestato")?)),
        hide_amounts: Set(false),
        ai_mode: Set("cloud_anonymized".into()),
        updated_at: Set(at(date(2026, 12, 5), 21, 0)),
    }
    .insert(db)
    .await?;
    Ok(())
}
