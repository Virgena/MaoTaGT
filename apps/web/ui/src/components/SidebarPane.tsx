import { useMemo, useState } from "react";

import type { SessionSummary, WorkspaceProjectView } from "../lib/rpc.ts";
import { DEFAULT_TASK_FILTERS, filterTasks, type TaskFilters } from "../taskList.ts";
import { ProjectEditDialog } from "./ProjectEditDialog.tsx";
import { ProjectRemoveDialog } from "./ProjectRemoveDialog.tsx";
import { projectLabel, Sidebar, type ProjectGroup, type SessionAlert } from "./Sidebar.tsx";

const RECENT_TASK_LIMIT = 30;

export function SidebarPane({
  sessions,
  activeId,
  projects,
  defaultProject,
  pinned,
  archived,
  project,
  running,
  alerts,
  onNew,
  onProject,
  onAddProject,
  onOpen,
  onRenameProject,
  onSetProjectFolders,
  onSetProjectPin,
  onArchiveProject,
  onRemoveProject,
  onPin,
  onArchive,
  onSettings,
  onPlugins,
  onScheduled,
  onSearch,
}: {
  sessions: SessionSummary[];
  activeId: string | null;
  projects: WorkspaceProjectView[];
  defaultProject: string | null;
  pinned: string[];
  archived: string[];
  project: string;
  running: string[];
  alerts: Record<string, SessionAlert>;
  onNew: (cwd: string) => void;
  onProject: (cwd: string) => void;
  onAddProject: () => void;
  onOpen: (session: SessionSummary) => void;
  onRenameProject: (cwd: string, name: string | null) => Promise<string | null>;
  onSetProjectFolders: (cwd: string, folders: string[]) => Promise<string | null>;
  onSetProjectPin: (cwd: string, pinned: boolean) => Promise<string | null>;
  onArchiveProject: (cwd: string) => Promise<string | null>;
  onRemoveProject: (cwd: string) => Promise<string | null>;
  onPin: (id: string) => void;
  onArchive: (id: string) => void;
  onSettings: () => void;
  onPlugins: () => void;
  onScheduled: () => void;
  onSearch: () => void;
}) {
  const [filters, setFilters] = useState<TaskFilters>(DEFAULT_TASK_FILTERS);
  const [editing, setEditing] = useState<ProjectGroup | null>(null);
  const [removing, setRemoving] = useState<ProjectGroup | null>(null);

  const names = useMemo(
    () => Object.fromEntries(projects.filter((item) => item.name !== null).map((item) => [item.path, item.name!])),
    [projects],
  );
  const pinnedIds = useMemo(() => new Set(pinned), [pinned]);

  const visible = useMemo(
    () => filterTasks(sessions, archived, filters, Date.now()),
    [archived, filters, sessions],
  );
  const visibleNonPinned = useMemo(
    () => visible.filter((session) => !pinnedIds.has(session.id)),
    [pinnedIds, visible],
  );

  const groups = useMemo(() => {
    const built: ProjectGroup[] = projects
      .filter((entry) => entry.path !== defaultProject)
      .map((entry) => {
        const folders = entry.folders ?? [];
        const roots = new Set([entry.path, ...folders]);
        return {
          cwd: entry.path,
          name: entry.name,
          pinned: entry.pinned === true,
          folders,
          registered: true,
          sessions: visibleNonPinned.filter((session) => roots.has(session.cwd)),
        };
      });
    return built.sort((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      return projectLabel(left.cwd, "", left.name ?? "").localeCompare(projectLabel(right.cwd, "", right.name ?? ""));
    });
  }, [defaultProject, projects, visibleNonPinned]);

  const pinnedRows = useMemo(
    () =>
      sessions
        .filter((session) => pinned.includes(session.id) && !archived.includes(session.id))
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at)),
    [archived, pinned, sessions],
  );

  const recent = visibleNonPinned.slice(0, RECENT_TASK_LIMIT);

  const startEdit = (group: ProjectGroup): void => {
    setRemoving(null);
    setEditing(group);
  };

  const startRemove = (group: ProjectGroup): void => {
    setEditing(null);
    setRemoving(group);
  };

  const saveProject = async (name: string | null, folders: string[]): Promise<string | null> => {
    if (editing === null) return null;
    if ((editing.name ?? null) !== name) {
      const failure = await onRenameProject(editing.cwd, name);
      if (failure !== null) return failure;
    }
    const previous = editing.folders;
    if (previous.length !== folders.length || previous.some((folder, index) => folder !== folders[index])) {
      const failure = await onSetProjectFolders(editing.cwd, folders);
      if (failure !== null) return failure;
    }
    return null;
  };

  const confirmRemove = async (): Promise<string | null> => {
    if (removing === null) return null;
    return await onRemoveProject(removing.cwd);
  };

  return (
    <>
      <Sidebar
        groups={groups}
        recent={recent}
        pinnedRows={pinnedRows}
        names={names}
        filters={filters}
        onFilters={setFilters}
        activeId={activeId}
        running={running}
        alerts={alerts}
        project={project}
        defaultProject={defaultProject}
        pinned={pinned}
        archived={archived}
        onNew={onNew}
        onProject={onProject}
        onAddProject={onAddProject}
        onOpen={onOpen}
        onPin={onPin}
        onArchive={onArchive}
        onEditProject={startEdit}
        onRemoveProject={startRemove}
        onPinProject={(group) => {
          void onSetProjectPin(group.cwd, !group.pinned);
        }}
        onArchiveProject={(group) => {
          void onArchiveProject(group.cwd);
        }}
        onSettings={onSettings}
        onPlugins={onPlugins}
        onScheduled={onScheduled}
        onSearch={onSearch}
      />
      {editing === null ? null : (
        <ProjectEditDialog
          key={editing.cwd}
          project={{ ...editing, label: projectLabel(editing.cwd, "", editing.name ?? "") }}
          onClose={() => setEditing(null)}
          onSave={saveProject}
          onRemoveRequest={() => startRemove(editing)}
        />
      )}
      {removing === null ? null : (
        <ProjectRemoveDialog
          key={removing.cwd}
          name={projectLabel(removing.cwd, "", removing.name ?? "")}
          onCancel={() => setRemoving(null)}
          onConfirm={confirmRemove}
        />
      )}
    </>
  );
}
