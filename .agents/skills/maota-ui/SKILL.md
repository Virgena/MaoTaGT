---
name: maota-ui
description: MaoTa repository only: implement or review MaoTa web UI shell and plugin interface UI (apps/web/ui, slots, composer widgets) following the neutral glass system, no-gradient/no-divider rules, monochrome controls, and shell CSS variables.
when-to-use: When working in a MaoTa checkout and the task adds or changes MaoTa interface UI, web shell styles, or plugin UI contributions.
---

# MaoTa interface UI (repository)

Apply the same rules as the shipped `maota-ui` skill to the repository's own UI.

## Where the system lives

- Shell variables and shell styles: `apps/web/ui/src/styles/shell.css`
  (`--ui-bg`, `--ui-tint`, `--ui-glass-*`, `--ui-card-bg*`, `--ui-hover`,
  `--ui-active`, `--ui-raised`, `--ui-glass-border`, `--ui-*-shadow`,
  `--ui-bar-height`). Dark overrides live under `:root[data-theme="dark"]`.
- Token source: `MaoTaUI/src/colors.generated.css` / `tokens.dtcg.json`.
- Fallback for unsupported `backdrop-filter`: end of
  `apps/web/ui/src/styles/index.css`.
- Do not edit `MaoTaUI` for app-shell-specific styling; scope shell rules to
  `apps/web/ui` unless a shared primitive truly fixes multiple consumers.

## Rules

- Neutral glass only: no blue/tinted glass, no CSS gradients, no gradient-like
  glow layers, no decorative line separators. Glass (`backdrop-filter`) only on
  fixed/floating shell layers (sidebar, top bar, popovers, palette, dialogs,
  scrims); never on scrolling containers or long lists; never animate blur.
- Light: `--ui-bg: #eef0f3`, `--ui-tint: #ffffff`. Dark: `--ui-bg: #16181c`,
  `--ui-tint: color-mix(in srgb, #ffffff 10%, var(--mt-surface-2) 90%)`.
- Hierarchy without lines: surface contrast, spacing, type weight, soft
  shadows. Remove borders on composer cards, selects, segmented controls, and
  settings rows. Keep one focus indicator (soft primary ring for composer).
- Hover/active: neutral translucent overlays `--ui-hover` / `--ui-active`;
  active chips/segments use `--ui-raised`. Sidebar selected rows keep equal
  weight and use overlays, not colored fills.
- Switches are monochrome in both themes (on track `--mt-text`, thumb
  `--mt-bg`); never green/success. Override through CSS variables inherited
  into `mao-switch` shadow DOM when needed.
- Primary blue stays for primary actions, links, focus rings, and
  `--mt-primary-soft` user bubbles; status colors stay semantic.
- Keep WCAG contrast (4.5:1 text, 3:1 focus/control) on translucent surfaces in
  both themes; do not add brand marks or burden keyboard/AT behavior.
- Chat messages scroll under the glass top bar: keep the negative-margin /
  padding-top pairing (`.chat-head + .messages`, `.chat-head + .chat-hello`,
  `.chat-head + .plugins-body`) intact when touching layout.
- Plugin UI contributions (`.agents/skills/plugin-authoring`, shipped
  `user-plugin-authoring`) must follow these same rules via `mao-*` elements,
  MaoTaUI styles, and the `--mt-*` / `--ui-*` variables.

## Verify

- `pnpm -C apps/web check` and `pnpm -C apps/web build`.
- In the preview: both themes, settings dialog, popover/palette, composer
  focus state, and keyboard focus visibility.
