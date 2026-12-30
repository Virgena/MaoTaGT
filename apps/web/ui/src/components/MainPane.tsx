/// The main pane: the chat, tasks and plugins views, with the search overlay
/// that drops over them. It turns the session list into the chat header's title
/// and the rows the palette searches, then hands everything to the views.

import { useT } from "../lib/i18n.ts";
import type { AppInfo, Approval, ContextView, ModelRoute, SessionMessage, SessionSummary } from "../lib/rpc.ts";
import type { HostStatus } from "../lib/rpc.ts";
import { maskTextSecrets } from "../lib/secretMask.ts";
import type { TracePrefs } from "../tracePrefs.ts";
import { ChatView } from "./ChatView.tsx";
import { HostStatusStrip } from "./HostStatusStrip.tsx";
import type { LiveTurn } from "./MessageList.tsx";
import { PluginsView } from "./PluginsView.tsx";
import { SearchPalette } from "./SearchPalette.tsx";
import { TaskBrowser } from "./TaskBrowser.tsx";
import type { SessionAlert } from "./Sidebar.tsx";
import { TasksView } from "./TasksView.tsx";

export function MainPane({
  page,
  info,
  kernelError,
  hostStatus,
  project,
  sessions,
  pinned,
  archived,
  names,
  alerts,
  active,
  lives,
  messages,
  pending,
  failure,
  approvals,
  context,
  thinking,
  modelRoute,
  permission,
  execution,
  onCompact,
  spawned,
  trace,
  palette,
  onPalette,
  onNew,
  onPickProject,
  onOpen,
  onPin,
  onArchive,
  onPinMany,
  onArchiveMany,
  onRetry,
  onOpenModels,
  onOpenWorktree,
  onThinking,
  onModelRoute,
  onPermission,
  onExecution,
  onAnswer,
  onSend,
  onCancel,
  onContinue,
  continuing,
  onOpenSettings,
}: {
  page: "chat" | "plugins" | "tasks" | "scheduled";
  info: AppInfo | null;
  kernelError: string | null;
  hostStatus: HostStatus | null;
  project: string;
  sessions: SessionSummary[];
  pinned: string[];
  archived: string[];
  names: Record<string, string>;
  alerts: Record<string, SessionAlert>;
  active: { id: string; cwd: string } | null;
  lives: Record<string, LiveTurn>;
  messages: SessionMessage[];
  pending: string | null;
  failure: { session: string; text: string } | null;
  approvals: Approval[];
  context: ContextView | null;
  thinking: string;
  modelRoute: ModelRoute | null;
  permission: string;
  execution: string;
  onCompact: () => void;
  spawned: Record<string, SessionSummary[]>;
  trace: TracePrefs;
  palette: boolean;
  onPalette: (open: boolean) => void;
  onNew: (cwd: string) => void;
  onPickProject: () => void;
  onOpen: (session: SessionSummary) => void;
  onPin: (id: string) => void;
  onArchive: (id: string) => void;
  onPinMany: (ids: string[], pinned: boolean) => void;
  onArchiveMany: (ids: string[], archived: boolean) => void;
  onRetry: () => void;
  onOpenModels: () => void;
  onOpenWorktree: (path: string) => Promise<void>;
  onThinking: (level: string) => void;
  onModelRoute: (route: ModelRoute | null) => void;
  onPermission: (mode: string) => void;
  onExecution: (mode: string) => void;
  onAnswer: (id: string, decision: "allow" | "deny") => void;
  onSend: (text: string) => void;
  onCancel: () => void;
  onContinue?: () => void;
  continuing?: boolean;
  onOpenSettings?: (pluginId: string) => void;
}) {
  const t = useT();
  const title = maskTextSecrets(sessions.find((item) => item.id === active?.id)?.title || t("newChat"));
  const searchable = sessions.filter((session) => !archived.includes(session.id));

  return (
    <>
      <HostStatusStrip status={hostStatus} />
      {page === "tasks" ? (
        <TaskBrowser
          sessions={sessions}
          names={names}
          running={Object.keys(lives)}
          alerts={alerts}
          pinned={pinned}
          archived={archived}
          activeId={active?.id ?? null}
          onOpen={onOpen}
          onNew={() => onNew(project)}
          onPin={onPin}
          onArchive={onArchive}
          onPinMany={onPinMany}
          onArchiveMany={onArchiveMany}
        />
      ) : page === "scheduled" ? (
        <TasksView session={active} info={info} />
      ) : page === "plugins" ? (
        <PluginsView info={info} cwd={project} onOpenSettings={onOpenSettings} />
      ) : (
        <ChatView
          info={info}
          kernelError={kernelError}
          session={active}
          title={title}
          messages={messages}
          pending={pending}
          live={active === null ? null : (lives[active.id] ?? null)}
          failure={failure !== null && active !== null && failure.session === active.id ? failure.text : null}
          hasKey={info?.has_key ?? null}
          approvals={approvals}
          context={context}
          thinking={thinking}
          modelRoute={modelRoute}
          permission={permission}
          execution={execution}
          onCompact={onCompact}
          spawned={spawned}
          trace={trace}
          onRetry={onRetry}
          onOpenModels={onOpenModels}
          onOpenWorktree={onOpenWorktree}
          onThinking={onThinking}
          onModelRoute={onModelRoute}
          onPermission={onPermission}
          onExecution={onExecution}
          onAnswer={onAnswer}
          onSend={onSend}
          onCancel={onCancel}
          onContinue={onContinue}
          continuing={continuing}
        />
      )}
      {palette ? (
        <SearchPalette
          sessions={searchable}
          names={names}
          onNew={() => {
            onPalette(false);
            onNew(project);
          }}
          onAddProject={() => {
            onPalette(false);
            onPickProject();
          }}
          onPick={(session) => {
            onPalette(false);
            onOpen(session);
          }}
          onClose={() => onPalette(false)}
        />
      ) : null}
    </>
  );
}
