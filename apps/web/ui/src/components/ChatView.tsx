import type { AppInfo, Approval, ContextView, ModelRoute, SessionMessage, SessionSummary } from "../lib/rpc.ts";
import { useT } from "../lib/i18n.ts";
import type { TracePrefs } from "../tracePrefs.ts";
import { Composer } from "./Composer.tsx";
import { RunStatus } from "./ExecutionTrace.tsx";
import { MessageList, type LiveTurn } from "./MessageList.tsx";
import { TitleResponseStats } from "./ResponseStats.tsx";

export function ChatView({
  info,
  kernelError,
  session,
  title,
  messages,
  pending,
  live,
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
}: {
  info: AppInfo | null;
  kernelError: string | null;
  session: { id: string; cwd: string } | null;
  title: string;
  messages: SessionMessage[];
  pending: string | null;
  live: LiveTurn | null;
  failure: string | null;
  hasKey: boolean | null;
  approvals: Approval[];
  context: ContextView | null;
  thinking: string;
  modelRoute: ModelRoute | null;
  permission: string;
  execution: string;
  onCompact: () => void;
  spawned: Record<string, SessionSummary[]>;
  trace: TracePrefs;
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
}) {
  const t = useT();
  const idle = messages.length === 0 && pending === null && live === null;
  const legacyStatus = trace.progress === "off";

  const composer = (
    <Composer
      info={info}
      cwd={session?.cwd ?? ""}
      running={live?.running === true}
      blocked={kernelError !== null}
      context={context}
      inConversation={!idle}
      thinking={thinking}
      modelRoute={modelRoute}
      permission={permission}
      execution={execution}
      onOpenModels={onOpenModels}
      onThinking={onThinking}
      onModelRoute={onModelRoute}
      onPermission={onPermission}
      onExecution={onExecution}
      onOpenWorktree={onOpenWorktree}
      onCompact={onCompact}
      onSend={onSend}
      onCancel={onCancel}
    />
  );

  return (
    <main className="chat">
      {session === null || idle ? null : (
        <header className="chat-head">
          <div className="chat-title-group">
            <span className="chat-title">{title}</span>
            <TitleResponseStats live={live} trace={trace} />
          </div>
          {legacyStatus ? <RunStatus live={live} className="chat-run-status" /> : null}
        </header>
      )}

      {kernelError === null ? null : (
        <div className="banner banner-error">
          <mao-icon name="triangle-alert" size={14} />
          <span>{kernelError}</span>
          <mao-button variant="bordered" size="sm" onClick={onRetry}>
            {t("retry")}
          </mao-button>
        </div>
      )}

      {idle ? (
        <div className="chat-hello">
          <div className="hello-box">{composer}</div>
        </div>
      ) : (
        <>
          <MessageList
            messages={messages}
            pending={pending}
            live={live}
            approvals={approvals}
            spawned={spawned}
            cwd={session?.cwd ?? ""}
            trace={trace}
            onAnswer={onAnswer}
            onContinue={onContinue}
            continuing={continuing}
          />
          {failure === null ? null : (
            <div className="banner banner-error">
              <mao-icon name="triangle-alert" size={14} />
              <span>{failure}</span>
            </div>
          )}
          {legacyStatus ? <RunStatus live={live} className="composer-run-status" /> : null}
          {composer}
        </>
      )}
    </main>
  );
}
