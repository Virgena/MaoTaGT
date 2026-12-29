import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  bundlesOfProfile,
  checkRows,
  choosePluginProfile,
  entryOf,
  layerConfig,
  maotaHome,
  profileDir,
  profileLockStatus,
  profileOverrides,
  resolveBundleRows,
  type BundlePluginRow,
  type CheckRowInput,
  type ProfileOverride,
} from "@maota/app-boot";

export interface DoctorCommand {
  profile?: string | undefined;
  json: boolean;
  check: boolean;
  cwd: string;
  installAnchor: string;
}

interface DoctorRow {
  id: string;
  name: string;
  bundle: string;
  root: string;
  disabled: boolean;
  overriddenBy?: string;
  officialFallback: boolean;
  entry: string | null;
  entryError?: string;
}

interface DoctorCheck {
  id: string;
  name: string;
  entry: string;
  provides: string[];
  problems: string[];
}

interface DoctorReport {
  ok: boolean;
  profile: string;
  profileDir: string;
  config: string | null;
  bundles: string[];
  rows: DoctorRow[];
  warnings: string[];
  hmr: { id: string | null; disabled: boolean | null; roots: string[] };
  lock: { path: string; active: boolean; pid?: number; started_at?: string };
  checks: DoctorCheck[] | null;
  problems: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item !== "")
    : [];
}

export async function runDoctorCommand(command: DoctorCommand): Promise<number> {
  const home = maotaHome();
  const profile = choosePluginProfile(command.profile);
  let dir: string;
  try {
    dir = profileDir(home, profile);
  } catch (error) {
    console.error(`maota doctor: ${messageOf(error)}`);
    return 2;
  }
  const profileManifest = join(dir, "package.json");
  const profilePresent = existsSync(profileManifest);
  const localConfig = join(dir, "blmoadll.local.toml");
  const generatedConfig = join(dir, "blmoadll.toml");
  const config = existsSync(localConfig) ? localConfig : existsSync(generatedConfig) ? generatedConfig : null;

  const problems: string[] = [];
  const warnings: string[] = [];
  let rows: BundlePluginRow[] = [];
  let official: BundlePluginRow[] = [];
  let bundles: string[] = [];
  if (!profilePresent) {
    problems.push(`profile ${profile} has no package.json at ${profileManifest}; start MaoTa once to create it`);
  } else {
    bundles = [...bundlesOfProfile(dir, profile)];
    const resolved = await resolveBundleRows(bundles, command.installAnchor, dir);
    rows = resolved.rows;
    official = resolved.official ?? [];
    warnings.push(...resolved.warnings);
    problems.push(...resolved.warnings);
  }

  const overrides: Map<string, ProfileOverride> = config === null ? new Map() : profileOverrides(config);
  const layered = config === null ? {} : layerConfig(config);
  const layeredPlugins = isRecord(layered["plugins"]) ? layered["plugins"] : undefined;
  const officialIds = new Set(official.map((row) => row.id));
  const doctorRows: DoctorRow[] = rows.map((row) => {
    const override = overrides.get(row.id);
    const disabled = override?.disabled ?? row.disabled === true;
    let entry: string | null = null;
    let entryError: string | undefined;
    try {
      entry = entryOf(row.name, row.root);
    } catch (error) {
      entryError = messageOf(error);
      if (!disabled) problems.push(`row ${row.id} (${row.name}): ${entryError}`);
    }
    return {
      id: row.id,
      name: row.name,
      bundle: row.bundle,
      root: row.root,
      disabled,
      ...(row.overriddenBy === undefined ? {} : { overriddenBy: row.overriddenBy }),
      officialFallback: row.overriddenBy !== undefined && officialIds.has(row.id),
      entry,
      ...(entryError === undefined ? {} : { entryError }),
    };
  });

  const hmrRow = rows.find((row) => row.name === "@maota/hmr");
  const hmrId = hmrRow?.id ?? (layeredPlugins !== undefined && isRecord(layeredPlugins["hmr"]) ? "hmr" : null);
  let hmrDisabled: boolean | null = hmrRow === undefined ? null : hmrRow.disabled === true;
  let hmrRoots: string[] = [];
  if (hmrId !== null && layeredPlugins !== undefined) {
    const row = layeredPlugins[hmrId];
    if (isRecord(row)) {
      if (typeof row["disabled"] === "boolean") hmrDisabled = row["disabled"];
      const cfg = row["config"];
      if (isRecord(cfg)) hmrRoots = stringsOf(cfg["roots"]);
    }
  }

  const lockStatus = profileLockStatus(dir);
  const lock: DoctorReport["lock"] = {
    path: lockStatus.path,
    active: lockStatus.active,
    ...(lockStatus.lock === null ? {} : { pid: lockStatus.lock.pid, started_at: lockStatus.lock.started_at }),
  };
  if (lockStatus.active && lockStatus.lock !== null) {
    problems.push(`profile ${profile} is already served by pid ${lockStatus.lock.pid} (lock ${lockStatus.path})`);
  }

  let checks: DoctorCheck[] | null = null;
  if (command.check && profilePresent) {
    const inputs: CheckRowInput[] = [];
    for (const row of doctorRows) {
      if (row.disabled) continue;
      inputs.push({
        id: row.id,
        name: row.name,
        root: row.root,
        entry: row.entry ?? "",
        ...(row.entryError === undefined ? {} : { entryError: row.entryError }),
      });
    }
    const result = checkRows(inputs, { installAnchor: command.installAnchor, cwd: command.cwd });
    checks = result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      entry: row.entry,
      provides: row.report.provides ?? [],
      problems: row.problems,
    }));
    for (const row of checks) {
      for (const problem of row.problems) {
        if (!problem.startsWith(`${row.name} has no resolvable entry`)) {
          problems.push(`row ${row.id}: ${problem}`);
        }
      }
    }
  }

  const report: DoctorReport = {
    ok: problems.length === 0,
    profile,
    profileDir: dir,
    config,
    bundles,
    rows: doctorRows,
    warnings,
    hmr: { id: hmrId, disabled: hmrDisabled, roots: hmrRoots },
    lock,
    checks,
    problems,
  };

  if (command.json) {
    process.stdout.write(`${JSON.stringify(report, undefined, 2)}\n`);
  } else {
    console.log(`profile: ${profile} (${dir})`);
    console.log(`config: ${config ?? "(none)"}`);
    console.log(`bundles: ${bundles.join(", ") || "(none)"}`);
    if (doctorRows.length === 0) console.log("rows: (none)");
    else {
      console.log("rows:");
      for (const row of doctorRows) {
        const tags = [row.disabled ? "disabled" : "enabled"];
        if (row.overriddenBy !== undefined) tags.push(`overridden by ${row.overriddenBy}`);
        if (row.officialFallback) tags.push("official fallback available");
        console.log(`  ${row.id.padEnd(24)} ${row.name.padEnd(32)} ${tags.join(", ")}`);
      }
    }
    console.log(
      `hmr: id=${hmrId ?? "(none)"} disabled=${String(hmrDisabled)} roots=[${hmrRoots.join(", ")}]`,
    );
    console.log(`lock: ${lock.active ? `active pid=${String(lock.pid)} since ${String(lock.started_at)}` : "free"} (${lock.path})`);
    if (checks === null) {
      console.log(`checks: ${command.check ? "(profile missing)" : "skipped (--no-check)"}`);
    } else {
      let failed = 0;
      for (const row of checks) {
        if (row.problems.length > 0) {
          failed += 1;
          console.log(`FAIL ${row.id}`);
          for (const problem of row.problems) console.log(`     ${problem}`);
        } else {
          console.log(`ok   ${row.id.padEnd(26)} ${row.provides.join(" ")}`);
        }
      }
      console.log(`${checks.length} plugins checked, ${failed} failed`);
    }
    for (const warning of warnings) console.log(`WARN ${warning}`);
    if (problems.length > 0) {
      console.log(`problems (${problems.length}):`);
      for (const problem of problems) console.log(`  - ${problem}`);
    }
    console.log(`doctor: ${report.ok ? "ok" : `${problems.length} problem(s)`}`);
  }
  return report.ok ? 0 : 1;
}
