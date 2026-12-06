import { ChangeDetectionStrategy, Component, ElementRef, computed, input, model, output, signal, viewChild } from '@angular/core';
import { Icon } from '../icon/icon';

/**
 * M3 search bar: 56px pill on surface-container-high (3.2 "Cerca banca, broker, exchange…",
 * 3.5 "ISIN, ticker o nome", 1.3). Focus draws a 2px primary outline and tints the search
 * icon; with `label`, the label floats above the query while focused or filled (3.5).
 * A clear button appears when there is text. Extra trailing actions can be projected.
 *
 * @example
 * <mu-search-bar placeholder="Cerca tra 400+ banche, broker, exchange" [(value)]="query" />
 * <mu-search-bar label="ISIN, ticker o nome" [(value)]="q" (search)="run($event)" />
 * <mu-search-bar placeholder="Cerca" [(value)]="q">
 *   <button mu-icon-button icon="mic" [size]="40" label="Detta"></button>
 * </mu-search-bar>
 */
@Component({
  selector: 'mu-search-bar',
  imports: [Icon],
  template: `
    <div class="bar" (click)="focus()">
      <mu-icon class="lead" [name]="icon()" [size]="24" />
      <span class="body">
        @if (label() && floated()) {
          <span class="label" aria-hidden="true">{{ label() }}</span>
        }
        <input
          #control
          type="search"
          class="control"
          enterkeyhint="search"
          autocomplete="off"
          [value]="value()"
          [attr.placeholder]="label() && floated() ? null : (placeholder() ?? label() ?? null)"
          [attr.aria-label]="label() ?? placeholder() ?? 'Cerca'"
          (input)="value.set($any($event.target).value)"
          (focus)="focused.set(true)"
          (blur)="focused.set(false)"
          (keydown.enter)="search.emit(value())"
          (keydown.escape)="clear()"
        />
      </span>
      @if (value()) {
        <button type="button" class="clear" aria-label="Cancella ricerca" (click)="clear(); $event.stopPropagation()">
          <mu-icon name="close" [size]="24" />
        </button>
      }
      <ng-content />
    </div>
  `,
  styleUrl: './search-bar.scss',
  host: {
    role: 'search',
    '[class.focused]': 'focused()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchBar {
  /** Query (two-way bindable). */
  readonly value = model('');
  /** Hint shown while empty. Defaults to `label`. */
  readonly placeholder = input<string>();
  /** Floating label shown above the query while focused or filled. */
  readonly label = input<string>();
  /** Leading icon. */
  readonly icon = input('search');
  /** Enter pressed. */
  readonly search = output<string>();
  /** The clear button (or Escape) emptied the field. */
  readonly cleared = output<void>();

  protected readonly focused = signal(false);
  protected readonly floated = computed(() => this.focused() || this.value() !== '');
  private readonly control = viewChild.required<ElementRef<HTMLInputElement>>('control');

  /** Moves focus into the field. */
  focus(): void {
    this.control().nativeElement.focus();
  }

  protected clear(): void {
    if (!this.value()) return;
    this.value.set('');
    this.cleared.emit();
    this.focus();
  }
}
