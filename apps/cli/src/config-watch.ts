/// Watches the configuration stack (the chosen config and every file it
/// extends) and asks the kernel to reload when one of them changes. The kernel
/// reconciles the runtime rows in place, so disabling or enabling a plugin in
/// the web interface takes effect without restarting the app.

import { existsSync, readFileSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import type { Host } from "@maota/host";
import { parse } from "smol-toml";

const RELOAD_DEBOUNCE_MS = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/// A fresh profile starts from the generated file; creating the user layer
/// first means the kernel watches a file the interface can actually edit.
export function ensureLocalConfig(configPath: string): string {
  if (basename(configPath) !== "blmoadll.toml") return configPath;
  const dir = dirname(configPath);
  const local = join(dir, "blmoadll.local.toml");
  if (!existsSync(local)) {
    try {
      writeFileSync(local, 'extends = ["blmoadll.toml"]\n', { encoding: "utf8", flag: "wx" });
    } catch {
      // another launcher may have created it first
    }
  }
  return existsSync(local) ? local : configPath;
}

function configStack(configPath: string, seen: Set<string> = new Set()): string[] {
  const real = resolve(configPath);
  if (seen.has(real) || !existsSync(real)) return [];
  seen.add(real);
  const files = [real];
  let table: Record<string, unknown> = {};
  try {
    const parsed = parse(readFileSync(real, "utf8")) as unknown;
    if (isRecord(parsed)) table = parsed;
  } catch {
    return files;
  }
  const extendsList = table["extends"];
  const parents = typeof extendsList === "string" ? [extendsList] : Array.isArray(extendsList) ? extendsList : [];
  for (const parent of parents) {
    if (typeof parent !== "string") continue;
    files.push(...configStack(resolve(dirname(real), parent), seen));
  }
  return files;
}

export function reloadOnConfigChange(kernel: Host, configPath: string): () => void {
  const watchers = new Map<string, FSWatcher>();
  let timer: NodeJS.Timeout | null = null;
  let reloading = false;
  let queued = false;

  const syncWatchers = (): void => {
    const dirs = new Set(configStack(configPath).map((file) => dirname(file)));
    dirs.add(dirname(resolve(configPath)));
    for (const [dir, watcher] of watchers) {
      if (!dirs.has(dir)) {
        watcher.close();
        watchers.delete(dir);
      }
    }
    for (const dir of dirs) {
      if (watchers.has(dir)) continue;
      try {
        const watcher = watch(dir, (_event, filename) => {
          if (filename !== null && filename !== undefined && !filename.toLowerCase().includes("toml")) return;
          schedule();
        });
        watcher.on("error", () => undefined);
        watchers.set(dir, watcher);
      } catch {
        // a directory that cannot be watched simply gets no live reload
      }
    }
  };

  const run = async (): Promise<void> => {
    if (reloading) {
      queued = true;
      return;
    }
    reloading = true;
    try {
      await kernel.reload();
    } catch (error) {
      console.error(`MaoTa: config reload failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      reloading = false;
      syncWatchers();
      if (queued) {
        queued = false;
        schedule();
      }
    }
  };

  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, RELOAD_DEBOUNCE_MS);
  };

  syncWatchers();
  return () => {
    if (timer !== null) clearTimeout(timer);
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
}
