import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { InstrumentType } from '../../data/instruments.mock';

export interface CategoryTile {
  type: InstrumentType;
  title: string;
  text: string;
  icon: string;
  shape: ShapeName;
  tone: 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error';
}

/** 3.5 "Sapevi che esistono anche": 2-column grid of tonal category tiles. */
@Component({
  selector: 'mu-category-tiles',
  imports: [ListIcon],
  template: `
    @for (t of tiles(); track t.type) {
      <button type="button" class="tile" [attr.data-tone]="t.tone" (click)="pick.emit(t.type)">
        <mu-list-icon [icon]="t.icon" [shape]="t.shape" tone="glass" />
        <span class="title">{{ t.title }}</span>
        <span class="text">{{ t.text }}</span>
      </button>
    }
  `,
  styleUrl: './category-tiles.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryTiles {
  readonly tiles = input.required<readonly CategoryTile[]>();
  /** Emits the category the user wants to browse. */
  readonly pick = output<InstrumentType>();
}
