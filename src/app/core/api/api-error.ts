import { HttpErrorResponse } from '@angular/common/http';

/**
 * An error returned by the Money You API: `{ "error": { "code", "message", "details?" } }`.
 *
 * `code` is one of `bad_request`, `validation_failed`, `unauthorized`, `forbidden`, `not_found`, `conflict`,
 * `too_many_requests`, `internal`, or `network` when the server could not be reached. For `forbidden`, `message`
 * is the missing permission key (e.g. `plan.approve`) or `strong_auth_required`.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** The server wants a recent password/TOTP confirmation before this action (`POST /auth/strong-auth`). */
  get needsStrongAuth(): boolean {
    return this.status === 403 && this.message === 'strong_auth_required';
  }

  /**
   * Field errors of a 422, flattened to `{ field: "first message" }`. Each field holds a list of either
   * `{ code, message }` objects (validator output) or plain message strings (hand-written checks).
   */
  get fieldErrors(): Record<string, string> {
    if (this.code !== 'validation_failed' || !this.details || typeof this.details !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [field, value] of Object.entries(this.details as Record<string, unknown>)) {
      const first = Array.isArray(value) ? value[0] : value;
      if (typeof first === 'string' && first) {
        out[field] = first;
        continue;
      }
      const msg = first && typeof first === 'object' ? (first as { message?: string; code?: string }) : undefined;
      out[field] = msg?.message ?? msg?.code ?? 'non valido';
    }
    return out;
  }

  static from(err: unknown): ApiError {
    if (err instanceof ApiError) return err;
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0) return new ApiError(0, 'network', 'Server non raggiungibile');
      const body = err.error as { error?: { code?: string; message?: string; details?: unknown } } | null;
      const e = body?.error;
      return new ApiError(err.status, e?.code ?? `http_${err.status}`, e?.message ?? err.message, e?.details);
    }
    return new ApiError(0, 'unknown', err instanceof Error ? err.message : String(err));
  }
}

/** A short Italian message for showing an API error to the user. */
export function errorMessage(err: unknown): string {
  const e = ApiError.from(err);
  switch (e.code) {
    case 'network':
      return 'Connessione assente. Riprova tra poco.';
    case 'unauthorized':
      return 'Sessione scaduta. Accedi di nuovo.';
    case 'forbidden':
      if (e.needsStrongAuth) return 'Conferma la tua identità per continuare.';
      if (e.message === 'invalid_credentials') return 'Password non corretta.';
      return 'Non hai i permessi per questa azione.';
    case 'invalid_credentials':
      return 'Email o password non corrette.';
    case 'not_found':
      return 'Elemento non trovato.';
    case 'validation_failed':
      return Object.values(e.fieldErrors)[0] ?? 'Controlla i dati inseriti.';
    case 'too_many_requests':
      return 'Troppi tentativi. Riprova più tardi.';
    case 'conflict':
    case 'bad_request':
      return e.message;
    default:
      return 'Qualcosa è andato storto. Riprova.';
  }
}
