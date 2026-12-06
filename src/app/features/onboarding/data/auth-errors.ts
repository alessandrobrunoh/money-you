import { ApiError, errorMessage } from '../../../core/api/api-error';

/** Minimum password length accepted by `/auth/register`, `/auth/password` and `/auth/password/reset`. */
export const MIN_PASSWORD = 10;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** "tra 3 minuti" / "tra 40 secondi" from a 429's `details.retryAfter`. */
function retryText(e: ApiError): string {
  const seconds = Number((e.details as { retryAfter?: number } | undefined)?.retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) return 'più tardi';
  if (seconds < 60) return `tra ${Math.ceil(seconds)} secondi`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `tra ${minutes} ${minutes === 1 ? 'minuto' : 'minuti'}`;
  const hours = Math.ceil(minutes / 60);
  return `tra ${hours} ${hours === 1 ? 'ora' : 'ore'}`;
}

/**
 * Italian text for the sign-in flows, where a 401 means wrong credentials or code (not an expired session) and a
 * 429 carries how long to wait.
 */
export function authErrorMessage(err: unknown, context: 'login' | 'code' | 'register' | 'token' = 'login'): string {
  const e = ApiError.from(err);
  if (e.status === 401) return context === 'code' ? 'Codice non valido o scaduto.' : 'Email o password non corrette.';
  if (e.status === 429) return `Troppi tentativi. Riprova ${retryText(e)}.`;
  if (e.status === 409 && context === 'register') return 'Esiste già un account con questa email.';
  if (e.status === 400 && context === 'token') return 'Il link non è valido o è scaduto.';
  if (e.code === 'validation_failed') {
    const fields = e.fieldErrors;
    if (fields['password'] || fields['newPassword']) return `La password deve avere almeno ${MIN_PASSWORD} caratteri.`;
    if (fields['email']) return 'Inserisci un indirizzo email valido.';
    if (fields['code'] || fields['recoveryCode']) return 'Codice non valido.';
  }
  return errorMessage(err);
}
