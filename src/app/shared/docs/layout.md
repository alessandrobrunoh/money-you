# Layout, surfaces and formatting

Shared building blocks for every screen. Live catalogue: `/ui` (first section).
All components are standalone + OnPush; import the class you need into your page's `imports`.
Colours always come from tokens; the "Tone" tables below say which token each tone maps to.

Paths below are relative to `src/app/shared/`.

## Contents

- [Screen skeleton](#screen-skeleton)
- [Tones](#tones) (shared colour vocabulary)
- [mu-top-app-bar](#mu-top-app-bar) · [mu-tabs](#mu-tabs) · [mu-page](#mu-page) · [mu-bottom-actions](#mu-bottom-actions)
  · [mu-step-indicator](#mu-step-indicator-wizards)
- [mu-section-header](#mu-section-header)
- [mu-card](#mu-card) · [mu-media](#mu-media) · [mu-callout](#mu-callout) · [mu-error-state](#mu-error-state)
- [mu-list / mu-list-item](#mu-list--mu-list-item) · [mu-list-icon](#mu-list-icon)
- [mu-avatar](#mu-avatar) · [mu-shape](#mu-shape) · [mu-badge](#mu-badge)
- [mu-stat-tile / mu-stat-grid](#mu-stat-tile--mu-stat-grid) · [mu-amount](#mu-amount)
- [mu-key-value](#mu-key-value) · [mu-divider](#mu-divider) · [mu-scroll-row](#mu-scroll-row)
- [mu-bottom-sheet](#mu-bottom-sheet) · [Snackbar](#snackbar)
- [format (money, numbers, dates, "Nascondi importi")](#format)
- [Mockup → component cheat sheet](#mockup--component-cheat-sheet)

---

## Screen skeleton

Every mockup screen is: top app bar → (tabs) → content column → (sticky bottom actions).
The shell already draws the bottom navigation bar; never draw the phone status bar.

```html
<mu-top-app-bar variant="large" title="Collegamenti" subtitle="3 piattaforme collegate" />
<mu-page fab>                       <!-- 8px 16px 24px padding, 14px gap; fab → 96px bottom -->
  <mu-card>…</mu-card>
  <mu-section-header title="Altre piattaforme" />
  <mu-list>…</mu-list>
</mu-page>
<mu-bottom-actions row>             <!-- only on screens with "Bottom Actions" -->
  <button mu-button="outlined" size="m">Modifica</button>
  <button mu-button size="m">Continua</button>
</mu-bottom-actions>
```

Your page component's `:host` should be `display: flex; flex-direction: column;` so that
`mu-bottom-actions` (which has `margin-top: auto`) sits at the bottom on short screens.

### Text selection (`.mu-selectable`)

The app behaves like a native one: `body` sets `user-select: none`, `-webkit-touch-callout: none` and a transparent
tap highlight (`src/styles.scss`), so double taps, long presses and click-drags on cards, buttons, chips, lists,
sliders, charts and the nav bar never highlight text. Links and images can't be dragged, and controls have
`touch-action: manipulation` (no double-tap zoom on the PIN pad).

Inputs, textareas and `[contenteditable]` stay selectable. Anything else a person would reasonably copy (a chat
message, an email address, an IBAN, an ISIN) opts back in with the `.mu-selectable` class; it also applies to the
element's children:

```html
<p class="bubble mu-selectable">{{ message.text }}</p>
<mu-list-item class="mu-selectable" [headline]="user.email" />
<span class="mu-selectable">{{ position.isin }}</span>
```

Codes that must be copied whole (recovery codes, the TOTP secret) use `user-select: all` instead, so one tap selects
the full value. Don't put `.mu-selectable` on interactive rows or cards: their state layers set `user-select: none`.

---

## Tones

`ui/tone/tone.ts` — `MuTone`, `MU_TONES`, `MuTextTone`, `MU_TEXT_TONES`, `soften(color, pct)`.

| tone        | container (soft bg)                 | on-container | strong (filled bg / accent icon) |
|-------------|-------------------------------------|--------------|-----------------------------------|
| `neutral`   | surface-container-high `#ECE6F0`    | `#49454F`    | `#49454F`                         |
| `primary`   | primary-container `#EADDFF`         | `#21005D`    | primary `#6750A4`                 |
| `secondary` | secondary-container `#E8DEF8`       | `#1D192B`    | secondary `#625B71`               |
| `tertiary`  | tertiary-container `#FFD8E4`        | `#31111D`    | tertiary `#7D5260`                |
| `success`   | success-container `#C8EFC0`         | `#0A2E0D`    | success `#2E6B30`                 |
| `warning`   | warning-container `#FFDDB8`         | `#2C1600`    | warning `#8B5000`                 |
| `error`     | error-container `#F9DEDC`           | `#410E0B`    | error `#B3261E`                   |
| `inverse`   | inverse-surface `#322F35`           | `#F5EFF7`    | `#322F35`                         |

`MuTextTone` (for values / supporting text): `default` (#1D1B20), `variant` (#49454F), `primary`,
`success`, `warning`, `error`, `tertiary`, `inherit`.

### Tone rule: colour means something

A colour tells the user how to feel about a number, so use each one for one meaning only:

| Content | Tone | Examples |
| --- | --- | --- |
| Estimates, projections, plain facts and changes that are neither good nor bad | **neutral**: card `surface` / `high`, stat tile `surface` / `high`, text `default` / `variant` | "Se vendessi tutto oggi ≈ € 237", "Ogni mese € 1.000, era € 900", a target moved from 30 % to 35 % |
| The agent speaking (reports, briefings, its suggestions) | **tertiary** (`stars` icon) | "Report del mattino pronto", the Briefing hero |
| Brand / the main object of the screen | **primary** | wealth hero, the plan amount card |
| A real good state | **success** | a gain, "In linea", a goal reached |
| A real bad state or a failure | **error** | a loss, an overdue payment, a failed load |
| Needs attention soon, not yet bad | **warning** | over target, a source not synced for 30 days |

- Zero is not good: a 0 % change stays neutral. Colour signed values with `signTone(v)` or `v | signTone`
  (`ui/tone/tone.ts`): `+` → success, `−` → error, 0 / null → variant; `{ invert: true }` for costs, where up is bad.
- Don't use red or pink containers for neutral information, and don't use green tiles for "no change".
- Never rely on colour alone: keep the sign (`+` / `−`) or a word ("in perdita") next to it.

```html
<mu-stat-tile label="Settimana" [value]="r.week | pct: { signed: true }" [valueTone]="r.week | signTone" />
<mu-stat-tile tone="high" label="Ogni mese" [value]="after | euro" [sub]="'era ' + (before | euro)" />
<mu-card tone="high">…an estimate…</mu-card>
```

### Light and dark theme

`src/styles.scss` defines every `--mu-*` colour twice: the light set on `:root` and the M3 dark set in the
`dark-tokens` mixin. The dark set applies when the device prefers dark and the person kept "Sistema", or when they
chose "Scuro"; "Chiaro" forces light. The choice lives on the profile sheet ("Aspetto") and is stored per device by
`ThemeService` (`core/theme/theme.ts`: `preference()`, `scheme()`, `set('system' | 'light' | 'dark')`), which sets
`<html data-theme>` and the `theme-color` metas; an inline script in `index.html` applies it before the first paint.

The colours themselves are **Material You**: generated from the seed, style and contrast chosen in
Impostazioni → Aspetto, and they override the static values at runtime. See [theming.md](theming.md) for the API and
the full token map.

Rules so screens work in both themes:

- Use tokens only. No `#fff`, `white`, `black` or `rgb(255 255 255 / …)` in components or templates.
- Tracks and glass controls on a tinted card: `var(--mu-tint-track)` (opaque white in light) and
  `var(--mu-tint-glass)` (60% white in light); both become faint white in dark.
- Category colours: `var(--mu-cat-*)` or `categoryColor(token)`; both have dark variants.
- Check a new screen with DevTools → Rendering → `prefers-color-scheme: dark`, or pick "Scuro" in the profile sheet.

---

## mu-top-app-bar

`import { TopAppBar } from '…/shared/ui/top-app-bar/top-app-bar';`

| input | type | default | notes |
|---|---|---|---|
| `title` | string | `''` | |
| `variant` | `'small' \| 'large'` | `'small'` | small = 22px title inline after the back arrow; large = icon row, then headline |
| `titleSize` | `'l' \| 'm'` | `'l'` | large only: 32px / 28px (check the mockup HTML: `text-[32px]` vs `text-[28px]`) |
| `eyebrow` | string | `''` | large only, 12px semibold above title ("PASSO 1 DI 3") |
| `eyebrowTone` | `'primary' \| 'tertiary'` | `'primary'` | tertiary = 1.5 "NUOVO DISPOSITIVO RILEVATO" |
| `subtitle` | string | `''` | large only, 14px variant |
| `leading` | `'back' \| 'close' \| 'none'` | `'back'` | `none` leaves a 12px spacer (tab roots: Home, Posizioni, Piani, Obiettivi, Agente) |
| `backLink` | string | `/home` | parent screen: the fallback when there is no in-app entry to go back to |
| `leadingLabel` | string | "Indietro"/"Chiudi" | aria-label |
| `handleLeading` | boolean | `true` | `false` = do nothing by default, just emit `(leadingClick)` |
| `sticky` | boolean | `true` | small only; tints to surface-container when scrolled (CSS scroll timeline) |

Outputs: `(leadingClick)`. Default leading behaviour (`NavigationHistory.back`): history back when
the screen was reached inside the app; on a deep link / fresh tab, navigate to `backLink` (or `/home`)
**replacing** the current entry. The button never pushes, so ← and the browser / Android back can't
loop between a child and its parent. After a save / create / delete, leave the form with
`NavigationHistory.finish(url)` (back to `url` if it is below, else replace), never a plain `navigate`.

Slots: default = trailing actions (use `button[mu-icon-button]`, 48px, from the controls agent);
`[start]` = custom content after the leading area (2.1 account chip); `[below]` = block under the
title with 16px side padding (e.g. a wavy step progress: "Passo 2 di 3").

```html
<mu-top-app-bar title="Allocazione">
  <button mu-icon-button icon="more_vert" label="Altre opzioni"></button>
</mu-top-app-bar>

<mu-top-app-bar title="Nuova posizione" leading="close" />

<mu-top-app-bar variant="large" titleSize="m" eyebrow="PASSO 1 DI 3" title="Come dividi i soldi ogni mese?" />

<mu-top-app-bar variant="large" leading="none" title="Posizioni" subtitle="Aggiornato 2 giorni fa">
  <button mu-icon-button icon="search" label="Cerca"></button>
  <button mu-icon-button icon="sync" label="Aggiorna"></button>
</mu-top-app-bar>

<!-- 2.1 Home: no title, account chip on the left -->
<mu-top-app-bar leading="none">
  <button start class="account-chip">…</button>
  <button mu-icon-button icon="visibility_off" label="Nascondi importi"></button>
  <button mu-icon-button icon="notifications" label="Notifiche"></button>
</mu-top-app-bar>

<mu-top-app-bar title="Bozza v4" leading="close">
  <div below>
    <span class="mu-label-m mu-text-primary">Passo 2 di 3 · cosa compri ogni mese</span>
    <!-- wavy progress from the charts agent -->
  </div>
</mu-top-app-bar>
```

Note: in several mockups the "Passo N di M" stepper sits in the Content column instead of the bar
(3.6, 4.2, 8.3) — putting it in `[below]` or as the first child of `mu-page` both match.

---

## mu-tabs

`import { Tabs, TabItem } from '…/shared/ui/tabs/tabs';`

M3 primary tabs, full width, 14px semibold labels, 3px indicator, 1px divider. Place directly
under the top app bar, outside `mu-page`.

| input / model | type | notes |
|---|---|---|
| `tabs` (required) | `TabItem[]` = `{ id, label, icon? }[]` | |
| `[(selected)]` | `string` | model, selected tab id |
| `ariaLabel` | string | name of the tablist |
| output `(tabChange)` | `string` | user picked a tab |

Methods `tabId(id)` / `panelId(id)` give DOM ids for `aria-labelledby` on your panel.
Keyboard: ←/→, Home/End.

```html
<mu-tabs [tabs]="tabs" [(selected)]="tab" ariaLabel="Sezioni agente" />
@switch (tab()) { @case ('attivita') { … } @case ('chat') { … } }
```

---

## mu-page

`import { Page } from '…/shared/ui/page/page';`

Content column = mockup "Content" layer: `padding: 8px 16px 24px`, flex column.

| input | type | default | notes |
|---|---|---|---|
| `gap` | number | `14` | mockups use 12 / 14 / 16 / 18 / 20 (read the Content `gap-[..]`) |
| `fab` | boolean | `false` | bottom padding 96px. Automatic while a floating `mu-fab` is on screen (rule in `styles.scss`) |
| `padding` | string | – | CSS padding override, e.g. `'40px 24px 0'` (1.1) |

---

## mu-bottom-actions

`import { BottomActions } from '…/shared/ui/bottom-actions/bottom-actions';`

Sticky footer = mockup "Bottom Actions" (24 screens): surface bg, `12px 16px 28px`, 8px gap,
children stacked. `row` (input) lays children side by side with equal widths; or wrap a subset
in an element with the `row` attribute.

```html
<mu-bottom-actions>
  <button mu-button size="l" full>Salva 3 posizioni</button>
  <a mu-button="text" routerLink="…">Importa un altro screenshot</a>
</mu-bottom-actions>

<mu-bottom-actions row>
  <button mu-button="tonal" size="m" icon="sync">Aggiorna</button>
  <button mu-button size="m" icon="add">Nuovo acquisto</button>
</mu-bottom-actions>
```

---

## mu-step-indicator (wizards)

`import { StepIndicator } from '…/shared/ui/step-indicator/step-indicator';`
`import { wizardState, injectInWizard } from '…/shared/ui/step-indicator/wizard';`

"Passo N di M" + wavy progress bar above a wizard step. **Rule: show a step count only when every earlier
step was actually shown.** A screen that is also reachable directly (a FAB, a list row, a deep link) must not
say "Passo 3 di 3". So the wizard marks its own navigations with router state, and the screen checks it:

| API | Type | Notes |
| --- | --- | --- |
| `step`, `total` | number (required) | 1-based |
| `label` | string | after the count: "Passo 1 di 2 · cosa compri ogni mese" |
| `flow` | string | render only when the screen was reached with `wizardState(flow)`. Omit on wizard-only screens (onboarding, "Nuovo conto") |
| `wizardState(flow)` | `{ muWizard: flow }` | pass as `[state]` on links / `state` in `navigate()` that move *inside* the wizard |
| `injectInWizard(flow)` | boolean | same check for other markup, e.g. a top-app-bar `eyebrow`. Call in a field initialiser |

The state lives in the history entry, so back / forward and reload keep the answer.

```html
<!-- plans list: the FAB starts the wizard -->
<a mu-fab icon="add" label="Nuovo piano" routerLink="/plans/new" [state]="wizard"></a>  <!-- wizard = wizardState('plan') -->
<!-- builder: step 1, shown only when the wizard opened it -->
<mu-step-indicator flow="plan" [step]="1" [total]="2" label="cosa compri ogni mese" />
<!-- approval: step 2 as an eyebrow -->
<mu-top-app-bar variant="large" [eyebrow]="inWizard ? 'PASSO 2 DI 2' : ''" title="Approva il nuovo piano" />
```

```ts
this.router.navigate(['/plans/approve'], { queryParams: { id }, state: wizardState('plan') });
protected readonly inWizard = injectInWizard('plan');
```

Wizards today: `position` (instrument search → new position form), `plan` (builder → approval). Onboarding and
"Nuovo conto" are wizard-only screens and use the indicator / eyebrow without `flow`.

---

## mu-section-header

`import { SectionHeader } from '…/shared/ui/section-header/section-header';`

Mockup "<Name> Header" rows: `padding 8px 4px 0`, 16px semibold title.

| input | type | notes |
|---|---|---|
| `title` (required) | string | |
| `subtitle` | string | 12px variant under the title ("all'anno") |
| `count` | string \| number | secondary count badge ("3", "3 di 4 ok", "€ 820/mese") |
| `trailing` | string | 16px semibold value on the right (3.3 "€ 786,40") |
| `action` | string | primary 14px semibold link ("Dettaglio", "Famiglia € 29.840") |
| `actionLink` | string \| any[] | routerLink for `action`; without it `(actionClick)` is emitted |
| `variant` | `'title' \| 'label'` | `label` = 12px variant group label, no padding (8.1 "I MIEI CONTI") |
| `level` | number | aria heading level (default 2) |

Slots: `[leading]` (avatar before the title, 3.3), `[trailing]` (e.g. a tonal "+ Nuova" button).

```html
<mu-section-header title="Allocazione" action="Dettaglio" actionLink="/home/allocazione" />
<mu-section-header title="Posizioni in liquidità" count="3" />
<mu-section-header title="Kraken" [trailing]="786.4 | euro: { decimals: 2 }">
  <mu-avatar leading initials="K" shape="cookie" tone="tertiary" filled [size]="32" />
</mu-section-header>
<mu-section-header title="Automazioni">
  <button trailing mu-button="tonal" icon="add">Nuova</button>
</mu-section-header>
```

---

## mu-card

`import { Card } from '…/shared/ui/card/card';`
Selectors: `mu-card`, `a[mu-card]`, `button[mu-card]` (interactive: state layer + spring press).

Flex container (column by default) with a gap, so children need no wrappers.

| input | type | default | notes |
|---|---|---|---|
| `tone` | `'surface' \| 'low' \| 'high' \| 'highest' \| 'lowest' \| 'bright' \| 'outlined' \| 'primary' \| 'secondary' \| 'tertiary' \| 'success' \| 'warning' \| 'error' \| 'inverse'` | `'surface'` | surface = `#F3EDF7`, low `#F7F2FA`, high `#ECE6F0`, highest `#E6E0E9`, lowest white, bright `#FEF7FF`; colour tones use container/on-container (see Tones) |
| `soft` | boolean | `false` | tone at 60% (6.1 goal cards `#C8EFC099`, `#EADDFF99`) |
| `radius` | number | `28` | mockups: 16, 20, 24, 28, 32, 36, 40 |
| `padding` | number | `20` | mockups: 12, 16, 18, 20, 22, 24 |
| `gap` | number | `14` | |
| `direction` | `'column' \| 'row'` | `'column'` | |
| `align` | `'stretch' \| 'center' \| 'flex-start' \| 'flex-end'` | `'stretch'` | CSS align-items |

Common mockup combos (bg · radius · padding):
- Hero ("Wealth Hero", "Category Hero"): `tone="primary" [radius]="36" [padding]="22"`
- Content card ("Plan Card", "Allocation Card"): defaults (`surface`, 28, 20)
- Platform / goal cards: `[radius]="32"` (tone per state)
- Big hero with shape (8.6, 8.2): `[radius]="40" [padding]="22"` (`success` / `inverse`)

```html
<mu-card tone="primary" [radius]="36" [padding]="22">…</mu-card>
<a mu-card routerLink="/agente/report" tone="tertiary" direction="row" align="center">…</a>
<mu-card tone="success" soft [radius]="32">…</mu-card>
```

---

## mu-media

`import { Media } from '…/shared/ui/media/media';`

"Leading · title/subtitle · trailing" row used as the head of most cards (Kraken/Revolut cards,
goal cards, agent card, gift link, family view). No background; text colour inherited, subtitle
at 80% of it (= `#49454F` on neutral cards, `#31111DCC` on tertiary).

| input | type | default | notes |
|---|---|---|---|
| `title` | string | | |
| `subtitle` | string | | 12px |
| `titleSize` | `'s' \| 'm' \| 'l'` | `'s'` | 14px semibold / 16px semibold / 22px bold |
| `gap` | number | `14` | |

Slots: `[leading]`, default (extra lines under subtitle), `[trailing]`.

```html
<mu-card [radius]="32">
  <mu-media title="Kraken" subtitle="Chiave API · sola lettura" titleSize="m">
    <mu-avatar leading initials="K" shape="cookie" tone="primary" filled [size]="52" />
    <mu-badge trailing tone="success" icon="sync">4 min fa</mu-badge>
  </mu-media>
  …
</mu-card>

<mu-card tone="success" soft [radius]="32">
  <mu-media title="Fondo emergenza" subtitle="6 mesi di spese" titleSize="l">
    <mu-list-icon leading icon="health_and_safety" shape="cookie" tone="success" filled [size]="56" [iconSize]="28" />
    <span trailing class="mu-title-l mu-text-success">100%</span>
  </mu-media>
</mu-card>
```

---

## mu-callout

`import { Callout } from '…/shared/ui/callout/callout';`

Mockup "Banner" (16px padding, 24px radius, 24px icon, 14/20 text) and smaller notes.

| input | type | default | notes |
|---|---|---|---|
| `tone` | `MuTone \| 'lowest' \| 'glass'` | `'primary'` | primary = agent suggestion (`stars`), secondary = info, warning, error, success |
| `icon` | string | – | Material Symbol |
| `title` | string | – | bold first line (4.6 "Orizzonte breve…", 7.11 "Permessi") |
| `size` | `'m' \| 's'` | `'m'` | `s` = compact note: 10/12 padding, 16 radius, 18px icon, 12px text |
| `variant` | `'filled' \| 'plain'` | `'filled'` | `plain` = no bg, 18px icon + 12px text in strong colour |

Slots: default text, `[actions]` (right-aligned row, 8px gap), `[trailing]`.

| mockup | usage |
|---|---|
| 2.1 "Crypto sopra il target…" + Ignora / Applica pausa | `<mu-callout icon="stars">… <ng-container actions><button mu-button="text">Ignora</button><button mu-button>Applica pausa</button></ng-container></mu-callout>` |
| 2.2 "Versa 62 €…" + Aggiungi al piano | same with one button |
| 1.8 / 8.2 info | `tone="secondary" icon="encrypted"` / `icon="lock"` |
| 2.3, 3.7 warnings | `tone="warning" icon="warning"` |
| 5.1 error + "Riduci tetti" | `tone="error" icon="error"` + action |
| 2.4 good news | `tone="success" icon="flag"` |
| 1.3 "Vede i saldi…" (white note in card) | `tone="lowest" size="s" icon="lock"` |
| 3.6 AI note in a primary card | `tone="glass" size="s" icon="stars"` |
| 3.1 "Verificato…" line | `tone="success" variant="plain" icon="verified_user"` |
| 3.1 "Ultimo import 34 giorni fa" | `tone="warning" variant="plain" icon="schedule"` |

---

## mu-error-state

`import { ErrorState, errorKind } from '…/shared/ui/error-state/error-state';`

What to show when loading fails. Never print "Qualcosa è andato storto" alone: say **what** failed and give the
next step. Pass the raw error (`resource.error()`, a caught `ApiError` / `HttpErrorResponse`); the copy follows
its kind (`errorKind(err)`):

| Kind | When | Copy (default) | Actions |
| --- | --- | --- | --- |
| `offline` | network error, `navigator.onLine === false` | "Sei offline" · "Controlla la connessione e riprova." | Riprova (+ back) |
| `not-found` | 404, or 400 on a malformed id | `notFoundTitle` / `notFoundText` ("Esecuzione non trovata") | back link |
| `forbidden` | 403 (not step-up auth) | "Non hai accesso" | back link |
| `failed` | anything else | `title` ("Obiettivi non disponibili") · "Riprova tra poco…" | Riprova (+ back) |

| API | Type | Default | Notes |
| --- | --- | --- | --- |
| `error` | `unknown` (required) | | the raw error |
| `title` | string | "Non è stato possibile caricare" | for `failed`: name what failed |
| `notFoundTitle`, `notFoundText` | string | "Non trovato" · generic | name the object: "Piano non trovato" |
| `backLink`, `backLabel` | string | – · "Torna indietro" | where the user can go instead |
| `layout` | `'page' \| 'inline'` | `page` | `page` = centred, replaces the screen content (detail screens); `inline` = error callout for one section |
| `retryable` | boolean | `true` | hide "Riprova" when nothing can be retried |
| `(retry)` | void | | **always bind it**: reload the failed resource(s) |

```html
<mu-error-state [error]="runRes.error()" notFoundTitle="Esecuzione non trovata" backLink="/agent"
                backLabel="Torna all'agente" (retry)="runRes.reload()" />
<mu-error-state layout="inline" [error]="store.error()" title="Obiettivi non disponibili" (retry)="store.reload()" />
```

In use: agent run (7.4), plan approval (4.3), goals list (6.1). For errors of an action the user just took
(a save that failed) keep the inline `mu-callout tone="error"` / field errors next to the action instead.

---

## mu-list / mu-list-item

`import { List } from '…/shared/ui/list/list';`
`import { ListItem } from '…/shared/ui/list/list-item';`
Item selectors: `mu-list-item`, `a[mu-list-item]` (with `routerLink`), `button[mu-list-item]` (with `(click)`).

M3 Expressive segmented list ("List Group"): 2px gaps, 20px outer corners on first/last item,
4px inner corners. Interactive items get a state layer, focus ring, hover chevron nudge and a
corner morph on press.

`mu-list` inputs:

| input | type | default | notes |
|---|---|---|---|
| `surface` | `'low' \| 'lowest' \| 'surface' \| 'high'` | `'low'` | item bg: `#F7F2FA` / white (lists inside cards) / `#F3EDF7` / `#ECE6F0` |
| `gap` | number | `2` | 8.3 options: 4 |
| `radius` | number | `20` | 3.1 permission list inside card: 16 |
| `innerRadius` | number | `4` | 8.3 options: 6 |

CSS var `--mu-list-item-padding` overrides item padding (default `12px 16px`, dense `10px 16px`).

`mu-list-item` inputs:

| input | type | default | notes |
|---|---|---|---|
| `headline` | string | | |
| `supporting` | string | | 14px (12px when dense) |
| `supportingTone` | `MuTextTone` | `'variant'` | e.g. `'warning'` for "Sempre con PIN" |
| `headlineStyle` | `'default' \| 'strong' \| 'dense'` | `'default'` | 16px regular / 14px semibold (8.2 accounts) / 14px regular + 10px padding (3.1) |
| `value` | string | | trailing 16px semibold (pre-formatted: use pipes) |
| `valueSub` | string | | 12px under the value ("64,8%", "punti", "Fatto") |
| `valueTone` / `valueSubTone` | `MuTextTone` | `default` / `variant` | |
| `valueSize` | `'m' \| 's'` | `'m'` | `s` = 14px (times "07:00") |
| `chevron` | boolean | `false` | trailing `chevron_right` |
| `tone` | `'default' \| 'lowest' \| 'primary' \| 'secondary' \| 'tertiary' \| 'success' \| 'warning' \| 'error'` | `'default'` | primary = selected (#EADDFF); success/warning/error/tertiary = 60% container (2.2 "Rendimento netto") |
| `align` | `'center' \| 'top'` | `'center'` | |

Slots (in order): `[leading]` · `[overline]` / headline / `[headline]` / supporting / **default slot**
(below the text: mini progress bars, chips) · values · `[trailing]` (switch, radio, badge, button) · chevron.

Rows that contain their own control (switch, radio, button) must use the element form
`<mu-list-item>`, never `a[mu-list-item]` / `button[mu-list-item]` (no nested interactive elements).
Interactive hosts only accept phrasing content (spans, icons, badges) inside.

```html
<mu-list>
  <mu-list-item headline="PIN a 6 cifre" supporting="Richiesto all'apertura">
    <mu-list-icon leading icon="pin" />
    <mu-switch trailing [(checked)]="pin" />
  </mu-list-item>
  <a mu-list-item routerLink="blocco" headline="Blocco automatico" supporting="Dopo 1 min" chevron>
    <mu-list-icon leading icon="timer" shape="flower" />
  </a>
</mu-list>

<!-- 2.2 positions with mini progress -->
<mu-list-item headline="Conto deposito Illimity" supporting="vincolato 12 mesi · 3,25%"
              [value]="3000 | euro" valueSub="64,8%">
  <mu-list-icon leading icon="lock" shape="cookie" color="var(--mu-primary)" />
  <mu-progress-bar … />
</mu-list-item>

<!-- 2.2 "Altre categorie" -->
<a mu-list-item [routerLink]="…" headline="ETF core" supporting="41,2% · € 5.142" chevron>
  <mu-list-icon leading shape="bar" color="var(--mu-cat-etf)" />
  <mu-badge trailing tone="error">{{ -2.4 | pts }}</mu-badge>
</a>

<!-- 2.1 list inside the allocation card -->
<mu-list surface="lowest"> … </mu-list>
```

---

## mu-list-icon

`import { ListIcon } from '…/shared/ui/list/list-icon';`

Icon (or glyph) on a tonal expressive shape; also the 12×32 category bar.

| input | type | default | notes |
|---|---|---|---|
| `icon` | string | – | omit and project text for glyphs (`₿`, `Ξ`, `W`) |
| `shape` | `ShapeName \| 'bar'` | `'circle'` | copy the mockup layer name: "Shape cookie" → `cookie`, "Shape sq" → `square` |
| `size` | number | `40` | 28, 32, 36, 40, 44, 48, 52, 56 |
| `iconSize` | number | auto | 20 (≤40), 22 (≤46), 24 |
| `tone` | `MuTone \| 'glass' \| 'lowest'` | `'secondary'` | secondary → `#E8DEF8` + `#1D192B`; other tones → container + strong icon (warning `#FFDDB8` + `#8B5000`) |
| `filled` | boolean | `false` | strong bg + white icon (goal icons, agent burst) |
| `color` | string | – | category colour: 20% bg + full-colour icon (`#6750A433` + `#6750A4` in the HTML) |
| `iconFilled` | boolean | `false` | filled glyph |

Reading mockup colours: bg `#XXXXXX33` with icon `#XXXXXX` → `color="var(--mu-…)"`;
bg `#E8DEF8` → default; `#C8EFC0`/`#FFDDB8`/`#F9DEDC`/`#EADDFF`/`#ECE6F0`/`#FFD8E4` →
`tone="success"/"warning"/"error"/"primary"/"neutral"/"tertiary"`; `#FFFFFF99` → `tone="glass"`.

---

## mu-avatar

`import { Avatar } from '…/shared/ui/avatar/avatar';`

| input | type | default | notes |
|---|---|---|---|
| `initials` | string | `''` | or project content |
| `label` | string | initials | accessible name |
| `size` | number | `40` | font auto: ≤34→12, ≤46→14 semibold, ≤60→22 medium, ≤88→28, larger ≈42% |
| `shape` | `ShapeName` | `'circle'` | |
| `tone` | `MuTone` | `'secondary'` | |
| `filled` | boolean | `false` | strong bg, white initials (`#6750A4` "P") |
| `color` / `contentColor` | string | – | overrides (e.g. `var(--mu-primary-fixed-dim)` in 8.2) |
| `fontSize` | number | auto | |

```html
<mu-avatar initials="P" shape="cookie" tone="primary" filled />
<mu-avatar initials="PM" shape="square" />
<mu-avatar initials="R" shape="square" tone="inverse" [size]="52" />
<mu-avatar initials="P" shape="cookie" tone="primary" filled [size]="104" label="Papà" />
```

---

## mu-shape

`import { Shape } from '…/shared/ui/shape/shape';` · names: `ShapeName` in `ui/shape/shape-paths.ts`

M3 Expressive shape as background with centred projected content. Paths are the real
`clip-path`s from the mockups, normalised to their own viewBox so they scale cleanly.

| name | mockup layer | description |
|---|---|---|
| `circle` | Shape circle | |
| `square` | Shape sq | radius 30% of size (40→12, 56→17) |
| `cookie` (`heptagon`) | Shape cookie | 7-sided soft polygon (2.1 "94 aderenza", avatars) |
| `flower` (`octagon`) | Shape flower | 8-sided soft polygon (8.6 "6", goal icons) |
| `gem` (`hexagon`) | Shape gem | hexagon (2.1 "Rischio") |
| `burst` (`sunny`) | Shape burst | 12-sided (agent icons) |
| `clover` (`pentagon`) | Shape clover | pentagon (8.1 "Cointestato") |
| `cookie4` | Shape cookie4 | 4-lobed (2.1 "Tasse") |
| `leaf` | Shape leaf | radii 50% / 12.5% alternating |
| `pill` | Shape pill | radii 50% / 20% alternating |
| `arch` | – | rounded top, small bottom corners |

| input | type | default |
|---|---|---|
| `shape` | `ShapeName` | `'circle'` |
| `size` | number (px) | `40` |
| `color` | CSS colour | `var(--mu-secondary-container)` |
| `contentColor` | CSS colour | `var(--mu-on-secondary-container)` |
| `spin` | boolean | `false` (slow rotation of the background, for illustrations) |

```html
<mu-shape shape="cookie" [size]="84" color="var(--mu-primary)" contentColor="var(--mu-on-primary)">
  <span class="mu-headline-s">94</span><span class="mu-label-s">aderenza</span>
</mu-shape>
<!-- 2.1 quick actions -->
<mu-shape shape="gem" [size]="56"><mu-icon name="shield" /></mu-shape>
```

---

## mu-badge

`import { Badge } from '…/shared/ui/badge/badge';`

Text is projected (pipes OK).

| input | type | default | notes |
|---|---|---|---|
| `variant` | `'tag' \| 'count'` | `'tag'` | tag: 4px 10px, radius 8, 12px semibold; count: 2px 8px, radius 10 |
| `tone` | `MuTone \| 'glass'` | `neutral` (tag) / `secondary` (count) | |
| `filled` | boolean | `false` | strong bg + white text (6.1 status: success/primary/warning/secondary) |
| `size` | `'m' \| 's'` | `'m'` | `s` = 3px 8px, 11px (8.4 roles) |
| `icon` | string | – | 16px leading icon, strong colour (white when filled) |
| `iconSize` | number | `16` | |
| `radius` | number | 8 / 10 | mockups also use 10 and 12 for delta chips |

```html
<mu-badge tone="success">Attivo</mu-badge>
<mu-badge tone="error">{{ -2.4 | pts }}</mu-badge>          <!-- −2,4 pt -->
<mu-badge>{{ 0.8 | pts }}</mu-badge>                        <!-- neutral +0,8 pt -->
<mu-badge tone="warning" filled>In ritardo di 2 mesi</mu-badge>
<mu-badge tone="primary" filled icon="check_circle">ATTIVO</mu-badge>
<mu-badge tone="error" filled icon="priority_high" [radius]="10">ALTO</mu-badge>
<mu-badge tone="glass">BOZZA</mu-badge>
<mu-badge variant="count">3</mu-badge>
```

---

## mu-stat-tile / mu-stat-grid

`import { StatTile } from '…/shared/ui/stat-tile/stat-tile';`
`import { StatGrid } from '…/shared/ui/stat-tile/stat-grid';`

Tile = mockup "Metric": 16px padding, 24px radius, 4px gap, 12px semibold label.

| input | type | default | notes |
|---|---|---|---|
| `label` | string | | |
| `value` | string | | or project `[value]` |
| `sub` | string | | 12px supporting |
| `icon` | string | – | 20px primary icon above the label (7.1) |
| `tone` | `'surface' \| 'low' \| 'lowest' \| 'high' \| 'primary' \| 'secondary' \| 'tertiary' \| 'success' \| 'warning' \| 'error'` | `'surface'` | colour tones switch label/value to on-container. `high` = neutral tile that stands out (estimates). Follow the [tone rule](#tone-rule-colour-means-something) |
| `valueTone` / `subTone` | `MuTextTone` | follows tile | `success` for "+2,9%", `error` for "−8,1%" |
| `size` | `'l' \| 'm'` | `'l'` | 24px semibold / 22px medium (6.1) |

Default slot: extra content under the text (sparkline, progress…).
`mu-stat-grid` inputs: `columns` (default 2), `gap` (default 8).

```html
<mu-stat-grid>
  <mu-stat-tile label="Valore" [value]="4630 | euro" />
  <mu-stat-tile label="Rendimento" [value]="2.9 | pct: { signed: true }" valueTone="success" sub="lordo / anno" />
</mu-stat-grid>
<mu-stat-grid [columns]="3">
  <mu-stat-tile tone="primary" size="m" label="Accantonati" value="€ 11.054" />
  …
</mu-stat-grid>
```

---

## mu-amount

`import { Amount } from '…/shared/ui/amount/amount';`

| input | type | default | notes |
|---|---|---|---|
| `value` (required) | number | | euro |
| `size` | `'xl' \| 'l' \| 'm' \| 's' \| 'xs' \| 'xxs'` | `'l'` | 44 / 40 / 36 / 32 / 28 / 24 px, bold |
| `decimals` | `'split' \| 'inline' \| 'none'` | `'none'` | `split` = cents at 55% size, medium, 67% opacity (2.1 "€ 12.480,35") |
| `signed` | boolean | `false` | `+€ 1.280` |
| `symbol` | `'prefix' \| 'none'` | `'prefix'` | |
| `reveal` | boolean | `false` | stays visible while "Nascondi importi" is on (market prices) |
| `tone` | `MuTextTone` | `'inherit'` | |

While amounts are hidden it renders `€ ••••`.

```html
<mu-amount [value]="12480.35" decimals="split" />
<mu-amount [value]="12522.7" size="xl" decimals="inline" />
```

---

## mu-key-value

`import { KeyValue } from '…/shared/ui/key-value/key-value';`

| input | type | default | notes |
|---|---|---|---|
| `label` | string | | |
| `value` | string | | |
| `size` | `'m' \| 's' \| 'total'` | `'m'` | m: 14 regular · 14 semibold; s: 12 variant · 12 semibold; total: 16 semibold · 24 bold |
| `labelTone` / `valueTone` | `MuTextTone` | inherit | |

Slots: `[leading]` (colour dot), `[label]`, `[value]` (badge etc).
For chart legends prefer the charts agent's legend component.

```html
<mu-key-value label="Già pagati" value="€ 462"><span leading class="dot"></span></mu-key-value>
<mu-key-value size="total" label="Totale investito" [value]="1308.74 | euro: { decimals: 2 }" />
<mu-key-value label="€ 7.200 di € 7.200"><mu-badge value tone="success" filled>Raggiunto</mu-badge></mu-key-value>
```

---

## mu-divider

`import { Divider } from '…/shared/ui/divider/divider';`

Inputs: `vertical` (bool), `inset` (px, both ends), `spacing` (px before/after), `color`
(default `var(--mu-outline-variant)`).

---

## mu-scroll-row

`import { ScrollRow } from '…/shared/ui/scroll-row/scroll-row';`

Horizontal scroller that bleeds into the 16px gutters (chips cut at the right edge in 2.2, 3.3, 4.1).
Inputs: `gap` (8), `bleed` (16; use 0 inside cards), `snap` (bool).

```html
<mu-scroll-row>
  @for (c of chips; track c.id) { <button mu-chip …>{{ c.label }}</button> }
</mu-scroll-row>
```

---

## mu-bottom-sheet

`import { BottomSheet } from '…/shared/ui/bottom-sheet/bottom-sheet';`

Native `<dialog>` modal: scrim, 28px top corners, drag handle (drag down >96px closes),
24px title, scrollable body (flex column, 14px gap), `[actions]` row (children equal width).
Closes on scrim click / Escape / browser or Android back / drag / `open = false`.

Back button: opening pushes a same-URL history entry (`SheetHistory`), so back closes the sheet instead of leaving
the page; any other close steps back over that entry, so history never grows. To leave the page from a sheet action,
navigate in `(closed)` (it fires once history has settled), or just navigate: an imperative navigation takes over
history and the sheet's entry is skipped later.

| input / model / output | type | notes |
|---|---|---|
| `[(open)]` | boolean | model |
| `title` | string | 24px semibold, also accessible name |
| `ariaLabel` | string | name when no title |
| `(closed)` | void | after any close |
| method `close()` | | |

```html
<mu-bottom-sheet [(open)]="switchOpen" title="Cambia conto">
  <mu-card tone="tertiary" [padding]="16" direction="row" align="center">…Vista famiglia…</mu-card>
  <mu-section-header variant="label" title="I MIEI CONTI" />
  <mu-list surface="lowest">…</mu-list>
  <ng-container actions>
    <button mu-button="outlined" size="m" icon="settings">Gestisci</button>
    <button mu-button size="m" (click)="switchOpen.set(false)">Cambia conto</button>
  </ng-container>
</mu-bottom-sheet>
```

8.1 shows the sheet open over the home screen: render the page content normally and open the
sheet on init (`signal(true)`), closing it navigates back or just hides it.

---

## Snackbar

`import { Snackbar } from '…/shared/ui/snackbar/snackbar';`

Short confirmation after an action that has no other visible result, or that leaves the screen ("Conto chiuso",
"Richiesta inviata"). The shell renders `<mu-snackbar-host>` once (above the nav bar when it is shown); pages inject
the `Snackbar` service. One message at a time, 4 s (6 s with an action); it survives navigation.

| method | notes |
|---|---|
| `show(text, { action?, onAction?, duration? })` | replaces the current message |
| `dismiss(id?)` | hides it now |

```ts
private readonly snackbar = inject(Snackbar);
this.snackbar.show('Conto chiuso');
```

Errors the person must act on stay inline (a `mu-callout` or the field error), not in a snackbar.

---

## format

`import { formatEuro, formatPrice, formatInputAmount, formatPercent, formatPoints, formatNumber } from '…/shared/format';`
`import { formatDay, formatMonth, formatTime, formatDateTime, formatWhen, formatAgo, formatFieldDate } from '…/shared/format';`
`import { FORMAT_PIPES } from '…/shared/format';` (or the single pipes: `EuroPipe`, `PricePipe`, `MaskPipe`, `PercentPipe`,
`PointsPipe`, `NumberPipe`, `DayPipe`, `MonthPipe`, `TimePipe`, `DateTimePipe`, `WhenPipe`, `AgoPipe`)

**One style everywhere. Never write `` `${x} €` `` or `toLocaleString()` by hand.**

- Euro: symbol **before** the number with a non-breaking space (U+00A0, amounts never wrap): `€ 1.234,56`.
  Sign before the symbol: `+€ 312`, `−€ 1.508`. Per-unit amounts: `€ 180/mese`, `€ 73,28/quota`.
- `.` thousands (always, also 4 digits), `,` decimals, minus is U+2212 `−`, `+` only when `signed`, zero is never signed.
- Decimals: 0 in summaries and totals; 2 for prices, quotes and single movements (`formatPrice`, `{ decimals: 2 }`);
  `'auto'` (0 or 2) for user-typed values. Percentages always 1 decimal unless the context needs 0 or 2 everywhere.
- Compact (`€ 12,5k`, `12,5k`) only where space demands it: chart axes, waterfall labels, chips.
- Amount input fields show the `€` as the text field's `prefix`, never as a suffix: `<mu-text-field prefix="€" …>`.

### "Nascondi importi" (privacy mask)

Every euro amount printed through `formatEuro`, `splitAmount`, the `euro` pipe or `mu-amount` shows `€ ••••` while the
user's "Nascondi importi" preference is on, on every screen. `App` binds the preference once
(`bindAmountMask(household.hideAmounts)`); the flag is a signal, so `computed()`s and templates update by themselves.
You don't pass a `hidden` flag around. Exceptions:

- values that fill an input field: `formatInputAmount(v)` (or `{ reveal: true }`): they must stay editable;
- unit prices and market quotes (`formatPrice`, `price` pipe, `<mu-amount reveal>`): they reveal no wealth;
- percentages, quantities and dates are never masked;
- text written by the server ("Versa 57 € in VWCE"): `{{ text | mask }}` or `maskAmount(text)`.

`amountsHidden()` reads the flag if a screen needs to change more than the numbers.

### Numbers

| function | example → result |
|---|---|
| `formatEuro(v, { decimals?, signed?, symbol?, compact?, per?, reveal? })` | `12480` → `€ 12.480`; `{decimals: 2}` → `€ 12.480,35`; `312, {signed}` → `+€ 312`; `-1508` → `−€ 1.508`; `{per: 'mese'}` → `€ 180/mese`; `{compact}` → `€ 12,5k`, `€ 1,3M`; `{decimals:'auto'}` → 0 or 2 decimals; `{symbol: 'none'}` → `12.480` |
| `formatPrice(v, per?)` | `73.28` → `€ 73,28`; `9120.5, 'BTC'` → `€ 9.120,50/BTC`; `88000` → `€ 88.000` (0 decimals from € 10.000) |
| `formatInputAmount(v)` | `2500.5` → `2.500,50`, `3000` → `3.000` (never masked) |
| `formatPercent(v, { decimals = 1, signed?, fraction? })` | `37.1` → `37,1%`; `{signed}` `2.9` → `+2,9%`; `{fraction}` `0.371` → `37,1%` |
| `formatPoints(v, { decimals = 1, signed = true })` | `-2.4` → `−2,4 pt`; `0.8` → `+0,8 pt` |
| `formatNumber(v, { decimals = 0, signed?, compact? })` | `0.0495, {decimals: 4}` → `0,0495`; `-12` → `−12`; `12480, {compact}` → `12,5k` |
| `splitAmount(v, { decimals = 2, signed?, symbol?, reveal? })` | `{ prefix: '€ ', integer: '12.480', fraction: ',35' }` |
| `maskAmount(text)`, `amountsHidden()`, `MASK` | privacy helpers |
| `signOf(v, signed)`, `formatAbs(v, decimals)`, `MINUS`, `NBSP` | helpers |

Pipes (same options object as the functions): `euro`, `price`, `mask`, `pct`, `pts`, `num`.

```html
{{ 12480 | euro }}  {{ 312 | euro: { signed: true } }}  {{ 180 | euro: { per: 'mese' } }}  {{ 73.28 | price: 'quota' }}
{{ 37.1 | pct }}  {{ -2.4 | pts }}  {{ 0.0495 | num: { decimals: 4 } }}  {{ serverText | mask }}
```

### Dates

Always local time. The year appears only when it is not the current year. A weekday always comes with the day
number ("mar" alone could be March). Field dates use four-digit years. `YYYY-MM-DD` strings are calendar days,
parsed as local dates (no UTC shift).

| function | example → result |
|---|---|
| `formatDay(v, { month?, year?, weekday? })` | `'2026-12-03'` → `3 dic`; `'2025-12-03'` → `3 dic 2025`; `{weekday}` → `mar 8 dic`; `{month: 'long'}` → `3 dicembre`; `year: 'auto' \| 'always' \| 'never'` |
| `formatMonth(v, { month?, year? })` | `nov`, `nov 2025`, `novembre` |
| `formatTime(v)` | `07:00` |
| `formatDateTime(v, { weekday = true, year? })` | `mar 8 dic, 07:00` |
| `formatWhen(v)` | `oggi 16:00` · `domani 07:00` · `ieri 19:00` · else `mar 8 dic, 07:00` |
| `formatAgo(v)` | `ora` · `12 min fa` · `3 ore fa` · `ieri` · `4 giorni fa` · then `3 dic` |
| `formatFieldDate(v)` / `parseFieldDate(text)` | `07/12/2026`; `'7/12/26'` → `'2026-12-07'` (null if invalid) |
| `toDate(v)`, `isoDay(v)`, `dayOffset(v, from?)` | helpers |

Pipes: `day`, `month`, `time`, `dateTime`, `when`, `ago`.

```html
{{ tx.date | day }}  {{ run.startedAt | dateTime }}  {{ wake.at | when }}  {{ event.createdAt | ago }}
```

The showcase (`/ui`) runs a self-check table of these cases.

---

## Mockup → component cheat sheet

| mockup layer (`data-pencil-name`) | component |
|---|---|
| Top App Bar / Bar Row / Title Block | `mu-top-app-bar` (small if the title is in the Bar Row, large if in Title Block) |
| Tabs | `mu-tabs` |
| Content | `mu-page` |
| Bottom Actions | `mu-bottom-actions` |
| `<X> Header` | `mu-section-header` |
| Count | `mu-badge variant="count"` / `mu-section-header [count]` |
| Badge / Status / Sync Chip / Delta / Change Chip | `mu-badge` |
| List Group / `<X> Item` | `mu-list` / `mu-list-item` |
| Shape circle/sq/cookie/flower/gem/leaf/burst/clover/pill/cookie4 with icon | `mu-list-icon` |
| … with initials | `mu-avatar` |
| … with other content (numbers, labels) | `mu-shape` |
| Dot `w-[12px] h-[32px]` in an Item | `mu-list-icon shape="bar"` |
| Banner / Card Note / AI Note / Verified / Warn | `mu-callout` |
| `<X> Metric` / Grid Row | `mu-stat-tile` / `mu-stat-grid` |
| `<X> Card`, `<X> Hero`, Goal, Status Card | `mu-card` (+ `mu-media` for its "Head") |
| Head (shape + title + subtitle + trailing) | `mu-media` |
| Key / Row with Spacer | `mu-key-value` |
| Chips row overflowing | `mu-scroll-row` |
| Scrim + Bottom Sheet | `mu-bottom-sheet` |
| `T € 12.480` + `T ,35` | `mu-amount decimals="split"` |
