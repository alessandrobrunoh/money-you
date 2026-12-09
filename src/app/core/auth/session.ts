import { HttpBackend, HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { ApiClient, api } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { MeAccount, Me, MfaChallenge, Permission, TokenResponse } from '../api/models';
import { OfflineCache } from '../offline/offline-cache';
import { OfflineStatus } from '../offline/offline-status';
import { StoredTokens, tokenStorage, tokenUserId } from './token-storage';

export type LoginResult = { kind: 'ok' } | { kind: 'mfa'; mfaToken: string };

/** `GET /auth/sessions`: one signed-in device (1.9). */
export interface DeviceSession {
  id: string;
  deviceName: string;
  /** `web`, `ios`, `android`, `desktop`. */
  platform: string;
  location: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** `GET /auth/security-events`: one entry of the user's security log (1.8), newest first. */
export interface SecurityEvent {
  id: string;
  /** `login`, `login_failed`, `password_changed`, `totp_enabled`, … (see the backend DTO). */
  kind: string;
  ip: string | null;
  userAgent: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

/** `POST /auth/totp/setup`: the new secret, to add to an authenticator app. */
export interface TotpSetup {
  /** Base32, for manual entry. */
  secret: string;
  otpauthUri: string;
  digits: number;
  period: number;
}

/**
 * The device PIN (D8: it never leaves the device). Only a salted PBKDF2 hash is stored, per user, in
 * `localStorage`; the onboarding feature (`DeviceLock`) writes it, the session reads it to lock the app when it is
 * reopened or resumed.
 */
export interface DevicePin {
  /** Base64 salt and PBKDF2-SHA256 hash. */
  salt: string;
  hash: string;
  iterations: number;
  /** Lock again after the app has been in the background this long (0 = as soon as it is hidden). */
  lockAfterSeconds: number;
}

const DEVICE_PINS_KEY = 'mu.device-pins';

export const devicePins = {
  read(userId: string | null | undefined): DevicePin | null {
    if (!userId) return null;
    try {
      const all = JSON.parse(localStorage.getItem(DEVICE_PINS_KEY) ?? '{}') as Record<string, DevicePin>;
      return all[userId] ?? null;
    } catch {
      return null;
    }
  },

  write(userId: string, pin: DevicePin | null): void {
    try {
      const all = JSON.parse(localStorage.getItem(DEVICE_PINS_KEY) ?? '{}') as Record<string, DevicePin>;
      if (pin) all[userId] = pin;
      else delete all[userId];
      localStorage.setItem(DEVICE_PINS_KEY, JSON.stringify(all));
    } catch {
      // Storage blocked: the PIN cannot be kept on this device.
    }
  },
};

/** Pages reachable while the device is locked (the unlock screen and the ways out of it). */
const LOCK_FREE = /^\/(unlock|profiles|login|register|forgot-password|reset-password|verify-email)(\/|\?|$)/;

function deviceInfo() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = /android/i.test(ua) ? 'android' : /iphone|ipad/i.test(ua) ? 'ios' : 'web';
  const browser = /edg\//i.test(ua) ? 'Edge' : /chrome/i.test(ua) ? 'Chrome' : /firefox/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'Browser';
  const os = /mac os/i.test(ua) ? 'macOS' : /windows/i.test(ua) ? 'Windows' : /android/i.test(ua) ? 'Android' : /iphone|ipad/i.test(ua) ? 'iOS' : /linux/i.test(ua) ? 'Linux' : '';
  return { deviceName: os ? `${browser} su ${os}` : browser, platform };
}

/**
 * The signed-in user: tokens, `/auth/me`, the active account and permission checks.
 *
 * - `restore()` runs at startup (see `app.config.ts`): it reloads `/auth/me` if tokens are stored.
 * - `refresh()` is single-flight; `authInterceptor` calls it on a 401 and retries the request once.
 * - Switching account persists the choice in `/me/preferences`, so other devices open on the same account.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly client = inject(ApiClient);
  private readonly router = inject(Router);
  /** Bypasses interceptors: used for refresh so it can't loop through `authInterceptor`. */
  private readonly rawHttp = new HttpClient(inject(HttpBackend));
  private readonly offlineCache = inject(OfflineCache);
  private readonly offlineStatus = inject(OfflineStatus);

  private readonly tokens = signal<StoredTokens | null>(tokenStorage.read());
  readonly me = signal<Me | null>(null);
  /** The account the app works on; follows `/auth/me` and `switchAccount`. */
  readonly activeAccountId = signal<string | null>(null);

  readonly isAuthenticated = computed(() => this.tokens() !== null && this.me() !== null);
  readonly accessToken = computed(() => this.tokens()?.accessToken ?? null);
  /** The user the stored tokens belong to (`sub` of the access token), known before `/auth/me` answers. */
  readonly userId = computed(() => tokenUserId(this.tokens()?.accessToken));

  /** True when the stored access token is expired or about to be (30 s margin for clock skew and latency). */
  accessTokenStale(): boolean {
    const t = this.tokens();
    return t !== null && t.expiresAt - 30_000 <= Date.now();
  }
  readonly activeAccount = computed<MeAccount | null>(() => {
    const me = this.me();
    return me?.accounts.find((a) => a.id === this.activeAccountId()) ?? me?.accounts[0] ?? null;
  });

  /** Unused recovery codes (`/auth/me` sends `recoveryCodesRemaining`). */
  readonly recoveryCodesRemaining = computed(() => this.me()?.user.recoveryCodesRemaining ?? 0);

  /**
   * The device PIN lock (1.7): true while a saved session waits for the PIN, after a reopen or a resume. While
   * locked, every navigation outside the unlock screen is redirected to `/unlock?returnUrl=…`.
   */
  readonly locked = signal(false);
  private hiddenAt: number | null = null;

  private refreshing: Promise<boolean> | null = null;

  constructor() {
    this.router.events.pipe(filter((e) => e instanceof NavigationStart)).subscribe((e) => {
      if (!this.locked() || LOCK_FREE.test(e.url)) return;
      void this.router.navigate(['/unlock'], { queryParams: { returnUrl: e.url } });
    });
    if (typeof window !== 'undefined') {
      // Back online after using cached data: refresh tokens and profile now (a revoked session ends here).
      window.addEventListener('online', () => {
        if (this.tokens()) void this.loadMe().catch(() => undefined);
      });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => this.onVisibilityChange());
    }
  }

  /** The PIN saved on this device for the signed-in user, if any. */
  devicePin(): DevicePin | null {
    return devicePins.read(this.me()?.user.id);
  }

  /** Lock now (only when a PIN is set on this device) and show the unlock screen. */
  lock(): void {
    if (!this.isAuthenticated() || !this.devicePin()) return;
    this.locked.set(true);
    const url = this.router.url;
    if (!LOCK_FREE.test(url)) void this.router.navigate(['/unlock'], { queryParams: { returnUrl: url } });
  }

  /** Called by the unlock screen once the PIN has been checked. */
  unlock(): void {
    this.locked.set(false);
  }

  private onVisibilityChange(): void {
    if (document.visibilityState === 'hidden') {
      this.hiddenAt = Date.now();
      return;
    }
    const pin = this.devicePin();
    const hiddenAt = this.hiddenAt;
    this.hiddenAt = null;
    if (pin && hiddenAt !== null && Date.now() - hiddenAt >= pin.lockAfterSeconds * 1000) this.lock();
  }

  /** Whether the caller holds `permission` on the active account (or on `accountId`). */
  can(permission: Permission, accountId?: string): boolean {
    const id = accountId ?? this.activeAccountId();
    return this.me()?.accounts.find((a) => a.id === id)?.permissions.includes(permission) ?? false;
  }

  /** Startup: reload the profile if a session is stored. Never throws. */
  async restore(): Promise<void> {
    if (!this.tokens()) return;
    const userId = this.userId();
    if (userId) await this.offlineCache.claim(userId);
    try {
      // Offline, `/auth/me` comes from the encrypted cache, so the user stays signed in (see `offlineInterceptor`).
      await this.loadMe();
      // Reopening the app with a saved session asks for the device PIN first (D8).
      if (this.devicePin()) this.locked.set(true);
    } catch (err) {
      // Offline with nothing cached: keep the tokens for when the network is back.
      if (ApiError.from(err).code !== 'network') this.clear();
    }
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const res = await this.client.post<TokenResponse | MfaChallenge>('/auth/login', { email, password, ...deviceInfo() });
    if ('mfaRequired' in res && res.mfaRequired) return { kind: 'mfa', mfaToken: res.mfaToken };
    await this.start(res as TokenResponse);
    return { kind: 'ok' };
  }

  /** Second step of a login with two-factor authentication: a TOTP `code` or a `recoveryCode`. */
  async loginMfa(mfaToken: string, proof: { code: string } | { recoveryCode: string }): Promise<void> {
    const res = await this.client.post<TokenResponse>('/auth/login/mfa', { mfaToken, ...proof });
    await this.start(res);
  }

  async register(input: { email: string; password: string; displayName: string; householdName?: string }): Promise<void> {
    const res = await this.client.post<TokenResponse>('/auth/register', { ...input, ...deviceInfo() });
    await this.start(res);
  }

  /** Confirm identity for sensitive actions (approvals, closing accounts…): valid a few minutes on this session. */
  async strongAuth(proof: { password: string } | { code: string }): Promise<void> {
    await this.client.post('/auth/strong-auth', proof);
    this.me.update((m) => (m ? { ...m, strongAuthValid: true } : m));
  }

  // ---------- password and email (public links) ----------

  /** Ask for a reset link. The server always answers 202, whether or not the address is registered. */
  async forgotPassword(email: string): Promise<void> {
    await this.client.post('/auth/password/forgot', { email });
  }

  /** Set a new password from the emailed link; every device is signed out. */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    await this.client.post('/auth/password/reset', { token, newPassword });
  }

  /** Confirm the address from the emailed link; refreshes `/auth/me` when signed in. */
  async verifyEmail(token: string): Promise<void> {
    await this.client.post('/auth/verify-email', { token });
    if (this.isAuthenticated()) await this.loadMe().catch(() => undefined);
  }

  /** Send a new verification link (one per minute; 409 when already verified). */
  async resendVerification(): Promise<void> {
    await this.client.post('/auth/verify-email/resend');
  }

  /** Change the password; the server signs out the other devices. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.client.post('/auth/password', { currentPassword, newPassword });
  }

  // ---------- two-step verification ----------

  /** Start enrolment (needs strong auth): a fresh secret to add to the authenticator app. */
  totpSetup(): Promise<TotpSetup> {
    return this.client.post<TotpSetup>('/auth/totp/setup');
  }

  /** First code from the app: turns two-step verification on and returns the recovery codes (shown once). */
  async totpConfirm(code: string): Promise<string[]> {
    const res = await this.client.post<{ recoveryCodes: string[] }>('/auth/totp/confirm', { code });
    await this.loadMe();
    return res.recoveryCodes;
  }

  /** Turn two-step verification off (needs strong auth plus a current code or the password). */
  async totpDisable(proof: { code: string } | { password: string }): Promise<void> {
    await this.client.post('/auth/totp/disable', proof);
    await this.loadMe();
  }

  /** Replace every recovery code with new ones (needs strong auth). */
  async regenerateRecoveryCodes(): Promise<string[]> {
    const res = await this.client.post<{ recoveryCodes: string[] }>('/auth/recovery-codes/regenerate');
    await this.loadMe();
    return res.recoveryCodes;
  }

  // ---------- devices and security log ----------

  sessions(): Promise<DeviceSession[]> {
    return this.client.get<DeviceSession[]>('/auth/sessions');
  }

  revokeSession(id: string): Promise<void> {
    return this.client.delete(`/auth/sessions/${id}`);
  }

  revokeOtherSessions(): Promise<void> {
    return this.client.post('/auth/sessions/revoke-others');
  }

  securityEvents(limit = 50): Promise<SecurityEvent[]> {
    return this.client.get<SecurityEvent[]>('/auth/security-events', { limit });
  }

  async logout(): Promise<void> {
    try {
      if (this.tokens()) await this.client.post('/auth/logout');
    } catch {
      // The session may already be gone; sign out locally anyway.
    }
    this.clear();
    await this.router.navigateByUrl('/login', { replaceUrl: true });
  }

  async loadMe(): Promise<Me> {
    const me = await this.client.get<Me>('/auth/me');
    this.me.set(me);
    const current = this.activeAccountId();
    if (!current || !me.accounts.some((a) => a.id === current)) this.activeAccountId.set(me.activeAccountId);
    return me;
  }

  async switchAccount(accountId: string): Promise<void> {
    this.activeAccountId.set(accountId);
    try {
      await this.client.patch('/me/preferences', { activeAccountId: accountId });
    } catch {
      // Keep the local choice; the server copy is only a convenience across devices.
    }
  }

  /**
   * Exchange the refresh token for new tokens. Concurrent callers share one request. Returns false (and clears the
   * session) when the refresh token is no longer valid.
   */
  refresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing;
    const current = this.tokens();
    if (!current) return Promise.resolve(false);
    this.refreshing = firstValueFrom(
      this.rawHttp.post<TokenResponse>(api('/auth/refresh'), { refreshToken: current.refreshToken }),
    )
      .then((res) => {
        this.tokens.set(tokenStorage.write(res));
        return true;
      })
      .catch((err) => {
        const e = ApiError.from(err);
        // Offline: keep the session and let the caller fail; anything else means the session is over.
        if (e.code !== 'network') this.clear();
        return false;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /** Called when the session can't be recovered: back to the login page, keeping where the user was. */
  async expire(): Promise<void> {
    const returnUrl = this.router.url;
    this.clear();
    await this.router.navigate(['/login'], { queryParams: returnUrl && returnUrl !== '/login' ? { returnUrl } : {} });
  }

  private async start(res: TokenResponse): Promise<void> {
    this.tokens.set(tokenStorage.write(res));
    this.activeAccountId.set(null);
    this.locked.set(false);
    // Another user's offline cache (and key) must not survive this user signing in.
    const userId = this.userId();
    if (userId) await this.offlineCache.claim(userId);
    await this.loadMe();
  }

  /**
   * End the session on this device: tokens, profile and the encrypted offline cache with its key (logout, revoked
   * session, refresh refused, account gone).
   */
  private clear(): void {
    tokenStorage.clear();
    this.tokens.set(null);
    this.me.set(null);
    this.activeAccountId.set(null);
    this.locked.set(false);
    this.offlineStatus.reset();
    void this.offlineCache.wipe();
  }
}
