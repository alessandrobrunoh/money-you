import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Media } from '../../../../shared/ui/media/media';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { authErrorMessage } from '../../data/auth-errors';

type VerifyState = 'checking' | 'ok' | 'failed' | 'missing';

/**
 * Conferma email — the emailed link `/verify-email?token=…`. Calls `POST /auth/verify-email` once on open and
 * shows the outcome; a signed-in user whose link failed can ask for a new one (`POST /auth/verify-email/resend`).
 */
@Component({
  selector: 'mu-verify-email-page',
  imports: [BottomActions, Button, Callout, Card, ListIcon, Media, Page, RouterLink, TopAppBar],
  templateUrl: './verify-email-page.html',
  styleUrl: './verify-email-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerifyEmailPage implements OnInit {
  private readonly session = inject(SessionService);

  /** `?token=` from the email link (router input binding). */
  readonly token = input<string>();

  protected readonly state = signal<VerifyState>('checking');
  protected readonly error = signal<string | null>(null);
  protected readonly resendBusy = signal(false);
  protected readonly resendNote = signal<string | null>(null);

  protected readonly signedIn = this.session.isAuthenticated;
  protected readonly alreadyVerified = computed(() => this.session.me()?.user.emailVerified ?? false);
  protected readonly email = computed(() => this.session.me()?.user.email ?? '');
  protected readonly canResend = computed(
    () => (this.state() === 'failed' || this.state() === 'missing') && this.signedIn() && !this.alreadyVerified(),
  );

  ngOnInit(): void {
    void this.verify();
  }

  private async verify(): Promise<void> {
    const token = this.token();
    if (!token) {
      this.state.set('missing');
      return;
    }
    try {
      await this.session.verifyEmail(token);
      this.state.set('ok');
    } catch (err) {
      this.error.set(authErrorMessage(err, 'token'));
      this.state.set('failed');
    }
  }

  protected async resend(): Promise<void> {
    if (this.resendBusy()) return;
    this.resendBusy.set(true);
    this.resendNote.set(null);
    try {
      await this.session.resendVerification();
      this.resendNote.set(`Ti abbiamo mandato un nuovo link a ${this.email()}.`);
    } catch (err) {
      const e = ApiError.from(err);
      if (e.status === 409) {
        await this.session.loadMe().catch(() => undefined);
        this.resendNote.set("L'indirizzo è già confermato.");
      } else {
        this.resendNote.set(authErrorMessage(err));
      }
    } finally {
      this.resendBusy.set(false);
    }
  }
}
