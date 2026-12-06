import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { ProgressRing } from '../../../../shared/charts';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Checkbox } from '../../../../shared/ui/checkbox/checkbox';
import { CodeInput } from '../../../../shared/ui/code-input/code-input';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';

const PERIOD = 30;

/**
 * 1.5 Verifica in due passaggi — 6-digit authenticator code (autofocused) with a live 30 s
 * countdown ring; when it runs out a new code period starts. "Verifica" → `/profiles`.
 */
@Component({
  selector: 'mu-two-factor-page',
  imports: [
    BottomActions,
    Button,
    Card,
    Checkbox,
    CodeInput,
    List,
    ListIcon,
    ListItem,
    Page,
    ProgressRing,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './two-factor-page.html',
  styleUrl: './two-factor-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TwoFactorPage {
  private readonly router = inject(Router);
  private readonly codeInput = viewChild.required(CodeInput);

  /** Mock: the mockup shows five digits already typed, the cursor on the last box. */
  protected readonly code = signal('48291');
  protected readonly seconds = signal(18);
  protected readonly remember = signal(true);
  protected readonly error = signal(false);
  protected readonly status = signal('');

  protected readonly period = PERIOD;
  protected readonly complete = computed(() => this.code().length === 6);

  constructor() {
    const timer = setInterval(() => this.tick(), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    afterNextRender(() => this.codeInput().focus());
  }

  private tick(): void {
    const next = this.seconds() - 1;
    if (next > 0) {
      this.seconds.set(next);
      return;
    }
    // New 30 s window: the authenticator shows a new code, the old one is no longer valid.
    this.seconds.set(PERIOD);
    if (this.code() && !this.complete()) {
      this.code.set('');
      this.status.set('Codice scaduto: inserisci quello nuovo.');
    }
  }

  protected onInput(): void {
    this.error.set(false);
    this.status.set('');
  }

  protected verify(): void {
    if (!this.complete()) {
      this.error.set(true);
      this.status.set('Inserisci tutte e 6 le cifre.');
      this.codeInput().focus();
      return;
    }
    void this.router.navigateByUrl('/profiles');
  }

  protected useMethod(name: string): void {
    this.status.set(`${name}: richiesta inviata (demo).`);
  }
}
