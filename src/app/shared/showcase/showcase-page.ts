import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LayoutShowcase } from './layout-showcase';
import { ControlsShowcase } from './controls-showcase';
import { ChartsShowcase } from './charts-showcase';

/** Dev catalogue of the shared components (route `/ui`, `/ui#controls`, `/ui#charts`). */
@Component({
  selector: 'mu-showcase-page',
  imports: [LayoutShowcase, ControlsShowcase, ChartsShowcase],
  template: `
    <h1 class="mu-headline-m">Componenti</h1>
    <section id="layout"><mu-layout-showcase /></section>
    <section id="controls"><mu-controls-showcase /></section>
    <section id="charts"><mu-charts-showcase /></section>
  `,
  styles: `
    :host { display: block; padding: 24px 16px 64px; }
    h1 { margin-bottom: 24px; }
    section { margin-bottom: 48px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShowcasePage {}
