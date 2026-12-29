import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = join(import.meta.dirname, "..", "..", "..", "..");

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function requireFrom(root: string) {
  return createRequire(join(root, "package.json"));
}

function linkedDependencyDir(anchorDir: string, name: string): string | undefined {
  const manifestPath = join(anchorDir, "package.json");
  if (!existsSync(manifestPath)) return undefined;
  let manifest: unknown;
  try {
    manifest = readJson(manifestPath);
  } catch {
    return undefined;
  }
  if (!isRecord(manifest)) return undefined;
  for (const table of [manifest["dependencies"], manifest["optionalDependencies"]]) {
    if (!isRecord(table)) continue;
    const spec = table[name];
    if (typeof spec !== "string") continue;
    if (!spec.startsWith("link:") && !spec.startsWith("file:")) continue;
    const raw = spec.slice(spec.indexOf(":") + 1);
    if (raw === "") continue;
    let target: string;
    if (raw.startsWith("file://")) {
      try {
        target = fileURLToPath(raw);
      } catch {
        continue;
      }
    } else {
      target = resolve(anchorDir, raw);
    }
    try {
      if (!statSync(target).isDirectory()) continue;
      const pkg = readJson(join(target, "package.json"));
      if (!isRecord(pkg) || pkg["name"] !== name) continue;
    } catch {
      continue;
    }
    return target;
  }
  return undefined;
}

export function resolvePackageDir(name: string, anchors: readonly string[]): string | undefined {
  for (const anchor of anchors) {
    try {
      return dirname(createRequire(join(anchor, "package.json")).resolve(`${name}/package.json`));
    } catch {
      // fall through to a local link dependency
    }
    const linked = linkedDependencyDir(anchor, name);
    if (linked !== undefined) return linked;
  }
  return undefined;
}

export function packageDir(name: string, root: string = repoRoot): string {
  const dir = resolvePackageDir(name, [root]);
  if (dir !== undefined) return dir;
  throw new Error(`maota: cannot find ${name} from ${root}`);
}

function entryPathOf(dir: string): string | undefined {
  let manifest: unknown;
  try {
    manifest = readJson(join(dir, "package.json"));
  } catch {
    return undefined;
  }
  if (!isRecord(manifest)) return undefined;
  let target: string | undefined;
  const exp = manifest["exports"];
  if (typeof exp === "string") target = exp;
  else if (isRecord(exp)) {
    const dot = exp["."];
    if (typeof dot === "string") target = dot;
    else if (isRecord(dot)) {
      for (const key of ["import", "default", "node", "require"]) {
        const value = dot[key];
        if (typeof value === "string") {
          target = value;
          break;
        }
        if (isRecord(value)) {
          for (const nested of ["import", "default", "node", "require"]) {
            const inner = value[nested];
            if (typeof inner === "string") {
              target = inner;
              break;
            }
          }
          if (target !== undefined) break;
        }
      }
    }
  }
  if (target === undefined && typeof manifest["main"] === "string") target = manifest["main"];
  if (target === undefined) target = "index.js";
  const entry = resolve(dir, target);
  return existsSync(entry) ? entry : undefined;
}

export function localDependencyDir(root: string, name: string): string | undefined {
  return linkedDependencyDir(root, name);
}

export function entryOf(name: string, root: string = repoRoot): string {
  const linked = linkedDependencyDir(root, name);
  if (linked !== undefined) {
    const entry = entryPathOf(linked);
    if (entry !== undefined) return entry;
  }
  try {
    return requireFrom(root).resolve(name);
  } catch (error) {
    throw new Error(`maota: cannot resolve the entry of ${name} from ${root}: ${messageOf(error)}`);
  }
}

export function resolveBundleDir(name: string, installAnchor: string, profileDirPath: string): string {
  const dir = resolvePackageDir(name, [installAnchor, profileDirPath]);
  if (dir !== undefined) return dir;
  throw new Error(`maota: cannot resolve bundle ${name} from ${installAnchor} or ${profileDirPath}`);
}
