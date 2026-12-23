import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { CallError } from "@maota/plugin-kit";

export const SETTINGS_FAILURE = {
  conflict: -32060,
} as const;

export const THEMES = ["system", "dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

export const TRACE_PROGRESS = ["draw", "drawMonochrome", "drawMonochromeNoIcon", "off"] as const;
export type TraceProgress = (typeof TRACE_PROGRESS)[number];

export const TRACE_VERBOSITY = ["verbose", "compact", "conversation"] as const;
export type TraceVerbosity = (typeof TRACE_VERBOSITY)[number];

export const TRACE_STATS = ["off", "title", "progress", "progressWithMessage"] as const;
export type TraceStats = (typeof TRACE_STATS)[number];

export const TRACE_STATS_TOKENS = ["count", "speed"] as const;
export type TraceStatsTokens = (typeof TRACE_STATS_TOKENS)[number];

export const TRACE_PHRASE_MODES = ["append", "replace"] as const;
export type TracePhraseMode = (typeof TRACE_PHRASE_MODES)[number];

export interface TracePhrases {
  mode: TracePhraseMode;
  phrases: string[];
}

const LOCALE_ID = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const OWNER_ONLY = 0o600;

export interface SettingsView {
  revision: number;
  locale: string | null;
  theme: Theme | null;
  max_steps: number | null;
  trace_progress: TraceProgress | null;
  trace_verbosity: TraceVerbosity | null;
  trace_collapse_completed: boolean | null;
  trace_auto_expand_failures: boolean | null;
  trace_terminal_simple: boolean | null;
  trace_stats: TraceStats | null;
  trace_stats_tokens: TraceStatsTokens | null;
  trace_phrases: TracePhrases | null;
}

export const SETTINGS_FIELDS = [
  "locale",
  "theme",
  "max_steps",
  "trace_progress",
  "trace_verbosity",
  "trace_collapse_completed",
  "trace_auto_expand_failures",
  "trace_terminal_simple",
  "trace_stats",
  "trace_stats_tokens",
  "trace_phrases",
] as const;

export type SettingsField = (typeof SETTINGS_FIELDS)[number];

interface SettingsFile extends SettingsView {
  schema_version: 1;
}

export interface SettingsStore {
  file: string;
}

export function storeSettings(config: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): SettingsStore {
  const home = env.MAOTA_HOME?.trim() || join(homedir(), ".maota");
  return {
    file: typeof config.file === "string" && config.file.trim() !== "" ? resolve(config.file) : join(home, "settings.json"),
  };
}

export function emptySettings(): SettingsView {
  return {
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
}

function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

export function readLocale(value: unknown, fallback: string | null): string | null {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string") throw new CallError(-32602, "locale must be a string or null");
  if (value === "system") return value;
  if (!LOCALE_ID.test(value)) throw new CallError(-32602, `locale must be system or a BCP 47-style id, got ${JSON.stringify(value)}`);
  return value;
}

export function readTheme(value: unknown, fallback: Theme | null): Theme | null {
  if (value === null || value === undefined) return fallback;
  if (!isTheme(value)) throw new CallError(-32602, `theme must be one of ${THEMES.join(", ")} or null`);
  return value;
}

function readChoice<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T | null,
  name: string,
): T | null {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new CallError(-32602, `${name} must be one of ${allowed.join(", ")} or null`);
  }
  return value as T;
}

export function readMaxSteps(value: unknown, fallback: number | null): number | null {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new CallError(-32602, "max_steps must be a positive integer or null");
  }
  return value;
}

export function readTraceProgress(value: unknown, fallback: TraceProgress | null): TraceProgress | null {
  return readChoice(value, TRACE_PROGRESS, fallback, "trace_progress");
}

export function readTraceVerbosity(value: unknown, fallback: TraceVerbosity | null): TraceVerbosity | null {
  return readChoice(value, TRACE_VERBOSITY, fallback, "trace_verbosity");
}

export function readTraceStats(value: unknown, fallback: TraceStats | null): TraceStats | null {
  return readChoice(value, TRACE_STATS, fallback, "trace_stats");
}

export function readTraceStatsTokens(value: unknown, fallback: TraceStatsTokens | null): TraceStatsTokens | null {
  return readChoice(value, TRACE_STATS_TOKENS, fallback, "trace_stats_tokens");
}

export function readSwitch(value: unknown, fallback: boolean | null, name: string): boolean | null {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "boolean") throw new CallError(-32602, `${name} must be a boolean or null`);
  return value;
}

export function readTracePhrases(value: unknown, fallback: TracePhrases | null): TracePhrases | null {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new CallError(-32602, "trace_phrases must be an object or null");
  }
  const raw = value as Record<string, unknown>;
  const mode = readChoice(raw.mode, TRACE_PHRASE_MODES, null, "trace_phrases.mode");
  if (mode === null) throw new CallError(-32602, `trace_phrases.mode must be one of ${TRACE_PHRASE_MODES.join(", ")}`);
  if (!Array.isArray(raw.phrases) || raw.phrases.some((phrase) => typeof phrase !== "string")) {
    throw new CallError(-32602, "trace_phrases.phrases must be an array of strings");
  }
  const phrases = (raw.phrases as string[]).map((phrase) => phrase.trim()).filter((phrase) => phrase !== "");
  return { mode, phrases };
}

export function readSettingsFile(value: unknown): SettingsView {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new CallError(-32603, "settings.json is not an object");
  }
  const raw = value as Record<string, unknown>;
  const revision = raw.revision;
  if (!Number.isInteger(revision) || Number(revision) < 0) {
    throw new CallError(-32603, "settings.json has no valid revision");
  }
  return {
    revision: Number(revision),
    locale: readLocale(raw.locale, null),
    theme: readTheme(raw.theme, null),
    max_steps: readMaxSteps(raw.max_steps, null),
    trace_progress: readTraceProgress(raw.trace_progress, null),
    trace_verbosity: readTraceVerbosity(raw.trace_verbosity, null),
    trace_collapse_completed: readSwitch(raw.trace_collapse_completed, null, "trace_collapse_completed"),
    trace_auto_expand_failures: readSwitch(raw.trace_auto_expand_failures, null, "trace_auto_expand_failures"),
    trace_terminal_simple: readSwitch(raw.trace_terminal_simple, null, "trace_terminal_simple"),
    trace_stats: readTraceStats(raw.trace_stats, null),
    trace_stats_tokens: readTraceStatsTokens(raw.trace_stats_tokens, null),
    trace_phrases: readTracePhrases(raw.trace_phrases, null),
  };
}

export function readSettingsFileAt(store: SettingsStore): SettingsView {
  if (!existsSync(store.file)) return emptySettings();
  try {
    return readSettingsFile(JSON.parse(readFileSync(store.file, "utf8")) as unknown);
  } catch (error) {
    if (error instanceof CallError) throw error;
    throw new CallError(-32603, `settings.json could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function writeSettingsFile(store: SettingsStore, value: SettingsView): void {
  const file: SettingsFile = { schema_version: 1, ...value };
  mkdirSync(dirname(store.file), { recursive: true });
  const temp = `${store.file}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(temp, `${JSON.stringify(file, null, 2)}\n`, { encoding: "utf8", mode: OWNER_ONLY });
    renameSync(temp, store.file);
    chmodSync(store.file, OWNER_ONLY);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function requireRevision(value: SettingsView, expected: unknown): void {
  if (expected === undefined || expected === null) return;
  if (!Number.isInteger(expected) || expected !== value.revision) {
    throw new CallError(SETTINGS_FAILURE.conflict, "settings changed in another editor; reload before saving", {
      expected: value.revision,
      got: expected,
    });
  }
}
