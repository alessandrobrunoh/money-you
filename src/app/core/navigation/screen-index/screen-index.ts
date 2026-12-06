import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SCREENS } from '../screens';
import { Icon } from '../../../shared/ui/icon/icon';

const SECTIONS: Record<string, string> = {
  '1': 'Onboarding, accesso e sicurezza',
  '2': 'Home e analisi',
  '3': 'Collegamenti e posizioni',
  '4': 'Piani',
  '5': 'Budget, costi e tasse',
  '6': 'Obiettivi',
  '7': 'Agente',
  '8': 'Conti e famiglia',
};

/** Dev index of every mockup screen (route `/screens`). */
@Component({
  selector: 'mu-screen-index',
  imports: [RouterLink, Icon],
  template: `
    <header>
      <h1 class="mu-headline-m">Schermate</h1>
      <p class="mu-body-m mu-text-variant">{{ total }} schermate dai mockup Material You</p>
    </header>
    @for (section of sections; track section.id) {
      <section>
        <h2 class="mu-title-m">{{ section.id }} · {{ section.title }}</h2>
        <ul>
          @for (s of section.screens; track s.code) {
            <li>
              <a [routerLink]="'/' + (s.example ?? s.path)">
                <span class="code mu-label-m">{{ s.code }}</span>
                <span class="mu-body-l">{{ s.title }}</span>
                <span class="path mu-body-s mu-text-variant">/{{ s.example ?? s.path }}</span>
                <mu-icon name="chevron_right" [size]="20" />
              </a>
            </li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host { display: block; padding: 24px 16px 48px; }
    header { margin-bottom: 24px; display: grid; gap: 4px; }
    section { margin-bottom: 24px; }
    h2 { margin: 0 4px 8px; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
    li a {
      display: grid;
      grid-template-columns: 40px 1fr auto;
      grid-template-rows: auto auto;
      align-items: center;
      column-gap: 12px;
      padding: 12px 16px;
      background: var(--mu-surface-container-low);
      border-radius: var(--mu-radius-group-inner);
    }
    li:first-child a { border-top-left-radius: 20px; border-top-right-radius: 20px; }
    li:last-child a { border-bottom-left-radius: 20px; border-bottom-right-radius: 20px; }
    li a:hover { background: var(--mu-surface-container-high); }
    .code {
      grid-row: span 2;
      display: inline-grid;
      place-items: center;
      height: 32px;
      border-radius: 16px;
      background: var(--mu-secondary-container);
      color: var(--mu-on-secondary-container);
    }
    .path { grid-column: 2; }
    mu-icon { grid-column: 3; grid-row: 1 / span 2; color: var(--mu-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScreenIndex {
  protected readonly total = SCREENS.length;
  protected readonly sections = Object.entries(SECTIONS).map(([id, title]) => ({
    id,
    title,
    screens: SCREENS.filter((s) => s.code.split('.')[0] === id).sort(
      (a, b) => Number(a.code.split('.')[1]) - Number(b.code.split('.')[1]),
    ),
  }));
}
