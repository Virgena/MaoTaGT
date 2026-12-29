# Plugins

English | [中文](plugins.zh.md)

This document covers the parts of a plugin that a person waiting on a change sees: which rows belong to the shipped bundles and what happens when another bundle overrides one, how a plugin is loaded, changed, reloaded or unloaded while the app runs, which interface slots a plugin can contribute to, and how the desktop window reaches the interface.

## Table of Contents

- [Official rows and overrides](#official-rows-and-overrides)
- [Hot load, modify, reload and unload](#hot-load-modify-reload-and-unload)
- [Interface slots](#interface-slots)
- [Contributing an interface entry](#contributing-an-interface-entry)
- [Authoring and installing a user plugin](#authoring-a-user-plugin)
- [The desktop window](#the-desktop-window)
- [Related documentation](#related-documentation)

-----

<a id="official-rows-and-overrides"></a>
## Official rows and overrides

A profile boots a list of bundles. Each bundle declares a patch: rows it inserts and rows it updates by id. Later bundles win over earlier ones, and the machine layer (`blmoadll.local.toml`) wins over the bundles.

The bundles `@maota/base` and `@maota/web-bundle` are the shipped bundles. Their rows are the official rows. A row is marked as overridden when a different bundle, or the machine layer, changes its name, disabled flag or config. When an overriding row cannot load or start, the runtime starts the official row in its place as long as the official row is distinct and enabled, and publishes `kernel.plugin.fallback` with the plugin id, the trigger, the error, and the two package names. The same rule applies to a restart and to a reload triggered by a configuration change. An override that is removed from the config brings the overriding row back; a broken override never leaves the capability without a provider.

`resolveBundleRows` reports the effective rows in `rows`, each row's last overriding bundle in `overriddenBy`, and the rows the shipped bundles alone define in `official`.

<a id="hot-load-modify-reload-and-unload"></a>
## Hot load, modify, reload and unload

The runtime owns the plugin set while the app runs. A configuration change is reconciled in place:

- **Load**: a new row loads, initializes and starts, and its capabilities enter the routing table.
- **Modify**: a changed row is unloaded and loaded with the new config. If it fails, it rolls back to the previous row (`kernel.plugin.rolled_back`), or falls back to the official row when the previous row is the failing one.
- **Reload**: `restart` reloads one plugin with the same row, and `dev.source.changed` from the development `hmr` plugin restarts the plugins whose module graph or entry directory includes the changed file.
- **Unload**: a removed or disabled row loses its capabilities, streams, subscriptions and registrations, and is drained before it stops.

The result of a reconcile names `added`, `changed`, `removed`, `rolledBack`, `fellBack` and `failed`. A run that is blocked on a missing capability is reported with `kernel.plugin.blocked` and starts as soon as its provider appears.

<a id="interface-slots"></a>
## Interface slots

The web interface has three slots. Every visible part of the composer is an occupant of one of them, so an official component is only the default occupant:

| Slot | Kind | Official occupants | Purpose |
|---|---|---|---|
| `composer.card` | single | `official` | The whole composer card. A plugin entry with a lower priority number replaces it, and if it throws the official card is shown again. |
| `composer.tools` | list | `skill-picker` (the `+` button) | Controls on the left of the composer toolbar. Entries are placed by `order`; a plugin entry with a higher `order` sits to the right of `+`. |
| `composer.actions` | list | `git`, `context`, `send` | Controls on the right of the composer toolbar. Reusing an id replaces that official action, and the action is used again if the replacement fails. |

Each occupant is rendered inside a `data-slot` and `data-plugin` marker. An occupant that throws during render, or whose mount function throws, is isolated: the next candidate for that cell is rendered instead. For a single slot the candidates are tried in priority order until one renders; for a list cell the shadowed entries (the official one included) are the fallbacks. The failure is recorded and exposed through `window.MaoTaUI.failures()`.

<a id="contributing-an-interface-entry"></a>
## Contributing an interface entry

A plugin contributes interface content by declaring a `ui.<name>` capability registered with the `web` service. Registration follows the same rules as tools: the plugin declares `registrations: [{ service: "web", capability: "ui.<name>" }]` and `injects: [{ capability: "web" }]`.

The capability implements two methods:

| Method | Input | Return |
|---|---|---|
| `describe` | none | `{ slot, id, order?, priority?, title?, script? }`. `script` is an ES module whose default export is `mount(el, api)`. |
| `call` | Whatever the page passes to `ui.call` under `params` | Any JSON value. The page reaches it through `api.call(params)` inside the mounted widget. |

`ui.list` returns every registered entry with its provider and `problems` for contributions whose `describe` failed. `ui.call` takes `{ capability, params }` and forwards `params` to the capability's `call` method. The page loads the client modules in `uiPlugins.ts`; a module that fails to import or mount is reported and leaves the official occupant in place. Interface entries are reloaded when the host publishes `kernel.plugin.started`, `kernel.plugin.stopped`, `kernel.plugin.fallback` or `kernel.plugin.rolled_back`.

A minimal client module:

```js
export default function mount(el, api) {
  const button = document.createElement("button");
  button.textContent = "Toggle";
  button.addEventListener("click", () => {
    void api.call({ action: "toggle" }).then((state) => {
      button.textContent = state.toggled ? "On" : "Off";
    });
  });
  el.appendChild(button);
  return () => button.remove();
}
```

Lower `priority` numbers win; official entries use priority 100 and plugin entries default to 50. `order` places list entries left to right. Omitting a cleanup from `mount` is allowed; when it returns a function, the function runs when the entry is removed or replaced.

<a id="authoring-a-user-plugin"></a>
## Authoring and installing a user plugin

User plugins live under `$MAOTA_HOME`, installed into a profile's `node_modules`; the installation directory is never edited. A user bundle directory contains a bundle package (`package.json` declaring `maota.bundle.patch` and `maota.bundle.protocol`, `peerDependencies` for `@maota/plugin-kit`, and `dependencies` owning its rows), a `patch.toml`, and the plugin package directory. Local plugin dependencies use `"<name>": "link:./plugin"`, which needs neither pnpm nor node_modules links.

Common commands (`--profile` defaults to the desktop profile `serve`):

| Command | Effect |
|---|---|
| `maota plugin init <name>` | Scaffolds a bundle and a plain JavaScript `plugin/` package under the profile's `node_modules/<name>` with a working `ui.<slug>` contribution. An explicit path scaffolds at that path instead. |
| `maota plugin add <dir>` | Copies the local bundle into the profile's `node_modules/<bundle name>`, writes a `file:` dependency on the copy and enables it. |
| `maota plugin dev <dir>` | Installs the bundle the same way and writes a managed block into `blmoadll.local.toml` that enables the `hmr` row and adds the installed plugin entry directory to `config.roots`; `--stop` removes the block. |
| `maota plugin check [dir]` | Validates profile rows or one bundle directory with `--check`, reporting missing services and duplicate capability providers. |
| `maota plugin remove <name-or-dir>` | Removes a local bundle dependency and its installed copy. |
| `maota doctor [--json] [--no-check]` | Offline report of the profile, bundles, effective rows, entry resolution, plugin checks, hmr configuration and the profile lock. |

A plugin entry imports `@maota/plugin-kit` by package name; the host and `--check` resolve it to the installed copy, so no installation path is hardcoded. A client `script` is one self-contained ES module string whose only default export is `mount(el, api)` (optionally returning a cleanup function); it cannot contain static, relative or bare imports. `mao-*` custom elements and MaoTaUI styles are already global. When a client module fails to load, compile, mount or render, its cell falls back to the next candidate (normally the official occupant); the reason appears in the Plugins page interface-extensions section and through `window.MaoTaUI.failures()`.

One runtime may serve a profile at a time: a second desktop instance or `maota serve` exits and reports the pid holding the profile lock. The runtime keeps the first provider of a capability and reports duplicate providers through `kernel.plugin.conflict` and `maota doctor`.

<a id="the-desktop-window"></a>
## The desktop window

The desktop executable embeds only its splash page. The window loads the interface from the running host's loopback address, the same page a browser opens, and receives a per-launch token in the page URL. The host requires that token on `/rpc` and `/events` when `MAOTA_WEB_TOKEN` is set, and the desktop launcher sets `MAOTA_WEB_PORT=0` so the host takes a free port. Updating a plugin, a client module or the web interface therefore never requires rebuilding the executable, and installed plugins stay under `$MAOTA_HOME`.

<a id="related-documentation"></a>
## Related documentation

- [Skills](skills.md): the two levels, the frontmatter contract and user invocation.
- [Packages](../packages.md): where the plugin packages sit.
- [Architecture](../architecture.md): configuration layering and the launch path.
