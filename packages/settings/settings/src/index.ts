#!/usr/bin/env node
import { CallError, isPluginEntry, runPlugin, type Definition } from "@maota/plugin-kit";

import {
  emptySettings,
  readLocale,
  readMaxSteps,
  readSettingsFile,
  readSettingsFileAt,
  readSwitch,
  readTheme,
  readTracePhrases,
  readTraceProgress,
  readTraceStats,
  readTraceStatsTokens,
  readTraceVerbosity,
  requireRevision,
  SETTINGS_FIELDS,
  storeSettings,
  writeSettingsFile,
  type SettingsStore,
  type SettingsView,
} from "./store.ts";

let settings: SettingsStore = storeSettings({});

function patchOf(current: SettingsView, raw: unknown): SettingsView {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new CallError(-32602, "settings.update patch must be an object");
  }
  const patch = raw as Record<string, unknown>;
  for (const key of Object.keys(patch)) {
    if (!(SETTINGS_FIELDS as readonly string[]).includes(key)) throw new CallError(-32602, `unknown settings field: ${key}`);
  }
  const next: SettingsView = {
    revision: current.revision,
    locale: "locale" in patch ? readLocale(patch.locale, current.locale) : current.locale,
    theme: "theme" in patch ? readTheme(patch.theme, current.theme) : current.theme,
    max_steps: "max_steps" in patch ? readMaxSteps(patch.max_steps, current.max_steps) : current.max_steps,
    trace_progress: "trace_progress" in patch ? readTraceProgress(patch.trace_progress, current.trace_progress) : current.trace_progress,
    trace_verbosity: "trace_verbosity" in patch ? readTraceVerbosity(patch.trace_verbosity, current.trace_verbosity) : current.trace_verbosity,
    trace_collapse_completed: "trace_collapse_completed" in patch
      ? readSwitch(patch.trace_collapse_completed, current.trace_collapse_completed, "trace_collapse_completed")
      : current.trace_collapse_completed,
    trace_auto_expand_failures: "trace_auto_expand_failures" in patch
      ? readSwitch(patch.trace_auto_expand_failures, current.trace_auto_expand_failures, "trace_auto_expand_failures")
      : current.trace_auto_expand_failures,
    trace_terminal_simple: "trace_terminal_simple" in patch
      ? readSwitch(patch.trace_terminal_simple, current.trace_terminal_simple, "trace_terminal_simple")
      : current.trace_terminal_simple,
    trace_stats: "trace_stats" in patch ? readTraceStats(patch.trace_stats, current.trace_stats) : current.trace_stats,
    trace_stats_tokens: "trace_stats_tokens" in patch
      ? readTraceStatsTokens(patch.trace_stats_tokens, current.trace_stats_tokens)
      : current.trace_stats_tokens,
    trace_phrases: "trace_phrases" in patch ? readTracePhrases(patch.trace_phrases, current.trace_phrases) : current.trace_phrases,
  };
  const comparable = (value: SettingsView): string => JSON.stringify(SETTINGS_FIELDS.map((field) => value[field]));
  if (comparable(next) === comparable(current)) return current;
  return { ...next, revision: current.revision + 1 };
}

function selfCheck(): string[] {
  const problems: string[] = [];
  const empty = emptySettings();
  if (empty.locale !== null || empty.theme !== null || empty.revision !== 0) problems.push("empty settings are wrong");
  if (empty.trace_progress !== null || empty.trace_phrases !== null) problems.push("empty settings should leave trace fields unset");
  if (readLocale(undefined, null) !== null) problems.push("an absent locale should stay absent");
  if (readLocale("zh-CN", null) !== "zh-CN") problems.push("a locale was not kept");
  if (readLocale("system", null) !== "system") problems.push("system locale was not kept");
  if (readTheme("dark", null) !== "dark") problems.push("a theme was not kept");
  if (readMaxSteps(50, null) !== 50) problems.push("a step limit was not kept");
  if (readMaxSteps(null, null) !== null) problems.push("an absent step limit should stay absent");
  try {
    readMaxSteps(0, null);
    problems.push("a zero step limit was accepted");
  } catch {
  }
  if (readTraceProgress("off", null) !== "off") problems.push("a trace progress mode was not kept");
  if (readTraceVerbosity("conversation", null) !== "conversation") problems.push("a trace verbosity was not kept");
  if (readTraceStats("progress", null) !== "progress") problems.push("a trace stats mode was not kept");
  if (readTraceStats("title", null) !== "title") problems.push("a trace title stats mode was not kept");
  if (readTraceStatsTokens("speed", null) !== "speed") problems.push("a trace stats tokens mode was not kept");
  if (readSwitch(true, null, "flag") !== true) problems.push("a trace flag was not kept");
  const phrases = readTracePhrases({ mode: "replace", phrases: [" one ", "", "two"] }, null);
  if (phrases?.mode !== "replace" || phrases.phrases.join(",") !== "one,two") problems.push("trace phrases were read wrong");
  try {
    readLocale("not a locale", null);
    problems.push("a malformed locale was accepted");
  } catch {
  }
  try {
    readTraceProgress("loud", null);
    problems.push("a malformed trace progress mode was accepted");
  } catch {
  }
  try {
    readTracePhrases({ mode: "append", phrases: [1] }, null);
    problems.push("malformed trace phrases were accepted");
  } catch {
  }
  const value = readSettingsFile({ revision: 2, locale: "en", theme: "light" });
  if (value.revision !== 2 || value.locale !== "en" || value.theme !== "light") problems.push("a settings document was read wrong");
  if (value.trace_progress !== null) problems.push("an absent trace option should stay absent");
  const applied = patchOf(empty, { locale: "zh-CN" });
  if (applied.locale !== "zh-CN" || applied.revision !== 1) problems.push("a settings patch was not applied");
  const traced = patchOf(empty, { trace_verbosity: "compact", trace_collapse_completed: false });
  if (traced.trace_verbosity !== "compact" || traced.trace_collapse_completed !== false) problems.push("a trace settings patch was not applied");
  if (patchOf(applied, { locale: "zh-CN" }).revision !== applied.revision) problems.push("an unchanged patch should not bump the revision");
  return problems;
}

export const definition: Definition = {
  provides: ["settings"],
  injects: [],
  registrations: [],
  hostCalls: [],
  configKeys: ["file"],

  setup(wiring) {
    settings = storeSettings(wiring.config);
  },

  methods: {
    get() {
      return readSettingsFileAt(settings);
    },

    async update(params, ctx) {
      const current = readSettingsFileAt(settings);
      requireRevision(current, params?.expected_revision);
      const next = patchOf(current, params?.patch ?? {});
      if (next.revision === current.revision) return current;
      writeSettingsFile(settings, next);
      await ctx.channel.publish("settings.changed", next);
      return next;
    },
  },

  selfCheck,
};

if (isPluginEntry(import.meta.url)) runPlugin(definition);
