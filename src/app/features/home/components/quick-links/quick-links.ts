import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Shape } from '../../../../shared/ui/shape/shape';
import { QuickLink } from '../../data/home.models';

/** 2.1 "Quick Links": 56px expressive shapes with a label, three per row (Budget, Costi fissi, Tasse, Statistiche…). */
@Component({
  selector: 'mu-quick-links',
  imports: [Icon, RouterLink, Shape],
  template: `
    <nav aria-label="Scorciatoie">
      @for (l of links(); track l.link) {
        <a class="link" [routerLink]="l.link">
          <mu-shape class="shape" [shape]="l.shape" [size]="56">
            <mu-icon [name]="l.icon" [size]="24" />
          </mu-shape>
          <span class="mu-label-m mu-text-variant">{{ l.label }}</span>
        </a>
      }
    </nav>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
    nav {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      justify-items: center;
      row-gap: 16px;
      padding: 4px 0;
    }
    .link {
      width: 88px;
      min-height: 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      text-decoration: none;
      border-radius: 16px;
      outline: none;

      &:focus-visible {
        outline: 3px solid var(--mu-primary);
        outline-offset: 2px;
      }
    }
    .shape {
      transition: transform var(--mu-dur-medium) var(--mu-ease-spring);
    }
    .link:hover .shape {
      transform: rotate(-8deg);
    }
    .link:active .shape {
      transform: scale(0.92);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickLinks {
  readonly links = input.required<QuickLink[]>();
}
