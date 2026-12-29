import { useMemo, useState, type ReactElement } from "react";

import { useT } from "../lib/i18n.ts";
import type { SessionSummary } from "../lib/rpc.ts";
import { maskTextSecrets } from "../lib/secretMask.ts";
import type { TaskFilters } from "../taskList.ts";
import { useSidebarSections } from "../useSidebarSections.ts";
import { Popover } from "./Popover.tsx";
import { SidebarSettingsMenu } from "./SidebarSettingsMenu.tsx";

export const DEFAULT_PROJECT = "";
const PROJECT_CHAT_LIMIT = 5;

export type SessionAlert = "done" | "error";

export function SessionStatusDot({
  running,
  alert,
}: {
  running: boolean;
  alert?: SessionAlert | undefined;
}) {
  const t = useT();
  if (!running && alert === undefined) return null;
  const tone = running ? "running" : alert === "error" ? "error" : "done";
  const label = t(running ? "running" : alert === "error" ? "jobFailed" : "jobCompleted");
  return <span className={`side-status is-${tone}`} title={label} aria-label={label} />;
}

export function projectLabel(cwd: string, fallback = "", name = ""): string {
  if (name !== "") return name;
  if (cwd === DEFAULT_PROJECT) return fallback;
  const parts = cwd.split(/[\\/]+/).filter((part) => part !== "");
  return parts.at(-1) ?? cwd;
}

export interface ProjectGroup {
  cwd: string;
  name: string | null;
  pinned: boolean;
  folders: string[];
  registered: boolean;
  sessions: SessionSummary[];
}

function SessionRow({
  session,
  active,
  running,
  alert,
  pinned,
  archived,
  onOpen,
  onPin,
  onArchive,
}: {
  session: SessionSummary;
  active: boolean;
  running: boolean;
  alert?: SessionAlert | undefined;
  pinned: boolean;
  archived: boolean;
  onOpen: () => void;
  onPin: () => void;
  onArchive: () => void;
}) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const pinLabel = pinned ? t("unpin") : t("pin");
  const archiveLabel = archived ? t("restore") : t("archive");
  const title = session.title === "" ? t("newChat") : maskTextSecrets(session.title);

  return (
    <div className={`side-item side-sub side-chat${active ? " is-on" : ""}`}>
      <button type="button" className="side-open" title={title} onClick={onOpen}>
        <span className="side-name">{title}</span>
      </button>
      <SessionStatusDot running={running} alert={alert} />
      <span className="side-acts">
        <Popover
          className="side-more"
          panelClassName="side-more-panel"
          title={t("more")}
          align="end"
          outside
          portalPlacement="side"
          open={menuOpen}
          onToggle={() => setMenuOpen((was) => !was)}
          onClose={() => setMenuOpen(false)}
          label={<mao-icon name="ellipsis" size={14} />}
        >
          <button type="button" className="option" onClick={() => { setMenuOpen(false); onPin(); }}>
            <span className="option-text"><span className="option-name">{pinLabel}</span></span>
          </button>
          <button type="button" className="option" onClick={() => { setMenuOpen(false); onArchive(); }}>
            <span className="option-text"><span className="option-name">{archiveLabel}</span></span>
          </button>
        </Popover>
      </span>
    </div>
  );
}

export function Sidebar({
  groups,
  recent,
  pinnedRows,
  names,
  filters,
  onFilters,
  activeId,
  running,
  alerts,
  project,
  defaultProject,
  pinned,
  archived,
  onNew,
  onProject,
  onAddProject,
  onOpen,
  onPin,
  onArchive,
  onEditProject,
  onRemoveProject,
  onPinProject,
  onArchiveProject,
  onSettings,
  onPlugins,
  onScheduled,
  onSearch,
}: {
  groups: ProjectGroup[];
  recent: SessionSummary[];
  pinnedRows: SessionSummary[];
  names: Record<string, string>;
  filters: TaskFilters;
  onFilters: (value: TaskFilters) => void;
  activeId: string | null;
  running: string[];
  alerts: Record<string, SessionAlert>;
  project: string;
  defaultProject: string | null;
  pinned: string[];
  archived: string[];
  onNew: (cwd: string) => void;
  onProject: (cwd: string) => void;
  onAddProject: () => void;
  onOpen: (session: SessionSummary) => void;
  onPin: (id: string) => void;
  onArchive: (id: string) => void;
  onEditProject: (group: ProjectGroup) => void;
  onRemoveProject: (group: ProjectGroup) => void;
  onPinProject: (group: ProjectGroup) => void;
  onArchiveProject: (group: ProjectGroup) => void;
  onSettings: () => void;
  onPlugins: () => void;
  onScheduled: () => void;
  onSearch: () => void;
}) {
  const t = useT();
  const [menu, setMenu] = useState<string | null>(null);
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const { sections, toggleSection, toggleProject: toggleProjectState } = useSidebarSections();
  const archivedIds = useMemo(() => new Set(archived), [archived]);
  const pinnedIds = useMemo(() => new Set(pinned), [pinned]);
  const newChatTarget = defaultProject ?? DEFAULT_PROJECT;

  const recentGroups = useMemo(() => {
    if (filters.group === "none") return [{ key: "", label: "", sessions: recent }];
    const grouped = new Map<string, SessionSummary[]>();
    for (const session of recent) {
      const cwd = session.cwd === "" || session.cwd === defaultProject ? DEFAULT_PROJECT : session.cwd;
      const rows = grouped.get(cwd) ?? [];
      rows.push(session);
      grouped.set(cwd, rows);
    }
    return [...grouped].map(([cwd, sessions]) => ({
      key: cwd,
      label: cwd === DEFAULT_PROJECT ? t("defaultProject") : projectLabel(cwd, "", names[cwd] ?? ""),
      sessions,
    }));
  }, [defaultProject, filters.group, names, recent, t]);

  const toggleProject = (group: ProjectGroup): void => {
    onProject(group.cwd);
    toggleProjectState(group.cwd);
  };

  const row = (session: SessionSummary, isPinned: boolean) => (
    <SessionRow
      key={`${session.cwd}|${session.id}`}
      session={session}
      active={session.id === activeId}
      running={running.includes(session.id)}
      alert={alerts[session.id]}
      pinned={isPinned}
      archived={archivedIds.has(session.id)}
      onOpen={() => onOpen(session)}
      onPin={() => onPin(session.id)}
      onArchive={() => onArchive(session.id)}
    />
  );

  const sectionHead = (
    key: "projects" | "recent" | "pinned",
    label: string,
    open: boolean,
    acts?: ReactElement,
  ) => (
    <div className={`side-section-head${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="side-section-toggle"
        aria-expanded={open}
        onClick={() => toggleSection(key)}
      >
        <span className="side-section-label">{label}</span>
        <mao-icon name={open ? "chevron-down" : "chevron-right"} size={14} className="side-chevron" />
      </button>
      {acts === undefined ? null : <span className="side-section-acts">{acts}</span>}
    </div>
  );

  return (
    <aside className="sidebar">
      <div className="side-brand">
        <span>MaoTa</span>
        <button type="button" className="side-icon" title={t("searchChats")} aria-label={t("searchChats")} onClick={onSearch}>
          <mao-icon name="search" size={16} />
        </button>
      </div>

      <nav className="side-nav">
        <button type="button" className="side-row" onClick={() => onNew(newChatTarget)}>
          <mao-icon name="square-pen" size={16} />
          {t("newChat")}
        </button>
        <button type="button" className="side-row" onClick={onScheduled}>
          <mao-icon name="calendar-clock" size={16} />
          {t("tasks")}
        </button>
        <button type="button" className="side-row" onClick={onPlugins}>
          <mao-icon name="puzzle" size={16} />
          {t("plugins")}
        </button>
      </nav>

      <div className="side-body">
        {pinnedRows.length === 0 ? null : (
          <div className="side-section">
            {sectionHead("pinned", t("pinned"), sections.pinnedOpen)}
            {sections.pinnedOpen ? <div className="side-list">{pinnedRows.map((session) => row(session, true))}</div> : null}
          </div>
        )}

        <div className="side-section">
          {sectionHead(
            "projects",
            t("workspaces"),
            sections.projectsOpen,
            <>
              <SidebarSettingsMenu value={filters} onChange={onFilters} includeShow={false} align="end" />
              <button
                type="button"
                className="side-icon"
                title={t("addProject")}
                aria-label={t("addProject")}
                onClick={onAddProject}
              >
                <mao-icon name="plus" size={16} />
              </button>
            </>,
          )}
          {sections.projectsOpen ? (
            <div className="side-projects">
              {groups.length === 0 ? (
                <div className="side-empty side-hint">{t("noProjectsHint")}</div>
              ) : (
                groups.map((group) => {
                  const open = !sections.collapsedProjects.includes(group.cwd);
                  const selected = project === group.cwd;
                  const label = projectLabel(group.cwd, t("defaultProject"), group.name ?? "");
                  const limit = PROJECT_CHAT_LIMIT;
                  const shown = expandedProjects[group.cwd] === true ? group.sessions : group.sessions.slice(0, limit);
                  return (
                    <div key={group.cwd} className="side-folder">
                      <div className={`side-item side-project-row${selected ? " is-on" : ""}`}>
                        <button
                          type="button"
                          className="side-open side-project-toggle"
                          title={group.cwd}
                          aria-expanded={open}
                          onClick={() => toggleProject(group)}
                        >
                          <mao-icon name={open ? "folder-open" : "folder"} size={16} className="side-folder-icon" />
                          <span className="side-name">{label}</span>
                        </button>
                        <span className="side-acts">
                          {group.registered ? (
                            <Popover
                              className="side-more"
                              panelClassName="side-more-panel"
                              title={t("more")}
                              align="end"
                              outside
                              portalPlacement="side"
                              open={menu === group.cwd}
                              onToggle={() => setMenu(menu === group.cwd ? null : group.cwd)}
                              onClose={() => setMenu(null)}
                              label={<mao-icon name="ellipsis" size={14} />}
                            >
                              <button
                                type="button"
                                className="option"
                                onClick={() => {
                                  setMenu(null);
                                  onPinProject(group);
                                }}
                              >
                                <mao-icon name={group.pinned ? "pin-off" : "pin"} size={14} className="option-icon" />
                                <span className="option-text"><span className="option-name">{group.pinned ? t("unpin") : t("pin")}</span></span>
                              </button>
                              <button
                                type="button"
                                className="option"
                                onClick={() => {
                                  setMenu(null);
                                  onEditProject(group);
                                }}
                              >
                                <mao-icon name="pen-line" size={14} className="option-icon" />
                                <span className="option-text"><span className="option-name">{t("editProject")}</span></span>
                              </button>
                              <button
                                type="button"
                                className="option"
                                onClick={() => {
                                  setMenu(null);
                                  onArchiveProject(group);
                                }}
                              >
                                <mao-icon name="archive" size={14} className="option-icon" />
                                <span className="option-text"><span className="option-name">{t("archiveChats")}</span></span>
                              </button>
                              <button
                                type="button"
                                className="option is-danger"
                                onClick={() => {
                                  setMenu(null);
                                  onRemoveProject(group);
                                }}
                              >
                                <mao-icon name="x" size={14} className="option-icon" />
                                <span className="option-text"><span className="option-name">{t("removeProject")}</span></span>
                              </button>
                            </Popover>
                          ) : null}
                          <button
                            type="button"
                            className="side-icon"
                            title={t("newChat")}
                            aria-label={t("newChat")}
                            onClick={() => onNew(group.cwd)}
                          >
                            <mao-icon name="square-pen" size={14} />
                          </button>
                        </span>
                      </div>
                      {open ? (
                        <div className="side-children">
                          {group.sessions.length === 0 ? (
                            <div className="side-empty">{t("noProjectChats")}</div>
                          ) : (
                            shown.map((session) => row(session, pinnedIds.has(session.id)))
                          )}
                          {group.sessions.length > limit && expandedProjects[group.cwd] !== true ? (
                            <button
                              type="button"
                              className="side-more-row"
                              onClick={() => setExpandedProjects((current) => ({ ...current, [group.cwd]: true }))}
                            >
                              {t("showMore")}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          ) : null}
        </div>

        <div className="side-section">
          {sectionHead(
            "recent",
            t("recent"),
            sections.recentOpen,
            <>
              <SidebarSettingsMenu value={filters} onChange={onFilters} includeShow align="end" />
              <button
                type="button"
                className="side-icon"
                title={t("newChat")}
                aria-label={t("newChat")}
                onClick={() => onNew(newChatTarget)}
              >
                <mao-icon name="square-pen" size={14} />
              </button>
            </>,
          )}
          {sections.recentOpen ? (
            <div className="side-recent-list">
              {recent.length === 0 ? (
                <div className="side-empty">{t("noTasks")}</div>
              ) : (
                recentGroups.map((group) => (
                  <div key={group.key} className="side-recent-group">
                    {group.label === "" ? null : <div className="side-recent-label">{group.label}</div>}
                    {group.sessions.map((session) => row(session, pinnedIds.has(session.id)))}
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      </div>

      <div className="side-foot">
        <button type="button" className="side-row" onClick={onSettings}>
          <mao-icon name="settings" size={16} />
          {t("settings")}
        </button>
      </div>
    </aside>
  );
}
