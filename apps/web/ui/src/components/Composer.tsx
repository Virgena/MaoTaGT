/// The composer host. Every visible part is a slot occupant: the official card,
/// the `+` skill picker in the tools row, and the git, context and send actions
/// on the right. A plugin can add entries (for example a search switch to the
/// right of `+`) or override an official entry; a failing override falls back to
/// the official occupant.

import { useRef, useState } from "react";

import { useT } from "../lib/i18n.ts";
import type { AppInfo, ContextView, ModelRoute } from "../lib/rpc.ts";
import { registerOfficial, SlotList, SlotSingle } from "../lib/slots.tsx";
import { ComposerEditor, type ComposerEditorHandle } from "./ComposerEditor.tsx";
import { ContextMeter } from "./ContextMeter.tsx";
import { GitControls } from "./GitControls.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { AgentModePicker, PermissionPicker } from "./PermissionPicker.tsx";
import { SkillPicker } from "./SkillPicker.tsx";

export interface ComposerProps {
  info: AppInfo | null;
  cwd: string;
  running: boolean;
  blocked: boolean;
  context: ContextView | null;
  inConversation: boolean;
  thinking: string;
  modelRoute: ModelRoute | null;
  permission: string;
  execution: string;
  onOpenModels: () => void;
  onThinking: (level: string) => void;
  onModelRoute: (route: ModelRoute | null) => void;
  onPermission: (mode: string) => void;
  onExecution: (mode: string) => void;
  onOpenWorktree: (path: string) => Promise<void>;
  onCompact: () => void;
  onSend: (text: string) => void;
  onCancel: () => void;
}

type SlotProps = Record<string, unknown>;

function ComposerCard(props: ComposerProps) {
  const {
    info,
    cwd,
    running,
    blocked,
    context,
    inConversation,
    thinking,
    modelRoute,
    permission,
    execution,
    onOpenModels,
    onThinking,
    onModelRoute,
    onPermission,
    onExecution,
    onOpenWorktree,
    onCompact,
    onSend,
    onCancel,
  } = props;
  const t = useT();
  const hasModel = (info?.models?.models ?? []).some((model) =>
    model.enabled && (info?.models?.providers.find((item) => item.id === model.provider)?.enabled ?? true));
  const [empty, setEmpty] = useState(true);
  const editorRef = useRef<ComposerEditorHandle>(null);

  const attach = (name: string): void => {
    editorRef.current?.insertSkill(name);
  };

  const submit = (): void => {
    const request = editorRef.current?.read() ?? "";
    if (running || blocked || !hasModel || request === "") return;
    onSend(request);
    editorRef.current?.clear();
  };

  return (
    <div className="composer">
      <div className="composer-card">
        <ComposerEditor
          apiRef={editorRef}
          ariaLabel={t("inputPlaceholder")}
          placeholder={t(inConversation ? "composerChatPlaceholder" : "composerIdeaPlaceholder")}
          disabled={running || blocked}
          skillLabel={(name) => t("skillBlock", { name })}
          onChange={setEmpty}
          onSubmit={submit}
        />
        <div className="composer-toolbar">
          <div className="composer-tools">
            <SlotList
              name="composer.tools"
              props={{
                cwd,
                disabled: blocked || info?.capabilities?.skill === undefined,
                onPick: attach,
              }}
            />
          </div>
          <div className="composer-actions">
            <SlotList
              name="composer.actions"
              props={{
                cwd,
                gitEnabled: info?.capabilities?.git !== undefined,
                context,
                running,
                hasModel,
                blocked,
                empty,
                onOpenWorktree,
                onCompact,
                onSubmit: submit,
                onCancel,
              }}
            />
          </div>
        </div>
      </div>
      <div className="composer-meta">
        <ModelPicker
          info={info}
          thinking={thinking}
          modelRoute={modelRoute}
          disabled={blocked}
          onOpenModels={onOpenModels}
          onThinking={onThinking}
          onModelRoute={onModelRoute}
        />
        <div className="agent-switch">
          <AgentModePicker
            value={execution}
            onChange={onExecution}
            permission={permission}
            onPermission={onPermission}
            disabled={blocked || running}
          />
          <PermissionPicker
            value={permission}
            onChange={onPermission}
            execution={execution}
            onExecution={onExecution}
            disabled={blocked || running || info?.capabilities?.permission === undefined}
            note={info?.capabilities?.permission === undefined ? t("permissionOff") : undefined}
          />
        </div>
        {context === null ? null : (
          <ContextMeter context={context} running={running} onCompact={onCompact} />
        )}
      </div>
    </div>
  );
}

function OfficialSend(props: SlotProps) {
  const t = useT();
  const running = props.running === true;
  if (running) {
    return (
      <mao-button className="composer-send" aria-label={t("stop")} onClick={props.onCancel as () => void}>
        <mao-icon name="square" size={12} />
      </mao-button>
    );
  }
  return (
    <mao-button
      className="composer-send"
      color="primary"
      aria-label={t("send")}
      disabled={props.blocked === true || props.hasModel !== true || props.empty !== false}
      onClick={props.onSubmit as () => void}
    >
      <mao-icon name="arrow-up" size={14} />
    </mao-button>
  );
}

registerOfficial("composer.card", {
  id: "official",
  render: (props) => <ComposerCard {...(props as unknown as ComposerProps)} />,
});

registerOfficial("composer.tools", {
  id: "skill-picker",
  order: 0,
  render: (props) => (
    <SkillPicker
      cwd={typeof props.cwd === "string" ? props.cwd : ""}
      disabled={props.disabled === true}
      onPick={props.onPick as (name: string) => void}
    />
  ),
});

registerOfficial("composer.actions", {
  id: "git",
  order: 10,
  render: (props) => (
    <GitControls
      cwd={typeof props.cwd === "string" ? props.cwd : ""}
      enabled={props.gitEnabled === true}
      onOpenWorktree={props.onOpenWorktree as (path: string) => Promise<void>}
    />
  ),
});

registerOfficial("composer.actions", {
  id: "send",
  order: 30,
  render: (props) => <OfficialSend {...props} />,
});

export function Composer(props: ComposerProps) {
  return <SlotSingle name="composer.card" props={props as unknown as SlotProps} />;
}
