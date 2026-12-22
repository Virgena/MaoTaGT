import { useRef, useState } from "react";

import { useT } from "../lib/i18n.ts";
import type { AppInfo, ContextView } from "../lib/rpc.ts";
import { ComposerEditor, type ComposerEditorHandle } from "./ComposerEditor.tsx";
import { ContextMeter } from "./ContextMeter.tsx";
import { GitControls } from "./GitControls.tsx";
import { SkillPicker } from "./SkillPicker.tsx";

export function Composer({
  info,
  cwd,
  running,
  blocked,
  context,
  inConversation,
  onOpenWorktree,
  onCompact,
  onSend,
  onCancel,
}: {
  info: AppInfo | null;
  cwd: string;
  running: boolean;
  blocked: boolean;
  context: ContextView | null;
  inConversation: boolean;
  onOpenWorktree: (path: string) => Promise<void>;
  onCompact: () => void;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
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
            <SkillPicker cwd={cwd} disabled={blocked || info?.capabilities?.skill === undefined} onPick={attach} />
          </div>
          <div className="composer-actions">
            <GitControls cwd={cwd} enabled={info?.capabilities?.git !== undefined} onOpenWorktree={onOpenWorktree} />
            {context === null ? null : <ContextMeter context={context} running={running} onCompact={onCompact} />}
            {running ? (
              <mao-button className="composer-send" aria-label={t("stop")} onClick={onCancel}>
                <mao-icon name="square" size={12} />
              </mao-button>
            ) : (
              <mao-button
                className="composer-send"
                color="primary"
                aria-label={t("send")}
                disabled={blocked || !hasModel || empty}
                onClick={submit}
              >
                <mao-icon name="arrow-up" size={16} />
              </mao-button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
