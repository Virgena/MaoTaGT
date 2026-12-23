import { useEffect, useState, type ReactNode } from "react";

import type { MessageVars } from "@maota/i18n-protocol";

import {
  formatDuration,
  reasoningElapsed,
  toolElapsed,
  toolKind,
  toolStatus,
  toolTarget,
  type LiveSubagent,
  type LiveTool,
  type ToolKind,
} from "../execution.ts";
import { useT, type MessageKey } from "../lib/i18n.ts";
import type { Approval, SessionSummary } from "../lib/rpc.ts";
import { maskTextSecrets } from "../lib/secretMask.ts";
import type { TracePrefs } from "../tracePrefs.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { responseStatsText } from "./ResponseStats.tsx";
import { SubagentCard, SubagentLink } from "./SubagentCard.tsx";

type Translate = (key: MessageKey, vars?: MessageVars) => string;

const RUNNING_KEY: Record<ToolKind, MessageKey> = {
  read: "traceRunningRead",
  edit: "traceRunningEdit",
  write: "traceRunningWrite",
  search: "traceRunningSearch",
  skill: "traceRunningSkill",
  command: "traceRunningCommand",
  delegate: "traceRunningDelegate",
  other: "traceRunningTool",
};

const DONE_KEY: Record<ToolKind, MessageKey> = {
  read: "traceDoneRead",
  edit: "traceDoneEdit",
  write: "traceDoneWrite",
  search: "traceDoneSearch",
  skill: "traceDoneSkill",
  command: "traceDoneCommand",
  delegate: "traceDoneDelegate",
  other: "traceDoneTool",
};

type PhraseCategory = "thinking" | "tool" | "terminal";

function contentText(value: unknown): string {
  const text = typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2);
  return maskTextSecrets(text);
}

function toolLabel(t: Translate, tool: LiveTool, status: "running" | "done" | "failed"): string {
  const kind = toolKind(tool.tool);
  const action = t(status === "running" ? RUNNING_KEY[kind] : DONE_KEY[kind]);
  const target = maskTextSecrets(toolTarget(tool.tool, tool.args));
  return target === "" ? action : `${action} ${target}`;
}

function toolSummary(t: Translate, tools: LiveTool[]): string {
  const edits = new Set<string>();
  const reads = new Set<string>();
  let commands = 0;
  let searches = 0;
  let failed = 0;
  for (const tool of tools) {
    const status = toolStatus(tool);
    if (status === "running") continue;
    if (status === "failed") {
      failed++;
      continue;
    }
    const kind = toolKind(tool.tool);
    const target = toolTarget(tool.tool, tool.args);
    if (kind === "edit" || kind === "write") edits.add(target === "" ? tool.id : target);
    else if (kind === "read") reads.add(target === "" ? tool.id : target);
    else if (kind === "search") searches++;
    else if (kind === "command") commands++;
  }
  const parts: string[] = [];
  if (edits.size > 0) parts.push(t("traceSummaryEdits", { n: edits.size }));
  if (commands > 0) parts.push(t("traceSummaryCommands", { n: commands }));
  if (reads.size > 0) parts.push(t("traceSummaryReads", { n: reads.size }));
  if (searches > 0) parts.push(t("traceSummarySearches", { n: searches }));
  if (failed > 0) parts.push(t("traceSummaryFailed", { n: failed }));
  return parts.length === 0 ? t("traceSummaryEmpty") : parts.join(t("traceListSep"));
}

function phrasePool(t: Translate, category: PhraseCategory, phrases: TracePrefs["phrases"]): string[] {
  const base = category === "terminal"
    ? [t("phraseExecuting"), t("phraseRunning"), t("phraseProcessing")]
    : category === "tool"
      ? [t("phraseProcessing"), t("phrasePreparing"), t("phraseLoading"), t("phraseAnalyzing"), t("phraseEvaluating")]
      : [t("phraseReasoning"), t("phraseConsidering"), t("phraseAnalyzing"), t("phraseEvaluating"), t("phraseWorking")];
  if (phrases.phrases.length === 0) return base;
  return phrases.mode === "replace" ? [...phrases.phrases] : [...base, ...phrases.phrases];
}

function categoryOf(tool: LiveTool | null): PhraseCategory {
  if (tool === null) return "thinking";
  return toolKind(tool.tool) === "command" ? "terminal" : "tool";
}

function activePhrase(t: Translate, category: PhraseCategory, prefs: TracePrefs, elapsed: number): string {
  const pool = phrasePool(t, category, prefs.phrases);
  const period = prefs.stats === "progressWithMessage" ? 20_000 : 2_600;
  const index = Math.floor(Math.max(0, elapsed) / period);
  return pool[index % pool.length] ?? pool[0] ?? t("phraseWorking");
}

function QuillIcon() {
  return (
    <svg className="tf-quill-icon" viewBox="0 0 30 18" width="30" height="18" aria-hidden="true">
      <path
        className="tf-quill-wave"
        pathLength={1}
        d="M2 13.6 C3.4 10.4 5.6 10.4 7 13.6 C8.4 16.8 10.6 16.8 12 13.6 C13.4 10.4 15.6 10.4 17 13.6 C18.4 16.8 20.6 16.8 22 13.6"
      />
      <g className="tf-quill">
        <path
          className="tf-quill-plume"
          d="M23.4 9.8 C22.9 7.2 23.8 4.4 27.4 1.2 C28.2 4.2 27.6 7 26.2 9 C25.7 9.8 24.9 10.4 24.2 10.4 C23.8 10.4 23.5 10.2 23.4 9.8 Z"
        />
        <path className="tf-quill-shaft" d="M23.8 9.6 C24.8 7.4 25.6 5.6 27.4 1.2" />
        <path className="tf-quill-barb" d="M24.2 7.2 L25.8 7.8 M25.4 4.8 L26.8 5.2" />
        <path className="tf-quill-nib" d="M22.2 13.6 C22.7 12.2 23.2 10.9 23.8 9.6" />
      </g>
    </svg>
  );
}

function DotIcon({ pulse }: { pulse?: boolean }) {
  return <span className={`tf-dot${pulse === true ? " tf-pulse" : ""}`} aria-hidden="true" />;
}

/// The running indicator that trails a live response, shaped after VS Code's
/// persistent progress row: an optional animated mark, a rotating phrase and
/// optionally the elapsed time.
export function WorkingIndicator({
  prefs,
  tools,
  startedAt,
  running,
  outputTokens,
  tokensPerSecond,
}: {
  prefs: TracePrefs;
  tools: LiveTool[];
  startedAt?: number;
  running: boolean;
  outputTokens: number;
  tokensPerSecond: number | null;
}) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!running || prefs.progress === "off") return null;
  const current = [...tools].reverse().find((tool) => tool.ok === undefined) ?? null;
  const elapsed = startedAt === undefined ? 0 : Math.max(0, now - startedAt);
  const phrase = activePhrase(t, categoryOf(current), prefs, elapsed);
  const showIcon = prefs.progress !== "drawMonochromeNoIcon";
  const mono = prefs.progress !== "draw";
  const statsInline = prefs.stats === "progress" || prefs.stats === "progressWithMessage";
  const stats = responseStatsText(t, prefs, elapsed, outputTokens, tokensPerSecond);
  return (
    <div className={`tf-working${mono ? " is-mono" : " is-color"}`} aria-live="polite">
      {showIcon ? <QuillIcon /> : null}
      {prefs.stats === "progress" ? (
        <span className="tf-working-stats" title={stats.hint}>{stats.text}</span>
      ) : (
        <>
          <span className={statsInline ? undefined : "tf-shimmer"}>{phrase}</span>
          {prefs.stats === "progressWithMessage" ? (
            <span className="tf-working-stats" title={stats.hint}>{stats.text}</span>
          ) : null}
        </>
      )}
    </div>
  );
}

function TraceIo({
  label,
  value,
  empty,
  error,
  onOpen,
}: {
  label: string;
  value: unknown;
  empty: string;
  error?: boolean;
  onOpen: () => void;
}) {
  const t = useT();
  const text = contentText(value);
  return (
    <div className={`tf-io${error === true ? " is-error" : ""}`}>
      <div className="tf-io-head">
        <span>{label}</span>
        <button type="button" className="tf-io-open" onClick={onOpen}>
          {t("viewFullText")}
        </button>
      </div>
      <pre className="tf-io-pre">{text === "" ? empty : text}</pre>
    </div>
  );
}

function TraceToolRow({
  tool,
  prefs,
  open,
  onToggle,
  now,
  approvals,
  subagents,
  spawned,
  cwd,
  onAnswer,
  onOpenText,
}: {
  tool: LiveTool;
  prefs: TracePrefs;
  open: boolean;
  onToggle: () => void;
  now: number;
  approvals: Approval[];
  subagents: LiveSubagent[];
  spawned: SessionSummary[];
  cwd: string;
  onAnswer: (id: string, decision: "allow" | "deny") => void;
  onOpenText: (title: string, text: string) => void;
}) {
  const t = useT();
  const status = toolStatus(tool);
  const kind = toolKind(tool.tool);
  const target = maskTextSecrets(toolTarget(tool.tool, tool.args));
  const elapsed = toolElapsed(tool, now);
  const label = toolLabel(t, tool, status);
  const commandOnly = kind === "command" && prefs.terminalSimple;
  return (
    <div className={`tf-row tf-tool is-${status}`}>
      <span className={`tf-row-icon${status === "failed" ? " is-error" : ""}`}>
        {status === "running"
          ? <DotIcon pulse />
          : status === "failed"
            ? <mao-icon name="triangle-alert" size={13} />
            : <mao-icon name="check" size={12} />}
      </span>
      <button type="button" className="tf-tool-head" aria-expanded={open} onClick={onToggle}>
        <span className={`tf-tool-label${status === "running" ? " tf-shimmer" : ""}`}>{label}</span>
        {elapsed === undefined || status === "running" ? null : (
          <span className="tf-dur">{formatDuration(elapsed)}</span>
        )}
        <mao-icon name={open ? "chevron-down" : "chevron-right"} size={14} className="tf-caret" />
      </button>
      {open ? (
        <div className="tf-tool-body">
          {approvals.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} onAnswer={onAnswer} />
          ))}
          {commandOnly ? (
            <div className="tf-terminal-cmd">
              <span className="tf-terminal-prompt">$</span>
              <span>{target}</span>
            </div>
          ) : (
            <TraceIo
              label={t("traceInput")}
              value={tool.args}
              empty={t("traceNoInput")}
              onOpen={() => onOpenText(`${label} · ${t("traceInput")}`, contentText(tool.args))}
            />
          )}
          <TraceIo
            label={t("traceOutput")}
            value={tool.output}
            empty={status === "running" ? t("traceWaitingOutput") : t("traceNoOutputText")}
            error={status === "failed"}
            onOpen={() => onOpenText(`${label} · ${t("traceOutput")}`, contentText(tool.output))}
          />
          {subagents.map((subagent) => (
            <SubagentCard key={subagent.id} subagent={subagent} cwd={cwd} />
          ))}
          {spawned.map((child) => (
            <SubagentLink key={child.id} child={child} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function TraceBox({
  open,
  onToggle,
  leading,
  active,
  title,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  leading?: boolean;
  active?: boolean;
  title: ReactNode;
  children: ReactNode;
}) {
  const running = active === true;
  return (
    <div className="tf-box">
      <button type="button" className="tf-box-head" aria-expanded={open} onClick={onToggle}>
        {leading === true ? (
          <mao-icon
            name="chevron-right"
            size={14}
            className={`tf-box-lead${open ? " is-open" : ""}`}
          />
        ) : running ? (
          <span className="tf-box-icon is-active">
            <DotIcon pulse />
          </span>
        ) : (
          <span className="tf-box-icon">
            <mao-icon name="check" size={12} />
          </span>
        )}
        <span className={`tf-box-title${running ? " tf-shimmer" : ""}`}>{title}</span>
        {leading === true ? null : (
          <mao-icon name={open ? "chevron-down" : "chevron-right"} size={14} className="tf-box-caret" />
        )}
      </button>
      {open ? <div className="tf-box-body">{children}</div> : null}
    </div>
  );
}

export interface TraceFlowProps {
  tools: LiveTool[];
  running: boolean;
  step?: number;
  startedAt?: number;
  endedAt?: number;
  reasoning?: string;
  reasoningMs?: number;
  reasoningStartedAt?: number;
  approvals: Approval[];
  subagents?: LiveSubagent[];
  spawned?: Record<string, SessionSummary[]>;
  cwd: string;
  prefs: TracePrefs;
  onAnswer: (id: string, decision: "allow" | "deny") => void;
}

interface TraceFlowInternalProps extends TraceFlowProps {
  onOpenText: (title: string, text: string) => void;
}

export function TraceFlow({
  tools,
  running,
  step,
  startedAt,
  reasoning,
  reasoningMs,
  reasoningStartedAt,
  approvals,
  subagents = [],
  spawned = {},
  cwd,
  prefs,
  onAnswer,
  onOpenText,
}: TraceFlowInternalProps) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [running]);

  const isOpen = (key: string, fallback: boolean): boolean => open[key] ?? fallback;
  const toggle = (key: string, current: boolean): void => {
    setOpen((previous) => ({ ...previous, [key]: !current }));
  };

  const approvalsByCall = new Map<string, Approval[]>();
  for (const approval of approvals) {
    if (approval.call_id === undefined || approval.call_id === "") continue;
    approvalsByCall.set(approval.call_id, [...(approvalsByCall.get(approval.call_id) ?? []), approval]);
  }
  const subagentsByCall = new Map<string, LiveSubagent[]>();
  for (const subagent of subagents) {
    if (subagent.call_id === "") continue;
    subagentsByCall.set(subagent.call_id, [...(subagentsByCall.get(subagent.call_id) ?? []), subagent]);
  }

  const thoughtMs = reasoningElapsed({ reasoningMs: reasoningMs ?? 0, reasoningStartedAt }, now);
  const thoughtTitle = t("thoughtFor", { n: Math.max(1, Math.round(thoughtMs / 1000)) });
  const reasoningText = reasoning ?? "";
  const reasoningShown = reasoningText.trim() !== "";
  const reasoningActive = running && reasoningStartedAt !== undefined;
  const currentTool = [...tools].reverse().find((tool) => tool.ok === undefined) ?? null;
  const toolsActive = currentTool !== null;
  const elapsed = startedAt === undefined ? 0 : Math.max(0, now - startedAt);
  const phrase = activePhrase(t, categoryOf(currentTool), prefs, elapsed);
  const verbose = prefs.verbosity === "verbose";

  const renderTool = (tool: LiveTool): ReactNode => {
    const callApprovals = approvalsByCall.get(tool.id) ?? [];
    const callSubagents = subagentsByCall.get(tool.id) ?? [];
    const children = spawned[tool.id] ?? [];
    const status = toolStatus(tool);
    const fallbackOpen = verbose
      || callApprovals.length > 0
      || callSubagents.length > 0
      || children.length > 0
      || (status === "failed" && prefs.autoExpandFailures);
    const opened = isOpen(`tool:${tool.id}`, fallbackOpen);
    return (
      <TraceToolRow
        key={tool.id}
        tool={tool}
        prefs={prefs}
        open={opened}
        onToggle={() => toggle(`tool:${tool.id}`, opened)}
        now={now}
        approvals={callApprovals}
        subagents={callSubagents}
        spawned={children}
        cwd={cwd}
        onAnswer={onAnswer}
        onOpenText={onOpenText}
      />
    );
  };

  const reasoningRows = (
    <>
      {reasoningShown ? (
        <div className="tf-row tf-reasoning">
          <span className="tf-row-icon">
            <DotIcon />
          </span>
          <div className="tf-reasoning-text">{reasoningText}</div>
        </div>
      ) : null}
      {reasoningActive ? (
        <div className="tf-row tf-spinner-row">
          <span className="tf-row-icon">
            <DotIcon pulse />
          </span>
          <span className="tf-reasoning-text tf-shimmer">{phrase}</span>
        </div>
      ) : null}
    </>
  );

  const renderVerbose = (): ReactNode => (
    <div className="tf-rail">
      {reasoningRows}
      {tools.map(renderTool)}
    </div>
  );

  const renderCompact = (): ReactNode => {
    const boxes: ReactNode[] = [];
    if (reasoningShown || reasoningActive) {
      const opened = isOpen("reasoning", reasoningActive);
      boxes.push(
        <TraceBox
          key="reasoning"
          open={opened}
          onToggle={() => toggle("reasoning", opened)}
          active={reasoningActive}
          title={reasoningActive ? phrase : thoughtTitle}
        >
          <div className="tf-rail">{reasoningRows}</div>
        </TraceBox>,
      );
    }
    if (tools.length > 0) {
      const activeTools = tools.filter((tool) => toolStatus(tool) === "running");
      if (activeTools.length > 0) {
        const completed = tools.filter((tool) => toolStatus(tool) !== "running");
        if (completed.length > 0) {
          const oldFailed = completed.some((tool) => toolStatus(tool) === "failed");
          const opened = isOpen("tools-old", prefs.autoExpandFailures && oldFailed);
          boxes.push(
            <TraceBox
              key="tools-old"
              open={opened}
              onToggle={() => toggle("tools-old", opened)}
              title={toolSummary(t, completed)}
            >
              <div className="tf-rail">{completed.map(renderTool)}</div>
            </TraceBox>,
          );
        }
        boxes.push(
          <div key="tools-active" className="tf-box-body">
            <div className="tf-rail">{activeTools.map(renderTool)}</div>
          </div>,
        );
        return boxes;
      }
      const opened = isOpen("tools", false);
      boxes.push(
        <TraceBox
          key="tools"
          open={opened}
          onToggle={() => toggle("tools", opened)}
          title={toolSummary(t, tools)}
        >
          <div className="tf-rail">{tools.map(renderTool)}</div>
        </TraceBox>,
      );
    }
    return boxes;
  };

  const renderConversation = (): ReactNode => {
    const active = reasoningActive || toolsActive;
    const opened = isOpen("conversation", active);
    let title: string;
    if (toolsActive && currentTool !== null) title = toolLabel(t, currentTool, "running");
    else if (reasoningActive) title = phrase;
    else {
      const parts: string[] = [];
      if (reasoningShown || (reasoningMs ?? 0) > 0) parts.push(thoughtTitle);
      if (tools.length > 0) parts.push(toolSummary(t, tools));
      title = parts.join(" · ");
    }
    return (
      <TraceBox
        key="conversation"
        open={opened}
        onToggle={() => toggle("conversation", opened)}
        leading
        active={active}
        title={title}
      >
        <div className="tf-rail">
          {reasoningRows}
          {tools.map(renderTool)}
        </div>
      </TraceBox>
    );
  };

  const empty = !reasoningShown && !reasoningActive && tools.length === 0;
  if (empty) {
    if (running || step === undefined || step === 0) return null;
    return (
      <div className="tf-flow">
        <div className="tf-steps-note">
          {t("executionComplete")} · {t("traceSteps", { n: step })}
        </div>
      </div>
    );
  }

  const work = verbose ? renderVerbose() : prefs.verbosity === "conversation" ? renderConversation() : renderCompact();
  if (!running && prefs.collapseCompleted) {
    const opened = isOpen("completed", false);
    return (
      <div className="tf-flow">
        <TraceBox open={opened} onToggle={() => toggle("completed", opened)} title={t("traceWorked")}>
          <div className="tf-box-inner">{work}</div>
        </TraceBox>
      </div>
    );
  }
  return <div className="tf-flow">{work}</div>;
}
