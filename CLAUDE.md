# Northstar Economy: notes for Claude

## Glass rules

The look is "liquid glass" over a soft wallpaper (Settings → Appearance → Background). Real glass is the
v2 kit in `src/design/lg/` (`glass.js`, `glass.css`, MIT, copied byte for byte: never edit them, replace both
together), used through `useGlass()` in `src/design/lg/useGlass.ts`.
App-specific tuning lives in `src/design/lg/adapter.css` (loaded last). `src/design/glass.css` holds the
wallpapers, the calm surfaces and the selection pills.

1. **Glass only for what floats.** Top bar pieces (the name + search capsule `.topnav-left`, the icon row of sections, the Coach/$⇄₡/bell
   capsule with the status line), + Add, the section tabs beside a page's title, standard-size dialogs (`Sheet`; wide and extra-large windows such as
   Add a movement and the Theme studio are calm and opaque, see Speed), menus and
   popovers (bell, $⇄₡, column picker, the Today drawer), the toast, the tour card, the lock card, and on the
   phone the bottom bar and the + button. Nothing else. Never glass inside glass: the toast is portaled to `<body>`
   so it isn't inside a dialog. The bottom-left buttons and the "Today" edge tab are
   small and calm (solid), to stay inside the count below.
2. **Content is card glass** (v0.55, see Three levels below). Cards, lists, tables, charts, forms, Home tiles and
   the sidebar are `.lg-card` material: the kit's card fill over a soft copy of the wallpaper, no live filter. With
   Background → Plain or Reduce transparency they fall back to the calm, solid `--calm-fill` / `bg-raised`.
3. **No glass on glass.** Inside a glass piece, children are plain (adapter.css removes their blur).
4. **At most 6 glass pieces on screen** (centered layout: 4–5 at rest, Home 5–6 with its month pill, 6 with a menu or the Today drawer open;
   sidebar layout: 3–4). **One tinted glass button per
   screen** (`.lg-tint`): + Add on desktop, the + on the phone.
5. **Fills and readability.** Bars use the kit's fill (10–30 %; the phone bar .3). Dialogs, menus and the toast
   get `.lg-sheet` (added by `useGlass` for `GLASS.dialog`): the kit's sheet fill, light raised to .65, the ceiling
   (never above 65 %; `glassDoctor` flags more than 50 % on anything that isn't `.lg-sheet` / `.lg-tint`). Every
   text on glass is ≥ 4.5:1 over the *real* content behind it: inside light sheets the theme's grey text is made a
   little firmer (adapter.css) instead of thickening the fill. Re-measure when changing a fill.
6. **The parent trap.** No ancestor of a glass piece may have `filter`, `backdrop-filter`, `opacity < 1`,
   `mask`, `clip-path` or `mix-blend-mode`: the bending breaks. Never fade glass in. Glass arrives by moving and
   bending (v0.57): standard dialogs, menus and the Today drawer spring in with `glassArrive()` (liquid.tsx: squashed,
   a small overshoot, settled in ~0.45 s, from where they belong) while their refraction bends in (`appear: true`,
   pieces up to 440 000 px²). Motion off: they are just there.
7. **Sizes.** Use the presets only: `GLASS.bar` = `{ depth: 34, blur: 4, fringe: .08 }` (v0.57: clearer than the
   kit's defaults, so what passes under the bar visibly bends), for small floating controls; `GLASS.dialog` =
   `{ depth: 46, bezel: 38, blur: 18 }` + `.lg-sheet`, for dialogs and menus; `GLASS.lens` = `{ blur: 0, bezel: 9,
   depth: 9, zoom: .05, fringe: .025 }`, the travelling selection of a switch (the kit's 46 px thumb preset split
   the words into colours on the app's 26–34 px pills).
8. **Always clean up.** `useGlass` calls `destroy()` on unmount and when the piece hides (`on: false`), so each
   `<filter>` goes with it. Opening and closing a dialog 50 times must leave the filter count unchanged.
9. **Adapting glass needs labels.** `adaptive: true` (the phone bar) reads `data-tone` on what's under it:
   `<main data-tone>` follows the theme. Label any new dark block (or light block in the dark theme).
10. **Respect the settings.** Reduce transparency (the app's or the system's), Background → Plain, increased
    contrast and reduced motion are all handled by `useGlass` and adapter.css, live, without a reload. Test all
    four after any glass change.
11. **Give it something to bend.** The wallpaper is the kit's backdrop (`.glass-backdrop.lg-backdrop`, a fixed
    layer); with the glass background on, pages scroll *under* the top bar (layout.css: the bar is absolute, the
    page gets `padding-top: var(--bar-h)`, measured in Shell.tsx; the title isn't sticky). With Background → Plain
    or Reduce transparency (the app's or Windows') the bar goes back to its own row. Pages that fit the window
    scroll inside their boxes, so on those only the wallpaper passes under the bar.
12. **No fake glass.** No `backdrop-filter` outside the kit, on content or anywhere else (the exceptions: the
    user's own Theme studio choice "Frosted", and the kit's own `glass-cards.css`, whose card blur adapter.css turns
    off in favour of the pre-blurred wallpaper layer, see Three levels). Pieces that aren't glass (phone, reduced)
    are calm and solid.
13. **Test every glass change** in a dev build: put `stripes(true)` behind the glass (after `.glass-backdrop`, with
    the wallpaper hidden) and check every rim curls the stripes; run `glassDoctor()` and get `ok: true` at rest,
    scrolled and with each dialog and menu open, in light and dark (fix what it flags, never silence it); look at a
    close-up over real content; measure contrast; check the filter count after 50 opens. Expose the kit only for
    the test (`window.__lg`), and take that out again before committing.
14. **Keep the identity.** The app's palettes, fonts and icons stay. Don't bundle Apple fonts or icons, and
    don't add old-style fake glass (blur panels) back: the old `glassFx.ts` engine was removed on purpose.

## Liquid selection (v0.57)

Every switch has ONE selection that travels like a drop: `useLiquidSwitch` (`src/design/liquidSwitch.ts`) runs a
2D spring (k 260 / d 22, the kit's switch numbers; 900 / 52 while held) on the thumb's x, y, width and height,
stretches it with its speed (up to 28 %), lifts it 10 % while it moves, and lets you drag it (it drops on the
nearest option). Use it through `LiquidRow` (`src/design/LiquidRow.tsx`): mark options `data-lq`; the selected one
is found by aria-selected / aria-checked / aria-current="page" / `.active` / `.on`.

- **Floating rows** (`floating`: the section tab row, the icon row) use the kit's switch build: a clear root
  `.lg-switch`, a glass `.lg-bar` capsule and a glass `.lg-thumb` lens (GLASS.lens) kept ready, quiet at rest. Each
  counts as ONE piece in rule 4 (bar + lens).
- **Content rows** (`Segmented`, single-choice `ChipGroup`, Weekly / Monthly, Month / Year): a raised `.lq-thumb`
  pill that becomes a clear lens only while it moves (built then destroyed), so it costs nothing at rest.
- While it moves the lens rides over the words, so they bend and magnify under it; at rest it slips behind them.
- The old motion `GlassPill` (`layoutId`) remains only in the sidebar layout's nav.
- **The tab row never moves with the page**: `PageHeader` is three columns (title · `.page-head-tabs` · the page's
  buttons), tabs centred under the icon row; below 1180 px they get their own row. Never put `HeadTabs` back in
  `.page-actions`.
- **Glass you touch gives** (adapter.css): glass buttons swell 3.5 % on hover and squash to 108 × 92 % when pressed,
  capsules and floating rows squash a little under the finger, all springing back with the kit's `linear()` wobble.
  Transform only, on the glass itself.
- Measured (production build, ten-year fixture): switches 17 ms frames, no long tasks; tab and icon switches same
  frames as v0.56.1 (the slow frames there are the new page rendering); 50 menu opens leave the filter count unchanged.

## Glass you can see (overrides anything older in this file that disagrees)
- **The wallpaper stays sharp everywhere.** Never put a blurred layer over the whole page to save speed: it leaves the
  glass nothing to bend. The soft copy (`--card-img`) is painted only inside cards; `src/design/cardTint.ts` lines each
  piece up with the wallpaper, with no `backdrop-filter` and no work while scrolling.
- **Windows never show the page through their form.** Wide and extra-large sheets are dense, tinted by `--card-img`.
  Any rule for `.panel` must exclude `.sheet`: a stronger selector once made Add a movement 80 % see-through.
- **Sticky table cells are one plain colour.** A wallpaper picture restarts in every cell.
- **The liquid selection must travel.** `liquidSwitch.ts` compares the number of options, not their words: the icon row
  writes the section's name into itself, and comparing words made the pill jump. After any change, record the thumb's
  left edge while switching: it must pass through many positions, not two.
- **Card shadows aren't cut.** A column that scrolls needs side padding with an equal negative margin.
- **A card is placed before it is drawn** (v0.59). `cardTint.ts` places new cards in a frame callback (after React's
  commit, before the paint), not only after the page settles: waiting let every card on a page switch show the whole
  wallpaper shrunk into it for up to a second ("faded, then frosty"). The CSS default is the window size
  (`var(--ct-size, 100vw 100vh)`), never `cover`. Proof: count painted frames with a card lacking `--ct-pos` after
  each switch (CPU slowed 4×): it must be 0 (v0.58.0 had 2–6).
- **Many cards on one page cost scrolling** (measured v0.59): the picture inside each card made Coach (19 cards)
  scroll at 67 ms p95 frames (17 ms without it; a smaller or screen-size image doesn't help; `will-change: transform`
  gets 50 ms). So Coach is a deck (v0.60): ONE alert at a time, ranked, opened fully (`InsightCard full`: the math
  open, this month's latest movements in its category, snooze 1 / 3 / 7 days, budget and movement links); dismiss,
  snooze or act and the next slides in; ‹ › and ← → look ahead without dismissing. The cards peeking out behind it are
  plain fill. Coach now scrolls at 17 ms. Keep long lists of cards out of new pages the same way.
- **Areas that are fine are rows, not cards** (v0.61): Weak spots' "All areas" shows the calm areas as rows inside ONE
  card. Bars in reports, People and Big buys appear at once (no grow-in); Settings switches its panel at once (no
  fade-out then fade-in); the repair banner has no entrance. The Frosted choice never blurs a `.sheet` (`.panel:not(.sheet)`).
- **Money is always added in colones** (v0.61): any total over accounts, debts, cards or funds converts each amount with
  `l.toCRC(amount, currency)` first (net worth, emergency fund, "Available now" and its trend, Debts totals, cards owed,
  set aside). Rows may stay in their own currency. Home's living costs, its "vs same day" trend and the weekly flow use one
  rule (`livingOf` in Dashboard.tsx: the rule book's living column, refunds netted, dollars converted, a loan payment's
  interest only), and living costs are compared with living budgets only (no Debt Service).

## Features added in v0.62 (where they live)
- **Paste alert** (Add a movement → "Paste alert", phone shortcut `/?add=paste`, share target `/?text=`):
  `src/domain/pastealert.ts` reads BAC / BCR / BN / Promerica / Davivienda / SINPE Móvil wording; it only fills the
  form, never saves. Manifest shortcuts and `share_target` are in `public/manifest.webmanifest`.
- **Year in review** `/reports/year` (`src/domain/yearreview.ts`): same bases as Home and Reports (`l.flows`).
- **Aguinaldo** `/plan/windfall` (`src/domain/windfallplan.ts`): one month of cushion first, then debts by rate (a card
  with no rate counts as ~48 %, `CARD_RATE_GUESS_BPS`), the rest of the cushion, goals, capped fun. "Do it" writes through
  `saveTransactions` with an undo toast.
- **Yearly costs** `/plan/yearly` (`src/domain/yearlycosts.ts`, pref `yearlyCosts`): found from history + your own, the
  1/12 plan and what each linked fund should hold by now.
- **Tasa Cero step-down** (`stepDownTimeline` in installments.ts), **payday routine** (`src/domain/payday.ts`,
  `src/app/PaydayRoutine.tsx`, pref `paydayRoutine`: bell, Today and Balance check-in), Coach **Done for today** and
  snoozed return dates (`src/coach/doneToday.ts`), the rate's **date and source** (`src/fx/rateLabel.ts`), and the
  **backup reminder** (`src/domain/backupReminder.ts`, pref `backupReminder`).

## Features added in v0.63 (where they live)
- **Household mode** (Plan → Household, `/plan/household`; pref `household`; `src/domain/household.ts`): accounts may
  have `owner` and `extraCards` (extension cards: last 4, holder, optional cap per statement); movements may carry `who`
  ('mine' | 'hers' | 'shared') and `cardLast4`. Who a movement belongs to: its own `who`, then the card used, then the
  account's owner, else yours (`whoOf`). Living costs per person use `entriesOf`, so the three add up to Home's figure.
  Bank and pasted alerts match extension cards through `cardFor` (bankalerts `accountForCard` uses it). Coach R51 warns
  at 80 % / 100 % of a cap. The person a device belongs to is local (`aufwind.household.device`), never synced.
  Movements filter by `?who=`; your own rules have a "Set who" action. Words stay neutral: yours / theirs / shared.
- **Privacy mode** (`src/app/Privacy.tsx`, `setPrivate` / `priv` in `src/lib/money.ts`, localStorage
  `aufwind.privacy`): `formatMoney` returns ₡••••• while it's on; any amount written by hand (short "₡1.2M" formats,
  chart ticks) must go through `priv()`. The Coach worker gets a `{ type: 'privacy' }` message. `PrivacyKey` (main.tsx)
  remounts the shell once on a toggle so every number follows. The eye button sits inside the existing tools capsule
  (no new glass piece).
- **Subscriptions** `/reports/subscriptions` (`src/domain/subscriptions.ts`, pref `subscriptions`) and **Price book**
  `/reports/prices` (`src/domain/pricebook.ts`, from itemised splits). Coach R13's price-rise action opens Subscriptions.
- **What if…** `/plan/what-if` (`src/domain/whatif.ts`, pref `whatIfPresets`) and **Dollars** `/wealth/dollars`
  (`src/domain/dollars.ts`).
- **Pension & FCL** `/wealth/pension` (`src/domain/pension.ts`, pref `pension`, Coach R58 60 days before an FCL window)
  and **Warranties** `/wealth/warranties` (`src/domain/warranties.ts`, pref `warranties`; receipt photos live in the
  `attachments` table, which is NOT synced or backed up; the bell warns 30 days before an end).
- **Card statement PDF** in Import statement (`src/domain/pdfstatement.ts` pure parser, `src/import/pdftext.ts` loads
  `pdfjs-dist` lazily with its worker from our own origin: never a CDN).
- **Spanish** (`src/i18n/`, `useT()` / `t()`, localStorage `aufwind.ui.lang`): the shell, Home, Add a movement and
  Settings → Appearance. `es.ts` is `Record<Key, string>`, so a missing key fails tsc; a new tab needs a
  `page.<path>` key in both files (i18n.test.ts compares them with nav.ts). Page bodies are still English.
- Sections with 10+ tabs (Plan, Reports) put their tab row on its own line under the title (layout.css `:has()` rule).
- Known: a recharts chart's hover tooltip costs scrolling frames (What if, Year in review: 33 ms p95 vs 17 without).

## v0.64 (polish and one source of truth)
- **Balance check-in finds the cause** (`src/domain/gapfinder.ts`, `GapClues` in CheckIn.tsx): for each gap it looks for
  movements before an account's start (45 days), future dates, old check-in corrections that now double a real movement,
  copies, one movement equal to the gap (pending / wrong way round / on another account) and the dollar rate. Only clues no
  bigger than the gap are shown. The default fix is "Find the cause first": the app never invents a movement unasked.
  Movements opens exact rows with `?ids=a,b`.
- **Never read layout during render** (`getBoundingClientRect` in a component body): FxCalc, the bell and InfoTip did, and
  each page switch forced a full layout of the half-built page (484 ms at 4× CPU). Measure only while open, or in an effect.
- Transactions loads ~150 rows first (by rows, not months). Liquid switches measure in one shared frame callback.
- Top bar: every piece 44 px, inner pills 36 px, 4 px from the rim (concentric). Section tabs 40 / 32.
- Add a movement: answers in any order (a category picked first picks the kind); a purchase can be 100 % for someone
  (saved as their movement alone); editing a split purchase reopens with the split. No light/dark corner button.

## Three levels (v0.55, "Glass polish")

1. **Clear glass floats**: the kit's `glass()` through `useGlass`, only for the pieces in rule 1, plus the month
   control on Home (`‹ This month ›` in one glass pill). + Add is the one tinted piece, in deep night blue (`--tint`).
2. **`.lg-card` holds content**: `src/design/lg/glass-cards.css` (kit file, copied unchanged, never edit it), loaded
   right before adapter.css. adapter.css gives every outer `.glass`, `.home-card`, `.panel` and the sidebar this
   material automatically. Never call `glass()` on a card, and never put a card in a card.
3. **`.lg-inset` for boxes inside a card** (fund boxes, debt boxes, row icons). Any `.glass` / `.group` nested in a
   card becomes an inset automatically. Tracks in cards use `--card-track`; small labels `.lg-soft` / `--card-soft`.

**How card glass stays fast (measured, keep it):** the kit blurs behind each card live (`backdrop-filter`). That made
a pointer sweep over Home go from 17 ms to 83–133 ms frames (24 px blur was no better). Pinning a pre-blurred image to
each card (`background-attachment: fixed`) fixed hover but made Coach scroll at 50 ms frames. So the blur lives in
ONE still layer: `.glass-backdrop::after` shows `northstar-<light|dark>-card.jpg` (the wallpaper blurred ahead of time
with the kit's card filter: blur 38 at 1440 px wide, then saturate / contrast / brightness; light 1.2 / .55 / 1.24,
dark 1.7 / .7 / .55), faded in below the top bar, and cards are only the kit's translucent fill over it. Only small
things that must cover what scrolls under them (sticky table cells, the pill switches that sit on the wallpaper) use
the pinned image. If the wallpaper changes, regenerate the two `-card` images with the same recipe. Other wallpapers
get a denser calm fill instead.

**Wallpaper.** "Northstar" (`src/design/wallpapers/northstar-light.jpg` / `-dark.jpg`) is the default, migrated once
(`aufwind.ui.pref.wallpaper.northstar`); the older ones and Plain stay. Words that sit right on the wallpaper (page
titles, hints between cards) get a soft halo in the theme's page colour and the kit's soft ink, so they read ≥ 4.5:1.

**Colour with meaning (in glass mode).** Money in is night blue (`--money-in`, bars fade), money out gold
(`--money-out`, words `--money-out-text`), categories run night blue → gold (`--cat-1..5`). Crimson only for over
budget or a real warning, green only for good. Charts, report bars and movement lists remap `--income` / `--expense`
to these inside their own boxes; words and pills elsewhere keep `--expense` for "over". Inside light cards the
theme's greens, reds and ambers are deepened so they pass 4.5:1.

**Window frame (desktop).** `decorations: false` in tauri.conf.json; `src/app/WindowFrame.tsx` draws a 32 px
transparent strip (`--frame-h`, `html.frameless`) with min / max / close in the theme's ink (close hovers #c42b1c).
It and the top bar are `data-tauri-drag-region`: drag and Windows snapping, double-click to maximize. Close still
goes through CloseRequested, so "close to the tray" applies. The window permissions are in
`src-tauri/capabilities/default.json`. Browser and phone keep their own chrome. The window-state plugin must never restore
`DECORATIONS` (lib.rs leaves it out, and `show_main` turns them off): a state saved by an older version brought the
native bar back on top of the strip, so the window had two close buttons (fixed in v0.56.1).

**Proofs for a look change** (scripts are not in the repo; rebuild them as needed): `glassDoctor()` ok on every page,
light and dark; real-pixel contrast of every visible text (text colour vs a screenshot with text hidden) ≥ 4.5:1;
300 % zoom on the rims; 150 % and a small window; Plain and Reduce transparency; scroll and hover at 17 ms p95 on the
production build with the ten-year fixture.

## Speed (v0.53)

Glass re-runs its whole refraction filter over its area on every repaint of itself or of what's behind it: each
keystroke, the blinking caret, a hover, anything that animates inside or behind it. Measured on the production
build, a full-window glass dialog made each keystroke take half a second. So:

- **Glass stays small.** Only standard-size dialogs, menus and bar pieces. `Sheet` with `wide` or `xl` is calm and
  opaque (glass.css). Don't make a large or busy surface glass.
- **Nothing moves or fades for long under or in glass.** Glass may move itself (v0.57: the spring in of dialogs
  and menus, the travelling lens, the press squash), short and transform-only; the scrim behind a dialog fades in
  0.12 s; no infinite animations inside glass. The pointer light (`useGlassLight`) only covers the
  top bar.
- **Pages switch without a flash.** No View Transitions, no per-card staggers, no entrance animations for tabs, rows or
  dialog contents. The one page motion (v0.54): the new page's title and blocks slide 28 px in from the side you went
  to (`data-enter` in `PageOutlet`, the order of SECTIONS; animations.css), 0.26 s, transform and opacity only; the
  header's tab row stays still. The tab row is one capsule with the selection 3 px inside its rim, like the other
  pill switches. One loading boundary, in the shell (`PageOutlet`), never one per route: a new
  boundary flashes its blank placeholder even during a navigation. Every route is loaded lazily with `lz()` in
  main.tsx, which also preloads them all while the app is idle.
- **The tab row is never rebuilt.** The centered layout has one `SectionTabs`, owned by the shell
  (`SectionTabsBox`) and moved into each page header's `TabsSlot`. Never render `SectionTabs` inside a page.
- **Measure, don't guess.** On the production build (`vite build` + `vite preview`) with the ten-year fixture
  (`e2e/fixtures/history.js`), use the Event Timing API (click/key → next paint), long tasks and frame gaps. Targets:
  no blank placeholder on any switch, steady 17 ms frames, and input → paint well under 100 ms.

## Layout (v0.50)

- **Centered** (default, Settings → Menu): top bar in three parts (name + search · icon row of sections ·
  tools + Add), pages in one centered column (1480 px; Wide 1720, Centered 1240), each page's section tabs
  beside its title (`HeadTabs` in `PageHeader` is a slot the shell's one tab row is moved into; the shell shows it
  itself only if a page has no header).
  Bottom-left: light/dark, Theme studio and Settings (calm). Right edge: Today. **Sidebar** is the older layout, kept as an option.
- **Card grids**: rows of equal cards that fill the window. Home: 4 headline cards (small-caps label, one big
  number, a small chart), the main row (chart 2/3, list 1/3), a row of 5. Calendar: month 3/4 with a Week
  column, summary + 6 tiles 1/4, a row of 5, a row of 4. New pages should use the same rhythm.
- Styles live in `src/design/layout.css`; shell pieces in `src/app/ShellParts.tsx`.

## Theme studio (v0.51)

- `src/app/ThemeStudio.tsx`, opened from the bottom-left palette button, Settings → Appearance and the search
  palette ("theme studio"); it's one `Sheet` (one glass piece). Your accent and typeface are inline `--accent`,
  `--on-accent`, `--font-sans`, `--font-display` on `<html>`, set in `theme.tsx`.
- The accent is passed through `readableAccent` (`src/design/accent.ts`) for the theme's card and page, so it
  always reads at 4.5:1; `accent.test.ts` checks every swatch on every theme in both modes. Never use the accent
  for money in or out (those keep `--income` / `--expense`).
- Typefaces are system stacks only: nothing is downloaded or bundled.
- "Looks" (localStorage `aufwind.looks`) store theme, mode, accent, glass, type, size and wallpaper.
