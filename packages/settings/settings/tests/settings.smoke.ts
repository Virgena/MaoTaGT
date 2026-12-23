import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Call, Channel } from "@maota/plugin-kit";

import { definition } from "../src/index.ts";
import { SETTINGS_FAILURE } from "../src/store.ts";

const home = mkdtempSync(join(tmpdir(), "maota-settings-smoke-"));
const file = join(home, "settings.json");
const published: Array<[string, unknown]> = [];
const channel = {
  async publish(topic: string, payload: unknown) {
    published.push([topic, payload]);
  },
} as unknown as Channel;
const call = {
  channel,
  config: {},
  capabilities: {},
  capability: "settings",
  method: "get",
  caller: "test",
  signal: new AbortController().signal,
  stream: undefined,
} as unknown as Call;

try {
  definition.setup?.({ channel, config: { file }, capabilities: {} } as never);
  const empty = {
    revision: 0,
    locale: null,
    theme: null,
    max_steps: null,
    trace_progress: null,
    trace_verbosity: null,
    trace_collapse_completed: null,
    trace_auto_expand_failures: null,
    trace_terminal_simple: null,
    trace_stats: null,
    trace_stats_tokens: null,
    trace_phrases: null,
  };
  assert.deepEqual(definition.methods.get?.({}, call), empty);
  const first = await definition.methods.update?.({ patch: { locale: "zh-CN", theme: "dark", max_steps: 30 }, expected_revision: 0 }, call);
  assert.deepEqual(first, { ...empty, revision: 1, locale: "zh-CN", theme: "dark", max_steps: 30 });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { schema_version: 1, ...first });
  assert.deepEqual(published[0], ["settings.changed", first]);
  const traced = await definition.methods.update?.({
    patch: {
      trace_progress: "drawMonochrome",
      trace_verbosity: "conversation",
      trace_collapse_completed: false,
      trace_auto_expand_failures: false,
      trace_terminal_simple: false,
      trace_stats: "title",
      trace_stats_tokens: "speed",
      trace_phrases: { mode: "replace", phrases: ["  Puzzling  ", "", "Cooking"] },
    },
    expected_revision: 1,
  }, call);
  assert.deepEqual(traced, {
    ...empty,
    revision: 2,
    locale: "zh-CN",
    theme: "dark",
    max_steps: 30,
    trace_progress: "drawMonochrome",
    trace_verbosity: "conversation",
    trace_collapse_completed: false,
    trace_auto_expand_failures: false,
    trace_terminal_simple: false,
    trace_stats: "title",
    trace_stats_tokens: "speed",
    trace_phrases: { mode: "replace", phrases: ["Puzzling", "Cooking"] },
  });
  assert.deepEqual(published[1], ["settings.changed", traced]);
  await assert.rejects(
    Promise.resolve(definition.methods.update?.({ patch: { theme: "light" }, expected_revision: 1 }, call)),
    (error: unknown) => (error as { code?: number }).code === SETTINGS_FAILURE.conflict,
  );
  await assert.rejects(Promise.resolve(definition.methods.update?.({ patch: { locale: "bad locale" } }, call)), /locale/);
  await assert.rejects(Promise.resolve(definition.methods.update?.({ patch: { max_steps: 0 } }, call)), /max_steps/);
  await assert.rejects(Promise.resolve(definition.methods.update?.({ patch: { trace_progress: "loud" } }, call)), /trace_progress/);
  await assert.rejects(Promise.resolve(definition.methods.update?.({ patch: { trace_stats_tokens: "fast" } }, call)), /trace_stats_tokens/);
  await assert.rejects(Promise.resolve(definition.methods.update?.({ patch: { trace_collapse_completed: "yes" } }, call)), /trace_collapse_completed/);
  await assert.rejects(Promise.resolve(definition.methods.update?.({ patch: { trace_phrases: { mode: "append", phrases: [1] } } }, call)), /trace_phrases/);
} finally {
  rmSync(home, { recursive: true, force: true });
}

const entry = join(import.meta.dirname, "..", "src", "index.ts");
const run = spawnSync(process.execPath, [entry, "--check"], { encoding: "utf8" });
const report = JSON.parse((run.stdout ?? "").trim().split("\n").at(-1) ?? "{}") as { ok?: boolean };
assert.equal(run.status, 0, run.stderr);
assert.equal(report.ok, true);

console.log("settings ok: defaults, updates, conflicts, atomic storage and entry report");
