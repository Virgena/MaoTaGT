import { useState } from "react";

import { useT } from "../lib/i18n.ts";
import type { CompactionRecord, ContextBreakdown, ContextView } from "../lib/rpc.ts";

type GroupKey = keyof ContextBreakdown;

const RING_SIZE = 18;
const RING_STROKE = 2.5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const GROUP_ORDER: GroupKey[] = [
  "messages",
  "tools",
  "system_prompt",
  "skills",
  "instructions",
  "memory",
  "subagents",
  "hooks",
];

function percent(context: ContextView | null): number {
  return Math.max(0, Math.min(100, Math.round((context?.ratio ?? 0) * 100)));
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${trimmed(value / 1_000_000)}M`;
  if (value >= 1_000) return `${trimmed(value / 1_000)}K`;
  return value.toLocaleString();
}

function trimmed(value: number): string {
  return value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
}

function share(chars: number, total: number): string {
  if (total <= 0) return "0.0%";
  return `${((chars / total) * 100).toFixed(1)}%`;
}

function when(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function RecordRow({ record }: { record: CompactionRecord }) {
  const t = useT();
  const before = record.chars_before.toLocaleString();
  const after = record.chars_after.toLocaleString();
  return (
    <div className="context-record">
      <div className="context-record-head">
        <span>{t(record.trigger === "manual" ? "compactManual" : record.trigger === "overflow" ? "compactOverflow" : "compactPressure")}</span>
        <span className={`context-status context-status-${record.status}`}>
          {record.status === "committed" ? t("compactCommitted") : t("compactFailed")}
        </span>
      </div>
      <div className="context-record-meta">
        {t("compactRecord", { n: record.folded, before, after })}
      </div>
      {record.error === undefined ? null : <div className="context-record-error">{record.error}</div>}
    </div>
  );
}

function Ring({ value }: { value: number }) {
  return (
    <svg className="context-ring" width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true">
      <circle
        className="context-ring-track"
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RING_RADIUS}
        strokeWidth={RING_STROKE}
      />
      <circle
        className="context-ring-value"
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RING_RADIUS}
        strokeWidth={RING_STROKE}
        strokeDasharray={RING_CIRCUMFERENCE}
        strokeDashoffset={RING_CIRCUMFERENCE * (1 - value / 100)}
        visibility={value === 0 ? "hidden" : "visible"}
      />
    </svg>
  );
}

function BreakdownRow({
  label,
  chars,
  total,
  tone,
  expandable,
  expanded,
  onToggle,
}: {
  label: string;
  chars: number;
  total: number;
  tone: string;
  expandable?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const body = (
    <>
      <span className={`context-swatch context-tone-${tone}`} />
      <span className="context-row-label">{label}</span>
      <span className="context-row-value">{compact(chars)}</span>
      <span className="context-row-share">{share(chars, total)}</span>
    </>
  );
  if (expandable !== true) return <div className="context-row">{body}</div>;
  return (
    <button type="button" className="context-row" aria-expanded={expanded === true} onClick={onToggle}>
      {body}
    </button>
  );
}

export function ContextMeter({
  context,
  running,
  onCompact,
}: {
  context: ContextView | null;
  running: boolean;
  onCompact: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const value = percent(context);
  const last = context?.compactions.at(-1);
  const compactDisabled = context === null || running || context?.active === true;
  const threshold = context?.threshold_chars ?? 0;
  const estimated = context?.estimated_chars ?? 0;
  const contextChars = context?.context_chars ?? threshold;
  const autocompact = Math.max(0, contextChars - threshold);
  const freeSpace = Math.max(0, threshold - estimated);
  const breakdown = context?.breakdown;
  const roleLabel = (role: string): string => {
    if (role === "user") return t("contextRoleUser");
    if (role === "assistant") return t("contextRoleAssistant");
    if (role === "tool") return t("contextRoleTool");
    if (role === "system") return t("contextRoleSystem");
    if (role === "other") return t("contextRoleOther");
    return role;
  };
  const itemLabel = (key: GroupKey, name: string): string => {
    if (key === "messages") return roleLabel(name);
    if (key === "skills" && name === "skill-catalog") return t("contextSkillCatalog");
    if (key === "memory") {
      if (name === "USER PROFILE") return t("contextMemoryUser");
      if (name === "MEMORY") return t("contextMemoryProject");
    }
    return name;
  };
  const groupLabels: Record<GroupKey, string> = {
    messages: t("contextMessages"),
    system_prompt: t("contextSystemPrompt"),
    tools: t("contextTools"),
    skills: t("contextSkills"),
    instructions: t("contextInstructions"),
    memory: t("contextMemoryFiles"),
    subagents: t("contextSubagents"),
    hooks: t("contextHooks"),
  };
  const groups = GROUP_ORDER.map((key) => {
    const group = breakdown?.[key];
    return {
      key,
      label: groupLabels[key],
      chars: group?.chars ?? (key === "messages" ? estimated : 0),
      items: (group?.items ?? []).map((item) => ({
        name: itemLabel(key, item.name),
        chars: item.chars,
      })),
    };
  });
  const segments = [
    ...groups.map((group) => ({ key: group.key as string, chars: group.chars })),
    { key: "autocompact", chars: autocompact },
    { key: "free", chars: freeSpace },
  ];
  const toggleGroup = (key: string): void => {
    setExpanded((was) => ({ ...was, [key]: was[key] !== true }));
  };
  return (
    <div className="context-wrap">
      <button
        type="button"
        className="context-meter"
        title={`${t("contextTitle")} ${value}%`}
        aria-label={`${t("contextTitle")} ${value}%`}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <Ring value={value} />
      </button>
      {open ? (
        <div className="context-panel">
          <button
            type="button"
            className="context-panel-head"
            aria-expanded={detail}
            onClick={() => setDetail((was) => !was)}
          >
            <span className="context-panel-title">{t("contextTitle")}</span>
            <span className="context-numbers" title={t("contextEstimated")}>
              <span>{compact(estimated)}</span>
              <span>/ {compact(contextChars)}</span>
              <span className="context-percent">({value}%)</span>
              <mao-icon name={detail ? "chevron-down" : "chevron-right"} size={14} />
            </span>
          </button>
          <div
            className="context-bar"
            role="progressbar"
            aria-label={t("contextEstimated")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            aria-valuetext={`${compact(estimated)} / ${compact(contextChars)} (${value}%)`}
          >
            {segments.map((segment) => segment.chars > 0 ? (
              <span
                key={segment.key}
                className={`context-bar-seg context-tone-${segment.key}`}
                style={{ flexGrow: segment.chars }}
              />
            ) : null)}
          </div>
          {detail ? (
            <div className="context-breakdown">
              {groups.map((group) => {
                const isOpen = expanded[group.key] === true;
                return (
                  <div className="context-group" key={group.key}>
                    <BreakdownRow
                      label={group.label}
                      chars={group.chars}
                      total={contextChars}
                      tone={group.key}
                      expandable={group.items.length > 0}
                      expanded={isOpen}
                      onToggle={() => toggleGroup(group.key)}
                    />
                    {isOpen && group.items.length > 0 ? (
                      <ul className="context-items">
                        {group.items.map((item) => (
                          <li className="context-item" key={item.name}>
                            <span>{item.name}</span>
                            <span>{compact(item.chars)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
              <BreakdownRow
                label={t("contextAutocompact")}
                chars={autocompact}
                total={contextChars}
                tone="autocompact"
              />
              <BreakdownRow
                label={t("contextFreeSpace")}
                chars={freeSpace}
                total={contextChars}
                tone="free"
              />
            </div>
          ) : null}
          {last === undefined ? null : (
            <div className="context-last">
              <div className="context-panel-label">{t("compactLatest")}</div>
              <RecordRow record={last} />
              <div className="context-time">{when(last.at)}</div>
            </div>
          )}
          {(context?.compactions.length ?? 0) > 1 ? (
            <details className="context-history">
              <summary>{t("compactHistory")}</summary>
              {context?.compactions.slice(0, -1).reverse().map((record) => (
                <RecordRow key={record.id} record={record} />
              ))}
            </details>
          ) : null}
          <mao-button
            className="context-compact"
            variant="flat"
            color="neutral"
            size="sm"
            disabled={compactDisabled}
            onClick={onCompact}
          >
            {context?.active === true ? t("compactRunning") : t("compactNow")}
          </mao-button>
        </div>
      ) : null}
    </div>
  );
}
