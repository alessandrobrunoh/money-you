import { ChangeDetectionStrategy, Component } from '@angular/core';

/** 7.9 Notizie filtrate — placeholder, to be implemented from the mockup. */
@Component({
  selector: 'mu-news-page',
  templateUrl: './news-page.html',
  styleUrl: './news-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewsPage {}
