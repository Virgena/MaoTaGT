/// What the plugin page reads and edits on the profile: each resolved row with
/// the metadata its package carries, its effective config, and a writer that
/// updates only `[plugins.<id>.config]` in the user layer so comments and the
/// managed dev block stay intact. The kernel watches that file and reconciles
/// the changed plugin in place.

import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import {
  bundlesOfProfile,
  entryOf,
  layerConfig,
  maotaHome,
  readProfileLock,
  repoRoot,
  resolveBundleRows,
  SHIPPED_BUNDLES,
} from "@maota/app-boot";
import { parse } from "smol-toml";

import type { PluginConfigFieldView, PluginInfoView } from "./protocol.ts";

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
