import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { parse } from "smol-toml";

export interface ProfileOverride {
  disabled?: boolean;
  config?: Record<string, unknown>;
}

export interface ProfileLockRecord {
  pid: number;
  token: string;
  started_at: string;
}

export interface ProfileLockStatus {
  path: string;
  lock: ProfileLockRecord | null;
  active: boolean;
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

/// Follows `extends` (a string or an array) and merges base first, this file
/// last: tables key by key, arrays replaced whole, exactly the kernel's rule.
export function layerConfig(path: string, seen: Set<string> = new Set()): Record<string, unknown> {
  const real = resolve(path);
  if (seen.has(real) || !existsSync(real)) return {};
  seen.add(real);
  let table: Record<string, unknown>;
  try {
    const parsed = parse(readFileSync(real, "utf8"));
    table = isTable(parsed) ? parsed : {};
  } catch {
    return {};
  }
  const extendsList = table["extends"];
  const parents = typeof extendsList === "string" ? [extendsList] : Array.isArray(extendsList) ? extendsList : [];
  let merged: Record<string, unknown> = {};
  for (const parent of parents) {
    if (typeof parent === "string") merged = merge(merged, layerConfig(resolve(dirname(real), parent), seen));
  }
  return merge(merged, table);
}

export function profileOverrides(configPath: string): Map<string, ProfileOverride> {
  const found = new Map<string, ProfileOverride>();
  const plugins = layerConfig(configPath)["plugins"];
  if (!isTable(plugins)) return found;
  for (const [id, row] of Object.entries(plugins)) {
    if (!isTable(row)) continue;
    const override: ProfileOverride = {};
    if (typeof row["disabled"] === "boolean") override.disabled = row["disabled"];
    if (isTable(row["config"])) override.config = row["config"];
    if (override.disabled !== undefined || override.config !== undefined) found.set(id, override);
  }
  return found;
}

export function profileExists(home: string, profile: string): boolean {
  return existsSync(join(home, "profiles", profile, "package.json"));
}

export function choosePluginProfile(explicit: string | undefined): string {
  if (explicit !== undefined && explicit !== "") return explicit;
  return "serve";
}

export function profileLockPath(profileDirPath: string): string {
  return join(profileDirPath, ".runtime.lock");
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

export function readProfileLock(profileDirPath: string): ProfileLockRecord | null {
  const path = profileLockPath(profileDirPath);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!isTable(parsed)) return null;
    if (typeof parsed["pid"] !== "number" || typeof parsed["token"] !== "string") return null;
    if (typeof parsed["started_at"] !== "string") return null;
    return { pid: parsed["pid"], token: parsed["token"], started_at: parsed["started_at"] };
  } catch {
    return null;
  }
}

export function profileLockStatus(profileDirPath: string): ProfileLockStatus {
  const path = profileLockPath(profileDirPath);
  const lock = readProfileLock(profileDirPath);
  return { path, lock, active: lock !== null && pidAlive(lock.pid) };
}

export function acquireProfileLock(profileDirPath: string): () => void {
  mkdirSync(profileDirPath, { recursive: true });
  const path = profileLockPath(profileDirPath);
  const record: ProfileLockRecord = {
    pid: process.pid,
    token: randomBytes(8).toString("hex"),
    started_at: new Date().toISOString(),
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(path, `${JSON.stringify(record)}\n`, { flag: "wx" });
      return () => {
        const current = readProfileLock(profileDirPath);
        if (current !== null && current.token === record.token) {
          try {
            unlinkSync(path);
          } catch {
            // already gone
          }
        }
      };
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw error;
      const current = readProfileLock(profileDirPath);
      if (current !== null && pidAlive(current.pid)) {
        throw new Error(
          `profile ${profileDirPath} is already served by pid ${current.pid} (lock ${path})`,
        );
      }
      try {
        unlinkSync(path);
      } catch {
        // another starter may have removed it
      }
    }
  }
  throw new Error(`cannot acquire the runtime lock for ${profileDirPath}`);
}
