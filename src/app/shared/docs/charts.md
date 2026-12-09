# Charts & progress indicators

Hand-written SVG / CSS (no libraries), Material 3 Expressive, built to match the mockups.
All components are standalone, OnPush and signal-based. Live catalogue: **`/ui#charts`**
(`src/app/shared/showcase/charts-showcase.ts`, every mockup chart rebuilt with real numbers).

```ts
// from src/app/features/<feature>/pages/<name>-page/<name>-page.ts
import { DonutChart, Legend, ProgressBar } from '../../../../shared/charts';
// types too: LineSeries, BarDatum, LegendItem, ChartSegment, HeatmapCell, …
```

Shared conventions

- **Colours** are any CSS colour. Use tokens: `'var(--mu-cat-etf)'`, `'var(--mu-success)'`. Tracks on tinted cards
  use `'var(--mu-tint-track)'` (white in light mode) or `'var(--mu-tint-glass)'` (60% white): never hard-code `#fff`
  or `rgb(255 255 255 / …)`, they glare in dark mode.
  Category palette: `--mu-cat-cash` (Liquidità), `--mu-cat-etf` (ETF core), `--mu-cat-thematic` (Tematici),
  `--mu-cat-crypto` (Crypto), `--mu-cat-trading` (Trading).
- **Width**: line / bar / waterfall / stacked / progress-bar / heatmap / lists fill their container (100%).
  Donut, ring and gauge take a `size` in px. Put the chart inside the card's flex column; no wrapper needed.
- **Accessibility**: every chart exposes `role="img"` / `progressbar` / `meter` with an automatic Italian
  `aria-label` (e.g. "Grafico ad anello: Liquidità 37,1%, …"). Pass `ariaLabel` when you can say it better.
  Text you project inside rings/donuts/gauges stays readable by screen readers.
- **Motion**: subtle one-shot entrance (draw / grow / pop) played when the chart is on screen; charts below
  the fold render directly in their final state (so full-page screenshots are accurate). Disabled with
  `prefers-reduced-motion`.
- **Data**: pass arrays/objects from signals or `protected readonly` fields. Literal arrays in templates are
  fine (Angular memoises them); avoid calling `.map()`/`.slice()` in the template.
- Number texts (`'€ 12.480'`, `'37,1%'`, `'−€ 37'`) are **yours** to format (use the shared formatting pipes);
  charts only format the automatic aria-labels.

Boolean inputs accept the bare attribute: `<mu-progress-bar wavy hideTrack />`.

---

## mu-donut-chart

`DonutChart` · `shared/charts/donut-chart/donut-chart.ts`

Part-to-whole ring with constant-width gaps between slices (sharp cuts as in the mockups, or rounded).
Projected content is centred in the hole.

| Input | Type | Default | Notes |
|---|---|---|---|
| `segments` | `ChartSegment[]` **required** | | `{ value, color, label? }`, relative values, drawn clockwise |
| `size` | `number` | `124` | outer diameter px |
| `thickness` | `number` | 15% of size | mockups: 124→19, 110→21, 112→19 |
| `gap` | `number` | `3` | px between slices (mockups 2–3) |
| `cornerRadius` | `number` | `0` | rounded slice corners (expressive), e.g. `4` |
| `startAngle` | `number` | `0` | degrees clockwise from 12 o'clock |
| `max` | `number` | – | if slices sum to less, the rest is drawn with `trackColor` |
| `trackColor` | `string` | `var(--mu-surface-container-highest)` | |
| `ariaLabel` | `string` | auto | |

```html
<!-- 2.1 Home · Allocazione -->
<mu-donut-chart [size]="124" [segments]="[
  { value: 37.1, color: 'var(--mu-cat-cash)', label: 'Liquidità' },
  { value: 41.2, color: 'var(--mu-cat-etf)', label: 'ETF core' },
  { value: 12.4, color: 'var(--mu-cat-thematic)', label: 'Tematici' },
  { value: 5.9, color: 'var(--mu-cat-crypto)', label: 'Crypto' },
  { value: 1.4, color: 'var(--mu-cat-trading)', label: 'Trading' },
]">
  <span class="mu-headline-s">5</span>
  <span class="mu-body-s mu-text-variant">categorie</span>
</mu-donut-chart>

<!-- 8.2 dark card: centre text inherits the card colour -->
<mu-donut-chart [segments]="family" [size]="112" [thickness]="19" [gap]="2">
  <span class="mu-title-l">5</span><span class="mu-body-s">conti</span>
</mu-donut-chart>
```

Screens: 1.2, 2.1, 2.2 (110/21, no centre), 4.1 ("12 voci"), 4.5 ("100% totale"), 5.3 ("€ 1.206"), 5.4 ("€ 33 anno"), 8.2.

---

## mu-progress-ring

`ProgressRing` · `shared/charts/progress-ring/progress-ring.ts`

Determinate circular progress. Default = the mockups' rings: flat butt caps, full track behind. Expressive
options: `wavy`, `rounded`, `gap`. Projected content is centred.

| Input | Type | Default | Notes |
|---|---|---|---|
| `value` | `number` **required** | | 0…`max` |
| `max` | `number` | `100` | e.g. `30` for a 30 s countdown |
| `size` | `number` | `48` | px |
| `thickness` | `number` | 8% of size (min 3) | mockups: 96→7.68, 72→5.76, 128→12.8, 52→5.2, 44→4.4, 22→3.3 |
| `color` | `string` | `var(--mu-primary)` | |
| `trackColor` | `string` | `var(--mu-secondary-container)` | `var(--mu-tint-track)` on tinted cards (2.3, 4.4, 5.1, 6.3) |
| `hideTrack` | `boolean` | `false` | |
| `gap` | `number` | `0` | px between indicator ends and track (expressive ≈ 4–6) |
| `rounded` | `boolean` | `false` | round caps |
| `wavy` | `boolean` | `false` | wavy indicator, flat track |
| `amplitude` | `number` | 30% of thickness | wavy only |
| `wavelength` | `number` | 3.4 × thickness | wavy only, px along the circle |
| `startAngle` | `number` | `0` | |
| `ariaLabel` | `string` | – | e.g. "Aderenza al piano" |
| `valueText` | `string` | `"94%"` | aria-valuetext |

```html
<!-- 2.3 Aderenza al piano -->
<mu-progress-ring [value]="94" [size]="96" [thickness]="7.68" trackColor="var(--mu-tint-track)" ariaLabel="Aderenza al piano">
  <span class="mu-headline-s">94</span>
  <span class="mu-body-s mu-text-variant">/ 100</span>
</mu-progress-ring>

<!-- 1.5 countdown (value from a signal) -->
<mu-progress-ring [value]="seconds()" [max]="30" [size]="52" [thickness]="5.2" ariaLabel="Scadenza codice">
  <span class="mu-label-m">{{ seconds() }}s</span>
</mu-progress-ring>

<!-- 3.7 confidence, success colours -->
<mu-progress-ring [value]="99" [size]="44" [thickness]="4.4" color="var(--mu-success)" trackColor="var(--mu-success-container)">
  <span class="mu-label-m">99</span>
</mu-progress-ring>

<!-- 6.3 big goal ring, expressive -->
<mu-progress-ring [value]="62" [size]="200" [thickness]="10" wavy rounded [gap]="6" trackColor="var(--mu-tint-track)">…shape/icon…</mu-progress-ring>
```

Screens: 1.5, 2.3, 3.4 (4,3%), 3.7, 4.4 (89%), 4.6 (94 → 99), 5.1 (26 giorni), 5.3 (37%), 6.3, 7.3 (87%), 7.6 (94), 7.13 (2,7%), 8.2 goals (72px), 8.6 (18%).

---

## mu-progress-bar

`ProgressBar` · `shared/charts/progress-bar/progress-bar.ts`

M3 linear progress: indicator, 4 px gap, track, stop dot. Flat or wavy, optional target tick. Fills the width.
Host height = `thickness` (+ 2 × `amplitude` when wavy: 12 px for the standard wave).

| Input | Type | Default | Notes |
|---|---|---|---|
| `value` | `number` **required** | | 0…`max` |
| `max` | `number` | `100` | |
| `thickness` | `number` | `4` | 4 / 6 / 8 / 10 / 12 in the mockups |
| `color` | `string` | `var(--mu-primary)` | |
| `trackColor` | `string` | `var(--mu-secondary-container)` | `var(--mu-tint-track)`, `var(--mu-tint-glass)` on tinted cards |
| `hideTrack` | `boolean` | `false` | only the indicator (2.3 contributions) |
| `gap` | `number` | `4` | |
| `stop` | `boolean` | `true` | stop dot at the end of the track (4 px, indicator colour) |
| `stopColor` | `string` | = `color` | |
| `radius` | `number` | thickness / 2 | |
| `target` | `number` | – | vertical tick (3 × thickness+8 px) at that value |
| `targetColor` | `string` | `var(--mu-on-surface)` | |
| `wavy` | `boolean` | `false` | M3 Expressive wave (amplitude 3, wavelength 40) |
| `amplitude` / `wavelength` | `number` | `3` / `40` | px |
| `animated` | `boolean` | `false` | travelling wave (off with reduced motion) |
| `ariaLabel` / `valueText` | `string` | – / `"89%"` | |

A value > 0 always shows at least a dot (`thickness` wide). `value = 100` hides track and stop.

```html
<!-- 2.1 "Mancano 110 €" -->
<mu-progress-bar [value]="89" wavy ariaLabel="Piano di dicembre" />
<!-- 6.1 goals: reached / in late (track 67% white on tinted card) -->
<mu-progress-bar [value]="100" wavy color="var(--mu-success)" />
<mu-progress-bar [value]="41" wavy color="var(--mu-warning)" trackColor="var(--mu-tint-glass)" />
<!-- 1.4 password strength / 3.6 step: full wave, no track -->
<mu-progress-bar [value]="100" wavy color="var(--mu-success)" />
<!-- 2.2 Attuale vs target -->
<mu-progress-bar [value]="82.4" [target]="83.3" [thickness]="12" trackColor="var(--mu-tint-glass)" />
<!-- mini bar under a list row (2.2 positions, 2.4 rules, 2.4 stress test) -->
<mu-progress-bar [value]="65" [stop]="false" style="width: 170px" />
<mu-progress-bar [value]="96" color="var(--mu-success)" [stop]="false" />
<!-- 5.1 category limits: 6 px with stop -->
<mu-progress-bar [value]="80" [thickness]="6" color="var(--mu-warning)" />
```

For a list of labelled bars use `mu-bar-list` instead of hand-placing several progress bars.

---

## mu-segmented-progress

`SegmentedProgress` · `shared/charts/segmented-progress/segmented-progress.ts`

Discrete pills (5.3 "22 rate pagate su 60", drawn as 30 pills). Fills the width.

| Input | Type | Default |
|---|---|---|
| `segments` | `number` **required** | total pills |
| `filled` | `number` **required** | filled from the left |
| `height` | `number` | `14` |
| `gap` | `number` | `2` |
| `innerRadius` | `number` | `2` (outer ends are fully rounded) |
| `color` / `trackColor` | `string` | primary / secondary-container |
| `ariaLabel` / `valueText` | `string` | – |

```html
<mu-segmented-progress [segments]="30" [filled]="11" trackColor="var(--mu-tint-glass)"
  ariaLabel="Rate pagate" valueText="22 rate pagate su 60" />
```

---

## mu-line-chart

`LineChart` · `shared/charts/line-chart/line-chart.ts` · types `LineSeries`, `ReferenceLine`

Responsive line / area chart. Lines are 3 px (2 px for secondary series), straight by default like the mockups,
area = line colour 25% → 0 gradient, end dot = 9 px dot with a 3 px ring in `dotRing`.

| Input | Type | Default | Notes |
|---|---|---|---|
| `series` | `LineSeries[]` **required** | | drawn back to front |
| `height` | `number` | `110` | plot height px (axis row is extra) |
| `smooth` | `boolean` | `false` | monotone curve, never overshoots |
| `labels` | `string[]` | `[]` | x-axis labels spread edge to edge (`gen … dic`) |
| `labelColor` | `string` | on-surface-variant | hero cards: `rgb(33 0 93 / 67%)` |
| `references` | `ReferenceLine[]` | `[]` | `{ value, color?, dashed? = true, width? = 2 }` |
| `grid` | `number` | `0` | faint horizontal lines |
| `gridColor` | `string` | outline-variant | |
| `min` / `max` | `number` | data range | force the value axis |
| `dotRing` | `string` | `var(--mu-surface)` | ring around end dots |
| `xTicks` | `AxisTick[]` | `[]` | `{ index, label }`: x labels under their point (wins over `labels`); ~4 at 360 px |
| `yTicks` | `number` | `0` | ~n round-number value ticks with labels (the axis stretches to them) |
| `axisFormat` | `(v) => string` | `valueFormat` | value-axis labels, e.g. `v => formatEuro(v, { compact: true })` |
| `tooltipTitles` | `string[]` | `[]` | one per point (e.g. `formatDay(day, { weekday: true })`): turns on the tooltip |
| `valueFormat` | `(v) => string` | number | tooltip + auto aria-label values; `formatEuro` follows "Nascondi importi" |
| `loading` | `boolean` | `false` | pulsing placeholder |
| `emptyText` | `string` | "Nessun dato per questo periodo" | shown when no series has a value |
| `ariaLabel` | `string` | auto range + min/max per series | |

**Tooltip / scrubbing** (when `tooltipTitles` is set): hover, a finger dragging sideways (vertical swipes still
scroll) or ←/→/Home/End on the focused chart move a guide line with a dot per series and an inverse-surface tooltip
(title + one row per series). Keyboard moves are announced in a polite live region. Hide the value axis while
amounts are hidden (`[yTicks]="hidden() ? 0 : 3"`), as the stats hero does.

`LineSeries`: `{ values: (number | null)[]; color?; width? = 3; dashed?: boolean | string ('4 4'); area?; endDot?; opacity?; label? }`.
All series share the x positions (index), so a series with `null`s can start or stop mid-chart (actual + projection).

```html
<!-- 2.1 hero (64 px) -->
<mu-line-chart [height]="64" [series]="[{ values: trend(), area: true, endDot: true }]" />

<!-- 2.3 Valore vs Versato + legend -->
<mu-line-chart [height]="110" [labels]="['gen', 'apr', 'lug', 'ott', 'dic']" labelColor="rgb(33 0 93 / 67%)"
  [series]="[
    { values: valore, area: true, endDot: true, label: 'Valore' },
    { values: versato, color: 'var(--mu-on-primary-container)', width: 2, dashed: true, opacity: 0.53, label: 'Versato' },
  ]" />
<mu-legend orientation="horizontal" marker="line" [items]="[
  { color: 'var(--mu-primary)', label: 'Valore' }, { color: 'rgb(33 0 93 / 53%)', label: 'Versato' } ]" />

<!-- 2.6 BTC with average price -->
<mu-line-chart [height]="170" [series]="[{ values: btc, area: true, endDot: true }]"
  [references]="[{ value: 9120, color: 'var(--mu-tertiary)' }]" />

<!-- 6.3 projection with goal line -->
<mu-line-chart [height]="120" [references]="[{ value: 3000, color: 'var(--mu-success)' }]" [series]="[
  { values: base, area: true, endDot: true },
  { values: skip3, color: 'var(--mu-tertiary)', width: 2, dashed: true } ]" />
```

Screens: 2.1, 2.3, 2.6, 3.4, 5.6, 6.2, 6.3, 7.7, 8.6.

---

## mu-sparkline

`Sparkline` · `shared/charts/sparkline/sparkline.ts`

Tile-sized trend (2.5 market tiles: 78 × 30, 2 px, end dot). Wraps `mu-line-chart`.

| Input | Type | Default |
|---|---|---|
| `values` | `number[]` **required** | |
| `color` | `string` | `var(--mu-primary)` (use success / error) |
| `width` | `number \| undefined` | `78` (`undefined` = fill container) |
| `height` | `number` | `30` |
| `strokeWidth` | `number` | `2` |
| `endDot` | `boolean` | `true` |
| `area` | `boolean` | `false` |
| `dotRing` | `string` | `var(--mu-surface)` |
| `ariaLabel` | `string` | "Andamento da X a Y" |

```html
<mu-sparkline [values]="[12, 15, 13, 17, 18, 19]" color="var(--mu-success)" />
<mu-sparkline [values]="btcDay" color="var(--mu-error)" [width]="undefined" />
```

---

## mu-bar-chart

`BarChart` · `shared/charts/bar-chart/bar-chart.ts` · types `BarDatum`, `BarSegment`

Vertical rounded bars (HTML/CSS), labels under bars, per-bar colour, dashed target line, negative values
(hang below a zero line), stacked columns.

| Input | Type | Default | Notes |
|---|---|---|---|
| `bars` | `BarDatum[]` **required** | | `{ value?, segments?, label?, color?, valueLabel? }` |
| `height` | `number` | `90` | plot px |
| `gap` | `number` | `5` | between columns |
| `radius` | `number` | `8` | outer corners |
| `color` | `string` | primary | default bar colour |
| `stackGap` / `innerRadius` | `number` | `2` / `2` | stacked columns |
| `target` | `number` | – | dashed line |
| `targetColor` | `string` | on-surface-variant | |
| `max` | `number` | auto | |
| `minBarHeight` | `number` | `4` | |
| `labelColor` | `string` | on-surface-variant | |
| `valueFormat` | `(v) => string` | number | tooltip and auto aria-label values (`formatEuro` for money) |
| `loading` | `boolean` | `false` | placeholder bars |
| `emptyText` | `string` | "Nessun dato da mostrare" | no bars |
| `ariaLabel` | `string` | auto | |

Give any bar a `tooltip` (its title, e.g. "ottobre 2026") to make the chart explorable: hover, touch-drag or ←/→
highlight one column and show its value (or each stacked segment) in a tooltip.

`segments` are bottom → top; a column's height is its sum relative to the largest column (use sums of 100 for
full-height 100% columns). `valueLabel` prints above the bar (leave ~18 px of room above the chart).

```html
<!-- 2.3 Versamenti mensili: months under plan in tertiary -->
<mu-bar-chart [height]="90" [bars]="[
  { value: 1000, label: 'G' }, { value: 1000, label: 'F' }, …,
  { value: 700, label: 'M', color: 'var(--mu-tertiary)' }, … ]" />

<!-- 8.6 Percorso di rischio: stacked, first year highlighted -->
<mu-bar-chart [height]="90" [gap]="4" [radius]="6" [bars]="[
  { segments: [{ value: 85, color: 'var(--mu-success)' }, { value: 15, color: 'var(--mu-tertiary)' }] },
  { segments: [{ value: 82, color: 'var(--mu-success-container)' }, { value: 18, color: 'var(--mu-tertiary-container)' }] }, … ]" />
```

---

## mu-waterfall-chart

`WaterfallChart` · `shared/charts/waterfall-chart/waterfall-chart.ts` · type `WaterfallStep`

7.6 "Da dove arriva la crescita". Totals are drawn from the baseline, deltas float. The axis starts at
`baseline` (auto: lowest level − 45% of the range) so small deltas on a big total stay visible.

| Input | Type | Default |
|---|---|---|
| `steps` | `WaterfallStep[]` **required** | `{ label, value?, total?, color?, valueLabel?, valueColor? }` |
| `height` | `number` | `150` (includes 20 px for value labels) |
| `gap` | `number` | `6` |
| `radius` | `number` | `8` |
| `minBarHeight` | `number` | `4` |
| `baseline` | `number` | auto |
| `ariaLabel` | `string` | auto |

Colours: totals `--mu-secondary`, gains `--mu-success`, losses `--mu-error` (value text red too). A `total`
step without `value` uses the running total.

```html
<mu-waterfall-chart [height]="150" [steps]="[
  { label: 'Inizio', value: 11200, total: true, valueLabel: '11,2k' },
  { label: 'Versato', value: 1000, color: 'var(--mu-primary)', valueLabel: '+1000' },
  { label: 'ETF', value: 350, valueLabel: '+350' },
  { label: 'Crypto', value: -42, valueLabel: '−42' },
  { label: 'Liquid.', value: 4, valueLabel: '+4' },
  { label: 'Fine', total: true, valueLabel: '12,5k' },
]" />
```

---

## mu-gauge

`Gauge` · `shared/charts/gauge/gauge.ts` · type `GaugeBand`

Semi-circular gauge (2.4 Rischio). Width = `size` (shrinks with the container), height = size/2 + 10 px.
Projected content sits centred on the arc baseline.

| Input | Type | Default |
|---|---|---|
| `value` | `number` **required** | |
| `min` / `max` | `number` | `0` / `10` |
| `size` | `number` | `240` |
| `thickness` | `number` | 11% of size (26.4) |
| `color` | `string` | primary |
| `trackColor` | `string` | `var(--mu-tint-glass)` |
| `band` | `{ from, to, color? }` | – (color default `--mu-primary-fixed-dim`) |
| `rounded` | `boolean` | `false` |
| `ariaLabel` / `valueText` | `string` | – / "5,2 su 10" |

```html
<mu-gauge [value]="5.2" [max]="10" [band]="{ from: 4, to: 6 }" ariaLabel="Rischio del portafoglio">
  <span class="mu-display-l" style="color: var(--mu-on-primary-container)">5,2</span>
  <span class="mu-body-s">su 10</span>
</mu-gauge>
```

---

## mu-stacked-bar

`StackedBar` · `shared/charts/stacked-bar/stacked-bar.ts`

Horizontal part-to-whole bar, rounded segments with gaps. Fills the width.

| Input | Type | Default |
|---|---|---|
| `segments` | `ChartSegment[]` **required** | |
| `height` | `number` | `14` (mockups 14 / 16 / 20) |
| `gap` | `number` | `3` (4 on the 20 px bar of 8.2) |
| `radius` | `number \| undefined` | `6` (`undefined` = pill) |
| `max` | `number` | – remainder drawn as track |
| `trackColor` | `string` | secondary-container |
| `ariaLabel` | `string` | auto |

```html
<!-- 3.3 Posizioni header -->
<mu-stacked-bar [segments]="[
  { value: 7116, color: 'var(--mu-primary)', label: 'Trade Republic' },
  { value: 4620, color: 'var(--mu-inverse-surface)', label: 'Revolut' },
  { value: 786, color: 'var(--mu-tertiary)', label: 'Kraken' },
]" />
<!-- 8.2 Di chi è -->
<mu-stacked-bar [height]="20" [gap]="4" [segments]="owners" />
```

Screens: 3.3, 4.2, 5.2 "Dove vanno", 5.4, 5.5, 8.2.

---

## mu-legend

`Legend` · `shared/charts/legend/legend.ts` · types `LegendItem`, `LegendMarker`

| Input | Type | Default | Notes |
|---|---|---|---|
| `items` | `LegendItem[]` **required** | | `{ color, label, value?, tone?, valueColor?, marker? }` |
| `orientation` | `'vertical' \| 'horizontal'` | `vertical` | vertical = rows with right-aligned values |
| `marker` | `'dot' \| 'line' \| 'dash' \| 'square'` | `dot` | `line` = 14×4 series swatch |
| `size` | `'m' \| 's'` | `m` vertical / `s` horizontal | 14 px / 12 px text |
| `textColor` | `string` | on-surface | e.g. `var(--mu-on-primary-container)` on hero cards |

`tone`: `'default' | 'variant' | 'primary' | 'success' | 'error' | 'warning'` colours the value.

```html
<!-- 2.1 beside the donut (give it the free space) -->
<mu-legend style="flex: 1" [items]="[
  { color: 'var(--mu-cat-cash)', label: 'Liquidità', value: '37,1%' },
  { color: 'var(--mu-cat-etf)', label: 'ETF core', value: '41,2%', tone: 'error' }, … ]" />
<!-- 3.3 / 7.3 / 8.6 keys -->
<mu-legend orientation="horizontal" [items]="[{ color: 'var(--mu-primary)', label: 'Trade Republic' }, …]" />
```

---

## mu-bar-list

`BarList` · `shared/charts/bar-list/bar-list.ts` · type `BarListItem`

Labelled horizontal bars (uses `mu-progress-bar`). Bar length = |value| / `max`; negative values get red bar
and red value by default.

| Input | Type | Default | Notes |
|---|---|---|---|
| `items` | `BarListItem[]` **required** | | `{ label, value, valueLabel?, color?, tone?, hint?, muted? }` |
| `layout` | `'inline' \| 'stacked'` | `inline` | inline = label · bar · value; stacked = text row + full bar |
| `max` | `number` | largest \|value\| | e.g. `100` for percentages |
| `thickness` | `number` | `8` | |
| `color` / `trackColor` | `string` | primary / secondary-container | |
| `hideTrack` | `boolean` | `false` | |
| `stop` | `boolean` | `false` | stop dots |
| `labelWidth` / `barWidth` | CSS length | `auto` / `1fr` | inline grid columns |
| `gap` | `number` | 10 inline / 12 stacked | row gap |
| `ariaLabel` | `string` | – | |

```html
<!-- 2.3 Chi ha fatto il rendimento -->
<mu-bar-list [thickness]="10" hideTrack labelWidth="1fr" barWidth="140px" [items]="[
  { label: 'ETF core', value: 820, valueLabel: '+€ 820', color: 'var(--mu-cat-etf)' },
  { label: 'Trading', value: -37, valueLabel: '−€ 37' } ]" />
<!-- 2.3 Dal lordo al netto -->
<mu-bar-list layout="stacked" [thickness]="8" trackColor="var(--mu-tint-track)" [gap]="10" [items]="grossToNet" />
<!-- 2.4 Esposizione -->
<mu-bar-list layout="stacked" [thickness]="12" [max]="100" trackColor="var(--mu-tint-track)" stop [items]="exposure" />
<!-- 7.13 NVIDIA: hint after label, 0% rows muted -->
<mu-bar-list layout="stacked" [thickness]="6" [max]="20" [items]="[
  { label: 'Semiconduttori', hint: 'SMH · 18,4%', value: 18.4, valueLabel: '€ 88' },
  { label: 'Cybersecurity', hint: 'ISPY · 0%', value: 0, valueLabel: '—', muted: true } ]" />
```

---

## mu-heatmap

`Heatmap` · `shared/charts/heatmap/heatmap.ts` · type `HeatmapCell`

Grid of rounded cells, row labels left, column labels below; columns stretch (7.3 "Quando si è svegliato").

| Input | Type | Default |
|---|---|---|
| `cells` | `(HeatmapCell \| null)[][]` **required** | rows × columns; `{ color, shape?: 'square' \| 'round', label? }`, `null` = empty |
| `rows` / `columns` | `string[]` | `[]` |
| `cellHeight` | `number` | `32` |
| `gap` | `number` | `6` |
| `radius` | `number` | `10` (round = pill) |
| `emptyColor` | `string` | surface-container-highest |
| `rowLabelWidth` | `number` | `24` |
| `ariaLabel` | `string` | auto per row |

```html
<mu-heatmap [rows]="['06', '12', '18', '24']" [columns]="['L', 'M', 'M', 'G', 'V', 'S', 'D']" [cells]="wakes" />
<mu-legend orientation="horizontal" [items]="[
  { color: 'var(--mu-primary)', label: 'Pianificata' },
  { color: 'var(--mu-warning)', label: 'Mercato' },
  { color: 'var(--mu-tertiary)', label: 'Da solo' } ]" />
```
```ts
const P: HeatmapCell = { color: 'var(--mu-primary)', label: 'pianificata' };
const MK: HeatmapCell = { color: 'var(--mu-warning)', label: 'mercato' };
const S: HeatmapCell = { color: 'var(--mu-tertiary)', shape: 'round', label: 'da solo' };
wakes = [[P, P, P, P, P, null, null], [MK, MK, S, MK, MK, null, P], …];
```

---

## mu-heat-tiles

`HeatTiles` · `shared/charts/heat-tiles/heat-tiles.ts` · types `HeatTile`, `HeatTileColors`, fn `returnHeatScale`

Labelled tiles coloured by value (2.3 "Rendimenti mensili", 12 months × 4 columns).

| Input | Type | Default |
|---|---|---|
| `tiles` | `HeatTile[]` **required** | `{ label, value, display? }` (display default `+1,8`) |
| `columns` | `number` | `4` |
| `gap` | `number` | `6` |
| `radius` | `number` | `16` |
| `scale` | `(value) => { background, color }` | `returnHeatScale`: >2 primary · ≥1 primary-light · ≥0 primary-container · >−3 error-container · else error |
| `ariaLabel` | `string` | – |

```html
<mu-heat-tiles ariaLabel="Rendimenti mensili 2025" [tiles]="[
  { label: 'gen', value: 1.8 }, { label: 'feb', value: -0.6 }, { label: 'mar', value: 2.4 }, … ]" />
```

---

## mu-dot-timeline

`DotTimeline` · `shared/charts/dot-timeline/dot-timeline.ts` · types `TimelineItem`, `TimelineState`

4.4 "Ultimi 12 mesi": done = filled 7-sided cookie, missed = pale red circle, current = mini progress ring,
todo = grey circle. Spread edge to edge.

| Input | Type | Default |
|---|---|---|
| `items` | `TimelineItem[]` **required** | `{ label, state: 'done' \| 'missed' \| 'current' \| 'todo', progress?, name? }` |
| `size` | `number` | `22` |
| `doneColor` / `missedColor` / `todoColor` | `string` | primary / error-container / surface-container-highest |
| `ariaLabel` | `string` | – |

```html
<mu-dot-timeline ariaLabel="Ultimi 12 mesi" [items]="[
  { label: 'G', name: 'gennaio', state: 'done' }, …, { label: 'M', state: 'missed' }, …,
  { label: 'D', name: 'dicembre', state: 'current', progress: 75 } ]" />
```

---

## mu-funnel

`Funnel` · `shared/charts/funnel/funnel.ts` · type `FunnelStep`

Centred pills narrowing stage by stage (7.3 "Dal rumore a una notifica"). Log-scaled widths by default;
pills never clip their text.

| Input | Type | Default |
|---|---|---|
| `steps` | `FunnelStep[]` **required** | `{ value, label?, color?, textColor?, width? (%), display? }` |
| `height` | `number` | `48` |
| `gap` | `number` | `10` |
| `minWidth` | `number` | `22` (% of the container) |
| `ariaLabel` | `string` | – |

Default colours by position: secondary-container → primary-light → primary (white text) → tertiary (white text).

```html
<mu-funnel ariaLabel="Dal rumore a una notifica" [steps]="[
  { value: 980, label: 'Articoli letti' },
  { value: 46, label: 'Sui tuoi asset' },
  { value: 9, label: 'Impatto ≥ medio' },
  { value: 4 } ]" />
```

---

## Which component for which mockup element

| Screen | Element | Component |
|---|---|---|
| 1.2 | allocation donut, "100%" | `mu-donut-chart` |
| 1.4 | password strength wave | `mu-progress-bar wavy [value]="100"` |
| 1.5 | 18 s countdown | `mu-progress-ring [max]="30"` |
| 2.1 | hero sparkline · plan wave · allocation donut + legend | `mu-line-chart` · `mu-progress-bar wavy` · `mu-donut-chart` + `mu-legend` |
| 2.2 | donut · target bar · position mini bars | `mu-donut-chart` · `mu-progress-bar [target]` · `mu-progress-bar` |
| 2.3 | value vs paid-in · monthly deposits · adherence ring · monthly returns · gross→net · contributions | `mu-line-chart` · `mu-bar-chart` · `mu-progress-ring` · `mu-heat-tiles` · `mu-bar-list` stacked / inline |
| 2.4 | risk gauge · rule bars · exposure · stress mini bars | `mu-gauge` · `mu-progress-bar` · `mu-bar-list stacked` · `mu-progress-bar` |
| 2.5 / 2.6 | tile sparklines · BTC chart + avg price | `mu-sparkline` · `mu-line-chart [references]` |
| 3.3 / 3.4 | platforms bar · value chart, weight ring | `mu-stacked-bar` + `mu-legend` · `mu-line-chart`, `mu-progress-ring` |
| 3.6 / 3.7 | step wave · confidence rings | `mu-progress-bar wavy` · `mu-progress-ring` |
| 4.1 / 4.5 | plan donut · target donut | `mu-donut-chart` + `mu-legend` |
| 4.4 | 89% ring · last 12 months | `mu-progress-ring` · `mu-dot-timeline` |
| 5.1 | days ring · budget wave · category bars | `mu-progress-ring` · `mu-progress-bar wavy` · `mu-progress-bar [thickness]="6"` |
| 5.2 / 5.4 / 5.5 | "Dove vanno" / taxes / costs bars | `mu-stacked-bar` |
| 5.3 | debt ring · installments · interest donut | `mu-progress-ring` · `mu-segmented-progress` · `mu-donut-chart` |
| 5.6 / 6.2 / 6.3 / 8.6 | projections | `mu-line-chart` (dashed, references, null gaps) |
| 6.1 | goal waves | `mu-progress-bar wavy` |
| 7.3 | wake heatmap · funnel · executions · AI cost ring | `mu-heatmap` · `mu-funnel` · `mu-bar-list` · `mu-progress-ring` |
| 7.6 | growth waterfall | `mu-waterfall-chart` |
| 7.13 | NVIDIA ring + exposure list | `mu-progress-ring` · `mu-bar-list stacked` |
| 8.2 | family donut (dark card) · owners bar · goal rings | `mu-donut-chart` · `mu-stacked-bar` + `mu-legend` · `mu-progress-ring` |
| 8.6 | risk path columns | `mu-bar-chart` (stacked segments) |

Not charts (owned elsewhere): sliders in 4.5 / 7.13 "Se NVIDIA fa" (controls), PIN dots in 1.7 (controls),
expressive shapes / badges (layout).
