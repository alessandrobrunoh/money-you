import { formatDateTime, formatDay } from '../../../shared/format/dates';
import { DeviceSession, SecurityEvent } from '../../../core/auth/session';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../shared/ui/tone/tone';

/** Status card of 1.8: protection level from what is really on. */
export interface ProtectionLevel {
  title: string;
  summary: string;
  tone: Extract<MuTone, 'success' | 'warning' | 'error'>;
}

export function protectionLevel(state: { totp: boolean; pin: boolean; emailVerified: boolean }): ProtectionLevel {
  const active = [state.totp && 'verifica in due passaggi', state.pin && 'PIN'].filter(Boolean) as string[];
  const summary = active.length
    ? `${active.join(' e ')} ${active.length > 1 ? 'attivi' : 'attiva'}`.replace(/^./, (c) => c.toUpperCase())
    : 'Solo password';
  const withEmail = state.emailVerified ? summary : `${summary} · email da confermare`;
  if (state.totp) return { title: 'Protezione alta', summary: withEmail, tone: 'success' };
  if (state.pin || state.emailVerified) return { title: 'Protezione media', summary: withEmail, tone: 'warning' };
  return { title: 'Protezione bassa', summary: withEmail, tone: 'error' };
}

/** "Chrome su macOS" from a user agent, as the session list names devices. */
export function deviceFromUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Dispositivo sconosciuto';
  const browser = /edg\//i.test(ua)
    ? 'Edge'
    : /chrome/i.test(ua)
      ? 'Chrome'
      : /firefox/i.test(ua)
        ? 'Firefox'
        : /safari/i.test(ua)
          ? 'Safari'
          : /curl/i.test(ua)
            ? 'curl'
            : 'Browser';
  const os = /iphone|ipad/i.test(ua)
    ? 'iOS'
    : /android/i.test(ua)
      ? 'Android'
      : /mac os/i.test(ua)
        ? 'macOS'
        : /windows/i.test(ua)
          ? 'Windows'
          : /linux/i.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} su ${os}` : browser;
}

/** "ora" · "12 min fa" · "3 h fa" · "2 giorni fa" · "6 dic". */
export function relativeTime(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return 'ora';
  if (minutes < 60) return `${minutes} min fa`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h fa`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? 'ieri' : `${days} giorni fa`;
  return formatDay(iso);
}

// ---------- 1.8 security log ----------

export interface SecurityEventRow {
  id: string;
  headline: string;
  supporting: string;
  icon: string;
  tone: MuTone;
}

const EVENTS: Record<string, { label: string; icon: string; tone: MuTone }> = {
  register: { label: 'Account creato', icon: 'person_add', tone: 'primary' },
  login: { label: 'Accesso', icon: 'login', tone: 'secondary' },
  login_failed: { label: 'Password errata', icon: 'gpp_bad', tone: 'warning' },
  mfa_challenge: { label: 'Chiesto il secondo fattore', icon: 'phonelink_lock', tone: 'secondary' },
  mfa_failed: { label: 'Codice errato', icon: 'gpp_bad', tone: 'warning' },
  account_locked: { label: 'Account bloccato per troppi tentativi', icon: 'lock_clock', tone: 'error' },
  refresh_reuse: { label: 'Sessione chiusa: accesso sospetto', icon: 'gpp_maybe', tone: 'error' },
  session_revoked: { label: 'Dispositivo disconnesso', icon: 'phonelink_erase', tone: 'secondary' },
  strong_auth_failed: { label: 'Conferma identità non riuscita', icon: 'gpp_bad', tone: 'warning' },
  password_changed: { label: 'Password cambiata', icon: 'password', tone: 'primary' },
  password_reset_requested: { label: 'Chiesto il reset della password', icon: 'mail', tone: 'secondary' },
  password_reset: { label: 'Password reimpostata', icon: 'lock_reset', tone: 'primary' },
  email_verified: { label: 'Email confermata', icon: 'mark_email_read', tone: 'success' },
  totp_enabled: { label: 'Verifica in due passaggi attivata', icon: 'verified_user', tone: 'success' },
  totp_disabled: { label: 'Verifica in due passaggi disattivata', icon: 'remove_moderator', tone: 'warning' },
  totp_disable_failed: { label: 'Tentativo di disattivare la verifica', icon: 'gpp_bad', tone: 'warning' },
  recovery_code_used: { label: 'Usato un codice di recupero', icon: 'password', tone: 'warning' },
  recovery_codes_regenerated: { label: 'Nuovi codici di recupero', icon: 'autorenew', tone: 'primary' },
};

export function securityEventRow(e: SecurityEvent): SecurityEventRow {
  const meta = EVENTS[e.kind] ?? { label: e.kind, icon: 'info', tone: 'secondary' as MuTone };
  let headline = meta.label;
  if (e.kind === 'login' && e.detail?.['mfa'] === 'recovery_code') headline = 'Accesso con codice di recupero';
  else if (e.kind === 'login' && e.detail?.['mfa'] === 'totp') headline = 'Accesso con verifica in due passaggi';
  const when = formatDateTime(e.createdAt, { weekday: false });
  return { id: e.id, headline, supporting: `${when} · ${deviceFromUserAgent(e.userAgent)}`, icon: meta.icon, tone: meta.tone };
}

// ---------- 1.9 devices ----------

export interface DeviceRow {
  id: string;
  name: string;
  where: string;
  icon: string;
  shape: ShapeName;
  current: boolean;
}

export function deviceRow(s: DeviceSession): DeviceRow {
  const icon = s.platform === 'ios' || s.platform === 'android' ? 'smartphone' : s.platform === 'desktop' ? 'computer' : 'devices';
  const since = s.current ? 'ora' : relativeTime(s.lastSeenAt);
  return {
    id: s.id,
    name: s.current ? `${s.deviceName} · questo` : s.deviceName,
    where: [s.location, since].filter(Boolean).join(' · '),
    icon,
    shape: s.current ? 'circle' : 'square',
    current: s.current,
  };
}
