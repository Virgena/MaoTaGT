import { useState, type ReactNode } from "react";
import type { IconName } from "maotaui/icons";

import { useT, type MessageKey } from "../lib/i18n.ts";
import { Popover } from "./Popover.tsx";

export const EXECUTION_OPTIONS: readonly {
  value: string;
  name: MessageKey;
  note?: MessageKey;
  icon: IconName;
}[] = [
  { value: "interactive", name: "execInteractive", icon: "message-square" },
  { value: "step", name: "execStep", icon: "list-checks" },
  { value: "plan", name: "execPlan", note: "execPlanNote", icon: "list-todo" },
  { value: "autopilot", name: "execAutopilot", note: "execAutopilotNote", icon: "rocket" },
];

export const PERMISSION_OPTIONS: readonly {
  value: string;
  name: MessageKey;
  note: MessageKey;
  tone: string;
  icon: IconName;
}[] = [
  { value: "ask", name: "askApproval", note: "askNote", tone: "", icon: "key-round" },
  { value: "auto", name: "autoApprove", note: "autoNote", tone: "", icon: "sparkles" },
  { value: "full", name: "fullAccess", note: "fullNote", tone: " is-danger", icon: "triangle-alert" },
];

type GroupKey = "execution" | "permission";

function AgentPanel({
  execution,
  permission,
  expanded,
  onToggleGroup,
  onExecution,
  onPermission,
}: {
  execution: string;
  permission: string;
  expanded: Record<GroupKey, boolean>;
  onToggleGroup: (group: GroupKey) => void;
  onExecution: (mode: string) => void;
  onPermission: (mode: string) => void;
}) {
  const t = useT();
  const currentExecution = EXECUTION_OPTIONS.find((option) => option.value === execution) ?? EXECUTION_OPTIONS[0]!;
  const currentPermission = PERMISSION_OPTIONS.find((option) => option.value === permission) ?? PERMISSION_OPTIONS[0]!;

  return (
    <>
      <div className="agent-group" role="group" aria-label={t("executionMode")}>
        <button
          type="button"
          className="agent-group-head"
          aria-expanded={expanded.execution}
          onClick={() => onToggleGroup("execution")}
        >
          <span className="agent-group-title">
            <mao-icon name={expanded.execution ? "chevron-down" : "chevron-right"} size={14} />
            {t("executionMode")}
          </span>
          <span className="agent-group-value">{t(currentExecution.name)}</span>
        </button>
        {expanded.execution
          ? EXECUTION_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`agent-option${option.value === execution ? " is-on" : ""}`}
                aria-pressed={option.value === execution}
                onClick={() => onExecution(option.value)}
              >
                <mao-icon name={option.icon} size={16} className="agent-option-icon" />
                <span className="agent-option-text">
                  <span className="agent-option-name">{t(option.name)}</span>
                  {option.note === undefined ? null : <span className="agent-option-note">{t(option.note)}</span>}
                </span>
                {option.value === execution ? <mao-icon name="check" size={14} className="agent-option-check" /> : null}
              </button>
            ))
          : null}
      </div>
      <div className="agent-group" role="group" aria-label={t("permission")}>
        <button
          type="button"
          className="agent-group-head"
          aria-expanded={expanded.permission}
          onClick={() => onToggleGroup("permission")}
        >
          <span className="agent-group-title">
            <mao-icon name={expanded.permission ? "chevron-down" : "chevron-right"} size={14} />
            {t("permission")}
          </span>
          <span className="agent-group-value">{t(currentPermission.name)}</span>
        </button>
        {expanded.permission
          ? PERMISSION_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`agent-option${option.value === permission ? " is-on" : ""}${option.tone}`}
                aria-pressed={option.value === permission}
                onClick={() => onPermission(option.value)}
              >
                <mao-icon name={option.icon} size={16} className="agent-option-icon" />
                <span className="agent-option-text">
                  <span className="agent-option-name">{t(option.name)}</span>
                  <span className="agent-option-note">{t(option.note)}</span>
                </span>
                {option.value === permission ? <mao-icon name="check" size={14} className="agent-option-check" /> : null}
              </button>
            ))
          : null}
      </div>
    </>
  );
}

function AgentPicker({
  title,
  triggerIcon,
  triggerLabel,
  defaultGroup,
  className,
  disabled,
  note,
  label,
  execution,
  permission,
  onExecution,
  onPermission,
}: {
  title: string;
  triggerIcon: IconName;
  triggerLabel: string;
  defaultGroup: GroupKey;
  className: string;
  disabled?: boolean;
  note?: string;
  label?: ReactNode;
  execution: string;
  permission: string;
  onExecution: (mode: string) => void;
  onPermission: (mode: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<GroupKey, boolean>>({
    execution: defaultGroup === "execution",
    permission: defaultGroup === "permission",
  });

  const openAt = (group: GroupKey): void => {
    setExpanded({ execution: group === "execution", permission: group === "permission" });
    setOpen(true);
  };

  return (
    <Popover
      className={`agent-picker ${className}`}
      title={title}
      align="end"
      open={open}
      disabled={disabled}
      onToggle={() => {
        if (open) setOpen(false);
        else openAt(defaultGroup);
      }}
      onClose={() => setOpen(false)}
      label={label ?? (
        <>
          <mao-icon name={triggerIcon} size={13} />
          <span>{triggerLabel}</span>
        </>
      )}
    >
      {note === undefined ? null : <div className="popover-note">{note}</div>}
      <AgentPanel
        execution={execution}
        permission={permission}
        expanded={expanded}
        onToggleGroup={(group) => setExpanded((was) => ({ ...was, [group]: !was[group] }))}
        onExecution={onExecution}
        onPermission={onPermission}
      />
    </Popover>
  );
}

export function PermissionPicker({
  value,
  onChange,
  execution,
  onExecution,
  disabled,
  note,
  label,
}: {
  value: string;
  onChange: (mode: string) => void;
  execution: string;
  onExecution: (mode: string) => void;
  disabled?: boolean;
  note?: string;
  label?: ReactNode;
}) {
  const t = useT();
  const current = PERMISSION_OPTIONS.find((option) => option.value === value) ?? PERMISSION_OPTIONS[0]!;
  return (
    <AgentPicker
      title={t("permission")}
      triggerIcon={current.icon}
      triggerLabel={t(current.name)}
      defaultGroup="permission"
      className="permission"
      disabled={disabled}
      note={note}
      label={label}
      execution={execution}
      permission={value}
      onExecution={onExecution}
      onPermission={onChange}
    />
  );
}

export function AgentModePicker({
  value,
  onChange,
  permission,
  onPermission,
  disabled,
  label,
}: {
  value: string;
  onChange: (mode: string) => void;
  permission: string;
  onPermission: (mode: string) => void;
  disabled?: boolean;
  label?: ReactNode;
}) {
  const t = useT();
  const current = EXECUTION_OPTIONS.find((option) => option.value === value) ?? EXECUTION_OPTIONS[0]!;
  return (
    <AgentPicker
      title={t("executionMode")}
      triggerIcon={current.icon}
      triggerLabel={t(current.name)}
      defaultGroup="execution"
      className="execution"
      disabled={disabled}
      label={label}
      execution={value}
      permission={permission}
      onExecution={onChange}
      onPermission={onPermission}
    />
  );
}
