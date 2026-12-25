import { useState, type ReactElement } from "react";

import { useT } from "../lib/i18n.ts";
import type { TaskActivity, TaskFilters, TaskGroup, TaskSort, TaskStatus } from "../taskList.ts";
import { Popover } from "./Popover.tsx";

type Section = "organize" | "sort" | "show";

export function SidebarSettingsMenu({
  value,
  onChange,
  includeShow,
  align = "end",
}: {
  value: TaskFilters;
  onChange: (value: TaskFilters) => void;
  includeShow: boolean;
  align?: "start" | "end";
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<Section | null>(null);

  const groupOptions: Array<{ value: TaskGroup; label: string }> = [
    { value: "none", label: t("groupNone") },
    { value: "project", label: t("groupProject") },
  ];
  const sortOptions: Array<{ value: TaskSort; label: string }> = [
    { value: "activity", label: t("sortLastActivity") },
    { value: "title", label: t("sortTitle") },
  ];
  const statusOptions: Array<{ value: TaskStatus; label: string }> = [
    { value: "active", label: t("taskStatusActive") },
    { value: "archived", label: t("taskStatusArchived") },
    { value: "all", label: t("taskStatusAll") },
  ];
  const activityOptions: Array<{ value: TaskActivity; label: string }> = [
    { value: "all", label: t("activityAll") },
    { value: "day", label: t("activityToday") },
    { value: "week", label: t("activityWeek") },
    { value: "month", label: t("activityMonth") },
  ];

  const close = (): void => {
    setSection(null);
    setOpen(false);
  };

  const row = (label: string, key: Section): ReactElement => (
    <button key={key} type="button" className="side-menu-row" onClick={() => setSection(key)}>
      <span className="side-menu-label">{label}</span>
      <mao-icon name="chevron-right" size={15} />
    </button>
  );

  const option = (key: string, label: string, selected: boolean, onClick: () => void): ReactElement => (
    <button key={key} type="button" className={`side-menu-row${selected ? " is-on" : ""}`} onClick={onClick}>
      <span className="side-menu-label">{label}</span>
      {selected ? <mao-icon name="check" size={15} /> : null}
    </button>
  );

  const back = (label: string): ReactElement => (
    <button type="button" className="side-menu-row is-back" onClick={() => setSection(null)}>
      <mao-icon name="chevron-left" size={15} />
      <span className="side-menu-label">{label}</span>
    </button>
  );

  const choose = (next: Partial<TaskFilters>): void => {
    onChange({ ...value, ...next });
    close();
  };

  return (
    <Popover
      className="side-settings-menu"
      panelClassName="side-menu-panel"
      title={t("sidebarOptions")}
      align={align}
      outside
      portalPlacement="side"
      open={open}
      onToggle={() => {
        if (open) setSection(null);
        setOpen(!open);
      }}
      onClose={close}
      label={<mao-icon name="sliders-horizontal" size={16} />}
    >
      {section === null ? (
        <>
          {row(t("organizeSidebar"), "organize")}
          {row(t("sortChatsBy"), "sort")}
          {includeShow ? row(t("show"), "show") : null}
        </>
      ) : section === "organize" ? (
        <>
          {back(t("organizeSidebar"))}
          {groupOptions.map((item) => option(item.value, item.label, value.group === item.value, () => choose({ group: item.value })))}
        </>
      ) : section === "sort" ? (
        <>
          {back(t("sortChatsBy"))}
          {sortOptions.map((item) => option(item.value, item.label, value.sort === item.value, () => choose({ sort: item.value })))}
        </>
      ) : (
        <>
          {back(t("show"))}
          {statusOptions.map((item) => option(`status-${item.value}`, item.label, value.status === item.value, () => choose({ status: item.value })))}
          {activityOptions.map((item) => option(`activity-${item.value}`, item.label, value.activity === item.value, () => choose({ activity: item.value })))}
        </>
      )}
    </Popover>
  );
}
