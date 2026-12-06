import { HttpBackend, HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiClient, api } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { MeAccount, Me, MfaChallenge, Permission, TokenResponse } from '../api/models';
import { StoredTokens, tokenStorage } from './token-storage';

export type LoginResult = { kind: 'ok' } | { kind: 'mfa'; mfaToken: string };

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

  private readonly tokens = signal<StoredTokens | null>(tokenStorage.read());
  readonly me = signal<Me | null>(null);
  /** The account the app works on; follows `/auth/me` and `switchAccount`. */
  readonly activeAccountId = signal<string | null>(null);

  readonly isAuthenticated = computed(() => this.tokens() !== null && this.me() !== null);
  readonly accessToken = computed(() => this.tokens()?.accessToken ?? null);
  readonly activeAccount = computed<MeAccount | null>(() => {
    const me = this.me();
    return me?.accounts.find((a) => a.id === this.activeAccountId()) ?? me?.accounts[0] ?? null;
  });

  private refreshing: Promise<boolean> | null = null;

  /** Whether the caller holds `permission` on the active account (or on `accountId`). */
  can(permission: Permission, accountId?: string): boolean {
    const id = accountId ?? this.activeAccountId();
    return this.me()?.accounts.find((a) => a.id === id)?.permissions.includes(permission) ?? false;
  }

  /** Startup: reload the profile if a session is stored. Never throws. */
  async restore(): Promise<void> {
    if (!this.tokens()) return;
    try {
      await this.loadMe();
    } catch {
      this.clear();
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

  async logout(): Promise<void> {
    try {
      if (this.tokens()) await this.client.post('/auth/logout');
    } catch {
      // The session may already be gone; sign out locally anyway.
    }
    this.clear();
    await this.router.navigateByUrl('/login');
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
    await this.loadMe();
  }

  private clear(): void {
    tokenStorage.clear();
    this.tokens.set(null);
    this.me.set(null);
    this.activeAccountId.set(null);
  }
}
