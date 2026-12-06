import { ChangeDetectionStrategy, Component } from '@angular/core';

/** 7.13 Widget su misura — placeholder, to be implemented from the mockup. */
@Component({
  selector: 'mu-custom-widget-page',
  templateUrl: './custom-widget-page.html',
  styleUrl: './custom-widget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomWidgetPage {}
