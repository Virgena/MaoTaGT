import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { LANGS, useLang, useT } from "../lib/i18n.ts";
import { maoValue, useMaoEvents } from "../lib/maoEvents.ts";
import { buildConfigFields } from "../lib/pluginFields.ts";
import { isPluginConfigurable, pluginCopy } from "../lib/pluginCatalog.ts";
import { call, type AppInfo, type PluginInfoView, type ThemePreference } from "../lib/rpc.ts";
import { DEFAULT_TRACE, type TracePatch, type TracePrefs, type TracePhrases, type TraceProgress, type TraceStats, type TraceStatsTokens, type TraceVerbosity } from "../tracePrefs.ts";
import { AboutSettings } from "./AboutSettings.tsx";
import { ModelsSettings } from "./ModelsSettings.tsx";
import { PluginConfigPanel } from "./PluginConfigPanel.tsx";
import { Popover } from "./Popover.tsx";
import { Select } from "./Select.tsx";

function parsePhrases(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

interface NavItem {
  id: string;
  label: string;
  note?: string;
}

interface Row extends NavItem {
  name: string;
  control?: ReactNode;
  block?: { id: string; heading: string };
  modified?: boolean;
  onReset?: () => void;
}

const DEFAULT_MAX_STEPS = 50;

interface Section {
  id: string;
  group: string;
  label: string;
  rows: Row[];
  nav: NavItem[];
  search?: NavItem[];
  leaf?: boolean;
}

interface Jump {
  section: string;
  target: string;
}

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

interface DialogRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DIALOG_MARGIN = 8;
const MIN_DIALOG_WIDTH = 560;
const MIN_DIALOG_HEIGHT = 400;

function clampDialogRect(next: DialogRect): DialogRect {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const maxWidth = Math.max(280, viewportWidth - DIALOG_MARGIN * 2);
  const maxHeight = Math.max(240, viewportHeight - DIALOG_MARGIN * 2);
  const minWidth = Math.min(MIN_DIALOG_WIDTH, maxWidth);
  const minHeight = Math.min(MIN_DIALOG_HEIGHT, maxHeight);
  const width = Math.min(Math.max(next.width, minWidth), maxWidth);
  const height = Math.min(Math.max(next.height, minHeight), maxHeight);
  const x = Math.min(Math.max(next.x, DIALOG_MARGIN), Math.max(DIALOG_MARGIN, viewportWidth - width - DIALOG_MARGIN));
  const y = Math.min(Math.max(next.y, DIALOG_MARGIN), Math.max(DIALOG_MARGIN, viewportHeight - height - DIALOG_MARGIN));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function MaxStepsInput({
  value,
  onCommit,
}: {
  value: number | null;
  onCommit: (steps: number | null) => void;
}) {
  const t = useT();
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => {
    setText(value === null ? "" : String(value));
  }, [value]);
  const commit = (): void => {
    const trimmed = text.trim();
    if (trimmed === "") {
      onCommit(null);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isInteger(parsed) && parsed > 0) onCommit(parsed);
    else setText(value === null ? "" : String(value));
  };
  return (
    <input
      type="number"
      min={1}
      step={1}
      className="settings-number"
      value={text}
      placeholder="50"
      aria-label={t("maxSteps")}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

export function SettingsView({
  open,
  requestedSection,
  info,
  theme,
  locale,
  localeSetting,
  trace,
  maxSteps,
  onTheme,
  onLanguage,
  onTrace,
  onMaxSteps,
  onModels,
  onSectionHandled,
  onClose,
}: {
  open: boolean;
  requestedSection?: string | null;
  info: AppInfo | null;
  theme: string;
  locale: string;
  localeSetting?: string | null;
  trace: TracePrefs;
  maxSteps: number | null;
  onTheme: (theme: ThemePreference) => void;
  onLanguage: (locale: string) => void;
  onTrace: (patch: TracePatch) => void;
  onMaxSteps: (steps: number | null) => void;
  onModels: (models: NonNullable<AppInfo["models"]>) => void;
  onSectionHandled?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const dialog = useRef<HTMLDivElement | null>(null);
  const pane = useRef<HTMLDivElement | null>(null);
  const [section, setSection] = useState("general");
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<string | null>("language");
  const [jump, setJump] = useState<Jump | null>(null);
  const [modelEditing, setModelEditing] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ general: true });
  const [phraseText, setPhraseText] = useState("");
  const [pluginMeta, setPluginMeta] = useState<PluginInfoView[]>([]);
  const [pluginMetaState, setPluginMetaState] = useState<"loading" | "ready" | "error">("loading");
  const [rect, setRectState] = useState<DialogRect | null>(null);
  const rectRef = useRef<DialogRect | null>(null);
  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const themeRef = useRef<HTMLElement>(null);
  const collapseRef = useRef<HTMLElement>(null);
  const failuresRef = useRef<HTMLElement>(null);
  const terminalRef = useRef<HTMLElement>(null);
  useMaoEvents(themeRef, { "mt-change": (event) => onTheme(maoValue(event) as ThemePreference) });
  useMaoEvents(collapseRef, {
    "mt-change": (event) => onTrace({ trace_collapse_completed: Boolean((event.detail as { checked?: boolean }).checked) }),
  });
  useMaoEvents(failuresRef, {
    "mt-change": (event) => onTrace({ trace_auto_expand_failures: Boolean((event.detail as { checked?: boolean }).checked) }),
  });
  useMaoEvents(terminalRef, {
    "mt-change": (event) => onTrace({ trace_terminal_simple: Boolean((event.detail as { checked?: boolean }).checked) }),
  });
  useEffect(() => {
    setPhraseText(trace.phrases.phrases.join("\n"));
  }, [trace.phrases]);

  const loadPluginMeta = useCallback(async (): Promise<void> => {
    try {
      const reply = await call<{ plugins?: PluginInfoView[] }>("plugins.list");
      setPluginMeta(reply.plugins ?? []);
      setPluginMetaState("ready");
    } catch {
      setPluginMetaState("error");
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadPluginMeta();
  }, [info, loadPluginMeta, open]);

  const configurablePlugins = pluginMeta.filter(
    (plugin) => !plugin.disabled && isPluginConfigurable(plugin.id, plugin.config),
  );
  const pluginSections: Section[] = configurablePlugins.map((plugin) => {
    const label = pluginCopy(plugin.id, lang)?.name ?? plugin.id;
    const fields = buildConfigFields(plugin.id, plugin, t);
    return {
      id: `plugin-${plugin.id}`,
      group: t("plugins"),
      label,
      rows: [],
      nav: [],
      search: fields.map((field) => ({ id: field.key, label: field.label })),
      leaf: true,
    };
  });

  const sections: Section[] = [
    {
      id: "general",
      group: t("personal"),
      label: t("general"),
      rows: [
        {
          id: "language",
          name: t("language"),
          label: t("language"),
          note: t("languageNote"),
          modified: localeSetting !== undefined && localeSetting !== null && localeSetting !== "system",
          onReset: () => onLanguage("system"),
          control: (
            <Select
              ariaLabel={t("language")}
              value={locale}
              options={[{ value: "system", label: t("followSystem") }, ...LANGS]}
              onChange={onLanguage}
            />
          ),
        },
      ],
      nav: [
        { id: "language", label: t("language"), note: t("languageNote") },
      ],
    },
    {
      id: "appearance",
      group: t("personal"),
      label: t("personalization"),
      rows: [
        {
          id: "appearance",
          name: t("lightDark"),
          label: t("lightDark"),
          block: { id: "appearance-block", heading: t("appearance") },
          modified: theme !== "system",
          onReset: () => onTheme("system"),
          control: (
            <mao-segmented ref={themeRef} label={t("lightDark")} value={theme}>
              {[
                { value: "system", label: t("themeSystem") },
                { value: "dark", label: t("themeDark") },
                { value: "light", label: t("themeLight") },
              ].map((option) => (
                <mao-segment key={option.value} value={option.value}>{option.label}</mao-segment>
              ))}
            </mao-segmented>
          ),
        },
        {
          id: "progress",
          name: t("traceProgress"),
          label: t("traceProgress"),
          note: t("traceProgressNote"),
          block: { id: "display-block", heading: t("traceDisplay") },
          modified: trace.progress !== DEFAULT_TRACE.progress,
          onReset: () => onTrace({ trace_progress: DEFAULT_TRACE.progress }),
          control: (
            <Select
              ariaLabel={t("traceProgress")}
              value={trace.progress}
              options={[
                { value: "draw", label: t("traceProgressDraw") },
                { value: "drawMonochrome", label: t("traceProgressMono") },
                { value: "drawMonochromeNoIcon", label: t("traceProgressMonoNoIcon") },
                { value: "off", label: t("traceProgressOff") },
              ]}
              onChange={(value) => onTrace({ trace_progress: value as TraceProgress })}
            />
          ),
        },
        {
          id: "verbosity",
          name: t("traceVerbosity"),
          label: t("traceVerbosity"),
          note: t("traceVerbosityNote"),
          modified: trace.verbosity !== DEFAULT_TRACE.verbosity,
          onReset: () => onTrace({ trace_verbosity: DEFAULT_TRACE.verbosity }),
          control: (
            <Select
              ariaLabel={t("traceVerbosity")}
              value={trace.verbosity}
              disabled={trace.progress === "off"}
              options={[
                { value: "verbose", label: t("traceVerbosityVerbose") },
                { value: "compact", label: t("traceVerbosityCompact") },
                { value: "conversation", label: t("traceVerbosityConversation") },
              ]}
              onChange={(value) => onTrace({ trace_verbosity: value as TraceVerbosity })}
            />
          ),
        },
        {
          id: "stats",
          name: t("traceStats"),
          label: t("traceStats"),
          note: t("traceStatsNote"),
          modified: trace.stats !== DEFAULT_TRACE.stats,
          onReset: () => onTrace({ trace_stats: DEFAULT_TRACE.stats }),
          control: (
            <Select
              ariaLabel={t("traceStats")}
              value={trace.stats}
              options={[
                { value: "off", label: t("traceStatsOff") },
                { value: "title", label: t("traceStatsTitle") },
                { value: "progress", label: t("traceStatsProgress") },
                { value: "progressWithMessage", label: t("traceStatsProgressWithMessage") },
              ]}
              onChange={(value) => onTrace({ trace_stats: value as TraceStats })}
            />
          ),
        },
        {
          id: "statsTokens",
          name: t("traceStatsTokens"),
          label: t("traceStatsTokens"),
          note: t("traceStatsTokensNote"),
          modified: trace.statsTokens !== DEFAULT_TRACE.statsTokens,
          onReset: () => onTrace({ trace_stats_tokens: DEFAULT_TRACE.statsTokens }),
          control: (
            <Select
              ariaLabel={t("traceStatsTokens")}
              value={trace.statsTokens}
              disabled={trace.stats === "off"}
              options={[
                { value: "count", label: t("traceStatsTokensCount") },
                { value: "speed", label: t("traceStatsTokensSpeed") },
              ]}
              onChange={(value) => onTrace({ trace_stats_tokens: value as TraceStatsTokens })}
            />
          ),
        },
        {
          id: "collapse",
          name: t("traceCollapseCompleted"),
          label: t("traceCollapseCompleted"),
          note: t("traceCollapseCompletedNote"),
          modified: trace.collapseCompleted !== DEFAULT_TRACE.collapseCompleted,
          onReset: () => onTrace({ trace_collapse_completed: DEFAULT_TRACE.collapseCompleted }),
          control: (
            <mao-switch
              ref={collapseRef}
              checked={trace.collapseCompleted}
              aria-label={t("traceCollapseCompleted")}
            />
          ),
        },
        {
          id: "failures",
          name: t("traceAutoExpandFailures"),
          label: t("traceAutoExpandFailures"),
          note: t("traceAutoExpandFailuresNote"),
          modified: trace.autoExpandFailures !== DEFAULT_TRACE.autoExpandFailures,
          onReset: () => onTrace({ trace_auto_expand_failures: DEFAULT_TRACE.autoExpandFailures }),
          control: (
            <mao-switch
              ref={failuresRef}
              checked={trace.autoExpandFailures}
              aria-label={t("traceAutoExpandFailures")}
            />
          ),
        },
        {
          id: "terminal",
          name: t("traceTerminalSimple"),
          label: t("traceTerminalSimple"),
          note: t("traceTerminalSimpleNote"),
          modified: trace.terminalSimple !== DEFAULT_TRACE.terminalSimple,
          onReset: () => onTrace({ trace_terminal_simple: DEFAULT_TRACE.terminalSimple }),
          control: (
            <mao-switch
              ref={terminalRef}
              checked={trace.terminalSimple}
              aria-label={t("traceTerminalSimple")}
            />
          ),
        },
        {
          id: "phrases",
          name: t("tracePhrases"),
          label: t("tracePhrases"),
          note: t("tracePhrasesNote"),
          modified:
            trace.phrases.mode !== DEFAULT_TRACE.phrases.mode ||
            trace.phrases.phrases.length !== DEFAULT_TRACE.phrases.phrases.length,
          onReset: () => {
            setPhraseText(DEFAULT_TRACE.phrases.phrases.join("\n"));
            onTrace({ trace_phrases: { mode: DEFAULT_TRACE.phrases.mode, phrases: [...DEFAULT_TRACE.phrases.phrases] } });
          },
          control: (
            <div className="settings-phrases">
              <Select
                className="settings-phrases-mode"
                ariaLabel={t("tracePhrases")}
                value={trace.phrases.mode}
                options={[
                  { value: "append", label: t("tracePhrasesAppend") },
                  { value: "replace", label: t("tracePhrasesReplace") },
                ]}
                onChange={(value) => onTrace({
                  trace_phrases: { mode: value as TracePhrases["mode"], phrases: parsePhrases(phraseText) },
                })}
              />
              <textarea
                className="settings-phrases-text"
                rows={2}
                value={phraseText}
                placeholder={t("tracePhrasesPlaceholder")}
                aria-label={t("tracePhrases")}
                onChange={(event) => setPhraseText(event.target.value)}
                onBlur={() => {
                  const next = parsePhrases(phraseText);
                  const previous = trace.phrases.phrases;
                  if (next.length === previous.length && next.every((line, index) => line === previous[index])) return;
                  onTrace({ trace_phrases: { mode: trace.phrases.mode, phrases: next } });
                }}
              />
            </div>
          ),
        },
      ],
      nav: [
        { id: "appearance-block", label: t("appearance") },
        { id: "display-block", label: t("traceDisplay") },
      ],
      search: [
        { id: "appearance", label: t("lightDark") },
        { id: "progress", label: t("traceProgress"), note: t("traceProgressNote") },
        { id: "verbosity", label: t("traceVerbosity"), note: t("traceVerbosityNote") },
        { id: "stats", label: t("traceStats"), note: t("traceStatsNote") },
        { id: "statsTokens", label: t("traceStatsTokens"), note: t("traceStatsTokensNote") },
        { id: "collapse", label: t("traceCollapseCompleted"), note: t("traceCollapseCompletedNote") },
        { id: "failures", label: t("traceAutoExpandFailures"), note: t("traceAutoExpandFailuresNote") },
        { id: "terminal", label: t("traceTerminalSimple"), note: t("traceTerminalSimpleNote") },
        { id: "phrases", label: t("tracePhrases"), note: t("tracePhrasesNote") },
      ],
    },
    {
      id: "conversation",
      group: t("personal"),
      label: t("conversation"),
      rows: [
        {
          id: "maxSteps",
          name: t("maxSteps"),
          label: t("maxSteps"),
          note: t("maxStepsNote"),
          modified: maxSteps !== null && maxSteps !== DEFAULT_MAX_STEPS,
          onReset: () => onMaxSteps(DEFAULT_MAX_STEPS),
          control: <MaxStepsInput value={maxSteps} onCommit={onMaxSteps} />,
        },
      ],
      nav: [
        { id: "maxSteps", label: t("maxSteps"), note: t("maxStepsNote") },
      ],
    },
    {
      id: "models",
      group: t("personal"),
      label: t("models"),
      rows: [],
      nav: [
        { id: "providers", label: t("providers") },
        { id: "models", label: t("model") },
      ],
    },
    ...pluginSections,
    {
      id: "about",
      group: t("system"),
      label: t("about"),
      rows: [],
      nav: [
        { id: "version", label: t("currentVersion") },
        { id: "updates", label: t("versionUpdates") },
      ],
    },
  ];

  const needle = query.trim().toLowerCase();
  const hunting = needle !== "";
  const hits = sections
    .map((item) => {
      const entries = item.search ?? item.nav;
      const matching = entries.filter((entry) =>
        `${entry.label} ${entry.note ?? ""}`.toLowerCase().includes(needle));
      const sectionMatches = `${item.label} ${item.group}`.toLowerCase().includes(needle);
      return {
        section: item,
        rows: matching.length > 0 ? matching : sectionMatches ? entries : [],
      };
    })
    .filter((hit) => hit.rows.length > 0);
  const shown = sections.find((item) => item.id === section) ?? sections[0]!;
  const groups = [...new Set(sections.map((item) => item.group))];
  const blocks: Array<{ id?: string; heading?: string; rows: Row[] }> = [];
  for (const row of shown.rows) {
    if (blocks.length === 0 || row.block !== undefined) {
      blocks.push(row.block === undefined ? { rows: [] } : { id: row.block.id, heading: row.block.heading, rows: [] });
    }
    blocks[blocks.length - 1]!.rows.push(row);
  }

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => dialog.current?.focus({ preventScroll: true }));
    return () => {
      window.cancelAnimationFrame(frame);
      window.requestAnimationFrame(() => {
        if (previous !== null && previous.isConnected) previous.focus();
      });
    };
  }, [open]);

  useEffect(() => {
    if (!open || jump === null || jump.section !== section) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`settings-${jump.section}-${jump.target}`)?.scrollIntoView({ block: "nearest" });
      setJump(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [jump, open, section]);

  const go = (id: string, nextTarget?: string): void => {
    setSection(id);
    setTarget(nextTarget ?? null);
    setExpanded((current) => ({ ...current, [id]: true }));
    setQuery("");
    if (nextTarget === undefined) {
      setJump(null);
      window.requestAnimationFrame(() => pane.current?.scrollTo({ top: 0 }));
    } else {
      setJump({ section: id, target: nextTarget });
    }
  };

  const toggleSection = (id: string): void => {
    const active = id === section;
    setSection(id);
    setTarget(null);
    setJump(null);
    setExpanded((current) => ({ ...current, [id]: active ? !current[id] : true }));
    if (!active) {
      setQuery("");
      window.requestAnimationFrame(() => pane.current?.scrollTo({ top: 0 }));
    }
  };

  useEffect(() => {
    if (!open || requestedSection === null || requestedSection === undefined) return;
    setSection(requestedSection);
    setTarget(null);
    setQuery("");
    setExpanded((current) => ({ ...current, [requestedSection]: true }));
    onSectionHandled?.();
  }, [onSectionHandled, open, requestedSection]);

  useEffect(() => {
    if (open) return;
    rectRef.current = null;
    setRectState(null);
    setDragging(false);
    setResizing(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onViewportResize = (): void => {
      if (rectRef.current === null) return;
      const next = clampDialogRect(rectRef.current);
      rectRef.current = next;
      setRectState(next);
    };
    window.addEventListener("resize", onViewportResize);
    return () => window.removeEventListener("resize", onViewportResize);
  }, [open]);

  const setRect = (next: DialogRect | null): void => {
    rectRef.current = next;
    setRectState(next);
  };

  const currentBounds = (): DialogRect | null => {
    if (rectRef.current !== null) return rectRef.current;
    const node = dialog.current;
    if (node === null) return null;
    const box = node.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  };

  const startDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    const targetElement = event.target instanceof HTMLElement ? event.target : null;
    if (targetElement?.closest("button")) return;
    const start = currentBounds();
    if (start === null) return;
    event.preventDefault();
    const originX = event.clientX;
    const originY = event.clientY;
    setDragging(true);
    const move = (moveEvent: PointerEvent): void => {
      setRect(
        clampDialogRect({
          ...start,
          x: start.x + moveEvent.clientX - originX,
          y: start.y + moveEvent.clientY - originY,
        }),
      );
    };
    const finish = (): void => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const startResize = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    const start = currentBounds();
    if (start === null) return;
    event.preventDefault();
    event.stopPropagation();
    const originX = event.clientX;
    const originY = event.clientY;
    setResizing(true);
    const move = (moveEvent: PointerEvent): void => {
      setRect(
        clampDialogRect({
          ...start,
          width: start.width + moveEvent.clientX - originX,
          height: start.height + moveEvent.clientY - originY,
        }),
      );
    };
    const finish = (): void => {
      setResizing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const resetRect = (event: ReactMouseEvent<HTMLElement>): void => {
    const targetElement = event.target instanceof HTMLElement ? event.target : null;
    if (targetElement?.closest("button")) return;
    setRect(null);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      if (modelEditing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const active = document.activeElement;
    const nested = active instanceof Element ? active.closest(".model-editor-dialog") : null;
    const scope = nested instanceof HTMLElement ? nested : dialog.current;
    if (scope === null) return;
    const items = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) {
      event.preventDefault();
      scope.focus();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && (active === first || !scope.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !scope.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!open) return null;

  const dialogStyle: CSSProperties | undefined =
    rect === null
      ? undefined
      : {
          position: "fixed",
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
          maxWidth: "none",
          maxHeight: "none",
        };
  const shownPluginId = shown.id.startsWith("plugin-") ? shown.id.slice("plugin-".length) : null;
  const shownPlugin =
    shownPluginId === null ? undefined : pluginMeta.find((plugin) => plugin.id === shownPluginId);

  return createPortal(
    <div
      className="settings-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`settings-dialog${dragging ? " is-dragging" : ""}${resizing ? " is-resizing" : ""}`}
        style={dialogStyle}
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header
          className="settings-dialog-head"
          onPointerDown={startDrag}
          onDoubleClick={resetRect}
        >
          <span id="settings-dialog-title" className="settings-dialog-title">
            <span className="settings-drag-grip" aria-hidden="true">
              <mao-icon name="grip-horizontal" size={14} />
            </span>
            {t("settings")}
          </span>
          <button
            type="button"
            className="settings-close"
            title={t("close")}
            aria-label={t("close")}
            onClick={onClose}
          >
            <mao-icon name="x" size={16} />
          </button>
        </header>

        <div className="settings-body">
          <aside className="settings-rail">
          <div className="settings-search">
            <input
              value={query}
              placeholder={t("searchSettings")}
              aria-label={t("searchSettings")}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || query === "") return;
                event.stopPropagation();
                setQuery("");
              }}
            />
            {query === "" ? null : (
              <button
                type="button"
                className="settings-search-clear"
                title={t("clear")}
                aria-label={t("clear")}
                onClick={() => setQuery("")}
              >
                <mao-icon name="x" size={14} />
              </button>
            )}
          </div>

          {hunting ? (
            <div className="settings-hits">
              {hits.length === 0 ? <div className="settings-empty">{t("noMatch")}</div> : null}
              {hits.map((hit) => (
                <div key={hit.section.id}>
                  <button type="button" className="settings-hit-head" onClick={() => go(hit.section.id)}>
                    {hit.section.label}
                  </button>
                  {hit.rows.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className="settings-hit"
                      onClick={() => go(hit.section.id, row.id)}
                    >
                      {row.label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <nav className="settings-nav" aria-label={t("settings")}>
              {groups.map((group) => (
                <div key={group}>
                  <div className="settings-group">{group}</div>
                  {sections.filter((item) => item.group === group).map((item) => {
                    const isOpen = expanded[item.id] ?? false;
                    const isActive = item.id === section;
                    if (item.leaf === true) {
                      return (
                        <div key={item.id}>
                          <button
                            type="button"
                            className={`settings-nav-child settings-nav-leaf${isActive ? " is-on" : ""}`}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => go(item.id)}
                          >
                            {item.label}
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          className={`settings-nav-item${isActive ? " is-on" : ""}`}
                          aria-current={isActive ? "page" : undefined}
                          aria-expanded={isOpen}
                          onClick={() => toggleSection(item.id)}
                        >
                          <mao-icon
                            name={isOpen ? "chevron-down" : "chevron-right"}
                            size={14}
                            className="settings-chevron"
                          />
                          <span>{item.label}</span>
                        </button>
                        {isOpen ? (
                          <div className="settings-children">
                            {item.nav.map((row) => (
                              <button
                                key={row.id}
                                type="button"
                                className={`settings-nav-child${isActive && row.id === target ? " is-on" : ""}`}
                                onClick={() => go(item.id, row.id)}
                              >
                                {row.label}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ))}
            </nav>
          )}
          </aside>

          <div className="settings-pane" ref={pane}>
            <div className="settings-content">
              <section key={shown.id} className="settings-section" id={`settings-section-${shown.id}`}>
                {shownPluginId !== null ? (
                  <div className="settings-plugin-pane">
                    {shownPlugin?.disabled === true ? (
                      <mao-notice className="plugins-notice" tone="info">
                        {t("pluginDisabledConfigNote")}
                      </mao-notice>
                    ) : null}
                    <PluginConfigPanel
                      key={shownPluginId}
                      id={shownPluginId}
                      plugin={shownPlugin}
                      metaState={pluginMetaState}
                      idPrefix={`settings-${shown.id}-`}
                      onSaved={async () => {
                        await loadPluginMeta();
                      }}
                    />
                  </div>
                ) : shown.id === "models" ? (
                  <div id={`settings-models-${target ?? "models"}`}>
                    <ModelsSettings
                      key={target === "providers" ? "providers" : "models"}
                      catalog={info?.models ?? null}
                      view={target === "providers" ? "providers" : "models"}
                      onChanged={onModels}
                      onEditingChange={setModelEditing}
                      onOpenProviders={() => go("models", "providers")}
                    />
                  </div>
                ) : shown.id === "about" ? (
                  <AboutSettings info={info} />
                ) : (
                  blocks.map((block, index) => (
                    <div key={block.id ?? index} className="settings-block">
                      {block.heading === undefined ? null : (
                        <div
                          className="settings-block-head"
                          id={block.id === undefined ? undefined : `settings-${shown.id}-${block.id}`}
                        >
                          {block.heading}
                        </div>
                      )}
                      <div className="settings-card">
                        {block.rows.map((row) => {
                          const menuId = `${shown.id}:${row.id}`;
                          const hasReset = row.onReset !== undefined;
                          return (
                            <div
                              key={row.id}
                              className={`settings-item${hasReset ? " has-reset" : ""}${row.modified === true ? " is-modified" : ""}${rowMenu === menuId ? " is-menu-open" : ""}`}
                              id={`settings-${shown.id}-${row.id}`}
                              title={row.modified === true ? t("pluginConfigModifiedHint") : undefined}
                            >
                              {hasReset ? (
                                <div className="settings-item-main">
                                  <Popover
                                    className="plugin-config-gear settings-row-gear"
                                    title={t("pluginConfigMenu")}
                                    align="center"
                                    outside
                                    portalPlacement="below"
                                    open={rowMenu === menuId}
                                    onToggle={() => setRowMenu(rowMenu === menuId ? null : menuId)}
                                    onClose={() => setRowMenu(null)}
                                    label={<mao-icon name="settings" size={13} />}
                                  >
                                    <button
                                      type="button"
                                      className="option"
                                      disabled={row.modified !== true}
                                      onClick={() => {
                                        setRowMenu(null);
                                        row.onReset?.();
                                      }}
                                    >
                                      <span className="option-text">
                                        <span className="option-name">{t("pluginConfigReset")}</span>
                                      </span>
                                    </button>
                                  </Popover>
                                  <div className="settings-item-text">
                                    <div className="settings-item-name">{row.name}</div>
                                    {row.note === undefined ? null : <div className="settings-item-note">{row.note}</div>}
                                  </div>
                                </div>
                              ) : (
                                <div className="settings-item-text">
                                  <div className="settings-item-name">{row.name}</div>
                                  {row.note === undefined ? null : <div className="settings-item-note">{row.note}</div>}
                                </div>
                              )}
                              {row.control === undefined ? null : <div className="settings-item-control">{row.control}</div>}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </section>
            </div>
          </div>
        </div>
        <span
          className="settings-resize-handle"
          aria-hidden="true"
          onPointerDown={startResize}
          title={t("settingsResize")}
        >
          <mao-icon name="move-diagonal-2" size={12} />
        </span>
      </div>
    </div>,
    document.body,
  );
}
