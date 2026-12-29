import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { entryOf } from "./packages.ts";

export interface PluginCheckInject {
  capability: string;
  optional?: boolean;
}

export interface PluginCheckReport {
  provides?: string[];
  injects?: PluginCheckInject[];
  registrations?: Array<{ service: string; capability: string }>;
  host_calls?: string[];
  problems?: string[];
}

export interface CheckRowInput {
  id: string;
  name: string;
  entry: string;
  root?: string;
  entryError?: string;
}

export interface CheckedRow {
  id: string;
  name: string;
  entry: string;
  status: number | null;
  report: PluginCheckReport;
  detail: string;
  problems: string[];
}

export interface CheckRowsResult {
  rows: CheckedRow[];
  ok: boolean;
}

export interface CheckRowsOptions {
  installAnchor: string;
  cwd?: string;
}

function kitPreloadUrl(installAnchor: string): string {
  const kitEntry = entryOf("@maota/plugin-kit", installAnchor);
  const kitUrl = pathToFileURL(kitEntry).href;
  const source = [
    'import { registerHooks } from "node:module";',
    `const target = ${JSON.stringify(kitUrl)};`,
    "if (typeof registerHooks !== \"function\") {",
    "  throw new Error(\"this Node runtime has no module.registerHooks; cannot resolve @maota/plugin-kit for a user plugin\");",
    "}",
    "registerHooks({ resolve(specifier, context, nextResolve) {",
    "  if (specifier === \"@maota/plugin-kit\") return { url: target, shortCircuit: true };",
    "  return nextResolve(specifier, context);",
    "} });",
  ].join("\n");
  return `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`;
}

function parseReport(stdout: string): PluginCheckReport {
  const line = stdout.trim().split("\n").at(-1) ?? "";
  try {
    const parsed = JSON.parse(line) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as PluginCheckReport;
    }
  } catch {
    // not a JSON report
  }
  return {};
}

export function checkRows(rows: readonly CheckRowInput[], options: CheckRowsOptions): CheckRowsResult {
  const preload = kitPreloadUrl(options.installAnchor);
  const checked: CheckedRow[] = rows.map((row) => {
    if (row.entry === "") {
      const detail = row.entryError ?? `the entry of ${row.name} does not resolve`;
      return {
        id: row.id,
        name: row.name,
        entry: "",
        status: 1,
        report: {},
        detail,
        problems: [`${row.name} has no resolvable entry: ${detail}`],
      };
    }
    const run = spawnSync(process.execPath, [`--import=${preload}`, row.entry, "--check"], {
      encoding: "utf8",
      cwd: options.cwd ?? options.installAnchor,
      env: process.env,
    });
    const report = parseReport(run.stdout ?? "");
    const tail = (run.stderr ?? "").trim().split("\n").slice(-6).join("\n     ");
    const line = (run.stdout ?? "").trim().split("\n").at(-1) ?? "";
    return {
      id: row.id,
      name: row.name,
      entry: row.entry,
      status: run.status,
      report,
      detail: (tail || line).slice(0, 400),
      problems: [...(report.problems ?? [])],
    };
  });

  const offered = new Map<string, string>();
  for (const row of checked) {
    for (const capability of row.report.provides ?? []) {
      const owner = offered.get(capability);
      if (owner === undefined) {
        offered.set(capability, row.id);
      } else {
        row.problems.push(`provides \`${capability}\`, which \`${owner}\` already provides`);
      }
    }
  }
  for (const row of checked) {
    for (const item of row.report.injects ?? []) {
      if (item.optional !== true && !offered.has(item.capability)) {
        row.problems.push(`injects \`${item.capability}\`, which no plugin in this set provides`);
      }
    }
    for (const item of row.report.registrations ?? []) {
      if (!offered.has(item.service)) {
        row.problems.push(`registers with \`${item.service}\`, which no plugin in this set provides`);
      }
    }
    if (row.status !== 0) {
      row.problems.push(row.detail === "" ? `exit ${String(row.status)}` : `exit ${String(row.status)}: ${row.detail}`);
    }
  }
  return { rows: checked, ok: checked.every((row) => row.problems.length === 0) };
}
