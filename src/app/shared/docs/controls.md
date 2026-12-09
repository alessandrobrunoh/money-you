# Controls — shared interactive components

Live catalogue: `/ui#controls`. Everything is standalone, OnPush and signal based. Import the class
you need in the page's `imports: []`.

Conventions:

- **Two-way binding** uses `model()`: write `[(value)]="sig"` / `[(checked)]="sig"` with a
  `WritableSignal`. Single-choice controls are generic (`T` defaults to `string`), so
  `[(value)]="kind"` with `kind = signal('all')` just works.
- **Attribute components** (`button[mu-button]`, `button[mu-icon-button]`, `button[mu-fab]`,
  `button[mu-chip]`) go on a native `<button>` (or `<a>` with `routerLink`); the attribute value is
  the variant: `<button mu-button="tonal">`. Native `disabled`, `type`, `(click)`, `aria-*` work as usual.
  On `<a>` use `aria-disabled="true"` for the disabled look.
- **Signal Forms**: value controls expose `value = model()`, checkbox/switch expose
  `checked = model()` + `disabled` input, so they can be bound with the `Field` directive too.
- Icons are Material Symbols Rounded names (same as the mockups).
- State layers (hover 8 %, focus/press 10 %), a press shape-morph and spring motion are built in.
  Colours come from the `--mu-*` tokens; don't restyle internals from pages.
- **Touch targets are at least 48 × 48px** even when the control looks smaller (chips, icon buttons under 48,
  checkbox / radio, switch, section-header action, colour swatches). An invisible `::after` widens the hit area
  without changing the layout: `@include sl.touch-target;` from `state-layer/_state-layer.scss`. Use it on any new
  small custom control. Keep ~8px between small controls so the hit areas don't overlap; a horizontal scroll
  container around them needs `overflow-y: hidden` (as in `mu-scroll-row`) or vertical padding (as in `mu-chip-set`).

Paths below are relative to `src/app/shared/ui/`.

---

## Button — `button[mu-button]`, `a[mu-button]`

`import { Button } from '../../shared/ui/button/button';` (adjust `../` depth)

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `mu-button` (attr value) | `'filled' \| 'tonal' \| 'tertiary' \| 'outlined' \| 'text' \| 'elevated' \| 'danger'` | `filled` | `tonal` = secondary-container (1.4 "Usa chiave di sicurezza", "+ Nuovo"), `tertiary` = tertiary-container, `danger` = error (1.9) |
| `size` | `'xs' \| 's' \| 'm' \| 'l'` | `s` | 32 / **40** (inline) / **56** (bottom actions) / **72** (hero "Continua"). Labels: 14px for xs/s, 16px for m/l — one size across a bottom-actions bar |
| `icon` | `string` | — | leading icon (18 / 18 / 22 / 22px) |
| `trailingIcon` | `string` | — | trailing icon |
| `full` | boolean attr | `false` | 100 % width |
| `reason` | `string \| null` | — | non-empty = **disabled with a reason** (below). Use instead of `[disabled]` when the user can fix the cause |
| `(blocked)` | `string` | | a press while `reason` is set (no `(click)`, routerLink or submit runs) |
| content | text | | label |

Fully rounded; radius shrinks while pressed. Long labels eat into the side padding instead of truncating
(as in the mockups). For two buttons side by side give them `style="flex:1"` or a class.

```html
<button mu-button size="l" full (click)="next()">Continua</button>
<button mu-button="tonal" size="m" full icon="key">Usa chiave di sicurezza</button>
<div class="actions">
  <button mu-button="outlined" size="m">Modifica</button>
  <button mu-button size="m" icon="add">Nuovo acquisto</button>
</div>
<button mu-button="danger" size="m" full icon="crisis_alert">Telefono rubato? Disconnetti tutto</button>
<button mu-button="text">Ignora</button>
<a mu-button="outlined" routerLink="/plans">Vedi tutto</a>
```

### Disabled with a reason — `reason` + `mu-action-hint`

A greyed-out button alone never says what is missing. **Rule:** when the user can unlock an action (fill a
field, pick an option), don't use `[disabled]`; give the button a `reason` and show it with `mu-action-hint`
next to the actions. Keep `[disabled]` only for states the user can't change from here (saving in progress).

- `[reason]`: the button looks disabled and is `aria-disabled`, but stays focusable and takes the press; the
  press runs nothing and emits `(blocked)`.
- `mu-action-hint` (`…/ui/action-hint/action-hint`): 12px helper text with an info icon, `role="status"`.
  Hidden when `text` is empty. `flash()` tints and nudges it and re-announces it; `id` is for the button's
  `aria-describedby`.
- On `(blocked)`, flash the hint and, when one field is the cause, focus it.
- Phrase the reason as the next thing to do: "Dai un nome alla categoria", "Inserisci la password",
  "Scegli almeno un conto". When a field already shows the error in red, don't repeat it in the hint.

```html
<mu-action-hint #hint [text]="reason()" />
<button mu-button size="m" [reason]="reason()" [disabled]="busy()" [attr.aria-describedby]="hint.id"
        (blocked)="hint.flash(); nameField.focus()" (click)="save()">Crea categoria</button>
```

```ts
protected readonly reason = computed(() => (this.name().trim() ? '' : 'Dai un nome alla categoria'));
```

In use: `mu-category-sheet` ("Crea categoria"), `mu-strong-auth-sheet` ("Conferma").

## Icon button — `button[mu-icon-button]`, `a[mu-icon-button]`

`import { IconButton } from '…/ui/icon-button/icon-button';`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `mu-icon-button` (attr value) | `'standard' \| 'filled' \| 'tonal' \| 'outlined' \| 'glass'` | `standard` | `glass` = 60 % white, for icon buttons on tinted cards (edit pencils in 7.11) |
| `icon` | `string` | **required** | |
| `label` | `string` | — | sets `aria-label` + `title` (**always give one**) |
| `size` | `number` (px) | `48` | 48 app bar · 44 composer · 40 feedback/send · 36 · 32 |
| `iconSize` | `number` | derived | ≥44 → 24, ≥36 → 20, else 18 |
| `toggle` | boolean attr | `false` | click flips `selected`, exposes `aria-pressed` |
| `[(selected)]` | `boolean` model | `false` | selected = filled glyph + selected colours |

```html
<button mu-icon-button icon="arrow_back" label="Indietro" (click)="back()"></button>
<button mu-icon-button="filled" icon="arrow_upward" [size]="40" label="Invia"></button>
<button mu-icon-button="tonal" icon="mic" [size]="36" label="Detta"></button>
<button mu-icon-button icon="star" toggle [(selected)]="fav" label="Preferito"></button>
```

## Split button — `mu-split-button`

`import { SplitButton } from '…/ui/split-button/split-button';`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `label` | `string` | **required** | main action text |
| `icon` | `string` | — | main action icon |
| `variant` | `'filled' \| 'tonal' \| 'outlined' \| 'elevated'` | `filled` | |
| `size` | `'s' \| 'm' \| 'l'` | `m` | 40 / 56 / 72 |
| `items` | `MenuItem[]` | — | when set, the chevron opens a built-in menu |
| `menuLabel` | `string` | `'Altre opzioni'` | aria-label of the chevron |
| `disabled` | boolean attr | `false` | |
| `(primaryClick)` | `void` | | main segment clicked |
| `(menuClick)` | `void` | | chevron clicked (always) — open your own sheet if no `items` |
| `(itemSelect)` | `MenuItem` | | menu entry chosen |

```html
<mu-split-button label="Apri il piano" icon="event_available"
  [items]="planActions" (primaryClick)="openPlan()" (itemSelect)="onAction($event.value)" />
```

## Menu — `mu-menu`

`import { Menu, MenuItem } from '…/ui/menu/menu';` — used by split button / select; usable directly.
Top-layer popover anchored under an element; light-dismiss, Esc, arrows/Home/End.

`MenuItem<T> = { value: T; label: string; icon?: string; meta?: string; disabled?: boolean; danger?: boolean }`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `items` | `MenuItem[]` | **required** | |
| `anchor` | `HTMLElement \| ElementRef` | previous sibling | element the menu hangs from |
| `[(open)]` | `boolean` model | `false` | |
| `selected` | `unknown` | — | shows a check + `menuitemradio` semantics |
| `align` | `'start' \| 'end'` | `start` | |
| `label` | `string` | — | aria-label |
| `(itemSelect)` | `MenuItem` | | then closes |
| `toggle()` | method | | call it from the anchor's `(click)` (handles light-dismiss correctly) |

```html
<button mu-icon-button icon="more_vert" label="Altro" (click)="menu.toggle()"></button>
<mu-menu #menu [items]="items" (itemSelect)="run($event.value)" />
```

## Select (dropdown chip) — `mu-select`

`import { Select } from '…/ui/select/select';` — outlined chip with ▾ (2.3 "2025 ▾", 2.5 "Oggi ▾").

| API | Type | Default |
| --- | --- | --- |
| `options` | `MenuItem<T>[]` | **required** |
| `[(value)]` | `T` model | — |
| `label` | `string` (aria) | — |
| `placeholder` | `string` | `'Seleziona'` |
| `icon` | `string` (leading) | — |
| `tone` | `ChipTone` | `outlined` |

```html
<mu-select label="Anno" [options]="years" [(value)]="year" />
```

## FAB — `button[mu-fab]`, `a[mu-fab]`

`import { Fab } from '…/ui/fab/fab';`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `mu-fab` (attr value) | `'primary' \| 'secondary' \| 'tertiary' \| 'surface' \| 'filled'` | `primary` | `primary` = primary-container (all mockups) |
| `icon` | `string` | **required** | |
| `label` | `string` | — | extended FAB ("Nuovo piano"); without it set `aria-label` |
| `aria-label` | `string` | — | accessible name of an icon-only FAB; always kept (also while collapsed) |
| `size` | `'s' \| 'm' \| 'l'` | `m` | 40 / 56 / 96 |
| `float` | `'none' \| 'above-nav' \| 'bottom'` | `none` | fixed at the bottom-end of the 430px app frame, 16px from the edge; `above-nav` sits 16px above the bottom navigation bar, `bottom` for screens without it |
| `scrollMode` | `'auto' \| 'collapse' \| 'hide' \| 'none'` | `auto` | floating only, while the page scrolls down: `auto` = collapse an extended FAB to its icon, hide an icon-only one; both return on scroll up, near the top and at the end of the page |
| `collapsed` | boolean attr | `false` | force the label hidden (spring) |

A floating FAB never covers content for good: while one is on screen every `mu-page` reserves 96px at its bottom
(global rule in `styles.scss`, no `fab` input needed), and it gets out of the way while the page scrolls.
Use at most one FAB per screen, and none when a visible row or button already does the same thing (Collegamenti
lists "Altre piattaforme", so it has no FAB).

```html
<button mu-fab icon="add" label="Nuovo piano" float="above-nav" (click)="create()"></button>
<a mu-fab icon="add" aria-label="Nuova posizione" float="above-nav" routerLink="/positions/new"></a>
<button mu-fab icon="alarm" label="Nuova sveglia" float="bottom" scrollMode="hide" (click)="startNew()"></button>
```

## Chip — `button[mu-chip]`, `a[mu-chip]`

`import { Chip } from '…/ui/chip/chip';`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `mu-chip` (attr value) | `'assist' \| 'filter' \| 'input' \| 'suggestion'` | `assist` | |
| `tone` | `'outlined' \| 'surface' \| 'container'` | `outlined` | `surface` = white chip on tinted cards (7.9 "Semiconduttori"), `container` = surface-container |
| `icon` | `string` | — | leading icon, primary coloured |
| `trailingIcon` | `string` | — | e.g. `arrow_drop_down` |
| `[(selected)]` | `boolean` model | `false` | filter: click toggles; selected = secondary-container + check |
| `(remove)` | `void` | | input chips: ✕ click, Backspace or Delete |

32px tall, 8px corners, 14px/600 label.

```html
<button mu-chip="filter" [(selected)]="onlyEtf">ETF</button>
<button mu-chip icon="stars" (click)="ask(q)">Sono troppo esposto?</button>
<button mu-chip tone="surface" icon="memory">Semiconduttori</button>
<button mu-chip="input" (remove)="drop(tag)">{{ tag }}</button>
```

## Chip set — `mu-chip-set`

`import { ChipSet, ChipOption } from '…/ui/chip/chip-set';`

`ChipOption<T> = { value: T; label: string; icon?: string; disabled?: boolean }`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `options` | `ChipOption<T>[]` | — | omit to lay out projected chips |
| `[(value)]` | `T` model | — | single selection (radiogroup, arrows select) |
| `[(values)]` | `readonly T[]` model | `[]` | with `multiple` |
| `multiple` | boolean attr | `false` | |
| `required` | boolean | `true` | single: clicking the selected chip does not clear it |
| `label` | `string` | — | aria-label of the group |
| `tone` | `ChipTone` | `outlined` | |
| `bleed` | boolean attr | `false` | scroll area runs under the 16px page gutters to the screen edge (3.2/3.3/3.5 rows) |
| `wrap` | boolean attr | `false` | wrap instead of horizontal scroll |

```html
<mu-chip-set label="Tipo di istituto" bleed [options]="kinds" [(value)]="kind" />
<mu-chip-set label="Filtri ETF" multiple [options]="etfFilters" [(values)]="active" />
<mu-chip-set label="Suggerimenti">
  <button mu-chip icon="stars">Riassunto del mese</button>
</mu-chip-set>
```

## Button group (connected, single choice) — `mu-button-group`

`import { ButtonGroup, ButtonGroupOption } from '…/ui/button-group/button-group';`

`ButtonGroupOption<T> = { value: T; label: string; icon?: string; disabled?: boolean }`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `options` | `ButtonGroupOption<T>[]` | **required** | segments share the full width, 2px gap |
| `[(value)]` | `T` model | — | |
| `label` | `string` | — | aria-label (radiogroup) |
| `size` | `'s' \| 'm' \| 'l'` | `l` | 36 / 40 / **44** |
| `check` | boolean | `true` | check icon in the selected pill; set `[check]="false"` for time ranges (2.3, 2.6, 3.4, 5.2) |
| `tone` | `'tonal' \| 'glass'` | `tonal` | `glass` = 60 % white segments on tinted cards (4.6, 7.6) |

Unselected = secondary-container, outer corners round, inner 8px; selected = fully round primary pill.

```html
<mu-button-group label="Blocca l'app dopo" [options]="lockOptions" [(value)]="lockAfter" />
<mu-button-group label="Periodo" size="s" [check]="false" [options]="ranges" [(value)]="range" />
```

## Switch — `mu-switch`

`import { Switch } from '…/ui/switch/switch';`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(checked)]` | `boolean` model | `false` | |
| `label` | `string` | — | aria-label |
| `labelledby` | `string` | — | id of the row title (use in list items) |
| `disabled` | boolean attr | `false` | |
| `icons` | boolean | `true` | check glyph in the thumb when on |

```html
<span id="hide-t">Nascondi importi</span>
<mu-switch [(checked)]="hideAmounts" labelledby="hide-t" />
```

## Checkbox — `mu-checkbox`

`import { Checkbox } from '…/ui/checkbox/checkbox';` — mockup glyphs (`check_box` / `check_box_outline_blank`), 40px target.

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(checked)]` | `boolean` model | `false` | |
| `[(indeterminate)]` | `boolean` model | `false` | |
| `label` / `labelledby` | `string` | — | when there is no projected text |
| `disabled` | boolean attr | `false` | |
| content | text | | clickable label, 12px after the box |

```html
<mu-checkbox [(checked)]="remember">Non chiedere più su questo telefono</mu-checkbox>
<mu-checkbox [(checked)]="row.included" [label]="row.name" />   <!-- trailing in a list row -->
```

## Radio — `mu-radio` + `mu-radio-group`

`import { Radio } from '…/ui/radio/radio'; import { RadioGroup } from '…/ui/radio/radio-group';`

`mu-radio`: `option: T` (inside a group), `[(checked)]` (standalone only), `label`, `labelledby`, `disabled`, projected text.

`mu-radio-group`: `[(value)]: T`, `label`, `appearance: 'plain' | 'cards' | 'connected' | 'tiles'` (default `plain`).
Role radiogroup, roving tabindex, arrows/Home/End.

```html
<mu-radio-group label="Conto" [(value)]="account">
  <mu-radio option="personal">Personale</mu-radio>
  <mu-radio option="joint">Cointestato</mu-radio>
</mu-radio-group>
```

## Radio card — `mu-radio-card` (inside `mu-radio-group`)

`import { RadioCard } from '…/ui/radio/radio-card';`

| API | Type | Notes |
| --- | --- | --- |
| `option` | `T` **required** | |
| `headline` | `string` **required** | 16px/600 (14px in tiles) |
| `description` | `string` | 12px |
| `icon` | `string` | tiles only (top-left) |
| `disabled` | boolean attr | |
| `[leading]` slot | element | rows only: shape/avatar (e.g. a layout `mu-shape`) |
| default slot | content | appended under the description |

Group `appearance` decides the look:

- `cards` — 1.10: separate cards (12px gap), surface-container / 20px; selected → primary-container,
  2px primary outline, 32px corners. Trailing radio glyph.
- `connected` — 8.3: grouped list (4px gap), 24px outer / 6px inner corners on surface-container-low.
- `tiles` — 8.5: 2-column grid (8px gap); selected tile → primary, white text, check_circle, 28px corners.

```html
<mu-radio-group label="Dove gira il modello" appearance="cards" [(value)]="aiMode">
  <mu-radio-card option="device" headline="Sul dispositivo" description="Più lento, nessun dato esce dal telefono">
    <mu-shape leading … />
  </mu-radio-card>
</mu-radio-group>

<mu-radio-group label="Ruolo" appearance="tiles" [(value)]="role">
  <mu-radio-card option="owner" icon="handshake" headline="Co-titolare" description="Stessi poteri, quote condivise" />
  <mu-radio-card option="read" icon="visibility" headline="Sola lettura" description="Vede saldi e report" />
</mu-radio-group>
```

## Text field — `mu-text-field`

`import { TextField } from '…/ui/text-field/text-field';` — outlined, 16px corners, 56px, label above value.

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(value)]` | `string` model | `''` | |
| `label` | `string` | — | floats inside when empty & unfocused |
| `type` | `'text' \| 'email' \| 'password' \| 'number' \| 'tel' \| 'url' \| 'search' \| 'date' \| 'month' \| 'time'` | `text` | `password` adds a show/hide toggle |
| `inputmode` | `'text' \| 'decimal' \| 'numeric' \| 'tel' \| 'email' \| 'url' \| 'search' \| 'none'` | — | |
| `placeholder`, `autocomplete`, `name`, `maxlength` | | — | forwarded to the input |
| `leadingIcon` | `string` | — | 24px |
| `trailingIcon` | `string` | — | e.g. `calendar_month`, `contacts` |
| `trailingAction` | boolean attr | `false` | trailing icon becomes a button → `(trailingClick)` |
| `trailingLabel` | `string` | icon name | aria-label of that button |
| `prefix` / `suffix` | `string` | — | unit text ("€", "pz") |
| `supportingText` | `string` | — | helper below |
| `error` | `string \| null` | — | non-empty → error state + message (`role=alert`) |
| `strong` | boolean attr | `false` | semibold value (5.6) |
| `multiline` / `rows` | boolean / number | `false` / `3` | auto-growing textarea |
| `disabled`, `readonly`, `required` | boolean attr | `false` | |
| `(enter)` | `string` | | Enter in single-line mode |
| `(blurred)` | `void` | | |
| `focus()` | method | | |

```html
<mu-text-field label="Email" type="email" autocomplete="email" leadingIcon="mail" [(value)]="email" />
<mu-text-field label="Password principale" type="password" leadingIcon="lock" [(value)]="pwd" />
<mu-text-field label="Quantità" inputmode="decimal" suffix="pz" [(value)]="qty" />
<mu-text-field label="Data" trailingIcon="calendar_month" trailingAction trailingLabel="Scegli data"
  (trailingClick)="pick()" [(value)]="date" />
<mu-text-field label="Importo" inputmode="decimal" [error]="amountError()" [(value)]="amount" />
```

## Search bar — `mu-search-bar`

`import { SearchBar } from '…/ui/search-bar/search-bar';` — 56px pill, surface-container-high.

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(value)]` | `string` model | `''` | |
| `placeholder` | `string` | `label` | |
| `label` | `string` | — | floats above the query when focused/filled (3.5) |
| `icon` | `string` | `search` | |
| `(search)` | `string` | | Enter |
| `(cleared)` | `void` | | ✕ button or Esc |
| content | buttons | | extra trailing actions (e.g. mic) |

```html
<mu-search-bar placeholder="Cerca tra 400+ banche, broker, exchange" [(value)]="query" />
<mu-search-bar label="ISIN, ticker o nome" [(value)]="q" (search)="run($event)" />
```

## Prompt field — `mu-prompt-field`

`import { PromptField } from '…/ui/prompt-field/prompt-field';`

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(value)]` | `string` model | `''` | |
| `layout` | `'box' \| 'bar'` | `box` | `box` = 7.11 text box with mic + send (Ctrl/⌘+Enter); `bar` = 7.2 chat composer pill with +, mic, send: grows to 6 lines then scrolls; desktop Enter sends, Shift+Enter new line; touch devices Enter = new line, the button sends |
| `busy` | boolean attr | `false` | a message is on its way: typing stays possible, the send button becomes a progress ring |
| `placeholder`, `label` | `string` | — | label = aria-label |
| `rows` | `number` | `2` | min rows (box) |
| `showVoice` / `showAttach` | boolean | `true` | |
| `keepOnSend` | boolean attr | `false` | otherwise cleared after send |
| `disabled` | boolean attr | `false` | |
| `(send)` | `string` | | trimmed text; send is disabled while blank |
| `(voice)` / `(attach)` | `void` | | |

```html
<mu-prompt-field layout="box" label="Descrivila a parole" [(value)]="prompt" (send)="parse($event)" />
<mu-prompt-field layout="bar" placeholder="Chiedi all'agente…" (send)="ask($event)" />
```

## Slider — `mu-slider`

`import { Slider } from '…/ui/slider/slider';` — 16px track, 4px handle (40px; 32px `compact`).

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(value)]` | `number` model | `0` | |
| `min` / `max` / `step` | `number` | `0` / `100` / `1` | |
| `label` / `labelledby` | `string` | — | |
| `format` | `(v: number) => string` | `String` | value bubble while dragging + `aria-valuetext` |
| `labels` | `string[]` | `[]` | captions under the track, spread evenly |
| `stops` | `'none' \| 'end' \| 'steps'` | `none` | stop dots |
| `compact` | boolean attr | `false` | 32px handle (4.5 lists) |
| `disabled` | boolean attr | `false` | |

Keyboard: arrows ±step, PageUp/Down ±10 %, Home/End.

```html
<mu-slider label="Accantonamento mensile" [max]="500" [step]="10" [format]="euro"
  [labels]="['0 €', '250 €', '500 €']" [(value)]="monthly" />
```

## Code input (OTP) — `mu-code-input`

`import { CodeInput } from '…/ui/code-input/code-input';` — 60px boxes, 8px gap (1.5).

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `[(value)]` | `string` model | `''` | digits only |
| `length` | `number` | `6` | |
| `label` | `string` | `'Codice'` | aria-label prefix |
| `masked` | boolean attr | `false` | dots |
| `error` | boolean attr | `false` | error colours + shake |
| `disabled` | boolean attr | `false` | |
| `(complete)` | `string` | | all digits entered |
| `focus()` / `reset()` | methods | | |

Paste, auto-advance, Backspace and SMS autofill work (one hidden native input).

```html
<mu-code-input label="Codice dell'app authenticator" [(value)]="code" (complete)="verify($event)" />
```

## PIN pad + PIN dots — `mu-pin-pad`, `mu-pin-dots`

`import { PinPad } from '…/ui/pin-pad/pin-pad'; import { PinDots } from '…/ui/pin-dots/pin-dots';`

`mu-pin-pad` (3×4 grid, 72px tonal pill keys, fingerprint + backspace):

| API | Type | Default |
| --- | --- | --- |
| `[(value)]` | `string` model | `''` |
| `maxLength` | `number` | `6` |
| `showBiometric` | boolean | `true` |
| `captureKeyboard` | boolean attr | `false` (physical digits/Backspace) |
| `disabled` | boolean attr | `false` |
| `label` | `string` | `'Tastierino PIN'` |
| `(complete)` | `string` | |
| `(biometric)` | `void` | |

`mu-pin-dots`: `length` (6), `filled` (number), `error` (boolean). 14px outlined → 20px primary shapes.

```html
<mu-pin-dots [length]="6" [filled]="pin().length" [error]="wrong()" />
<mu-pin-pad [(value)]="pin" [maxLength]="6" captureKeyboard (complete)="unlock($event)" (biometric)="bio()" />
```

## Icon picker — `mu-icon-picker`

`import { IconPicker, IconPickerOption } from '…/ui/icon-picker/icon-picker';` — 6.2 "Icona" row of 52px shapes.

`IconPickerOption<T> = { value: T; icon: string; label: string }` · `options` (required), `[(value)]`, `label`.

```html
<mu-icon-picker label="Icona" [options]="goalIcons" [(value)]="icon" />
```

## Feedback — `mu-feedback`

`import { Feedback, FeedbackValue } from '…/ui/feedback/feedback';` — "Ti è stato utile?" thumbs up / down (7.5, 7.8).

| API | Type | Default |
| --- | --- | --- |
| `[(value)]` | `'up' \| 'down' \| null` | `null` (clicking the active one clears) |
| `label` | `string` | — (question text on the left) |
| `variant` | `'outlined' \| 'tonal' \| 'standard'` | `outlined` (7.5); `tonal` for 7.8 |

```html
<mu-feedback label="Ti è stato utile?" [(value)]="vote" />
```

---

## Which control for which mockup

| Screen | Control |
| --- | --- |
| 1.3 / 3.2 / 3.5 search | `mu-search-bar` (+ `mu-chip-set bleed` below) |
| 1.4, 3.6, 5.6, 6.2, 8.3, 8.5 fields | `mu-text-field` |
| 1.5 code | `mu-code-input`, "Non chiedere più" → `mu-checkbox` |
| 1.7 PIN | `mu-pin-dots` + `mu-pin-pad` |
| 1.8 / 1.9 / 2.6 / 5.6 / 7.1 / 7.10 / 8.4 toggles | `mu-switch` (trailing in list items) |
| 1.9 / 2.3 / 2.6 / 3.4 / 3.6 / 4.6 / 5.2 / 7.3 / 7.6 / 8.5 segmented | `mu-button-group` |
| 1.10, 8.3 option lists · 8.5 roles | `mu-radio-group` + `mu-radio-card` (`cards` / `connected` / `tiles`) |
| 8.1 account list radios | `mu-radio` as trailing control (`labelledby`) |
| 4.6, 5.6, 3.7 checklists | `mu-checkbox` as trailing control |
| 2.1 "Apri il piano" | `mu-split-button` |
| "+ Aggiungi", "+ Nuovo piano", "Chiedi", "Nuova sveglia" | `button[mu-fab]` with `float="above-nav"` |
| 2.3 "2025 ▾", 2.5 "Oggi ▾" | `mu-select` |
| 6.2 icon row · slider | `mu-icon-picker` · `mu-slider` |
| 4.5 target sliders | `mu-slider compact` |
| 7.2 composer · 7.11 prompt | `mu-prompt-field layout="bar"` · `layout="box"` |
| 7.5 / 7.8 "Ti è stato utile?" | `mu-feedback` |
