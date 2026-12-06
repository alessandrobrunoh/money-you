import { ChangeDetectionStrategy, Component, ElementRef, inject, input, model, output } from '@angular/core';
import { Icon } from '../icon/icon';

export interface TabItem {
  id: string;
  label: string;
  /** Optional Material Symbol shown above the label. */
  icon?: string;
}

let nextId = 0;

/**
 * M3 primary tabs (7.1 "Attività / Chat / Report / Memoria"): full-width equal tabs, 14px semibold
 * labels, 3px primary indicator under the active label, 1px divider below. Keyboard: ←/→, Home/End.
 *
 * Place it right under `mu-top-app-bar`, outside `mu-page` (it spans the full width). Render the
 * panel yourself and label it with `tabId(id)` / `panelId(id)` if needed.
 *
 * @example
 * tabs: TabItem[] = [
 *   { id: 'attivita', label: 'Attività' }, { id: 'chat', label: 'Chat' },
 *   { id: 'report', label: 'Report' }, { id: 'memoria', label: 'Memoria' },
 * ];
 * active = signal('attivita');
 *
 * <mu-tabs [tabs]="tabs" [(selected)]="active" ariaLabel="Sezioni agente" />
 * @switch (active()) { @case ('attivita') { … } }
 */
@Component({
  selector: 'mu-tabs',
  imports: [Icon],
  template: `
    <div class="list" role="tablist" [attr.aria-label]="ariaLabel() || null" (keydown)="onKey($event)">
      @for (tab of tabs(); track tab.id) {
        <button
          type="button"
          class="tab"
          role="tab"
          [id]="tabId(tab.id)"
          [attr.aria-selected]="tab.id === selected()"
          [attr.aria-controls]="panelId(tab.id)"
          [tabIndex]="tab.id === selected() ? 0 : -1"
          [class.active]="tab.id === selected()"
          (click)="select(tab.id)"
        >
          <span class="inner">
            @if (tab.icon) {
              <mu-icon [name]="tab.icon" [size]="24" [filled]="tab.id === selected()" />
            }
            <span class="label">{{ tab.label }}</span>
            <span class="indicator"></span>
          </span>
        </button>
      }
    </div>
  `,
  styleUrl: './tabs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Tabs {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly uid = `mu-tabs-${nextId++}`;

  /** Tabs to render. */
  readonly tabs = input.required<readonly TabItem[]>();
  /** Selected tab id (two-way bindable). */
  readonly selected = model<string | undefined>(undefined);
  /** Accessible name of the tab list. */
  readonly ariaLabel = input('');
  /** Emitted when the user picks a tab. */
  readonly tabChange = output<string>();

  /** DOM id of a tab button (use as `aria-labelledby` on your panel). */
  tabId(id: string): string {
    return `${this.uid}-tab-${id}`;
  }

  /** Suggested DOM id for a tab panel (`aria-controls` points to it). */
  panelId(id: string): string {
    return `${this.uid}-panel-${id}`;
  }

  protected select(id: string): void {
    if (id === this.selected()) return;
    this.selected.set(id);
    this.tabChange.emit(id);
  }

  protected onKey(event: KeyboardEvent): void {
    const tabs = this.tabs();
    const current = tabs.findIndex((t) => t.id === this.selected());
    let next = -1;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.select(tabs[next].id);
    this.host.nativeElement.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
}
