import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  DEFAULT_PROFILE,
  PROFILE_TEMPLATES,
  acquireProfileLock,
  applyPluginPatches,
  bundlesOfProfile,
  checkRows,
  ensureProfile,
  entryOf,
  maotaHome,
  packageDir,
  profileDir,
  profileLockStatus,
  renderConfig,
  repoRoot,
  resolveBundleDir,
  resolveBundleRows,
  resolveConfigPath,
  resolveDirectoryRows,
  resolveKernelBin,
} from "../src/index.ts";

const appBootRoot = join(import.meta.dirname, "..");
const dir = mkdtempSync(join(tmpdir(), "maota-config-"));
const home = join(dir, "home");
const env = { MAOTA_HOME: home } as NodeJS.ProcessEnv;

/// `realpath` does not resolve a Windows junction, so identity is the check.
function sameDirectory(left: string, right: string): boolean {
  const a = statSync(left);
  const b = statSync(right);
  return a.ino === b.ino && a.dev === b.dev;
}

assert.equal(maotaHome(env), home);
assert.ok(maotaHome({} as NodeJS.ProcessEnv).endsWith(".maota"));
assert.equal(profileDir(home, DEFAULT_PROFILE), join(home, "profiles", "default"));
assert.throws(() => profileDir(home, "nope"), /unknown profile/, "an unknown profile is refused by name");

const base = await resolveBundleRows(PROFILE_TEMPLATES["default"]!.bundles, appBootRoot, appBootRoot);
assert.deepEqual(base.warnings, [], "the shipped base bundle loads cleanly");
assert.equal(base.rows.length, 32);
assert.equal(base.rows.find((row) => row.id === "hmr")?.disabled, true, "the development watcher ships off");
assert.equal(base.rows.find((row) => row.id === "maota-web-search")?.disabled, true, "web search ships off");
for (const row of base.rows) {
  const manifest = JSON.parse(readFileSync(join(packageDir(row.bundle, appBootRoot), "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
  };
  assert.equal(manifest.dependencies?.[row.name], "workspace:*", `${row.name} should be owned by ${row.bundle}`);
}

const serve = await resolveBundleRows(PROFILE_TEMPLATES["serve"]!.bundles, appBootRoot, appBootRoot);
assert.deepEqual(serve.warnings, [], "the shipped serve bundle loads cleanly");
assert.equal(serve.rows.length, base.rows.length + 1);
assert.equal(serve.rows.at(-1)?.name, "@maota/web");

const generated = await ensureProfile(home, "default", appBootRoot);
assert.equal(generated, join(home, "profiles", "default"));
const config = join(generated, "blmoadll.toml");
const manifest = JSON.parse(readFileSync(join(generated, "package.json"), "utf8")) as {
  maota?: { profile?: { bundles?: string[] } };
};
assert.deepEqual(manifest.maota?.profile?.bundles, ["@maota/base"], "the manifest records the profile's bundles");
assert.deepEqual(bundlesOfProfile(generated, "default"), ["@maota/base"], "the manifest is what boot reads back");

const body = readFileSync(config, "utf8");
for (const row of base.rows) assert.ok(body.includes(`[plugins.${row.id}]`), `${row.id} should be configured`);
assert.ok(body.includes("[kernel.runtime]"), "the generated config names the runtime");
assert.equal(body.includes("[kernel.host]"), false, "the runtime and the shared host never appear together");
assert.ok(
  body.indexOf("[kernel.runtime]") < body.indexOf("[plugins."),
  "the runtime row comes before the first plugin row",
);
assert.ok(
  body.includes(`command = ${JSON.stringify(process.execPath)}`),
  "the runtime runs through the same node that generated the file",
);
assert.ok(
  body.includes("runtime") && body.includes("index.js"),
  "the runtime entry is the package's built entry",
);
assert.ok(
  body.includes(JSON.stringify(generated)) && body.includes('"default"'),
  "the runtime row carries the profile directory and the profile name",
);
const withoutHost = renderConfig(base.rows);
assert.equal(withoutHost.includes("[kernel.host]"), false, "a launch with no host package writes no host row");
assert.equal(withoutHost.includes("[kernel.runtime]"), false, "a launch with no runtime writes no runtime row");
const withHost = renderConfig([], { command: "node", args: ["/nowhere/host.js"] });
assert.ok(withHost.includes("[kernel.host]"), "a host row renders on its own");
assert.ok(withHost.includes('args = ["/nowhere/host.js"]'));
const withRuntime = renderConfig([], null, { command: "node", args: ["/nowhere/runtime.js"] });
assert.ok(withRuntime.includes("[kernel.runtime]"), "a runtime row renders on its own");
assert.ok(withRuntime.includes('args = ["/nowhere/runtime.js"]'));
assert.equal(withRuntime.includes("[kernel.host]"), false, "a runtime row never drags a host row in");
assert.equal(
  existsSync(join(generated, "node_modules")),
  false,
  "a profile should not get generated links for the packages its bundles own",
);
for (const row of base.rows) {
  assert.ok(
    body.includes(JSON.stringify(entryOf(row.name, row.root))),
    `${row.id} should point at the entry resolved from ${row.bundle}`,
  );
}

const staleHome = join(dir, "stale");
const staleProfile = join(staleHome, "profiles", "default");
const stalePath = join(staleProfile, "node_modules", "@maota", "model-openai");
mkdirSync(stalePath, { recursive: true });
writeFileSync(join(stalePath, "marker.txt"), "keep");
await ensureProfile(staleHome, "default", appBootRoot);
assert.equal(
  readFileSync(join(stalePath, "marker.txt"), "utf8"),
  "keep",
  "an entry already sitting in the profile node_modules is left alone",
);
assert.ok(
  readFileSync(join(staleProfile, "blmoadll.toml"), "utf8").includes("[plugins.model-openai]"),
  "a stale profile entry does not stop the config from being generated",
);

const rewritten = readFileSync(config, "utf8");
await ensureProfile(home, "default", appBootRoot);
assert.equal(readFileSync(config, "utf8"), rewritten, "a second boot rewrites nothing");
await ensureProfile(home, "serve", appBootRoot);
assert.ok(readFileSync(join(home, "profiles", "serve", "blmoadll.toml"), "utf8").includes("[plugins.web]"));

writeFileSync(join(generated, "blmoadll.local.toml"), "[plugins.tools]\n");
assert.equal(
  await resolveConfigPath({ env, home, root: appBootRoot }),
  join(generated, "blmoadll.local.toml"),
  "the user layer wins when it exists",
);
assert.equal(await resolveConfigPath({ env, home, explicit: join(dir, "given.toml") }), join(dir, "given.toml"));

const insert = { insert: [{ id: "tools", name: "@maota/tools" }] };
const configured = applyPluginPatches([], [insert], "base", "C:\\base");
assert.deepEqual(configured.warnings, []);
assert.deepEqual(configured.rows, [{ id: "tools", name: "@maota/tools", bundle: "base", root: "C:\\base" }]);
const updated = applyPluginPatches(configured.rows, [{ id: "tools", config: { mode: "strict" }, disabled: false }], "extra", "C:\\extra");
assert.deepEqual(updated.warnings, []);
assert.deepEqual(updated.rows, [
  { id: "tools", name: "@maota/tools", config: { mode: "strict" }, disabled: false, bundle: "base", root: "C:\\base", overriddenBy: "extra" },
]);
assert.match(applyPluginPatches(configured.rows, [{ id: "missing", disabled: true }], "extra", "C:\\extra").warnings[0] ?? "", /does not exist/);
assert.match(applyPluginPatches(configured.rows, [{ id: "tools", name: "@maota/other" }], "extra", "C:\\extra").warnings[0] ?? "", /expects/);
const duplicate = applyPluginPatches(configured.rows, [{ insert: [{ id: "tools", name: "@maota/other" }] }], "extra", "C:\\extra");
assert.equal(duplicate.rows[0]?.name, "@maota/other", "a duplicate insert replaces the earlier row");
assert.equal(duplicate.rows[0]?.bundle, "extra");
assert.equal(duplicate.rows[0]?.overriddenBy, "extra", "a replacing insert names the overriding bundle");

const scratch = mkdtempSync(join(tmpdir(), "maota-bundles-"));
function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, undefined, 2) + "\n");
}
function linkPackage(root: string, name: string, target: string): void {
  const link = join(root, "node_modules", ...name.split("/"));
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link, "junction");
}
function bundleFixture(
  root: string,
  name: string,
  patch: string,
  dependencies: Record<string, string> = {},
  peer = "^0.1.0",
  protocol = 3,
): string {
  const packageRoot = join(root, "bundles", name.replace("/", "-"));
  writeJson(join(packageRoot, "package.json"), {
    name,
    version: "0.1.0",
    type: "module",
    maota: { bundle: { patch: "./patch.toml", protocol } },
    dependencies,
    peerDependencies: { "@maota/plugin-kit": peer },
  });
  writeFileSync(join(packageRoot, "patch.toml"), patch);
  linkPackage(root, name, packageRoot);
  return packageRoot;
}
function pluginFixture(root: string, name: string): string {
  const packageRoot = join(root, "plugins", name.replace("/", "-"));
  writeJson(join(packageRoot, "package.json"), {
    name,
    version: "0.1.0",
    type: "module",
    main: "index.js",
    exports: { ".": "./index.js", "./package.json": "./package.json" },
  });
  writeFileSync(join(packageRoot, "index.js"), "export {};\n");
  return packageRoot;
}

writeJson(join(scratch, "package.json"), { name: "scratch", private: true, type: "module" });
const kit = join(scratch, "plugins", "plugin-kit");
writeJson(join(kit, "package.json"), { name: "@maota/plugin-kit", version: "0.1.0", type: "module" });
linkPackage(scratch, "@maota/plugin-kit", kit);

const ownedName = "@scratch/owned-plugin";
const ownedBundle = bundleFixture(
  scratch,
  "@scratch/owned",
  `[[patch]]\ninsert = [{ id = "owned", name = "${ownedName}" }]\n`,
  { [ownedName]: "workspace:*" },
);
const ownedPlugin = pluginFixture(scratch, ownedName);
linkPackage(ownedBundle, ownedName, ownedPlugin);
assert.equal(existsSync(join(scratch, "node_modules", ...ownedName.split("/"))), false, "the row package is not at the install root");

const ownedHome = mkdtempSync(join(tmpdir(), "maota-owned-"));
const ownedProfile = join(ownedHome, "profiles", "default");
mkdirSync(ownedProfile, { recursive: true });
writeJson(join(ownedProfile, "package.json"), {
  name: "maota-profile-default",
  private: true,
  maota: { profile: { bundles: ["@scratch/owned"] } },
});
await ensureProfile(ownedHome, "default", scratch);
const ownedConfig = readFileSync(join(ownedProfile, "blmoadll.toml"), "utf8");
assert.ok(ownedConfig.includes("[plugins.owned]"));
assert.ok(
  ownedConfig.includes(JSON.stringify(entryOf(ownedName, ownedBundle))),
  "a bundle-owned row should resolve its entry from the bundle, not from the profile",
);
assert.equal(existsSync(join(ownedProfile, "node_modules")), false, "ensureProfile should not create profile links");

const broken = bundleFixture(scratch, "@scratch/broken", "not = [valid\n");
const skipped = await resolveBundleRows(["@scratch/broken"], scratch, scratch);
assert.equal(skipped.rows.length, 0);
assert.match(skipped.warnings[0] ?? "", /@scratch\/broken/);
assert.ok(existsSync(join(broken, "patch.toml")));

bundleFixture(scratch, "@scratch/incompatible", `[[patch]]\ninsert = [{ id = "x", name = "${ownedName}" }]\n`, { [ownedName]: "workspace:*" }, "^9.0.0");
const incompatibleResult = await resolveBundleRows(["@scratch/incompatible"], scratch, scratch);
assert.equal(incompatibleResult.rows.length, 0);
assert.match(incompatibleResult.warnings[0] ?? "", /plugin-kit/);

const profileBundle = join(scratch, "profiles", "default", "node_modules", "@scratch", "owned");
mkdirSync(dirname(profileBundle), { recursive: true });
symlinkSync(ownedBundle, profileBundle, "junction");
assert.ok(sameDirectory(resolveBundleDir("@scratch/owned", scratch, join(scratch, "profiles", "default")), ownedBundle));
assert.throws(() => entryOf("@scratch/missing", scratch), /cannot resolve the entry/);
assert.equal(renderConfig([]).includes("[plugins."), false, "an empty bundle list renders no rows");
assert.ok(resolveKernelBin({ installed: null, root: repoRoot, env: {} as NodeJS.ProcessEnv }).length > 0);

const linkedRoot = mkdtempSync(join(tmpdir(), "maota-linked-"));
const linkedBundle = join(linkedRoot, "demo-bundle");
const linkedPlugin = join(linkedBundle, "plugin");
writeJson(join(linkedBundle, "package.json"), {
  name: "demo-bundle",
  version: "0.1.0",
  private: true,
  type: "module",
  maota: { bundle: { patch: "patch.toml", protocol: 3 } },
  peerDependencies: { "@maota/plugin-kit": "^0.1.0" },
  dependencies: { demo: "link:./plugin" },
});
writeFileSync(join(linkedBundle, "patch.toml"), '[[patch]]\ninsert = [{ id = "demo", name = "demo" }]\n');
writeJson(join(linkedPlugin, "package.json"), {
  name: "demo",
  version: "0.1.0",
  private: true,
  type: "module",
  main: "index.js",
  exports: { ".": "./index.js", "./package.json": "./package.json" },
});
writeFileSync(
  join(linkedPlugin, "index.js"),
  'import { isPluginEntry, runPlugin } from "@maota/plugin-kit";\n' +
    'const definition = { provides: ["demo.cap"], injects: [], registrations: [], hostCalls: [], configKeys: [], methods: {} };\n' +
    "if (isPluginEntry(import.meta.url)) runPlugin(definition);\n",
);
const linkedProfile = mkdtempSync(join(tmpdir(), "maota-linked-profile-"));
writeJson(join(linkedProfile, "package.json"), {
  name: "maota-profile-default",
  private: true,
  dependencies: { "demo-bundle": `link:${linkedBundle}` },
  maota: { profile: { bundles: ["@maota/base", "demo-bundle"] } },
});
const linkedRows = await resolveBundleRows(["@maota/base", "demo-bundle"], appBootRoot, linkedProfile);
const demoRow = linkedRows.rows.find((row) => row.id === "demo");
assert.ok(demoRow, "a local link bundle resolves without node_modules");
assert.equal(entryOf("demo", demoRow.root), join(linkedPlugin, "index.js"), "a linked plugin entry resolves from exports");
assert.deepEqual((await resolveDirectoryRows(linkedBundle, appBootRoot)).rows.map((row) => row.id), ["demo"]);
const linkedHome = mkdtempSync(join(tmpdir(), "maota-linked-home-"));
await ensureProfile(linkedHome, "default", appBootRoot);
assert.equal(existsSync(join(linkedHome, "profiles", "default", "node_modules")), false);
const linkProfileManifest = join(linkedHome, "profiles", "default", "package.json");
writeJson(linkProfileManifest, {
  ...(JSON.parse(readFileSync(linkProfileManifest, "utf8")) as Record<string, unknown>),
  dependencies: { "demo-bundle": `link:${linkedBundle}` },
  maota: { profile: { bundles: ["@maota/base", "demo-bundle"] } },
});
await ensureProfile(linkedHome, "default", appBootRoot);
const linkedConfig = readFileSync(join(linkedHome, "profiles", "default", "blmoadll.toml"), "utf8");
assert.ok(linkedConfig.includes("[plugins.demo]"), "ensureProfile renders a local link bundle row");
assert.ok(linkedConfig.includes(JSON.stringify(join(linkedPlugin, "index.js"))));

const checkDir = mkdtempSync(join(tmpdir(), "maota-check-"));
const dupA = join(checkDir, "a.js");
const dupB = join(checkDir, "b.js");
writeFileSync(
  dupA,
  'import { isPluginEntry, runPlugin } from "@maota/plugin-kit";\n' +
    'const definition = { provides: ["demo.dup"], injects: [], registrations: [], hostCalls: [], configKeys: [], methods: {} };\n' +
    "if (isPluginEntry(import.meta.url)) runPlugin(definition);\n",
);
writeFileSync(
  dupB,
  'import { isPluginEntry, runPlugin } from "@maota/plugin-kit";\n' +
    'const definition = { provides: ["demo.dup"], injects: [{ capability: "missing.service" }], registrations: [], hostCalls: [], configKeys: [], methods: {} };\n' +
    "if (isPluginEntry(import.meta.url)) runPlugin(definition);\n",
);
const checked = checkRows(
  [
    { id: "a", name: "a-plugin", entry: dupA },
    { id: "b", name: "b-plugin", entry: dupB },
  ],
  { installAnchor: appBootRoot, cwd: repoRoot },
);
assert.equal(checked.rows[0]?.status, 0, "a user entry with a bare kit import passes --check");
assert.equal(checked.rows[0]?.problems.length, 0);
assert.ok(checked.rows[1]?.problems.some((problem) => problem.includes("already provides")), "duplicate providers are reported");
assert.ok(checked.rows[1]?.problems.some((problem) => problem.includes("missing.service")), "missing injects are reported");
assert.equal(checked.ok, false);

const lockDir = mkdtempSync(join(tmpdir(), "maota-lock-"));
const release = acquireProfileLock(lockDir);
assert.equal(profileLockStatus(lockDir).active, true);
assert.throws(() => acquireProfileLock(lockDir), /already served by pid/);
release();
assert.equal(profileLockStatus(lockDir).active, false);
const staleLock = join(lockDir, ".runtime.lock");
writeFileSync(staleLock, JSON.stringify({ pid: 2147483647, token: "stale", started_at: "2026-01-01T00:00:00.000Z" }));
const releaseStale = acquireProfileLock(lockDir);
releaseStale();

console.log("config ok: patch layers, bundle ownership, resolved entries, compatibility and user layer");
