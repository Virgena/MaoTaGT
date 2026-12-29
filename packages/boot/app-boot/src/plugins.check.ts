import { join } from "node:path";

import {
  PROFILE_TEMPLATES,
  checkRows,
  entryOf,
  repoRoot,
  resolveBundleRows,
  type BundlePluginRow,
} from "./index.ts";

const packageRoot = join(import.meta.dirname, "..");
const seen = new Map<string, BundlePluginRow>();
const warnings: string[] = [];
for (const template of Object.values(PROFILE_TEMPLATES)) {
  const resolved = await resolveBundleRows(template.bundles, packageRoot, packageRoot);
  warnings.push(...resolved.warnings);
  for (const row of resolved.rows) {
    if (!seen.has(row.name)) seen.set(row.name, row);
  }
}
for (const warning of warnings) console.log(`WARN ${warning}`);
const rows = [...seen.values()].sort((left, right) => left.name.localeCompare(right.name));

const inputs = rows.map((row) => ({
  id: row.id,
  name: row.name,
  root: row.root,
  entry: entryOf(row.name, row.root),
}));
const result = checkRows(inputs, { installAnchor: packageRoot, cwd: repoRoot });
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
process.exit(failed === 0 ? 0 : 1);
