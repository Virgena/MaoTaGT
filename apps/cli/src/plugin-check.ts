import { existsSync } from "node:fs";

import {
  bundlesOfProfile,
  checkRows,
  entryOf,
  ensureProfile,
  resolveBundleRows,
  resolveDirectoryRows,
  type BundlePluginRow,
  type CheckRowInput,
} from "@maota/app-boot";

import {
  describeProfile,
  localPathOf,
  profileContext,
  type PluginCommand,
} from "./plugin-profile.ts";

function inputsOf(rows: readonly BundlePluginRow[]): CheckRowInput[] {
  const inputs: CheckRowInput[] = [];
  for (const row of rows) {
    if (row.disabled === true) continue;
    try {
      inputs.push({ id: row.id, name: row.name, root: row.root, entry: entryOf(row.name, row.root) });
    } catch (error) {
      inputs.push({
        id: row.id,
        name: row.name,
        root: row.root,
        entry: "",
        entryError: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return inputs;
}

export async function runPluginCheck(command: PluginCommand): Promise<number> {
  if (command.args.length > 1) {
    console.error(`maota plugin check: takes at most one bundle directory, got extra ${command.args[1]}`);
    return 2;
  }
  let context;
  try {
    context = profileContext(command);
  } catch (error) {
    console.error(`maota plugin check: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  let rows: BundlePluginRow[];
  let warnings: string[];
  if (command.args.length === 1) {
    const target = localPathOf(command.args[0]!, command.cwd);
    if (target === undefined || !existsSync(target)) {
      console.error(`maota plugin check: ${command.args[0]} is not a bundle directory`);
      return 2;
    }
    try {
      const resolved = await resolveDirectoryRows(target, context.installAnchor);
      rows = resolved.rows;
      warnings = resolved.warnings;
      if (existsSync(`${context.dir}/package.json`)) {
        const profile = await resolveBundleRows(
          bundlesOfProfile(context.dir, context.profile),
          context.installAnchor,
          context.dir,
        );
        const targetIds = new Set(rows.map((row) => row.id));
        rows = [...profile.rows.filter((row) => !targetIds.has(row.id)), ...rows];
        warnings = [...profile.warnings, ...warnings];
      }
    } catch (error) {
      console.error(`maota plugin check: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  } else {
    console.log(describeProfile(context));
    try {
      await ensureProfile(context.home, context.profile, context.installAnchor);
      const resolved = await resolveBundleRows(
        bundlesOfProfile(context.dir, context.profile),
        context.installAnchor,
        context.dir,
      );
      rows = resolved.rows;
      warnings = resolved.warnings;
    } catch (error) {
      console.error(`maota plugin check: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }
  for (const warning of warnings) console.log(`WARN ${warning}`);
  const inputs = inputsOf(rows);
  const result = checkRows(inputs, { installAnchor: context.installAnchor, cwd: context.cwd });
  let failed = 0;
  for (const row of result.rows) {
    if (row.problems.length > 0) {
      failed += 1;
      console.log(`FAIL ${row.id}`);
      for (const problem of row.problems) console.log(`     ${problem}`);
      continue;
    }
    console.log(`ok   ${row.id.padEnd(26)} ${(row.report.provides ?? []).join(" ")}`);
  }
  console.log(`${result.rows.length} plugins checked, ${failed} failed`);
  return failed === 0 && result.ok ? 0 : 1;
}
