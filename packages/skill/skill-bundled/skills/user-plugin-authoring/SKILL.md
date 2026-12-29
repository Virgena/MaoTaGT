---
name: user-plugin-authoring
description: Create, install, live-develop, and debug a MaoTa user plugin outside the MaoTa repository, using $MAOTA_HOME bundles and the maota plugin commands.
when-to-use: When the user wants to add or change a plugin for their installed MaoTa app, or a widget or tool contributed by a plugin under $MAOTA_HOME or a profile.
---

# Authoring a MaoTa user plugin

A user plugin lives outside the MaoTa checkout and is loaded through a profile
under `$MAOTA_HOME` (default `~/.maota`). The desktop app runs the `serve`
profile. Nothing in the installation directory needs to be edited.

## Layout

A user bundle is one package that inserts plugin rows:

```
<dir>/
  package.json        bundle: maota.bundle.patch, maota.bundle.protocol, peerDependencies @maota/plugin-kit, dependencies
  patch.toml          [[patch]] insert = [{ id = "<id>", name = "<package>" }]
  plugin/
    package.json      plugin package: name, type module, main index.js, peerDependencies @maota/plugin-kit
    index.js          calls runPlugin(definition) from @maota/plugin-kit
    client.js         optional UI client module, read as text by index.js
```

The bundle must declare every inserted row package in its `dependencies`. A
local dependency uses `"<name>": "link:./plugin"` and needs no pnpm install.

## Commands

Run these with the installed launcher (`maota` or
`node <install>/apps/cli/lib/index.js`). Plugin commands default to the `serve`
profile when it exists, otherwise `default`, and print the chosen profile.

- `maota plugin init <dir>` scaffolds the layout above and the installed
  `@maota/plugin-kit` peer range. The plugin is plain JavaScript; no build step.
- `maota plugin add <dir>` links a local bundle directory into the profile
  without pnpm (`link:` dependency plus `maota.profile.bundles`).
- `maota plugin dev <dir>` links the bundle and writes a managed block into the
  profile's `blmoadll.local.toml` enabling the hmr row and adding the plugin
  directory to its `roots`. `--stop` removes the block. A running app picks up
  config changes; restart it once if hmr was not running before.
- `maota plugin check [dir]` resolves rows and runs each entry with `--check`,
  reporting missing services and duplicate capability providers.
- `maota plugin remove <name-or-dir>` removes a local bundle dependency.
- `maota doctor [--json] [--no-check]` reports the profile, bundles, rows,
  overrides, entry resolution, check results, hmr roots and the profile lock
  without booting the kernel.

Registry or git specs still use pnpm through `maota plugin add <spec>`.

## Imports

Import the kit by package name: `import { runPlugin, isPluginEntry, CallError,
defineTools } from "@maota/plugin-kit";`. The runtime host and `--check`
resolve it to the installed copy, so never hardcode an installation path.
Plugins talk to other plugins only through `ctx.channel` calls and
capabilities, never by importing another plugin.

## Definition

```
export const definition = {
  provides: ["ui.thing"],
  injects: [{ capability: "web", optional: true }],
  registrations: [{ service: "web", capability: "ui.thing" }],
  hostCalls: [],
  configKeys: [],
  setup(wiring) {},
  methods: {
    describe() { return { slot: "composer.tools", id: "thing", order: 10, script: "<client module text>" }; },
    call(params) { return {}; },
  },
  selfCheck() { return []; },
};
if (isPluginEntry(import.meta.url)) runPlugin(definition);
```

Tools use `defineTools([{ capability: "tool.<name>", description, parameters,
run }])` and register each `tool.<name>` with service `tools`. Methods throw
`CallError(-32602, ...)` for invalid arguments.

## Interface contributions

Declare a `ui.<name>` capability registered with the `web` service. The
capability implements `describe` and `call`. `describe` returns:

```
{ slot, id, order?, priority?, title?, script? }
```

Slots:

- `composer.card` (single): official occupant id `official`, priority 100.
- `composer.tools` (list): the `+` skill picker is id `skill-picker`, order 0;
  a higher `order` sits to its right.
- `composer.actions` (list): official ids `git` (order 10), `context` (20),
  `send` (30).

Lower `priority` wins and defaults to 100 for official entries and 50 for
plugin entries. Reusing an official id replaces that cell; when an entry fails
to load, compile, mount or render, the next occupant (the official one) is
rendered instead.

`script` is one self-contained ES module string whose default export is
`mount(el, api)` returning an optional cleanup function. It cannot use static
imports, relative imports or bare package imports. `api.call(params)` invokes
the capability's `call` method; `api.rpc(method, params)` calls host RPC.
`mao-*` custom elements and MaoTaUI styles are already loaded globally.
Returning a cleanup function is optional.

## Debugging

- `maota doctor` shows rows that are disabled, overridden, blocked or missing
  capabilities, plus duplicate capability providers.
- The Plugins page lists UI contributions, `ui.list` problems and slot
  failures; `window.MaoTaUI.slots()` and `window.MaoTaUI.failures()` expose the
  same state in the page console.
- Only one runtime may serve a profile: a second `maota serve` or desktop
  launch on the same profile fails with the owning pid and lock path.
- `blmoadll.local.toml` is the user layer; `blmoadll.toml` beside it is
  generated from the profile bundles and must not be edited by hand.
