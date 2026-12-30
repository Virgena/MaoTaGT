---
name: maota-ui
description: Design and build MaoTa interface UI and plugin interface contributions (ui.* capabilities, slot client scripts, composer widgets, settings or panel UI) with the blue-black-white token system, neutral frosted-glass shell, borderless hierarchy, monochrome controls, and accessible contrast.
when-to-use: When the user asks to add or change MaoTa interface UI, plugin UI, a composer widget or slot occupant, or styling for MaoTaUI / MaoTa web surfaces.
---

# MaoTa interface UI

Follow these rules for any MaoTa interface UI, including plugin interface
contributions (`ui.<name>` capabilities and the client modules mounted into
`composer.card`, `composer.tools`, `composer.actions`). The MaoTa web shell
already provides the visual system; match it instead of inventing another one.

## Visual language

- Core palette is blue, black, and white. Surfaces and text use low-chroma
  neutral blacks, whites, and cool grays. Primary cobalt blue `#1570d1` is for
  primary actions (send), links, focus rings, and the user message bubble
  (`--mt-primary-soft`). Status roles (`success`, `warning`, `danger`, `info`)
  mean status only; never use them for decoration or switch state.
- No gradients anywhere: no `linear-gradient`, `radial-gradient`,
  `conic-gradient`, repeating variants, gradient overlays, or blurred glow
  blobs. No brand marks, logos, mascots, or illustrations in empty states; let
  color, surface, and typography carry the screen.
- Use neutral glass, not blue or tinted glass. Glass is a neutral surface mix at
  roughly 56–80% opacity plus `backdrop-filter: blur(...) saturate(...)` and a
  soft shadow.
- Glass belongs only on fixed or floating shell layers: sidebar, top bar,
  popovers, command palette, dialogs, modal scrims. Do not put
  `backdrop-filter` on scrolling containers, long lists, or every card. Never
  animate blur. Always provide a `@supports not (backdrop-filter: ...)`
  fallback to an opaque surface (`--mt-surface-1`).
- Do not use borders, divider lines, or outline strokes for normal hierarchy.
  Separate with neutral surface contrast, spacing, typography, and restrained
  shadows. Keep lines only for real input boundaries and one focus indicator.
- Light theme is airy: a slightly cool gray canvas with white translucent glass.
  Dark theme is charcoal (not pure black) with neutral charcoal glass; keep
  card surfaces close to `--mt-surface-2` so MaoTaUI dark controls do not read
  as harsh black blocks.

## Shell variables (apps/web/ui)

The web shell exposes CSS variables; use them instead of hardcoded colors:

- `--mt-*` tokens: semantic colors (`--mt-primary`, `--mt-text`,
  `--mt-text-muted`, `--mt-surface-1/2/3`, `--mt-border`, `--mt-primary-soft`,
  `--mt-success`, …), type and spacing (`--mt-fs-*`, `--mt-space-*`,
  `--mt-radius*`).
- `--ui-*` shell variables: `--ui-bg`, `--ui-tint`, `--ui-glass-sidebar`,
  `--ui-glass-bar`, `--ui-glass-panel`, `--ui-card-bg`, `--ui-card-bg-lift`,
  `--ui-hover`, `--ui-active`, `--ui-raised`, `--ui-glass-border`,
  `--ui-card-shadow`, `--ui-card-shadow-lift`.
- Light values: `--ui-bg: #eef0f3`, `--ui-tint: #ffffff`.
- Dark values: `--ui-bg: #16181c`, `--ui-tint: color-mix(in srgb, #ffffff 10%,
  var(--mt-surface-2) 90%)`.
- Hover/active states are neutral overlays (`--ui-hover`, `--ui-active`), not
  colored fills. The active segment/chip uses `--ui-raised`.

## Controls

- Composer/input cards are borderless in the default state: translucent
  surface, soft shadow, compact single-line-height area that grows with
  content. Focus adds one soft primary-tinted ring (shadow), not a hard stroke.
  Do not use dashed outlines.
- Switches are monochrome in both themes: on-state track `--mt-text` with
  `--mt-bg` thumb (black track with white thumb in light, white track with
  black thumb in dark). Never green/success. Off-state tracks are a neutral
  translucent fill.
- Selects and segmented controls are borderless soft-fill surfaces; the active
  segment is a raised neutral chip with a faint shadow.
- Do not separate settings rows with horizontal rules; use card surfaces,
  spacing, and hover.
- Keep one focus indicator per surface; keep keyboard operability, ARIA state,
  and semantic labels. Hover or color alone must not be the only signal.
- Keep contrast at 4.5:1 for text and 3:1 for focus/control boundaries on
  translucent surfaces in both themes.

## Plugin interface contributions

- Build on globally loaded `mao-*` elements, MaoTaUI styles, and the shared CSS
  variables; do not hardcode colors, radii, or shadows and do not add a second
  visual system.
- Operate only on the `el` passed to `mount(el, api)`; clean up nodes, listeners,
  timers, and observers when mounting ends.
- Keep panel widths content-driven and within the viewport; prefer shared
  primitives and portal placement for popovers.
- Do not paint over official shell chrome (sidebar, top bar, composer card) or
  add brand marks.
- Treat a plugin UI entry as part of the same product: if it looks like a
  separate widget library or a different theme, it is wrong.
