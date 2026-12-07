import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostAttributeToken,
  booleanAttribute,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { Icon } from '../icon/icon';

export type ButtonVariant = 'filled' | 'tonal' | 'tertiary' | 'outlined' | 'text' | 'elevated' | 'danger';
export type ButtonSize = 'xs' | 's' | 'm' | 'l';

const ICON_SIZE: Record<ButtonSize, number> = { xs: 18, s: 18, m: 22, l: 22 };

/**
 * M3 Expressive common button, applied as an attribute on a native `<button>` or `<a>`.
 * The attribute value is the variant (empty = `filled`).
 *
 * Sizes follow the mockups: `xs` 32px, `s` 40px (default, inline actions), `m` 56px
 * (bottom actions), `l` 72px (hero CTA such as "Continua"). Pressing briefly morphs the
 * fully-rounded shape to a squarer one (expressive spring).
 *
 * @example
 * <button mu-button size="l" full>Continua</button>
 * <button mu-button="tonal" size="m" icon="key">Usa chiave di sicurezza</button>
 * <button mu-button="danger" size="m" full icon="crisis_alert">Telefono rubato? Disconnetti tutto</button>
 * <a mu-button="outlined" routerLink="/plans">Modifica</a>
 * <button mu-button="text" trailingIcon="arrow_forward">Dettaglio</button>
 *
 * Disabled with a reason: instead of `[disabled]`, pass `[reason]` (the text that says what is missing). The button
 * looks disabled and is `aria-disabled`, but stays focusable; a press runs no `(click)` / `routerLink` / submit and
 * emits `(blocked)` instead, so the screen can point at the cause (see `mu-action-hint`). Empty reason = enabled.
 * <button mu-button size="m" [reason]="missing()" (blocked)="hint.flash()" (click)="save()">Salva</button>
 * <mu-action-hint #hint [text]="missing()" />
 */
@Component({
  selector: 'button[mu-button], a[mu-button]',
  imports: [Icon],
  template: `
    @if (icon(); as name) {
      <mu-icon class="mu-btn-icon" [name]="name" [size]="iconSize()" />
    }
    <span class="mu-btn-label"><ng-content /></span>
    @if (trailingIcon(); as name) {
      <mu-icon class="mu-btn-icon" [name]="name" [size]="iconSize()" />
    }
  `,
  styleUrl: './button.scss',
  host: {
    class: 'mu-btn',
    '[class]': '"mu-btn--" + variant() + " mu-btn--" + size()',
    '[class.mu-btn--full]': 'full()',
    '[class.mu-btn--blocked]': '!!reason()',
    '[attr.aria-disabled]': 'reason() ? "true" : staticAriaDisabled',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Button {
  /** Visual variant, set through the attribute value: `mu-button="tonal"`. */
  readonly variant = input<ButtonVariant, ButtonVariant | ''>('filled', {
    alias: 'mu-button',
    transform: (v) => v || 'filled',
  });
  /** Height: `xs` 32 · `s` 40 · `m` 56 · `l` 72. */
  readonly size = input<ButtonSize>('s');
  /** Leading Material Symbols icon name. */
  readonly icon = input<string>();
  /** Trailing Material Symbols icon name. */
  readonly trailingIcon = input<string>();
  /** Stretch to the full width of the container. */
  readonly full = input(false, { transform: booleanAttribute });
  /** Why the action can't run yet ("Dai un nome alla categoria"). Non-empty = soft-disabled; empty / null = enabled. */
  readonly reason = input<string | null | undefined>();
  /** A press while `reason` is set; carries the reason. */
  readonly blocked = output<string>();

  protected readonly iconSize = computed(() => ICON_SIZE[this.size()]);
  /** An author's static `aria-disabled="true"` (disabled look on `<a>`) survives the binding above. */
  protected readonly staticAriaDisabled = inject(new HostAttributeToken('aria-disabled'), { optional: true });

  constructor() {
    // Capture phase on the host: runs before the author's (click), RouterLink and form submit, and stops them.
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const swallow = (e: Event) => {
      const reason = this.reason();
      if (!reason) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.blocked.emit(reason);
    };
    host.addEventListener('click', swallow, { capture: true });
    inject(DestroyRef).onDestroy(() => host.removeEventListener('click', swallow, { capture: true }));
  }
}
