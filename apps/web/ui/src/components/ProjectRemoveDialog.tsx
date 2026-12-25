import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useT } from "../lib/i18n.ts";

export function ProjectRemoveDialog({
  name,
  onCancel,
  onConfirm,
}: {
  name: string;
  onCancel: () => void;
  onConfirm: () => Promise<string | null>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onCancel]);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const failure = await onConfirm();
    setBusy(false);
    if (failure === null) onCancel();
    else setError(failure);
  };

  return createPortal(
    <div
      className="project-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="project-dialog project-remove" role="alertdialog" aria-modal="true" aria-labelledby="project-remove-title">
        <div className="project-dialog-head">
          <div className="project-dialog-title" id="project-remove-title">{t("removeProjectTitle", { name })}</div>
          <button type="button" className="side-icon" title={t("close")} aria-label={t("close")} onClick={onCancel}>
            <mao-icon name="x" size={16} />
          </button>
        </div>
        <div className="project-remove-note">{t("removeProjectNote")}</div>
        {error === null ? null : <div className="project-error">{error}</div>}
        <div className="project-dialog-actions">
          <mao-button size="sm" variant="flat" onClick={onCancel}>{t("cancel")}</mao-button>
          <mao-button size="sm" color="danger" variant="bordered" loading={busy} onClick={() => void confirm()}>
            {t("removeProject")}
          </mao-button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
