import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  bundlesOfProfile,
  entryOf,
  resolveBundleRows,
  resolveDirectoryRows,
} from "@maota/app-boot";
import { parse } from "smol-toml";

import {
  describeProfile,
  installLocalBundle,
  localPathOf,
  type PluginCommand,
  profileContext,
} from "./plugin-profile.ts";

const BEGIN = "# >>> maota plugin dev (managed block, do not edit)";
const END = "# <<< maota plugin dev";
const USER_LAYER = "blmoadll.local.toml";

function stripManaged(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let inside = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === BEGIN) {
      inside = true;
      continue;
    }
    if (inside && trimmed === END) {
      inside = false;
      continue;
    }
    if (!inside) out.push(line);
  }
  return out.join("\n");
}

function parseTable(text: string): Record<string, unknown> {
  const parsed = parse(text);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hmrRowOf(plugins: Record<string, unknown> | undefined, id: string): Record<string, unknown> | undefined {
  if (plugins === undefined) return undefined;
  const row = plugins[id];
  return isRecord(row) ? row : undefined;
}

function rootsOf(row: Record<string, unknown> | undefined): string[] {
  if (row === undefined) return [];
  const config = row["config"];
  if (!isRecord(config)) return [];
  const roots = config["roots"];
  if (!Array.isArray(roots)) return [];
  return roots.filter((item): item is string => typeof item === "string" && item !== "");
}

function tomlString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function tableKey(id: string): string {
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : tomlString(id);
}

export async function runPluginDev(command: PluginCommand): Promise<number> {
  const stop = command.args.includes("--stop");
  const positional = command.args.filter((arg) => arg !== "--stop");
  if (positional.length > 1) {
    console.error(`maota plugin dev: takes one bundle directory, got extra ${positional[1]}`);
    return 2;
  }
  let context;
  try {
    context = profileContext(command);
  } catch (error) {
    console.error(`maota plugin dev: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  console.log(describeProfile(context));

  const userLayer = join(context.dir, USER_LAYER);
  let existing = existsSync(userLayer) ? readFileSync(userLayer, "utf8") : "";
  const managed = existing.includes(BEGIN);
  const previousText = stripManaged(existing);
  let previousTable: Record<string, unknown>;
  try {
    previousTable = parseTable(previousText === "" ? "" : previousText);
  } catch (error) {
    console.error(`maota plugin dev: cannot parse ${userLayer}: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  const previousPlugins = isRecord(previousTable["plugins"]) ? previousTable["plugins"] : undefined;

  if (stop) {
    if (!managed) {
      console.log(`no managed dev block in ${userLayer}`);
      return 0;
    }
    const next = previousText.trimEnd() === "" ? "" : `${previousText.trimEnd()}\n`;
    try {
      parse(next);
    } catch (error) {
      console.error(`maota plugin dev: refusing to write invalid TOML: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    writeFileSync(userLayer, next);
    console.log(`removed the managed dev block from ${userLayer}`);
    return 0;
  }

  const argument = positional[0];
  if (argument === undefined || argument === "") {
    console.error("maota plugin dev: needs a bundle directory (or --stop)");
    return 2;
  }
  const target = localPathOf(argument, command.cwd);
  if (target === undefined || !existsSync(target)) {
    console.error(`maota plugin dev: ${argument} is not a bundle directory`);
    return 1;
  }
  let bundle;
  try {
    bundle = await installLocalBundle(context, target);
  } catch (error) {
    console.error(`maota plugin dev: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  console.log(`installed ${bundle.name} -> ${bundle.dir}`);

  const resolved = await resolveBundleRows(bundlesOfProfile(context.dir, context.profile), context.installAnchor, context.dir);
  const hmrRow = resolved.rows.find((row) => row.name === "@maota/hmr");
  if (hmrRow === undefined) {
    console.error("maota plugin dev: the selected profile has no @maota/hmr row");
    return 1;
  }
  const hmrId = hmrRow.id;
  if (hmrRowOf(previousPlugins, hmrId) !== undefined) {
    console.error(
      `maota plugin dev: ${userLayer} already configures [plugins.${hmrId}] by hand; add the plugin directory to its config.roots yourself`,
    );
    return 1;
  }

  let localRows;
  try {
    localRows = await resolveDirectoryRows(bundle.dir, context.installAnchor);
  } catch (error) {
    console.error(`maota plugin dev: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (localRows.warnings.length > 0) {
    for (const warning of localRows.warnings) console.error(`maota plugin dev: skipped ${warning}`);
  }
  const entryDirs: string[] = [];
  for (const row of localRows.rows) {
    try {
      const dir = dirname(entryOf(row.name, row.root));
      if (!entryDirs.includes(dir)) entryDirs.push(dir);
    } catch (error) {
      console.error(`maota plugin dev: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }
  if (entryDirs.length === 0) {
    console.error(`maota plugin dev: ${bundle.name} inserts no plugin rows`);
    return 1;
  }

  const fullTable = existing === "" ? {} : parseTable(existing);
  const fullPlugins = isRecord(fullTable["plugins"]) ? fullTable["plugins"] : undefined;
  const roots = [...rootsOf(hmrRowOf(fullPlugins, hmrId))];
  for (const dir of entryDirs) {
    if (!roots.includes(dir)) roots.push(dir);
  }
  const key = tableKey(hmrId);
  const block = [
    `[plugins.${key}]`,
    "disabled = false",
    "",
    `[plugins.${key}.config]`,
    `roots = [${roots.map(tomlString).join(", ")}]`,
  ].join("\n");

  const base = existing === "" ? 'extends = ["blmoadll.toml"]\n' : `${previousText.trimEnd()}\n`;
  const next = `${base}\n${BEGIN}\n${block}\n${END}\n`;
  try {
    const parsed = parseTable(next);
    const hmr = isRecord(parsed["plugins"]) ? parsed["plugins"] : undefined;
    if (hmrRowOf(hmr, hmrId) === undefined) throw new Error("hmr override did not parse");
  } catch (error) {
    console.error(`maota plugin dev: refusing to write invalid TOML: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  writeFileSync(userLayer, next);
  console.log(`watching ${entryDirs.join(", ")}`);
  console.log(`wrote the managed dev block to ${userLayer}`);
  console.log("edits to the installed plugin reload in a running app; restart the app once if hmr was not running before");
  return 0;
}
