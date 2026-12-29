import { dirname, resolve, sep } from "node:path";

import type { Event, Host } from "@maota/host";
import { moduleGraph } from "./graph.ts";

const RESTART_DEBOUNCE_MS = 150;
const ENTRY = /\.(?:ts|mts|cts|js|mjs|cjs)$/;

function normalize(path: string): string {
  const resolved = resolve(path);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function entryOf(payload: Record<string, unknown>): { plugin: string; entry: string } | null {
  const plugin = typeof payload.plugin === "string" ? payload.plugin : "";
  const cwd = typeof payload.cwd === "string" ? payload.cwd : "";
  const args = Array.isArray(payload.args) ? payload.args : [];
  const entry = args.find((arg): arg is string => typeof arg === "string" && ENTRY.test(arg));
  if (plugin === "" || entry === undefined) return null;
  return { plugin, entry: resolve(cwd, entry) };
}

export function restartOnSourceChange(kernel: Host): void {
  const owners = new Map<string, Set<string>>();
  const dirOwners = new Map<string, Set<string>>();
  const queued = new Set<string>();
  let timer: NodeJS.Timeout | null = null;

  function forgetFile(plugin: string): void {
    for (const [file, set] of owners) {
      set.delete(plugin);
      if (set.size === 0) owners.delete(file);
    }
  }

  function forget(plugin: string): void {
    forgetFile(plugin);
    for (const [dir, set] of dirOwners) {
      set.delete(plugin);
      if (set.size === 0) dirOwners.delete(dir);
    }
  }

  function remember(event: Event): void {
    const found = entryOf((event.payload ?? {}) as Record<string, unknown>);
    if (found === null) return;
    forget(found.plugin);
    for (const file of moduleGraph(found.entry)) {
      const key = normalize(file);
      const set = owners.get(key) ?? new Set<string>();
      set.add(found.plugin);
      owners.set(key, set);
    }
    const dir = normalize(dirname(found.entry));
    const dirSet = dirOwners.get(dir) ?? new Set<string>();
    dirSet.add(found.plugin);
    dirOwners.set(dir, dirSet);
  }

  function ownersOf(changed: string): Set<string> {
    const key = normalize(changed);
    const result = new Set(owners.get(key) ?? []);
    for (const [dir, set] of dirOwners) {
      if (key === dir || key.startsWith(dir + sep)) {
        for (const plugin of set) result.add(plugin);
      }
    }
    return result;
  }

  function fire(): void {
    timer = null;
    const ids = [...queued];
    queued.clear();
    for (const id of ids) {
      kernel.restart(id, "source").catch((error: unknown) => {
        console.error(`MaoTa: restart ${id} failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }

  kernel.on(["kernel.plugin.blocked"], (event) => {
    const payload = (event.payload ?? {}) as { plugin?: unknown; missing?: unknown };
    const plugin = typeof payload.plugin === "string" ? payload.plugin : "";
    const missing = Array.isArray(payload.missing)
      ? payload.missing.filter((id): id is string => typeof id === "string")
      : [];
    if (plugin === "" || missing.length === 0) return;
    console.error(`MaoTa: ${plugin} waits for ${missing.join(", ")}`);
  });
  kernel.on(["kernel.plugin.started"], remember);
  kernel.on(["kernel.plugin.stopped"], (event) => {
    const plugin = ((event.payload ?? {}) as { plugin?: unknown }).plugin;
    if (typeof plugin === "string") forget(plugin);
  });
  kernel.on(["dev.source.changed"], (event) => {
    const changed = ((event.payload ?? {}) as { path?: unknown }).path;
    if (typeof changed !== "string") return;
    for (const id of ownersOf(changed)) queued.add(id);
    if (queued.size === 0) return;
    if (timer === null) timer = setTimeout(fire, RESTART_DEBOUNCE_MS);
  });
}
