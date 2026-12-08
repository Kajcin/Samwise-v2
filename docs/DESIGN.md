# Samwise design rules

<!-- Ported from the Angular app's docs/DESIGN.md (phase 5); the rules are unchanged. -->

Rules for anyone changing the UI, people or coding agents, so every page looks and works
the same. When a rule here and the code disagree, follow the existing code and fix this
file. When a new pattern is needed, add it here in the same change.

## Building blocks

- **Vue 3 single-file components** (`<script setup lang="ts">`), in the folder of their
  screen under `apps/web/src` (`garden/`, `plant-catalog/`, `tasks/`, `settings/`; shared
  ones in `core/`). Logic that can be a pure function goes in a `.ts` file next to the
  component and gets unit tests. API calls go through the area's `*-api.ts` module, never
  `fetch` in a component.
- **Bootstrap 5.3, CSS only.** Never load Bootstrap's JavaScript. Dropdowns, collapses and
  dialogs are driven by refs in the component. `apps/web/src/styles.scss` imports only the
  Sass modules in use: add a module there before using its classes.
- **A component's root element** gets the classes the page puts on it (`class="col-12"`,
  `d-block`). Give a component that pages lay out a plain wrapper root, never a `.row` or a
  card itself (see `PlantTraitsFields.vue`), or the page's grid breaks.
- **Theme:** garden greens from `apps/web/src/styles.scss` (`$primary` #3b6e22, links #2f5a1b,
  nav background #f4f7ec, page #fbfcf8). Use Bootstrap's classes and variables, never new
  hex colours in components. Colours with a meaning (the plant-type chips, sun, water,
  flowering) are defined once in `styles.scss` and reused by class.
- **Logo:** a root with a face, in the style of a medieval herbal, in `apps/web/public/`:
  `logo.svg` (full detail, from about 64 px: the login page), `logo-mark.svg` (the
  navbar, 32-48 px), `favicon.svg` (browser tabs, on a parchment tile so it shows on dark tab bars too). After changing them, run
  `pnpm --filter @samwise/web favicons` to redraw `favicon.ico` and `apple-touch-icon.png`,
  and raise the `?v=` on the icon links in `apps/web/index.html` so browsers refetch them. The name
  "Samwise" next to it is set in Grenze Gotisch (`.wordmark`, or the navbar brand, as tall
  as the logo beside it); use
  that font for the name only, never for other text. Its colours (ink #2b2418, azure
  #7b93c4, leaf greens, cream highlights) belong to the logo, not the UI.
- **Icons:** `<AppIcon name="…" />`, inline SVG. Bootstrap Icons (add one to
  `apps/web/scripts/generate-icons.mjs`), or a 24 × 24 line icon: an `.svg` in
  `apps/web/scripts/icons/line` (Tabler Icons, MIT, or drawn in their style; see its
  README). Run `pnpm --filter @samwise/web icons` after either. No icon fonts, no emoji, no
  images for icons. An icon next to text is decorative; an icon on its own needs
  `aria-label` (`:label`) and `title`.
- **Shared components:** before writing markup, look for one that exists:
  `AppModal` (dialogs), `useConfirm()` (confirmations), `AppLoading` and `AppSpinner`
  (waiting), `PlantChips`, `MonthStrip` (a season's months, shown or picked),
  `PlantTraitsFields`, `PlantPhotos` (a plant's photos, or with `cultivarId` a cultivar's),
  `TaskText` (a task as "type — **plant** (_bed_: cell)"), `CultivarDialog` (adding or
  editing a cultivar).

## Page layout

- Each page is `<main class="container pb-5">`.
- Title row: `d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4`, the
  `<h1 class="mb-0">` on the left and the page's main action on the right as
  `btn btn-primary` with a `plus-lg` icon ("+ Přidat rostlinu").
- Content in cards (`section.card`). A card's own action sits right of its title as
  `btn btn-sm btn-outline-primary` with an icon: "Upravit" (`pencil`), "+ Přidat"
  (`plus-lg`).
- Lists are `list-group`. Rows wrap (`flex-wrap`) and keep fixed-width slots for
  facts and buttons, so columns line up from row to row.
- A row that opens to show more (a cultivar's photos and beds): its name is a
  `btn btn-link` toggle with a `chevron-right`/`chevron-down` icon, `aria-expanded` and
  `aria-controls` naming the panel below it in the same row. Editing it stays a dialog.
- Every page works at 390 px wide: things wrap or stack, nothing scrolls sideways.
  Check 1280 px and 390 px.

## Dialogs

- Forms that add things open in a dialog, never inline on the page:
  `<AppModal :open="…" :title="…" @closed="close…">`.
- Inside: `<form v-if="dialogOpen" novalidate @submit.prevent="…">` with a `.modal-body`
  and a `.modal-footer justify-content-between`. The `v-if` makes the fields start fresh
  each time the dialog opens.
- Footer buttons: on the left `btn btn-outline-secondary close-dialog` "Zavřít"
  (`common.close`), on the right the submit `btn btn-primary` "Uložit …" ("Uložit
  rostlinu", "Uložit pravidlo"), text only, no icon.
- ✕ and Escape close without saving; a click outside does nothing. Closing drops what was
  typed.
- A long body scrolls; the title and the buttons stay in view. An error appears as the
  last thing in `.modal-body` and is scrolled into view. Both are built into `AppModal`
  and `styles.scss`: keep the form > `.modal-body` + `.modal-footer` structure and they
  just work.
- Close the dialog before navigating away after saving.
- Confirmations (deleting, disconnecting) go through `useConfirm().ask()`, never
  `window.confirm`. Destructive ones pass `danger: true`; Cancel has the focus first.

## Forms

- `novalidate` on every form; validation is a pure function returning a `Message` (or
  `null`) that's unit tested, and the message is shown in
  `.alert.alert-danger[role=alert]`.
- Every field has a visible `<label class="form-label">`; `form-control`, `form-select`,
  `form-check`. Groups of checkboxes are a `fieldset` with a `legend`.
- An optional select starts with an empty option "—" (`plant.notSet`).
- Fields that depend on each other say why when disabled (`form-text`), e.g. shrubs have
  no life cycle.
- Mirror database checks in the form, so people get a translated message, not a database
  error.

## Actions and buttons

- Real `<button type="button">` for actions, `<a>` only for navigation.
- Primary action `btn-primary`; secondary `btn-outline-primary` or
  `btn-outline-secondary`; cancel/close `btn-outline-secondary`.
- Deleting: a `trash` icon button (`btn-outline-danger`) on detail pages, an `x-circle`
  icon (`btn-link text-danger`) in list rows; always confirmed. Built-in items can't be
  deleted, so they show no delete button.
- Toggle buttons use `aria-pressed`; buttons opening a panel use `aria-expanded` and
  `aria-controls`.
- Disable a button while its action runs (`:disabled="saving"`).

## Chips, badges and status

- Plant types: `.plant-chip` plus `.chip-<life cycle>` (filled, own colour, a word),
  `.chip-form` (grey) and `.chip-use` (outlined), these two with their icon
  (`GROWTH_FORM_ICONS`, `USE_ICONS`). Use `PlantChips`, don't rebuild them: icon +
  word on the plant page and in filters, icons only in lists (`compact`, named in a
  tooltip and for screen readers).
- Filters: `.filter-pill` buttons with `aria-pressed`; active filters as removable chips.
- Every chip and icon with a meaning also has text (visible, `title`, or
  `visually-hidden`): colour is never the only cue.
- Status messages: `alert-success`/`alert-info` with `role="status"`, problems
  `alert-danger`/`alert-warning` with `role="alert"`.
- Empty states say what to do next and offer the button or link for it.

## Waiting

Never leave people guessing whether something is happening.

- **Loaders are large and centered** by default: `<AppLoading size="lg" :text="…" />`,
  a large spinner with a line of text below it ("Načítání rostlin…", "Hledám na
  Wikipedii…"), centered in the spot where the content or the results will appear. Use it
  for a page or section loading its data, a web search, a search in a dialog, connecting
  or disconnecting the calendar. It has `role="status"`, so screen readers hear the text.
  What's already on the page stays where it is (the catalog matches stay below the web
  search's spinner).
- **The small inline loader** (`<AppLoading :text="…" />` without `size`) only where a
  large one would get in the way: a quick check on one line of a card, where a large
  spinner would make the card jump in height (the calendar status in Nastavení). Say why
  in a comment next to it.
- **Don't contradict a loader:** while something loads, hide the empty-state messages
  about it ("Hledání … neodpovídá žádná rostlina", "Zatím žádné úkoly"); show them once
  it's done.
- **A button whose action runs** (saving, deleting, searching, connecting): disable it,
  set `:aria-busy`, and show `<AppSpinner class="me-1" />` in place of its icon
  (or before the text of a text-only button). Only the clicked button spins; the others
  that would conflict are disabled. A form's submit button is disabled while it saves, so
  nothing is saved twice.
- **A wait whose progress is known** (uploading several photos): a Bootstrap
  `.progress` bar with the count in text ("Nahrávání 2 z 3…").
- The data that's already there stays visible while more loads; don't blank the page.
- Extras that fail (thumbnails, photos) fall back to a placeholder and are only logged;
  the page still works.

## Texts and languages

- Every UI text lives in `apps/web/src/i18n/en.json` and `cs.json` with the same keys;
  never hard-code text in a template. English is the fallback language. Translate with
  `t(key, params)` from `src/i18n.ts` (a parameter may itself be a `Message`), and keep
  messages built in code as `Message` (`msg(key, params)`), translated when shown with
  `text()`, so they follow a language switch.
- Plurals use ICU messages; Czech always spells out `one`, `few` and `other` (a test
  checks it). Placeholders match between the two files.
- Czech labels in sentence case. Verbs: "Přidat …", "Uložit …", "Upravit", "Zavřít",
  "Zrušit", "Smazat …".
- What people type (plant names, notes) is shown as typed, not translated. Built-in plants
  have Czech texts in `name_cs`/`notes_cs`.
- A cultivar follows its plant's name in typographic single quotes, in both languages:
  "Levandule ‘Hidcote’" (`withCultivar`); a "(vlastní)" mark comes after it. In a garden
  cell, where names are cut short, the cultivar has a line of its own.
- Prefer forms that read the same in every language over abbreviations (the month
  strip numbers its months 1.–12.).
- Months: a season is a set of months, shown and picked with `MonthStrip`; in text,
  runs of months read "květen až září, listopad" (`describeMonths`). Flowering months are
  purple, harvest orange, and other months (a care rule's, `kind="rule"`) green.

## Accessibility

- Text contrast at least 4.5:1, icons and chips 3:1.
- Keyboard: everything reachable with Tab, visible focus, Escape closes dialogs, focus
  goes into a dialog on opening and back on closing.
- Touch targets about 40 px high at least.
- Images have `alt` text (or `alt=""` when the text next to them says the same).

## Checking a change

- Unit tests for each component and pure function (`pnpm --filter @samwise/web test`,
  Vitest with jsdom); test behaviour through the DOM the way a person uses it. Pages are
  mounted with `mountPage()` and the API is faked with `fakeApi()` (`src/test-utils.ts`):
  assert what was sent to the API and what the page shows.
- Look at it in the browser at 1280 px and 390 px, in Czech and English, with long texts
  and with errors showing.
- The UI must work against the real API: run `pnpm dev` and try the change signed in
  (`pnpm dev:user` creates the development account).
