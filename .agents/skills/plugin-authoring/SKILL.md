---
name: plugin-authoring
description: MaoTa project only: add or change a MaoTa plugin package, its manifest shape, the plugin-kit definition, capability names, bundle rows, and the checks it has to pass.
when-to-use: When the working directory is a MaoTa checkout and the user adds a plugin, changes what a plugin provides, or wires a new package into a bundle.
paths:
  - packages/**
---

# Authoring a plugin (MaoTa)

This skill is about the MaoTa repository and its plugin system. The words
"plugin", "capability" and "bundle row" below mean MaoTa's own, not a general
plugin API, and nothing here applies to another project that happens to use
packages. For a user plugin installed through a profile under `$MAOTA_HOME`,
use the `user-plugin-authoring` skill instead.

Everything in this repository that the kernel can spawn is a package under
`packages/<group>/<pkg>/` with a `package.json` and a `src/index.ts`. The owning
bundle resolves the package from its own dependency tree into the generated row,
the host spawns that entry, and nothing imports it: a plugin talks to the rest
of the deployment over capabilities only.

## The three files that matter

```
packages/<group>/<pkg>/package.json    name, main: lib/index.js, exports
packages/<group>/<pkg>/src/index.ts    runPlugin(definition)
packages/<group>/README.md             the group map, when the group is new
```

`pnpm build` (tsdown) writes `lib/index.js`, which is what the manifest points at.
`lib/` is not committed.

## The definition

```
export const definition: Definition = {
  provides: ["tool.thing"],
  injects: [{ capability: "session", optional: true }],
  registrations: [{ service: "tools", capability: "tool.thing" }],
  hostCalls: [],
  configKeys: ["dir"],
  setup(wiring) {},
  start(wiring) {},
  methods: { async run(params, ctx) {} },
  async selfCheck() { return []; },
};

runPlugin(definition);
```

- `provides` is the whole routable surface. A capability name is
  `<domain>` for an engine, `tool.<name>` for something the model calls, and
  `context.<name>`, `hook.<name>` or `skill.<name>` for a pluggable slot.
- `injects` names the services this plugin needs. `registrations` publishes one
  of its provided capabilities into a registry service, and plugin-kit performs
  the register/unregister lifecycle automatically. `hostCalls` names
  capabilities the embedding host calls directly.
- `setup` reads `wiring.config` and must default every key it accepts.
- A registry consumer reads its registrations, not every matching capability.
  A plugin that wants to notice a provider arriving later subscribes to
  `kernel.capabilities.changed` and reconciles stale entries from that payload.
- `methods` are the RPC surface. Invalid arguments throw
  `CallError(-32602, ...)`; a missing capability is not an error the caller
  should have to catch.
- Reach another plugin only through `ctx.channel.call`, `ctx.channel.stream`, or
  `ctx.channel.publish`. Never import another plugin's module.

## Interface contributions

A plugin adds interface content by declaring a `ui.<name>` capability and
registering it with the `web` service:

```
provides: ["ui.thing"]
injects: [{ capability: "web" }]
registrations: [{ service: "web", capability: "ui.thing" }]
methods: {
  describe() { return { slot: "composer.tools", id: "thing", order: 10, script: "export default function mount(el, api) {}" }; },
  call(params) { return {}; },
}
```

Slots are `composer.card` (single), `composer.tools` (list, the `+` button is
`skill-picker`) and `composer.actions` (list: `git`, `context`, `send`). Lower
`priority` wins; an entry with the same id replaces that cell, and a failing
entry falls back to the official occupant. The full contract is in
`docs/user/plugins.md`.

## Hot lifecycle and overrides

The runtime reconciles added, changed and removed rows while the app runs. A
changed row that fails rolls back; an overriding row that fails falls back to
the official row from `@maota/base` or `@maota/web-bundle` and publishes
`kernel.plugin.fallback`. `pnpm run i18n:write <x.md>` records the bilingual
pair after any README or user doc edit.

## Wiring it in

Add a row to the owning bundle's `patch.toml` (for example
`packages/bundle/base/patch.toml`) and declare the package as a dependency of
that bundle. Then run:

```
pnpm check:plugins     # every row starts and reports its capabilities
pnpm build && pnpm check
```

`pnpm check:plugins` runs each entry with `--check`, which calls `selfCheck`
with no kernel, so a broken default or an unreadable config key is caught there
rather than in a live session.

## Boundaries

This repository validates at parser, config, queue, model JSON, durable file,
worker, process and wire boundaries, and trusts types inside one process. Add a
check when a value crosses one of those lines; do not add fallbacks for values
the static interface already guarantees.
