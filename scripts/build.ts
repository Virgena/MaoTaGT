import { existsSync, readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { build } from "tsdown";
import { failure, status } from "./status.ts";

const SKIP = new Set(["node_modules", "dist", "test", "tests", "tmp", "temp", "docsweb"]);
const BAR_WIDTH = 24;

function isPackage(dir: string): boolean {
  return existsSync(join(dir, "package.json"));
}

function countPackages(): number {
  let count = 0;
  for (const first of readdirSync("packages", { withFileTypes: true })) {
    if (!first.isDirectory() || SKIP.has(first.name)) continue;
    const base = join("packages", first.name);
    if (isPackage(base)) count++;
    for (const second of readdirSync(base, { withFileTypes: true })) {
      if (!second.isDirectory() || SKIP.has(second.name)) continue;
      if (isPackage(join(base, second.name))) count++;
    }
  }
  for (const root of ["i18n", "apps"]) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIP.has(entry.name)) continue;
      if (root === "apps" && entry.name === "document") continue;
      if (isPackage(join(root, entry.name))) count++;
    }
  }
  return count;
}

function manifestOf(dir: string): { name?: string; version?: string } {
  const path = join(dir, "package.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { name?: string; version?: string }) : {};
}

function bar(): string {
  const filled = total > 0 ? Math.min(BAR_WIDTH, Math.round((done / total) * BAR_WIDTH)) : 0;
  if (filled >= BAR_WIDTH) return "=".repeat(BAR_WIDTH);
  return `${"=".repeat(filled)}>${" ".repeat(BAR_WIDTH - filled - 1)}`;
}

const started = Date.now();
const total = countPackages();
const interactive = Boolean(process.stdout.isTTY);
let done = 0;
let active = 0;

function render(): void {
  if (!interactive) return;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const count = `${String(done).padStart(String(total).length)}/${total}`;
  process.stdout.write(`\r\x1b[2K${status("Building")} [${bar()}] ${count} · ${seconds}s`);
}

function writeLine(line: string): void {
  if (interactive) process.stdout.write("\r\x1b[2K");
  process.stdout.write(`${line}\n`);
  if (interactive && active > 0) render();
}

function stopProgress(): void {
  clearInterval(timer);
  if (interactive) process.stdout.write("\r\x1b[2K");
}

const timer = interactive ? setInterval(render, 100) : undefined;

try {
  const handle = await build({
    logLevel: "warn",
    concurrency: Math.max(2, availableParallelism() - 1),
    plugins: [
      {
        name: "maota-compile-status",
        buildStart(options: { cwd: string }) {
          active++;
          const manifest = manifestOf(options.cwd);
          const name = manifest.name ?? options.cwd;
          writeLine(`${status("Compiling")} ${name}${manifest.version ? ` v${manifest.version}` : ""}`);
        },
      },
    ],
    hooks: {
      "build:done"() {
        active = Math.max(0, active - 1);
        done++;
        render();
      },
    },
  });
  stopProgress();
  if (process.exitCode) process.exit(process.exitCode);
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  console.log(`${status("Finished")} ${done || handle.bundles.length} packages in ${seconds}s`);
} catch (error) {
  stopProgress();
  console.error(failure(error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
