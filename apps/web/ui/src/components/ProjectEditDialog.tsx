import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { folderName, pickNative } from "../lib/folders.ts";
import { useT } from "../lib/i18n.ts";

export interface ProjectTarget {
  cwd: string;
  label: string;
  name: string | null;
  folders: string[];
  pinned: boolean;
  registered: boolean;
}

export function ProjectEditDialog({
  project,
  onClose,
  onSave,
  onRemoveRequest,
}: {
  project: ProjectTarget;
  onClose: () => void;
  onSave: (name: string | null, folders: string[]) => Promise<string | null>;
  onRemoveRequest: () => void;
}) {
  const t = useT();
  const dialog = useRef<HTMLDivElement | null>(null);
  const nameInput = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState(project.name ?? "");
  const [folders, setFolders] = useState<string[]>([...project.folders]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => nameInput.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  const addFolder = (path: string): void => {
    if (path === project.cwd || folders.includes(path)) return;
    setFolders((current) => [...current, path]);
  };

  const chooseFolder = async (): Promise<void> => {
    setAdding(true);
    const picked = await pickNative(project.cwd);
    setAdding(false);
    if (picked.path !== null) addFolder(picked.path);
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const trimmed = name.trim();
    const failure = await onSave(trimmed === "" ? null : trimmed, folders);
    setBusy(false);
    if (failure === null) onClose();
    else setError(failure);
  };

  return createPortal(
    <div
      className="project-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={dialog} className="project-dialog project-edit" role="dialog" aria-modal="true" aria-labelledby="project-edit-title">
        <div className="project-dialog-head">
          <div className="project-dialog-title" id="project-edit-title">{t("editProject")}</div>
          <button type="button" className="side-icon" title={t("close")} aria-label={t("close")} onClick={onClose}>
            <mao-icon name="x" size={16} />
          </button>
        </div>
        <label className="project-field">
          <span className="project-field-label">{t("projectName")}</span>
          <span className="project-name-input">
            <mao-icon name="folder" size={16} />
            <input
              ref={nameInput}
              value={name}
              placeholder={project.label}
              aria-label={t("projectName")}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void save();
              }}
            />
          </span>
        </label>
        <div className="project-field">
          <span className="project-field-label">{t("sourceFolders")}</span>
          <div className="project-folders">
            <div className="project-folder-row">
              <mao-icon name="folder" size={16} />
              <span className="side-name" title={project.cwd}>{folderName(project.cwd)}</span>
              <span className="project-badge">{t("primaryFolder")}</span>
            </div>
            {folders.map((folder) => (
              <div key={folder} className="project-folder-row">
                <mao-icon name="folder" size={16} />
                <span className="side-name" title={folder}>{folderName(folder)}</span>
                <button
                  type="button"
                  className="side-icon"
                  title={t("removeProject")}
                  aria-label={t("removeProject")}
                  onClick={() => setFolders((current) => current.filter((item) => item !== folder))}
                >
                  <mao-icon name="x" size={14} />
                </button>
              </div>
            ))}
            <button type="button" className="project-folder-row is-add" disabled={adding} onClick={() => void chooseFolder()}>
              <mao-icon name="folder-plus" size={16} />
              <span>{t("addFolder")}</span>
            </button>
          </div>
        </div>
        {error === null ? null : <div className="project-error">{error}</div>}
        <div className="project-dialog-actions is-split">
          {project.registered ? (
            <mao-button size="sm" color="danger" variant="bordered" onClick={onRemoveRequest}>
              {t("removeLocalProject")}
            </mao-button>
          ) : null}
          <div className="project-dialog-actions-right">
            <mao-button size="sm" variant="flat" onClick={onClose}>{t("cancel")}</mao-button>
            <mao-button size="sm" color="primary" loading={busy} disabled={adding} onClick={() => void save()}>
              {t("save")}
            </mao-button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
