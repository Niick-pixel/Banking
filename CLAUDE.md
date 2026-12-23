# Northstar Economy: notes for Claude

## Glass rules

The look is "liquid glass" over a soft wallpaper (Settings → Appearance → Background). Real glass is the
kit in `src/design/lg/` (`glass.js`, `glass.css`, MIT), used through `useGlass()` in `src/design/lg/useGlass.ts`.
App-specific tuning lives in `src/design/lg/adapter.css` (loaded last). `src/design/glass.css` holds the
wallpapers, the calm surfaces and the selection pills.

1. **Glass only for what floats.** Top bar pieces (search, section tabs, the Coach/$⇄₡/bell capsule), + Add,
   dialogs (`Sheet`), menus and popovers (bell, $⇄₡, column picker), the toast, the tour card, the lock card,
   and on the phone the bottom bar and the + button. Nothing else.
2. **Content is calm.** Cards, lists, tables, charts, forms, Home tiles and the sidebar get a translucent fill
   and a soft edge (`--calm-fill`, `--calm-edge`): no `backdrop-filter`, no refraction.
3. **No glass on glass.** Inside a glass piece, children are plain (adapter.css removes their blur).
4. **At most 6 glass pieces on screen** (normally 3–4, 5 with a menu open). **One tinted glass button per
   screen** (`.lg-tint`): + Add on desktop, the + on the phone.
5. **Readability first.** Every text on glass is ≥ 4.5:1 with white *and* black behind it. Dialogs and menus
   use a dense fill (light .74, dark .86) for this. Re-measure when changing a fill.
6. **The parent trap.** No ancestor of a glass piece may have `filter`, `backdrop-filter`, `opacity < 1`,
   `mask`, `clip-path` or `mix-blend-mode`: the bending breaks. Animate glass with transform, never opacity:
   it appears by bending (`appear: true`), not by fading.
7. **Sizes.** Keep `depth` below `bezel`; bigger pieces are thicker. Use the presets: `GLASS.bar` for small
   floating controls, `GLASS.dialog` for dialogs, menus and cards.
8. **Always clean up.** `useGlass` calls `destroy()` on unmount and when the piece hides (`on: false`), so each
   `<filter>` goes with it. Opening and closing a dialog 50 times must leave the filter count unchanged.
9. **Adapting glass needs labels.** `adaptive: true` (the phone bar) reads `data-tone` on what's under it:
   `<main data-tone>` follows the theme, Home's tiles are marked the opposite. Label new dark or light blocks.
10. **Respect the settings.** Reduce transparency (the app's or the system's), Background → Plain, increased
    contrast and reduced motion are all handled by `useGlass` and adapter.css, live, without a reload. Test all
    four after any glass change.
11. **Keep the identity.** The app's palettes, fonts and icons stay. Don't bundle Apple fonts or icons, and
    don't add old-style fake glass (blur panels) back: the old `glassFx.ts` engine was removed on purpose.
