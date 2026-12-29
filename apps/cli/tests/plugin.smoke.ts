import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const CLI = join(ROOT, "apps", "cli", "lib", "index.js");
const scratch = mkdtempSync(join(tmpdir(), "maota-plugin-smoke-"));
const home = join(scratch, "home");
const workspace = join(scratch, "workspace");
const emptyBin = join(scratch, "empty-bin");
mkdirSync(workspace, { recursive: true });
mkdirSync(emptyBin, { recursive: true });

function run(args: string[], options: { path?: string } = {}): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MAOTA_HOME: home,
    PATH: options.path ?? process.env.PATH ?? "",
  };
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: workspace,
    encoding: "utf8",
    env,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const demo = join(workspace, "demo");
let result = run(["plugin", "init", demo]);
assert.equal(result.status, 0, result.stderr);
assert.ok(existsSync(join(demo, "package.json")));
assert.ok(existsSync(join(demo, "plugin", "index.js")));
assert.ok(readFileSync(join(demo, "plugin", "index.js"), "utf8").includes('from "@maota/plugin-kit"'));
assert.ok(readFileSync(join(demo, "package.json"), "utf8").includes('"link:./plugin"'));

result = run(["plugin", "add", demo]);
assert.equal(result.status, 0, result.stderr);
assert.ok(result.stdout.includes("profile: serve"), "plugin commands default to the serve profile");
const profileDir = join(home, "profiles", "serve");
const manifest = JSON.parse(readFileSync(join(profileDir, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  maota?: { profile?: { bundles?: string[] } };
};
assert.ok(manifest.dependencies?.["demo-bundle"] === "file:./node_modules/demo-bundle");
assert.ok(manifest.maota?.profile?.bundles?.includes("demo-bundle"));
assert.ok(existsSync(join(profileDir, "node_modules", "demo-bundle", "package.json")));
assert.ok(readFileSync(join(profileDir, "blmoadll.toml"), "utf8").includes("[plugins.demo]"));

result = run(["plugin", "check", demo]);
assert.equal(result.status, 0, result.stderr + result.stdout);
assert.ok(result.stdout.includes("ok   demo"));

result = run(["plugin", "dev", demo]);
assert.equal(result.status, 0, result.stderr);
const localPath = join(profileDir, "blmoadll.local.toml");
const local = readFileSync(localPath, "utf8");
assert.ok(local.includes('extends = ["blmoadll.toml"]'));
assert.ok(local.includes("# >>> maota plugin dev"));
assert.ok(local.includes("disabled = false"));
const installedPlugin = join(profileDir, "node_modules", "demo-bundle", "plugin");
assert.ok(local.includes(installedPlugin.replaceAll("\\", "\\\\")));

result = run(["plugin", "dev", "--stop"]);
assert.equal(result.status, 0, result.stderr);
const stopped = readFileSync(localPath, "utf8");
assert.equal(stopped.includes("maota plugin dev"), false);
assert.ok(stopped.includes('extends = ["blmoadll.toml"]'));

writeFileSync(localPath, `${stopped}\n[plugins.hmr]\ndisabled = true\n`);
result = run(["plugin", "dev", demo]);
assert.equal(result.status, 1, "a hand-written hmr table is refused");
assert.ok(result.stderr.includes("already configures"));
rmSync(localPath, { force: true });

result = run(["plugin", "add", "some-registry-package"], { path: emptyBin });
assert.equal(result.status, 1, "a registry spec without pnpm fails clearly");
assert.ok(result.stderr.includes("pnpm"));

const lockPath = join(profileDir, ".runtime.lock");
writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: "live", started_at: new Date().toISOString() }));
result = run(["doctor", "--json", "--no-check"]);
assert.equal(result.status, 1, "doctor reports a live profile lock");
const lockedReport = JSON.parse(result.stdout) as { ok: boolean; lock: { active: boolean; pid?: number }; profile: string };
assert.equal(lockedReport.ok, false);
assert.equal(lockedReport.lock.active, true);
assert.equal(lockedReport.lock.pid, process.pid);
assert.equal(lockedReport.profile, "serve");
rmSync(lockPath, { force: true });

writeFileSync(lockPath, JSON.stringify({ pid: 2147483647, token: "stale", started_at: "2026-01-01T00:00:00.000Z" }));
result = run(["doctor", "--json", "--no-check"]);
const staleReport = JSON.parse(result.stdout) as { ok: boolean; lock: { active: boolean }; rows: Array<{ id: string }> };
assert.equal(staleReport.lock.active, false, "doctor treats a dead pid lock as stale");
assert.ok(staleReport.rows.some((row) => row.id === "demo"));
rmSync(lockPath, { force: true });

result = run(["doctor", "--no-check"]);
assert.equal(result.status, 0, result.stderr + result.stdout);
assert.ok(result.stdout.includes("profile: serve"));
assert.ok(result.stdout.includes("rows:"));

result = run(["plugin", "remove", demo]);
assert.equal(result.status, 0, result.stderr);
const after = JSON.parse(readFileSync(join(profileDir, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  maota?: { profile?: { bundles?: string[] } };
};
assert.equal(after.dependencies?.["demo-bundle"], undefined);
assert.equal(after.maota?.profile?.bundles?.includes("demo-bundle"), false);
assert.equal(existsSync(join(profileDir, "node_modules", "demo-bundle")), false);

result = run(["plugin", "init", "demo2"]);
assert.equal(result.status, 0, result.stderr);
assert.ok(existsSync(join(profileDir, "node_modules", "demo2", "package.json")));
result = run(["plugin", "add", "demo2"]);
assert.equal(result.status, 0, result.stderr);
assert.ok(existsSync(join(profileDir, "node_modules", "demo2-bundle", "package.json")));
result = run(["plugin", "remove", "demo2-bundle"]);
assert.equal(result.status, 0, result.stderr);
assert.equal(existsSync(join(profileDir, "node_modules", "demo2-bundle")), false);

console.log("plugin ok: init, add, check, dev, doctor and remove without pnpm");
