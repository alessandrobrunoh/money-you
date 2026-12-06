mod common;

use axum::http::{Method, StatusCode};
use common::{Client, TestApp};
use serde_json::{Value, json};

/// A creates a joint account and B joins it as co-owner through an invitation. Returns the account id.
async fn joint_with(a: &Client<'_>, b: &Client<'_>) -> String {
    let (status, account) = a
        .post(
            "/accounts",
            json!({ "name": "Casa e viaggi", "kind": "joint" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{account}");
    let id = account["id"].as_str().unwrap().to_owned();
    let token = invite(a, &id, &b.email, "co_owner").await;
    let (status, body) = b
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    id
}

async fn invite(a: &Client<'_>, account_id: &str, email: &str, role: &str) -> String {
    let (status, inv) = a
        .post(
            &format!("/accounts/{account_id}/invitations"),
            json!({ "email": email, "role": role }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    inv["token"].as_str().unwrap().to_owned()
}

fn find<'v>(list: &'v Value, key: &str, value: &str) -> Option<&'v Value> {
    list.as_array().unwrap().iter().find(|v| v[key] == value)
}

fn share_of(shares: &Value, person_id: &str) -> i64 {
    find(&shares["shares"], "personId", person_id).map_or(0, |s| s["shareBp"].as_i64().unwrap())
}

#[tokio::test]
async fn two_users_share_a_joint_account() {
    let app = TestApp::new().await;
    let a = app.register("Marco Rossi").await;
    let b = app.register("Giulia Bianchi").await;
    let stranger = app.register("Estraneo").await;

    let (status, account) = a
        .post(
            "/accounts",
            json!({ "name": "Casa e viaggi", "kind": "joint" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{account}");
    assert_eq!(account["role"], "owner");
    assert_eq!(account["totalValue"], json!(0.0));
    let joint = account["id"].as_str().unwrap().to_owned();

    // Invitation: plain token once, public preview without amounts, notification to an existing user.
    let (status, inv) = a
        .post(
            &format!("/accounts/{joint}/invitations"),
            json!({ "email": b.email.to_uppercase(), "role": "co_owner" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    let token = inv["token"].as_str().unwrap().to_owned();
    assert_eq!(inv["status"], "pending");
    let (status, _) = a
        .post(
            &format!("/accounts/{joint}/invitations"),
            json!({ "email": b.email, "role": "co_owner" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "duplicate pending invitation");

    let (status, preview) = app
        .send(Method::GET, &format!("/invitations/{token}"), None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview["accountName"], "Casa e viaggi");
    assert_eq!(preview["inviter"]["displayName"], "Marco Rossi");
    assert_eq!(preview["role"], "co_owner");
    let (status, _) = app
        .send(Method::GET, "/invitations/not-a-token", None, None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (_, notes) = b.get("/notifications").await;
    assert!(
        notes
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["link"] == format!("/invitations/{token}"))
    );

    // Only the invited email can accept.
    let (status, body) = stranger
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    let (status, accepted) = b
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{accepted}");
    assert_eq!(accepted["role"], "co_owner");
    let (status, _) = b
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "single use");

    // B now sees the joint account next to their own personal one.
    let (_, accounts) = b.get("/accounts").await;
    let seen = find(&accounts, "id", &joint).expect("joint account visible to B");
    assert_eq!(seen["role"], "co_owner");
    assert_eq!(seen["householdName"], "La mia famiglia");
    assert!(find(&accounts, "id", &b.account_id.to_string()).is_some());

    let (_, members) = a.get(&format!("/accounts/{joint}/members")).await;
    assert_eq!(members.as_array().unwrap().len(), 2);
    let b_member = members
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["isMe"] == false)
        .unwrap();
    let b_person = b_member["personId"].as_str().unwrap().to_owned();
    let a_person = a.person_id.to_string();

    // A proposes 60/40: with two holders it waits for B.
    let (status, pending) = a
        .put(
            &format!("/accounts/{joint}/shares"),
            json!({ "shares": [{ "personId": a_person, "shareBp": 6000 }, { "personId": b_person, "shareBp": 4000 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{pending}");
    assert_eq!(pending["action"], "shares.update");
    assert_eq!(pending["minApprovals"], 2);
    assert_eq!(pending["approvals"], 1);
    let approval = pending["id"].as_str().unwrap().to_owned();

    let (_, shares) = a.get(&format!("/accounts/{joint}/shares")).await;
    assert_eq!(share_of(&shares, &a_person), 10_000);
    assert_eq!(shares["pending"]["id"], approval.as_str());

    // A has nothing to decide; B does.
    let (_, mine) = a.get("/approvals").await;
    assert!(find(&mine, "id", &approval).is_none());
    let (_, theirs) = b.get("/approvals").await;
    assert_eq!(
        find(&theirs, "id", &approval).unwrap()["myDecision"],
        "pending"
    );
    let (status, _) = a
        .post(
            &format!("/approvals/{approval}/decide"),
            json!({ "decision": "approved" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "requester already approved");
    let (status, _) = stranger.get(&format!("/approvals/{approval}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = b
        .post(
            &format!("/approvals/{approval}/decide"),
            json!({ "decision": "maybe" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, decided) = b
        .post(
            &format!("/approvals/{approval}/decide"),
            json!({ "decision": "approved", "comment": "ok" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{decided}");
    assert_eq!(decided["status"], "approved");

    let (_, shares) = b.get(&format!("/accounts/{joint}/shares")).await;
    assert_eq!(share_of(&shares, &a_person), 6000);
    assert_eq!(share_of(&shares, &b_person), 4000);
    assert!(shares["pending"].is_null());

    let (_, audit) = a.get(&format!("/accounts/{joint}/audit?limit=5")).await;
    let actions: Vec<&str> = audit
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["action"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"shares.updated"), "{actions:?}");

    let (_, notes) = a.get("/notifications").await;
    assert!(
        notes
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["title"] == "Richiesta approvata")
    );

    // Strangers cannot see the account at all.
    for path in ["", "/members", "/shares", "/invitations", "/audit"] {
        let (status, _) = stranger.get(&format!("/accounts/{joint}{path}")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
    }
    let (status, _) = stranger
        .patch(&format!("/accounts/{joint}"), json!({ "name": "Mio" }))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn shares_must_add_up_and_belong_to_the_household() {
    let app = TestApp::new().await;
    let a = app.register("Anna").await;
    let other = app.register("Altro").await;
    let me = a.person_id.to_string();
    let (status, _) = a
        .put(
            &a.acct("/shares"),
            json!({ "shares": [{ "personId": me, "shareBp": 9000 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .put(
            &a.acct("/shares"),
            json!({ "shares": [{ "personId": me, "shareBp": 5000 }, { "personId": other.person_id, "shareBp": 5000 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // A sole holder applies directly, e.g. to give part of their account to a child.
    let (_, child) = a
        .post(
            "/household/persons",
            json!({ "displayName": "Ethan", "birthDate": "2019-10-05" }),
        )
        .await;
    let (status, shares) = a
        .put(
            &a.acct("/shares"),
            json!({ "shares": [{ "personId": me, "shareBp": 7500 }, { "personId": child["id"], "shareBp": 2500 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{shares}");
    assert_eq!(share_of(&shares, &me), 7500);
}

#[tokio::test]
async fn closing_a_joint_account_needs_every_holder() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let b = app.register("Giulia").await;
    let joint = joint_with(&a, &b).await;

    let (status, request) = a.post(&format!("/accounts/{joint}/close"), json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{request}");
    let id = request["id"].as_str().unwrap();
    let (status, _) = a.post(&format!("/accounts/{joint}/close"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT, "one pending close at a time");

    let (status, rejected) = b
        .post(
            &format!("/approvals/{id}/decide"),
            json!({ "decision": "rejected" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(rejected["status"], "rejected");
    let (_, account) = a.get(&format!("/accounts/{joint}")).await;
    assert_eq!(account["status"], "active");

    let (_, request) = a.post(&format!("/accounts/{joint}/close"), json!({})).await;
    let id = request["id"].as_str().unwrap();
    let (status, approved) = b
        .post(
            &format!("/approvals/{id}/decide"),
            json!({ "decision": "approved" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{approved}");
    assert_eq!(approved["status"], "approved");
    let (_, account) = a.get(&format!("/accounts/{joint}")).await;
    assert_eq!(account["status"], "closed");
    let (status, _) = a
        .patch(&format!("/accounts/{joint}"), json!({ "name": "Nuovo" }))
        .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "closed accounts are read-only"
    );
}

#[tokio::test]
async fn a_sole_holder_closes_directly() {
    let app = TestApp::new().await;
    let a = app.register("Solo").await;
    let (status, sandbox) = a
        .post("/accounts", json!({ "name": "Prova", "kind": "sandbox" }))
        .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(sandbox["isSimulated"], true);
    let id = sandbox["id"].as_str().unwrap();
    let (status, closed) = a.post(&format!("/accounts/{id}/close"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{closed}");
    assert_eq!(closed["status"], "closed");
}

#[tokio::test]
async fn viewers_read_but_cannot_write() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let accountant = app.register("Commercialista").await;
    let token = invite(&a, &a.account_id.to_string(), &accountant.email, "viewer").await;
    let (status, _) = accountant
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, account) = accountant.get(&a.acct("")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(account["role"], "viewer");
    assert!(
        account["totalValue"].is_number(),
        "viewers see balances by default"
    );

    let (status, err) = accountant
        .patch(&a.acct(""), json!({ "name": "Mio" }))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["message"], "account.manage");
    let (status, _) = accountant
        .post(
            &a.acct("/invitations"),
            json!({ "email": "x@test.local", "role": "viewer" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = accountant.post(&a.acct("/close"), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = accountant
        .put(
            &a.acct("/shares"),
            json!({ "shares": [{ "personId": a.person_id, "shareBp": 10000 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The accountant is external: in the owner's household they only see themselves.
    let (_, members) = a.get(&a.acct("/members")).await;
    let viewer = find(&members, "role", "viewer").unwrap();
    assert_eq!(viewer["householdRole"], "external");

    // Without balance.view the total is hidden.
    let grant = viewer["grantId"].as_str().unwrap();
    let (status, updated) = a
        .patch(
            &a.acct(&format!("/grants/{grant}")),
            json!({ "permissionOverrides": { "balance.view": false } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    let (_, account) = accountant.get(&a.acct("")).await;
    assert!(account["totalValue"].is_null());

    // A viewer may leave; the owner cannot remove the last holder.
    let (status, _) = accountant
        .delete(&a.acct(&format!("/grants/{grant}")))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = accountant.get(&a.acct("")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let owner_grant = find(&members, "role", "owner").unwrap()["grantId"]
        .as_str()
        .unwrap()
        .to_owned();
    let (status, _) = a.delete(&a.acct(&format!("/grants/{owner_grant}"))).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn restricting_a_co_owner_needs_their_consent() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let b = app.register("Giulia").await;
    let joint = joint_with(&a, &b).await;
    let (_, members) = a.get(&format!("/accounts/{joint}/members")).await;
    let b_grant = find(&members, "role", "co_owner").unwrap()["grantId"]
        .as_str()
        .unwrap()
        .to_owned();

    let (status, request) = a
        .patch(
            &format!("/accounts/{joint}/grants/{b_grant}"),
            json!({ "permissionOverrides": { "plan.edit": false } }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{request}");
    assert_eq!(request["action"], "grant.restrict");
    let (_, account) = b.get(&format!("/accounts/{joint}")).await;
    assert!(
        account["permissions"]
            .as_array()
            .unwrap()
            .contains(&json!("plan.edit"))
    );

    let id = request["id"].as_str().unwrap();
    let (status, _) = b
        .post(
            &format!("/approvals/{id}/decide"),
            json!({ "decision": "approved" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, account) = b.get(&format!("/accounts/{joint}")).await;
    assert!(
        !account["permissions"]
            .as_array()
            .unwrap()
            .contains(&json!("plan.edit"))
    );

    // Giving back is not a restriction: applied at once.
    let (status, member) = a
        .patch(
            &format!("/accounts/{joint}/grants/{b_grant}"),
            json!({ "permissionOverrides": {} }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{member}");
    assert!(
        member["permissions"]
            .as_array()
            .unwrap()
            .contains(&json!("plan.edit"))
    );

    // Roles must fit the account; grants of other accounts are not reachable through this one.
    let (status, _) = a
        .patch(
            &format!("/accounts/{joint}/grants/{b_grant}"),
            json!({ "role": "guardian" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .patch(
            &a.acct(&format!("/grants/{b_grant}")),
            json!({ "permissionOverrides": {} }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // A holder who owns a share is not removed silently.
    let (_, shares) = a.get(&format!("/accounts/{joint}/shares")).await;
    assert_eq!(
        shares["shares"].as_array().unwrap().len(),
        1,
        "no share offered in the invitation"
    );
    let (status, _) = a
        .delete(&format!("/accounts/{joint}/grants/{b_grant}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn invitation_with_a_share_rescales_the_owner() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let b = app.register("Giulia").await;
    let (_, account) = a
        .post(
            "/accounts",
            json!({ "name": "Cointestato", "kind": "joint" }),
        )
        .await;
    let joint = account["id"].as_str().unwrap();

    let (status, _) = a
        .post(
            &format!("/accounts/{joint}/invitations"),
            json!({ "email": b.email, "role": "viewer", "shareBp": 5000 }),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "only co-owners get a share"
    );
    let (status, _) = a
        .post(
            &a.acct("/invitations"),
            json!({ "email": b.email, "role": "co_owner" }),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "no co-owners on a personal account"
    );

    let (status, inv) = a
        .post(
            &format!("/accounts/{joint}/invitations"),
            json!({ "email": b.email, "role": "co_owner", "shareBp": 5000, "accessExpiry": "30d" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    assert!(inv["accessExpiresAt"].is_string());
    let token = inv["token"].as_str().unwrap();
    let (status, _) = b
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, shares) = a.get(&format!("/accounts/{joint}/shares")).await;
    assert_eq!(share_of(&shares, &a.person_id.to_string()), 5000);
    assert_eq!(shares["shares"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn invitations_can_be_listed_revoked_and_declined() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let b = app.register("Giulia").await;
    let (status, inv) = a
        .post(
            &a.acct("/invitations"),
            json!({ "email": "nuovo@test.local", "role": "viewer" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, list) = a.get(&a.acct("/invitations")).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert!(list[0].get("token").is_none(), "the token is never listed");
    let id = inv["id"].as_str().unwrap();
    let (status, _) = a.delete(&a.acct(&format!("/invitations/{id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, preview) = app
        .send(
            Method::GET,
            &format!("/invitations/{}", inv["token"].as_str().unwrap()),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview["status"], "revoked");

    let token = invite(&a, &a.account_id.to_string(), &b.email, "viewer").await;
    let (status, _) = b
        .post(&format!("/invitations/{token}/decline"), json!({}))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = b
        .post(&format!("/invitations/{token}/accept"), json!({}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = app
        .send(
            Method::POST,
            &format!("/invitations/{token}/accept"),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn household_people_and_child_accounts() {
    let app = TestApp::new().await;
    let a = app.register("Marco Rossi").await;

    let (status, household) = a.get("/household").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(household["isAdmin"], true);
    assert_eq!(household["persons"].as_array().unwrap().len(), 1);
    let (status, renamed) = a
        .patch("/household", json!({ "name": "Famiglia Rossi" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["name"], "Famiglia Rossi");

    let (status, _) = a
        .post(
            "/household/persons",
            json!({ "displayName": "Ethan", "kind": "minor" }),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "minors need a birth date"
    );
    let (status, ethan) = a
        .post(
            "/household/persons",
            json!({ "displayName": "Ethan Rossi", "birthDate": "2019-10-05" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{ethan}");
    assert_eq!(ethan["kind"], "minor");
    assert_eq!(ethan["initials"], "ER");
    assert_eq!(ethan["hasLogin"], false);
    let (_, nonna) = a
        .post(
            "/household/persons",
            json!({ "displayName": "Nonna", "kind": "adult" }),
        )
        .await;

    let (status, _) = a
        .post(
            "/accounts",
            json!({ "name": "Conto Ethan", "kind": "child" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .post(
            "/accounts",
            json!({ "name": "Conto Nonna", "kind": "child", "beneficiaryPersonId": nonna["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .post(
            "/accounts",
            json!({ "name": "X", "kind": "personal", "beneficiaryPersonId": ethan["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .post("/accounts", json!({ "name": "X", "kind": "readonly" }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, child) = a
        .post(
            "/accounts",
            json!({ "name": "Conto Ethan", "kind": "child", "beneficiaryPersonId": ethan["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    assert_eq!(child["role"], "guardian");
    let id = child["id"].as_str().unwrap();

    let (status, policy) = a.get(&format!("/accounts/{id}/child-policy")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(policy["withdrawApprovals"], 2);
    assert_eq!(policy["beneficiaryViewAge"], 14);
    assert_eq!(policy["transferAge"], 18);
    assert_eq!(policy["transferNoticeDays"], 90);
    assert_eq!(policy["beneficiary"]["displayName"], "Ethan Rossi");
    assert_eq!(policy["guardians"].as_array().unwrap().len(), 1);

    let body = json!({
        "withdrawApprovals": 1, "beneficiaryViewAge": 14, "transferAge": 18, "transferNoticeDays": 60,
        "targetAmount": 25000, "monthlyContribution": 100
    });
    let (status, policy) = a
        .put(&format!("/accounts/{id}/child-policy"), body.clone())
        .await;
    assert_eq!(status, StatusCode::OK, "{policy}");
    assert_eq!(policy["targetAmount"], json!(25000.0));
    let mut bad = body.clone();
    bad["withdrawApprovals"] = json!(0);
    let (status, _) = a.put(&format!("/accounts/{id}/child-policy"), bad).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a.get(&a.acct("/child-policy")).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "only child accounts have a policy"
    );

    // The child owns the account (100% share) while the creator is guardian.
    let (_, shares) = a.get(&format!("/accounts/{id}/shares")).await;
    assert_eq!(share_of(&shares, ethan["id"].as_str().unwrap()), 10_000);
    let (status, _) = a
        .put(
            &format!("/accounts/{id}/shares"),
            json!({ "shares": [{ "personId": a.person_id, "shareBp": 10000 }] }),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "guardians do not move the child's share"
    );
}

#[tokio::test]
async fn preferences_follow_visible_accounts() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let b = app.register("Giulia").await;

    let (status, prefs) = a.get("/me/preferences").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(prefs["activeAccountId"], a.account_id.to_string());
    assert_eq!(prefs["aiMode"], "cloud_anonymized");

    let (status, _) = a
        .patch("/me/preferences", json!({ "aiMode": "everywhere" }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .patch(
            "/me/preferences",
            json!({ "activeAccountId": b.account_id }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, prefs) = a
        .patch(
            "/me/preferences",
            json!({ "hideAmounts": true, "aiMode": "on_device" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(prefs["hideAmounts"], true);
    assert_eq!(prefs["aiMode"], "on_device");

    // Switching to a shared account moves B into A's household, where B is not admin.
    let joint = joint_with(&a, &b).await;
    let (status, prefs) = b
        .patch("/me/preferences", json!({ "activeAccountId": joint }))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(prefs["activeAccountId"], joint.as_str());
    let (_, household) = b.get("/household").await;
    assert_eq!(household["id"], a.household_id.to_string());
    assert_eq!(household["isAdmin"], false);
    let (status, err) = b.patch("/household", json!({ "name": "Nostra" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["message"], "household.admin");
}

#[tokio::test]
async fn notifications_are_private_and_can_be_marked_read() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let b = app.register("Giulia").await;
    invite(&a, &a.account_id.to_string(), &b.email, "viewer").await;
    invite(
        &a,
        &a.account_id.to_string(),
        &format!("x{}", b.email),
        "viewer",
    )
    .await;

    let (_, notes) = b.get("/notifications?unread=true").await;
    assert_eq!(notes.as_array().unwrap().len(), 1);
    let id = notes[0]["id"].as_str().unwrap();
    let (status, _) = a
        .post(&format!("/notifications/{id}/read"), json!({}))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "someone else's notification");
    let (status, _) = b
        .post(&format!("/notifications/{id}/read"), json!({}))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, notes) = b.get("/notifications?unread=true").await;
    assert!(notes.as_array().unwrap().is_empty());
    let (_, notes) = b.get("/notifications").await;
    assert_eq!(notes[0]["read"], true);
    let (status, _) = b.post("/notifications/read-all", json!({})).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn accounts_can_be_renamed_by_managers() {
    let app = TestApp::new().await;
    let a = app.register("Marco").await;
    let (status, account) = a
        .patch(
            &a.acct(""),
            json!({ "name": "Il mio conto", "color": "tertiary" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(account["name"], "Il mio conto");
    assert_eq!(account["color"], "tertiary");
    let (status, _) = a.patch(&a.acct(""), json!({ "name": "" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (_, audit) = a.get(&a.acct("/audit")).await;
    assert_eq!(audit[0]["action"], "account.updated");
    assert_eq!(audit[0]["actor"]["displayName"], "Marco");
}
