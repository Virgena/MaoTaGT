---
name: user-plugin-authoring
description: Create, install, live-develop, debug and clean up a MaoTa user plugin outside the MaoTa repository, following the required project, folder and code conventions.
when-to-use: When the user wants to add, change, install or debug a plugin for their installed MaoTa app, add a widget or model tool to the desktop app, or touch a plugin under $MAOTA_HOME or a profile.
---

# Authoring a MaoTa user plugin

A user plugin lives under `$MAOTA_HOME` (default `~/.maota`), installed into a
profile's `node_modules` directory: the desktop app runs the `serve` profile, so
the live plugin is `$MAOTA_HOME/profiles/serve/node_modules/<name>`. Nothing in
the installation directory needs to be edited.

Use this skill for user plugins; inside a MaoTa checkout use
`plugin-authoring` instead. This skill is the authority for how a plugin
project is laid out and written. Do not invent another layout.

## Project and folder conventions

Start every new plugin with `maota plugin init <name>`, which scaffolds into
`$MAOTA_HOME/profiles/<profile>/node_modules/<name>` (an explicit path scaffolds
there instead), and keep its layout. A single-plugin bundle is:

```
<dir>/
  package.json        bundle: name, version, private, type module,
                      maota.bundle.{patch,protocol}, peerDependencies @maota/plugin-kit, dependencies
  patch.toml          [[patch]] insert = [{ id = "<id>", name = "<package>" }]
  README.md           what it does, commands, capabilities, config keys, slots
  .gitignore          node_modules/, lib/, scratch files
  plugin/
    package.json      plugin package: name, version, type module, main index.js, exports,
                      peerDependencies @maota/plugin-kit
    index.js          host entry: definition + runPlugin from @maota/plugin-kit
    client.js         optional UI client module, read as text by index.js
  tests/              optional node --test tests
```

Rules:

- One bundle directory owns one or more plugin packages. A multi-plugin bundle
  puts them under `plugins/<name>/`, declares every inserted row package in
  `dependencies`, and keeps one row per plugin in `patch.toml`. Local
  dependencies use `"<name>": "link:./plugin"` (or `link:./plugins/<name>`) and
  need no pnpm install.
- The bundle root holds only `package.json`, `patch.toml`, `README.md`,
  `.gitignore` and `plugin/` (or `plugins/`). Keep host source in
  `plugin/index.js`, optional local host modules in `plugin/lib/`, and client
  UI in `plugin/client.js`. There is no build step for a plain JavaScript user
  plugin; if you add one (for example TypeScript), its built output is still
  `plugin/index.js` and `plugin/client.js` and its build directory is not
  committed.
- Names: directory, package, row id and capability suffix are lowercase
  kebab-case. The `patch.toml` row `id` and `name` match the plugin package
  name, and the plugin package `name` matches the bundle `dependencies` key.
- `patch.toml` is TOML only: `insert = [{ id, name, config?, disabled? }]`
  inserts or replaces a row, and `{ id, name?, config?, disabled? }` updates an
  existing row. `config` replaces the whole config table, so restate the fields
  you keep. Never add a YAML patch layer or a second config format.
- Every row package listed in `patch.toml` must be a direct dependency of the
  bundle. `maota.bundle.protocol` and the `@maota/plugin-kit` peer range must
  match the installed version; `maota plugin init` writes the current values.
- Required manifest fields: bundle `maota.bundle.patch = "patch.toml"`,
  `maota.bundle.protocol`, `peerDependencies["@maota/plugin-kit"]`,
  `dependencies`; plugin `type: "module"`, `main: "index.js"`, `exports` for
  `.` and `./package.json`, `peerDependencies["@maota/plugin-kit"]`. Do not add
  fields the runtime does not read.
- Forbidden layouts: files under `$MAOTA_HOME/plugins/<name>/` outside a
  profile bundle, keeping the plugin source in a separate working directory
  outside the profile instead of the installed `node_modules` copy, private
  HTTP servers or bridges (`ui-server.mjs`, `ui-bridge.mjs`), injecting or
  copying `maota.exe`, editing the installation directory, hand-editing the
  generated `blmoadll.toml`, and browser or CDP workarounds instead of the
  desktop window.

## Cleanup and temporary files

Delete temporary files as soon as the command or test that created them
finishes, and always before reporting the task done:

- Scratch scripts, downloaded files, logs, archives and test outputs go to the
  OS temporary directory (`$env:TEMP` on Windows, `$TMPDIR` elsewhere) and are
  removed when the run ends.
- Never leave scratch or temporary files in the plugin directory, the profile
  directory, `$MAOTA_HOME`, or the repository working tree.
- Stop every background job, watcher and test server you started, and remove
  test-only plugin links with `maota plugin remove`.
- Before finishing, compare the plugin tree with the layout above and delete
  anything you created that is not part of the final plugin.

## Commands

Run these with the installed launcher (`maota` or
`node <install>/apps/cli/lib/index.js`). Plugin commands default to the `serve`
profile when it exists, otherwise `default`, and print the chosen profile.

- `maota plugin init <name>` scaffolds the layout above in the profile's
  `node_modules/<name>` directory and the installed `@maota/plugin-kit` peer
  range. The plugin is plain JavaScript; no build step.
- `maota plugin add <dir>` installs a local bundle directory into the profile
  without pnpm: it copies the bundle into `node_modules/<bundle name>` and
  writes a `file:` dependency on the copy plus `maota.profile.bundles`. The
  installed copy is the live plugin; the source directory can be removed later.
- `maota plugin dev <dir>` installs the bundle the same way and writes a
  managed block into the profile's `blmoadll.local.toml` enabling the hmr row
  and adding the installed plugin entry directory to its `roots`. `--stop`
  removes the block. Edit the installed copy under `node_modules`; a running
  app picks up config changes, and restart it once if hmr was not running
  before.
- `maota plugin check [dir]` resolves rows and runs each entry with `--check`,
  reporting missing services and duplicate capability providers. It also checks
  the other plugins of the profile, so an unrelated repository plugin can make
  the command exit 1 while your row still prints `ok`.
- `maota plugin remove <name-or-dir>` removes a local bundle dependency and its
  installed copy.
- `maota doctor [--json] [--no-check]` reports the profile, bundles, rows,
  overrides, entry resolution, check results, hmr roots and the profile lock
  without booting the kernel.

Registry or git specs still use pnpm through `maota plugin add <spec>`.

## Working efficiently

- Write the plugin from this skill's text and the scaffold; do not open the
  installed `node_modules/@maota/*/lib/*.js` bundles to rediscover the plugin
  mechanism. They are minified and every fact you need is here.
- Keep command output small: pipe through `Select-String`/`Select-Object -First`
  so results stay a few hundred bytes and never spill into a persisted-output
  file. Ask one question per command.
- Loading the running app's state: the serve runtime writes its port and token
  to `$MAOTA_HOME/profiles/serve/.runtime.lock`; `/rpc` and `/events` require
  `Authorization: Bearer $env:MAOTA_WEB_TOKEN`.
- A running app does not load a newly installed row on its own when hmr was
  off; ask the user to restart the desktop app once instead of killing
  `maota.exe`.

## Imports and definition

Import the kit by package name: `import { runPlugin, isPluginEntry, CallError,
defineTools } from "@maota/plugin-kit";`. The runtime host and `--check`
resolve it to the installed copy, so never hardcode an installation path.
Plugins talk to other plugins only through `ctx.channel` calls and
capabilities, never by importing another plugin.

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

## Code conventions

- ESM only. `provides` is the whole routable surface; capability names are
  `<domain>` for an engine, `tool.<name>` for a model tool, `ui.<name>` for an
  interface contribution, and `context.<name>`, `hook.<name>` or `skill.<name>`
  for pluggable points.
- `registrations` publishes each provided capability into its registry
  service; `injects` names required services and marks optional ones with
  `optional: true`. A plugin that must notice a provider arriving later
  subscribes to `kernel.capabilities.changed`.
- List every accepted config key in `configKeys`; `setup` reads
  `wiring.config` and defaults every key. `start` and `close` are idempotent and
  release timers, watchers, subscriptions and child processes. `selfCheck` is
  local, deterministic and offline (no network, no kernel).
- Validate at boundaries only: RPC parameters, config values, tool arguments,
  durable files, child processes and the client module contract. Trust values
  the same process already guarantees. Invalid arguments throw
  `CallError(-32602, "...")`; a missing capability is not an error the caller
  should have to catch.
- In-memory state is lost when the plugin is modified or restarted. Persist
  durable state under `$MAOTA_HOME/plugins/<id>/` with atomic writes, never in
  the installation directory.
- Explicit over implicit; one plugin does one job; no comments unless the logic
  is genuinely hard to follow. Never bypass the approval or permission gate,
  and never put secrets or tokens in a client script.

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
rendered instead. A slot entry out of the official list, or a client script
that breaks the rules below, is rejected and reported in `ui.list` problems.

`script` is one self-contained ES module string whose default export is
`mount(el, api)` returning an optional cleanup function. It cannot use static
imports, relative imports or bare package imports; dynamic imports are limited
to `data:`, `http(s):` and `blob:` URLs. `api.call(params)` invokes the
capability's `call` method; `api.rpc(method, params)` calls host RPC. Operate
only on the `el` passed to `mount`, use the globally loaded `mao-*` custom
elements and MaoTaUI styles, and remove every node, listener, timer and
observer in the cleanup function. Returning a cleanup function is optional.

Interface contributions must follow the `maota-ui` skill: neutral translucent
surfaces, no gradients or divider lines, monochrome switches and selection,
shared `--mt-*` / `--ui-*` variables, `mao-*` elements, content-driven panel
widths, and the same contrast and focus rules as the official UI. Do not
paint over official shell chrome or add brand marks.

## Checks before finishing

- `maota plugin check <dir>` passes for every inserted row.
- `maota doctor` reports no unrelated overrides, blocked rows or duplicate
  capability providers for your rows.
- In the running app the Plugins page lists the contribution, `ui.list` reports
  no problems, `window.MaoTaUI.slots()` shows the entry and
  `window.MaoTaUI.failures()` is empty.
- Only one runtime may serve a profile: a second `maota serve` or desktop
  launch on the same profile fails with the owning pid and lock path.
- The plugin tree matches the layout above and temporary files are gone.
