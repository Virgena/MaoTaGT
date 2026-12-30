import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { describe } from "../lib/errors.ts";
import { useT } from "../lib/i18n.ts";
import { call } from "../lib/rpc.ts";

export type PluginImportMode = "network" | "local";

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function PluginImportDialog({
  mode,
  onClose,
  onImported,
}: {
  mode: PluginImportMode;
  onClose: () => void;
  onImported: () => Promise<void>;
}) {
  const t = useT();
  const [source, setSource] = useState("");
  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadData, setUploadData] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isNetwork = mode === "network";

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [busy, onClose]);

  const pickFolder = async (): Promise<void> => {
    if (busy || picking) return;
    setPicking(true);
    setError(null);
    try {
      const reply = await call<{ path?: string | null }>("workspace.pick", {});
      if (typeof reply.path === "string" && reply.path !== "") {
        setSource(reply.path);
        setUploadName(null);
        setUploadData(null);
      }
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setPicking(false);
    }
  };

  const chooseArchive = async (file: File): Promise<void> => {
    setError(null);
    try {
      const data = arrayBufferToBase64(await file.arrayBuffer());
      setUploadName(file.name);
      setUploadData(data);
      setSource("");
    } catch (failure) {
      setError(describe(failure));
    }
  };

  const ready = isNetwork ? source.trim() !== "" : source.trim() !== "" || uploadData !== null;

  const submit = async (): Promise<void> => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (isNetwork) {
        await call("plugins.import", { source: source.trim() });
      } else if (uploadData !== null) {
        await call("plugins.import_local", {
          filename: uploadName ?? "plugin.zip",
          data: uploadData,
        });
      } else {
        await call("plugins.import_local", { path: source.trim() });
      }
      await onImported();
      onClose();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="plugins-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="plugins-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plugin-import-title"
        aria-busy={busy}
      >
        <header className="plugins-dialog-head">
          <h2 id="plugin-import-title">{t("pluginImportTitle")}</h2>
          <button
            type="button"
            className="plugins-dialog-close"
            title={t("close")}
            aria-label={t("close")}
            disabled={busy}
            onClick={onClose}
          >
            <mao-icon name="x" size={16} />
          </button>
        </header>
        <form
          className="plugins-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="plugins-import-row">
            <span className="plugins-import-icon" aria-hidden="true">
              <mao-icon name={isNetwork ? "external-link" : "folder-input"} size={15} />
            </span>
            <div className="plugins-import-text">
              <span className="plugins-import-mode">
                {isNetwork ? t("pluginImportNetwork") : t("pluginImportLocal")}
              </span>
              <span className="plugins-import-hint">
                {isNetwork ? t("pluginImportNetworkHint") : t("pluginImportLocalHint")}
              </span>
            </div>
          </div>
          <input
            ref={inputRef}
            className="plugins-import-input"
            value={source}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              isNetwork ? t("pluginImportNetworkPlaceholder") : t("pluginImportLocalPlaceholder")
            }
            aria-label={isNetwork ? t("pluginImportNetwork") : t("pluginImportLocal")}
            onChange={(event) => {
              setSource(event.target.value);
              setUploadName(null);
              setUploadData(null);
            }}
          />
          {isNetwork ? null : (
            <div className="plugins-import-local-actions">
              <button
                type="button"
                className="plugins-action-button"
                disabled={busy || picking}
                onClick={() => void pickFolder()}
              >
                <mao-icon name="folder-input" size={14} />
                {picking ? t("pluginImportPicking") : t("pluginImportPickFolder")}
              </button>
              <button
                type="button"
                className="plugins-action-button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                <mao-icon name="file-archive" size={14} />
                {uploadName ?? t("pluginImportPickArchive")}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".zip,.tgz,.tar.gz,.gz,.tar"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file !== undefined) void chooseArchive(file);
                }}
              />
            </div>
          )}
          {error === null ? null : (
            <mao-notice className="plugins-dialog-notice" tone="danger" aria-live="assertive">
              {t("pluginImportFailed")}: {error}
            </mao-notice>
          )}
          <footer className="plugins-dialog-actions">
            <button
              type="button"
              className="plugins-action-button"
              disabled={busy}
              onClick={onClose}
            >
              {t("cancel")}
            </button>
            <button type="submit" className="plugins-primary-button" disabled={busy || !ready}>
              {busy ? t("pluginImportBusy") : t("pluginImportSubmit")}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
