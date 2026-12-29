---
name: maota-bundle
description: Use when changing MaoTa bundles, patch.toml, bundle resolution, plugin package management, package versions, or release packaging. Applies the -derived bundle contract while preserving MaoTa's kernel and plugin protocol.
---

# MaoTa  Bundle Contract

- Keep the Rust kernel, child-process plugins, TS plugin protocol, capability routing, and TOML config.
- Do not introduce Cordis or YAML patch layers.
- A bundle is a package with `maota.bundle.patch = "./patch.toml"`; the file uses ordered `[[patch]]` entries.
- `insert = [{ id, name, config?, disabled? }]` inserts or replaces a row; `{ id, name?, config?, disabled? }` updates an existing row.
- A provided `config` replaces the whole config table. A provided `name` is a compatibility guard and cannot change the target plugin.
- Invalid patch targets warn and are skipped. Invalid bundle manifests, TOML, dependencies, or compatibility skip the whole bundle and leave it selected.
- Bundle resolution is installation-first, profile-second. Row packages resolve from the owning bundle dependency tree.
- Every inserted row package must be a direct dependency of that bundle.
- Bundles declare `maota.bundle.protocol` and a `@maota/plugin-kit` peer range. Both are checked before loading.
- Preserve `blmoadll.local.toml` as the final user config layer.
- The public entry package is `@virgena/maota`; internal packages stay under `@maota/*`.
- `@virgena/blmoadll` is a normal dependency and must be locally overridden during workspace development.
- Keep all workspace versions unified with the root version and release via `release:bump`; do not add Changesets.
- Pack-ready packages are public, MIT, and include only runtime `lib` artifacts plus patch/data directories they need.