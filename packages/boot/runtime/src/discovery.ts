/// What this profile runs: the plugin rows the bundles list, with the machine
/// layer applied on top. The kernel hands the plugin rows to this process, so
/// discovery happens here and nowhere else.

import {
  bundlesOfProfile,
  entryOf,
  layerConfig,
  profileOverrides,
  resolveBundleRows,
} from "@maota/app-boot";

export interface RowFallback {
  name: string;
  entry: string;
  disabled: boolean;
  config: Record<string, unknown>;
}

export interface Row {
  id: string;
  name: string;
  disabled: boolean;
  config: Record<string, unknown>;
  entry: string;
  /// The official row, when an override replaced it: the Runtime starts this
  /// one if the overriding row cannot load or start.
  fallback?: RowFallback;
}

/// How often this Runtime may restart the Plugin Process, and inside which
/// window. Mirrors the kernel's `[kernel] host_restarts` defaults.
export interface Limits {
  restarts: number;
  windowMs: number;
}

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function merge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const existing = out[key];
    out[key] = isTable(existing) && isTable(value) ? merge(existing, value) : value;
  }
  return out;
}

/// The `[runtime]` row of the same layered config the kernel handed us.
export function limitsFrom(configPath: string): Limits {
  const runtime = layerConfig(configPath)["runtime"];
  const table = isTable(runtime) ? runtime : {};
  const restarts = typeof table["host_restarts"] === "number" ? table["host_restarts"] : 3;
  const windowMs =
    typeof table["host_restart_window_ms"] === "number" ? table["host_restart_window_ms"] : 600_000;
  return { restarts, windowMs };
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => sameValue(item, right[index]));
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!sameValue(a[key], b[key])) return false;
  }
  return true;
}

function entryFor(name: string, root: string): string {
  try {
    return entryOf(name, root);
  } catch (error) {
    process.stderr.write(
      `runtime: ${name} does not resolve: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return "";
  }
}

export async function discover(
  profileDir: string,
  installAnchor: string,
  profile: string,
  configPath: string,
): Promise<Row[]> {
  const bundles = bundlesOfProfile(profileDir, profile);
  const resolved = await resolveBundleRows(bundles, installAnchor, profileDir);
  for (const warning of resolved.warnings) process.stderr.write(`runtime: skipped ${warning}\n`);
  const machine = profileOverrides(configPath);
  const official = new Map((resolved.official ?? []).map((row) => [row.id, row]));
  const rows: Row[] = [];
  for (const row of resolved.rows) {
    const override = machine.get(row.id);
    const config = merge(row.config ?? {}, override?.config ?? {});
    const disabled = override?.disabled ?? row.disabled === true;
    const entry = entryFor(row.name, row.root);
    let fallback: RowFallback | undefined;
    const shipped = official.get(row.id);
    if (shipped !== undefined) {
      const shippedConfig = shipped.config ?? {};
      const shippedDisabled = shipped.disabled === true;
      if (shipped.name !== row.name || shippedDisabled !== disabled || !sameValue(shippedConfig, config)) {
        const shippedEntry = entryFor(shipped.name, shipped.root);
        if (shippedEntry !== "") {
          fallback = { name: shipped.name, entry: shippedEntry, disabled: shippedDisabled, config: shippedConfig };
        }
      }
    }
    rows.push({
      id: row.id,
      name: row.name,
      disabled,
      config,
      entry,
      ...(fallback === undefined ? {} : { fallback }),
    });
  }
  return rows;
}
