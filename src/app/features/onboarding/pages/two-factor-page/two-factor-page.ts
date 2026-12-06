import { ChangeDetectionStrategy, Component } from '@angular/core';

/** 1.5 Verifica in due passaggi — placeholder, to be implemented from the mockup. */
@Component({
  selector: 'mu-two-factor-page',
  templateUrl: './two-factor-page.html',
  styleUrl: './two-factor-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TwoFactorPage {}
