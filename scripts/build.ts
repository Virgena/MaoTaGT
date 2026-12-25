import { existsSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { build } from "tsdown";

const SKIP = new Set(["node_modules", "dist", "test", "tests", "tmp", "temp", "docsweb"]);
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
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

const started = Date.now();
const total = countPackages();
const interactive = Boolean(process.stdout.isTTY);
let done = 0;
let frame = 0;

function render(): void {
  if (!interactive) return;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const filled = total > 0 ? Math.min(BAR_WIDTH, Math.round((done / total) * BAR_WIDTH)) : 0;
  const bar = `${"█".repeat(filled)}${"░".repeat(BAR_WIDTH - filled)}`;
  const count = `${String(done).padStart(String(total).length)}/${total}`;
  process.stdout.write(`\r\x1b[2K${FRAMES[frame++ % FRAMES.length]} ${bar} ${count} packages · ${seconds}s`);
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
    hooks: {
      "build:done"() {
        done++;
        render();
      },
    },
  });
  stopProgress();
  if (process.exitCode) process.exit(process.exitCode);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`✔ ${done || handle.bundles.length} packages in ${seconds}s`);
} catch (error) {
  stopProgress();
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
