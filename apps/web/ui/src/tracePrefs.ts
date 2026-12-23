import type { SettingsView } from "./lib/rpc.ts";

export type TraceProgress = NonNullable<SettingsView["trace_progress"]>;
export type TraceVerbosity = NonNullable<SettingsView["trace_verbosity"]>;
export type TraceStats = NonNullable<SettingsView["trace_stats"]>;
export type TraceStatsTokens = NonNullable<SettingsView["trace_stats_tokens"]>;
export type TracePhrases = NonNullable<SettingsView["trace_phrases"]>;

export interface TracePrefs {
  progress: TraceProgress;
  verbosity: TraceVerbosity;
  collapseCompleted: boolean;
  autoExpandFailures: boolean;
  terminalSimple: boolean;
  stats: TraceStats;
  statsTokens: TraceStatsTokens;
  phrases: TracePhrases;
}

export interface TracePatch {
  trace_progress?: TraceProgress;
  trace_verbosity?: TraceVerbosity;
  trace_collapse_completed?: boolean;
  trace_auto_expand_failures?: boolean;
  trace_terminal_simple?: boolean;
  trace_stats?: TraceStats;
  trace_stats_tokens?: TraceStatsTokens;
  trace_phrases?: TracePhrases;
}

export const DEFAULT_TRACE: TracePrefs = {
  progress: "draw",
  verbosity: "compact",
  collapseCompleted: true,
  autoExpandFailures: true,
  terminalSimple: true,
  stats: "progressWithMessage",
  statsTokens: "count",
  phrases: { mode: "append", phrases: [] },
};

export function tracePrefs(settings: SettingsView): TracePrefs {
  return {
    progress: settings.trace_progress ?? DEFAULT_TRACE.progress,
    verbosity: settings.trace_verbosity ?? DEFAULT_TRACE.verbosity,
    collapseCompleted: settings.trace_collapse_completed ?? DEFAULT_TRACE.collapseCompleted,
    autoExpandFailures: settings.trace_auto_expand_failures ?? DEFAULT_TRACE.autoExpandFailures,
    terminalSimple: settings.trace_terminal_simple ?? DEFAULT_TRACE.terminalSimple,
    stats: settings.trace_stats ?? DEFAULT_TRACE.stats,
    statsTokens: settings.trace_stats_tokens ?? DEFAULT_TRACE.statsTokens,
    phrases: settings.trace_phrases ?? DEFAULT_TRACE.phrases,
  };
}
