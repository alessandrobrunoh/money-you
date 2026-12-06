//! Italian texts of the emails the app sends. Each function returns `(subject, body_text)`.

const SIGNATURE: &str = "— Il team di Money You";

/// Link to confirm the address given at registration (valid 48 hours).
pub fn verify_email(app_url: &str, token: &str) -> (String, String) {
    (
        "Conferma il tuo indirizzo email".into(),
        format!(
            "Ciao,\n\n\
             per completare la registrazione a Money You conferma il tuo indirizzo email aprendo questo link:\n\n\
             {app_url}/verify-email?token={token}\n\n\
             Il link scade tra 48 ore. Se non hai creato tu l'account, ignora questo messaggio.\n\n\
             {SIGNATURE}\n"
        ),
    )
}

/// Link to choose a new password (valid 1 hour, single use).
pub fn reset_password(app_url: &str, token: &str) -> (String, String) {
    (
        "Reimposta la password di Money You".into(),
        format!(
            "Ciao,\n\n\
             abbiamo ricevuto una richiesta di reimpostare la password del tuo account. Per sceglierne una nuova apri \
             questo link:\n\n\
             {app_url}/reset-password?token={token}\n\n\
             Il link scade tra un'ora e si può usare una sola volta. Se non hai chiesto tu il ripristino, ignora questo \
             messaggio: la password resta invariata.\n\n\
             {SIGNATURE}\n"
        ),
    )
}

/// Notice after the password was reset through the email link: every device was signed out.
pub fn password_reset_done(app_url: &str) -> (String, String) {
    (
        "La tua password è stata cambiata".into(),
        format!(
            "Ciao,\n\n\
             la password del tuo account Money You è stata appena reimpostata e tutti i dispositivi sono stati \
             disconnessi.\n\n\
             Se non sei stato tu, reimposta subito la password da {app_url}/login e controlla gli accessi in \
             Impostazioni › Sicurezza.\n\n\
             {SIGNATURE}\n"
        ),
    )
}

/// Security notice: two-step verification was turned off.
pub fn totp_disabled(app_url: &str) -> (String, String) {
    (
        "Verifica in due passaggi disattivata".into(),
        format!(
            "Ciao,\n\n\
             la verifica in due passaggi del tuo account Money You è stata disattivata. Da ora per accedere basta la \
             password.\n\n\
             Se non sei stato tu, accedi da {app_url}/login, cambia la password e riattiva la verifica.\n\n\
             {SIGNATURE}\n"
        ),
    )
}

/// Security notice: a recovery code was used to sign in.
pub fn recovery_code_used(app_url: &str, remaining: u64) -> (String, String) {
    (
        "Accesso con un codice di recupero".into(),
        format!(
            "Ciao,\n\n\
             qualcuno ha appena effettuato l'accesso al tuo account Money You con un codice di recupero. Ti restano \
             {remaining} codici inutilizzati.\n\n\
             Se non sei stato tu, accedi da {app_url}/login, cambia la password e rigenera i codici di recupero.\n\n\
             {SIGNATURE}\n"
        ),
    )
}

/// Invitation to an account: `inviter` invites to `account` of `household` with a role label ("cointestatario").
pub fn invitation(
    app_url: &str,
    token: &str,
    inviter: &str,
    account: &str,
    household: &str,
    role: &str,
    days: i64,
) -> (String, String) {
    (
        format!("{inviter} ti invita su Money You"),
        format!(
            "Ciao,\n\n\
             {inviter} ti ha invitato come {role} sul conto «{account}» della famiglia «{household}» su Money You.\n\n\
             Per vedere l'invito e accettarlo apri questo link:\n\n\
             {app_url}/invitations/{token}\n\n\
             Se non hai ancora un account potrai crearlo con questo indirizzo email. Il link scade tra {days} giorni \
             e si può usare una sola volta. Se non conosci chi ti ha invitato, ignora questo messaggio.\n\n\
             {SIGNATURE}\n"
        ),
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn links_point_at_the_web_app() {
        let (subject, body) = super::verify_email("https://app.example", "abc");
        assert_eq!(subject, "Conferma il tuo indirizzo email");
        assert!(body.contains("https://app.example/verify-email?token=abc\n"));
        let (_, body) = super::reset_password("https://app.example", "xyz");
        assert!(body.contains("https://app.example/reset-password?token=xyz\n"));
        let (subject, body) = super::invitation("https://app.example", "tok", "Marco", "Casa", "Rossi", "ospite", 7);
        assert_eq!(subject, "Marco ti invita su Money You");
        assert!(body.contains("https://app.example/invitations/tok\n"));
    }
}
