import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { basename, dirname, join, resolve } from "node:path";

import { choosePluginProfile, ensureProfile, maotaHome, profileDir } from "@maota/app-boot";

export interface PluginCommand {
  action: string;
  args: string[];
  profile?: string | undefined;
  cwd: string;
  installAnchor: string;
}

export interface ProfileContext {
  home: string;
  profile: string;
  dir: string;
  installAnchor: string;
  cwd: string;
}

export interface ProfileManifest {
  name?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  maota?: { profile?: { bundles?: string[] } };
  [key: string]: unknown;
}

export interface BundleInfo {
  dir: string;
  name: string;
  patch: string;
}

export function profileContext(command: Pick<PluginCommand, "profile" | "installAnchor" | "cwd">): ProfileContext {
  const home = maotaHome();
  const profile = choosePluginProfile(command.profile);
  return { home, profile, dir: profileDir(home, profile), installAnchor: command.installAnchor, cwd: command.cwd };
}

export function describeProfile(context: ProfileContext): string {
  return `profile: ${context.profile} (${context.dir})`;
}

export function readProfileManifest(dir: string): ProfileManifest {
  const path = join(dir, "package.json");
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as ProfileManifest) : {};
}

export function writeProfileManifest(dir: string, manifest: ProfileManifest): void {
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, undefined, 2) + "\n");
}

export function localPathOf(argument: string, cwd: string): string | undefined {
  if (/^(?:link|file):/i.test(argument)) {
    const raw = argument.slice(argument.indexOf(":") + 1);
    if (raw === "") return undefined;
    try {
      return raw.startsWith("file://") ? fileURLToPath(raw) : resolve(cwd, raw);
    } catch {
      return undefined;
    }
  }
  const looksPath =
    argument === "." ||
    argument === ".." ||
    argument.startsWith(".") ||
    argument.startsWith("/") ||
    argument.startsWith("\\") ||
    /^[A-Za-z]:[\\/]/.test(argument);
  const candidate = resolve(cwd, argument);
  if (looksPath) return candidate;
  try {
    return statSync(candidate).isDirectory() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

export function readBundleDir(dir: string): BundleInfo {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) {
    throw new Error(`${dir} is not a package directory (no package.json)`);
  }
  let manifest: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("package.json is not an object");
    manifest = parsed as Record<string, unknown>;
  } catch (error) {
    throw new Error(`${dir}: cannot read package.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  const name = typeof manifest["name"] === "string" ? manifest["name"] : "";
  if (name === "") throw new Error(`${dir}: package.json needs a name`);
  const maota = manifest["maota"];
  const bundle = typeof maota === "object" && maota !== null && !Array.isArray(maota)
    ? (maota as Record<string, unknown>)["bundle"]
    : undefined;
  const patch = typeof bundle === "object" && bundle !== null && !Array.isArray(bundle)
    ? (bundle as Record<string, unknown>)["patch"]
    : undefined;
  if (typeof patch !== "string" || patch === "") {
    throw new Error(
      `${dir}: package.json declares no maota.bundle.patch; add a bundle directory or scaffold one with "maota plugin init <dir>"`,
    );
  }
  return { dir, name, patch };
}

export function packageManager(): string {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

export function runPnpm(dir: string, args: readonly string[]): number {
  const result = spawnSync(packageManager(), args, {
    cwd: dir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  return result.status ?? 1;
}

export function requirePnpm(): void {
  const probe = spawnSync(packageManager(), ["--version"], {
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  if (probe.status !== 0) {
    throw new Error(
      `pnpm is required for registry or git plugin specs but was not found on PATH; install pnpm, or add a local bundle directory instead`,
    );
  }
}

export function anchorPathSpec(argument: string, cwd: string): string {
  const match = /^(?<prefix>(?:file|link):)?(?<path>\.{1,2}(?:[/\\].*)?)$/.exec(argument);
  if (match?.groups?.path === undefined) return argument;
  return `${match.groups.prefix ?? ""}${resolve(cwd, match.groups.path)}`;
}

export function bundleDeclaresPatch(name: string, dir: string): boolean {
  try {
    const resolved = resolveBundlePackageDir(name, dir);
    if (resolved === undefined) return false;
    const manifest = JSON.parse(readFileSync(join(resolved, "package.json"), "utf8")) as {
      maota?: { bundle?: { patch?: unknown } };
    };
    return typeof manifest.maota?.bundle?.patch === "string" && manifest.maota.bundle.patch !== "";
  } catch {
    return false;
  }
}

function resolveBundlePackageDir(name: string, dir: string): string | undefined {
  const manifestPath = join(dir, "package.json");
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { dependencies?: Record<string, string> };
    const spec = manifest.dependencies?.[name];
    if (typeof spec === "string" && (spec.startsWith("link:") || spec.startsWith("file:"))) {
      const raw = spec.slice(spec.indexOf(":") + 1);
      const target = raw.startsWith("file://") ? fileURLToPath(raw) : resolve(dir, raw);
      if (existsSync(join(target, "package.json"))) return target;
    }
  } catch {
    // fall through to node_modules resolution
  }
  try {
    return dirname(createRequire(manifestPath).resolve(`${name}/package.json`));
  } catch {
    return undefined;
  }
}

export function reconcile(dir: string, previous: ProfileManifest): ProfileManifest {
  const before = new Set(Object.keys(previous.dependencies ?? {}));
  const manifest = readProfileManifest(dir);
  const dependencies = Object.keys(manifest.dependencies ?? {});
  const current = manifest.maota?.profile?.bundles ?? [];
  const bundles = current.filter((name) => !before.has(name) || dependencies.includes(name));
  for (const name of dependencies) {
    if (bundleDeclaresPatch(name, dir) && !bundles.includes(name)) bundles.push(name);
  }
  const updated: ProfileManifest = {
    ...manifest,
    maota: { ...manifest.maota, profile: { ...manifest.maota?.profile, bundles } },
  };
  writeProfileManifest(dir, updated);
  return updated;
}

function installedDirOf(context: ProfileContext, name: string): string {
  if (name.includes("..") || name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name)) {
    throw new Error(`${JSON.stringify(name)} is not a valid bundle package name`);
  }
  return join(context.dir, "node_modules", ...name.split("/"));
}

function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function localTargetOf(context: ProfileContext, spec: string): string | undefined {
  if (!spec.startsWith("link:") && !spec.startsWith("file:")) return undefined;
  const raw = spec.slice(spec.indexOf(":") + 1);
  if (raw === "") return undefined;
  try {
    return raw.startsWith("file://") ? fileURLToPath(raw) : resolve(context.dir, raw);
  } catch {
    return undefined;
  }
}

/// Installing copies the bundle into the profile's own `node_modules` and records
/// a `file:` dependency on the copy, so the profile is self-contained: the
/// source directory the user ran the command from can be renamed or removed.
export async function installLocalBundle(context: ProfileContext, source: string): Promise<BundleInfo> {
  const bundle = readBundleDir(source);
  await ensureProfile(context.home, context.profile, context.installAnchor);
  const target = installedDirOf(context, bundle.name);
  if (!samePath(bundle.dir, target)) {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(bundle.dir), target, {
      recursive: true,
      filter: (path) => {
        const name = basename(path);
        return name !== "node_modules" && name !== ".git";
      },
    });
  }
  const manifest = readProfileManifest(context.dir);
  const spec = `file:./node_modules/${bundle.name}`;
  const dependencies = { ...(manifest.dependencies ?? {}), [bundle.name]: spec };
  const bundles = manifest.maota?.profile?.bundles ?? [];
  const nextBundles = bundles.includes(bundle.name) ? bundles : [...bundles, bundle.name];
  writeProfileManifest(context.dir, {
    ...manifest,
    dependencies,
    maota: { ...manifest.maota, profile: { ...manifest.maota?.profile, bundles: nextBundles } },
  });
  await ensureProfile(context.home, context.profile, context.installAnchor);
  return { ...bundle, dir: target };
}

export async function unlinkLocalBundle(context: ProfileContext, name: string): Promise<boolean> {
  const manifest = readProfileManifest(context.dir);
  const spec = manifest.dependencies?.[name];
  if (spec === undefined) return false;
  const target = localTargetOf(context, spec);
  if (target === undefined) return false;
  const dependencies = { ...(manifest.dependencies ?? {}) };
  delete dependencies[name];
  const bundles = (manifest.maota?.profile?.bundles ?? []).filter((item) => item !== name);
  writeProfileManifest(context.dir, {
    ...manifest,
    dependencies,
    maota: { ...manifest.maota, profile: { ...manifest.maota?.profile, bundles } },
  });
  const nodeModules = resolve(context.dir, "node_modules");
  const resolvedTarget = resolve(target);
  const insideNodeModules =
    process.platform === "win32"
      ? resolvedTarget.toLowerCase().startsWith(`${nodeModules.toLowerCase()}\\`) || resolvedTarget.toLowerCase().startsWith(`${nodeModules.toLowerCase()}/`)
      : resolvedTarget.startsWith(`${nodeModules}/`);
  if (insideNodeModules) rmSync(resolvedTarget, { recursive: true, force: true });
  await ensureProfile(context.home, context.profile, context.installAnchor);
  return true;
}
