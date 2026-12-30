/// What the plugin page reads and edits on the profile: each resolved row with
/// the metadata its package carries, its effective config, and a writer that
/// updates only `[plugins.<id>.config]` in the user layer so comments and the
/// managed dev block stay intact. The kernel watches that file and reconciles
/// the changed plugin in place.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  bundlesOfProfile,
  ensureProfile,
  entryOf,
  layerConfig,
  maotaHome,
  readProfileLock,
  repoRoot,
  resolveBundleRows,
  SHIPPED_BUNDLES,
} from "@maota/app-boot";
import { parse } from "smol-toml";

import { extractArchive } from "./archive.ts";
import type { PluginConfigFieldView, PluginInfoView } from "./protocol.ts";
import { createZip, type ZipEntry } from "./zip.ts";

interface ProfileLocation {
  dir: string;
  name: string;
  installAnchor: string;
}

interface ManifestInfo {
  version: string;
  description: string;
  author: string | null;
  homepage: string | null;
  repository: string | null;
  license: string | null;
}

const SECRET_KEY = /api[_-]?key|secret|token|password|passwd|credential|private[_-]?key/i;
const manifestCache = new Map<string, ManifestInfo>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function merge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const existing = out[key];
    out[key] = isRecord(existing) && isRecord(value) ? merge(existing, value) : value;
  }
  return out;
}

function locateProfile(): ProfileLocation | null {
  const installAnchor = process.env.MAOTA_INSTALL_ANCHOR?.trim() || repoRoot;
  const named = process.env.MAOTA_PROFILE_DIR?.trim();
  if (named !== undefined && named !== "") {
    return {
      dir: named,
      name: process.env.MAOTA_PROFILE?.trim() || "serve",
      installAnchor,
    };
  }
  const root = join(maotaHome(), "profiles");
  let names: string[] = [];
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return null;
  }
  for (const name of names) {
    const dir = join(root, name);
    const lock = readProfileLock(dir);
    if (lock !== null && lock.pid === process.ppid) return { dir, name, installAnchor };
  }
  const serve = join(root, "serve");
  return existsSync(join(serve, "package.json")) ? { dir: serve, name: "serve", installAnchor } : null;
}

function userLayerPath(dir: string): string {
  return join(dir, "blmoadll.local.toml");
}

function layeredConfigPath(dir: string): string {
  const local = userLayerPath(dir);
  return existsSync(local) ? local : join(dir, "blmoadll.toml");
}

function clip(text: string, limit: number): string {
  const characters = Array.from(text);
  return characters.length <= limit ? text : `${characters.slice(0, limit).join("")}…`;
}

function readmeBrief(dir: string): string {
  for (const name of ["README.zh.md", "README.md", "README.zh-CN.md", "readme.md"]) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\s*/.exec(text);
    if (frontmatter !== null) {
      const match = /^description:\s*(.+)$/m.exec(frontmatter[1] ?? "");
      if (match !== null) {
        const value = (match[1] ?? "").trim().replace(/^["']|["']$/g, "");
        if (value !== "") return clip(value, 280);
      }
      text = text.slice(frontmatter[0].length);
    }
    for (const block of text.split(/\r?\n\s*\r?\n/)) {
      const trimmed = block.trim();
      if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("```")) continue;
      if (trimmed.startsWith("-") || trimmed.startsWith("* ") || trimmed.startsWith("|")) continue;
      const cleaned = trimmed
        .replace(/^>\s*/gm, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[`*_]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned !== "") return clip(cleaned, 280);
    }
  }
  return "";
}

function textField(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function authorField(value: unknown): string | null {
  if (typeof value === "string") return textField(value);
  if (isRecord(value)) return textField(value["name"]);
  return null;
}

function repositoryField(value: unknown): string | null {
  if (typeof value === "string") return textField(value);
  if (isRecord(value)) return textField(value["url"]);
  return null;
}

function manifestOf(dir: string): ManifestInfo {
  const cached = manifestCache.get(dir);
  if (cached !== undefined) return cached;
  let parsed: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as unknown;
    if (isRecord(raw)) parsed = raw;
  } catch {
    parsed = {};
  }
  const fallbackBrief = readmeBrief(dir);
  const parentBrief = basename(dir) === "plugin" ? readmeBrief(dirname(dir)) : "";
  const info: ManifestInfo = {
    version: textField(parsed["version"]) ?? "",
    description: textField(parsed["description"]) ?? (fallbackBrief !== "" ? fallbackBrief : parentBrief),
    author: authorField(parsed["author"]),
    homepage: textField(parsed["homepage"]),
    repository: repositoryField(parsed["repository"]),
    license: textField(parsed["license"]),
  };
  manifestCache.set(dir, info);
  return info;
}

function packageDirOf(name: string, root: string): string | null {
  let dir: string;
  try {
    dir = dirname(entryOf(name, root));
  } catch {
    return null;
  }
  for (let depth = 0; depth < 8; depth += 1) {
    const file = join(dir, "package.json");
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
        if (isRecord(parsed) && parsed["name"] === name) return dir;
      } catch {
        // keep walking up
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function configFields(
  config: Record<string, unknown>,
  local: Record<string, unknown>,
): PluginConfigFieldView[] {
  return Object.entries(config)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => {
      const overridden = Object.hasOwn(local, key);
      const secret = SECRET_KEY.test(key);
      if (secret) {
        const hasValue = typeof value === "string" ? value.trim() !== "" : value !== undefined && value !== null;
        return { key, secret: true, hasValue, overridden, value: null };
      }
      let safe: unknown = value;
      try {
        safe = JSON.parse(JSON.stringify(value)) as unknown;
      } catch {
        safe = String(value);
      }
      return { key, secret: false, hasValue: value !== undefined && value !== null, overridden, value: safe };
    });
}

function localPluginConfig(dir: string, id: string): Record<string, unknown> {
  const path = userLayerPath(dir);
  if (!existsSync(path)) return {};
  try {
    const raw = parse(readFileSync(path, "utf8")) as unknown;
    if (!isRecord(raw)) return {};
    const plugins = raw["plugins"];
    if (!isRecord(plugins)) return {};
    const row = plugins[id];
    if (!isRecord(row)) return {};
    const config = row["config"];
    return isRecord(config) ? config : {};
  } catch {
    return {};
  }
}

async function resolvedRows(loc: ProfileLocation): Promise<Awaited<ReturnType<typeof resolveBundleRows>>["rows"]> {
  if (!existsSync(join(loc.dir, "package.json"))) return [];
  const bundles = bundlesOfProfile(loc.dir, loc.name);
  const resolved = await resolveBundleRows(bundles, loc.installAnchor, loc.dir);
  return resolved.rows;
}

/// Every plugin row of the running profile, in id order, with package
/// metadata, effective config (secrets masked) and whether it ships with the app.
export async function listPlugins(): Promise<PluginInfoView[]> {
  const loc = locateProfile();
  if (loc === null) return [];
  let rows: Awaited<ReturnType<typeof resolvedRows>>;
  try {
    rows = await resolvedRows(loc);
  } catch {
    return [];
  }
  const layered = layerConfig(layeredConfigPath(loc.dir));
  const table = isRecord(layered["plugins"]) ? layered["plugins"] : {};
  const views: PluginInfoView[] = [];
  for (const row of rows) {
    const rawOverride = table[row.id];
    const override: Record<string, unknown> = isRecord(rawOverride) ? rawOverride : {};
    const rawConfig = override["config"];
    const overrideConfig: Record<string, unknown> = isRecord(rawConfig) ? rawConfig : {};
    const config = merge(isRecord(row.config) ? row.config : {}, overrideConfig);
    const disabled = typeof override["disabled"] === "boolean" ? override["disabled"] : row.disabled === true;
    const dir = packageDirOf(row.name, row.root);
    const manifest: ManifestInfo =
      dir === null
        ? { version: "", description: "", author: null, homepage: null, repository: null, license: null }
        : manifestOf(dir);
    views.push({
      id: row.id,
      package: row.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
      homepage: manifest.homepage,
      repository: manifest.repository,
      license: manifest.license,
      bundle: row.bundle,
      official: SHIPPED_BUNDLES.includes(row.bundle),
      disabled,
      config: configFields(config, localPluginConfig(loc.dir, row.id)),
    });
  }
  views.sort((left, right) => left.id.localeCompare(right.id));
  return views;
}

function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key);
}

function tomlValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("numbers must be finite");
    return String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(", ")}]`;
  if (isRecord(value)) {
    return `{ ${Object.entries(value)
      .map(([key, item]) => `${tomlKey(key)} = ${tomlValue(item)}`)
      .join(", ")} }`;
  }
  throw new Error(`unsupported config value for TOML: ${typeof value}`);
}

function validateValue(key: string, value: unknown): void {
  if (typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${key}: numbers must be finite`);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item !== "string" && typeof item !== "number" && typeof item !== "boolean") {
        throw new Error(`${key}: array items must be strings, numbers or booleans`);
      }
    }
    return;
  }
  throw new Error(`${key}: expected a string, number, boolean or array`);
}

const BARE_KEY = /^[A-Za-z0-9_-]+$/;

function configHeader(id: string): string {
  return `[plugins.${BARE_KEY.test(id) ? id : JSON.stringify(id)}.config]`;
}

function isConfigHeader(line: string, id: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith("[") || trimmed.startsWith("[[")) return false;
  if (trimmed === configHeader(id)) return true;
  return trimmed === `[plugins.${JSON.stringify(id)}.config]`;
}

function rowHeader(id: string): string {
  return `[plugins.${BARE_KEY.test(id) ? id : JSON.stringify(id)}]`;
}

function isRowHeader(line: string, id: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith("[") || trimmed.startsWith("[[")) return false;
  if (trimmed === rowHeader(id)) return true;
  return trimmed === `[plugins.${JSON.stringify(id)}]`;
}

/// Writes `disabled = true|false` into the plugin's own table and leaves every
/// other line, comment and managed block untouched.
export function setDisabledSection(text: string, id: string, disabled: boolean): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text === "" ? [] : text.split(/\r?\n/);
  const header = rowHeader(id);
  const disabledLine = `disabled = ${disabled ? "true" : "false"}`;
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (isRowHeader(lines[index] ?? "", id)) {
      start = index;
      break;
    }
  }
  if (start < 0) {
    const base = text.trim() === "" ? 'extends = ["blmoadll.toml"]' : text.replace(/\s*$/, "");
    return `${base}${eol}${eol}${header}${eol}${disabledLine}${eol}`;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if ((lines[index] ?? "").trim().startsWith("[")) {
      end = index;
      break;
    }
  }
  let found = -1;
  for (let index = start + 1; index < end; index += 1) {
    if (/^\s*disabled\s*=/.test(lines[index] ?? "")) {
      found = index;
      break;
    }
  }
  if (found >= 0) {
    const next = [...lines];
    next[found] = disabledLine;
    return `${next.join(eol)}${text.endsWith(eol) ? eol : ""}`;
  }
  const before = lines.slice(0, start + 1);
  const after = lines.slice(start + 1);
  return `${[...before, disabledLine, ...after].join(eol)}${text.endsWith(eol) ? eol : ""}`;
}

/// Rewrites only the plugin's config table and leaves every other line, comment
/// and managed block untouched.
export function setConfigSection(text: string, id: string, config: Record<string, unknown>): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text === "" ? [] : text.split(/\r?\n/);
  const body = Object.entries(config).map(([key, value]) => `${tomlKey(key)} = ${tomlValue(value)}`);
  const header = configHeader(id);
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (isConfigHeader(lines[index] ?? "", id)) {
      start = index;
      break;
    }
  }
  if (start < 0) {
    const base = text.trim() === "" ? 'extends = ["blmoadll.toml"]' : text.replace(/\s*$/, "");
    return `${base}${eol}${eol}${[header, ...body].join(eol)}${eol}`;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if ((lines[index] ?? "").trim().startsWith("[")) {
      end = index;
      break;
    }
  }
  const before = lines.slice(0, start);
  const replacement = [header, ...body];
  if (end >= lines.length) {
    return `${[...before, ...replacement].join(eol)}${eol}`;
  }
  let next = end;
  while (next < lines.length && (lines[next] ?? "").trim() === "") next += 1;
  const after = lines.slice(next);
  return `${[...before, ...replacement, "", ...after].join(eol)}${eol}`;
}

/// Merges the patch into the plugin's user-layer config table and writes the
/// file back atomically. The kernel watches the user layer and reloads the row.
export async function savePluginConfig(
  id: string,
  patch: Record<string, unknown>,
  remove: string[],
): Promise<{ id: string; config: Record<string, unknown> }> {
  const loc = locateProfile();
  if (loc === null) throw new Error("the running profile could not be located");
  const rows = await resolvedRows(loc);
  const row = rows.find((candidate) => candidate.id === id);
  if (row === undefined) throw new Error(`unknown plugin: ${id}`);
  for (const [key, value] of Object.entries(patch)) validateValue(key, value);

  const local = userLayerPath(loc.dir);
  const existing = existsSync(local) ? readFileSync(local, "utf8") : "";
  let parsed: Record<string, unknown> = {};
  if (existing.trim() !== "") {
    const raw = parse(existing) as unknown;
    if (!isRecord(raw)) throw new Error("the local config file is not a table");
    parsed = raw;
  }
  const plugins: Record<string, unknown> = isRecord(parsed["plugins"]) ? parsed["plugins"] : {};
  const rawPluginRow = plugins[id];
  const pluginRow: Record<string, unknown> = isRecord(rawPluginRow) ? rawPluginRow : {};
  const rawCurrent = pluginRow["config"];
  const current: Record<string, unknown> = isRecord(rawCurrent) ? { ...rawCurrent } : {};
  const next = { ...current, ...patch };
  for (const key of remove) delete next[key];
  const text = setConfigSection(existing, id, next);
  let check: Record<string, unknown>;
  try {
    const raw = parse(text) as unknown;
    if (!isRecord(raw)) throw new Error("not a table");
    check = raw;
  } catch (error) {
    throw new Error(`refusing to write invalid config: ${error instanceof Error ? error.message : String(error)}`);
  }
  const checkedPlugins: Record<string, unknown> = isRecord(check["plugins"]) ? check["plugins"] : {};
  const rawCheckedRow = checkedPlugins[id];
  const checkedRow: Record<string, unknown> = isRecord(rawCheckedRow) ? rawCheckedRow : {};
  const rawCheckedConfig = checkedRow["config"];
  const checkedConfig: Record<string, unknown> = isRecord(rawCheckedConfig) ? rawCheckedConfig : {};
  if (JSON.stringify(checkedConfig) !== JSON.stringify(next)) {
    throw new Error("config section did not round-trip");
  }
  const temp = `${local}.tmp`;
  writeFileSync(temp, text, "utf8");
  renameSync(temp, local);
  return { id, config: next };
}

/// Turns a plugin row on or off in the user layer. The kernel watches the file
/// and loads, stops or falls back the row in place.
export async function savePluginEnabled(id: string, enabled: boolean): Promise<{ id: string; enabled: boolean }> {
  const loc = locateProfile();
  if (loc === null) throw new Error("the running profile could not be located");
  const rows = await resolvedRows(loc);
  if (!rows.some((candidate) => candidate.id === id)) throw new Error(`unknown plugin: ${id}`);
  const local = userLayerPath(loc.dir);
  const existing = existsSync(local) ? readFileSync(local, "utf8") : "";
  if (existing.trim() !== "") {
    try {
      parse(existing);
    } catch (error) {
      throw new Error(`the local config file is not valid TOML: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const text = setDisabledSection(existing, id, !enabled);
  let check: Record<string, unknown>;
  try {
    const raw = parse(text) as unknown;
    if (!isRecord(raw)) throw new Error("not a table");
    check = raw;
  } catch (error) {
    throw new Error(`refusing to write invalid config: ${error instanceof Error ? error.message : String(error)}`);
  }
  const checkedPlugins: Record<string, unknown> = isRecord(check["plugins"]) ? check["plugins"] : {};
  const rawCheckedRow = checkedPlugins[id];
  const checkedRow: Record<string, unknown> = isRecord(rawCheckedRow) ? rawCheckedRow : {};
  if (checkedRow["disabled"] !== !enabled) {
    throw new Error("disabled flag did not round-trip");
  }
  const temp = `${local}.tmp`;
  writeFileSync(temp, text, "utf8");
  renameSync(temp, local);
  return { id, enabled };
}

interface ProfileManifest {
  dependencies?: Record<string, string>;
  maota?: { profile?: { bundles?: string[] } };
  [key: string]: unknown;
}

function readProfileManifest(dir: string): ProfileManifest {
  const file = join(dir, "package.json");
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return isRecord(parsed) ? (parsed as ProfileManifest) : {};
  } catch {
    return {};
  }
}

function writeProfileManifest(dir: string, manifest: ProfileManifest): void {
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, undefined, 2)}\n`, "utf8");
}

function normalizeNetworkSource(raw: string): string {
  const source = raw.trim();
  if (source === "") throw new Error("enter a GitHub repository URL or an archive URL");
  const github =
    /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/\s]+)(?:\/.*)?)?\/?$/i.exec(
      source,
    );
  if (github !== null) {
    if (/\/tree\/[^/]+\/.+/.test(source) || /\/blob\/.+/.test(source)) {
      throw new Error("point to the repository root, not a subdirectory");
    }
    const owner = github[1] ?? "";
    const repo = github[2] ?? "";
    const ref = github[3];
    return `https://github.com/${owner}/${repo}/archive/${ref === undefined || ref === "" ? "HEAD" : encodeURIComponent(ref)}.zip`;
  }
  const short = /^github:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:#(.+))?$/i.exec(source);
  if (short !== null) {
    const owner = short[1] ?? "";
    const repo = short[2] ?? "";
    const ref = short[3];
    return `https://github.com/${owner}/${repo}/archive/${ref === undefined || ref === "" ? "HEAD" : encodeURIComponent(ref)}.zip`;
  }
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    throw new Error("enter a GitHub repository URL or an archive URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("only http and https addresses can be imported");
  }
  return parsed.toString();
}

async function downloadArchive(url: string): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: "follow", headers: { "user-agent": "MaoTa" } });
  } catch (error) {
    throw new Error(`could not reach ${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new Error(`download failed with HTTP ${String(response.status)}`);
  const length = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > 64 * 1024 * 1024) {
    throw new Error("the archive is larger than 64 MB");
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > 64 * 1024 * 1024) throw new Error("the archive is larger than 64 MB");
  return data;
}

function readBundleDir(dir: string): { dir: string; name: string; patch: string } {
  const manifestPath = join(dir, "package.json");
  if (!existsSync(manifestPath)) throw new Error(`${dir} has no package.json`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  } catch (error) {
    throw new Error(`${dir}: cannot read package.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed)) throw new Error(`${dir}: package.json is not an object`);
  const name = typeof parsed["name"] === "string" ? parsed["name"].trim() : "";
  if (name === "") throw new Error(`${dir}: package.json needs a name`);
  const maota = isRecord(parsed["maota"]) ? parsed["maota"] : {};
  const bundle = isRecord(maota["bundle"]) ? maota["bundle"] : {};
  const patch = typeof bundle["patch"] === "string" ? bundle["patch"] : "";
  if (patch === "") {
    throw new Error(`${dir}: package.json declares no maota.bundle.patch, so it is not a plugin bundle`);
  }
  return { dir, name, patch };
}

function findBundleRoot(dir: string, depth = 0): string | null {
  try {
    readBundleDir(dir);
    return dir;
  } catch {
    // keep looking below
  }
  if (depth >= 4) return null;
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const children = entries
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && entry.name !== ".git")
    .sort((left, right) => left.name.localeCompare(right.name));
  for (const child of children) {
    const found = findBundleRoot(join(dir, child.name), depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function extractToTemp(buffer: Buffer): { temp: string; root: string } {
  const temp = mkdtempSync(join(tmpdir(), "maota-plugin-"));
  try {
    extractArchive(buffer, temp);
    const root = findBundleRoot(temp);
    if (root === null) {
      throw new Error("the archive does not contain a plugin bundle (a directory with package.json maota.bundle.patch)");
    }
    return { temp, root };
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

function installedDirOf(profileDir: string, name: string): string {
  if (name.includes("..") || name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name)) {
    throw new Error(`${JSON.stringify(name)} is not a valid bundle package name`);
  }
  return join(profileDir, "node_modules", ...name.split("/"));
}

async function installDirectoryBundle(loc: ProfileLocation, source: string): Promise<string> {
  const bundle = readBundleDir(source);
  await ensureProfile(resolve(loc.dir, "..", ".."), loc.name, loc.installAnchor);
  const target = installedDirOf(loc.dir, bundle.name);
  if (resolve(bundle.dir).toLowerCase() !== resolve(target).toLowerCase()) {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    cpSync(bundle.dir, target, {
      recursive: true,
      filter: (path) => {
        const name = basename(path);
        return name !== "node_modules" && name !== ".git";
      },
    });
  }
  const manifest = readProfileManifest(loc.dir);
  const dependencies = { ...(manifest.dependencies ?? {}), [bundle.name]: `file:./node_modules/${bundle.name}` };
  const bundles = manifest.maota?.profile?.bundles ?? [];
  const nextBundles = bundles.includes(bundle.name) ? bundles : [...bundles, bundle.name];
  writeProfileManifest(loc.dir, {
    ...manifest,
    dependencies,
    maota: { ...manifest.maota, profile: { ...manifest.maota?.profile, bundles: nextBundles } },
  });
  await ensureProfile(resolve(loc.dir, "..", ".."), loc.name, loc.installAnchor);
  return bundle.name;
}

/// Installs a bundle downloaded from a GitHub repository or an archive URL.
export async function importPlugin(source: string): Promise<{ ok: true; source: string }> {
  const loc = locateProfile();
  if (loc === null) throw new Error("the running profile could not be located");
  const url = normalizeNetworkSource(source);
  const buffer = await downloadArchive(url);
  const { temp, root } = extractToTemp(buffer);
  try {
    await installDirectoryBundle(loc, root);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { ok: true, source: url };
}

/// Installs a bundle from a local folder, or a local zip/tar.gz archive, or an
/// archive uploaded through the page.
export async function importLocalPlugin(input: {
  path?: string;
  filename?: string;
  data?: string;
}): Promise<{ ok: true; source: string }> {
  const loc = locateProfile();
  if (loc === null) throw new Error("the running profile could not be located");
  const encoded = typeof input.data === "string" ? input.data.trim() : "";
  if (encoded !== "") {
    const buffer = Buffer.from(encoded, "base64");
    if (buffer.length === 0) throw new Error("the uploaded archive is empty");
    if (buffer.length > 64 * 1024 * 1024) throw new Error("the archive is larger than 64 MB");
    const { temp, root } = extractToTemp(buffer);
    try {
      await installDirectoryBundle(loc, root);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
    return { ok: true, source: typeof input.filename === "string" ? input.filename : "upload" };
  }
  const rawPath = typeof input.path === "string" ? input.path.trim() : "";
  if (rawPath === "") throw new Error("choose a local plugin folder or archive");
  const path = resolve(rawPath);
  if (!existsSync(path)) throw new Error(`${rawPath} does not exist`);
  if (statSync(path).isDirectory()) {
    await installDirectoryBundle(loc, path);
    return { ok: true, source: path };
  }
  const buffer = readFileSync(path);
  if (buffer.length > 64 * 1024 * 1024) throw new Error("the archive is larger than 64 MB");
  const { temp, root } = extractToTemp(buffer);
  try {
    await installDirectoryBundle(loc, root);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { ok: true, source: path };
}

function collectZipEntries(root: string, prefix = ""): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const walk = (dir: string, relative: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const path = join(dir, entry.name);
      const name = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path, name);
      } else if (entry.isFile()) {
        entries.push({ name: prefix === "" ? name : `${prefix}/${name}`, data: readFileSync(path) });
      }
    }
  };
  walk(root, "");
  return entries;
}

function bundleZipName(value: string): string {
  return value.replace(/^@/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
}

/// Packs a non-built-in plugin's bundle, or a standalone bundle around a shipped
/// plugin, so it can be moved to another profile and installed there.
export async function exportPlugin(id: string): Promise<{ filename: string; data: string }> {
  const loc = locateProfile();
  if (loc === null) throw new Error("the running profile could not be located");
  const rows = await resolvedRows(loc);
  const row = rows.find((candidate) => candidate.id === id);
  if (row === undefined) throw new Error(`unknown plugin: ${id}`);
  let entries: ZipEntry[];
  let filename: string;
  if (!SHIPPED_BUNDLES.includes(row.bundle)) {
    const bundleDir = join(loc.dir, "node_modules", ...row.bundle.split("/"));
    if (!existsSync(bundleDir)) throw new Error(`the bundle ${row.bundle} is not installed in this profile`);
    const manifest = manifestOf(bundleDir);
    entries = collectZipEntries(bundleDir);
    filename = `${bundleZipName(row.bundle)}-${manifest.version === "" ? "0.0.0" : manifest.version}.zip`;
  } else {
    const pluginDir = packageDirOf(row.name, row.root);
    if (pluginDir === null) throw new Error(`the package ${row.name} could not be found`);
    const manifest = manifestOf(pluginDir);
    const raw = JSON.parse(readFileSync(join(pluginDir, "package.json"), "utf8")) as Record<string, unknown>;
    const rawDeps = isRecord(raw["dependencies"]) ? { ...raw["dependencies"] } : {};
    const remaining = Object.fromEntries(
      Object.entries(rawDeps).filter(([key]) => key !== "@maota/plugin-kit"),
    );
    const pluginPackage: Record<string, unknown> = { ...raw };
    if (Object.keys(remaining).length === 0) delete pluginPackage["dependencies"];
    else pluginPackage["dependencies"] = remaining;
    pluginPackage["peerDependencies"] = { ...(isRecord(raw["peerDependencies"]) ? raw["peerDependencies"] : {}), "@maota/plugin-kit": "^0.1.0" };
    delete pluginPackage["publishConfig"];
    entries = [
      { name: "plugin/package.json", data: Buffer.from(`${JSON.stringify(pluginPackage, null, 2)}\n`, "utf8") },
      ...collectZipEntries(pluginDir, "plugin").filter((entry) => entry.name !== "plugin/package.json"),
    ];
    const bundleName = `${row.id}-bundle`;
    const bundleManifest = {
      name: bundleName,
      version: manifest.version === "" ? "0.1.0" : manifest.version,
      private: true,
      type: "module",
      maota: { bundle: { patch: "patch.toml", protocol: 3 } },
      dependencies: { [row.name]: "link:./plugin" },
      peerDependencies: { "@maota/plugin-kit": "^0.1.0" },
    };
    const patch = `[[patch]]\ninsert = [\n  { id = ${JSON.stringify(row.id)}, name = ${JSON.stringify(row.name)} },\n]\n`;
    entries.unshift(
      { name: "package.json", data: Buffer.from(`${JSON.stringify(bundleManifest, null, 2)}\n`, "utf8") },
      { name: "patch.toml", data: Buffer.from(patch, "utf8") },
    );
    filename = `${bundleZipName(bundleName)}-${manifest.version === "" ? "0.1.0" : manifest.version}.zip`;
  }
  const archive = createZip(entries);
  return { filename, data: archive.toString("base64") };
}
